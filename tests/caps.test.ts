// Plafon harga ronde 16 (Gunungpati, disetujui pemilik): hanya menurunkan, hanya 8 id grup A, lokal sempit, terpisah dari batas bawah ZNT (batas bawah tetap menang).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { roundSig } from "../src/lib/utils";
import { estimatePrice, findAreaStat, type PriceEstimateResult } from "../src/lib/estimate";
import { detectAccess, type Road } from "../src/lib/access";
import { findFeature, nearestCampus, type GeoCollection } from "../src/lib/geo";
import type { Dataset, FeatureGrid } from "../src/lib/model";
import { featureAt } from "../src/lib/data";

const PUB = path.resolve(import.meta.dirname, "../public/data");
const ds = JSON.parse(fs.readFileSync(path.join(PUB, "dataset.json"), "utf8")) as Dataset;
const kel = JSON.parse(fs.readFileSync(path.join(PUB, "kelurahan.geojson"), "utf8")) as GeoCollection<{ name: string; kecamatan: string }>;
const fgRaw = JSON.parse(fs.readFileSync(path.join(PUB, "feature-grid.json"), "utf8")) as FeatureGrid;
const fg = { ...fgRaw, pos: new Map(fgRaw.idx.map((v, i) => [v, i] as [number, number])) };
const roadsAround = (lat: number, lng: number) => {
  const out: Road[] = [];
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
    const p = path.join(PUB, "roads", `${Math.floor(lng / 0.01) + dx}_${Math.floor(lat / 0.01) + dy}.json`);
    if (fs.existsSync(p)) out.push(...(JSON.parse(fs.readFileSync(p, "utf8")) as Road[]));
  }
  return out;
};
function at(lat: number, lng: number, withZnt = true, withCaps = true, over?: Partial<typeof ds.model>) {
  const k = findFeature(lat, lng, kel)?.properties;
  const acc = detectAccess(lat, lng, roadsAround(lat, lng));
  const f = featureAt(fg, lat, lng);
  const model = { ...ds.model, ...(withZnt ? {} : { znt: undefined }), ...(withCaps ? {} : { caps: undefined }), ...(over ?? {}) };
  const r = estimatePrice({ lat, lng, insideCity: true, comps: ds.comparables, model, kelStat: findAreaStat(ds.kelurahan, k?.name ?? null, k?.kecamatan),
    kecStat: findAreaStat(ds.kecamatan, k?.kecamatan ?? null), kel: k?.name ?? null, kec: k?.kecamatan ?? null, area: 150, campus: nearestCampus(lat, lng, ds.campuses),
    feature: f, shop: f?.sh ?? null, frontRoad: acc.nearest.utama ?? null, zoneStat: ds.zones?.find((z) => z.name === k?.name && z.kec === k?.kecamatan) ?? null }) as PriceEstimateResult;
  return r.autoTiers[acc.tier];
}

