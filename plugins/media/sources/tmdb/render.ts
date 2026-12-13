import { esc } from "../../core/html.ts";
import { state } from "./state.ts";

const IMAGE_BASE = "https://image.tmdb.org/t/p";
const POSTER_SIZE = "w185";
const PROFILE_SIZE = "w185";
export const DEFAULT_REGION = "US";

export type Locale = { lang: string | null; region: string };
export type View = { locale: Locale; dateLocale: string };

const t = (key: string) => `{{ t:media-slot.template.${key} }}`;

export const localeInfo = (locale?: string): Locale => {
  const m = /^([a-z]{2})(?:[-_]([a-z]{2}))?$/i.exec(String(locale || ""));
  const lang = m && m[1].toLowerCase() !== "en" ? m[1].toLowerCase() : null;
  return { lang, region: m?.[2]?.toUpperCase() || DEFAULT_REGION };
};

const localized = (details: any, field: string, locale: Locale): string => {
  if (!locale.lang) return details?.[field] || "";
  const matches = (details?.translations?.translations || []).filter((tr: any) => tr.iso_639_1 === locale.lang && tr.data?.[field]);
  const match = matches.find((tr: any) => tr.iso_3166_1 === locale.region) || matches[0];
  return match?.data[field] || details?.[field] || "";
};

const imgUrl = (path: unknown, size: string) => {
  const p = typeof path === "string" ? path.trim() : "";
  if (!p || !state.signProxy) return "";
  return state.signProxy(`${IMAGE_BASE}/${size}${p.startsWith("/") ? p : "/" + p}`);
};

const year = (item: any) => String(item?.release_date || item?.first_air_date || "").slice(0, 4);
const typeName = (mediaType: string) => (mediaType === "tv" ? "TV Series" : "Movie");
export const creditsKey = (mediaType: string) => (mediaType === "tv" ? "aggregate_credits" : "credits");
const castHeading = (mediaType: string) => t(mediaType === "tv" ? "seriesCast" : "topBilledCast");
const formatDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));

const titleLink = (href: string, text: string, cls = "imdb-title") =>
  `<a href="${esc(href)}" target="_blank" rel="noopener" class="imdb-title-link"><h3 class="${cls}">${esc(text)}</h3></a>`;
const posterHtml = (url: string) => (url ? `<div class="imdb-poster"><img src="${esc(url)}" alt="" loading="lazy"></div>` : "");
const accordion = (summary: string, meta: string, body: string, open = false) =>
  `<details class="tmdb-accordion"${open ? " open" : ""}><summary class="tmdb-accordion-summary">${summary}<span class="tmdb-accordion-meta">${meta}</span></summary><div class="tmdb-accordion-body">${body}</div></details>`;

export const tabLabel = (item: any, mediaType: string) => {
  const title = item.title || item.name || "";
  const y = year(item);
  const type = mediaType === "tv" ? "TV" : "Movie";
  return y ? `${title} (${type}, ${y})` : `${title} (${type})`;
};

const castStrip = (cast: any[]) =>
  cast
    .slice(0, 24)
    .map((c) => {
      const initial = String(c.name || "").trim().charAt(0).toUpperCase();
      const photo = imgUrl(c.profile_path, PROFILE_SIZE);
      const img = photo ? `<img src="${esc(photo)}" alt="" loading="lazy" class="imdb-cast-photo" data-initial="${esc(initial)}">` : "";
      const character = c.character || c.roles?.[0]?.character || "";
      const inner =
        `<div class="imdb-cast-photo-wrap"><span class="imdb-cast-initial">${esc(initial)}</span>${img}</div>` +
        `<span class="imdb-cast-name">${esc(c.name || "")}</span>` +
        (character ? `<span class="imdb-cast-character">${esc(character)}</span>` : "");
      return c.id
        ? `<a href="https://www.themoviedb.org/person/${esc(c.id)}" target="_blank" rel="noopener" class="imdb-cast-card">${inner}</a>`
        : `<div class="imdb-cast-card">${inner}</div>`;
    })
    .join("");

const castBlock = (cast: any[]) => `<div class="imdb-cast-scroll"><div class="imdb-cast-strip">${castStrip(cast)}</div></div>`;

const movieCards = (movies: any[]) =>
  movies
    .slice(0, 30)
    .map((m) => {
      const title = esc(m.title || m.name || "");
      const poster = imgUrl(m.poster_path, POSTER_SIZE);
      const posterInner = poster
        ? `<img src="${esc(poster)}" alt="" loading="lazy" class="imdb-movie-poster-img">`
        : `<span class="imdb-movie-poster-placeholder">${(title || "?").charAt(0)}</span>`;
      return `<a href="https://www.themoviedb.org/${esc(m.media_type || "movie")}/${esc(m.id)}" target="_blank" rel="noopener" class="imdb-movie-card"><div class="imdb-movie-poster">${posterInner}</div><span class="imdb-movie-title">${title}</span><span class="imdb-movie-year">${year(m)}</span></a>`;
    })
    .join("");

