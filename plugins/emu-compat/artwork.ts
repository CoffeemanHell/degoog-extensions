import { cached } from "./core/cache.ts";
import { normalizeName, safeUrl } from "./core/html.ts";
import { getJson } from "./core/http.ts";
import { TTL, state } from "./state.ts";
import type { Fetch } from "./types.ts";

type Artwork = { url: string; title?: string };

type SgdbItem = { id?: number; name?: string; url?: string };

const SGDB_API_URL = "https://www.steamgriddb.com/api/v2";

const SGDB_DOMAIN = "steamgriddb.com";

const SGDB_GRID_DIMENSIONS = "600x900,342x482,460x215,920x430,660x930,512x512,1024x1024";

const ARTWORK_EDITION_SUFFIX =
  /\s+\b(?:DLC|Update|Patch|Complete Edition|Remastered|Remaster|Deluxe|GOTY|TS)\b.*$/i;

const ARTWORK_ABBREVIATIONS: Readonly<Record<string, string>> = Object.freeze({
  doa: "dead or alive",
  gow: "god of war",
  gta: "grand theft auto",
  mgs: "metal gear solid",
  ff: "final fantasy",
  re: "resident evil",
  sotc: "shadow of the colossus",
  rac: "ratchet and clank",
  sly: "sly cooper",
});

const sgdbRequest = (fetcher: Fetch | null) => ({
  fetcher,
  headers: { Authorization: `Bearer ${state.settings.steamGridDbApiKey}` },
});

const isArtworkUrl = (value: unknown) => safeUrl(value, SGDB_DOMAIN).startsWith("https://");

const expandAbbreviations = (title: string) => {
  const tokens = String(title ?? "").match(/[A-Za-z]+|\d+/g) ?? [];
  return tokens
    .map((token) => ARTWORK_ABBREVIATIONS[token.toLowerCase()] ?? token)
    .join(" ")
    .trim();
};

const artworkSearchTerms = (title: string) => {
  const raw = String(title ?? "").trim();
  const terms = [raw, raw.replace(ARTWORK_EDITION_SUFFIX, "").trim(), expandAbbreviations(raw)];
  return [...new Set(terms.filter(Boolean))];
};

const pickArtworkGame = (entries: unknown, term: string) => {
  const wanted = normalizeName(term);
  if (!wanted || !Array.isArray(entries)) return null;
  return (entries as SgdbItem[]).find((game) => game?.id && normalizeName(game.name) === wanted) ?? null;
};

const findArtwork = async (title: string, fetcher: Fetch | null): Promise<Artwork | null> => {
  for (const term of artworkSearchTerms(title)) {
    const search = await getJson(
      `${SGDB_API_URL}/search/autocomplete/${encodeURIComponent(term)}`,
      sgdbRequest(fetcher),
    );
    const game = pickArtworkGame(search?.data, term);
    if (!game) continue;

    const grids = await getJson(
      `${SGDB_API_URL}/grids/game/${game.id}?dimensions=${SGDB_GRID_DIMENSIONS}`,
      sgdbRequest(fetcher),
    );
    const grid = ((grids?.data ?? []) as SgdbItem[]).find((item) => isArtworkUrl(item?.url));
    if (grid?.url) return { title: String(game.name), url: grid.url };
  }
  return null;
};

export const resolveSteamArtwork = (appid: number, fetcher: Fetch | null): Promise<Artwork | null> => {
  if (!state.settings.steamGridDbApiKey || !Number.isInteger(appid)) return Promise.resolve(null);
  return cached(
    "artwork",
    `steam:${appid}`,
    async () => {
      const grids = await getJson(
        `${SGDB_API_URL}/grids/steam/${appid}?dimensions=${SGDB_GRID_DIMENSIONS}`,
        sgdbRequest(fetcher),
      );
      const grid = ((grids?.data ?? []) as SgdbItem[]).find((item) => isArtworkUrl(item?.url));
      return grid?.url ? { url: grid.url } : null;
    },
    TTL.artwork,
  );
};

export const resolveArtwork = (title: unknown, fetcher: Fetch | null): Promise<Artwork | null> => {
  const name = String(title ?? "").trim();
  if (!state.settings.steamGridDbApiKey || !name) return Promise.resolve(null);
  return cached("artwork", name.toLowerCase(), () => findArtwork(name, fetcher), TTL.artwork);
};
