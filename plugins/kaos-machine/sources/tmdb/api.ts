import { getJson } from "../../core/http.ts";
import type { Fetch } from "../../core/types.ts";
import { state } from "./state.ts";

// Ids in these paths come from TMDB answers: allow only "type/123/sub" shapes, so a bad answer cannot steer the request.
const TMDB_PATH = /^[a-z_]+(?:\/(?:\d+|[a-z_]+))*(?:\?[^#]*)?$/;

export const api = async (path: string, fetch?: Fetch): Promise<any> => {
  if (!TMDB_PATH.test(path)) return null;
  const sep = path.includes("?") ? "&" : "?";
  const url = `https://api.themoviedb.org/3/${path}${sep}api_key=${encodeURIComponent(state.apiKey)}&language=en-US`;
  return getJson(url, { fetcher: fetch, timeoutMs: 5000 });
};

/** Like api(), for optional extras (collection, translated titles): a failure only drops that part. */
export const apiOrNull = (path: string, fetch?: Fetch) => api(path, fetch).catch(() => null);
