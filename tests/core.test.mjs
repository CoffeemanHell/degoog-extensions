// Run: bun run test
import assert from "node:assert/strict";
import test from "node:test";
import { esc, fill } from "../plugins/media/core/html.ts";
import { renderTabs } from "../plugins/media/core/tabs.ts";
import { similarity } from "../plugins/media/core/match.ts";
import { createCache } from "../plugins/media/core/cache.ts";
import { getJson } from "../plugins/media/core/http.ts";

test("esc escapes markup and template braces", () => {
  assert.equal(esc('<a href="x">{{t}}</a>\''), "&lt;a href=&quot;x&quot;&gt;&#123;&#123;t}}&lt;/a&gt;&#39;");
  assert.equal(esc(null), "");
  assert.equal(fill("<p>{{a}}{{b}}</p>", { a: "1" }), "<p>1</p>");
});

test("renderTabs escapes labels and needs no script", () => {
  const html = renderTabs([
    { label: "<b>", html: "<p>one</p>", score: 1 },
    { label: "two", html: "<p>two</p>", score: 0.5 },
  ]);
  assert.match(html, /&lt;b&gt;/);
  assert.equal(html.match(/type="radio"/g).length, 2);
  assert.match(html, /class="media-tab-input"[^>]*checked/);
  assert.doesNotMatch(html, /onclick|<script/);
  assert.equal(renderTabs([{ label: "x", html: "<p>only</p>", score: 1 }]), "<p>only</p>");
});

test("similarity folds case and accents, weights are per caller", () => {
  assert.equal(similarity("Amélie", "amelie"), 1);
  assert.equal(similarity("the matrix", "The Matrix Reloaded"), 0.9);
  assert.equal(similarity("savas ve baris", "Savaş ve Barış"), 1);
  assert.ok(Math.abs(similarity("a b c", "a x y") - 1 / 3) < 1e-9);
  assert.equal(similarity("", "x"), 0);
  assert.equal(similarity("a b", "a b c d", { exact: 1, prefix: 0.5, partialMax: 1 }), 0.5);
  assert.equal(similarity("a b c d e", "a b c d x", { exact: 1, prefix: 0.9, partialMax: 0.7 }), 0.7);
});

const store = () => {
  const m = new Map();
  const writes = [];
  return {
    writes,
    useCache: () => ({
      get: async (k) => (m.has(k) ? m.get(k) : null),
      set: async (k, v, ttl) => {
        writes.push({ k, v, ttl });
        m.set(k, v);
      },
    }),
  };
};

test("cached shares one load per key and stores failures briefly", async () => {
  const s = store();
  const { cached } = createCache(s.useCache, "t", { hit: 100, miss: 50, error: 5 });
  let loads = 0;
  const load = async () => (++loads, "v");
  assert.deepEqual(await Promise.all([cached("k", load, ""), cached("k", load, "")]), ["v", "v"]);
  assert.equal(loads, 1);
  assert.equal(await cached("k", load, ""), "v");
  assert.equal(loads, 1);
  assert.equal(await cached("bad", async () => { throw new Error("x"); }, "fb"), "fb");
  assert.equal(s.writes.find((w) => w.k === "bad").ttl, 5);
  await cached("none", async () => [], []);
  assert.equal(s.writes.find((w) => w.k === "none").ttl, 50);
});

test("cached skips the write when the error ttl is 0", async () => {
  const s = store();
  const { cached } = createCache(s.useCache, "t", { hit: 100, miss: 50, error: 0 });
  await cached("bad", async () => { throw new Error("x"); }, null);
  assert.equal(s.writes.length, 0);
});

test("getJson: 404 is nothing found, other bad statuses and oversized bodies reject", async () => {
  const status = (code) => async () => new Response("no", { status: code });
  assert.equal(await getJson("https://x.test/a", { fetcher: status(404), timeoutMs: 100 }), null);
  await assert.rejects(getJson("https://x.test/a", { fetcher: status(500), timeoutMs: 100 }));
  const big = async () => new Response("x".repeat(20));
  await assert.rejects(getJson("https://x.test/a", { fetcher: big, timeoutMs: 100, maxBytes: 10 }));
  const ok = async () => new Response('{"a":1}');
  assert.deepEqual(await getJson("https://x.test/a", { fetcher: ok, timeoutMs: 100 }), { a: 1 });
  const hang = () => new Promise(() => {});
  await assert.rejects(getJson("https://x.test/a", { fetcher: hang, timeoutMs: 50 }), "a fetch that ignores its signal still times out");
});

test("books weights split on apostrophes like the old book matcher", async () => {
  const { BOOK_WEIGHTS } = await import("../plugins/media/sources/books/openlibrary.ts");
  assert.equal(similarity("alice s adventures in wonderland", "Alice's Adventures in Wonderland", BOOK_WEIGHTS), 1);
  assert.ok(similarity("alice s adventures in wonderland", "Alice's Adventures in Wonderland") < 1, "TMDB-style default keeps apostrophes");
});

test("one browser-language setting drives every source's language and labels", async () => {
  const { slot } = await import("../plugins/media/index.ts");
  const { contentLanguage, wikiLanguage } = await import("../plugins/media/core/locale.ts");
  const { t: bookT } = await import("../plugins/media/sources/books/render.ts");
  assert.equal(wikiLanguage("zh-Hant-TW"), "zh", "every source reads a long locale the same way");
  slot.configure({ browserLanguage: "false" });
  assert.equal(contentLanguage("tr-TR"), "en", "books follow the setting like films and games");
  assert.doesNotMatch(bookT("more"), /\{\{/, "English label right away");
  slot.configure({});
  assert.equal(contentLanguage("tr-TR"), "tr");
  assert.equal(bookT("more"), "{{ t:plugin-media.more }}");
});
