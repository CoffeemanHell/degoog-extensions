// TMDB card based on the official degoog TMDB extension by fccview:
// https://github.com/degoog-org/official-extensions/tree/main/plugins/tmdb-slot
import { books, isBookQuery, parseIsbn, parseKeywordTitle } from "./sources/books/index.ts";

const _query = (raw) => {
  const isbn = parseIsbn(raw);
  return { raw, isbn, bookTitle: isbn ? null : parseKeywordTitle(raw) };
};

let apiKey = "";
const opts = { browserLanguage: true, details: true, crew: true, collection: true, personBio: true, exactTitle: true };
let template = "";
let _signProxy = null;

const IMAGE_BASE = "https://image.tmdb.org/t/p";
const POSTER_SIZE = "w185";
const PROFILE_SIZE = "w185";
const MAX_TABS = 5;
const MAX_TITLE_LOOKUPS = 3;
const DEFAULT_LANG = "en-US";
const DEFAULT_REGION = "US";
const DEFAULT_MIN_VOTES = 50;
let minVotes = DEFAULT_MIN_VOTES;
const T_PREFIX = "media-slot.template";

/** "x cast" → "x", else null. */
const _castTerm = (query) => {
  const q = query.trim();
  return /\scast$/i.test(q) ? q.slice(0, -"cast".length).trim() : null;
};

// Questions and tasks, not titles. Several small patterns instead of one huge alternation.
const NON_MEDIA_PATTERNS = [
  /^what\s(?:is|are|does|do)\s(?:a|an|the)?\s?(?:best\s)?(?:way|method|difference|meaning|purpose|reason)/i,
  /^(?:how|why|define|buy|download|install|code|error|fix|debug)\s/i,
  /^(?:where\s(?:can|do|is)|when\s(?:did|does|is|was)|(?:can|should)\si|price\sof)/i,
  /^(?:weather|recipe|www\.|https?:)/i,
];

const LOCALE_NS = "media-slot";

