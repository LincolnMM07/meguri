// ルートの画面の大事な流れ（探す → ＋追加・✕ 外す → もっと見る）の計算を確かめる
import "./setup";
import { test } from "node:test";
import assert from "node:assert/strict";
import type * as api from "../src/api";
import { composeHits, fmtMin, insertPos, matchStarts, mergeNearby, overNote, retime, storyOf, walkM } from "../src/route-calc";

// 京都駅のあたり（東へ約 1km ずつ並べた名所）
const start = { lat: 34.985, lon: 135.758 };
const stop = (id: string, lon: number, stayMin = 30): api.Stop =>
  ({ id, name_ja: id, name_en: null, kind: "temple", lat: 34.985, lon, arriveMin: 0, stayMin });
const route = (stops: api.Stop[], variant: api.Route["variant"] = "classic"): api.Route => ({
  variant, stops, legs: [], walkMin: 0, totalMin: 0, chronological: false, breakMin: 0, stayFactor: 1,
  title: { ja: "", en: "" }, story: { ja: "", en: "" }, estimate: true,
});

test("歩く道のりは、まっすぐの距離の1.3倍（サーバーの目安と同じ）", () => {
  // 経度 0.011 度 ≒ 1.0km（北緯35度）
  const m = walkM(start, { lat: 34.985, lon: 135.769 });
  assert.ok(m > 1250 && m < 1400, `約1.3km のはず：${m}`);
  assert.equal(walkM(start, start), 0);
});

test("名所を足すと、歩く時間・到着の目安・合計が計算し直される", () => {
  const a = stop("A", 135.769), b = stop("B", 135.780);
  const one = retime(route([a]), [a], start, "normal");
  const two = retime(route([a]), [a, b], start, "normal");
  assert.equal(two.stops.length, 2);
  assert.equal(two.legs.length, 2);
  assert.equal(two.legs[0].from, "start");
  assert.equal(two.legs[1].from, "A");
  // 2番目に着くのは、1番目に着いて30分いたあと
  assert.ok(two.stops[1].arriveMin >= two.stops[0].arriveMin + 30);
  assert.ok(two.totalMin > one.totalMin);
  // 元のルートの名所は書きかえない
  assert.equal(a.arriveMin, 0);
});

test("ゆっくり歩くと、歩く時間が長くなる", () => {
  const a = stop("A", 135.78);
  const slow = retime(route([a]), [a], start, "slow");
  const fast = retime(route([a]), [a], start, "fast");
  assert.ok(slow.walkMin > fast.walkMin);
});

test("ゆったりコースの休憩は、合計の時間に入る", () => {
  const a = stop("A", 135.769);
  const r = { ...route([a], "relaxed"), breakMin: 30 };
  const plain = retime(route([a]), [a], start, "normal");
  assert.equal(retime(r, [a], start, "normal").totalMin, plain.totalMin + 30);
});

test("＋追加：いちばん遠回りにならない所に入れる", () => {
  const a = stop("A", 135.769), c = stop("C", 135.791);
  // A と C のあいだにある B は、A のあと（2番目）に入る
  assert.equal(insertPos(start, [a, c], stop("B", 135.780), false), 1);
  // C より先にある D は、いちばん後ろに入る
  assert.equal(insertPos(start, [a, c], stop("D", 135.802), false), 2);
  // 出発地点の西にある W は、いちばん前に入る
  assert.equal(insertPos(start, [a, c], stop("W", 135.747), false), 0);
  // 始めの名所が決まっているときは、その前には入れない
  assert.equal(insertPos(start, [a, c], stop("W", 135.747), true), 1);
});

test("✕ 外す：名所を外すと、残りの名所でルートが作り直される", () => {
  const a = stop("A", 135.769), b = stop("B", 135.780), c = stop("C", 135.791);
  const full = retime(route([a, b, c]), [a, b, c], start, "normal");
  const less = retime(full, full.stops.filter((s) => s.id !== "B"), start, "normal");
  assert.deepEqual(less.stops.map((s) => s.id), ["A", "C"]);
  assert.ok(less.totalMin < full.totalMin);
  assert.match(less.story.ja, /^2か所/);
});

test("＋追加・✕ 外すでも、変わらない区間は前の道のり（道のりの表・道順）を使う", () => {
  const a = stop("A", 135.769), b = stop("B", 135.780), c = stop("C", 135.791);
  const full = retime(route([a, b, c]), [a, b, c], start, "normal");
  // 道に沿った道のりが取れたつもりで、区間の道のりを「まっすぐ × 1.3」と違う値にする
  full.legs[0].distanceM = 2000; // 出発地点 → A
  full.legs[2].distanceM = 3000; // B → C
  // A を外すと、出発地点 → B は新しい区間（目安）、B → C は前の 3000m のまま（4km/h で 45分）
  const noA = retime(full, full.stops.filter((s) => s.id !== "A"), start, "normal");
  assert.equal(noA.legs[0].distanceM, Math.round(walkM(start, b)));
  assert.equal(noA.legs[1].distanceM, 3000);
  assert.equal(noA.legs[1].walkMin, 45);
  // C を外すと、出発地点 → A は前の 2000m のまま（30分）
  const noC = retime(full, full.stops.filter((s) => s.id !== "C"), start, "normal");
  assert.equal(noC.legs[0].distanceM, 2000);
  assert.equal(noC.legs[0].walkMin, 30);
  // 名所どうしは、逆向きに歩いても同じ道のりを使う（C → B）
  const back = retime(full, [full.stops[0], full.stops[2], full.stops[1]], start, "normal");
  assert.equal(back.legs[2].distanceM, 3000);
});

