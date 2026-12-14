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
  // Reset first: a load still running cannot write its list after the stores are cleared.
  for (const db of databases) db.reset();
  await clearStores();
  await clearStored();
}

type DbOptions<T> = { name: string; urls: string[]; parse(text: string): T; empty(): T; shared?: boolean };

export const createRemoteDb = <T>({ name, urls, parse, empty, shared = false }: DbOptions<T>) => {
  let data: T | null = null;
  let loadedAt = 0;
  let retryAt = 0;
  let pending: Promise<T> | null = null;
  let epoch = 0;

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

  /** The first list a URL gives, parsed, with its text; null when every URL fails. */
  const download = async (fetcher: Fetch | null) => {
    for (const url of urls) {
      try {
        const response = await httpGet(url, {
          fetcher,
          timeoutMs: DB_TIMEOUT_MS,
          maxBytes: MAX_DB_BYTES,
          headers: { Accept: "*/*" },
        });
        if (response.ok) return { text: response.text, value: parse(response.text) };
        debug(`${name}: HTTP ${response.status} for ${url}`);
      } catch (error) {
        debug(`${name}: could not load ${url}:`, error);
      }
    }
    return null;
  };

  const keep = (value: T, at: number) => {
    data = value;
    loadedAt = at;
    return value;
  };

  /** The new list to disk, then to the shared cache unless a reset came meanwhile. */
  const save = async (fetched: { text: string; value: T }, current: () => boolean) => {
    await writeStored(name, fetched.text);
    if (!shared || !current()) return;
    const entry = { value: fetched.value, fetchedAt: loadedAt };
    await safely(() => getCache(`db-${name}`).set("data", entry, DB_TTL_MS));
  };

  const refresh = async (fetcher: Fetch | null): Promise<T> => {
    // A load begun before reset() changes nothing after it (it must not bring an old list back).
    const started = epoch;
    const current = () => epoch === started;
    // After a restart the list on disk saves a download while it is under a day old.
    const disk = data === null ? await fromDisk() : null;
    if (!current()) return disk?.value ?? empty();
    if (disk && Date.now() - disk.savedAt < DB_TTL_MS) return keep(disk.value, disk.savedAt);
    if (shared && data === null) {
      const stored = await safely(() => getCache(`db-${name}`).get("data"));
      if (current() && isEntry(stored)) return keep(stored.value as T, stored.fetchedAt ?? Date.now());
    }
    const fetched = await download(fetcher);
    if (!current()) return fetched?.value ?? empty();
    if (fetched) {
      keep(fetched.value, Date.now());
      await save(fetched, current);
      return fetched.value;
    }
    retryAt = Date.now() + ERROR_TTL_MS;
    // Every download failed: an old list beats none.
    if (data === null && disk) keep(disk.value, disk.savedAt);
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
      epoch++;
      data = null;
      loadedAt = 0;
      retryAt = 0;
      pending = null;
    },
  };
  databases.add(db);
  return db;
};
