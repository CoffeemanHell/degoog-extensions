// Run: npm test  (fake fetch, no network)
import assert from "node:assert/strict";
import test from "node:test";
import { slot } from "../plugins/tmdb-slot/index.js";

const memoryCache = () => {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), set: async (k, v) => void m.set(k, v) };
};

const fakeFetch = () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, signal: init?.signal });
    const { pathname } = new URL(url);
    const body = pathname.endsWith("/search/multi")
      ? { results: [{ id: 1, media_type: "movie", title: "Dune", popularity: 90, vote_count: 9000 }] }
      : { id: 1, title: "Dune", credits: { cast: [] } };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
};

test("TMDB answers are cached and every request has a timeout", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  const f = fakeFetch();
  const context = { fetch: f.fetch };

  assert.match((await slot.execute("dune", context)).html, /Dune/);
  const first = f.calls.length;
  assert.ok(first >= 2, "search plus details");
  assert.ok(f.calls.every((c) => c.signal instanceof AbortSignal));

  assert.match((await slot.execute("dune", context)).html, /Dune/);
  assert.equal(f.calls.length, first, "the same search again makes no request");

  slot.configure({ apiKey: "test-key", exactTitle: "false" });
  await slot.execute("dune", context);
  assert.ok(f.calls.length > first, "changed settings render again");
});

test("an empty answer is not cached (it may be a TMDB failure)", async () => {
  slot.init({ template: "{{content}}", useCache: memoryCache });
  slot.configure({ apiKey: "test-key" });
  let calls = 0;
  const fetch = async () => (calls++, new Response("rate limited", { status: 429 }));
  assert.equal((await slot.execute("dune", { fetch })).html, "");
  await slot.execute("dune", { fetch });
  assert.equal(calls, 2);
});
