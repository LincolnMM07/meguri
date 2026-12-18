import { test } from "node:test";
import assert from "node:assert/strict";
import { haversineM, parseTheme, planRoutes, twoOpt, straightLineWalk, type Candidate } from "./route.js";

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

test("3案が時間内に収まり、王道と穴場でスポットが重ならない", () => {
  const routes = planRoutes(cands, { start, minutes: 180, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.equal(routes.length, 3);
  for (const r of routes) assert.ok(r.totalMin <= 180, `${r.variant} ${r.totalMin}`);
  const classic = new Set(routes[0].stops.map((s) => s.id));
  assert.ok(routes[1].stops.every((s) => !classic.has(s.id)));
});

test("時間が短いと、スポットは少なくなる", () => {
  const short = planRoutes(cands, { start, minutes: 45, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  const long = planRoutes(cands, { start, minutes: 240, pace: "normal", kinds: null, historyBoost: false, avoidCrowds: false });
  assert.ok(short[0].stops.length < long[0].stops.length);
});

test("2-opt で順番を整えると、歩く時間は長くならない", () => {
  const walk = straightLineWalk("normal");
  const bad = [cands[4], cands[0], cands[3], cands[1]];
  const len = (o: Candidate[]) => o.reduce((acc, x, i) => acc + walk(i ? o[i - 1] : start, x).minutes, 0);
  assert.ok(len(twoOpt(start, bad, walk)) <= len(bad));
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
});
