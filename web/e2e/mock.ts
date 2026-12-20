// 画面のテストで使う、サーバーと倉庫の「決まった答え」。実際のサーバーは動かさない。
// 答えの形は web/src/api.ts の型に合わせる（型が違うと、ここで型の確かめが落ちる）
import { expect, test as base, type Page, type Route } from "@playwright/test";
import type * as A from "../src/api";

/** 名所（テスト用の名前と場所）。ルートの歩く時間は画面が場所から計算し直すので、場所は実際に近い所にしてある */
const MINE = [
  { id: "Q1001", name_ja: "テスト城跡A", name_en: "Test Castle A", kind: "castle", lat: 26.2171, lon: 127.7194 },
  { id: "Q1002", name_ja: "テスト庭園B", name_en: "Test Garden B", kind: "garden", lat: 26.2009, lon: 127.7466 },
  { id: "Q1003", name_ja: "テスト神社C", name_en: "Test Shrine C", kind: "shrine", lat: 26.1992, lon: 127.7001 },
  { id: "Q1004", name_ja: "テスト寺D", name_en: "Test Temple D", kind: "temple", lat: 26.2105, lon: 127.7052 },
  { id: "Q1005", name_ja: "テスト博物館E", name_en: "Test Museum E", kind: "museum", lat: 26.2212, lon: 127.6835 },
  { id: "Q1006", name_ja: "テスト名所F", name_en: "Test Spot F", kind: "spot", lat: 26.2301, lon: 127.6902 },
  { id: "Q1007", name_ja: "テスト名所G", name_en: "Test Spot G", kind: "spot", lat: 26.2402, lon: 127.6951 },
  { id: "Q1008", name_ja: "テスト名所H", name_en: "Test Spot H", kind: "spot", lat: 26.2455, lon: 127.7101 },
  { id: "Q1009", name_ja: "テスト名所I", name_en: "Test Spot I", kind: "spot", lat: 26.2511, lon: 127.7202 },
  { id: "Q1010", name_ja: "テスト名所J", name_en: "Test Spot J", kind: "spot", lat: 26.2598, lon: 127.7304 },
];
/** 地名の候補（OpenStreetMap の答えの形） */
const GEO = [
  { name: "テスト地名1", detail: "市", lat: 26.33, lon: 127.8, icon: "🏘️" },
  { name: "テスト地名2", detail: "駅・町", lat: 26.34, lon: 127.81, icon: "🚉" },
  { name: "テスト地名3", detail: "バス停・村", lat: 26.35, lon: 127.82, icon: "🚌" },
  { name: "テスト地名4", detail: "道・区", lat: 26.36, lon: 127.83, icon: "🛣️" },
  { name: "テスト地名5", detail: "区", lat: 26.37, lon: 127.84, icon: "🗾" },
  { name: "テスト地名6", detail: "島", lat: 26.38, lon: 127.85, icon: "📍" },
];
/** 上の検索欄・地名の候補の名所の答え（10件。8件を出して、残りは「もっと見る」で出す） */
const SEARCH = MINE.map((m) => ({ id: m.id, name_ja: m.name_ja, name_en: m.name_en, kind: m.kind, pref_ja: "沖縄県", pref_en: "Okinawa", lat: m.lat, lon: m.lon }));

/** 近くの名所（ルートに入らなかったもの）。15か所あるので、最初は「もっと見る（あと3件）」が出る */
const NEARBY: A.Nearby[] = Array.from({ length: 15 }, (_, i) => ({
  id: `Q2${String(i + 1).padStart(3, "0")}`, name_ja: `テスト近く${i + 1}`, name_en: `Test Nearby ${i + 1}`,
  kind: "spot", lat: 26.22 + i * 0.001, lon: 127.7 + i * 0.001, distanceM: 200 + i * 150, known: i < 3, stayMin: 30,
}));
/** 「歩ける範囲の外の名所も出す」で、あとから読む名所 */
const WIDE: A.Nearby[] = Array.from({ length: 3 }, (_, i) => ({
  id: `Q3${String(i + 1).padStart(3, "0")}`, name_ja: `テスト遠く${i + 1}`, name_en: `Test Far ${i + 1}`,
  kind: "spot", lat: 26.5 + i * 0.01, lon: 127.9, distanceM: 7000 + i * 500, known: false, stayMin: 30,
}));

const stop = (m: (typeof MINE)[number], arriveMin: number, stayMin: number): A.Stop =>
  ({ id: m.id, name_ja: m.name_ja, name_en: m.name_en, kind: m.kind as A.Stop["kind"], lat: m.lat, lon: m.lon, arriveMin, stayMin });
const legs = (list: Array<(typeof MINE)[number]>): A.Leg[] =>
  list.map((m, i) => ({ from: i === 0 ? "start" : list[i - 1].id, to: m.id, walkMin: i === 0 ? 0 : 12, distanceM: i === 0 ? 0 : 900 }));

