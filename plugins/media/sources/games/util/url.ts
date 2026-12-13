const hostMatches = (hostname: string, domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

export const safeUrl = (value: unknown, domain?: string) => {
  try {
    const url = new URL(String(value ?? ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (domain && !hostMatches(url.hostname, domain)) return "";
    return url.href;
  } catch {
    return "";
  }
};

export const normalizeName = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
