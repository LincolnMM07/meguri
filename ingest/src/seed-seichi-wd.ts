/**
 * Wikidata に作品の舞台として記録された場所（ingest/data/seichi_wd_spots.json）を、聖地の表に入れる。
 * 何度流しても同じ結果になる（同じ作品と場所は1回だけ）。
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(HERE, "..", "data", "seichi_wd_spots.json"), "utf-8")) as {
  spots: Array<{ work_key: string; work_name: string; place: string; name: string; lat: number; lon: number }>;
};
const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await db.connect();
let n = 0;
for (const s of data.spots) {
  const r = await db.query(
    `INSERT INTO user_spots (work_key, work_name, name, geom, device_id, source, place_qid)
     VALUES ($1,$2,$3,ST_SetSRID(ST_MakePoint($4,$5),4326)::geography,'wikidata','wikidata',$6)
     ON CONFLICT (work_key, place_qid) WHERE source = 'wikidata' DO NOTHING`,
    [s.work_key, s.work_name, s.name, s.lon, s.lat, s.place],
  );
  n += r.rowCount ?? 0;
}
console.log(`Wikidata の作品の舞台：${data.spots.length} 件のうち、新しく ${n} 件を入れました`);
await db.end();
