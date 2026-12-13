# Media

Movie, TV, book and game cards for [degoog](https://degoog-org.github.io/docs/index.html).

| Search | Shows |
| --- | --- |
| `the silence of the lambs` | TMDB card, with the novel it is based on as a second tab |
| `9780451524935`, `kitap sefiller`, `1984 book` | Book card |
| `the witcher 3`, `hades`, `god of war ps2` | Game card: PC from Steam, PlayStation titles with the same name as tabs |
| `BLUS30443`, `SLUS-20001`, `CUSA00419` (up to 4) | PlayStation card with emulator compatibility and region |
| `!media <anything>` (also `!ind`, `!pop`) | Every source at once, without the popularity thresholds |

- Settings: a TMDB API key (movies and TV only), a SteamGridDB API key (game covers, optional), and how popular a movie or game must be to show on a plain search (**Minimum votes**, **Minimum Steam reviews**).
- Data: TMDB, Open Library, Wikidata, Wikipedia, Inventaire; Steam, ProtonDB, GOG, SteamGridDB, RPCS3, PCSX2 GameIndex, GameTDB and ShadPS4.

## Games

- PC card: Steam name, year and top tags, operating systems with the ProtonDB tier when there is no native Linux build, Steam Deck rating, Steam's short description in the visitor's language, Steam and GOG links.
- PlayStation card: name, Wikipedia summary, emulator compatibility (PCSX2, RPCS3, ShadPS4), emulator wiki link. Only cards opened by a title ID show the region badge.
- Plain searches: the closer the name, the fewer Steam reviews it needs (exact: **Minimum Steam reviews**, default 1000; starts with the search: 3×; shares words: 8×). A trailing "game" or "oyunu" marks a game search. PS2/PS3/PS4 names are matched against local databases, downloaded once a day, so typed text only goes to Steam.

## Layout

```
index.ts        the slot: runs the sources, merges their tabs, draws them
core/           shared parts: types, escaping, card layout, tabs, title match, cache, HTTP
sources/tmdb/   movies, TV, people
sources/books/  Open Library, Wikidata
sources/games/  Steam, ProtonDB, GOG, PlayStation databases and emulator compatibility
```

A source is `{ id, wants(query), tabs(query, ctx) }` and returns `[{ label, html, score, ref? }]`.
Optional: `extend(topTab)` adds a tab tied to another source's best tab (the book a film is based on),
`fallback: true` runs it only when the other sources found nothing, and `exclusive(query)` makes it
the only source for that query (a game title ID). `!media` sets `query.explicit`: sources then skip
their popularity thresholds and fallback sources run with the rest. Adding a source is one folder
plus one entry in `SOURCES`.

## Rules

- No inline JavaScript: tabs are hidden radios plus `:checked`, so they work without JS and under a strict CSP.
- Every source draws its panel with `card()` from `core/card.ts` (poster, `TYPE · year · …` line, title, short lines, text), so all tabs look alike. Shared classes use `media-`; a source's own extras keep its prefix (`tmdb-`, `imdb-`, `media-game-`).
- Labels are plain text; `renderTabs` escapes them. Panels escape their own values with `esc`.
- No match is `[]`, not an error. A thrown error only drops that source.
- Every outside request has its own timeout (`getJson`).
- `ctx.useCache().get()` returns `null` on a miss; `createCache` stores `{ value }` so "not found" is cacheable.
- Cache lifetimes per outcome: found long, not found shorter, failure short or not at all.
- A source imports only `core/`, never another source.
- Each source sets its own title-match weights (`similarity(a, b, weights)`).

The games source is substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).
The TMDB card is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).
