import { cached } from "./util/cache.ts";
import { getJson } from "../../core/http.ts";
import { TTL } from "./state.ts";
import { wikiSlug } from "./wiki.ts";
import type { Fetch } from "./types.ts";

const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

export type Series = { name: string; ordinal: string; url: string };
export type GameFacts = { series: Series | null; description: string };

type Snak = { datavalue?: { value?: unknown } };
type Claim = { mainsnak?: Snak; qualifiers?: Record<string, Snak[]> };
type Entity = {
  claims?: Record<string, Claim[]>;
  labels?: Record<string, { value?: string }>;
  descriptions?: Record<string, { value?: string }>;
  sitelinks?: Record<string, { title?: string }>;
};

const isQid = (value: unknown): value is string => typeof value === "string" && /^Q\d+$/.test(value);

const entities = async (ids: string[], params: Record<string, string>, fetcher: Fetch | null): Promise<Record<string, Entity>> => {
  const query = new URLSearchParams({ action: "wbgetentities", ids: ids.join("|"), format: "json", ...params });
  return (await getJson(`${WIKIDATA_API}?${query}`, { fetcher }))?.entities ?? {};
};

const claimItem = (claim: Claim) => (claim.mainsnak?.datavalue?.value as { id?: unknown } | undefined)?.id;
const ordinalOf = (claim: Claim) => String(claim.qualifiers?.P1545?.[0]?.datavalue?.value ?? "");

/** Of a game's P179 ("part of the series") claims, the first with a P1545 ordinal, else the first. */
const seriesClaim = (game: Entity | undefined) => {
  const claims = (game?.claims?.P179 ?? []).filter((claim) => isQid(claimItem(claim)));
  return claims.find((claim) => ordinalOf(claim)) ?? claims[0] ?? null;
};

const loadFacts = async (qid: string, fetcher: Fetch | null, language: string): Promise<GameFacts> => {
  const game = (await entities([qid], { props: "claims|descriptions", languages: language }, fetcher))[qid];
  // Only the page's language: a Turkish card never gets an English description.
  const description = String(game?.descriptions?.[language]?.value ?? "").trim();
  const claim = seriesClaim(game);
  if (!claim) return { series: null, description };

  const seriesId = String(claimItem(claim));
  const sites = [...new Set([`${language}wiki`, "enwiki"])];
  const item = (
    await entities([seriesId], { props: "labels|sitelinks", languages: [...new Set([language, "en"])].join("|"), sitefilter: sites.join("|") }, fetcher)
  )[seriesId];
  const site = sites.find((key) => item?.sitelinks?.[key]?.title);
  const page = site ? String(item?.sitelinks?.[site]?.title) : "";
  const name = String(item?.labels?.[language]?.value ?? item?.labels?.en?.value ?? page).trim();
  if (!name) return { series: null, description };
  const url = site ? `https://${site.slice(0, -"wiki".length)}.wikipedia.org/wiki/${wikiSlug(page)}` : `https://www.wikidata.org/wiki/${seriesId}`;
  return { series: { name, ordinal: ordinalOf(claim), url }, description };
};

/** Series and short description of a game's Wikidata item, in `language`. */
const NO_FACTS: GameFacts = Object.freeze({ series: null, description: "" });

export const gameFacts = async (qid: string, fetcher: Fetch | null, language: string): Promise<GameFacts> =>
  isQid(qid) ? ((await cached("game-facts", `${language}:${qid}`, () => loadFacts(qid, fetcher, language), TTL.wiki)) ?? NO_FACTS) : NO_FACTS;

/** The Wikidata item whose Steam application ID (P1733) is `appid`. */
export const steamGameQid = (appid: number, fetcher: Fetch | null): Promise<string | null> =>
  cached(
    "steam-qid",
    String(appid),
    async () => {
      const query = new URLSearchParams({ action: "query", list: "search", srsearch: `haswbstatement:P1733=${appid}`, srlimit: "1", format: "json" });
      const hit = (await getJson(`${WIKIDATA_API}?${query}`, { fetcher }))?.query?.search?.[0]?.title;
      return isQid(hit) ? hit : null;
    },
    TTL.wiki,
  );
