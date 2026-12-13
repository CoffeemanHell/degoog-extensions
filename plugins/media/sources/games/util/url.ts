const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");

const hostMatches = (hostname: string, domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

export const safeUrl = (value: unknown, domain?: string) => {
  try {
    const url = new URL(text(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (domain && !hostMatches(url.hostname, domain)) return "";
    return url.href;
  } catch {
    return "";
  }
};

/** "Pokémon Sword" → ["pokemon", "sword"]: accents go first, so "pokemon" still matches. The one rule for game names. */
export const nameWords = (value: unknown) =>
  text(value).normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export const normalizeName = (value: unknown) => nameWords(value).join("");
