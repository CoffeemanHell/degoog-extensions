import { cached } from "../core/cache.ts";
import { getJson } from "../core/http.ts";
import { pcMatchKey } from "./steam.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

type GogProduct = { title?: string; slug?: string; productType?: string };

export const gogUrl = (name: string, fetcher: Fetch | null) =>
  cached(
    "gog",
    pcMatchKey(name),
    async () => {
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
      return product ? `https://www.gog.com/en/game/${product.slug}` : null;
    },
    TTL.gog,
  );
