import type { Fetch } from "../../core/types.ts";
import { env, get, shorten } from "./env.ts";
import { confidentMatch, search, type Doc } from "./openlibrary.ts";

const WIKIDATA = "https://www.wikidata.org/w/api.php";

export type Work = { text: string; qid: string };
export type Facts = { genres: string[]; year: string };

export const NO_WORK: Work = Object.freeze({ text: "", qid: "" });
export const NO_FACTS: Facts = Object.freeze({ genres: [], year: "" });
const summaryOutcome = (w: Work) => (w.text || w.qid ? "hit" : "miss");

const wd = (params: Record<string, string>, fetcher?: Fetch) =>
  get(`${WIKIDATA}?${new URLSearchParams({ ...params, format: "json" })}`, fetcher);

const fold = (s: string) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** fold() that also evens out transliterations: Glukhovsky/Gluhovski, Dostoyevsky/Dostojevski. */
export const spell = (s: string) => fold(s).replaceAll("kh", "h").replace(/[yj]/g, "i");

/** "tr-TR" → "tr"; "en" when the locale is missing or invalid. */
export function wikiLanguage(locale?: string): string {
  const m = /^([a-z]{2,3})(?:[-_][a-z0-9]+)*$/i.exec(String(locale ?? "").trim());
  return m?.[1].toLowerCase() ?? "en";
}

const qids = (values: unknown[]) => values.filter((id): id is string => typeof id === "string" && /^Q\d+$/.test(id));
const claimIds = (claims: any[] | undefined) => qids((claims ?? []).map((c) => c?.mainsnak?.datavalue?.value?.id));

/** Earliest publication year (P577) of a Wikidata work: "+1972-00-00T00:00:00Z" → "1972". */
export function earliestYear(claims: any[] | undefined): string {
  const years = (claims ?? [])
    .map((c) => /^\+(\d{3,4})-/.exec(c?.mainsnak?.datavalue?.value?.time ?? "")?.[1])
    .filter(Boolean)
    .map(Number);
  return years.length ? String(Math.min(...years)) : "";
}

/**
 * Summary in the visitor's language: written works (P50, so a film "based on the novel" is never
 * picked) whose label in any language matches the title, then each one's `<lang>wiki` page.
 */
export function wikipediaSummary(doc: Doc, lang: string, fetcher: Fetch | undefined, typedTitle: string | null): Promise<Work> {
  const titles = [...new Set([typedTitle, doc.title].filter((t): t is string => Boolean(t)))];
  return env.cached(`work:${lang}:${doc.key}:${titles.join("|").toLowerCase()}`, async () => {
    // The visitor's own spelling first: Open Library often drops diacritics ("Savas ve baris").
    for (const title of titles) {
      const found = await summaryForTitle(title, doc, lang, fetcher);
      if (found) return found;
    }
    return NO_WORK;
  }, NO_WORK, summaryOutcome);
}

export const workSummary = (qid: string, doc: Doc, lang: string, fetcher?: Fetch): Promise<Work> =>
  env.cached(`work:${lang}:${qid}`, async () => (await summaryFromIds([qid], doc, lang, fetcher)) ?? NO_WORK, NO_WORK, summaryOutcome);

async function summaryForTitle(title: string, doc: Doc, lang: string, fetcher?: Fetch) {
  // No try/catch: a failure (429, timeout) must reach cached() so it gets the short error TTL.
  const hits = (await wd({ action: "query", list: "search", srsearch: `haswbstatement:P50 ${title}`, srlimit: "5" }, fetcher))?.query?.search ?? [];
  const ids = qids(hits.map((h: any) => h?.title));
  return ids.length ? summaryFromIds(ids, doc, lang, fetcher) : null;
}

