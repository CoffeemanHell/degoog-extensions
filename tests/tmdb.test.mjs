// Run: bun run test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { tmdb } from "../plugins/kaos-machine/sources/tmdb/index.ts";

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

test("a failed details request is not cached as a thin card", async () => {
  const kept = new Map();
  tmdb.init({ useCache: () => ({ get: async (k) => kept.get(k) ?? null, set: async (k, v) => void kept.set(k, v) }) });
  tmdb.configure({ apiKey: "k" });
  const film = { id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 };
  let detailsUp = false;
  let searches = 0;
  const fetch = async (url) => {
    if (new URL(url).pathname.endsWith("/search/multi")) return (searches++, json({ results: [film] }));
    return detailsUp ? json({ ...film, overview: "Spice.", credits: { cast: [] } }) : new Response("busy", { status: 503 });
  };
  const q = { raw: "dune", isbn: null, bookTitle: null };
  assert.deepEqual(await tmdb.tabs(q, { fetch }), []);
  detailsUp = true;
  assert.match((await tmdb.tabs(q, { fetch }))[0].html, /Spice\./);
  assert.equal(searches, 2);
});

const memory = () => {
  const m = new Map();
  return { useCache: () => ({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) }) };
};

test("one failed details request keeps the other tabs and is retried", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k", exactTitle: "false" });
  const a = { id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 };
  const b = { id: 2, media_type: "movie", title: "Dune", popularity: 50, vote_count: 9000, release_date: "1984-12-14" };
  let bUp = false;
  let searches = 0;
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return (searches++, json({ results: [a, b] }));
    if (p.endsWith("/movie/2") && !bUp) return new Response("busy", { status: 503 });
    return json({ ...(p.endsWith("/movie/1") ? a : b), credits: { cast: [] } });
  };
  const q = { raw: "dune", isbn: null, bookTitle: null };
  assert.equal((await tmdb.tabs(q, { fetch })).length, 1);
  bUp = true;
  assert.equal((await tmdb.tabs(q, { fetch })).length, 2);
  assert.equal(searches, 2, "the incomplete answer was not cached");
});

test("a failed person request still shows the movie", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const person = { id: 9, media_type: "person", name: "John Carter", popularity: 50 };
  const movie = { id: 3, media_type: "movie", title: "John Carter", popularity: 40, vote_count: 9000 };
  const fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/search/multi")) return json({ results: [person, movie] });
    if (p.includes("/person/")) return new Response("busy", { status: 503 });
    return json({ ...movie, credits: { cast: [] } });
  };
  const tabs = await tmdb.tabs({ raw: "john carter", isbn: null, bookTitle: null }, { fetch });
  assert.deepEqual(tabs.map((t) => t.ref), [{ type: "movie", id: "3" }]);
});

test("a TMDB id cannot break out of the season link", async () => {
  tmdb.init(memory());
  tmdb.configure({ apiKey: "k" });
  const show = { id: '1?x=" onmouseover="alert(1)', media_type: "tv", name: "Dark", popularity: 90, vote_count: 9000 };
  const fetch = async (url) =>
    new URL(url).pathname.endsWith("/search/multi")
      ? json({ results: [show] })
      : json({ ...show, seasons: [{ season_number: 1, name: "Season 1", episode_count: 10 }] });
  const [tab] = await tmdb.tabs({ raw: "dark", isbn: null, bookTitle: null }, { fetch });
  assert.match(tab.html, /tmdb-season-link/);
  assert.doesNotMatch(tab.html, /" onmouseover="/);
});

test("keyword patterns are built once per translator and again when a locale loads", async () => {
  const { keywordPatterns } = await import("../plugins/kaos-machine/sources/tmdb/match.ts");
  const t = { translations: { tr: { "kaos-machine-slot": { keywords: "dizi" } } } };
  const first = keywordPatterns(t);
  assert.equal(keywordPatterns(t), first, "same translator, same patterns");
  t.translations.it = { "kaos-machine-slot": { keywords: "serie" } };
  assert.ok(keywordPatterns(t)[0].test("una serie"), "a new locale's words count");
});
