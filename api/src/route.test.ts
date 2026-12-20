import { test } from "node:test";
import assert from "node:assert/strict";
import { haversineM, nearbyList, OVERRUN, parseTheme, planRoutes, stayFactorOf, tagsOf, straightLineWalk, type Candidate } from "./route.js";
import { tableWalk } from "./walk-table.js";

test("事実からテーマを決める（時代・国宝・霊場・阿弥陀）", () => {
  assert.deepEqual(tagsOf({ founded: 798, heritage: ["Q1139795"], partOf: ["西国三十三箇所"], deity: ["千手観音"] }), ["era_heian", "kokuho", "reijo"]);
  assert.deepEqual(tagsOf({ founded: 1606, heritage: ["Q11579194"], partOf: ["京都五山"], deity: ["阿弥陀如来"] }), ["era_edo", "amida"]);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [] }), []);
  // 世界遺産（暫定リストは入れない）・100名城・雨の日
  assert.deepEqual(tagsOf({ founded: null, heritage: ["Q43113623"], partOf: ["日本100名城"], deity: [] }), ["sekai_isan", "meijo100"]);
  assert.deepEqual(tagsOf({ founded: null, heritage: ["Q1459900"], partOf: ["続日本100名城"], deity: [] }), ["meijo100_zoku"]);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [], kind: "museum", types: ["美術館"] }), ["indoor"]);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [], kind: "museum", types: ["野外博物館"] }), []);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [], kind: "museum", types: ["博物館", "動物園"] }), []);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [], kind: "museum", types: [] }), []);
  assert.deepEqual(tagsOf({ founded: null, heritage: [], partOf: [], deity: [], kind: "temple", types: ["博物館"] }), []);
  assert.deepEqual(
    tagsOf({ founded: null, heritage: [], partOf: [], deity: [], works: [{ type: "anime", key: "a" }, { type: "anime", key: "b" }, { type: "game", key: "g" }] }),
    ["anime", "work:a", "work:b", "game", "work:g"]);
});

test("事実のテーマでは、そのタグを持つスポットだけを使う", () => {
  const tagged = [
    c("T1", 35.0040, 135.7790, { tags: ["kokuho"] }), c("T2", 35.0050, 135.7800, { tags: ["kokuho"] }),
    c("N1", 35.0038, 135.7786, { popularity: 999 }), c("N2", 35.0045, 135.7795, { popularity: 999 }),
  ];
  const routes = planRoutes(tagged, { start, minutes: 240, pace: "normal", kinds: null, tag: "kokuho", historyBoost: false, avoidCrowds: false });
  assert.ok(routes.length > 0);
  for (const r of routes) for (const s of r.stops) assert.match(s.id, /^T/);
});

const start = { lat: 35.0037, lon: 135.7785 }; // 八坂神社のあたり
const c = (id: string, lat: number, lon: number, extra: Partial<Candidate> = {}): Candidate => ({
  id, name_ja: id, name_en: id, kind: "temple", popularity: 10, founded: null, heritage: false, lat, lon, ...extra,
});
const cands: Candidate[] = [
  c("Q1", 34.9949, 135.7850, { popularity: 80, founded: 778, heritage: true }),
  c("Q2", 35.0037, 135.7785, { kind: "shrine", popularity: 60, founded: 656 }),
  c("Q3", 35.0055, 135.7805, { popularity: 40, founded: 1175 }),
  c("Q4", 35.0113, 135.7940, { popularity: 50, founded: 1291 }),
  c("Q5", 35.0270, 135.7982, { popularity: 70, founded: 1490 }),
  c("Q6", 35.0010, 135.7790, { popularity: 2 }),
  c("Q7", 35.0000, 135.7760, { popularity: 1, kind: "shrine" }),
];

test("距離：清水寺〜八坂神社はおよそ1.2km", () => {
  const d = haversineM({ lat: 34.9949, lon: 135.7850 }, start);
  assert.ok(d > 1000 && d < 1400, String(d));
});