const seasons = (details: any, tmdbId: number) => {
  const list = (details?.seasons || []).filter((s: any) => s.season_number > 0);
  if (!list.length) return "";
  const items = list
    .map((s: any) => {
      const eps = s.episode_count || 0;
      const meta = [String(s.air_date || "").slice(0, 4), `${eps} episode${eps !== 1 ? "s" : ""}`].filter(Boolean).join(" · ");
      const poster = imgUrl(s.poster_path, "w92");
      const posterImg = poster ? `<img src="${esc(poster)}" alt="" loading="lazy" class="tmdb-season-poster">` : "";
      const link = esc(`https://www.themoviedb.org/tv/${tmdbId}/season/${s.season_number}`);
      const overview = s.overview ? `<p class="tmdb-season-overview">${esc(s.overview)}</p>` : "";
      const body =
        `<div class="tmdb-season-detail">${posterImg}<div class="tmdb-season-info">${overview}` +
        `<a href="${link}" target="_blank" rel="noopener" class="tmdb-season-link">View episodes</a></div></div>`;
      return accordion(esc(s.name || `Season ${s.season_number}`), esc(meta), body);
    })
    .join("");
  return accordion("Seasons", `${list.length} seasons`, items);
};

const certification = (details: any, mediaType: string, region: string) => {
  const certOf = (r: any) => (mediaType === "tv" ? r?.rating : r?.release_dates?.find((d: any) => d.certification)?.certification);
  const results: any[] = (mediaType === "tv" ? details?.content_ratings : details?.release_dates)?.results || [];
  return certOf(results.find((r) => r.iso_3166_1 === region)) || certOf(results.find((r) => r.iso_3166_1 === DEFAULT_REGION)) || "";
};

const plural = (n: number, word: string) => `${n} ${t(n === 1 ? word : word + "s")}`;

const length = (details: any, mediaType: string) => {
  if (mediaType === "tv") {
    const s = details?.number_of_seasons;
    const e = details?.number_of_episodes;
    return [s && plural(s, "season"), e && plural(e, "episode")].filter(Boolean).join(" · ");
  }
  const total = details?.runtime;
  if (!total) return "";
  const h = Math.floor(total / 60);
  return h ? `${h}${t("hoursShort")} ${total % 60}${t("minutesShort")}` : `${total}${t("minutesShort")}`;
};

const crew = (details: any, mediaType: string) => {
  const byJob = (jobs: string[]) =>
    [...new Set((details?.credits?.crew || []).filter((c: any) => jobs.includes(c.job)).map((c: any) => c.name))].slice(0, 3).join(", ");
  const parts =
    mediaType === "tv"
      ? [[t("createdBy"), (details?.created_by || []).map((c: any) => c.name).slice(0, 3).join(", ")]]
      : [[t("director"), byJob(["Director"])], [t("writer"), byJob(["Screenplay", "Writer"])]];
  return parts
    .filter(([, names]) => names)
    .map(([label, names]) => `<span class="tmdb-crew-label">${label}</span> ${esc(names)}`)
    .join(" · ");
};

const collectionLink = (details: any, collection: any, itemId: number) => {
  const ref = details?.belongs_to_collection;
  if (!ref?.id) return "";
  const name = collection?.name || ref.name || "";
  const parts = [...(collection?.parts || [])].sort((a, b) => (a.release_date || "9999").localeCompare(b.release_date || "9999"));
  const n = parts.findIndex((p) => p.id === itemId) + 1;
  const text = n ? `${name} (${n}/${parts.length})` : name;
  return `<a href="https://www.themoviedb.org/collection/${esc(ref.id)}" target="_blank" rel="noopener" class="tmdb-collection">${esc(text)}</a>`;
};

/** "Movie · 1991 · R · 1h 58m · Crime, Thriller": type and year, plus details when that setting is on. */
const metaLine = (item: any, details: any, mediaType: string, locale: Locale) => {
  const status = details?.status && details.status !== "Released" ? details.status : "";
  const genres = (details?.genres || []).map((g: any) => g.name).join(", ");
  const extra = state.opts.details
    ? [esc(certification(details, mediaType, locale.region)), length(details, mediaType), esc(status), esc(genres)]
    : [];
  return [typeName(mediaType), esc(year(item) || year(details)), ...extra].filter(Boolean).join(" · ");
};

