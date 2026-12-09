import { test } from "node:test";
import assert from "node:assert/strict";
import { pollAssert } from "../lib/tools";

const fast = { waitMs: 120, intervalMs: 10 };

test("断言轮询：第一次就通过，不再多等", async () => {
  let calls = 0;
  const out = await pollAssert(
    async () => {
      calls++;
      return { pass: true, value: "ok" };
    },
    fast,
  );
  assert.equal(out.pass, true);
  assert.equal(out.value, "ok");
  assert.equal(calls, 1);
  assert.ok(out.waitedMs < 50, `不应等满预算，实际 ${out.waitedMs}ms`);
});

test("断言轮询：延迟出现也能等到", async () => {
  let calls = 0;
  const out = await pollAssert(
    async () => {
      calls++;
      return { pass: calls >= 3, value: calls };
    },
    fast,
  );
  assert.equal(out.pass, true);
  assert.equal(out.value, 3);
  assert.ok(calls >= 3);
});

test("断言轮询：预算内始终不满足，返回最后一次的值", async () => {
  let calls = 0;
  const out = await pollAssert(
    async () => {
      calls++;
      return { pass: false, value: calls };
    },
    fast,
  );
  assert.equal(out.pass, false);
  assert.ok(out.value >= 1);
  assert.ok(out.waitedMs >= 100, `应等满预算，实际 ${out.waitedMs}ms`);
  assert.ok(calls >= 2, `应轮询多次，实际 ${calls} 次`);
});

test("断言轮询：中途抛异常不中断，继续等到通过", async () => {
  let calls = 0;
  const out = await pollAssert(
    async () => {
      calls++;
      if (calls === 1) throw new Error("元素被移除");
      return { pass: true, value: "recovered" };
    },
    fast,
  );
  assert.equal(out.pass, true);
  assert.equal(out.value, "recovered");
  assert.ok(calls >= 2);
});

test("断言轮询：一直抛异常，最终判失败而不是崩掉", async () => {
  const out = await pollAssert(
    async () => {
      throw new Error("页面跳转");
    },
    fast,
  );
  assert.equal(out.pass, false);
  assert.ok(out.waitedMs >= 100);
});
