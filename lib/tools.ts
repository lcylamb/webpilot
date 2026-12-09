import fs from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import type { ToolSchema } from "./llm";
import { isAllowedUrl } from "./guardrails";

/**
 * 11 个浏览器工具：导航 / 快照 / 可访问性树 / 点击 / 输入 / 按键 / 选择 / 文本断言 /
 * 反向文本断言 / 数量断言 / 截图。
 * 每个工具对应一个 OpenAI function-calling 的 schema + 一个执行器。
 */

export const toolSchemas: ToolSchema[] = [
  {
    type: "function",
    function: {
      name: "goto",
      description: "导航到指定 URL。只能访问白名单内的域名。",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "完整 URL，含 http(s)://" },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getSnapshot",
      description:
        "获取当前页面上可交互元素的精简清单，包含每个元素的建议 CSS 选择器(suggested_selector)。" +
        "在点击或输入之前，先用它发现正确的选择器。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "getAccessibilityTree",
      description: "获取当前页面的可访问性树（YAML），用于理解页面语义结构和角色。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "click",
      description: "点击匹配 CSS 选择器的第一个元素。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS 选择器，优先使用 getSnapshot 返回的 suggested_selector" },
        },
        required: ["selector"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "type",
      description: "向输入框/文本域填入文本（会清空原有内容）。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "输入元素的 CSS 选择器" },
          text: { type: "string", description: "要输入的文本" },
        },
        required: ["selector", "text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "press",
      description: "按下键盘按键，例如 Enter。",
      parameters: {
        type: "object",
        properties: { key: { type: "string", description: "按键名，如 Enter / Escape" } },
        required: ["key"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "select",
      description: "选中下拉框（<select>）的某个选项，按选项的 value 或可见文本匹配。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "<select> 元素的 CSS 选择器" },
          value: { type: "string", description: "选项的 value 或可见文本" },
        },
        required: ["selector", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "assertText",
      description: "断言匹配选择器的元素文本包含期望内容，返回通过/失败。最多等待 8 秒轮询，动态延迟出现的元素也能等到。用于验证结果。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS 选择器" },
          expected: { type: "string", description: "期望包含的文本" },
        },
        required: ["selector", "expected"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "assertNotText",
      description:
        "断言匹配选择器的元素文本不包含期望内容；元素不存在也视为通过。" +
        "用于验证某段内容已经消失。最多等待 8 秒轮询。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS 选择器" },
          expected: { type: "string", description: "期望不存在的文本" },
        },
        required: ["selector", "expected"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "assertCount",
      description: "断言匹配选择器的元素数量等于期望值，返回通过/失败。最多等待 8 秒轮询，动态延迟出现的元素也能等到。用于验证列表条数等。",
      parameters: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS 选择器" },
          expected: { type: "number", description: "期望的元素数量" },
        },
        required: ["selector", "expected"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "screenshot",
      description:
        "截取当前页面并保存为本地 JPEG，返回文件路径。用于留档、报告证据或任务要求截图时。",
      parameters: { type: "object", properties: {} },
    },
  },
];

/** 执行单个工具，返回结构化结果（喂回给 LLM） */

// 断言轮询：动态页面的结果元素往往延迟数秒才出现（计时器/异步加载），
// 即时检查会把「还没出现」误判成「没出现」。语义对齐 Playwright expect：
// 在 ASSERT_WAIT_MS 预算内每 250ms 复查一次，期间任一次满足即通过。
const ASSERT_WAIT_MS = Number(process.env.ASSERT_WAIT_MS ?? 8000);
const POLL_INTERVAL_MS = 250;

// 只读模式下拦截有副作用的按钮，避免 Agent 探索时误下单/误提交。
const READONLY_MODE = process.env.READONLY_MODE === "1";
const SIDE_EFFECT_RE =
  /(加入购物车|立即购买|去结算|提交订单|确认支付|支付|删除|取消订单|\b(buy|checkout|purchase|pay|delete|submit)\b)/i;

/** 纯判定：按钮文案是否属于有副作用的操作。 */
export function isSideEffectText(text: string): boolean {
  return SIDE_EFFECT_RE.test(text);
}

