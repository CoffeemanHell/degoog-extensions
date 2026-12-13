import { DAY_MS, PLUGIN_ID, debug, safely, state } from "../state.ts";
import type { Policy, Store } from "../types.ts";

const CACHE_ENTRY_LIMIT = 500;

const createMemoryCache = (defaultTtlMs: number, limit = CACHE_ENTRY_LIMIT): Store => {
  const entries = new Map<string, { value: unknown; expires: number }>();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expires <= Date.now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    async set(key, value, ttlMs = defaultTtlMs) {
      entries.delete(key);
      const oldest = entries.keys().next().value;
      if (entries.size >= limit && oldest !== undefined) entries.delete(oldest);
      entries.set(key, { value, expires: Date.now() + ttlMs });
    },
    async clear() {
      entries.clear();
    },
  };
};

export const caches = new Map<string, Store>();

const inflight = new Map<string, Promise<unknown>>();

export const getCache = (name: string): Store => {
  let cache = caches.get(name);
  if (!cache) {
    cache = state.cacheFactory
      ? state.cacheFactory(`ext:${PLUGIN_ID}:${name}`, DAY_MS)
      : createMemoryCache(DAY_MS);
    caches.set(name, cache);
  }
  return cache;
};

export const isEntry = (value: unknown): value is { value: unknown; fetchedAt?: number } =>
  value !== null && typeof value === "object" && "value" in value;

export const cached = async <T>(name: string, key: string, load: () => Promise<T | null | undefined>, policy: Policy): Promise<T | null> => {
  const cache = getCache(name);
  const hit = await safely(() => cache.get(key));
  if (isEntry(hit)) return hit.value as T | null;

  const flightKey = `${name}:${key}`;
  const running = inflight.get(flightKey);
  if (running) return running as Promise<T | null>;

  const task = (async () => {
    let value: T | null = null;
    let ttlMs = policy.error;
    try {
      value = (await load()) ?? null;
      ttlMs = value === null ? policy.miss : policy.hit;
    } catch (error) {
      debug(`${name} lookup failed for ${key}:`, error);
    }
    await safely(() => cache.set(key, { value }, ttlMs));
    return value;
  })().finally(() => inflight.delete(flightKey));

  inflight.set(flightKey, task);
  return task;
};

/** Loaded databases register here, so tests and a reload start from nothing. */
export const resets = new Set<() => void>();

export async function clearCaches() {
  await Promise.all([...caches.values()].map((cache) => safely(async () => cache.clear?.())));
  caches.clear();
  inflight.clear();
  for (const reset of resets) reset();
}
