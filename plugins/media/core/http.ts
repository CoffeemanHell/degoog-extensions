
// Wikimedia rate-limits (429) bare UAs; its policy wants a name/version plus a URL.
/** Any fetch: the global one, degoog's proxied one, or a test fake taking a URL string. */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const USER_AGENT = "degoog-media/1.6 (degoog search plugin; +https://github.com/degoog-org/degoog)";

const HTTP_TIMEOUT_MS = 5 * 1000;

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/** Waits for an optional lookup only until `until` (epoch ms); a late one gives null. */
export const optional = <T>(task: Promise<T> | T, until: number): Promise<T | null> =>
  withTimeout(Promise.resolve(task), Math.max(0, until - Date.now())).catch(() => null);

export type HttpResponse = { status: number; ok: boolean; text: string };

export type HttpOptions = {
  fetcher?: Fetch | null;
  method?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
};

const readResponse = async (response: Response, maxBytes: number, headOnly = false): Promise<HttpResponse> => {
  if (!response) throw new Error("empty response");
  if (headOnly) {
    await response.body?.cancel?.().catch(() => {});
    const status = Number(response.status) || 0;
    return { status, ok: status >= 200 && status < 300, text: "" };
  }
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`response too large (${declared} bytes)`);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new Error(`response too large (${buffer.byteLength} bytes)`);
  const status = Number(response.status) || 0;
  return {
    status,
    ok: typeof response.ok === "boolean" ? response.ok : status >= 200 && status < 300,
    text: new TextDecoder().decode(buffer),
  };
};

/** Wikidata and Wikipedia throttle bursts: a search with six game cards would send them 20+ requests at once. */
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikidata|wikipedia)\.org$/;
const WIKIMEDIA_MAX_ACTIVE = 4;
let wikimediaActive = 0;
const wikimediaWaiting: (() => void)[] = [];

const releaseWikimedia = () => {
  const next = wikimediaWaiting.shift();
  if (next) next();
  else wikimediaActive--;
};

/**
 * Takes a Wikimedia slot within `waitMs`, else rejects. The release hands the slot straight to the
 * next waiter, so the limit holds; a waiter that gave up has left the queue and is never handed one.
 */
const wikimediaSlot = (waitMs: number) =>
  new Promise<() => void>((resolve, reject) => {
    if (wikimediaActive < WIKIMEDIA_MAX_ACTIVE) {
      wikimediaActive++;
      resolve(releaseWikimedia);
      return;
    }
    const grant = () => {
      clearTimeout(timer);
      resolve(releaseWikimedia);
    };
    const timer = setTimeout(() => {
      wikimediaWaiting.splice(wikimediaWaiting.indexOf(grant), 1);
      reject(new Error(`timed out after ${waitMs}ms`));
    }, waitMs);
    wikimediaWaiting.push(grant);
  });

const isWikimedia = (url: string) => {
  try {
    return WIKIMEDIA_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

export const httpGet = async (url: string, options: HttpOptions = {}) => {
  const {
    fetcher,
    method = "GET",
    headers = {},
    timeoutMs = HTTP_TIMEOUT_MS,
    maxBytes = MAX_BODY_BYTES,
  } = options;
  const requestHeaders = { "User-Agent": USER_AGENT, ...headers };
  const send: Fetch = typeof fetcher === "function" ? fetcher : (input, init) => globalThis.fetch(input, init);
  // timeoutMs covers the wait for a slot too. The slot is given back when the timeout fires: a fetch
  // that ignores its abort signal cannot hold it.
  const deadline = Date.now() + timeoutMs;
  const release = isWikimedia(url) ? await wikimediaSlot(timeoutMs) : null;
  const left = Math.max(1, deadline - Date.now());
  try {
    return await withTimeout(
      (async () =>
        readResponse(
          await send(url, {
            method,
            headers: requestHeaders,
            signal: AbortSignal.timeout(left),
          }),
          maxBytes,
          method === "HEAD",
        ))(),
      left,
    );
  } finally {
    release?.();
  }
};

export const getJson = async (url: string, options: HttpOptions = {}): Promise<any> => {
  const response = await httpGet(url, {
    ...options,
    headers: { Accept: "application/json", ...options.headers },
  });
  if (response.status === 404) return null;
  // Host and status only: a URL can carry an API key (TMDB api_key), and errors reach the debug log.
  if (!response.ok) throw new Error(`${new URL(url).host} ${response.status}`);
  return JSON.parse(response.text);
};

/** Wikipedia's page summary (REST v1) for `page` on the `language` wiki; null when the page does not exist. */
export const wikipediaPageSummary = (language: string, page: string, options: HttpOptions = {}) =>
  getJson(`https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page.replaceAll(" ", "_"))}`, options);
