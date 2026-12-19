import { test } from "node:test";
import assert from "node:assert/strict";
import { detectKind } from "./templates.js";

test("グスク（沖縄の城）は城として扱う", () => {
  assert.equal(detectKind(["グスク", "博物館"], {}), "castle");
});

test("名前が違うときは OSM の印を渡さないので、Wikidata の分類だけで決まる（天橋立）", () => {
  assert.equal(detectKind(["砂州"], {}), "spot");
  assert.equal(detectKind(["砂州"], { religion: "shinto" }), "shrine");
});
