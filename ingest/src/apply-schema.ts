/**
 * db/schema.sql を DATABASE_URL の DB に流す（Supabase の最初の準備に使う）。
 * 何度流しても同じ結果になるように、schema.sql は IF NOT EXISTS で書いてある。
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
await db.connect();
await db.query(readFileSync(join(HERE, "..", "..", "db", "schema.sql"), "utf-8"));
const rls = await db.query(
  `SELECT relname, relrowsecurity FROM pg_class
   WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'spatial_ref_sys' ORDER BY relname`,
);
console.log("テーブルと RLS：", rls.rows.map((r) => `${r.relname}=${r.relrowsecurity ? "on" : "OFF"}`).join(", "));
await db.end();
