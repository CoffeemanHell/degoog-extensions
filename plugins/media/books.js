/**
 * Book half of the media plugin (formerly the Open Library plugin).
 *
 * Slot (via index.js): an ISBN-10/13 or "kitap X" / "X book" shows a book card; a film's source
 * novel is found through Wikidata and shown as a tab next to the film.
 * Bang: `!book <title or ISBN>` (aliases `!kitap`, `!ol`) searches by title, author or ISBN.
 * Data: https://openlibrary.org/dev/docs/api/search, covers via degoog's image proxy.
 */

const PLUGIN_ID = "media";
const API = "https://openlibrary.org";
const COVER = (id) => `https://covers.openlibrary.org/b/id/${id}-L.jpg`;
const INVENTAIRE = "https://inventaire.io";
const FIELDS = [
  "key", "title", "subtitle", "author_name", "first_publish_year", "cover_i", "isbn",
  "number_of_pages_median", "subject", "edition_count", "author_alternative_name",
].join(",");
const USER_AGENT = "degoog-media/1.0 (degoog search plugin; +https://github.com/degoog-org/degoog)";
const TIMEOUT_MS = 8000;
const MAX_BYTES = 2 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RESULTS = 6;

const template = `<div class="ol-card">
  <div class="ol-head">
    {{cover}}
    <div class="ol-main">
      <div class="ol-kicker">Open Library</div>
      <a class="ol-title" href="{{url}}" rel="noopener noreferrer">{{title}}</a>
      {{subtitle}}
      {{details}}
    </div>
  </div>
  {{description}}
  {{more}}
</div>`;
let pluginFetch = null;
let cache = null;

/* ---------------------------------------------------------------- helpers */

const escapeHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("{{", "&#123;&#123;");

/** Returns the normalised ISBN, or null. Accepts "isbn 978-0-451-52493-5" style input. */
export function parseIsbn(query) {
  const raw = String(query ?? "").trim().replace(/^isbn(?:-1[03])?[:\s]*/i, "");
  if (!/^[\d\s-]+[\dXx]$/.test(raw)) return null;
  const isbn = raw.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(isbn)) {
    const sum = [...isbn].reduce((acc, ch, i) => acc + (ch === "X" ? 10 : +ch) * (10 - i), 0);
    return sum % 11 === 0 ? isbn : null;
  }
  if (/^97[89]\d{10}$/.test(isbn)) {
    const sum = [...isbn].reduce((acc, ch, i) => acc + +ch * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? isbn : null;
  }
  return null;
}

/** "kitap sefiller", "sefiller kitabı", "1984 book" → the title part, else null. */
const KEYWORD = "(?:kitap|kitabı|kitabi|book)";
const KEYWORD_RE = new RegExp(String.raw`^${KEYWORD}\s+(.+)$|^(.+?)\s+${KEYWORD}$`, "u");
export function parseKeywordTitle(query) {
  const m = KEYWORD_RE.exec(String(query ?? "").trim().toLocaleLowerCase("tr"));
  const title = (m?.[1] ?? m?.[2] ?? "").trim();
  // Open Library answers 422 to queries under 3 characters ("it book").
  return title.length >= 3 && !title.startsWith("!") ? title : null;
}

function getCache() {
  if (!cache) {
    // shortcut: in-memory Map without eviction when ctx.useCache is missing; fine for a test run.
    const map = new Map();
    cache = {
      get: async (k) => {
        const e = map.get(k);
        return e && e.exp > Date.now() ? e.v : null;
      },
      set: async (k, v, ttl = DAY_MS) => {
        map.set(k, { v, exp: Date.now() + ttl });
      },
    };
  }
  return cache;
}

/** Lifetimes for a found answer, a "nothing there" answer and a failed lookup (429, timeout). */
const TTL = Object.freeze({ hit: DAY_MS, miss: 6 * 60 * 60 * 1000, error: 5 * 60 * 1000 });
const inflight = new Map();
const isEmpty = (v) => v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && "text" in v && !v.text && !v.qid);

/**
 * Caches a lookup's result, including "not found" and failures, so a book without a Wikipedia
 * page does not hit Wikidata on every search. Stored as { value } because degoog's cache returns
 * null on a miss. Identical lookups running at the same time share one request.
 * Returns `fallback` when the lookup threw.
 */
