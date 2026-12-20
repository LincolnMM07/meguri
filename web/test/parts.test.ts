// 画面の部品の道具（文字の書き出し・リンク・営業時間・料理の名前）を確かめる
import "./setup";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cuisineOf, hoursText, isFood } from "../src/food";
import { cellKey, esc, metersTo, safeUrl } from "../src/util";

test("画面に出す文字は、HTML として読まれないようにする", () => {
  assert.equal(esc(`<img src=x onerror="a">&'`), "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;");
});

test("リンクは http(s) だけを通す", () => {
  assert.equal(safeUrl("https://example.org/a"), "https://example.org/a");
  assert.equal(safeUrl("javascript:alert(1)"), "#");
  assert.equal(safeUrl("data:text/html,x"), "#");
});

test("区画のキー（ingest の load.ts と同じ決め方）", () => {
  assert.equal(cellKey(35.0, 135.78, 0.1), "350_1357");
  assert.equal(cellKey(-0.05, 0.05, 0.1), "-1_0");
});

test("2点の距離（まっすぐ）", () => {
  const m = metersTo({ lat: 35, lon: 135 }, { lat: 35.01, lon: 135 });
  assert.ok(Math.abs(m - 1112) < 5, `約1.1km のはず：${m}`);
});

test("営業時間：曜日と月だけを日本語にする（意味は変えない）", () => {
  assert.equal(hoursText("Mo-Fr 09:00-17:00"), "月-金 09:00-17:00");
  assert.equal(hoursText("24/7"), "24時間");
  assert.equal(hoursText("Mo-Sa 11:00-21:00; Su off"), "月-土 11:00-21:00 ／ 日 休み");
});

test("料理の種類：よくあるものだけ言葉にする", () => {
  assert.equal(cuisineOf("ramen;japanese", "ja"), "ラーメン・和食");
  assert.equal(cuisineOf("coffee_shop", "en"), "coffee shop");
  assert.equal(cuisineOf(null, "ja"), "");
  assert.equal(cuisineOf("unknown_food", "ja"), "");
});

test("カフェ・レストランは「food:」で始まる", () => {
  assert.equal(isFood("food:node/1"), true);
  assert.equal(isFood("Q123"), false);
});
