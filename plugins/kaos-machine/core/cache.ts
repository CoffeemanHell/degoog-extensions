import { debug } from "./log.ts";
import type { Store, UseCache } from "./types.ts";

export type Ttl = { hit: number; miss: number; error: number };

const MEMORY_LIMIT = 500;

const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
const byContent = (v: unknown): keyof Ttl => (isEmpty(v) ? "miss" : "hit");

/** degoog's cache, or (tests, no degoog) a small in-memory one that drops the oldest entry past 500. */
export const createStore = (useCache: UseCache | null | undefined, ns: string, defaultTtl: number): Store => {
  if (typeof useCache === "function") return useCache(ns, defaultTtl);
  const entries = new Map<string, { value: unknown; expires: number }>();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (entry && entry.expires > Date.now()) return entry.value;
      entries.delete(key);
      return null;
    },
    async set(key, value, ttl = defaultTtl) {
      entries.delete(key);
      const oldest = entries.keys().next().value;
      if (entries.size >= MEMORY_LIMIT && oldest !== undefined) entries.delete(oldest);
      entries.set(key, { value, expires: Date.now() + ttl });
    },
    async clear() {
      entries.clear();
    },
  };
};

export const isEntry = (value: unknown): value is { value: unknown; fetchedAt?: number } =>
  value !== null && typeof value === "object" && "value" in value;

const inflight = new WeakMap<Store, Map<string, Promise<unknown>>>();

/** After a cache reset, lookups start fresh; a running load still settles into its own (detached) map. */
export const forgetInflight = (store: Store) => inflight.delete(store);

/**
 * The stored answer for `key`, else `load()` once (callers asking meanwhile share it).
 * Stored as { value } because degoog's cache returns null on a miss, so "nothing found" stays cacheable;
 * the TTL is ttl.error when load throws, else ttl[outcome(value)] (ttl.miss for null).
 */
export const cachedIn = async <T>(
  store: Store,
  key: string,
  load: () => Promise<T | null | undefined>,
  ttl: Ttl,
  outcome: (value: T) => keyof Ttl = byContent,
): Promise<T | null> => {
  const hit = await store.get(key).catch(() => null);
  if (isEntry(hit)) return (hit.value ?? null) as T | null;
  let running = inflight.get(store);
  if (!running) {
    running = new Map();
    inflight.set(store, running);
  }
  const pending = running.get(key);
  if (pending) return pending as Promise<T | null>;
  const task = (async () => {
    let value: T | null = null;
    let ms = ttl.error;
    try {
      value = (await load()) ?? null;
      ms = value === null ? ttl.miss : ttl[outcome(value)];
    } catch (error) {
      debug(`lookup failed for ${key}:`, error);
    }
    if (ms > 0) await store.set(key, { value }, ms).catch(() => {});
    return value;
  })().finally(() => running.delete(key));
  running.set(key, task);
  return task;
};

/** One namespace's cache: `cached(key, load, fallback)` gives `fallback` for nothing found. */
export const createCache = (useCache: UseCache | null | undefined, ns: string, ttl: Ttl) => {
  const store = createStore(useCache, ns, ttl.hit);
  const cached = async <T>(key: string, load: () => Promise<T>, fallback: T, outcome?: (v: T) => keyof Ttl): Promise<T> =>
    ((await cachedIn(store, key, load, ttl, outcome)) ?? fallback) as T;
  return { cached };
};