async function cached(key, load, fallback) {
  const hit = await getCache().get(key).catch(() => null);
  if (hit && typeof hit === "object" && "value" in hit) return hit.value ?? fallback;
  if (inflight.has(key)) return inflight.get(key);
  const task = (async () => {
    let value = null;
    let ttl = TTL.error;
    try {
      value = (await load()) ?? null;
      ttl = isEmpty(value) ? TTL.miss : TTL.hit;
    } catch (error) {
      debug(`${key}:`, error);
    }
    await getCache().set(key, { value }, ttl).catch(() => {});
    return value ?? fallback;
  })().finally(() => inflight.delete(key));
  inflight.set(key, task);
  return task;
}

async function getJson(path, fetcher, base = API) {
  const send = fetcher ?? pluginFetch ?? globalThis.fetch;
  const res = await send(`${base}${path}`, {
    // Wikimedia rate-limits (429) bare UAs; its policy wants a name/version plus a URL.
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) throw new Error("response too large");
  return JSON.parse(new TextDecoder().decode(buf));
}

const search = (params, fetcher) => {
  const path = `/search.json?${new URLSearchParams({ ...params, fields: FIELDS })}`;
  return cached(`search:${path}`, async () => (await getJson(path, fetcher))?.docs ?? [], []);
};

/**
 * Edition cover from Inventaire (its entities merge Wikidata, so this covers both).
 * Returns an absolute image URL or "".
 */
async function fetchInventaireCover(isbn, fetcher) {
  if (!isbn) return "";
  return cached(`inventaire:${isbn}`, async () => {
    const data = await getJson(`/api/entities/by-uris?uris=isbn:${isbn}`, fetcher, INVENTAIRE);
    const entity = Object.values(data?.entities ?? {})[0];
    const path = entity?.image?.url;
    return typeof path === "string" && /^\/img\/entities\/[0-9a-f]{40}$/.test(path)
      ? `${INVENTAIRE}${path}`
      : "";
  }, "");
}

/** Work description, cleaned of Open Library's markdown footnotes. */
async function fetchDescription(workKey, fetcher) {
  if (!/^\/works\/OL\d+W$/.test(workKey ?? "")) return "";
  return cached(`description:${workKey}`, async () => {
    const work = await getJson(`${workKey}.json`, fetcher);
    const text = typeof work?.description === "string" ? work.description : work?.description?.value;
    const clean = String(text ?? "")
      .split(/\r?\n-{3,}/)[0]
      // [^\][] and [^()]: a stray "[" cannot make the search restart over the rest of the text.
      .replace(/\[([^\][]+)\]\[\d+\]/g, "$1")
      .replace(/\[([^\][]+)\]\([^()]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    return shorten(clean);
  }, "");
}

const debug = (...args) => {
  if (String(globalThis.process?.env?.LOG_LEVEL).toLowerCase() === "debug") console.debug(`[${PLUGIN_ID}]`, ...args);
};
/** At most 600 characters, cut at a word boundary. */
const shorten = (text) => {
  if (text.length <= 600) return text;
  const words = text.slice(0, 600).split(/\s+/);
  return `${words.length > 1 ? words.slice(0, -1).join(" ") : words[0]}…`;
};
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** fold() that also evens out transliterations: Glukhovsky/Gluhovski, Dostoyevsky/Dostojevski. */
export const spell = (s) => fold(s).replaceAll("kh", "h").replace(/[yj]/g, "i");

/** "tr-TR" → "tr"; "en" when the locale is missing or invalid. */
export function wikiLanguage(locale) {
  const m = /^([a-z]{2,3})(?:[-_][a-z0-9]+)*$/i.exec(String(locale ?? "").trim());
  return m?.[1].toLowerCase() ?? "en";
}

const WIKIDATA = "https://www.wikidata.org";

/**
 * Summary in the visitor's language: search Wikidata for written works (has an author, P50, so a
 * film "based on the novel" is never picked) whose label/alias in ANY language matches the title,
 * then follow each one's `<lang>wiki` link. A Turkish title thus finds the English page too.
 * The summary must name the author; the surname is not searched for because Open Library's
 * Latin spellings are often wrong ("Dostotvsky").
 */
function fetchWikipediaSummary(doc, lang, fetcher, typedTitle) {
  const titles = [...new Set([typedTitle, doc.title].filter(Boolean))];
  return cached(`work:${lang}:${doc.key}:${titles.join("|").toLowerCase()}`, async () => {
    // The visitor's own spelling first: Open Library often drops diacritics ("Savas ve baris").
    for (const title of titles) {
      const found = await wikipediaSummaryFor(title, doc, lang, fetcher);
      if (found) return found;
    }
    return NO_WORK;
  }, NO_WORK);
}

const NO_WORK = Object.freeze({ text: "", qid: "" });

const NO_FACTS = Object.freeze({ genres: [], year: "" });

/** Earliest publication year (P577) of a Wikidata work: "+1972-00-00T00:00:00Z" → "1972". */
export function earliestYear(claims) {
  const years = (claims ?? [])
    .map((c) => /^\+(\d{3,4})-/.exec(c?.mainsnak?.datavalue?.value?.time ?? "")?.[1])
    .filter(Boolean)
    .map(Number);
  return years.length ? String(Math.min(...years)) : "";
}

/**
 * Genre (P136) labels in the visitor's language (English as fallback) and first publication year
 * (P577) of a Wikidata work. The year beats Open Library's, which is often a reprint's (1900, 2019).
 */
async function fetchWorkFacts(qid, lang, fetcher) {
  if (!/^Q\d+$/.test(qid ?? "")) return NO_FACTS;
  return cached(`facts:${lang}:${qid}`, async () => {
    const claims = (await getJson(`/w/api.php?action=wbgetclaims&entity=${qid}&format=json`, fetcher, WIKIDATA))?.claims;
    const year = earliestYear(claims?.P577);
    const ids = (claims?.P136 ?? [])
      .map((c) => c?.mainsnak?.datavalue?.value?.id)
      .filter((id) => /^Q\d+$/.test(id ?? ""))
      .slice(0, 4);
    if (!ids.length) return { genres: [], year };
    const params = new URLSearchParams({
      action: "wbgetentities", ids: ids.join("|"), props: "labels", languages: `${lang}|en`, format: "json",
    });
    const entities = (await getJson(`/w/api.php?${params}`, fetcher, WIKIDATA))?.entities ?? {};
    const genres = ids
      .map((id) => entities[id]?.labels?.[lang]?.value ?? entities[id]?.labels?.en?.value)
      .filter((label) => typeof label === "string" && label);
    return { genres, year };
  }, NO_FACTS);
}

async function wikipediaSummaryFor(title, doc, lang, fetcher) {
  // No try/catch: a failure (429, timeout) must reach cached() so it gets the short error TTL.
  const search = new URLSearchParams({
    action: "query", list: "search", srsearch: `haswbstatement:P50 ${title}`, srlimit: "5", format: "json",
  });
  const ids = ((await getJson(`/w/api.php?${search}`, fetcher, WIKIDATA))?.query?.search ?? [])
    .map((h) => h?.title)
    .filter((id) => /^Q\d+$/.test(id ?? ""));
  return ids.length ? summaryFromIds(ids, doc, lang, fetcher) : null;
}

/** First Wikipedia summary of these Wikidata works that names the author: { text, qid } or null. */
async function summaryFromIds(ids, doc, lang, fetcher) {
  // First Latin-script surname: author_name may be "Фёдор Достоевский", alternatives hold "Dostoyevsky".
  const surname =
    [...(doc.author_name ?? []), ...(doc.author_alternative_name ?? [])]
      .filter((n) => typeof n === "string" && !n.includes(","))
      .map((n) => n.trim().split(/\s+/).pop())
      .find((s) => /^\p{Script=Latin}[\p{Script=Latin}'’-]+$/u.test(s)) ?? "";
  // 5-letter prefix tolerates Dostoyevsky/Dostoyevski/Dostotvsky. No Latin name: Wikidata check only.
  const needle = spell(surname).slice(0, 5);
  // English page as fallback, when the visitor's wiki has none or it fails the author check.
  const sites = [...new Set([lang, "en"])];
  const links = new URLSearchParams({
    action: "wbgetentities", ids: ids.join("|"), props: "sitelinks", sitefilter: sites.map((l) => `${l}wiki`).join("|"), format: "json",
  });
  const entities = (await getJson(`/w/api.php?${links}`, fetcher, WIKIDATA))?.entities ?? {};
  // Sequential on purpose: the book is usually the first hit, and Wikimedia rate-limits bursts.
  for (const id of ids) {
    for (const wiki of sites) {
      const page = entities[id]?.sitelinks?.[`${wiki}wiki`]?.title;
      if (!page) continue;
      const summary = await getJson(`/api/rest_v1/page/summary/${encodeURIComponent(page)}`, fetcher, `https://${wiki}.wikipedia.org`);
      const extract = String(summary?.extract ?? "").trim();
      if (summary?.type === "standard" && extract && (needle.length < 3 || spell(extract).includes(needle))) {
        return { text: shorten(extract), qid: id };
      }
    }
  }
  return null;
}

/* -------------------------------------------------------------- rendering */

const fill = (values) => template.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? "");
const list = (arr, n) => (Array.isArray(arr) ? arr.slice(0, n).join(", ") : "");
/** degoog replaces this tag with locales/<visitor language>.json text (en.json as fallback). */
const t = (key) => `{{ t:plugin-${PLUGIN_ID}.${key} }}`;
const row = (labelKey, value) =>
  value ? `<div class="ol-detail"><dt>${t("labels." + labelKey)}</dt><dd>${escapeHtml(value)}</dd></div>` : "";

function renderCard(doc, description, coverUrl, context, isbn, more = "", { genres, year } = NO_FACTS) {
  const cover =
    coverUrl && typeof context?.signProxyUrl === "function"
      ? `<img class="ol-cover" src="${escapeHtml(context.signProxyUrl(coverUrl))}" alt="" loading="lazy">`
      : "";
  const details = [
    row("author", list(doc.author_name, 4)),
    row("firstPublished", year || doc.first_publish_year),
    row("pages", doc.number_of_pages_median),
    row("editions", doc.edition_count),
    row("isbn", isbn ?? doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0]),
    row("genres", genres.join(", ")),
    // Open Library subjects are an English mixed bag; only shown when Wikidata has no genre.
    genres.length ? "" : row("subjects", list(doc.subject, 6)),
  ].join("");
  return fill({
    cover,
    title: escapeHtml(doc.title),
    subtitle: doc.subtitle ? `<div class="ol-subtitle">${escapeHtml(doc.subtitle)}</div>` : "",
    url: escapeHtml(`${API}${doc.key}`),
    details: details ? `<dl class="ol-details">${details}</dl>` : "",
    description: description ? `<p class="ol-description">${escapeHtml(description)}</p>` : "",
    more,
  });
}

function renderMore(docs) {
  if (!docs.length) return "";
  const items = docs
    .map((d) => {
      const meta = [list(d.author_name, 2), d.first_publish_year].filter(Boolean).join(" · ");
      return `<li><a href="${escapeHtml(API + d.key)}" rel="noopener noreferrer">${escapeHtml(d.title)}</a>` +
        (meta ? ` <span class="ol-meta">${escapeHtml(meta)}</span>` : "") + "</li>";
    })
    .join("");
  return `<details class="ol-more"><summary class="ol-more-title">${t("more")} (${docs.length})</summary><ul>${items}</ul></details>`;
}

/** Words of a title for comparing: no case, accents or punctuation ("Savas ve baris" = "savaş ve barış"). */
const titleWords = (s) =>
  String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ı", "i").toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well a typed title matches a book title (TMDB slot's idea): 1 = same words,
 * 0.9 = one is the start of the other, else the share of common words.
 */
export function titleSimilarity(typed, title) {
  const q = titleWords(typed);
  const t = titleWords(title);
  if (!q.length || !t.length) return 0;
  if (q.join(" ") === t.join(" ")) return 1;
  const startsWith = (a, b) => b.every((w, i) => a[i] === w);
  if (startsWith(t, q) || startsWith(q, t)) return 0.9;
  return q.filter((w) => t.includes(w)).length / Math.max(q.length, t.length);
}

const POPULAR_EDITIONS = 50;

/**
 * Whether a keyword query ("1984 book") really meant this book. Wikidata found the work (title
 * match in some language, author checked) or the title is the same; a prefix match ("how to
 * write a" → "How to Write a Movie in 21 Days") only counts for a widely printed book.
 */
export function confidentMatch(typed, doc, work) {
  if (work?.qid) return true;
  const sim = Math.max(titleSimilarity(typed, doc.title), titleSimilarity(typed, `${doc.title} ${doc.subtitle ?? ""}`));
  return sim >= 1 || (sim >= 0.9 && (doc.edition_count ?? 0) >= POPULAR_EDITIONS);
}

/** One card for the best match, a short list for the rest. */
async function lookup(query, context, { allowTitle, strict = false }) {
  const isbn = parseIsbn(query);
  if (!isbn && !allowTitle) return "";
  const fetcher = context?.fetch ?? pluginFetch;
  const docs = (
    isbn ? await search({ isbn, limit: "1" }, fetcher) : await search({ q: query, limit: String(MAX_RESULTS) }, fetcher)
  ).filter((d) => d?.key && d?.title);
  if (!docs.length) return "";
  const [first, ...rest] = docs;
  const [work, olDescription, editionCover] = await bookExtras(first, context, { isbn, typed: isbn ? null : query });
  // Keyword queries guess at intent, so an unconvincing hit shows nothing rather than a wrong book.
  if (strict && !isbn && !confidentMatch(query, first, work)) return "";
  return renderBook(first, work, olDescription, editionCover, context, isbn, renderMore(rest));
}

/**
 * Summary, Open Library text and edition cover of a book, fetched together. With a known Wikidata
 * work (qid) the summary comes from it directly instead of a title search.
 */
function bookExtras(doc, context, { isbn = null, typed = null, qid = null } = {}) {
  const fetcher = context?.fetch ?? pluginFetch;
  const lang = wikiLanguage(context?.locale);
  // Inventaire first for an ISBN (edition cover), else only when Open Library has none.
  const coverIsbn = isbn ?? (doc.cover_i ? null : doc.isbn?.[0]);
  const summary = qid
    ? cached(`work:${lang}:${qid}`, async () => (await summaryFromIds([qid], doc, lang, fetcher)) ?? NO_WORK, NO_WORK)
    : fetchWikipediaSummary(doc, lang, fetcher, typed);
  return Promise.all([summary, fetchDescription(doc.key, fetcher), fetchInventaireCover(coverIsbn, fetcher)]);
}

async function renderBook(first, work, olDescription, editionCover, context, isbn, more = "") {
  const fetcher = context?.fetch ?? pluginFetch;
  const lang = wikiLanguage(context?.locale);
  const facts = await fetchWorkFacts(work.qid, lang, fetcher);
  // Open Library text is English: prefer it for English visitors, Wikipedia for everyone else.
  const description = lang === "en" ? olDescription || work.text : work.text || olDescription;
  const coverUrl = editionCover || (first.cover_i ? COVER(first.cover_i) : "");
  return renderCard(first, description, coverUrl, context, isbn, more, facts);
}

/* ---------------------------------------------------------------- exports */

function setup(ctx) {
  pluginFetch = typeof ctx?.fetch === "function" ? ctx.fetch : null;
  cache = typeof ctx?.useCache === "function" ? ctx.useCache("ext:media-books", DAY_MS) : null;
}

const safeLookup = async (query, context, opts) => {
  try {
    return await lookup(query, context, opts);
  } catch (error) {
    debug(error);
    return "";
  }
};

export const setupBooks = setup;

/** Whether the slot query asks for a book: an ISBN or "kitap X" / "X book". */
export const isBookQuery = (query) => parseIsbn(query) !== null || parseKeywordTitle(query) !== null;

/** Book card html for an ISBN or keyword query, "" when there is no convincing match. */
export function bookSlotHtml(query, context) {
  const title = parseIsbn(query) ? null : parseKeywordTitle(query);
  return safeLookup(title ?? query, context, { allowTitle: title !== null, strict: title !== null });
}

/** Wikidata ids of TMDB titles: P4947 film, P4983 TV series. */
const TMDB_PROP = { movie: "P4947", tv: "P4983" };
const claimIds = (claims) => (claims ?? []).map((c) => c?.mainsnak?.datavalue?.value?.id).filter((id) => /^Q\d+$/.test(id ?? ""));

/**
 * The book a TMDB title is based on: TMDB id → Wikidata item → "based on" (P144) → a written work
 * (has an author, P50) → its Open Library id (P648), else an exact title search.
 * Returns { doc, qid } or null. Linked by ids, so a film that only shares a book's name gets no book.
 */
async function sourceBook(mediaType, tmdbId, fetcher) {
  const prop = TMDB_PROP[mediaType];
  if (!prop || !/^\d+$/.test(String(tmdbId))) return null;
  return cached(`source:${prop}:${tmdbId}`, async () => {
    const found = new URLSearchParams({ action: "query", list: "search", srsearch: `haswbstatement:${prop}=${tmdbId}`, srlimit: "1", format: "json" });
    const film = (await getJson(`/w/api.php?${found}`, fetcher, WIKIDATA))?.query?.search?.[0]?.title;
    if (!/^Q\d+$/.test(film ?? "")) return null;
    const basedOn = claimIds((await getJson(`/w/api.php?action=wbgetclaims&entity=${film}&property=P144&format=json`, fetcher, WIKIDATA))?.claims?.P144).slice(0, 3);
    if (!basedOn.length) return null;
    const params = new URLSearchParams({ action: "wbgetentities", ids: basedOn.join("|"), props: "labels|claims", languages: "en", format: "json" });
    const entities = (await getJson(`/w/api.php?${params}`, fetcher, WIKIDATA))?.entities ?? {};
    for (const qid of basedOn) {
      // A comic or game may have no author (P50); a film never has one.
      const doc = entities[qid]?.claims?.P50 ? await openLibraryDocOf(entities[qid], fetcher) : null;
      if (doc) return { doc, qid };
    }
    return null;
  }, null);
}

/** Open Library doc of a Wikidata work: by its Open Library id (P648), else an exact English-title search. */
async function openLibraryDocOf(entity, fetcher) {
  const first = async (params) => (await search({ ...params, limit: "1" }, fetcher)).find((d) => d?.key && d?.title);
  const olid = (entity.claims.P648 ?? []).map((c) => c?.mainsnak?.datavalue?.value).find((v) => /^OL\d+[MW]$/.test(v ?? ""));
  const byId = olid ? await first({ q: olid.endsWith("W") ? `key:/works/${olid}` : `edition_key:${olid}` }) : null;
  if (byId) return byId;
  const label = entity.labels?.en?.value;
  const byTitle = label ? await first({ title: label }) : null;
  return byTitle && confidentMatch(label, byTitle, null) ? byTitle : null;
}

/** Book card for the novel a TMDB title is based on, or null. */
export async function bookForTmdb(mediaType, tmdbId, context) {
  try {
    const fetcher = context?.fetch ?? pluginFetch;
    const source = await sourceBook(mediaType, tmdbId, fetcher);
    if (!source) return null;
    const { doc } = source;
    const [work, olDescription, editionCover] = await bookExtras(doc, context, { qid: source.qid });
    const html = await renderBook(doc, work.qid ? work : { ...work, qid: source.qid }, olDescription, editionCover, context, null);
    return { doc, html };
  } catch (error) {
    debug(error);
    return null;
  }
}

const bookCommand = {
  name: "Open Library",
  description: "Search books on Open Library by title, author or ISBN.",
  trigger: "book",
  aliases: ["kitap", "ol"],
  supportsNojs: true,
  respectRateLimiting: true,
  init: setup,
  async execute(args, context) {
    const query = String(args ?? "").trim();
    if (!query) {
      return { title: "Open Library", html: `<p>${t("usage")} <code>!book 1984</code></p>` };
    }
    const html = await safeLookup(query, context, { allowTitle: true });
    return {
      title: "Open Library",
      html: html || `<p>${t("noResults")} <strong>${escapeHtml(query)}</strong></p>`,
    };
  },
};

export default bookCommand;
