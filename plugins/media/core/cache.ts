import type { Store, UseCache } from "./types.ts";

export type Ttl = { hit: number; miss: number; error: number };

const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
const byContent = (v: unknown): keyof Ttl => (isEmpty(v) ? "miss" : "hit");

const memoryStore = (): Store => {
  // shortcut: no eviction; only used when degoog gives no cache (tests).
  const map = new Map<string, { v: unknown; exp: number }>();
  return {
    get: async (k) => {
      const e = map.get(k);
      return e && e.exp > Date.now() ? e.v : null;
    },
    set: async (k, v, ttl = 0) => {
      map.set(k, { v, exp: Date.now() + ttl });
    },
  };
};

// Results are stored as { value } because degoog's cache returns null on a miss, so "nothing found" stays cacheable.
export const createCache = (useCache: UseCache | undefined, ns: string, ttl: Ttl) => {
  const store = typeof useCache === "function" ? useCache(ns, ttl.hit) : memoryStore();
  const inflight = new Map<string, Promise<unknown>>();

  const cached = async <T>(key: string, load: () => Promise<T>, fallback: T, outcome: (v: T) => keyof Ttl = byContent): Promise<T> => {
    const hit = (await store.get(key).catch(() => null)) as { value?: T } | null;
    if (hit && typeof hit === "object" && "value" in hit) return (hit.value ?? fallback) as T;
    const running = inflight.get(key);
    if (running) return running as Promise<T>;
    const task = (async () => {
      let value: T | null = null;
      let ms = ttl.error;
      try {
        value = (await load()) ?? null;
        ms = value == null ? ttl.miss : ttl[outcome(value)];
      } catch {
        value = null;
      }
      if (ms > 0) await store.set(key, { value }, ms).catch(() => {});
      return (value ?? fallback) as T;
    })().finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  };

  return { cached };
};
