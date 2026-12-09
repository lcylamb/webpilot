import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenIdentity, ipIdentity } from "../lib/quota";

test("token 身份：同一口令稳定、不同口令不同、不泄露原文", () => {
  const a = tokenIdentity("secret-token");
  assert.equal(a, tokenIdentity("secret-token"));
  assert.notEqual(a, tokenIdentity("other-token"));
  assert.ok(a.startsWith("tok:"));
  assert.equal(a.includes("secret-token"), false);
  assert.equal(a.length, "tok:".length + 16);
});

test("IP 身份：取 x-forwarded-for 第一段并去空格", () => {
  const req = (fwd?: string) =>
    ({ headers: { get: (k: string) => (k === "x-forwarded-for" ? fwd ?? null : null) } }) as Request;
  assert.equal(ipIdentity(req("1.2.3.4, 5.6.7.8")), "ip:1.2.3.4");
  assert.equal(ipIdentity(req("  9.9.9.9  ")), "ip:9.9.9.9");
});

test("IP 身份：没有转发头时归为 unknown，不崩", () => {
  const req = { headers: { get: () => null } } as unknown as Request;
  assert.equal(ipIdentity(req), "ip:unknown");
});
