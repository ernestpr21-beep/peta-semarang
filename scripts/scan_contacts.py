#!/usr/bin/env python3
"""Pindai nomor telepon/WA & email (kontak agen) di repo Peta Semarang.

Menangkap:
  * nomor HP Indonesia 08xx / +62 8xx / 62 8xx (10-13 digit) walau antar-digit ada titik,
    spasi, strip, garis miring atau garis bawah;
  * nomor yang sebagian disamarkan portal (mis. "08xx-xxxx----");
  * nomor yang ditulis dengan kata (mis. "kosong delapan satu dua ...");
  * tautan wa.me / api.whatsapp.com;
  * alamat email.
Mengabaikan yang jelas bukan nomor: harga (5.000.000), koordinat, tanggal, UUID Lamudi.

Pemakaian:
  python3 scripts/scan_contacts.py                 # working tree (berkas ter-track + untracked tak di-ignore)
  python3 scripts/scan_contacts.py --history       # + semua blob & pesan commit di seluruh ref git
  python3 scripts/scan_contacts.py --history --refs main
  python3 scripts/scan_contacts.py --dist dist     # + hasil build
Keluaran selalu disamarkan (0857****7705). Exit code 1 bila ada temuan.
"""
import argparse, collections, gzip, os, re, subprocess, sys

# pemisah antar-digit: spasi/strip/garis miring, atau satu titik yang hanya memisahkan satu digit
# (bentuk "0.8.x.x...") atau kelompok 3-4 digit ("08xx.xxxx.xxxx"). Pecahan seperti "-.0841022"
# (warna CSS lab()) dan harga "5.000.000" tidak ikut tertangkap sebagai deret digit.
_DOT = r'(?:\.(?=\d(?:\D|$))|(?<=\D\d)\.|(?<=^\d)\.|\.(?=\d{3,4}(?:\D|$)))'
SEP = r'(?:[\s\-‐-―_/()]|' + _DOT + r')*'
MOBILE = re.compile(r'(?<![\d\w.,])(?<![\d\w][\-‐-―])(?:\+|00)?' + SEP + r'(?:62|0)' + SEP + r'8(?:' + SEP + r'\d){7,11}'
                    r'(?:\s?(?:-{2,}|x{2,}|\*{2,}))?(?![\d\w])', re.I)
WA_LINK = re.compile(r'(?:wa\.me/|whatsapp\.com/send\S{0,40}?phone=|wa\.link/)\+?\d(?:[\s.\-]?\d){6,14}', re.I)
EMAIL = re.compile(r'(?<![\w.+-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}')
_W = {'nol': '0', 'kosong': '0', 'satu': '1', 'dua': '2', 'tiga': '3', 'empat': '4', 'lima': '5',
      'enam': '6', 'tujuh': '7', 'delapan': '8', 'lapan': '8', 'sembilan': '9'}
_WORDS = r'(?:nol|kosong|satu|dua|tiga|empat|lima|enam|tujuh|delapan|lapan|sembilan)'
SPELLED = re.compile(r'\b' + _WORDS + r'\b(?:[\s,.\-/]+\b' + _WORDS + r'\b){7,}', re.I)

PLACEHOLDER_EMAILS = {'emailanda@contoh.com', 'email@example.com', 'you@example.com'}


def digits(s):
    return re.sub(r'\D', '', s)


def norm(d):
    if d.startswith('00'):
        d = d[2:]
    if d.startswith('62'):
        d = '0' + d[2:]
    return d


def mask(key):
    if '@' in key:
        u, dom = key.split('@', 1)
        tld = dom[-4:] if len(dom) > 4 else dom
        return u[:2] + '*' * max(1, len(u) - 2) + '@' + dom[:2] + '***' + tld
    if len(key) <= 8:
        return key[:3] + '*' * (len(key) - 3)
    return key[:4] + '*' * (len(key) - 8) + key[-4:]


def _uuid_context(text, start):
    """Lamudi UUID (mis. 41032-73-e6a90d57b675-...) atau GUID: ada huruf hex a-f tepat setelah/ sebelum."""
    after = text[start:start + 80]
    return bool(re.match(r'[\d\s.\-]*[a-f]', after[:40], re.I) and re.search(r'[a-f]', after[:40], re.I)
                and re.search(r'\d-\d', after[:40]))


