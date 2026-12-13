import { resolvePs2Card, searchPs2 } from "./ps2.ts";
import { resolvePs3Card, searchPs3Local } from "./ps3.ts";
import { resolvePs4Card, searchPs4 } from "./ps4.ts";
import { normalizeName } from "../core/html.ts";
import type { Console, ConsoleCard, Fetch, Row } from "../types.ts";

const MAX_NAME_RESULTS = 8;

export type ConsolePlatform = {
  wikiHint: string;
  adoptArtworkTitle: boolean;
  resolve(id: string, fetcher: Fetch | null): Promise<ConsoleCard | null>;
};

export const PLATFORMS: Readonly<Record<Console, ConsolePlatform>> = Object.freeze({
  ps2: { wikiHint: "PS2", adoptArtworkTitle: true, resolve: resolvePs2Card },
  ps3: { wikiHint: "PS3", adoptArtworkTitle: false, resolve: resolvePs3Card },
  ps4: { wikiHint: "PS4", adoptArtworkTitle: true, resolve: resolvePs4Card },
});

const NAME_SEARCHERS: Readonly<Record<Console, (key: string, fetcher: Fetch | null) => Promise<Row[]>>> = Object.freeze({ ps2: searchPs2, ps3: searchPs3Local, ps4: searchPs4 });

const rankRows = (rows: Row[], key: string) => {
  const score = (row: Row) => {
    const name = normalizeName(row.name);
    if (name === key) return 0;
    return name.startsWith(key) ? 1 : 2;
  };
  return rows
    .map((row) => ({ row, score: score(row) }))
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.row.name.localeCompare(b.row.name) ||
        a.row.id.localeCompare(b.row.id),
    )
    .map(({ row }) => row);
};

export const searchTitles = async (platform: Console, key: string, fetcher: Fetch | null) => {
  const rows = await NAME_SEARCHERS[platform](key, fetcher);
  return rankRows(rows, key).slice(0, MAX_NAME_RESULTS);
};