/** 3案（王道・穴場・ゆったり）。最初の名所は出発地点と同じ場所なので、歩く時間は 0 分 */
function plan(): A.Route[] {
  const classic = [MINE[0], MINE[1], MINE[2]];
  const hidden = [MINE[0], MINE[3], MINE[4]];
  const relaxed = [MINE[0], MINE[5], MINE[6]];
  const story = { ja: "テスト用の説明です。", en: "Test story." };
  return [
    { variant: "classic", title: { ja: "王道", en: "Classic" }, story, chronological: true, breakMin: 0, stayFactor: 1, walkMin: 24, totalMin: 120,
      stops: [stop(classic[0], 0, 30), stop(classic[1], 42, 30), stop(classic[2], 84, 30)], legs: legs(classic) },
    { variant: "hidden", title: { ja: "穴場", en: "Hidden gems" }, story, chronological: true, breakMin: 0, stayFactor: 1, walkMin: 24, totalMin: 120,
      stops: [stop(hidden[0], 0, 30), stop(hidden[1], 42, 30), stop(hidden[2], 84, 30)], legs: legs(hidden) },
    { variant: "relaxed", title: { ja: "ゆったり", en: "Relaxed" }, story, chronological: true, breakMin: 30, stayFactor: 1.5, walkMin: 24, totalMin: 150,
      stops: [stop(relaxed[0], 0, 45), stop(relaxed[1], 57, 45), stop(relaxed[2], 114, 45)], legs: legs(relaxed) },
  ];
}

const META = {
  version: "test", cell: 0.1, total: 15700,
  areas: [{ id: "okinawa", ja: "沖縄", en: "Okinawa", box: { south: 26, west: 127.5, north: 26.9, east: 128.1 } }],
  starts: [{ key: "naha", ja: "那覇", en: "Naha", group_ja: "沖縄", group_en: "Okinawa", lat: 26.2, lon: 127.68 }],
  kinds: { shrine: 40, temple: 40, museum: 20, castle: 10 },
  tags: { sekai_isan: 8, onsen: 5, indoor: 6, sakura100: 5 },
  works: [],
  lists: {},
  cells: {},
};

/** 地図の見た目（白い背景だけ）。地図の絵そのものは、テストに関係しない */
const STYLE = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef3ea" } }], glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf" };

async function answer(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
}

/** /api/* の答え。URL ごとに、決まった答えを返す */
async function handleApi(route: Route) {
  const p = new URL(route.request().url()).pathname.replace(/^\/api/, "");
  if (route.request().method() === "POST" && p === "/routes") {
    const body = route.request().postDataJSON() as { nearbyWide?: boolean };
    // 「歩ける範囲の外の名所も出す」のときは、遠い名所を足した近くの名所だけを返す
    if (body.nearbyWide) return answer(route, { routes: [], notice: null, estimate: null, nearby: [...NEARBY, ...WIDE] });
    return answer(route, { routes: plan(), notice: null, estimate: { ja: "道のりは直線の目安です。", en: "Distances are rough estimates." }, nearby: NEARBY, suggest: [], startUsed: null });
  }
  if (p === "/search") return answer(route, { results: SEARCH });
  if (p === "/geocode") return answer(route, { results: GEO });
  if (p === "/walk") return answer(route, { path: [], legs: [], error: "test" });
  if (p === "/stops-near") return answer(route, { stops: [] });
  if (p === "/food-near") return answer(route, { food: [] });
  if (p === "/hidden") return answer(route, { hidden: [] });
  if (p === "/stamps") return answer(route, { stamps: [] });
  if (p === "/user-spots") return answer(route, { spots: [] });
  if (p === "/seichi-works") return answer(route, { works: [] });
  if (p === "/theme-top") return answer(route, { results: SEARCH.slice(0, 3) });
  return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
}

/**
 * 地図・データ・サーバーの答えを、テスト用に置きかえる。
 * 地図の絵（openfreemap）は白い背景だけ。/data/ の点（PMTiles）は読めなくても、テストは続く。
 */
export async function mockAll(page: Page) {
  // 言葉は日本語で始める（ブラウザの言語が英語でも、テストの文字と合わせる）
  await page.addInitScript(() => { if (!localStorage.getItem("meguri.lang")) localStorage.setItem("meguri.lang", "ja"); });
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.request().url().includes("/styles/")
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(STYLE) })
      : route.fulfill({ status: 404, body: "" }));
  await page.route("**/data/meta.json*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(META) }));
  await page.route("**/data/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route("**/api/**", handleApi);
}

/** 画面を開く。地図の読み込みまで待つ */
export async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
}

/**
 * テストの土台：mockAll を先に入れ、画面に例外が出ていないかを、テストの終わりに確かめる。
 * テストは、この test と expect を import して使う
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockAll(page);
    await use(page);
    expect(errors, "画面に出た例外").toEqual([]);
  },
});
export { expect };
/** テストが画面で探す名所の名前 */
export const NAMES = { first: MINE[0].name_ja, nearbyFirst: NEARBY[0].name_ja, wideFirst: WIDE[0].name_ja };
