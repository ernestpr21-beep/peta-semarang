"""Plafon harga (batas ATAS) per titik — ronde 16, 17 & 18, disetujui pemilik (hanya grup A Kec. Gunungpati). TERPISAH dari batas bawah ZNT (znt.py): ZNT hanya menaikkan, plafon hanya menurunkan.
data/price_caps.csv: satu baris per titik plafon (id, koordinat, cap = harga/m² untuk bidang 150 m², r0/r1 = radius penuh/nol dalam m, kelurahan, kecamatan, ronde, active, grup, pita ZNT, median pn iklan, bukti, catatan).
Hanya baris active=1. Berlaku hanya di kecamatan yang sama dengan titik plafon; di luar kelurahan titik plafon radius dikali OUTSIDE. Dipakai di estimatePrice (src/lib/estimate.ts, priceCapsAt) sebelum batas bawah ZNT, sehingga batas bawah tetap menang.
Cara menambah plafon baru: tambah baris di CSV (setelah analisis kemahalan & persetujuan pemilik), bangun ulang dataset, perbarui APPROVED di tests/caps.test.ts."""
import csv, os
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
R_DEFAULT = (30.0, 80.0); OUTSIDE = 0.5
def build():
    p = os.path.join(ROOT, 'data/price_caps.csv')
    if not os.path.exists(p): return None
    rows = [r for r in csv.DictReader(open(p)) if r['active'] == '1']
    if not rows: return None
    items = []
    for r in rows:
        it = {'id': r['id'], 'lat': float(r['lat']), 'lng': float(r['lon']), 'cap': int(r['cap']), 'kel': r['kelurahan'], 'kec': r['kecamatan'], 'round': r['round'],
              'band': [int(r['band_lo']), int(r['band_hi']) if r['band_hi'] else None], 'medianPn': int(r['median_pn']) if r['median_pn'] else None, 'n': int(r['n_listings'] or 0)}
        r0, r1 = float(r['r0'] or R_DEFAULT[0]), float(r['r1'] or R_DEFAULT[1])
        if (r0, r1) != R_DEFAULT: it['r'] = [r0, r1]
        items.append(it)
    return {'round': '16-18', 'r': list(R_DEFAULT), 'outsideScale': OUTSIDE, 'items': items,
            'note': 'Plafon harga disetujui pemilik (ronde 16-18): untuk titik yang peta-nya jauh di atas pita ZNT DAN median iklan ≤300 m (grup A), harga diturunkan ke median iklan, dijepit ke ≤ pita atas ZNT × ~1,1. Hanya menurunkan, lokal (penuh 30 m, hilang di 80 m), hanya di kecamatan yang sama; terpisah dari batas bawah ZNT (batas bawah tetap menang).'}
