/**
 * 安全护栏：域名白名单。
 * 防止 Agent 被诱导去访问未授权/恶意站点。
 */
export function parseAllowedDomains(raw?: string): string[] {
  return (raw || "localhost,127.0.0.1,example.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 纯判定：把白名单作为参数，便于不依赖 env 地测试边界。 */
export function matchesAllowedDomain(host: string, domains: string[]): boolean {
  return domains.some((d) => host === d || host.endsWith("." + d));
}

const allowed = parseAllowedDomains(process.env.ALLOWED_DOMAINS);

export function isAllowedUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return matchesAllowedDomain(host, allowed);
  } catch {
    return false;
  }
}

export function allowedDomains(): string[] {
  return allowed;
}
