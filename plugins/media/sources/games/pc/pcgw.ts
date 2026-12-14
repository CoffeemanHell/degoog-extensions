import { httpGet } from "../../../core/http.ts";
import { decode } from "../../../core/html.ts";
import { cached } from "../util/cache.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

/** PCGamingWiki finds a game's page by its Steam app id (a redirect). */
export const pcgwUrl = (appid: number) => `https://www.pcgamingwiki.com/api/appid.php?appid=${appid}`;

const ENGINE_LINK = /title="Engine:[^"]*">([^<]+)<\/a>/g;

const namesIn = (html: string) => [...html.matchAll(ENGINE_LINK)].map((match) => decode(match[1])).filter(Boolean);

/**
 * The names in the infobox's "Engines" rows, up to the next infobox header. Rows the page marks
 * "Former" (an engine the game moved off) are left out, unless every row is one.
 */
export const parseEngines = (html: string): string[] => {
  const start = html.indexOf(">Engines</th>");
  if (start < 0) return [];
  const end = html.indexOf("template-infobox-header", start);
  const rows = html.slice(start, end < 0 ? undefined : end).split("<tr");
  const current = namesIn(rows.filter((row) => !row.includes('template-infobox-type">Former<')).join(""));
  return [...new Set(current.length ? current : namesIn(rows.join("")))];
};

/**
 * The game's engines, [] when its page names none. Cargo queries are closed to the public, so the page itself is read.
 * shortcut: the whole page (~200 KB) is fetched for one row; cached a day per game.
 */
export const pcgwEngines = (appid: number, fetcher: Fetch | null) =>
  cached<string[]>(
    "pcgw-current-engines",
    String(appid),
    async () => {
      const response = await httpGet(pcgwUrl(appid), { fetcher });
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`pcgamingwiki.com ${response.status}`);
      return parseEngines(response.text);
    },
    TTL.steam,
  );
