import { test } from "node:test";
import assert from "node:assert/strict";
import { straightLineWalk } from "./route.js";
import { tableWalk, walkPairsFrom } from "./walk-table.js";

const A = { id: "Q1", lat: 26.2, lon: 127.7 };
const B = { id: "Q2", lat: 26.21, lon: 127.71 };

test("表にある組は、道に沿った距離を使う（向きが逆でも同じ）", () => {
  const w = tableWalk(walkPairsFrom([{ from: "Q1", to: "Q2", m: 5000 }]), "normal");
  assert.equal(w(A, B).meters, 5000);
  assert.equal(w(B, A).meters, 5000);
  assert.equal(Math.round(w(A, B).minutes), 75); // 5km ÷ 時速4km
});

test("表にない組と、出発地点（id がない）は、今の目安のまま", () => {
  const w = tableWalk(walkPairsFrom([]), "normal");
  const straight = straightLineWalk("normal");
  assert.deepEqual(w(A, B), straight(A, B));
  assert.deepEqual(w({ lat: A.lat, lon: A.lon }, B), straight({ lat: A.lat, lon: A.lon }, B));
});
