/**
 * 駅・バス停を倉庫（stops の表）に入れる。中身は毎回すべて入れかえる。
 * 先に、地図ファイルから取り出しておく：python -I ingest/scripts/pbf_stops.py <.osm.pbf> <.stops.json>
 * 使い方：npm run stops -w ingest [-- <.stops.json（ingest フォルダからの場所）>]
 * ファイルを書かないときは、cache/pbf の中でいちばん新しい .stops.json を使う
 */
import "dotenv/config";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";

const newest = () => {
  const dir = "cache/pbf";
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir).filter((f) => f.endsWith(".stops.json")).map((f) => `${dir}/${f}`)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
};
const file = process.argv[2] ?? newest();
if (!file || !existsSync(file)) throw new Error(`駅・バス停のファイルが見つかりません：${file ?? "（指定なし）"}`);
const { stops } = JSON.parse(readFileSync(file, "utf-8")) as { stops: Array<["station" | "bus", string, string | null, number, number]> };
if (!stops.length) throw new Error("駅・バス停のファイルが空です");

const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await db.connect();
const t0 = Date.now();
await db.query("BEGIN");
await db.query("TRUNCATE stops RESTART IDENTITY");
for (let i = 0; i < stops.length; i += 5000) {
  const part = stops.slice(i, i + 5000);
  await db.query(
    `INSERT INTO stops (kind, name, name_en, geom)
     SELECT k, n, e, ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography
     FROM unnest($1::text[], $2::text[], $3::text[], $4::float8[], $5::float8[]) AS t(k, n, e, lat, lon)`,
    [part.map((s) => s[0]), part.map((s) => s[1]), part.map((s) => s[2]), part.map((s) => s[3]), part.map((s) => s[4])],
  );
}
await db.query("COMMIT");
const n = (await db.query(`SELECT kind, count(*)::int AS n FROM stops GROUP BY kind ORDER BY kind`)).rows;
console.log(`駅・バス停を入れました：${n.map((r) => `${r.kind === "bus" ? "バス停" : "駅"} ${r.n}`).join("、")}（${Math.round((Date.now() - t0) / 1000)} 秒）`);
await db.end();
