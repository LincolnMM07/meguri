import { test } from "node:test";
import assert from "node:assert/strict";
import { detectKind, notAVisitPlace } from "./templates.js";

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
  // 訪ねる名所ではないもの
  assert.equal(notAVisitPlace(["廃止された博物館", "美術館"], "museum", false), "閉館した博物館");
  assert.equal(notAVisitPlace(["日本の城", "破壊・解体された建築物または構造物"], "castle", false), null);
  assert.equal(notAVisitPlace(["刑務所", "破壊・解体された建築物または構造物"], "spot", false), "今は無い建物");
  assert.equal(notAVisitPlace(["放送局"], "spot", false), "ふだんの仕事の建物");
  assert.equal(notAVisitPlace(["名数2", "市街地空爆"], "spot", false), "出来事（場所ではない）");
  assert.equal(notAVisitPlace(["日本の小学校", "震災遺構"], "spot", false), null);
  assert.equal(notAVisitPlace(["日本の小学校"], "spot", true), null);
  assert.equal(detectKind(["砂州"], { religion: "shinto" }), "shrine");
});
