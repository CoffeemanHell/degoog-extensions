// itch.io games, from its public browse lists (robots.txt keeps /search off limits; it has no search API).
// The lists are read once a day, kept small (one array per game, no field names) and stored on disk with zstd.
import { readStored, writeStored } from "../../../core/disk-store.ts";
import { httpGet } from "../../../core/http.ts";
import { DAY_MS, ERROR_TTL_MS, debug } from "../state.ts";
import type { Fetch } from "../types.ts";
import { safeUrl } from "../util/url.ts";
import { pcMatchKey } from "./steam.ts";

const STORE_NAME = "itch-games";
/** The best-rated list: the only browse list that shows how many ratings a game has (best-selling shows none). */
const LIST = "top-rated";
// itch.io stops at page 200 (36 games each).
const MAX_PAGES = 200;
const PAGE_DELAY_MS = 250;
const PAGE_TIMEOUT_MS = 15 * 1000;
/** Fewer ratings than this is never a card; such games are not kept. */
const KEEP_MIN_RATINGS = 10;
const TEXT_LENGTH = 160;

const PLATFORMS = ["Windows", "macOS", "Linux", "Android", "Web"] as const;

export type ItchGame = {
  title: string;
  url: string;
  author: string;
  ratings: number;
  /** Average rating out of 5, two decimals; 0 when unknown. */
  rating: number;
  price: string;
  platforms: string[];
  genre: string;
  cover: string;
  text: string;
};

/** One game as stored: [title, page, author, ratings, rating×100, price, platform bits, genre, cover, text]. */
type Row = [string, string, string, number, number, string, number, string, string, string];

