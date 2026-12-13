import type { Fetch } from "./types.ts";

export type GetJsonOptions = {
  fetch?: Fetch;
  timeoutMs: number;
  maxBytes?: number;
  headers?: Record<string, string>;
};

export const getJson = async (url: string, { fetch: send = fetch, timeoutMs, maxBytes = 2 * 1024 * 1024, headers }: GetJsonOptions) => {
  const res = await send(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new Error("response too large");
  return JSON.parse(new TextDecoder().decode(buf));
};
