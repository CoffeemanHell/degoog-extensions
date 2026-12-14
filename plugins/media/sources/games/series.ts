import { cached } from "./util/cache.ts";
import { getJson } from "../../core/http.ts";
import { TTL } from "./state.ts";
import { wikiSlug } from "./wiki.ts";
import { MAX_CREDIT_NAMES, type Credits, type Role } from "./credits.ts";
import type { Fetch } from "./types.ts";

const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

export type Series = { name: string; ordinal: string; url: string };
export type GameFacts = { series: Series | null; description: string; enwiki: string; credits: Credits };

/** Wikidata properties behind the credits that Wikidata knows (it has no artist property). */
const CREDIT_PROPERTIES: Readonly<Partial<Record<Role, string>>> = Object.freeze({ developer: "P178", publisher: "P123", director: "P57", producer: "P162" });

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
const ordinalOf = (claim: Claim) => {
  const value = claim.qualifiers?.P1545?.[0]?.datavalue?.value;
  return typeof value === "string" ? value : "";
};

/** Of a game's P179 ("part of the series") claims, the first with a P1545 ordinal, else the first. */
const seriesClaim = (game: Entity | undefined) => {
  const claims = (game?.claims?.P179 ?? []).filter((claim) => isQid(claimItem(claim)));
  return claims.find((claim) => ordinalOf(claim)) ?? claims[0] ?? null;
};

const label = (item: Entity | undefined, language: string) => String(item?.labels?.[language]?.value ?? item?.labels?.en?.value ?? "").trim();

/** What a card needs of the game's own item; kept small, since it is cached for a day. */
type GameItem = { description: string; enwiki: string; seriesId: string; ordinal: string; creditIds: Partial<Record<Role, string[]>> };

const loadGameItem = async (qid: string, fetcher: Fetch | null, language: string): Promise<GameItem> => {
  const game = (await entities([qid], { props: "claims|descriptions|sitelinks", languages: language, sitefilter: "enwiki" }, fetcher))[qid];
  const claim = seriesClaim(game);
  return {
    // Only the page's language: a Turkish card never gets an English description.
    description: String(game?.descriptions?.[language]?.value ?? "").trim(),
    enwiki: String(game?.sitelinks?.enwiki?.title ?? ""),
    seriesId: claim ? String(claimItem(claim)) : "",
    ordinal: claim ? ordinalOf(claim) : "",
    // Only the names a card shows: a long developer list cannot crowd out the director.
    creditIds: Object.fromEntries(
      Object.entries(CREDIT_PROPERTIES).map(([role, property]) => [
        role,
        (game?.claims?.[property] ?? []).map(claimItem).filter(isQid).slice(0, MAX_CREDIT_NAMES),
      ]),
    ),
  };
};

type Name = { label: string; site: string; page: string };

/** Label and Wikipedia page (page's language, else English) of each item, in one request. */
const loadNames = async (ids: string[], fetcher: Fetch | null, language: string): Promise<Record<string, Name>> => {
  const sites = [...new Set([`${language}wiki`, "enwiki"])];
  const items = await entities(ids, { props: "labels|sitelinks", languages: [...new Set([language, "en"])].join("|"), sitefilter: sites.join("|") }, fetcher);
  return Object.fromEntries(
    ids.map((id) => {
      const site = sites.find((key) => items[id]?.sitelinks?.[key]?.title) ?? "";
      return [id, { label: label(items[id], language), site, page: site ? String(items[id]?.sitelinks?.[site]?.title) : "" }];
    }),
  );
};

const NO_FACTS: GameFacts = Object.freeze({ series: null, description: "", enwiki: "", credits: {} });

/**
 * Series, short description, enwiki page and credits of a game's Wikidata item, in `language`.
 * The item and the names are cached apart: a failed names request (short error TTL) keeps the description.
 */
export const gameFacts = async (qid: string, fetcher: Fetch | null, language: string): Promise<GameFacts> => {
  if (!isQid(qid)) return NO_FACTS;
  const item = await cached("game-item", `${language}:${qid}`, () => loadGameItem(qid, fetcher, language), TTL.wiki);
  if (!item) return NO_FACTS;
  const ids = [...new Set([item.seriesId, ...Object.values(item.creditIds).flat()].filter(isQid))];
  const names = ids.length ? ((await cached("wikidata-names", `${language}:${ids.join("|")}`, () => loadNames(ids, fetcher, language), TTL.wiki)) ?? {}) : {};

  const credits: Credits = {};
  for (const [role, roleIds] of Object.entries(item.creditIds) as [Role, string[]][]) {
    const found = roleIds.map((id) => names[id]?.label ?? "").filter(Boolean);
    if (found.length) credits[role] = found;
  }
  const named = names[item.seriesId];
  const name = named?.label || named?.page || "";
  const series = name
    ? {
        name,
        ordinal: item.ordinal,
        url: named.site
          ? `https://${named.site.slice(0, -"wiki".length)}.wikipedia.org/wiki/${wikiSlug(named.page)}`
          : `https://www.wikidata.org/wiki/${item.seriesId}`,
      }
    : null;
  return { series, description: item.description, enwiki: item.enwiki, credits };
};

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
