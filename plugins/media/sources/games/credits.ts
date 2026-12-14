import { cached } from "./util/cache.ts";
import { getJson } from "../../core/http.ts";
import { TTL } from "./state.ts";
import type { Fetch } from "./types.ts";

export type Role = "developer" | "publisher" | "director" | "producer" | "artist";
export type Credits = Partial<Record<Role, string[]>>;

/** The roles read from the English Wikipedia infobox; developer and publisher come from the stores. */
const INFOBOX_ROLES = ["director", "producer", "artist"] as const;

const LIST_TEMPLATE = /^(ubl|ubil|unbulleted list|unbulleted|plainlist|plain list|flatlist|hlist|bulleted list)$/i;

const withoutNoise = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");

/** `{{Infobox video game | key = value | …}}` as key → raw value, split at its own top-level pipes. */
const infoboxFields = (text: string) => {
  const start = text.search(/\{\{\s*Infobox video game/i);
  const fields: Record<string, string> = {};
  if (start < 0) return fields;
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (let i = start; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    if (pair === "{{" || pair === "[[") {
      depth++;
      part += pair;
      i++;
    } else if (pair === "}}" || pair === "]]") {
      depth--;
      i++;
      if (depth === 0) {
        parts.push(part);
        break;
      }
      part += pair;
    } else if (text[i] === "|" && depth === 1) {
      parts.push(part);
      part = "";
    } else {
      part += text[i];
    }
  }
  for (const field of parts.slice(1)) {
    const equals = field.indexOf("=");
    if (equals > 0) fields[field.slice(0, equals).trim().toLowerCase()] = field.slice(equals + 1);
  }
  return fields;
};

/** [[Page|Shown name]] → "Shown name", in one pass (a regex backtracks on many unclosed "[["). */
const unlinked = (value: string) =>
  value
    .split("[[")
    .map((part, i) => {
      const end = part.indexOf("]]");
      if (i === 0) return part;
      if (end < 0) return "[[" + part;
      const link = part.slice(0, end);
      return link.slice(link.lastIndexOf("|") + 1) + part.slice(end + 2);
    })
    .join("");

/** "{{ubl|[[Shigenori Soejima]]|Mumon Usuda (''Royal'')}}{{efn|…}}" → ["Shigenori Soejima", "Mumon Usuda"]. */
const namesIn = (value: string) => {
  let text = unlinked(value);
  // Innermost templates first: a list becomes lines, anything else (efn, notes) goes.
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/\{\{([^{}]*)\}\}/g, (_, body: string) => {
      const [name, ...args] = body.split("|");
      return LIST_TEMPLATE.test(name.trim()) ? `\n${args.join("\n")}\n` : "";
    });
  }
  const names = text.split(/\n|<br\s*\/?>|,/i).map((item) =>
    item
      .replace(/\([^()]*\)/g, "") // "(Wii)", "(''Royal'')": platform and edition notes
      .replaceAll("''", "")
      .replace(/^[\s*]+/, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  return [...new Set(names.filter(Boolean))];
};

export const parseInfoboxCredits = (wikitext: string): Credits => {
  const fields = infoboxFields(withoutNoise(String(wikitext ?? "")));
  const credits: Credits = {};
  for (const role of INFOBOX_ROLES) {
    const names = namesIn(fields[role] ?? "");
    if (names.length) credits[role] = names;
  }
  return credits;
};

/** Director, producer and artist from the infobox of the English Wikipedia page `title`. */
export const infoboxCredits = async (title: string, fetcher: Fetch | null): Promise<Credits> =>
  (await cached(
    "infobox-credits",
    title,
    async () => {
      const query = new URLSearchParams({ action: "parse", page: title, prop: "wikitext", section: "0", redirects: "1", format: "json", formatversion: "2" });
      const data = await getJson(`https://en.wikipedia.org/w/api.php?${query}`, { fetcher });
      return parseInfoboxCredits(String(data?.parse?.wikitext ?? ""));
    },
    TTL.wiki,
  )) ?? {};
