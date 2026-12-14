import { httpGet } from "../../../core/http.ts";
import { decode } from "../../../core/html.ts";
import { cached } from "../util/cache.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

/** PCGamingWiki finds a game's page by its Steam app id (a redirect). */
export const pcgwUrl = (appid: number) => `https://www.pcgamingwiki.com/api/appid.php?appid=${appid}`;

const ENGINE_LINK = /title="Engine:[^"]*">([^<]+)<\/a>/g;

/** The names in the infobox's "Engines" row; the row ends at the next infobox header. */
export const parseEngines = (html: string): string[] => {
  const start = html.indexOf(">Engines</th>");
  if (start < 0) return [];
  const end = html.indexOf("template-infobox-header", start);
  const row = html.slice(start, end < 0 ? undefined : end);
  return [...new Set([...row.matchAll(ENGINE_LINK)].map((match) => decode(match[1])).filter(Boolean))];
};

/**
 * The game's engines, [] when its page names none. Cargo queries are closed to the public, so the page itself is read.
 * shortcut: the whole page (~200 KB) is fetched for one row; cached a day per game.
 */
export const pcgwEngines = (appid: number, fetcher: Fetch | null) =>
  cached<string[]>(
    "pcgw-engines",
    String(appid),
    async () => {
      const response = await httpGet(pcgwUrl(appid), { fetcher });
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`pcgamingwiki.com ${response.status}`);
      return parseEngines(response.text);
    },
    TTL.steam,
  );
