// ルート3案を作る入口（POST /api/routes）を、サーバーの外から呼んで確かめる。
// 倉庫（データベース）の代わりに、決まった名所を返す作り物を使う（どこでも動く）。
// 手元の倉庫（Docker）があるときだけ、本物の名所でも1回作ってみる（MEGURI_TEST_LOCAL_DB=1 のとき）。
import { test } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import { createApp } from "./app.js";
import { OVERRUN } from "./route.js";
import type { WalkPairs } from "./walk-table.js";

type Row = Record<string, unknown>;
const place = (id: string, lat: number, lon: number, kind: string, popularity: number): Row => ({
  id, name_ja: id, name_en: id, kind, popularity, lat, lon,
  founded: null, heritage: false, founded_n: 0, heritage_q: [], part_of: [], deity: [], types: [], works: [],
});
// 京都・東山のあたりに、お寺と神社を並べる（だいたい 200〜300m おき）
const PLACES: Row[] = [
  place("T1", 34.9949, 135.7850, "temple", 90), place("T2", 34.9975, 135.7830, "temple", 70),
  place("T3", 35.0000, 135.7810, "temple", 50), place("T4", 35.0025, 135.7790, "temple", 30),
  place("T5", 35.0050, 135.7770, "temple", 10), place("T6", 35.0075, 135.7750, "temple", 5),
  place("S1", 35.0037, 135.7785, "shrine", 80), place("S2", 35.0010, 135.7800, "shrine", 2),
];
const START = { lat: 34.9960, lon: 135.7840 };

/** 倉庫の作り物：候補を取る問い合わせには PLACES を返し、それ以外は空にする。聞かれた SQL は覚えておく */
function fakeDb() {
  const asked: string[] = [];
  const db = {
    query: async (sql: string) => {
      asked.push(sql);
      if (/FROM places p/.test(sql) && /ST_DWithin/.test(sql)) return { rows: PLACES };
      return { rows: [] };
    },
  };
  return { db: db as unknown as pg.Pool, asked };
}

async function post(app: ReturnType<typeof createApp>, body: unknown) {
  const res = await app.request("/api/routes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
}

test("/routes：出発地点と時間がおかしいときは、400 で断る", async () => {
  const app = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async () => new Map() });
  assert.equal((await post(app, { lat: 999, lon: 135, minutes: 120 })).status, 400);
  assert.equal((await post(app, { ...START, minutes: 10 })).status, 400);
  assert.equal((await post(app, { ...START, minutes: 900 })).status, 400);
});

test("/routes：3つの案が、選んだ時間の1割増しまでに収まり、目安の注意が付く", async () => {
  const app = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async () => new Map() });
  const { status, json } = await post(app, { ...START, minutes: 120, pace: "normal", theme: "", avoidCrowds: false });
  assert.equal(status, 200);
  assert.deepEqual(json.routes.map((r: any) => r.variant), ["classic", "hidden", "relaxed"]);
  for (const r of json.routes) {
    assert.ok(r.stops.length > 0, r.variant);
    assert.ok(r.totalMin <= 120 * OVERRUN, `${r.variant} ${r.totalMin}`);
  }
  // 王道と穴場は、同じ名所を使わない
  const classic = new Set(json.routes[0].stops.map((s: any) => s.id));
  assert.ok(json.routes[1].stops.every((s: any) => !classic.has(s.id)));
  // 「＋追加」で使う、近くの名所の一覧と、歩く時間の注意（日本語・英語）
  assert.ok(json.nearby.length > 0);
  assert.match(json.estimate.ja, /目安/);
  assert.match(json.estimate.en, /Open walking directions in Google Maps/);
});

test("/routes：テーマを選ぶと、そのテーマの名所だけでルートを作る", async () => {
  const app = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async () => new Map() });
  const { json } = await post(app, { ...START, minutes: 180, pace: "normal", theme: "神社", avoidCrowds: false });
  assert.ok(json.routes.length > 0);
  for (const r of json.routes) for (const s of r.stops) assert.equal(s.kind, "shrine");
});

test("/routes：名所どうしの歩く時間には、道のりの表を使う（表を読めないときは、直線の目安で作る）", async () => {
  // どの名所どうしも、表では 900m とする
  const pairs: WalkPairs = new Map();
  for (const a of PLACES) for (const b of PLACES) if (a.id !== b.id) pairs.set(`${a.id}|${b.id}`, 900);
  let askedIds: string[] = [];
  const app = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async (ids) => { askedIds = ids; return pairs; } });
  const { json } = await post(app, { ...START, minutes: 240, pace: "normal", theme: "", avoidCrowds: false });
  assert.ok(askedIds.length === PLACES.length, "候補の名所すべてについて、表を引く");
  const legs = json.routes[0].legs;
  assert.ok(legs.length >= 2);
  // 最初の区間は出発地点からなので目安。名所どうしの区間は、表の 900m（4km/h で 14分）
  for (const l of legs.slice(1)) { assert.equal(l.distanceM, 900); assert.equal(l.walkMin, 14); }

  // 表が読めない（倉庫の不調など）ときも、ルートは直線の目安で作る
  const broken = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async () => { throw new Error("db down"); } });
  const r2 = await post(broken, { ...START, minutes: 240, pace: "normal", theme: "", avoidCrowds: false });
  assert.equal(r2.status, 200);
  assert.ok(r2.json.routes.length > 0);
});

test("/routes：地域から選んだとき（startAt: spot）は、テーマに合う名所から歩き始める", async () => {
  const app = createApp(fakeDb().db, { checkinRadiusM: 50, loadWalkPairs: async () => new Map() });
  const { json } = await post(app, { ...START, minutes: 120, pace: "normal", theme: "お寺", avoidCrowds: false, startAt: "spot" });
  assert.ok(json.startUsed);
  for (const r of json.routes) {
    assert.equal(r.stops[0].id, json.startUsed.id);
    assert.equal(r.legs[0].walkMin, 0);
  }
});

// 手元の倉庫（Docker の meguri-db）で、本物の名所から作れるかを1回だけ確かめる。ふだんは飛ばす
test("/routes：手元の倉庫の本物の名所で、京都駅から3案が作れる", { skip: process.env.MEGURI_TEST_LOCAL_DB !== "1" }, async () => {
  const { default: pgMod } = await import("pg");
  const pool = new pgMod.Pool({ connectionString: "postgres://meguri:meguri_dev@localhost:5432/meguri", max: 2 });
  try {
    const app = createApp(pool, { checkinRadiusM: 50 });
    const { status, json } = await post(app, { lat: 34.9858, lon: 135.7588, minutes: 180, pace: "normal", theme: "お寺", avoidCrowds: false, startAt: "spot" });
    assert.equal(status, 200);
    assert.equal(json.routes.length, 3);
    for (const r of json.routes) assert.ok(r.totalMin <= 180 * OVERRUN && r.stops.length >= 2, `${r.variant} ${r.stops.length} ${r.totalMin}`);
  } finally {
    await pool.end();
  }
});
