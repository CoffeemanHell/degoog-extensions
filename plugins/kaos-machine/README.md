# kaos-Machine

Movie, TV, book and game cards for [degoog](https://degoog-org.github.io/docs/index.html).

| Search | Shows |
| --- | --- |
| `the silence of the lambs` | TMDB card, with the novel it is based on as a second tab |
| `9780451524935`, `kitap sefiller`, `1984 book` | Book card |
| `the witcher 3`, `fallout 2`, `mario kart wii`, `god of war ps2` | Game card: PC from Steam (else GOG, else itch.io); the same game on consoles is one card (PC, else the newest console) with "Also on PS4 · Switch", which also names the platforms Wikidata lists (P400) |
| `BLUS30443`, `SLUS-00594`, `CUSA00419`, `RMCE01` (up to 4) | Console card with region, and emulator compatibility where known |

- Settings: a TMDB API key (movies and TV only), a SteamGridDB API key (game covers, optional), and how popular a movie or game must be to show on a plain search (**Minimum votes**, **Minimum Steam reviews**).
- Data: TMDB, Open Library, Wikidata, Wikipedia, Inventaire; Steam, ProtonDB, PCGamingWiki, GOG, itch.io, SteamGridDB, RPCS3, PCSX2 GameIndex, DuckStation gamedb, GameTDB, ShadPS4, Azahar compatibility list and the Cemu wiki.

## Games

- PC card: Steam name, year and top tags, operating systems with the ProtonDB tier when there is no native Linux build, Steam Deck rating, the engine from PCGamingWiki, Steam's short description in the visitor's language, Steam and GOG links. A game Steam does not have (often an older one) comes from GOG by exact name, with at least 20 GOG reviews unless the search says "game".
- itch.io: a game neither Steam nor GOG has gets an itch.io card by exact name when it has at least **Minimum itch.io ratings** (default 100). Steam and GOG cards get an itch.io icon when the same game is there: Wikidata's itch.io link (P7294), else the same name by one of the store's developers or publishers. itch.io has no search API and its robots.txt keeps `/search` off limits, so the plugin reads its public best-rated list (200 pages; the only list that shows rating counts) once a day, one page at a time, and keeps games with 10 ratings or more.
- A game's title opens its Wikipedia page (page's language, else English); with none, the store it is sold on, or for consoles the emulator or database page.
- Downloaded lists (console databases, itch.io) are kept zstd-compressed beside degoog's plugins folder (`data/cache/kaos-machine`), so a restart or a deploy does not download them again while they are under a day old.
- Console card: name, Wikipedia summary, emulator compatibility, emulator wiki link. Only cards opened by a title ID show the region badge.
- Every game card: its series and entry number from Wikidata ("Series  The Witcher · #3"), found through the Steam app ID or the Wikipedia summary's item. With details on, the item's description in the page's language ("2015 action role-playing video game") replaces year and genres, and one line per role lists the developer and publisher (store, else Wikidata) and the director, producer and artist (English Wikipedia infobox, else Wikidata), at most three names each.
- Movie, TV and book cards: the Wikidata description in the page's language ("2010 film directed by Christopher Nolan", "1949 novel by George Orwell") replaces year and genres; with none in that language the line stays as it was. For films it needs "Show extra details".
- Settings come in groups (General, Movies & TV, Books, Games, Games · PC); "Show movie and TV cards", "Show book cards" and "Show game cards" turn each category off, and a category's other settings show only while it is on.
- Compatibility comes only from real emulator data, otherwise the card has no compatibility line: PCSX2 (PS2), RPCS3 (PS3), ShadPS4 (PS4), DuckStation (PS1, rated games only), Azahar (3DS, tested games only), Cemu wiki (Wii U). GameCube, Wii, DS and Switch never show one; GameCube and Wii cards link the Dolphin wiki.
- Title IDs: PlayStation serials, and 6-character GameCube / Wii / Wii U disc IDs (these also let movies answer, since some look like words). DS, 3DS and Switch are found by name only.
- Console words narrow a search: `ps1`/`psx`, `ps2`–`ps4`, `gamecube`, `wii`, `wii u`, `3ds`, `nds`/`nintendo ds`, `nintendo switch`.
  A name with a console word lists every matching game on that console, one card each (at most six; demos and region copies left out): `persona ps3` gives Persona 4 Arena, Persona 4 Arena Ultimax and Persona 5. A name that matches one game exactly (`persona 3 ps2`, `mario kart wii`) shows only that game.
- Plain searches: the closer the name, the fewer Steam reviews it needs (exact: **Minimum Steam reviews**, default 1000; starts with the search: 3×; shares words: 8×). A trailing "game" or "oyunu" marks a game search. Console names are matched against local databases, downloaded once a day, so typed text goes to Steam and GOG (and to TMDB when its API key is set); the name of a matched Wii U game goes to the Cemu wiki.

## Layout

```
index.ts        the slot: runs the sources, merges their tabs, draws them
core/           shared parts: types, escaping, card layout, tabs, title match, cache, HTTP, locale, debug log
sources/tmdb/   movies, TV, people
sources/books/  Open Library, Wikidata
sources/games/  Steam, ProtonDB, PCGamingWiki, GOG, console databases and emulator compatibility
```

A source is `{ id, wants(query), tabs(query, ctx) }` and returns `[{ label, html, score, ref? }]`.
Optional: `extend(topTab)` adds a tab tied to another source's best tab (the book a film is based on),
`fallback: true` runs it only when the other sources found nothing, and `exclusive(query)` makes it
the only source for that query (a game title ID). Adding a source is one folder
plus one entry in `SOURCES`.

## Rules

- No inline JavaScript: tabs are hidden radios plus `:checked`, so they work without JS and under a strict CSP.
- Every source draws its panel with `card()` from `core/card.ts` (poster, `TYPE · year · …` line, title, short lines, text), so all tabs look alike. Shared classes use `media-`; a source's own extras keep its prefix (`tmdb-`, `imdb-`, `media-game-`).
- Labels are plain text; `renderTabs` escapes them. Panels escape their own values with `esc`.
- No match is `[]`, not an error. A thrown error only drops that source.
- Every outside request goes through `core/http.ts` (`getJson`, `httpGet`): one User-Agent, a timeout, a size limit, and 404 as nothing found.
- `ctx.useCache().get()` returns `null` on a miss; `core/cache.ts` stores `{ value }` so "not found" is cacheable, and callers asking for the same key meanwhile share one load.
- Language: `core/locale.ts` holds the one "Use browser language" setting. Fetched text uses `contentLanguage(locale)`, labels use `translator(namespace)`; both fall back to English when the setting is off.
- Cache lifetimes per outcome: found long, not found shorter, failure short or not at all.
- A source imports only `core/`, never another source.
- Each source sets its own title-match weights (`similarity(a, b, weights)`).

The games source is substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).
The TMDB card is based on the official degoog [TMDB extension](https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot) by [fccview](https://github.com/fccview).