/** 可注入预算的轮询，便于测试用极短预算验证边界，不用等 8 秒。 */
export async function pollAssert<T>(
  fn: () => Promise<{ pass: boolean; value: T }>,
  options?: { waitMs?: number; intervalMs?: number },
): Promise<{ pass: boolean; value: T; waitedMs: number }> {
  const waitMs = options?.waitMs ?? ASSERT_WAIT_MS;
  const intervalMs = options?.intervalMs ?? POLL_INTERVAL_MS;
  const start = Date.now();
  let last: { pass: boolean; value: T } | null = null;
  for (;;) {
    try {
      last = await fn();
      if (last.pass) break;
    } catch {
      // 轮询间隙元素被移除/页面跳转：当作本轮未通过，继续等
    }
    if (Date.now() - start >= waitMs) break;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return {
    pass: last?.pass ?? false,
    value: (last?.value ?? (undefined as unknown)) as T,
    waitedMs: Date.now() - start,
  };
}

export async function executeTool(name: string, args: any, page: Page): Promise<any> {
  switch (name) {
    case "goto": {
      const url: string = String(args.url ?? "");
      if (!isAllowedUrl(url)) {
        return { ok: false, error: `URL 不在白名单内：${url}` };
      }
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
      return { ok: true, url: page.url(), title: await page.title() };
    }

    case "getSnapshot": {
      const elements = await page.evaluate(() => {
        const selectors = "input, textarea, button, a, select, [data-testid], [id], li.todo-item";
        const els = Array.from(document.querySelectorAll(selectors));
        const seen = new Set<string>();
        const out: any[] = [];
        for (const el of els.slice(0, 80)) {
          const tag = el.tagName.toLowerCase();
          const id = el.getAttribute("id");
          const testid = el.getAttribute("data-testid");
          const text = ((el.textContent || "").trim().replace(/\s+/g, " ")).slice(0, 60);
          const placeholder = (el as HTMLInputElement).placeholder || "";
          const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
          const suggested = testid
            ? `[data-testid="${testid}"]`
            : id
              ? `#${id}`
              : cls
                ? `${tag}.${cls}`
                : tag;
          if (seen.has(suggested)) continue;
          seen.add(suggested);
          out.push({ tag, text, placeholder, suggested_selector: suggested });
        }
        return out;
      });
      return { ok: true, elements };
    }

    case "getAccessibilityTree": {
      const snapshot = await page.locator("body").ariaSnapshot();
      return { ok: true, snapshot: snapshot || "(empty)" };
    }

    case "click": {
      const selector: string = String(args.selector ?? "");
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: 8000 });
      if (READONLY_MODE) {
        const text = (
          (await loc.innerText().catch(() => "")) ||
          (await loc.getAttribute("aria-label")) ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (SIDE_EFFECT_RE.test(text)) {
          return {
            ok: false,
            error: `只读模式拦截：按钮「${text.slice(0, 30)}」属于有副作用的操作`,
          };
        }
      }
      await loc.click();
      return { ok: true, clicked: selector };
    }

    case "type": {
      const selector: string = String(args.selector ?? "");
      const text: string = String(args.text ?? "");
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: 8000 });
      await loc.fill(text);
      return { ok: true, filled: selector };
    }

    case "press": {
      await page.keyboard.press(String(args.key ?? "Enter"));
      return { ok: true, pressed: String(args.key ?? "Enter") };
    }

    case "select": {
      const selector: string = String(args.selector ?? "");
      const value: string = String(args.value ?? "");
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: 8000 });
      // 先按 value 选，选不中再按可见文本选 —— 模型更容易拿到的是页面上看到的文本
      try {
        await loc.selectOption(value);
      } catch {
        await loc.selectOption({ label: value });
      }
      return { ok: true, selected: value, selector };
    }

    case "assertText": {
      const selector: string = String(args.selector ?? "");
      const expected: string = String(args.expected ?? "");
      const out = await pollAssert(async () => {
        const loc = page.locator(selector);
        if ((await loc.count()) === 0) {
          return { pass: false, value: { missing: true, raw: "" } };
        }
        // 用 innerText 而不是 textContent：后者会把 <style>/<script> 的源码也算成
        // 「元素文本」。实测在 <html> 上断言 addEventListener 会通过，而且会把
        // 2KB 的 CSS/JS 源码原样回灌给模型 —— 既误判又白烧 token。
        const raw = (await loc.first().innerText()).replace(/\s+/g, " ").trim();
        return { pass: raw.includes(expected), value: { missing: false, raw } };
      });
      const raw = out.value.raw;
      const MAX = 300;
      const actual = raw.slice(0, MAX);
      const result: any = {
        ok: true,
        pass: out.pass,
        actual,
        expected,
        waited_ms: out.waitedMs,
        ...(raw.length > MAX ? { truncated: true } : {}),
      };
      if (out.value.missing) {
        result.reason = `选择器 "${selector}" 在 ${out.waitedMs}ms 内没有匹配到元素`;
      }
      return result;
    }

    case "assertNotText": {
      const selector: string = String(args.selector ?? "");
      const expected: string = String(args.expected ?? "");
      const out = await pollAssert(async () => {
        const loc = page.locator(selector);
        if ((await loc.count()) === 0) {
          return { pass: true, value: { missing: true, raw: "" } };
        }
        const raw = (await loc.first().innerText()).replace(/\s+/g, " ").trim();
        return { pass: !raw.includes(expected), value: { missing: false, raw } };
      });
      const raw = out.value.raw;
      const MAX = 300;
      const actual = raw.slice(0, MAX);
      const result: any = {
        ok: true,
        pass: out.pass,
        actual,
        expected_absent: expected,
        waited_ms: out.waitedMs,
        ...(raw.length > MAX ? { truncated: true } : {}),
      };
      if (out.value.missing) {
        result.note = `选择器 "${selector}" 未匹配到元素，按「内容不存在」判定通过`;
      }
      return result;
    }

    case "assertCount": {
      const selector: string = String(args.selector ?? "");
      const expected: number = Number(args.expected);
      const out = await pollAssert(async () => {
        const count = await page.locator(selector).count();
        return { pass: count === expected, value: count };
      });
      const count = out.value;
      const result: any = { ok: true, pass: out.pass, actual: count, expected, waited_ms: out.waitedMs };
      // 「0 个」有两层含义：列表真的是空的，或者选择器写错了。两者在结果上
      // 完全一样，所以 expected=0 的断言会假通过。把这个不确定性明确告诉模型，
      // 让它先核对选择器再下结论。
      if (count === 0) {
        result.warning =
          `选择器 "${selector}" 没有匹配到任何元素。这既可能是「列表确实是空的」，` +
          `也可能是「选择器本身写错了」——下结论前请用 getSnapshot 核对一次选择器。`;
      }
      return result;
    }

    case "screenshot": {
      const dir = path.join(process.cwd(), "data", "screenshots");
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `shot-${Date.now()}.jpg`);
      await page.screenshot({ path: file, type: "jpeg", quality: 80 });
      return { ok: true, path: file, url: page.url() };
    }

    default:
      return { ok: false, error: `未知工具：${name}` };
  }
}
