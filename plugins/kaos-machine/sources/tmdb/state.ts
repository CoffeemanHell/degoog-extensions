import { createCache } from "../../core/cache.ts";

export const DEFAULT_MIN_VOTES = 50;
const HOUR_MS = 60 * 60 * 1000;
export const TTL = { hit: 6 * HOUR_MS, miss: HOUR_MS, error: 0 };

export const state = {
  apiKey: "",
  opts: { browserLanguage: true, details: true, crew: true, collection: true, personBio: true, exactTitle: true },
  minVotes: DEFAULT_MIN_VOTES,
  settingsKey: "",
  signProxy: null as ((url: string) => string) | null,
  cached: createCache(undefined, "", TTL).cached,
};

export type Opts = typeof state.opts;