test("3案が時間の1割までの超過に収まり、王道と穴場でスポットが重ならない", () => {
  const routes = planRoutes(cands, { start, minutes: 180, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.equal(routes.length, 3);
  for (const r of routes) assert.ok(r.totalMin <= 180 * OVERRUN, `${r.variant} ${r.totalMin}`);
  const classic = new Set(routes[0].stops.map((s) => s.id));
  assert.ok(routes[1].stops.every((s) => !classic.has(s.id)));
});

test("ゆったりの滞在は、歩くペースの倍率と重ねない（ゆっくりでも1.5倍だけ）", () => {
  assert.equal(stayFactorOf("slow", "relaxed"), 1.5);
  assert.equal(stayFactorOf("slow", "classic"), 1.2);
});

test("時間が短いと、スポットは少なくなる", () => {
  const short = planRoutes(cands, { start, minutes: 45, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  const long = planRoutes(cands, { start, minutes: 240, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.ok(short[0].stops.length < long[0].stops.length);
});

test("近い順にめぐる：次の名所は、まだ行っていない中でいちばん近い所", () => {
  const walk = straightLineWalk("normal");
  const routes = planRoutes(cands, { start, minutes: 600, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  for (const r of routes) {
    const ids = new Set(r.stops.map((s) => s.id));
    let here: { lat: number; lon: number } = start;
    for (const s of r.stops) {
      const nearest = cands.filter((x) => ids.has(x.id)).sort((a, b) => walk(here, a).minutes - walk(here, b).minutes)[0];
      assert.equal(s.id, nearest.id, `${r.variant}`);
      ids.delete(s.id); here = s;
    }
  }
});

test("王道はよく知られている半分、穴場は残りの半分から選ぶ", () => {
  const routes = planRoutes(cands, { start, minutes: 600, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  const known = new Set(["Q1", "Q5", "Q2", "Q4"]); // 人気 80・70・60・50
  assert.ok(routes[0].stops.every((s) => known.has(s.id)));
  assert.ok(routes[1].stops.every((s) => !known.has(s.id)));
});

// 穴場の埋め合わせを試す名所：よく知られた4つ（K）は出発地点の近くに並び、
// あまり知られていない4つ（H）は、1つだけ近くて、残りは歩いて行けないほど遠い
const fill: Candidate[] = [
  c("K1", 35.0020, 135.7800, { popularity: 50 }), c("K2", 35.0040, 135.7800, { popularity: 60 }),
  c("K3", 35.0060, 135.7800, { popularity: 70 }), c("K4", 35.0080, 135.7800, { popularity: 80 }),
  c("H1", 35.0000, 135.7820, { popularity: 1 }),
  c("H2", 35.2000, 135.7800, { popularity: 1 }), c("H3", 35.2100, 135.7800, { popularity: 1 }), c("H4", 35.2200, 135.7800, { popularity: 1 }),
];
const fillStart = { lat: 35.0, lon: 135.78 };

test("穴場は、あまり知られていない名所で時間が余ったら、王道で使わなかった名所で埋める", () => {
  const routes = planRoutes(fill, { start: fillStart, minutes: 120, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  const classic = routes.find((r) => r.variant === "classic")!;
  const hidden = routes.find((r) => r.variant === "hidden")!;
  // 王道は時間で止まり、よく知られた名所が1つ残る
  assert.ok(classic.stops.length < 4, classic.stops.map((s) => s.id).join());
  // 穴場は、近くの H1 を先に入れ、そのあと王道で使わなかった K で埋める
  assert.equal(hidden.stops[0].id, "H1");
  assert.ok(hidden.stops.length > 1, hidden.stops.map((s) => s.id).join());
  assert.ok(hidden.stops.slice(1).every((s) => s.id.startsWith("K")));
  // 王道と同じ名所は使わず、時間の1割までの超過に収まる
  const used = new Set(classic.stops.map((s) => s.id));
  assert.ok(hidden.stops.every((s) => !used.has(s.id)));
  assert.ok(hidden.totalMin <= 120 * OVERRUN, String(hidden.totalMin));
});

test("あまり知られていない名所で時間が足りるときは、穴場に、よく知られた名所を入れない", () => {
  const routes = planRoutes(fill, { start: fillStart, minutes: 45, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  const hidden = routes.find((r) => r.variant === "hidden")!;
  assert.deepEqual(hidden.stops.map((s) => s.id), ["H1"]);
});

test("混雑を避けるときは、穴場の埋め合わせでも、いちばん知られている名所を使わない", () => {
  // いちばん知られている2つ（A・B）を、出発地点のすぐそばに置く
  const crowd: Candidate[] = [
    c("A", 35.0005, 135.7800, { popularity: 99 }), c("B", 35.0010, 135.7800, { popularity: 98 }),
    c("C", 35.0060, 135.7800, { popularity: 60 }), c("D", 35.0080, 135.7800, { popularity: 50 }),
    c("H1", 35.0000, 135.7820, { popularity: 1 }),
    c("H2", 35.2000, 135.7800, { popularity: 1 }), c("H3", 35.2100, 135.7800, { popularity: 1 }), c("H4", 35.2200, 135.7800, { popularity: 1 }),
  ];
  for (const minutes of [60, 120, 240]) {
    const routes = planRoutes(crowd, { start: fillStart, minutes, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: true });
    for (const r of routes.filter((x) => x.variant !== "relaxed")) {
      assert.ok(r.stops.every((s) => s.id !== "A" && s.id !== "B"), `${minutes} ${r.variant} ${r.stops.map((s) => s.id).join()}`);
    }
  }
});

test("合う名所が少ない（作品の舞台など）ときは、王道で全部をめぐる", () => {
  const two = cands.slice(0, 2);
  const routes = planRoutes(two, { start, minutes: 600, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.equal(routes[0].stops.length, 2);
});

test("近くの名所の一覧は、出発地点から近い順で、よく知られている印が付く", () => {
  const list = nearbyList(cands, { start, minutes: 180, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.equal(list[0].id, "Q2");
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].distanceM <= list[i].distanceM);
  assert.equal(list.find((x) => x.id === "Q1")?.known, true);
  assert.equal(list.find((x) => x.id === "Q7")?.known, false);
});

test("テーマの言葉から種類を読み取る（AIなし）", () => {
  assert.deepEqual(parseTheme("神社めぐり").kinds, ["shrine"]);
  assert.equal(parseTheme("歴史").historyBoost, true);
  assert.equal(parseTheme("スラムダンク 聖地").unsupported, "anime");
  assert.equal(parseTheme("").kinds, null);
  assert.equal(parseTheme("").unsupported, null);
  assert.equal(parseTheme("スラムダンク").unsupported, "unknown");
});

test("テーマを指定したら、テーマに合うスポットだけを選ぶ", () => {
  const routes = planRoutes(cands, { start, minutes: 240, pace: "normal", kinds: ["shrine"], historyBoost: false, avoidCrowds: false });
  for (const r of routes) for (const s of r.stops) assert.equal(s.kind, "shrine");
  // 季節の一覧
  assert.ok(tagsOf({ founded: null, heritage: [], partOf: ["日本さくら名所100選"], deity: [], works: [] }).includes("sakura100"));
});

test("始めの名所を決めたら、どの案もそこが1番目になる", () => {
  const routes = planRoutes(cands, { start: { lat: 35.0270, lon: 135.7982 }, minutes: 180, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false, first: "Q5" });
  assert.ok(routes.length > 0);
  for (const r of routes) {
    assert.equal(r.stops[0].id, "Q5");
    assert.ok(r.totalMin <= 180, `${r.variant} ${r.totalMin}`);
  }
});

test("始めの名所が古くないときは「古い順」と言わない", () => {
  // Q5（1490年）から始めると、ほかの名所（778年など）のほうが古い
  const routes = planRoutes(cands, { start: { lat: 35.0270, lon: 135.7982 }, minutes: 360, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false, first: "Q5" });
  for (const r of routes) assert.equal(r.chronological, false);
});

test("表の道のりを使うと、歩く時間が道のりに合わせて変わる。表にない組は直線のまま", () => {
  const req = { start, minutes: 600, pace: "normal" as const, kinds: null, historyBoost: false, avoidCrowds: false };
  const a = c("A1", 35.0037, 135.7785), b = c("B1", 35.0055, 135.7805);
  // 表の道のりが直線の2倍なら、歩く時間も2倍になる（速さは normal の 4km/h）
  const pairs = new Map([["A1|B1", 4000]]);
  const w = tableWalk(pairs, "normal");
  assert.equal(w(a, b).meters, 4000);
  assert.ok(Math.abs(w(a, b).minutes - 60) < 1e-9);
  // 向きが逆の組も見る
  assert.equal(w(b, a).meters, 4000);
  // 表にない組（直線×1.3 のまま）
  const straight = straightLineWalk("normal");
  assert.deepEqual(w(a, c("Z", 35.02, 135.80)), straight(a, c("Z", 35.02, 135.80)));
  // 出発地点（id がない）は直線のまま
  assert.deepEqual(w(start, b), straight(start, b));
  // 歩く時間は planRoutes にも効く：表で道のりを長くすると、同じ名所でも歩く時間が増える
  const fast = planRoutes(cands, req, straightLineWalk("normal"));
  const slowPairs = new Map<string, number>();
  for (const x of cands) for (const y of cands) slowPairs.set(`${x.id}|${y.id}`, 20000);
  const slow = planRoutes(cands, req, tableWalk(slowPairs, "normal"));
  assert.ok(slow[0].walkMin > fast[0].walkMin, `${slow[0].walkMin} ${fast[0].walkMin}`);
  // 最初の区間は出発地点からなので直線のまま。名所どうしの区間は表の道のり
  assert.ok(slow[0].legs.length >= 2);
  for (const l of slow[0].legs.slice(1)) assert.equal(l.distanceM, 20000);
});
