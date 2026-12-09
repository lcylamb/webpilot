import { test } from "node:test";
import assert from "node:assert/strict";
import { cosine, buildLessons } from "../lib/memory";

type Failure = { tool: string; args: unknown; error?: string; pass?: boolean };

test("余弦相似度：归一化向量就是点积", () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([1, 0], [-1, 0]), -1);
});

test("余弦相似度：长度不等时按较短的算，不越界", () => {
  assert.equal(cosine([1, 0], [1, 0, 5]), 1);
  assert.equal(cosine([1], [1, 2, 3]), 1);
});

test("摘要：成功任务记下有效交互与步数", () => {
  const lessons = buildLessons({
    task: "搜索商品",
    success: true,
    steps: 6,
    failures: [],
    actions: ["click(#search)", "type(#q, 手机)"],
  });
  assert.ok(lessons.some((l) => l.includes("有效交互：click(#search)")));
  assert.ok(lessons.some((l) => l.includes("6 步完成")));
});

test("摘要：成功任务的有效交互最多记 6 条", () => {
  const lessons = buildLessons({
    task: "t",
    success: true,
    steps: 1,
    failures: [],
    actions: Array.from({ length: 10 }, (_, i) => `action-${i}`),
  });
  const interactive = lessons.filter((l) => l.startsWith("有效交互："));
  assert.equal(interactive.length, 6);
  assert.equal(lessons.some((l) => l.includes("action-6")), false);
});

test("摘要：失败任务写明失败原因，区分 error 与断言未通过", () => {
  const failures: Failure[] = [
    { tool: "click", args: { selector: "#buy" }, error: "元素不可见" },
    { tool: "assertText", args: { expected: "完成" }, pass: false },
  ];
  const lessons = buildLessons({
    task: "下单",
    success: false,
    steps: 4,
    failures,
    actions: [],
  });
  assert.ok(lessons.some((l) => l.includes("任务未完成（4 步）")));
  assert.ok(lessons.some((l) => l.includes("元素不可见")));
  assert.ok(lessons.some((l) => l.includes("断言未通过")));
});

test("摘要：失败原因最多记 4 条，总条数不超过 10", () => {
  const failures: Failure[] = Array.from({ length: 8 }, (_, i) => ({
    tool: `tool-${i}`,
    args: {},
    error: "boom",
  }));
  const lessons = buildLessons({
    task: "t",
    success: false,
    steps: 1,
    failures,
    actions: [],
  });
  assert.ok(lessons.length <= 10);
  assert.equal(lessons.some((l) => l.includes("tool-4")), false);
});

test("摘要：参数过长时截断到 80 字，不把整个对象塞进 prompt", () => {
  const long = "x".repeat(200);
  const lessons = buildLessons({
    task: "t",
    success: false,
    steps: 1,
    failures: [{ tool: "click", args: { selector: long }, error: "boom" }],
    actions: [],
  });
  assert.ok(lessons[1].length < 140);
});