export const itemPanel = (item: any, details: any, mediaType: string, collection: any, { locale }: View) => {
  const opts = state.opts;
  const title = item.title || item.name || details?.title || details?.name || "";
  const original = item.original_title || item.original_name || details?.original_title || details?.original_name || "";
  const cast: any[] = details?.[creditsKey(mediaType)]?.cast || [];
  const plot = localized(details, "overview", locale);
  const tagline = opts.details ? localized(details, "tagline", locale) : "";
  const crewHtml = opts.crew ? crew(details, mediaType) : "";
  const href = item.id ? `https://www.themoviedb.org/${mediaType}/${item.id}` : "";
  const people = `${cast.length} ${cast.length === 1 ? "person" : "people"}`;
  return (
    `<div class="imdb-hero">${posterHtml(imgUrl(item.poster_path || details?.poster_path, POSTER_SIZE))}<div class="imdb-hero-text">` +
    `<div class="imdb-meta">${metaLine(item, details, mediaType, locale)}</div>` +
    (href ? titleLink(href, title) : `<h3 class="imdb-title">${esc(title)}</h3>`) +
    (opts.details && original && original !== title ? `<div class="tmdb-original-title">${esc(original)}</div>` : "") +
    (tagline ? `<p class="tmdb-tagline">${esc(tagline)}</p>` : "") +
    (crewHtml ? `<div class="tmdb-crew">${crewHtml}</div>` : "") +
    (opts.collection ? collectionLink(details, collection, item.id) : "") +
    `</div></div>` +
    (plot ? `<p class="imdb-plot">${esc(plot)}</p>` : "") +
    (cast.length ? accordion(castHeading(mediaType), people, castBlock(cast), true) : "") +
    (mediaType === "tv" ? seasons(details, item.id) : "")
  );
};

/** "X cast": a compact card for the first movie or show, with its cast. */
export const castPanel = (item: any, mediaType: string, cast: any[]) => {
  const meta = [typeName(mediaType), year(item)].filter(Boolean).join(" · ");
  const title = titleLink(`https://www.themoviedb.org/${mediaType}/${item.id}`, item.title || item.name || "");
  return (
    `<div class="imdb-hero imdb-hero--compact">${posterHtml(imgUrl(item.poster_path, POSTER_SIZE))}<div class="imdb-hero-text">` +
    `<div class="imdb-meta">${esc(meta)}</div>${title}</div></div>` +
    (cast.length ? `<h4 class="imdb-cast-heading">${castHeading(mediaType)}</h4>${castBlock(cast)}` : "")
  );
};

/** A person's credits in their department (cast for actors), newest first: movies, then shows, at most 30. */
export const filmography = (info: any, person: any) => {
  const dept = info?.known_for_department || person.known_for_department || "Acting";
  const inDept = (c: any) => c.department === dept;
  const useCrew = dept !== "Acting" && [info?.movie_credits, info?.tv_credits].some((l) => l?.crew?.some(inDept));
  const credits = (list: any) => {
    const seen = new Set();
    return ((useCrew ? list?.crew?.filter(inDept) : list?.cast) || []).filter((c: any) => !seen.has(c.id) && seen.add(c.id));
  };
  const date = (c: any) => c.first_air_date || c.release_date || "";
  const movies = credits(info?.movie_credits).map((c: any) => ({ ...c, media_type: "movie" })).filter((c: any) => c.title && c.release_date);
  const shows = credits(info?.tv_credits).map((c: any) => ({ ...c, media_type: "tv" })).filter((c: any) => c.name && date(c));
  const newest = (a: any, b: any) => date(b).localeCompare(date(a));
  return { dept, items: [...movies.sort(newest), ...shows.sort(newest)].slice(0, 30) };
};

export const personPanel = (info: any, person: any, name: string, { locale, dateLocale }: View) => {
  const { dept, items } = filmography(info, person);
  if (!items.length) return null;
  const titleHtml = titleLink(`https://www.themoviedb.org/person/${person.id}`, name, "imdb-filmography-title");
  const strip = `<h4 class="imdb-section-heading">Filmography</h4><div class="imdb-filmography-scroll"><div class="imdb-filmography-strip">${movieCards(items)}</div></div>`;
  if (!state.opts.personBio) return `${titleHtml}${strip}`;
  const bio = localized(info, "biography", locale);
  const life = [
    info?.birthday && `<span class="tmdb-crew-label">${t("born")}</span> ${esc([formatDate(info.birthday, dateLocale), info.place_of_birth].filter(Boolean).join(", "))}`,
    info?.deathday && `<span class="tmdb-crew-label">${t("died")}</span> ${esc(formatDate(info.deathday, dateLocale))}`,
  ].filter(Boolean);
  const lifeHtml = life.length ? `<div class="tmdb-crew">${life.join(" · ")}</div>` : "";
  return (
    `<div class="imdb-hero">${posterHtml(imgUrl(info?.profile_path || person.profile_path, PROFILE_SIZE))}<div class="imdb-hero-text">` +
    `<div class="imdb-meta">${esc(dept)}</div>${titleHtml}${lifeHtml}</div></div>` +
    (bio ? `<p class="imdb-plot tmdb-bio">${esc(bio)}</p>` : "") +
    strip
  );
};