const _keywordPattern = (list) => {
  const words = String(list || "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replace(/\s+/g, String.raw`\s+`));
  if (!words.length) return null;

  return new RegExp(String.raw`(?<![\p{L}\p{N}])(${words.join("|")})(?![\p{L}\p{N}])`, "iu");
};

const MEDIA_KEYWORDS = _keywordPattern(
  "movie,film,show,series,cast,actor,actress,director,season,episode,trailer,anime,manga,tv,imdb,tmdb,netflix,hulu," +
    "streaming,watch,rating,review,screenplay,box office,boxoffice,filmography,remake,sequel,prequel,dubbed,subbed,ost,soundtrack",
);

const _keywordPatterns = (t) => {
  const lists = Object.values(t?.translations || {}).map((bank) => bank?.[LOCALE_NS]?.keywords);
  return [_keywordPattern(lists.filter(Boolean).join(",")), MEDIA_KEYWORDS].filter(Boolean);
};

const _hasMediaIntent = (query, patterns) => {
  if (patterns.some((p) => p.test(query))) return true;
  if (_castTerm(query)) return true;

  return false;
};

const TITLE_SEPARATORS = /[^\p{L}\p{N}\p{S}'#]+/u;

const _normTitle = (s) => (s || "").toLowerCase().replace(/[\u2018\u2019\u02BC]/g, "'").trim();

const _titleSimilarity = (query, title) => {
  const q = _normTitle(query);
  const t = _normTitle(title);
  if (!t) return 0;
  if (t === q) return 1;
  const qWords = q.split(TITLE_SEPARATORS).filter(Boolean);
  const tWords = t.split(TITLE_SEPARATORS).filter(Boolean);
  if (!qWords.length || !tWords.length) return 0;
  if (qWords.join(" ") === tWords.join(" ")) return 1;
  const _startsWith = (words, prefix) => prefix.every((w, i) => words[i] === w);
  if (_startsWith(tWords, qWords) || _startsWith(qWords, tWords)) return 0.9;
  const matches = [...new Set(qWords)].filter((w) => tWords.includes(w)).length;

  return Math.min(matches / Math.max(qWords.length, tWords.length), 0.9);
};

const _isConfidentMatch = (query, result, mediaIntent, exact = false) => {
  if (!result) return false;
  const loose = !opts.exactTitle && !exact;

  const sim = _titleSimilarity(query, result.title || result.name);
  const pop = result.popularity || 0;

  if (sim >= 1 && pop >= 5) return true;
  if (loose && sim >= 0.9 && pop >= 15) return true;
  if (loose && sim >= 0.7 && pop >= 40) return true;
  if (mediaIntent && sim >= 0.9) return true;
  if (mediaIntent && sim >= 0.7 && pop >= 10) return true;

  return false;
};

const _titlesOf = (result) =>
  [result.title || result.name, result.original_title || result.original_name].filter(Boolean);

const _stripMediaKeywords = (query, patterns) => {
  return patterns
    .reduce((q, p) => q.replace(new RegExp(p.source, `${p.flags}g`), ""), query)
    .replace(/\s{2,}/g, " ")
    .trim();
};

const _esc = (s) => {
  if (typeof s !== "string") return "";
  
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("{{", "&#123;&#123;");
};

const _imgUrl = (path, size) => {
  if (!path || typeof path !== "string") return "";

  const p = path.trim();

  if (!p) return "";

  const url = `${IMAGE_BASE}/${size}${p.startsWith("/") ? p : "/" + p}`;
  return _signProxy ? _signProxy(url) : "";
};

const _render = (data) => {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => data[key] ?? "");
};  

const TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let _cache = null;
let _settingsKey = "";

// Ids in these paths come from TMDB answers: allow only "type/123/sub" shapes, so a bad answer cannot steer the request.
const TMDB_PATH = /^[a-z_]+(?:\/(?:\d+|[a-z_]+))*(?:\?[^#]*)?$/;

const _tmdb = async (key, path, fetchFn = fetch) => {
  if (!TMDB_PATH.test(path)) return null;
  const base = "https://api.themoviedb.org/3";
  const sep = path.includes("?") ? "&" : "?";
  const full = `${base}/${path}${sep}api_key=${encodeURIComponent(key)}&language=en-US`;
  const res = await fetchFn(full, { signal: AbortSignal.timeout(TIMEOUT_MS) });

  if (!res.ok) return null;

  return res.json();
};

const _allTitles = async (result, fetchFn) => {
  const data = await _tmdb(apiKey, `${result.media_type}/${result.id}/translations`, fetchFn).catch(() => null);
  return [
    result.original_title,
    result.original_name,
    ...(data?.translations || []).map((tr) => tr.data?.title || tr.data?.name),
  ].filter(Boolean);
};

const _localeInfo = (locale) => {
  const m = /^([a-z]{2})(?:[-_]([a-z]{2}))?$/i.exec(String(locale || ""));
  const lang = m && m[1].toLowerCase() !== "en" ? m[1].toLowerCase() : null;
  return { lang, region: m?.[2]?.toUpperCase() || DEFAULT_REGION };
};

const _localized = (details, field, locale) => {
  if (!locale.lang) return details?.[field] || "";
  const matches = (details?.translations?.translations || []).filter(
    (tr) => tr.iso_639_1 === locale.lang && tr.data?.[field],
  );
  const match = matches.find((tr) => tr.iso_3166_1 === locale.region) || matches[0];
  return match?.data[field] || details?.[field] || "";
};

const _t = (key) => `{{ t:${T_PREFIX}.${key} }}`;

const _creditsKey = (mediaType) => (mediaType === "tv" ? "aggregate_credits" : "credits");

const _castHeading = (mediaType) => _t(mediaType === "tv" ? "seriesCast" : "topBilledCast");

const _formatDate = (iso, locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));

const _parseQuery = (query) => {
  const castTerm = _castTerm(query);
  return castTerm ? { intent: "cast", term: castTerm } : { intent: "search", term: query.trim() };
};

const _buildCastStrip = (cast) => {
  if (!Array.isArray(cast) || cast.length === 0) return "";
  return cast
    .slice(0, 24)
    .map((c) => {
      const name = _esc(c.name || "");
      const character = _esc(c.character || c.roles?.[0]?.character || "");
      const photoUrl = _imgUrl(c.profile_path, PROFILE_SIZE);
      const initial = (c.name || "").trim().charAt(0).toUpperCase();
      const img = photoUrl
        ? `<img src="${_esc(photoUrl)}" alt="" loading="lazy" class="imdb-cast-photo" data-initial="${_esc(initial)}">`
        : "";
      const fallback = `<span class="imdb-cast-initial">${_esc(initial)}</span>`;
      const href = c.id ? `https://www.themoviedb.org/person/${c.id}` : "";
      const characterHtml = character ? `<span class="imdb-cast-character">${character}</span>` : "";
      const inner = `<div class="imdb-cast-photo-wrap">${fallback}${img}</div><span class="imdb-cast-name">${name}</span>${characterHtml}`;
      return href
        ? `<a href="${_esc(href)}" target="_blank" rel="noopener" class="imdb-cast-card">${inner}</a>`
        : `<div class="imdb-cast-card">${inner}</div>`;
    })
    .join("");
};

const _buildMovieCards = (movies) => {
  if (!Array.isArray(movies) || movies.length === 0) return "";
  return movies
    .slice(0, 30)
    .map((m) => {
      const title = _esc(m.title || m.name || "");
      const year = (m.release_date || m.first_air_date || "").slice(0, 4);
      const posterUrl = _imgUrl(m.poster_path, POSTER_SIZE);
      const posterHtml = posterUrl
        ? `<img src="${_esc(posterUrl)}" alt="" loading="lazy" class="imdb-movie-poster-img">`
        : `<span class="imdb-movie-poster-placeholder">${(title || "?").charAt(0)}</span>`;
      return `<a href="https://www.themoviedb.org/${m.media_type || "movie"}/${m.id}" target="_blank" rel="noopener" class="imdb-movie-card"><div class="imdb-movie-poster">${posterHtml}</div><span class="imdb-movie-title">${title}</span><span class="imdb-movie-year">${year}</span></a>`;
    })
    .join("");
};

const _tabLabel = (item, mediaType) => {
  const title = item.title || item.name || "";
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const type = mediaType === "tv" ? "TV" : "Movie";
  return year ? `${title} (${type}, ${year})` : `${title} (${type})`;
};

const _buildSeasonAccordion = (season, tmdbId) => {
  const name = _esc(season.name || `Season ${season.season_number}`);
  const epCount = season.episode_count || 0;
  const airYear = (season.air_date || "").slice(0, 4);
  const overview = season.overview ? _esc(season.overview) : "";
  const posterUrl = _imgUrl(season.poster_path, "w92");
  const posterHtml = posterUrl
    ? `<img src="${_esc(posterUrl)}" alt="" loading="lazy" class="tmdb-season-poster">`
    : "";
  const meta = [airYear, `${epCount} episode${epCount !== 1 ? "s" : ""}`]
    .filter(Boolean)
    .join(" · ");
  const link = `https://www.themoviedb.org/tv/${tmdbId}/season/${season.season_number}`;
  const overviewHtml = overview ? `<p class="tmdb-season-overview">${overview}</p>` : "";

  return `<details class="tmdb-accordion"><summary class="tmdb-accordion-summary">${name}<span class="tmdb-accordion-meta">${_esc(meta)}</span></summary><div class="tmdb-accordion-body"><div class="tmdb-season-detail">${posterHtml}<div class="tmdb-season-info">${overviewHtml}<a href="${_esc(link)}" target="_blank" rel="noopener" class="tmdb-season-link">View episodes</a></div></div></div></details>`;
};

const _buildSeasonsSection = (details, tmdbId) => {
  const seasons = details?.seasons;

  if (!Array.isArray(seasons) || seasons.length === 0) return "";

  const seasonHtml = seasons
    .filter((s) => s.season_number > 0)
    .map((s) => _buildSeasonAccordion(s, tmdbId))
    .join("");
  if (!seasonHtml) return "";

  return `<details class="tmdb-accordion"><summary class="tmdb-accordion-summary">Seasons<span class="tmdb-accordion-meta">${seasons.filter((s) => s.season_number > 0).length} seasons</span></summary><div class="tmdb-accordion-body">${seasonHtml}</div></details>`;
};

const _certification = (details, mediaType, region) => {
  const certOf = (r) =>
    mediaType === "tv" ? r?.rating : r?.release_dates?.find((d) => d.certification)?.certification;
  const results = (mediaType === "tv" ? details?.content_ratings : details?.release_dates)?.results || [];

  return (
    certOf(results.find((r) => r.iso_3166_1 === region)) ||
    certOf(results.find((r) => r.iso_3166_1 === DEFAULT_REGION)) ||
    ""
  );
};

const _plural = (n, word) => `${n} ${_t(n === 1 ? word : word + "s")}`;

const _lengthInfo = (details, mediaType) => {
  if (mediaType === "tv") {
    const seasons = details?.number_of_seasons;
    const episodes = details?.number_of_episodes;
    return [seasons && _plural(seasons, "season"), episodes && _plural(episodes, "episode")]
      .filter(Boolean)
      .join(" · ");
  }

  const total = details?.runtime;
  if (!total) return "";
  const h = Math.floor(total / 60);
  return h ? `${h}${_t("hoursShort")} ${total % 60}${_t("minutesShort")}` : `${total}${_t("minutesShort")}`;
};

const _crewLine = (details, mediaType) => {
  const byJob = (jobs) =>
    [...new Set((details?.credits?.crew || []).filter((c) => jobs.includes(c.job)).map((c) => c.name))]
      .slice(0, 3)
      .join(", ");
  const parts =
    mediaType === "tv"
      ? [[_t("createdBy"), (details?.created_by || []).map((c) => c.name).slice(0, 3).join(", ")]]
      : [
          [_t("director"), byJob(["Director"])],
          [_t("writer"), byJob(["Screenplay", "Writer"])],
        ];

  return parts
    .filter(([, names]) => names)
    .map(([label, names]) => `<span class="tmdb-crew-label">${label}</span> ${_esc(names)}`)
    .join(" · ");
};

const _buildCollection = (details, collection, itemId) => {
  const ref = details?.belongs_to_collection;
  if (!ref?.id) return "";

  const name = collection?.name || ref.name || "";
  const parts = [...(collection?.parts || [])].sort((a, b) =>
    (a.release_date || "9999").localeCompare(b.release_date || "9999"),
  );
  const n = parts.findIndex((p) => p.id === itemId) + 1;
  const text = n ? `${name} (${n}/${parts.length})` : name;

  return `<a href="https://www.themoviedb.org/collection/${ref.id}" target="_blank" rel="noopener" class="tmdb-collection">${_esc(text)}</a>`;
};

/** "Movie · 1991 · R · 1h 58m · Crime, Thriller": type and year, plus details when that setting is on. */
const _metaLine = (item, details, mediaType, locale) => {
  const year = (
    item.release_date ||
    item.first_air_date ||
    details?.release_date ||
    details?.first_air_date ||
    ""
  ).slice(0, 4);
  const typeLabel = mediaType === "tv" ? "TV Series" : "Movie";
  const status = details?.status && details.status !== "Released" ? details.status : "";
  const genres = (details?.genres || []).map((g) => g.name).join(", ");
  const extra = opts.details
    ? [_esc(_certification(details, mediaType, locale.region)), _lengthInfo(details, mediaType), _esc(status), _esc(genres)]
    : [];
  return [typeLabel, _esc(year), ...extra].filter(Boolean).join(" · ");
};

const _castAccordion = (cast, mediaType) => {
  const castStrip = _buildCastStrip(cast);
  if (!castStrip) return "";
  const people = `${cast.length} ${cast.length === 1 ? "person" : "people"}`;
  return `<details class="tmdb-accordion" open><summary class="tmdb-accordion-summary">${_castHeading(mediaType)}<span class="tmdb-accordion-meta">${people}</span></summary><div class="tmdb-accordion-body"><div class="imdb-cast-scroll"><div class="imdb-cast-strip">${castStrip}</div></div></div></details>`;
};

const _buildItemPanel = (item, details, cast, mediaType, collection, locale) => {
  const title = item.title || item.name || details?.title || details?.name || "";
  const original =
    item.original_title || item.original_name || details?.original_title || details?.original_name || "";
  const plot = _localized(details, "overview", locale);
  const posterHtml = _posterHtml(_imgUrl(item.poster_path || details?.poster_path, POSTER_SIZE));
  const metaLine = _metaLine(item, details, mediaType, locale);
  const originalHtml =
    opts.details && original && original !== title
      ? `<div class="tmdb-original-title">${_esc(original)}</div>`
      : "";
  const taglineText = opts.details ? _localized(details, "tagline", locale) : "";
  const tagline = taglineText ? `<p class="tmdb-tagline">${_esc(taglineText)}</p>` : "";
  const crew = opts.crew ? _crewLine(details, mediaType) : "";
  const crewBlock = crew ? `<div class="tmdb-crew">${crew}</div>` : "";
  const collectionHtml = opts.collection ? _buildCollection(details, collection, item.id) : "";
  const castSection = _castAccordion(cast, mediaType);
  const seasonsSection = mediaType === "tv" ? _buildSeasonsSection(details, item.id) : "";
  const plotBlock = plot ? `<p class="imdb-plot">${_esc(plot)}</p>` : "";
  const tmdbHref = item.id ? `https://www.themoviedb.org/${mediaType}/${item.id}` : "";
  const titleHtml = tmdbHref ? _titleLink(tmdbHref, title) : `<h3 class="imdb-title">${_esc(title)}</h3>`;

  return `<div class="imdb-hero">${posterHtml}<div class="imdb-hero-text"><div class="imdb-meta">${metaLine}</div>${titleHtml}${originalHtml}${tagline}${crewBlock}${collectionHtml}</div></div>${plotBlock}${castSection}${seasonsSection}`;
};

let tabGroupSeq = 0;

/** Tabs without JavaScript: hidden radios + :checked in style.css (works with JS off and under a strict CSP). */
const _wrapTabs = (tabs) => {
  if (tabs.length === 1) return tabs[0].panel;
  const group = `tmdb-tabs-${++tabGroupSeq}`;
  const id = (i) => `${group}-${i}`;
  const inputs = tabs
    .map((_, i) => `<input type="radio" class="tmdb-tab-input" name="${group}" id="${id(i)}"${i === 0 ? " checked" : ""}>`)
    .join("");
  const labels = tabs.map((t, i) => `<label class="tmdb-tab-label" for="${id(i)}">${_esc(t.label)}</label>`).join("");
  const panels = tabs.map((t) => `<div class="tmdb-tab-panel">${t.panel}</div>`).join("");
  return `<div class="tmdb-tabs">${inputs}<div class="tmdb-tab-bar">${labels}</div><div class="tmdb-tab-panels">${panels}</div></div>`;
};

const NO_RESULT = Object.freeze({ title: "", html: "" });

const _titleLink = (href, text, cls = "imdb-title") =>
  `<a href="${_esc(href)}" target="_blank" rel="noopener" class="imdb-title-link"><h3 class="${cls}">${_esc(text)}</h3></a>`;

const _posterHtml = (url) => (url ? `<div class="imdb-poster"><img src="${_esc(url)}" alt="" loading="lazy"></div>` : "");

/** "X cast": a compact card for the first movie or show, with its cast. */
const _castCard = async (allResults, fetchFn) => {
  const item = allResults.find((r) => r.media_type === "movie" || r.media_type === "tv") || allResults[0];
  if (!item?.id) return NO_RESULT;
  const mediaType = item.media_type || "movie";
  const cred = await _tmdb(apiKey, `${mediaType}/${item.id}/${_creditsKey(mediaType)}`, fetchFn);
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const metaLine = [mediaType === "tv" ? "TV Series" : "Movie", year].filter(Boolean).join(" · ");
  const castStrip = _buildCastStrip(cred?.cast || []);
  const castSection = castStrip
    ? `<h4 class="imdb-cast-heading">${_castHeading(mediaType)}</h4><div class="imdb-cast-scroll"><div class="imdb-cast-strip">${castStrip}</div></div>`
    : "";
  const titleHtml = _titleLink(`https://www.themoviedb.org/${mediaType}/${item.id}`, item.title || item.name || "");
  const content = `<div class="imdb-hero imdb-hero--compact">${_posterHtml(_imgUrl(item.poster_path, POSTER_SIZE))}<div class="imdb-hero-text"><div class="imdb-meta">${_esc(metaLine)}</div>${titleHtml}</div></div>${castSection}`;
  return { title: "", html: _render({ content }) };
};

/** A person's credits in their department (cast for actors), newest first: movies, then shows, at most 30. */
const _personFilmography = (info, person) => {
  const dept = info?.known_for_department || person.known_for_department || "Acting";
  const inDept = (c) => c.department === dept;
  const useCrew =
    dept !== "Acting" && [info?.movie_credits, info?.tv_credits].some((l) => l?.crew?.some(inDept));
  const credits = (list) => {
    const seen = new Set();
    return ((useCrew ? list?.crew?.filter(inDept) : list?.cast) || []).filter(
      (c) => !seen.has(c.id) && seen.add(c.id),
    );
  };
  const movies = credits(info?.movie_credits)
    .map((c) => ({ ...c, media_type: "movie", release_date: c.release_date }))
    .filter((c) => c.title && c.release_date)
    .sort((a, b) => (b.release_date || "").localeCompare(a.release_date || ""));
  const tvShows = credits(info?.tv_credits)
    .map((c) => ({ ...c, media_type: "tv", first_air_date: c.first_air_date }))
    .filter((c) => c.name && (c.first_air_date || c.release_date))
    .sort((a, b) =>
      (b.first_air_date || b.release_date || "").localeCompare(
        a.first_air_date || a.release_date || "",
      ),
    );
  return { dept, filmography: [...movies, ...tvShows].slice(0, 30) };
};

/** Photo, department, birth and death dates above the biography. */
const _personHero = (info, person, dept, titleHtml, { locale, dateLocale }) => {
  const bio = _localized(info, "biography", locale);
  const photoHtml = _posterHtml(_imgUrl(info?.profile_path || person.profile_path, PROFILE_SIZE));
  const life = [
    info?.birthday &&
      `<span class="tmdb-crew-label">${_t("born")}</span> ${_esc(
        [_formatDate(info.birthday, dateLocale), info.place_of_birth].filter(Boolean).join(", "),
      )}`,
    info?.deathday && `<span class="tmdb-crew-label">${_t("died")}</span> ${_esc(_formatDate(info.deathday, dateLocale))}`,
  ].filter(Boolean);
  const lifeHtml = life.length ? `<div class="tmdb-crew">${life.join(" · ")}</div>` : "";
  const bioHtml = bio ? `<p class="imdb-plot tmdb-bio">${_esc(bio)}</p>` : "";
  return `<div class="imdb-hero">${photoHtml}<div class="imdb-hero-text"><div class="imdb-meta">${_esc(dept)}</div>${titleHtml}${lifeHtml}</div></div>${bioHtml}`;
};

/** A person's card with their filmography, or null when they have no dated credits. */
const _personCard = async (person, searchTerm, ctx) => {
  const info = await _tmdb(
    apiKey,
    `person/${person.id}?append_to_response=movie_credits,tv_credits${ctx.translations}`,
    ctx.fetchFn,
  );
  const { dept, filmography } = _personFilmography(info, person);
  if (filmography.length === 0) return null;
  const titleHtml = _titleLink(`https://www.themoviedb.org/person/${person.id}`, person.name || searchTerm, "imdb-filmography-title");
  const filmographyHtml = `<h4 class="imdb-section-heading">Filmography</h4><div class="imdb-filmography-scroll"><div class="imdb-filmography-strip">${_buildMovieCards(filmography)}</div></div>`;
  const content = opts.personBio
    ? `${_personHero(info, person, dept, titleHtml, ctx)}${filmographyHtml}`
    : `${titleHtml}${filmographyHtml}`;
  return { title: "", html: _render({ content }) };
};

/** Movies and shows whose title matches, exact titles first, then by popularity; at most MAX_TABS, no duplicates. */
const _mediaMatches = async (allResults, searchTerm, mediaIntent, exactOnly, fetchFn) => {
  const mediaResults = allResults.filter(
    (r) => r.media_type === "movie" || r.media_type === "tv",
  );
  const today = new Date().toISOString().slice(0, 10);
  let matches = mediaResults
    .filter((r) => _titlesOf(r).some((title) => _isConfidentMatch(searchTerm, { ...r, title }, mediaIntent, exactOnly)))
    .filter(
      (r) =>
        mediaIntent ||
        (r.vote_count || 0) >= minVotes ||
        (r.release_date || r.first_air_date || "") > today,
    );
  if (matches.length === 0 && mediaIntent) {
    const candidates = mediaResults.slice(0, MAX_TITLE_LOOKUPS);
    const titles = await Promise.all(candidates.map((r) => _allTitles(r, fetchFn)));
    matches = candidates.filter((r, i) =>
      titles[i].some((title) => _isConfidentMatch(searchTerm, { ...r, title }, true, exactOnly)),
    );
  }
  const exact = new Set(
    matches.filter((r) => _titlesOf(r).some((title) => _titleSimilarity(searchTerm, title) >= 1)),
  );
  const seen = new Set();
  return matches
    .sort((a, b) => exact.has(b) - exact.has(a) || (b.popularity || 0) - (a.popularity || 0))
    .slice(0, MAX_TABS)
    .filter((m) => {
      const key = `${m.media_type}-${m.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

/** One tab per title. Tabs, not html: _media() adds the source-novel tab after the cache, so a Wikidata failure is not kept for hours. */
const _mediaTabs = async (unique, { fetchFn, translations, locale }) => {
  const enriched = await Promise.all(
    unique.map(async (item) => {
      const mediaType = item.media_type || "movie";
      const ratings = mediaType === "tv" ? "content_ratings" : "release_dates";
      const details = await _tmdb(
        apiKey,
        `${mediaType}/${item.id}?append_to_response=${_creditsKey(mediaType)},${ratings}${translations}`,
        fetchFn,
      );
      const collectionId = opts.collection && details?.belongs_to_collection?.id;
      const collection = collectionId
        ? await _tmdb(apiKey, `collection/${collectionId}`, fetchFn).catch(() => null)
        : null;
      return { item, details, cast: details?.[_creditsKey(mediaType)]?.cast || [], mediaType, collection };
    }),
  );
  const tabs = enriched.map((e) => ({
    label: _tabLabel(e.item, e.mediaType),
    panel: _buildItemPanel(e.item, e.details, e.cast, e.mediaType, e.collection, locale),
  }));
  return { tabs, top: { mediaType: unique[0].media_type || "movie", id: unique[0].id } };
};

const _search = async (query, context, patterns, exactOnly = false) => {
  const fetchFn = context?.fetch || fetch;
  const { intent, term } = _parseQuery(query);
  if (!term) return NO_RESULT;

  const searchTerm = _stripMediaKeywords(term, patterns) || term;
  const mediaIntent = _hasMediaIntent(query, patterns);
  const locale = _localeInfo(opts.browserLanguage ? context?.locale : undefined);
  const dateLocale = /^[a-z]{2}(-[a-z]{2})?$/i.test(context?.locale) ? context.locale : DEFAULT_LANG;
  const ctx = { fetchFn, locale, dateLocale, translations: locale.lang ? ",translations" : "" };

  try {
    const multi = await _tmdb(apiKey, `search/multi?query=${encodeURIComponent(searchTerm)}`, fetchFn);
    const allResults = multi?.results || [];
    if (intent === "cast") return await _castCard(allResults, fetchFn);

    const person = allResults.find((r) => r.media_type === "person");
    if (person?.id && _isConfidentMatch(searchTerm, person, false, exactOnly)) {
      const card = await _personCard(person, searchTerm, ctx);
      if (card) return card;
    }

    const unique = await _mediaMatches(allResults, searchTerm, mediaIntent, exactOnly, fetchFn);
    return unique.length ? await _mediaTabs(unique, ctx) : NO_RESULT;
  } catch {
    return NO_RESULT;
  }
};

const BOOK_WAIT_MS = 3000;

// exact: only a same-title film or person counts (for "X book" queries, where a book was asked for).
const _media = async (query, context, t, exact = false) => {
  // Rendered panels, not raw TMDB answers: one small entry per search instead of up to 11 big ones.
  const key = `${_settingsKey}|${context?.locale ?? ""}|${query.trim()}`;
  let result = await _cache?.get(key).catch(() => null); // degoog's cache returns null on a miss
  if (result == null) {
    result = await _search(query, context, _keywordPatterns(t), exact);
    // Empty is not cached: it may be a TMDB failure (429, bad key) rather than "no match".
    if (result.html || result.tabs) await _cache?.set(key, result, CACHE_TTL_MS).catch(() => {});
  }
  if (!result.tabs) return result;
  // Source novel of the best match; books.js caches it (found 1 day, failure 5 minutes). A slow
  // Wikidata must not push the whole card past degoog's 10 s slot timeout: the lookup keeps going
  // in the background and fills the cache, so the next search has the tab.
  let timer;
  const book = await Promise.race([
    books.extend({ label: "", html: "", score: 1, ref: { type: result.top.mediaType, id: String(result.top.id) } }, context),
    new Promise((resolve) => { timer = setTimeout(resolve, BOOK_WAIT_MS, null); }),
  ]).finally(() => clearTimeout(timer));
  const tabs = book ? [result.tabs[0], { label: book.label, panel: book.html }, ...result.tabs.slice(1)] : result.tabs;
  return { title: "", html: _render({ content: _wrapTabs(tabs) }) };
};

export const slot = {
  isClientExposed: false,
  id: "media",
  name: "Media",
  position: "above-results",
  slotPositions: ["above-results", "at-a-glance", "above-sidebar", "below-sidebar"],
  description: "Movie, TV and book cards: TMDB details with the source novel as a tab, and book cards for ISBNs or \"kitap X\".",

  settingsSchema: [
    {
      key: "apiKey",
      label: "API Key",
      type: "password",
      required: true,
      secret: true,
      placeholder: "Free at themoviedb.org",
      description:
        "Key is needed in order to get cast photos, filmography, movie/TV search. Get one at https://www.themoviedb.org/settings/api",
    },
    {
      key: "browserLanguage",
      label: "Use browser language",
      type: "toggle",
      default: "true",
      description:
        "Show overviews, taglines and biographies in the visitor's browser language when TMDB has them.",
    },
    {
      key: "details",
      label: "Show extra details",
      type: "toggle",
      default: "true",
      description: "Age rating, runtime or season count, status, genres, tagline and original title.",
    },
    {
      key: "crew",
      label: "Show director and writer",
      type: "toggle",
      default: "true",
      description: "Director and writer for movies, creators for TV shows.",
    },
    {
      key: "collection",
      label: "Show collection",
      type: "toggle",
      default: "true",
      description: "Which film of a series it is. Costs one extra request per movie in a collection.",
    },
    {
      key: "personBio",
      label: "Show person biography",
      type: "toggle",
      default: "true",
      description: "Photo, birth date, place of birth and biography above a person's filmography.",
    },
    {
      key: "exactTitle",
      label: "Exact title match",
      type: "toggle",
      default: "true",
      description:
        "Only show titles and people whose name matches the query exactly. Words like \"movie\" or \"series\" in the query still allow close matches.",
    },
    {
      key: "minVotes",
      label: "Minimum votes",
      type: "number",
      min: "0",
      default: String(DEFAULT_MIN_VOTES),
      description:
        "Hide movies and TV shows with fewer TMDB votes than this, so obscure titles that only share a name stay out. Words like \"movie\" or \"series\" in the query skip this check. Upcoming titles always show. 0 shows everything.",
    },
  ],

  init(ctx) {
    template = ctx.template;
    if (ctx.signProxyUrl) _signProxy = ctx.signProxyUrl;
    if (typeof ctx.useCache === "function") _cache = ctx.useCache("ext:media", CACHE_TTL_MS);
    books.init(ctx);
  },

  configure(settings) {
    const raw = settings?.apiKey || "";
    apiKey = typeof raw === "string" ? raw.trim() : "";
    for (const key of Object.keys(opts)) opts[key] = String(settings?.[key] ?? "true") === "true";
    const votes = Number.parseInt(settings?.minVotes, 10);
    minVotes = votes >= 0 ? votes : DEFAULT_MIN_VOTES;
    _settingsKey = JSON.stringify([opts, minVotes]);
  },

  trigger(query) {
    const q = query.trim();
    if (isBookQuery(q)) return true;
    if (q.length < 2 || q.length > 80) return false;
    if (NON_MEDIA_PATTERNS.some((re) => re.test(q))) return false;
    return true;
  },

  async execute(query, context) {
    if (isBookQuery(query)) {
      // "the jungle book" also reads as a book query for "the jungle": a matching film wins.
      const film = apiKey && !parseIsbn(query) ? await _media(query, context, this.t, true) : null;
      // Books need no TMDB key; Open Library answers are cached inside books.js.
      return film?.html ? film : { title: "", html: (await books.tabs(_query(query), context))[0]?.html ?? "" };
    }
    return apiKey ? _media(query, context, this.t) : { title: "", html: "" };
  },
};

// The !book command.
export { default } from "./sources/books/index.ts";
