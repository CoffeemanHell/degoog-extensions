// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { tmdb } from "../plugins/media/sources/tmdb/index.ts";

const json = (d) => new Response(JSON.stringify(d));

test("tmdb.tabs gives refs and exact-first order", async () => {
  tmdb.init({});
  tmdb.configure({ apiKey: "k" });
  const exact = { id: 1, media_type: "movie", title: "Dune", popularity: 6, vote_count: 900 };
  const partial = { id: 2, media_type: "movie", title: "Dune Part Two", popularity: 99, vote_count: 9000 };
  const fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/search/multi")) return json({ results: [partial, exact] });
    const id = Number(u.pathname.split("/")[3]);
    return json({ ...(id === 1 ? exact : partial), credits: { cast: [] } });
  };
  tmdb.configure({ apiKey: "k", exactTitle: "false" });
  const tabs = await tmdb.tabs({ raw: "dune", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual(tabs.map((t) => t.ref), [{ type: "movie", id: "1" }, { type: "movie", id: "2" }]);
  assert.ok(tabs[0].score > tabs[1].score);
  assert.equal(tabs[0].label, "Dune (Movie)");
  assert.equal(tmdb.wants({ raw: "dune", isbn: null, bookTitle: null }), true);
  assert.equal(tmdb.wants({ raw: "9780451524935", isbn: "9780451524935", bookTitle: null }), false);
  tmdb.configure({});
  assert.equal(tmdb.wants({ raw: "dune", isbn: null, bookTitle: null }), false, "no key, no TMDB");
});
