import { createCache } from "../../core/cache.ts";
import { getJson } from "../../core/http.ts";
import type { Fetch, InitCtx } from "../../core/types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL = { hit: DAY_MS, miss: 6 * 60 * 60 * 1000, error: 5 * 60 * 1000 };
// Wikimedia rate-limits (429) bare UAs; its policy wants a name/version plus a URL.
const USER_AGENT = "degoog-media/1.0 (degoog search plugin; +https://github.com/degoog-org/degoog)";

export const env = { cached: createCache(undefined, "", TTL).cached, fetch: undefined as Fetch | undefined };

export const setupEnv = (ctx?: InitCtx) => {
  env.fetch = typeof ctx?.fetch === "function" ? ctx.fetch : undefined;
  env.cached = createCache(ctx?.useCache, "ext:media-books", TTL).cached;
};

export const get = (url: string, fetcher?: Fetch) =>
  getJson(url, { fetch: fetcher ?? env.fetch ?? fetch, timeoutMs: 8000, headers: { "User-Agent": USER_AGENT } });

export const debug = (...args: unknown[]) => {
  if (String((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.LOG_LEVEL).toLowerCase() === "debug") console.debug("[media]", ...args);
};

export const shorten = (text: string): string => {
  if (text.length <= 600) return text;
  const words = text.slice(0, 600).split(/\s+/);
  return `${words.length > 1 ? words.slice(0, -1).join(" ") : words[0]}…`;
};
