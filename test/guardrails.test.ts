import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedUrl,
  matchesAllowedDomain,
  parseAllowedDomains,
} from "../lib/guardrails";

test("白名单解析：去空格、丢空项、给默认值", () => {
  assert.deepEqual(parseAllowedDomains(" a.com , b.com ,, "), ["a.com", "b.com"]);
  assert.deepEqual(parseAllowedDomains(undefined), [
    "localhost",
    "127.0.0.1",
    "example.com",
  ]);
  assert.deepEqual(parseAllowedDomains(""), [
    "localhost",
    "127.0.0.1",
    "example.com",
  ]);
});

test("域名匹配：精确与子域放行", () => {
  const domains = ["example.com", "localhost"];
  assert.equal(matchesAllowedDomain("example.com", domains), true);
  assert.equal(matchesAllowedDomain("www.example.com", domains), true);
  assert.equal(matchesAllowedDomain("a.b.example.com", domains), true);
  assert.equal(matchesAllowedDomain("localhost", domains), true);
});

test("域名匹配：后缀相似不能被当成子域", () => {
  const domains = ["example.com"];
  assert.equal(matchesAllowedDomain("notexample.com", domains), false);
  assert.equal(matchesAllowedDomain("example.com.evil.com", domains), false);
  assert.equal(matchesAllowedDomain("evil-example.com", domains), false);
});

test("isAllowedUrl：端口与路径不影响判定", () => {
  assert.equal(isAllowedUrl("http://localhost:3000/foo"), true);
  assert.equal(isAllowedUrl("https://example.com/a/b?q=1"), true);
});

test("isAllowedUrl：非 http(s) 协议一律拒绝", () => {
  assert.equal(isAllowedUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedUrl("data:text/html,hi"), false);
});

test("isAllowedUrl：伪装在参数里的域名不算放行", () => {
  assert.equal(isAllowedUrl("https://evil.com/?next=example.com"), false);
  assert.equal(isAllowedUrl("https://example.com.evil.com/"), false);
});

test("isAllowedUrl：格式坏了直接拒绝，不抛异常", () => {
  assert.equal(isAllowedUrl("not a url"), false);
  assert.equal(isAllowedUrl(""), false);
});
