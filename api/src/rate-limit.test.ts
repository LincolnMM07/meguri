import { test } from "node:test";
import assert from "node:assert/strict";
import { createLimiter } from "./rate-limit.js";

test("同じ人は、1分に決めた回数までしか投稿できない。1分たつと、また使える", () => {
  const l = createLimiter({ limit: 3, windowMs: 60_000 });
  const t0 = 1_000_000;
  assert.equal(l.allow("1.2.3.4", t0), true);
  assert.equal(l.allow("1.2.3.4", t0 + 1), true);
  assert.equal(l.allow("1.2.3.4", t0 + 2), true);
  assert.equal(l.allow("1.2.3.4", t0 + 3), false);
  assert.equal(l.allow("5.6.7.8", t0 + 3), true, "ほかの人は影響を受けない");
  assert.equal(l.allow("1.2.3.4", t0 + 60_000), true, "1分たつと、また数え直す");
});
