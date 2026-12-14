import { getJson, type HttpOptions } from "./http.ts";

/** Wikidata's action API, shared by every source (books, games). */
export const WIKIDATA_API = "https://www.wikidata.org/w/api.php";

type Snak = { datavalue?: { value?: unknown } };
export type Claim = { mainsnak?: Snak; qualifiers?: Record<string, Snak[]> };
export type Entity = {
  claims?: Record<string, Claim[]>;
  labels?: Record<string, { value?: string }>;
  descriptions?: Record<string, { value?: string }>;
  sitelinks?: Record<string, { title?: string }>;
};

export const isQid = (value: unknown): value is string => typeof value === "string" && /^Q\d+$/.test(value);

/** The item a claim points to ("Q42"), or undefined. */
export const claimItem = (claim: Claim | undefined) => (claim?.mainsnak?.datavalue?.value as { id?: unknown } | undefined)?.id;

/** Item ids of a property's claims, anything else dropped. */
export const claimIds = (claims: Claim[] | undefined): string[] => (claims ?? []).map(claimItem).filter(isQid);

export const wikidata = (params: Record<string, string>, options: HttpOptions = {}): Promise<any> =>
  getJson(`${WIKIDATA_API}?${new URLSearchParams({ ...params, format: "json" })}`, options);

/** Items found by a search ("haswbstatement:P1733=292030 …"), best first. */
export const searchItems = async (srsearch: string, limit: number, options?: HttpOptions): Promise<string[]> => {
  const hits: { title?: unknown }[] = (await wikidata({ action: "query", list: "search", srsearch, srlimit: String(limit) }, options))?.query?.search ?? [];
  return hits.map((hit) => hit?.title).filter(isQid);
};

export const entities = async (ids: string[], params: Record<string, string>, options?: HttpOptions): Promise<Record<string, Entity>> =>
  (await wikidata({ action: "wbgetentities", ids: ids.join("|"), ...params }, options))?.entities ?? {};

/** An item's label in `language`, else English, else "". */
export const label = (entity: Entity | undefined, language: string) =>
  String(entity?.labels?.[language]?.value ?? entity?.labels?.en?.value ?? "").trim();

/** An item's short description in `language` only ("2010 film directed by Christopher Nolan"), else "". */
export const description = async (qid: unknown, language: string, options?: HttpOptions): Promise<string> => {
  if (!isQid(qid)) return "";
  const item = (await entities([qid], { props: "descriptions", languages: language }, options))[qid];
  return String(item?.descriptions?.[language]?.value ?? "").trim();
};
