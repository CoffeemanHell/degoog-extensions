# Media

Movie, TV and book cards for [degoog](https://degoog-org.github.io/docs/index.html).

| Search | Shows |
| --- | --- |
| `the silence of the lambs` | TMDB card, with the novel it is based on as a second tab |
| `9780451524935`, `kitap sefiller`, `1984 book` | Book card |
| `!book <title or ISBN>` (also `!kitap`, `!ol`) | Book search |

- Setting: a TMDB API key, needed for movies and TV only.
- Data: TMDB, Open Library, Wikidata, Wikipedia and Inventaire.

## Layout

```
index.ts        the slot: runs the sources, merges their tabs, draws them
core/           shared parts: types, escaping, card layout, tabs, title match, cache, HTTP
sources/tmdb/   movies, TV, people
sources/books/  Open Library, Wikidata, the !book command
```

A source is `{ id, wants(query), tabs(query, ctx) }` and returns `[{ label, html, score, ref? }]`.
Optional: `extend(topTab)` adds a tab tied to another source's best tab (the book a film is based on),
and `fallback: true` runs it only when the other sources found nothing. Adding a source is one folder
plus one entry in `SOURCES`.

## Rules

- No inline JavaScript: tabs are hidden radios plus `:checked`, so they work without JS and under a strict CSP.
- Every source draws its panel with `card()` from `core/card.ts` (poster, `TYPE · year · …` line, title, short lines, text), so all tabs look alike. Shared classes use `media-`; a source's own extras keep its prefix (`tmdb-`, `imdb-`).
- Labels are plain text; `renderTabs` escapes them. Panels escape their own values with `esc`.
- No match is `[]`, not an error. A thrown error only drops that source.
- Every outside request has its own timeout (`getJson`).
- `ctx.useCache().get()` returns `null` on a miss; `createCache` stores `{ value }` so "not found" is cacheable.
- Cache lifetimes per outcome: found long, not found shorter, failure short or not at all.
- A source imports only `core/`, never another source.
- Each source sets its own title-match weights (`similarity(a, b, weights)`).

The TMDB card is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).
