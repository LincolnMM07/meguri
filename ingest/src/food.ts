/**
 * カフェ・レストランを倉庫（food の表）に入れる。中身は毎回すべて入れかえる。
 * 先に、地図ファイルから取り出しておく：python -I ingest/scripts/pbf_food.py <.osm.pbf> <.food.json>
 * 使い方：npm run food -w ingest [-- <.food.json（ingest フォルダからの場所）>]
 * ファイルを書かないときは、cache/pbf の中でいちばん新しい .food.json を使う
 */
import "dotenv/config";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";

const newest = () => {
  const dir = "cache/pbf";
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir).filter((f) => f.endsWith(".food.json")).map((f) => `${dir}/${f}`)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
};
const file = process.argv[2] ?? newest();
if (!file || !existsSync(file)) throw new Error(`カフェ・レストランのファイルが見つかりません：${file ?? "（指定なし）"}`);
const { food } = JSON.parse(readFileSync(file, "utf-8")) as { food: Array<["cafe" | "restaurant", string, string | null, string | null, number, number]> };
if (!food.length) throw new Error("カフェ・レストランのファイルが空です");

const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await db.connect();
const t0 = Date.now();
await db.query("BEGIN");
await db.query("TRUNCATE food RESTART IDENTITY");
for (let i = 0; i < food.length; i += 5000) {
  const part = food.slice(i, i + 5000);
  await db.query(
    `INSERT INTO food (kind, name, name_en, cuisine, geom)
     SELECT k, n, e, c, ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography
     FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::float8[], $6::float8[]) AS t(k, n, e, c, lat, lon)`,
    [part.map((s) => s[0]), part.map((s) => s[1]), part.map((s) => s[2]), part.map((s) => s[3]), part.map((s) => s[4]), part.map((s) => s[5])],
  );
}
await db.query("COMMIT");
const n = (await db.query(`SELECT kind, count(*)::int AS n FROM food GROUP BY kind ORDER BY kind`)).rows;
console.log(`カフェ・レストランを入れました：${n.map((r) => `${r.kind === "cafe" ? "カフェ" : "レストラン"} ${r.n}`).join("、")}（${Math.round((Date.now() - t0) / 1000)} 秒）`);
await db.end();