// itch.io writes the cell's attributes in either order.
const CELL_START = /(?=<div[^>]*\sclass="game_cell[\s"])/;
const ITCH_PAGE = /^https:\/\/([a-z0-9-]+)\.itch\.io\/([^/?#]+)$/i;
const COVER_HOST = "https://img.itch.zone/";

const decode = (value: string) =>
  value
    .replaceAll(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();

const first = (cell: string, pattern: RegExp) => decode(pattern.exec(cell)?.[1] ?? "");

const platformMark = (name: (typeof PLATFORMS)[number]) => (name === "Web" ? 'class="web_flag"' : `title="Download for ${name}"`);

const toRow = (cell: string): Row | null => {
  const url = safeUrl(first(cell, /class="title game_link"[^>]*href="([^"]+)"/), "itch.io").replace(/\/$/, "");
  const title = first(cell, /class="title game_link"[^>]*>([^<]*)</);
  const ratings = Number((/class="rating_count">\(([\d,]+)/.exec(cell)?.[1] ?? "0").replaceAll(",", ""));
  if (!url || !title || ratings < KEEP_MIN_RATINGS) return null;
  const page = ITCH_PAGE.exec(url);
  const cover = first(cell, /data-lazy_src="([^"]+)"/);
  const platforms = PLATFORMS.reduce((bits, name, i) => (cell.includes(platformMark(name)) ? bits | (1 << i) : bits), 0);
  return [
    title,
    page ? `${page[1]}/${page[2]}` : url,
    first(cell, /class="game_author"><a[^>]*>([^<]*)</),
    ratings,
    Math.round(Number(/data-tooltip="([\d.]+) average rating/.exec(cell)?.[1] ?? 0) * 100),
    first(cell, /class="price_value">([^<]*)</),
    platforms,
    first(cell, /class="game_genre">([^<]*)</),
    cover.startsWith(COVER_HOST) ? cover.slice(COVER_HOST.length) : "",
    first(cell, /class="game_text"[^>]*>([^<]*)</).slice(0, TEXT_LENGTH),
  ];
};

/** The games in one browse page's HTML. */
export const parseItchPage = (html: string): Row[] =>
  html
    .split(CELL_START)
    .map(toRow)
    .filter((row): row is Row => row !== null);

const fromRow = ([title, page, author, ratings, rating, price, bits, genre, cover, text]: Row): ItchGame => ({
  title,
  url: page.startsWith("https://") ? page : `https://${page.replace("/", ".itch.io/")}`,
  author,
  ratings,
  rating: rating / 100,
  price,
  platforms: PLATFORMS.filter((_, i) => bits & (1 << i)),
  genre,
  cover: cover ? COVER_HOST + cover : "",
  text,
});

type Index = Map<string, ItchGame[]>;

const toIndex = (rows: Row[]): Index => {
  const index: Index = new Map();
  for (const row of rows) {
    const game = fromRow(row);
    const key = pcMatchKey(game.title);
    if (key) index.set(key, [...(index.get(key) ?? []), game]);
  }
  for (const games of index.values()) games.sort((a, b) => b.ratings - a.ratings);
  return index;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every page of one list until it ends (or fails): one request at a time, with a pause between. */
const readList = async (list: string, fetcher: Fetch | null): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await wait(PAGE_DELAY_MS);
    // A page that fails throws: half a list must not replace a whole one.
    const response = await httpGet(`https://itch.io/games/${list}?page=${page}&format=json`, {
      fetcher,
      timeoutMs: PAGE_TIMEOUT_MS,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`itch.io ${list} page ${page}: HTTP ${response.status}`);
    const content = (JSON.parse(response.text) as { content?: unknown }).content;
    // A page with no game is past the list's end.
    if (typeof content !== "string" || !/class="game_cell[\s"]/.test(content)) break;
    rows.push(...parseItchPage(content));
  }
  return rows;
};

/** One row per game: a game that moved up a page while the list was read is kept once. */
const download = async (fetcher: Fetch | null): Promise<Row[]> => [
  ...new Map((await readList(LIST, fetcher)).map((row) => [row[1], row])).values(),
];

let index: Index | null = null;
let savedAt = 0;
let retryAt = 0;
let fromDisk: Promise<void> | null = null;
let downloading: Promise<void> | null = null;
let epoch = 0;

const refresh = async (fetcher: Fetch | null) => {
  const started = epoch;
  const rows = await download(fetcher).catch((error: unknown) => {
    debug("itch.io list:", error);
    return [];
  });
  // resetItch() ran meanwhile: this list belongs to before it.
  if (started !== epoch) return;
  if (!rows.length) {
    retryAt = Date.now() + ERROR_TTL_MS;
    return;
  }
  index = toIndex(rows);
  savedAt = Date.now();
  await writeStored(STORE_NAME, JSON.stringify(rows));
};

/**
 * The itch.io games by match key, or null before the first list is in. Never waits for a download:
 * the list on disk is read once, and a missing or day-old list is downloaded in the background.
 */
export const itchIndex = async (fetcher: Fetch | null): Promise<Index | null> => {
  fromDisk ??= readStored(STORE_NAME).then((stored) => {
    if (!stored || index) return;
    try {
      index = toIndex(JSON.parse(stored.text) as Row[]);
      savedAt = stored.savedAt;
    } catch (error) {
      debug("itch.io: the list on disk does not parse:", error);
    }
  });
  await fromDisk;
  if (Date.now() - savedAt >= DAY_MS && Date.now() >= retryAt) {
    downloading ??= refresh(fetcher)
      .catch((error: unknown) => {
        debug("itch.io: could not read the lists:", error);
        retryAt = Date.now() + ERROR_TTL_MS;
      })
      .finally(() => {
        downloading = null;
      });
  }
  return index;
};

/** The itch.io games named exactly `title`, most rated first. */
export const itchGames = async (title: string, fetcher: Fetch | null): Promise<ItchGame[]> =>
  (await itchIndex(fetcher))?.get(pcMatchKey(title)) ?? [];

/** Company words and punctuation do not tell two names apart ("Coolom Games" is "CoolomGames"). */
const COMPANY_WORDS = /\b(?:inc|llc|ltd|gmbh|co|corp|studios?|games|team|interactive|entertainment|productions?)\b\.?/g;
const personKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(COMPANY_WORDS, "")
    .replaceAll(/[^\p{L}\p{N}]/gu, "");
// A short name inside a longer one ("niv" in "nivida") is no proof; four letters or more is.
const MIN_PART = 4;

/** Whether an itch.io author is one of a store's developers or publishers ("Anuke" and "AnukenDev"). */
export const sameMaker = (author: string, makers: string[]) => {
  const a = personKey(author);
  return (
    a !== "" &&
    makers.some((maker) => {
      const m = personKey(maker);
      if (!m) return false;
      if (a === m) return true;
      const [short, long] = a.length < m.length ? [a, m] : [m, a];
      return short.length >= MIN_PART && long.includes(short);
    })
  );
};

/** The itch.io page of the same game as a Steam or GOG one: same name and same maker. */
export const itchPageOf = async (title: string, makers: string[], fetcher: Fetch | null) =>
  (await itchGames(title, fetcher)).find((game) => sameMaker(game.author, makers))?.url ?? "";

/** Resolves once a background download (if any) is over. */
export const itchDownloaded = () => downloading ?? Promise.resolve();

/** Forgets the list, so tests start from nothing. */
export const resetItch = () => {
  epoch++;
  index = null;
  savedAt = 0;
  retryAt = 0;
  fromDisk = null;
  downloading = null;
};
