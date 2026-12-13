import { indexed, regionOf, toTone } from "./common.ts";
import { cached } from "../util/cache.ts";
import { normalizeName } from "../util/url.ts";
import { getJson, optional } from "../../../core/http.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import { identify } from "../query.ts";
import { CARD_TIMEOUT_MS, TTL, state } from "../state.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";
import { wikiSlug } from "../wiki.ts";

/** "ID = Title" for every PS3 title (~400 KB, daily). Lets plain searches find PS3 games locally. */
const PS3_TITLES_URL = "https://www.gametdb.com/ps3tdb.txt?LANG=EN";

const parsePs3Titles = (text: unknown) => {
  const db = new Map<string, string>();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const match = /^([A-Z]{4}\d{5})\s*=(.*)$/.exec(line);
    const name = match?.[2].trim();
    if (match && name && identify(match[1])?.platform === "ps3") db.set(match[1], name);
  }
  return db;
};

export const ps3Db = createRemoteDb({
  name: "gametdb-ps3",
  urls: [PS3_TITLES_URL],
  parse: parsePs3Titles,
  empty: () => new Map<string, string>(),
});

type Rpcs3Entry = { title?: string; status?: string };

const fetchRpcs3Compatibility = (id: string, fetcher: Fetch | null) =>
  cached<Rpcs3Entry>(
    "rpcs3",
    id,
    async () => {
      const data = await getJson(
        `https://rpcs3.net/compatibility?api=v1&g=${encodeURIComponent(id)}`,
        { fetcher },
      );
      const results = data?.results ?? {};
      const key = Object.keys(results).find((candidate) => candidate.toUpperCase() === id);
      return key ? results[key] : null;
    },
    TTL.rpcs3,
  );

export const resolvePs3Card = async (id: string, fetcher: Fetch | null, until = Date.now() + CARD_TIMEOUT_MS): Promise<ConsoleCard | null> => {
  const [titles, compat] = await Promise.all([
    ps3Db.load(fetcher),
    // A late RPCS3 answer only costs the compatibility line: the card comes from the GameTDB list.
    state.settings.showCompatibility ? optional(fetchRpcs3Compatibility(id, fetcher), until - 250) : null,
  ]);
  const listed = titles.get(id);
  if (!listed && !compat) return null;

  const compatPage = `https://rpcs3.net/compatibility?g=${encodeURIComponent(id)}`;
  const wikiPage = compat?.title
    ? `https://wiki.rpcs3.net/index.php?title=${wikiSlug(String(compat.title).trim())}`
    : "";
  return {
    id,
    platform: "ps3",
    region: regionOf("ps3", id),
    name: String(compat?.title || listed || id),
    compat: compat?.status
      ? { labelKey: "compatibilityRpcs3", tone: toTone(compat.status), url: wikiPage }
      : null,
    links: (wiki) => ({
      page: wiki?.url || compatPage,
      more: wiki?.url || (compat ? compatPage : ""),
    }),
  };
};

/**
 * PS3 by name from the local GameTDB list, for plain searches: unlike rpcs3.net's search, the
 * typed text never leaves the server. The compatibility status comes with the card (by title id).
 */
export const searchPs3Local = async (key: string, fetcher: Fetch | null) => {
  const db = await ps3Db.load(fetcher);
  const index = indexed(db, (map) => [...map].map(([id, name]) => ({ id, name, normalized: normalizeName(name) })));
  const rows: Row[] = [];
  for (const { id, name, normalized } of index) {
    if (!normalized.includes(key)) continue;
    rows.push({
      id,
      platform: "ps3",
      name,
      region: regionOf("ps3", id),
      tone: "unknown",
    });
  }
  return rows;
};
