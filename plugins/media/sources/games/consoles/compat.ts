import { cached } from "../util/cache.ts";
import { getJson } from "../../../core/http.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import { normalizeName } from "../util/url.ts";
import { wikiSlug } from "../wiki.ts";
import { TTL, state } from "../state.ts";
import type { Compat, Fetch } from "../types.ts";

/** Compatibility a console card looks up by game name; `page` replaces the emulator wiki link. */
export type NamedCompat = { compat: Compat | null; page: string | null };

const AZAHAR_LIST_URL = "https://raw.githubusercontent.com/azahar-emu/compatibility-list/master/compatibility_list.json";

/** Citra/Azahar codes; 99 is "not tested", so no line. */
const AZAHAR_TONES: Readonly<Record<number, string>> = Object.freeze({ 0: "perfect", 1: "playable", 2: "ingame", 3: "ingame", 4: "intro", 5: "nothing" });

const CEMU_TONES: Readonly<Record<string, string>> = Object.freeze({
  perfect: "perfect", playable: "playable", runs: "ingame", loads: "loadable", unplayable: "nothing",
});

const azaharDb = createRemoteDb({
  name: "azahar",
  urls: [AZAHAR_LIST_URL],
  parse: (text: string) => {
    const list: unknown = JSON.parse(text);
    const db = new Map<string, number>();
    for (const game of Array.isArray(list) ? list : []) {
      if (typeof game?.title === "string" && Number.isInteger(game?.compatibility)) db.set(normalizeName(game.title), game.compatibility);
    }
    return db;
  },
  empty: () => new Map<string, number>(),
});

export const azaharCompat = async (name: string, fetcher: Fetch | null): Promise<NamedCompat | null> => {
  if (!state.settings.showCompatibility) return null;
  const tone = AZAHAR_TONES[(await azaharDb.load(fetcher)).get(normalizeName(name)) ?? -1];
  return tone ? { compat: { labelKey: "compatibilityAzahar", tone, url: "" }, page: null } : null;
};

/** The Cemu wiki keeps a rating in each game's infobox. */
export const cemuCompat = (name: string, fetcher: Fetch | null): Promise<NamedCompat | null> => {
  if (!state.settings.showCompatibility) return Promise.resolve(null);
  return cached(
    "cemu",
    normalizeName(name),
    async () => {
      const params = new URLSearchParams({ action: "parse", page: name, prop: "wikitext", redirects: "1", format: "json", section: "0" });
      const data = await getJson(`https://wiki.cemu.info/api.php?${params}`, { fetcher });
      const text = data?.parse?.wikitext?.["*"];
      if (typeof text !== "string") return null;
      const tone = CEMU_TONES[(/\|\s*rating\s*=\s*(\w+)/i.exec(text)?.[1] ?? "").toLowerCase()];
      const page = `https://wiki.cemu.info/wiki/${wikiSlug(String(data.parse.title ?? name))}`;
      return { compat: tone ? { labelKey: "compatibilityCemu", tone, url: "" } : null, page };
    },
    TTL.emuWiki,
  );
};
