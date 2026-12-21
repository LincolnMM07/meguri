import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeGeo } from "./geocode.js";

test("同じ名前の駅・商店街は、種類と住所で区別できる", () => {
  const out = shapeGeo([
    { display_name: "近鉄四日市駅, 諏訪栄町, 四日市市, 三重県, 510-0064, 日本", name: "近鉄四日市駅", lat: "34.97", lon: "136.62", category: "railway", type: "station" },
    { display_name: "近鉄四日市, 二番街商店街, 諏訪栄町, 四日市市, 三重県, 日本", name: "近鉄四日市", lat: "34.96", lon: "136.62", category: "highway", type: "pedestrian" },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, "近鉄四日市駅");
  assert.equal(out[0].detail, "駅・諏訪栄町, 四日市市, 三重県");
  assert.equal(out[1].detail, "道・二番街商店街, 諏訪栄町, 四日市市, 三重県");
  assert.equal(out[0].icon, "🚉");
  assert.equal(out[1].icon, "🛣️");
});

test("同じ名前で、種類も住所も同じ表示のものは1つにまとめる", () => {
  const row = { display_name: "近鉄四日市, 二番街商店街, 諏訪栄町, 四日市市, 三重県, 日本", name: "近鉄四日市", lat: "34.96", lon: "136.62", category: "highway", type: "pedestrian" };
  const out = shapeGeo([row, { ...row, lat: "34.9601", lon: "136.6201" }]);
  assert.equal(out.length, 1);
});

test("住所が長いときは、いちばん細かい所と、都道府県などの大きい所を残す", () => {
  const [x] = shapeGeo([{ display_name: "テスト名所, A町, B区, C市, D郡, E県, 日本", name: "テスト名所", lat: "35", lon: "135", category: "tourism" }]);
  assert.equal(x.detail, "観光・A町, C市, D郡, E県");
});

test("名前が無いときは、表示の最初の部分を名前にする。郵便番号と「日本」は出さない", () => {
  const [x] = shapeGeo([{ display_name: "テスト町, 〒100-0001, 日本", lat: "35", lon: "135" }]);
  assert.equal(x.name, "テスト町");
  assert.equal(x.detail, "");
});

test("英語の画面向けの説明は、種類を英語にする（住所はそのまま）", () => {
  const [bus, none] = shapeGeo([
    { display_name: "京都駅前, 塩小路通, 下京区, 京都市, 京都府, 600-8216, 日本", name: "京都駅前", lat: "34.98", lon: "135.75", category: "highway", type: "bus_stop" },
    { display_name: "テスト町, 日本", lat: "35", lon: "135" },
  ]);
  assert.equal(bus.detail, "バス停・塩小路通, 下京区, 京都市, 京都府");
  assert.equal(bus.detail_en, "Bus stop · 塩小路通, 下京区, 京都市, 京都府");
  assert.equal(none.detail_en, "");
});
