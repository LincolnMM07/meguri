/**
 * 地図に出す名所の点を、PMTiles（地図のタイルを1つにまとめたファイル）にする。
 *
 * - 層「overview」：引いて見たとき（ズーム 4〜11）用。人気の上位だけ
 * - 層「spots」  ：寄って見たとき（ズーム 12〜14）用。全部の名所
 *   （ズーム 14 より寄ったときは、地図の側で 14 のタイルを拡大して使う）
 *
 * タイルには、地図に描くのに要るもの（ID・名前・種類・人気・区画）だけを入れる。
 * 解説・事実・写真は、名所を押したときに区画のファイル（cells/）から読む。
 *
 * 作るのには GDAL の ogr2ogr（PMTiles を書けるのは GDAL 3.8 から）を使う。
 * QGIS 3.44 に付いているものを探して使う。別の場所にあるときは、環境変数 OGR2OGR に場所を書く。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

export type TilePoint = {
  lon: number; lat: number;
  props: { id: string; name_ja?: string; name_en?: string | null; kind: string; popularity: number; cell: string };
};

/** ズームの範囲（地図の側の main.ts の DETAIL_ZOOM と合わせる） */
export const PM_ZOOM = { min: 4, detail: 12, max: 14 } as const;

/** QGIS に付いている ogr2ogr と、それが使うデータの場所 */
function findGdal(): { exe: string; env: NodeJS.ProcessEnv } {
  const env = { ...process.env };
  if (process.env.OGR2OGR) return { exe: process.env.OGR2OGR, env };
  const pf = "C:\\Program Files";
  const qgis = existsSync(pf) ? readdirSync(pf).filter((d) => /^QGIS 3\./.test(d)).sort().reverse()[0] : undefined;
  if (!qgis) throw new Error("PMTiles を作るための GDAL（ogr2ogr）が見つかりません。QGIS 3.44 を入れるか、環境変数 OGR2OGR に ogr2ogr の場所を書いてください");
  const root = join(pf, qgis);
  env.PATH = `${join(root, "bin")};${env.PATH ?? ""}`;
  env.GDAL_DATA = join(root, "apps", "gdal", "share", "gdal");
  env.PROJ_DATA = join(root, "share", "proj");
  env.PYTHONHOME = ""; env.PYTHONPATH = "";
  return { exe: join(root, "bin", "ogr2ogr.exe"), env };
}

const toGeoJson = (pts: TilePoint[]) => JSON.stringify({
  type: "FeatureCollection",
  features: pts.map((p) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    // 値のないもの（英語名がないなど）は入れない
    properties: Object.fromEntries(Object.entries(p.props).filter(([, v]) => v != null && v !== "")),
  })),
});

/** overview と spots の2つの層を持つ PMTiles を書く。できたファイルの大きさ（バイト）を返す */
export function writePmtiles(overview: TilePoint[], spots: TilePoint[], outFile: string, workDir: string): number {
  const { exe, env } = findGdal();
  mkdirSync(workDir, { recursive: true });
  const ov = join(workDir, "overview.geojson"); const sp = join(workDir, "spots.geojson"); const gpkg = join(workDir, "tiles_src.gpkg");
  writeFileSync(ov, toGeoJson(overview)); writeFileSync(sp, toGeoJson(spots));
  rmSync(gpkg, { force: true }); rmSync(outFile, { force: true });
  const run = (args: string[]) => {
    const r = spawnSync(exe, args, { env, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`ogr2ogr が失敗しました：${r.stderr || r.stdout}`);
  };
  // 2つの層を1つのファイル（GeoPackage）にまとめてから、PMTiles にする
  run(["-f", "GPKG", gpkg, ov, "-nln", "overview"]);
  run(["-f", "GPKG", "-update", gpkg, sp, "-nln", "spots"]);
  const conf = { overview: { minzoom: PM_ZOOM.min, maxzoom: PM_ZOOM.detail - 1 }, spots: { minzoom: PM_ZOOM.detail, maxzoom: PM_ZOOM.max } };
  run(["-f", "PMTiles", outFile, gpkg,
    "-dsco", `MINZOOM=${PM_ZOOM.min}`, "-dsco", `MAXZOOM=${PM_ZOOM.max}`,
    "-dsco", `CONF=${JSON.stringify(conf)}`,
    "-dsco", "NAME=meguri-spots", "-dsco", "DESCRIPTION=Meguri places (OpenStreetMap, Wikidata)",
    // 1つのタイルの点の数と大きさの上限（都心でも、名所を落とさないように大きめにする）
    "-dsco", "MAX_FEATURES=20000", "-dsco", "MAX_SIZE=2000000",
  ]);
  return statSync(outFile).size;
}
