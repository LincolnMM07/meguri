import { test } from "node:test";
import assert from "node:assert/strict";
import { AREAS, insidePolygon, tilesOf, type Geo } from "./area.js";

test("タイル：県の四角をすき間なく分け、名前は位置から決まる", () => {
  const a = AREAS.kyoto;
  const tiles = tilesOf(a);
  assert.equal(tiles.length, Math.ceil((a.box.north - a.box.south) / a.tile - 1e-9) * Math.ceil((a.box.east - a.box.west) / a.tile - 1e-9));
  assert.equal(new Set(tiles.map((t) => t.id)).size, tiles.length);
  assert.deepEqual(tilesOf(a).map((t) => t.id), tiles.map((t) => t.id)); // 何度呼んでも同じ（続きから取れる）
  assert.ok(tiles.every((t) => t.north <= a.box.north && t.east <= a.box.east && t.south < t.north && t.west < t.east));
});

test("境界：穴のある形・2つに分かれた形の内側を正しく判定する", () => {
  const sq = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
  const donut: Geo = { type: "Polygon", coordinates: [sq(0, 0, 10), sq(4, 4, 2)] };
  assert.equal(insidePolygon(donut, 1, 1), true);
  assert.equal(insidePolygon(donut, 5, 5), false); // 穴の中
  assert.equal(insidePolygon(donut, 11, 1), false);
  const two: Geo = { type: "MultiPolygon", coordinates: [[sq(0, 0, 1)], [sq(5, 5, 1)]] };
  assert.equal(insidePolygon(two, 5.5, 5.5), true);
  assert.equal(insidePolygon(two, 3, 3), false);
});
