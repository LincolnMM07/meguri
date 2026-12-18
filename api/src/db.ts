import pg from "pg";
import { SUPABASE_ROOT_CA } from "./supabase-ca.js";

const LOCAL_URL = "postgres://meguri:meguri_dev@localhost:5432/meguri";

/**
 * 接続先に合わせた SSL の設定。
 * Supabase には、Supabase のルート証明書で相手を確かめたうえで、暗号化してつなぐ。
 * ローカルの Docker は SSL なし。
 * ※ 接続文字列に sslmode を書くと、pg はそちらを優先してこの設定を上書きするので、書かないこと。
 */
export function sslFor(url: string): pg.ConnectionConfig["ssl"] {
  const host = new URL(url).hostname;
  if (host.endsWith(".supabase.com") || host.endsWith(".supabase.co")) {
    return { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true };
  }
  return undefined;
}

export function createPool() {
  const connectionString = process.env.DATABASE_URL ?? LOCAL_URL;
  return new pg.Pool({
    connectionString,
    ssl: sslFor(connectionString),
    // Lambda は1つの入れ物で同時に1件しか処理しないので、1本で足りる（Supabase の接続数を使いすぎない）
    max: Number(process.env.PG_POOL_MAX ?? 5),
  });
}
