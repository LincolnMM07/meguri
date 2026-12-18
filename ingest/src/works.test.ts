import { test } from "node:test";
import assert from "node:assert/strict";
import { nearEachOther, plainText } from "./works.js";

test("本文：タグを消し、全角半角と空白をそろえる", () => {
  assert.equal(plainText("<p>有頂天家族　の舞台、<b>南禅寺</b></p><script>x='清水寺'</script>"), "有頂天家族の舞台、南禅寺");
  assert.equal(plainText("ＡＢＣ&amp;１２"), "abc&12");
});

test("2つの名前が近くにあるときだけ通す", () => {
  const near = plainText("アニメ「有頂天家族」の舞台になった南禅寺");
  assert.equal(nearEachOther(near, ["有頂天家族"], ["南禅寺"]), true);
  const far = plainText(`有頂天家族${"あ".repeat(1000)}南禅寺`);
  assert.equal(nearEachOther(far, ["有頂天家族"], ["南禅寺"]), false);
  assert.equal(nearEachOther(near, ["有頂天家族"], ["清水寺"]), false);
});
