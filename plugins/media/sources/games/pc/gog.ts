import { cached } from "../util/cache.ts";
import { getJson } from "../../../core/http.ts";
import { pcMatchKey } from "./steam.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

type GogProduct = {
  title?: string;
  slug?: string;
  productType?: string;
  releaseDate?: string;
  reviewsCount?: number;
  genres?: { name?: string }[];
  coverVertical?: string;
  developers?: unknown[];
  publishers?: unknown[];
};

export type GogGame = {
  title: string;
  url: string;
  year: string;
  genres: string[];
  cover: string;
  reviews: number;
  developers: string[];
  publishers: string[];
};

const names = (list: unknown[] | undefined) => (list ?? []).flatMap((name) => (typeof name === "string" && name.trim() ? [name.trim()] : []));

/** A Steam miss shows a GOG game only with this many reviews, unless the query said "game". */
export const GOG_MIN_REVIEWS = 20;

/** The GOG game or pack whose name is exactly `name`, from one cached catalog search. */
export const gogGame = (name: string, fetcher: Fetch | null) =>
  cached(
    // Not "gog": that cache held bare store URLs before 1.3.
    "gog-game",
    pcMatchKey(name),
    async (): Promise<GogGame | null> => {
      const data = await getJson(
        // GOG sells some games only as a pack: "The Witcher 3: Wild Hunt — Remastered".
        `https://catalog.gog.com/v1/catalog?limit=20&query=${encodeURIComponent("like:" + name)}&productType=in:game,pack`,
        { fetcher },
      );
      const wanted = pcMatchKey(name);
      const matches = ((data?.products ?? []) as GogProduct[]).filter(
        (item) => item?.slug && pcMatchKey(item.title) === wanted && /^[a-z0-9_-]+$/i.test(item.slug),
      );
      const product = matches.find((item) => item.productType === "game") ?? matches[0];
      if (!product) return null;
      return {
        title: String(product.title),
        url: `https://www.gog.com/en/game/${product.slug}`,
        year: /^\d{4}/.exec(product.releaseDate ?? "")?.[0] ?? "",
        genres: (product.genres ?? []).flatMap((genre) => (typeof genre?.name === "string" ? [genre.name] : [])),
        // GOG's image CDN serves every .jpg as .webp too, about a quarter smaller.
        cover: /^https:\/\/[\w.-]+\.gog-statics\.com\//.test(product.coverVertical ?? "") ? String(product.coverVertical).replace(/\.jpg$/, ".webp") : "",
        reviews: Number(product.reviewsCount) || 0,
        developers: names(product.developers),
        publishers: names(product.publishers),
      };
    },
    TTL.gog,
  );

export const gogUrl = async (name: string, fetcher: Fetch | null) => (await gogGame(name, fetcher))?.url ?? null;
