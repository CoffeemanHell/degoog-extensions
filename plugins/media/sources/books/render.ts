import { esc, fill } from "../../core/html.ts";
import type { Ctx } from "../../core/types.ts";
import { API, type Doc } from "./openlibrary.ts";
import { NO_FACTS, type Facts } from "./wikidata.ts";

const TEMPLATE = `<div class="ol-card">
  <div class="ol-head">
    {{cover}}
    <div class="ol-main">
      <div class="ol-kicker">Open Library</div>
      <a class="ol-title" href="{{url}}" rel="noopener noreferrer">{{title}}</a>
      {{subtitle}}
      {{details}}
    </div>
  </div>
  {{description}}
  {{more}}
</div>`;

/** degoog replaces this tag with locales/<visitor language>.json text (en.json as fallback). */
export const t = (key: string) => `{{ t:plugin-media.${key} }}`;

const list = (arr: unknown, n: number) => (Array.isArray(arr) ? arr.slice(0, n).join(", ") : "");
const row = (labelKey: string, value: string | number | undefined) =>
  value ? `<div class="ol-detail"><dt>${t("labels." + labelKey)}</dt><dd>${esc(value)}</dd></div>` : "";

export const bookLabel = (doc: Doc) =>
  doc.first_publish_year ? `${doc.title} (Book, ${doc.first_publish_year})` : `${doc.title} (Book)`;

type Card = { doc: Doc; description: string; coverUrl: string; isbn: string | null; more?: string; facts?: Facts };

export function renderCard({ doc, description, coverUrl, isbn, more = "", facts = NO_FACTS }: Card, ctx: Ctx): string {
  const cover = coverUrl && typeof ctx?.signProxyUrl === "function"
    ? `<img class="ol-cover" src="${esc(ctx.signProxyUrl(coverUrl))}" alt="" loading="lazy">`
    : "";
  const details = [
    row("author", list(doc.author_name, 4)),
    row("firstPublished", facts.year || doc.first_publish_year),
    row("pages", doc.number_of_pages_median),
    row("editions", doc.edition_count),
    row("isbn", isbn ?? doc.isbn?.find((i) => i.length === 13) ?? doc.isbn?.[0]),
    row("genres", facts.genres.join(", ")),
    // Open Library subjects are an English mixed bag; only shown when Wikidata has no genre.
    facts.genres.length ? "" : row("subjects", list(doc.subject, 6)),
  ].join("");
  return fill(TEMPLATE, {
    cover,
    title: esc(doc.title),
    subtitle: doc.subtitle ? `<div class="ol-subtitle">${esc(doc.subtitle)}</div>` : "",
    url: esc(`${API}${doc.key}`),
    details: details ? `<dl class="ol-details">${details}</dl>` : "",
    description: description ? `<p class="ol-description">${esc(description)}</p>` : "",
    more,
  });
}

export function renderMore(docs: Doc[]): string {
  if (!docs.length) return "";
  const items = docs
    .map((d) => {
      const meta = [list(d.author_name, 2), d.first_publish_year].filter(Boolean).join(" · ");
      return `<li><a href="${esc(API + d.key)}" rel="noopener noreferrer">${esc(d.title)}</a>` +
        (meta ? ` <span class="ol-meta">${esc(meta)}</span>` : "") + "</li>";
    })
    .join("");
  return `<details class="ol-more"><summary class="ol-more-title">${t("more")} (${docs.length})</summary><ul>${items}</ul></details>`;
}
