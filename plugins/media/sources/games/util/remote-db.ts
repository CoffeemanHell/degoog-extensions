import { clearStores, getCache, isEntry } from "./cache.ts";
import { clearStored, readStored, writeStored } from "../../../core/disk-store.ts";
import { httpGet } from "../../../core/http.ts";
import { DAY_MS, ERROR_TTL_MS, debug, safely } from "../state.ts";
import type { Fetch } from "../types.ts";

const DB_TIMEOUT_MS = 30 * 1000;

const MAX_DB_BYTES = 64 * 1024 * 1024;

const DB_TTL_MS = DAY_MS;

const databases = new Set<{ reset(): void }>();

/** Every cache and loaded database, so tests start from nothing. */
export async function clearCaches() {
  await clearStores();
  await clearStored();
  for (const db of databases) db.reset();
}

type DbOptions<T> = { name: string; urls: string[]; parse(text: string): T; empty(): T; shared?: boolean };

export const createRemoteDb = <T>({ name, urls, parse, empty, shared = false }: DbOptions<T>) => {
  let data: T | null = null;
  let loadedAt = 0;
  let retryAt = 0;
  let pending: Promise<T> | null = null;

  const isFresh = () => data !== null && Date.now() - loadedAt < DB_TTL_MS;

  /** The list kept on disk, parsed; null when there is none or it no longer parses. */
  const fromDisk = async () => {
    const stored = await readStored(name);
    if (!stored) return null;
    try {
      return { value: parse(stored.text), savedAt: stored.savedAt };
    } catch (error) {
      debug(`${name}: the list on disk does not parse:`, error);
      return null;
    }
  };

  const refresh = async (fetcher: Fetch | null): Promise<T> => {
    // After a restart the list on disk saves a download while it is under a day old.
    const disk = data === null ? await fromDisk() : null;
    if (disk && Date.now() - disk.savedAt < DB_TTL_MS) {
      data = disk.value;
      loadedAt = disk.savedAt;
      return data;
    }
    if (shared && data === null) {
      const stored = await safely(() => getCache(`db-${name}`).get("data"));
      if (isEntry(stored)) {
        data = stored.value as T;
        loadedAt = stored.fetchedAt ?? Date.now();
        return data as T;
      }
    }
    for (const url of urls) {
      try {
        const response = await httpGet(url, {
          fetcher,
          timeoutMs: DB_TIMEOUT_MS,
          maxBytes: MAX_DB_BYTES,
          headers: { Accept: "*/*" },
        });
        if (!response.ok) {
          debug(`${name}: HTTP ${response.status} for ${url}`);
          continue;
        }
        data = parse(response.text);
        loadedAt = Date.now();
        await writeStored(name, response.text);
        if (shared) {
          const entry = { value: data, fetchedAt: loadedAt };
          await safely(() => getCache(`db-${name}`).set("data", entry, DB_TTL_MS));
        }
        return data;
      } catch (error) {
        debug(`${name}: could not load ${url}:`, error);
      }
    }
    retryAt = Date.now() + ERROR_TTL_MS;
    // Every download failed: an old list beats none.
    if (data === null && disk) {
      data = disk.value;
      loadedAt = disk.savedAt;
    }
    return data ?? empty();
  };

  const db = {
    async load(fetcher: Fetch | null): Promise<T> {
      if (isFresh()) return data as T;
      if (Date.now() < retryAt) return data ?? empty();
      pending ??= refresh(fetcher).finally(() => {
        pending = null;
      });
      return pending;
    },
    reset() {
      data = null;
      loadedAt = 0;
      retryAt = 0;
      pending = null;
    },
  };
  databases.add(db);
  return db;
};