def find(text):
    hits = []
    for m in MOBILE.finditer(text):
        raw = m.group(0)
        d = norm(digits(raw))
        masked_tail = bool(re.search(r'(?:-{2,}|x{2,}|\*{2,})\s*$', raw, re.I))
        if not d.startswith('08'):
            continue
        if not (10 <= len(d) <= 13 or (masked_tail and 6 <= len(d) <= 13)):
            continue
        # harga bergaya 8.000.000 (kelompok ribuan) — hanya bila diawali 8 tanpa awalan 0/62
        if re.fullmatch(r'8(?:\.\d{3})+', raw.strip()):
            continue
        if _uuid_context(text, m.start()):
            continue
        hits.append(('mobile' + ('-masked' if masked_tail else ''), raw, d))
    for m in WA_LINK.finditer(text):
        d = norm(digits(m.group(0)))
        if len(d) >= 8:
            hits.append(('wa_link', m.group(0), d))
    for m in SPELLED.finditer(text):
        ws = re.findall(_WORDS, m.group(0), re.I)
        num = ''.join(_W[w.lower()] for w in ws)
        if num.startswith('08') and 10 <= len(num) <= 13:
            hits.append(('spelled', m.group(0), num))
    for m in EMAIL.finditer(text):
        e = m.group(0)
        if re.search(r'\.(png|jpe?g|svg|webp|gif|css|js|mjs|ts|tsx|json|gz|woff2?)$', e, re.I):
            continue
        if e.lower() in PLACEHOLDER_EMAILS:
            continue
        hits.append(('email', e, e.lower()))
    return hits


def _decode(b):
    if b[:2] == b'\x1f\x8b':
        try:
            b = gzip.decompress(b)
        except Exception:
            return None
    if b'\0' in b[:8000]:
        return None
    return b.decode('utf-8', 'replace')


def scan_files(root, files):
    res = []
    for f in files:
        p = os.path.join(root, f)
        if not os.path.isfile(p):
            continue
        t = _decode(open(p, 'rb').read())
        if t is None:
            continue
        for kind, raw, key in find(t):
            res.append((f, kind, key))
    return res


def tree_files(root):
    out = subprocess.run(['git', '-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
                         capture_output=True).stdout
    return [f.decode() for f in out.split(b'\0') if f]


def dir_files(d):
    out = []
    for dp, _, fns in os.walk(d):
        for fn in fns:
            out.append(os.path.relpath(os.path.join(dp, fn), d))
    return out


def history_items(root, revs):
    p = subprocess.run(['git', '-C', root, 'rev-list', '--objects'] + revs, capture_output=True, text=True).stdout
    paths = collections.defaultdict(set)
    for line in p.splitlines():
        parts = line.split(' ', 1)
        if len(parts) == 2:
            paths[parts[0]].add(parts[1])
    commits = subprocess.run(['git', '-C', root, 'rev-list'] + revs, capture_output=True, text=True).stdout.split()
    ids = sorted(set(paths) | set(commits))
    proc = subprocess.Popen(['git', '-C', root, 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    out, _ = proc.communicate(('\n'.join(ids) + '\n').encode())
    i = 0
    while i < len(out):
        nl = out.index(b'\n', i)
        h = out[i:nl].decode().split()
        if len(h) < 3:
            i = nl + 1
            continue
        oid, otype, size = h[0], h[1], int(h[2])
        data = out[nl + 1: nl + 1 + size]
        i = nl + 2 + size
        if otype not in ('blob', 'commit', 'tag'):
            continue
        t = _decode(data)
        if t is None:
            continue
        where = sorted(paths.get(oid, [])) if otype == 'blob' else [f'<{otype} message>']
        for kind, raw, key in find(t):
            for w in where or ['?']:
                yield (w, kind, key)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repo', default='.')
    ap.add_argument('--history', action='store_true')
    ap.add_argument('--refs', nargs='*', default=['--all'])
    ap.add_argument('--dist', nargs='*', default=[])
    a = ap.parse_args()
    agg = collections.defaultdict(set)
    for f, kind, key in scan_files(a.repo, tree_files(a.repo)):
        agg[(kind, key)].add('tree:' + f)
    for d in a.dist:
        for f, kind, key in scan_files(d, dir_files(d)):
            agg[(kind, key)].add('dist:' + os.path.join(d, f))
    if a.history:
        for w, kind, key in history_items(a.repo, a.refs):
            agg[(kind, key)].add('history:' + w)
    for (kind, key), where in sorted(agg.items(), key=lambda x: (x[0][0], x[0][1])):
        print(f'{kind:14s} {mask(key):26s} {sorted(where)}')
    print(f'distinct contacts found: {len(agg)}')
    sys.exit(1 if agg else 0)


if __name__ == '__main__':
    main()
