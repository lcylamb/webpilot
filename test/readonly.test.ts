import { test } from "node:test";
import assert from "node:assert/strict";
import { isSideEffectText } from "../lib/tools";

test("只读拦截：中文有副作用的按钮", () => {
  for (const text of [
    "加入购物车",
    "立即购买",
    "去结算",
    "提交订单",
    "确认支付",
    "支付",
    "删除",
    "取消订单",
  ]) {
    assert.equal(isSideEffectText(text), true, `${text} 应当被拦截`);
  }
});

test("只读拦截：英文有副作用的按钮，大小写不敏感", () => {
  for (const text of ["Buy now", "CHECKOUT", "Purchase", "Pay", "Delete", "Submit"]) {
    assert.equal(isSideEffectText(text), true, `${text} 应当被拦截`);
  }
});

test("只读拦截：英文单词边界，不匹配带后缀的词", () => {
  assert.equal(isSideEffectText("Buyer guide"), false);
  assert.equal(isSideEffectText("Deleting is not available"), false);
  assert.equal(isSideEffectText("submitting"), false);
});

test("只读拦截：只读操作放行", () => {
  for (const text of [
    "查看详情",
    "下一页",
    "搜索",
    "加入收藏",
    "Read more",
    "Next page",
    "Sort by price",
  ]) {
    assert.equal(isSideEffectText(text), false, `${text} 不应被拦截`);
  }
});

test("只读拦截：空文案与图标按钮放行", () => {
  assert.equal(isSideEffectText(""), false);
  assert.equal(isSideEffectText("   "), false);
});