const caps = ds.model.caps!;
// grup A analisis kemahalan ronde 15 yang DISETUJUI diturunkan; GP-07 & GP-11 (bukti tipis: 1 iklan 0,4 jt di bidang 16.139 m²) sengaja dilewati; grup B & C tidak disentuh
const APPROVED = ["GP-02", "GP-08", "LG-01", "LG-03", "MS-09", "MS-12", "NK-01", "PK-08", /* ronde 17 */ "PG-10", "CP-08", "CP-09", "CP-11", "JR-06", /* ronde 18 */ "PM-03"];
// dua titik pita 0,2–0,5 jt dengan iklan jauh di atas pita: plafon = median iklan (modest), bukan pita atas × 1,15
const MODEST = new Set(["LG-03", "CP-09"]);
const SKIPPED = ["GP-07", "GP-11"];
const near = (lat: number, lng: number) => Math.min(...caps.items.map((c) => haversine(lat, lng, c.lat, c.lng)));
function haversine(la1: number, lo1: number, la2: number, lo2: number) {
  const R = 6371008.8, r = Math.PI / 180, dl = (la2 - la1) * r, dn = (lo2 - lo1) * r;
  const a = Math.sin(dl / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
describe("plafon harga ronde 16–18 (disetujui pemilik)", () => {
  it("hanya id yang disetujui; GP-07/GP-11 dan grup B/C tidak ada; semua di Kec. Gunungpati", () => {
    expect(caps.round).toBe("16-18");
    expect(caps.items.map((c) => c.id).sort()).toEqual([...APPROVED].sort());
    for (const id of SKIPPED) expect(caps.items.find((c) => c.id === id)).toBeUndefined();
    for (const c of caps.items) {
      expect(c.kec, c.id).toBe("Gunungpati");
      expect(c.round, c.id).toMatch(/^1[678]-/);
      // plafon tidak boleh di bawah pita bawah ZNT dan tidak melebihi pita atas × 1,15 (atau 1,2 jt untuk LG-03 sesuai arahan pemilik)
      expect(c.cap, c.id).toBeGreaterThanOrEqual(c.band[0]);
      if (c.band[1]) expect(c.cap, c.id).toBeLessThanOrEqual(MODEST.has(c.id) ? 1.2e6 : c.band[1] * 1.15);
      expect(ds.model.znt!.anchors.some((a) => a.id === c.id), c.id).toBe(true); // tiap plafon punya titik baca ZNT yang sama
    }
  });
  it("di titik plafon harga = plafon (dibulatkan 2 angka); radius sempit 30/80 m", () => {
    expect(caps.r).toEqual([30, 80]);
    for (const c of caps.items) {
      const on = at(c.lat, c.lng), off = at(c.lat, c.lng, true, false);
      expect(off.point, c.id).toBeGreaterThan(c.cap);
      expect(on.point, c.id).toBe(roundSig(c.cap, 2));
    }
  }, 60_000);
  it("plafon tidak pernah menaikkan harga dan hanya memengaruhi titik dalam 80 m dari id yang disetujui", () => {
    let seed = 20261209;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const pts: [number, number][] = [];
    for (const c of caps.items) {
      for (const dist of [0, 15, 30, 45, 60, 79, 81, 100, 150, 300]) for (const ang of [0, 90, 180, 270]) {
        pts.push([c.lat + (dist * Math.cos((ang * Math.PI) / 180)) / 110574, c.lng + (dist * Math.sin((ang * Math.PI) / 180)) / 110000]);
      }
    }
    for (let i = 0; i < 80; i++) pts.push([-7.12 + rnd() * 0.15, 110.30 + rnd() * 0.20]); // seluruh kota (acak, deterministik)
    let lowered = 0;
    for (const [la, ln] of pts) {
      const a = at(la, ln, true, false).point, b = at(la, ln).point, d = near(la, ln);
      expect(b, `${la},${ln}`).toBeLessThanOrEqual(a); // tidak pernah naik
      if (d > 80.5) expect(b, `${la},${ln} jarak ${Math.round(d)} m`).toBe(a); // di luar radius tidak berubah
      if (b < a) lowered++;
    }
    expect(lowered).toBeGreaterThan(14);
  }, 120_000);
  it("di luar kecamatan titik plafon tidak ada efek (kec lain / tanpa kec)", () => {
    for (const c of caps.items) {
      const mk = (kec: string | null) => estimatePrice({ lat: c.lat, lng: c.lng, insideCity: true, comps: ds.comparables, model: ds.model, kelStat: null, kecStat: null, kel: c.kel, kec, area: 150 }) as PriceEstimateResult;
      const base = { ...ds.model, caps: undefined };
      const ref = estimatePrice({ lat: c.lat, lng: c.lng, insideCity: true, comps: ds.comparables, model: base, kelStat: null, kecStat: null, kel: c.kel, kec: "Ngaliyan", area: 150 }) as PriceEstimateResult;
      expect(mk("Ngaliyan").tiers.lingkungan.point, c.id).toBe(ref.tiers.lingkungan.point);
      expect(mk(null).caps, c.id).toBeNull();
      expect(mk("Gunungpati").caps?.[0]?.id, c.id).toBe(c.id);
    }
  });
  it("plafon terpisah dari batas bawah ZNT: batas bawah tetap menang atas plafon", () => {
    // plafon palsu 100 rb Rp/m² di LG-01 (muka jalan, batas bawah 1,0 jt × 1,15): harga tidak boleh turun di bawah pita bawah ZNT
    const lg = caps.items.find((c) => c.id === "LG-01")!;
    const fake = { ...ds.model.caps!, items: [{ ...lg, cap: 100_000 }] };
    expect(at(lg.lat, lg.lng, true, true, { caps: fake }).point).toBeGreaterThanOrEqual(1e6);
    // dan tanpa ZNT plafon itu benar-benar menurunkan
    expect(at(lg.lat, lg.lng, false, true, { caps: fake }).point).toBeLessThan(2e5);
  }, 60_000);
});
