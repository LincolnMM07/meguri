import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, hideByVotes, USER_SPOT } from "./userspots.js";

test("場所の名前：ふつうの名前は通し、URL・メール・電話番号・長すぎる名前は通さない", () => {
  assert.equal(cleanName("  鎌倉高校前 踏切 ", 40), "鎌倉高校前 踏切");
  assert.equal(cleanName("", 40), null);
  assert.equal(cleanName("x".repeat(41), 40), null);
  assert.equal(cleanName("https://example.com", 40), null);
  assert.equal(cleanName("example.com の前", 40), null);
  assert.equal(cleanName("連絡は a@b.jp", 40), null);
  assert.equal(cleanName("090-1234-5678", 40), null);
  assert.equal(cleanName("<script>", 40), null);
  assert.equal(cleanName("第3話", 20), "第3話");
});

test("「違った」が2つで隠す", () => {
  assert.equal(hideByVotes(USER_SPOT.hideNot - 1), false);
  assert.equal(hideByVotes(USER_SPOT.hideNot), true);
});
