// TMDB card based on the official degoog TMDB extension by fccview:
// https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot
import { esc, fill } from "./core/html.ts";
import { renderTabs } from "./core/tabs.ts";
import type { Ctx, InitCtx, Query, Settings, Source, Tab } from "./core/types.ts";
import { books, parseIsbn, parseKeywordTitle, t } from "./sources/books/index.ts";
import { GAME_SETTINGS, games } from "./sources/games/index.ts";
import { tmdb } from "./sources/tmdb/index.ts";
import { DEFAULT_MIN_VOTES } from "./sources/tmdb/state.ts";

// Order breaks score ties. Fallback sources run only when the others found nothing.
const SOURCES: Source[] = [tmdb, games, books];
const MAX_TABS = 6;
// A slow extend (Wikidata) keeps going in the background and fills its cache; degoog's slot timeout is 10 s.
const EXTEND_WAIT_MS = 3000;
// The whole answer, slow sources (games: 8 s) plus extend, stays under that 10 s.
const BUDGET_MS = 9000;
const EMPTY = Object.freeze({ title: "", html: "" });

let template = "{{content}}";

const toQuery = (raw: string, explicit = false): Query => {
  const isbn = parseIsbn(raw);
  return { raw, isbn, bookTitle: isbn ? null : parseKeywordTitle(raw), explicit };
};

const collect = async (sources: Source[], q: Query, ctx: Ctx, t: unknown): Promise<Tab[]> =>
  (await Promise.all(sources.map((s) => s.tabs(q, ctx, t).catch(() => [])))).flat();

const withTimeout = <T>(task: Promise<T>, ms: number, fallback: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => (timer = setTimeout(resolve, ms, fallback)));
  return Promise.race([task.catch(() => fallback), late]).finally(() => clearTimeout(timer));
};

/** Sorted tabs from every source that wants the query; fallback sources wait for an empty answer unless explicit. */
const compose = async (q: Query, ctx: Ctx, t: unknown): Promise<Tab[]> => {
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>((resolve) => (budgetTimer = setTimeout(resolve, BUDGET_MS, null)));
  const wanted = SOURCES.filter((s) => s.wants(q));
  const only = wanted.find((s) => s.exclusive?.(q));
  const wanting = only ? [only] : wanted;
  const first = q.explicit ? wanting : wanting.filter((s) => !s.fallback);
  let tabs = await collect(first, q, ctx, t);
  if (!tabs.length && !q.explicit) tabs = await collect(wanting.filter((s) => s.fallback), q, ctx, t);
  const sorted = tabs.toSorted((a, b) => b.score - a.score);
  // Whatever extend has not finished when the budget runs out is dropped.
  const extended = await Promise.race([extend(sorted, ctx), budget]).finally(() => clearTimeout(budgetTimer));
  return unique(extended ?? sorted).slice(0, MAX_TABS);
};

/** The novel a film is based on can also be the direct book result: keep the first copy. */
const unique = (tabs: Tab[]) => {
  const seen = new Set<string>();
  return tabs.filter((tab) => {
    if (!tab.ref) return true;
    const key = `${tab.ref.type}:${tab.ref.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const extend = async (tabs: Tab[], ctx: Ctx): Promise<Tab[]> => {
  const extenders = SOURCES.filter((s) => s.extend);
  if (!tabs.length || !extenders.length) return tabs;
  const extra = await withTimeout(Promise.all(extenders.map((s) => s.extend!(tabs[0], ctx))), EXTEND_WAIT_MS, []);
  return [tabs[0], ...extra.filter((tab): tab is Tab => tab !== null), ...tabs.slice(1)];
};

export const slot = {
  isClientExposed: false,
  id: "media",
  name: "Media",
  position: "above-results",
  slotPositions: ["above-results", "at-a-glance", "above-sidebar", "below-sidebar"],
  description:
    "Movie, TV, book and game cards: TMDB details with the source novel as a tab, book cards for ISBNs or \"kitap X\", PC games from Steam and PlayStation title IDs with emulator compatibility.",

  settingsSchema: [
    {
      key: "apiKey",
      label: "API Key",
      type: "password",
      required: true,
      secret: true,
      placeholder: "Free at themoviedb.org",
      description:
        "Key is needed in order to get cast photos, filmography, movie/TV search. Get one at https://www.themoviedb.org/settings/api",
    },
    {
      key: "browserLanguage",
      label: "Use browser language",
      type: "toggle",
      default: "true",
      description:
        "Show overviews, taglines and biographies in the visitor's browser language when TMDB has them.",
    },
    {
      key: "details",
      label: "Show extra details",
      type: "toggle",
      default: "true",
      description: "Age rating, runtime or season count, status, genres, tagline and original title.",
    },
    {
      key: "crew",
      label: "Show director and writer",
      type: "toggle",
      default: "true",
      description: "Director and writer for movies, creators for TV shows.",
    },
    {
      key: "collection",
      label: "Show collection",
      type: "toggle",
      default: "true",
      description: "Which film of a series it is. Costs one extra request per movie in a collection.",
    },
    {
      key: "personBio",
      label: "Show person biography",
      type: "toggle",
      default: "true",
      description: "Photo, birth date, place of birth and biography above a person's filmography.",
    },
    {
      key: "exactTitle",
      label: "Exact title match",
      type: "toggle",
      default: "true",
      description:
        "Only show titles and people whose name matches the query exactly. Words like \"movie\" or \"series\" in the query still allow close matches.",
    },
    {
      key: "minVotes",
      label: "Minimum votes",
      type: "number",
      min: "0",
      default: String(DEFAULT_MIN_VOTES),
      description:
        "Hide movies and TV shows with fewer TMDB votes than this, so obscure titles that only share a name stay out. Words like \"movie\" or \"series\" in the query skip this check. Upcoming titles always show. 0 shows everything.",
    },
    ...GAME_SETTINGS,
  ],

  init(ctx: InitCtx) {
    template = ctx.template || "{{content}}";
    for (const source of SOURCES) source.init?.(ctx);
  },

  configure(settings: Settings) {
    for (const source of SOURCES) source.configure?.(settings);
  },

  trigger(query: string) {
    const q = toQuery(query.trim());
    return SOURCES.some((s) => s.wants(q));
  },

  async execute(this: { t?: unknown }, query: string, ctx: Ctx) {
    const tabs = await compose(toQuery(query.trim()), ctx, this.t);
    return tabs.length ? { title: "", html: fill(template, { content: renderTabs(tabs) }) } : EMPTY;
  },
};

export default {
  name: "Media",
  description: "Movies, TV, books and games in one search, without the popularity thresholds of plain searches.",
  trigger: "media",
  aliases: ["ind", "pop"],
  supportsNojs: true,
  respectRateLimiting: true,
  init: (ctx: InitCtx) => slot.init(ctx),
  async execute(this: { t?: unknown }, args: string | undefined, ctx: Ctx) {
    const query = (args ?? "").trim();
    if (!query) return { title: "Media", html: `<p>${t("usage")} <code>!media dune</code></p>` };
    const tabs = await compose(toQuery(query, true), ctx, this.t);
    return {
      title: "Media",
      html: tabs.length ? fill(template, { content: renderTabs(tabs) }) : `<p>${t("noResults")} <strong>${esc(query)}</strong></p>`,
    };
  },
};
