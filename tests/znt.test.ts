// Batas bawah ZNT BPN (ronde 1: Kel. Jatingaleh) — harga pasar ≥ pita bawah ZNT × margin di titik baca; tidak pernah menurunkan harga.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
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
function at(lat: number, lng: number, withZnt = true, withCaps = true) {
  const k = findFeature(lat, lng, kel)?.properties;
  const acc = detectAccess(lat, lng, roadsAround(lat, lng));
  const f = featureAt(fg, lat, lng);
  const model = { ...ds.model, ...(withZnt ? {} : { znt: undefined }), ...(withCaps ? {} : { caps: undefined }) };
  const r = estimatePrice({ lat, lng, insideCity: true, comps: ds.comparables, model, kelStat: findAreaStat(ds.kelurahan, k?.name ?? null, k?.kecamatan),
    kecStat: findAreaStat(ds.kecamatan, k?.kecamatan ?? null), kel: k?.name ?? null, kec: k?.kecamatan ?? null, area: 150, campus: nearestCampus(lat, lng, ds.campuses),
    feature: f, shop: f?.sh ?? null, frontRoad: acc.nearest.utama ?? null, zoneStat: ds.zones?.find((z) => z.name === k?.name && z.kec === k?.kecamatan) ?? null }) as PriceEstimateResult;
  return r.autoTiers[acc.tier];
}
const z = ds.model.znt!;
describe("batas bawah ZNT", () => {
  it("ada jangkar ronde Jatingaleh", () => {
    expect(z.anchors.filter((a) => a.kel === "Jatingaleh").length).toBeGreaterThanOrEqual(15);
  });
  it("harga yang ditampilkan di setiap titik baca ≥ pita bawah ZNT", () => {
    for (const a of z.anchors) expect(at(a.lat, a.lng).point, a.id).toBeGreaterThanOrEqual(a.lo);
  }, 60_000);
  it("muka jalan > 20 jt (Setiabudi/Teuku Umar/Wahidin) ≥ 20 jt × margin", () => {
    for (const a of z.anchors.filter((a) => a.kind === "frontage" && a.lo >= 2e7)) expect(at(a.lat, a.lng).point, a.id).toBeGreaterThanOrEqual(a.lo * (a.margin ?? z.margin) * 0.97);
  });
  it("ZNT tidak pernah menurunkan harga; jalan lingkungan di zona 2–5 jt tidak berubah", () => {
    // batas bawah tidak pernah menurunkan harga: dengan plafon ronde 16 aktif di kedua sisi (hanya efek ZNT yang diukur) DAN dengan plafon dimatikan di kedua sisi
    for (const a of z.anchors) expect(at(a.lat, a.lng).point, a.id).toBeGreaterThanOrEqual(at(a.lat, a.lng, false).point);
    for (const a of z.anchors) expect(at(a.lat, a.lng, true, false).point, a.id).toBeGreaterThanOrEqual(at(a.lat, a.lng, false, false).point);
    // Ronde 15, 17 & 18 (Gunungpati): pita 2–5 jt (dan SD-04/05 pita 1–2 jt, peta 1,0) di atas harga peta sengaja menaikkan titik bacanya; semua anchor area lain di pita ≤2 jt tetap tidak berubah.
    const SENGAJA_NAIK = new Set(["SR-06", "PK-05", "PK-13", "PK-14", "KD-03", "SD-03", "SD-04", "SD-05", "SD-06", "SD-07", "SD-09", "SD-12", "SK-07", "PM-12"]);
    for (const a of z.anchors.filter((a) => a.kind === "area" && a.lo <= 2e6 && !SENGAJA_NAIK.has(a.id))) expect(at(a.lat, a.lng, true, false).point, a.id).toBe(at(a.lat, a.lng, false, false).point);
  }, 60_000);
  it("jauh dari titik baca tidak terpengaruh", () => {
    expect(at(-6.990464, 110.422918).point).toBe(at(-6.990464, 110.422918, false).point); // Simpang Lima (belum dikalibrasi)
  });
  it("Jerakah: poligon zona 1136 menahan seluruh perumahan, Walisongo barat (5–10 jt) tidak ditimpa Walisongo tengah (> 20 jt)", () => {
    const zz = z.zones!.find((q) => q.zone === "1136")!;
    expect(zz.ids.length).toBeGreaterThanOrEqual(3);
    // titik di tengah perumahan, di antara titik baca
    expect(at(-6.9715, 110.3650).point).toBeGreaterThanOrEqual(zz.lo * (zz.margin ?? z.margin) * 0.97);
    const jk01 = z.anchors.find((a) => a.id === "JK-01")!;
    expect(at(jk01.lat, jk01.lng).point).toBe(at(jk01.lat, jk01.lng, false).point);
  });
  it("Gayamsari: titik baris kedua GY-06 (> 20 jt) hanya menahan sekitarnya; zona 808 tidak menimpa titik baca 2–5 jt", () => {
    const g6 = z.anchors.find((a) => a.id === "GY-06")!;
    expect(g6.r).toEqual([25, 60]);
    // ~100 m ke timur dari GY-06 (blok dalam)
    expect(at(g6.lat, g6.lng + 0.0009).point).toBe(at(g6.lat, g6.lng + 0.0009, false).point);
    for (const id of ["GY-07", "GY-09", "GY-10"]) {
      const a = z.anchors.find((q) => q.id === id)!;
      expect(at(a.lat, a.lng).point, id).toBe(at(a.lat, a.lng, false).point);
    }
  });
  it("ruas simpang (roads 'nama@r'): KR-05 >20 di Teuku Umar tidak melimpah ke Telaga Bodas > 40 m", () => {
    const a = z.anchors.find((x) => x.id === "KR-05")!;
    expect(a.roadR?.["telaga bodas"]).toEqual([20, 40]);
    expect(at(a.lat, a.lng).point).toBeGreaterThanOrEqual(2e7);
    const p = at(-7.025612, 110.417349); // Telaga Bodas, 165 m dari simpang
    expect(p.point).toBeLessThan(1e7);
    expect(at(-7.025612, 110.417349, false).point).toBe(p.point);
  });
});

