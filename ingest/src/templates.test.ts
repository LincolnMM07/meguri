import { test } from "node:test";
import assert from "node:assert/strict";
import { detectKind } from "./templates.js";

test("グスク（沖縄の城）は城として扱う", () => {
  assert.equal(detectKind(["グスク", "博物館"], {}), "castle");
});

test("名前が違うときは OSM の印を渡さないので、Wikidata の分類だけで決まる（天橋立）", () => {
  assert.equal(detectKind(["砂州"], {}), "spot");
  assert.equal(detectKind(["道の駅"], {}), "roadside");
  assert.equal(detectKind(["温泉"], {}), "onsen");
  assert.equal(detectKind(["寺院", "温泉"], {}), "temple");
  assert.equal(detectKind(["公園", "道の駅"], {}), "garden");
  assert.equal(detectKind(["博物館", "道の駅"], {}), "museum");
  assert.equal(detectKind(["砂州"], { religion: "shinto" }), "shrine");
});