/** First Wikipedia summary of these works that names the author, or null. */
async function summaryFromIds(ids: string[], doc: Doc, lang: string, fetcher?: Fetch): Promise<Work | null> {
  // First Latin-script surname: author_name may be "Фёдор Достоевский", alternatives hold "Dostoyevsky".
  const surname =
    [...(doc.author_name ?? []), ...(doc.author_alternative_name ?? [])]
      .filter((n) => typeof n === "string" && !n.includes(","))
      .map((n) => n.trim().split(/\s+/).pop() ?? "")
      .find((s) => /^\p{Script=Latin}[\p{Script=Latin}'’-]+$/u.test(s)) ?? "";
  // 5-letter prefix tolerates Dostoyevsky/Dostoyevski/Dostotvsky. No Latin name: Wikidata check only.
  const needle = spell(surname).slice(0, 5);
  const sites = [...new Set([lang, "en"])];
  const params = { action: "wbgetentities", ids: ids.join("|"), props: "sitelinks", sitefilter: sites.map((l) => `${l}wiki`).join("|") };
  const entities = (await wd(params, fetcher))?.entities ?? {};
  // Sequential on purpose: the book is usually the first hit, and Wikimedia rate-limits bursts.
  for (const id of ids) {
    for (const wiki of sites) {
      const page = entities[id]?.sitelinks?.[`${wiki}wiki`]?.title;
      if (!page) continue;
      const summary = await get(`https://${wiki}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page)}`, fetcher);
      const extract = String(summary?.extract ?? "").trim();
      if (summary?.type === "standard" && extract && (needle.length < 3 || spell(extract).includes(needle))) {
        return { text: shorten(extract), qid: id };
      }
    }
  }
  return null;
}

/** Genre labels (P136) in the visitor's language and first publication year (P577), which beats Open Library's reprint years. */
export async function workFacts(qid: string, lang: string, fetcher?: Fetch): Promise<Facts> {
  if (!/^Q\d+$/.test(qid ?? "")) return NO_FACTS;
  return env.cached(`facts:${lang}:${qid}`, async () => {
    const claims = (await wd({ action: "wbgetclaims", entity: qid }, fetcher))?.claims;
    const year = earliestYear(claims?.P577);
    const ids = claimIds(claims?.P136).slice(0, 4);
    if (!ids.length) return { genres: [], year };
    const entities = (await wd({ action: "wbgetentities", ids: ids.join("|"), props: "labels", languages: `${lang}|en` }, fetcher))?.entities ?? {};
    const genres = ids
      .map((id) => entities[id]?.labels?.[lang]?.value ?? entities[id]?.labels?.en?.value)
      .filter((label): label is string => typeof label === "string" && label !== "");
    return { genres, year };
  }, NO_FACTS);
}

/** Wikidata ids of TMDB titles: P4947 film, P4983 TV series. */
const TMDB_PROP: Record<string, string> = { movie: "P4947", tv: "P4983" };

/**
 * The book a TMDB title is based on: TMDB id → Wikidata item → "based on" (P144) → a written work
 * (P50) → its Open Library doc. Linked by ids, so a film that only shares a book's name gets no book.
 */
export async function sourceBook(mediaType: string, tmdbId: string, fetcher?: Fetch): Promise<{ doc: Doc; qid: string } | null> {
  const prop = TMDB_PROP[mediaType];
  if (!prop || !/^\d+$/.test(tmdbId)) return null;
  return env.cached(`source:${prop}:${tmdbId}`, async () => {
    const hits = (await wd({ action: "query", list: "search", srsearch: `haswbstatement:${prop}=${tmdbId}`, srlimit: "1" }, fetcher))?.query?.search;
    const film = hits?.[0]?.title;
    if (!/^Q\d+$/.test(film ?? "")) return null;
    const basedOn = claimIds((await wd({ action: "wbgetclaims", entity: film, property: "P144" }, fetcher))?.claims?.P144).slice(0, 3);
    if (!basedOn.length) return null;
    const entities = (await wd({ action: "wbgetentities", ids: basedOn.join("|"), props: "labels|claims", languages: "en" }, fetcher))?.entities ?? {};
    for (const qid of basedOn) {
      // A comic or game may have no author (P50); a film never has one.
      const doc = entities[qid]?.claims?.P50 ? await openLibraryDocOf(entities[qid], fetcher) : null;
      if (doc) return { doc, qid };
    }
    return null;
  }, null);
}

/** Open Library doc of a Wikidata work: by its Open Library id (P648), else an exact English-title search. */
async function openLibraryDocOf(entity: any, fetcher?: Fetch): Promise<Doc | null> {
  const first = async (params: Record<string, string>) => (await search({ ...params, limit: "1" }, fetcher)).find((d) => d?.key && d?.title);
  const olid = (entity.claims.P648 ?? []).map((c: any) => c?.mainsnak?.datavalue?.value).find((v: unknown) => typeof v === "string" && /^OL\d+[MW]$/.test(v));
  const byId = olid ? await first({ q: olid.endsWith("W") ? `key:/works/${olid}` : `edition_key:${olid}` }) : null;
  if (byId) return byId;
  const label = entity.labels?.en?.value;
  const byTitle = label ? await first({ title: label }) : null;
  return byTitle && confidentMatch(label, byTitle, null) ? byTitle : null;
}