test("選んだ時間より長いときの一言：長い分をすべて道のりのせいにはしない", () => {
  assert.equal(overNote(0, 5), null);
  assert.equal(overNote(-3, 0), null);
  // 道のりで短くなったのに、作るときの1割の余裕で長い：道のりの話はしない
  assert.equal(overNote(7, -2)!.ja, "選んだ時間より約7分長いルートです。");
  assert.ok(!overNote(7, 0)!.en.includes("roads"));
  // 道のりで長くなったときは、その分を分けて書く
  assert.equal(overNote(10, 3)!.ja, "選んだ時間より約10分長いルートです（実際の道のりで計算すると、目安より約3分長くなりました）。");
  assert.match(overNote(10, 3)!.en, /about 10 min longer.*about 3 min more/);
});

test("説明文：1か所と、何か所かのとき", () => {
  const a = stop("A", 135.769), b = stop("B", 135.780);
  assert.match(storyOf(retime(route([a]), [a], start, "normal")).ja, /^1か所・約\d+分。Aをたずねます。$/);
  const two = retime(route([a, b], "hidden"), [a, b], start, "normal");
  assert.match(storyOf(two).ja, /AからBへ歩きます。人の少ない名所を中心に選びました。$/);
  assert.match(storyOf(two).en, /^2 stops, /);
});

test("時間の書き方", () => {
  assert.equal(fmtMin(45), "45分");
  assert.equal(fmtMin(60), "1時間");
  assert.equal(fmtMin(135), "2時間15分");
});

test("① 探す：最初は名所3件と地名4件、「もっと見る」で全部", () => {
  const p = (name: string) => ({ name });
  const mine = ["国営沖縄記念公園", "平和祈念公園", "沖縄県立博物館・美術館", "沖縄県平和祈念資料館", "首里城"].map(p);
  const geo = ["沖縄", "沖縄市", "沖縄県庁", "沖縄駅", "沖縄IC"].map(p);
  const { hits, all, best } = composeHits(mine, geo, "沖縄");
  assert.equal(hits.length, 7);
  assert.deepEqual(hits.slice(0, 3).map((x) => x.name), ["国営沖縄記念公園", "平和祈念公園", "沖縄県立博物館・美術館"]);
  assert.equal(all.length, 10);
  // 名前がぴったり合う地名を選ぶ
  assert.equal(best?.name, "沖縄");
  // ぴったり合うものがなければ、地名の1番目
  assert.equal(composeHits(mine, geo, "おきなわ").best?.name, "沖縄");
  // 地名がなければ、めぐりの名所の1番目
  assert.equal(composeHits(mine, [], "おきなわ").best?.name, "国営沖縄記念公園");
  assert.equal(composeHits([], [], "x").best, undefined);
});

test("近くの名所の「もっと見る」：同じ名所を2回入れず、近い順に並べる", () => {
  const n = (id: string, distanceM: number) => ({ id, distanceM });
  const merged = mergeNearby([n("A", 500), n("B", 3000)], [n("B", 3000), n("C", 12000), n("D", 1500)]);
  assert.deepEqual(merged.map((x) => x.id), ["A", "D", "B", "C"]);
  assert.deepEqual(mergeNearby([], []), []);
});

test("出発の駅は、日本語でも英語でも、「駅」「Station」やかっこの有無を問わずに見つかる", () => {
  const starts = [
    { key: "kyoto", ja: "京都駅", en: "Kyoto Station", group_ja: "京都市の中心", group_en: "Central Kyoto", lat: 34.98556, lon: 135.75861 },
    { key: "gionshijo", ja: "祇園四条駅（京阪）", en: "Gion-Shijo Station (Keihan)", group_ja: "京都市の中心", group_en: "Central Kyoto", lat: 35.0038, lon: 135.772 },
  ];
  const [en] = matchStarts(starts, "kyoto station", "en");
  assert.equal(en.name, "Kyoto Station");
  assert.equal(en.detail, "Station · Central Kyoto");
  assert.deepEqual(en.bi, { ja: "京都駅", en: "Kyoto Station" });
  assert.equal(matchStarts(starts, "京都", "ja")[0]?.detail, "駅・京都市の中心");
  assert.equal(matchStarts(starts, "Gion Shijo", "en")[0]?.name, "Gion-Shijo Station (Keihan)");
  assert.equal(matchStarts(starts, "祇園四条", "ja")[0]?.name, "祇園四条駅（京阪）");
  // 一部だけ合うものは出さない（地名の検索に任せる）
  assert.equal(matchStarts(starts, "京", "ja").length, 0);
  assert.equal(matchStarts(starts, "  ", "en").length, 0);
});
