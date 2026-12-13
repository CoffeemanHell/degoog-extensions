import { cached } from "../util/cache.ts";
import { getJson } from "../../../core/http.ts";
import { TTL } from "../state.ts";
import type { Fetch } from "../types.ts";

export const protonTier = (appid: number, fetcher: Fetch | null) =>
  cached(
    "proton",
    String(appid),
    async () => {
      const data = await getJson(`https://www.protondb.com/api/v1/reports/summaries/${appid}.json`, { fetcher });
      const tier = String(data?.tier ?? "").toLowerCase();
      return /^[a-z]+$/.test(tier) ? tier : null;
    },
    TTL.proton,
  );
