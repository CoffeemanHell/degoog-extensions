import { resolveArtwork, resolveSteamArtwork } from "./artwork.ts";
import { PLATFORMS, searchTitles } from "./consoles/index.ts";
import { escapeHtml, normalizeName } from "./core/html.ts";
import { withTimeout } from "./core/http.ts";
import { gogUrl } from "./pc/gog.ts";
import { protonTier } from "./pc/proton.ts";
import { pcMatchKey, searchPc, steamLanguage } from "./pc/steam.ts";
import { CARD_TIMEOUT_MS, I18N_NAMESPACE, MAX_TABS, debug, state } from "./state.ts";
import locale from "./locales/en.json" with { type: "json" };
import type { Compat, Console, ConsoleCard, Ctx, Fetch, PcGame, Plain, Platform, Region, Row, Target, Wiki } from "./types.ts";
import { fetchWikiSummary, findEmulatorWikiPage, wikiLanguage } from "./wiki.ts";

const EXTERNAL_ICON =
  '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';

const ENGLISH: unknown = locale[I18N_NAMESPACE];

export const t = (key: string) => {
  const english = state.settings.browserLanguage
    ? null
    : key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], ENGLISH);
  return typeof english === "string" ? escapeHtml(english) : `{{ t:${I18N_NAMESPACE}.${key} }}`;
};

type Tab = { label: string; panel: string };

const renderTemplate = (values: Record<string, string>) =>
  state.template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? "");

const detailRow = (labelKey: string, valueHtml: string) =>
  `<div class="ps3-detail"><dt class="ps3-label">${t("labels." + labelKey)}</dt>` +
  `<dd class="ps3-value">${valueHtml}</dd></div>`;

const compatBadge = ({ tone, url }: { tone: string; url: string }) => {
  const className = `ps3-compat ps3-compat--${tone}`;
  const label = t(`compat.${tone}`);
  return url
    ? `<a class="${className}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : `<span class="${className}">${label}</span>`;
};

const renderCompat = ({ labelKey, tone, url }: Compat) => detailRow(labelKey, compatBadge({ tone, url }));

const renderRegion = (region: Region | null) =>
  region
    ? `<span class="degoog-badge ps3-region ps3-region--${region}">${t("region." + region)}</span>`
    : "";

const TONE_RANK = ["unknown", "nothing", "loadable", "intro", "boots", "menus", "ingame", "playable", "perfect"];

const REGION_RANK = ["jp", "eu", "us"];

export const bestRow = (rows: Row[]) => {
  const score = (row: Row) => [TONE_RANK.indexOf(row.tone), REGION_RANK.indexOf(row.region ?? "")];
  return rows.slice(1).reduce((best, row) => {
    const [a, b] = [score(row), score(best)];
    return a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? row : best;
  }, rows[0]);
};

const renderPsResult = async (platform: Console, rows: Row[], fetcher: Fetch | null, context?: Ctx) => {
  const topName = normalizeName(rows[0].name);
  const best = bestRow(rows.filter((row) => normalizeName(row.name) === topName));
  return withTimeout(renderTarget({ platform, id: best.id }, fetcher, context), CARD_TIMEOUT_MS).catch(() => "");
};

const stack = (blocks: string[]) => (blocks.length === 1 ? blocks[0] : `<div class="ps3-stack">${blocks.join("")}</div>`);

const coverImg = (url: string) =>
  url
    ? `<img class="ps3-cover" src="${escapeHtml(url)}" alt="" width="120" height="170" loading="eager" decoding="async">`
    : "";

/** Store logos from Simple Icons (CC0, simpleicons.org); drawn in the text colour. */
const STORE_ICONS: Readonly<Record<string, string>> = Object.freeze({
  steam: "M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z",
  gog: "M7.15 15.24H4.36a.4.4 0 0 0-.4.4v2c0 .21.18.4.4.4h2.8v1.32h-3.5c-.56 0-1.02-.46-1.02-1.03v-3.39c0-.56.46-1.02 1.03-1.02h3.48v1.32zM8.16 11.54c0 .58-.47 1.05-1.05 1.05H2.63v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4H4.39a.4.4 0 0 0-.41.4v2.02c0 .23.18.4.4.4H6v1.35H3.68c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04H7.1c.58 0 1.05.47 1.05 1.04v5.86zM21.36 19.36h-1.32v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.42c0-.56.46-1.02 1.03-1.02h5.61v5.44zM21.37 11.54c0 .58-.47 1.05-1.05 1.05h-4.48v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4h-2.03a.4.4 0 0 0-.4.4v2.02c0 .23.18.4.4.4h1.62v1.35H16.9c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04h3.43c.58 0 1.05.47 1.05 1.04v5.86zM13.72 4.64h-3.44c-.58 0-1.04.47-1.04 1.04v3.44c0 .58.46 1.04 1.04 1.04h3.44c.57 0 1.04-.46 1.04-1.04V5.68c0-.57-.47-1.04-1.04-1.04m-.3 1.75v2.02a.4.4 0 0 1-.4.4h-2.03a.4.4 0 0 1-.4-.4V6.4c0-.22.17-.4.4-.4H13c.23 0 .4.18.4.4zM12.63 13.92H9.24c-.57 0-1.03.46-1.03 1.02v3.39c0 .57.46 1.03 1.03 1.03h3.39c.57 0 1.03-.46 1.03-1.03v-3.39c0-.56-.46-1.02-1.03-1.02m-.3 1.72v2a.4.4 0 0 1-.4.4v-.01H9.94a.4.4 0 0 1-.4-.4v-1.99c0-.22.18-.4.4-.4h2c.22 0 .4.18.4.4zM23.49 1.1a1.74 1.74 0 0 0-1.24-.52H1.75A1.74 1.74 0 0 0 0 2.33v19.34a1.74 1.74 0 0 0 1.75 1.75h20.5A1.74 1.74 0 0 0 24 21.67V2.33c0-.48-.2-.92-.51-1.24m0 20.58a1.23 1.23 0 0 1-1.24 1.24H1.75A1.23 1.23 0 0 1 .5 21.67V2.33a1.23 1.23 0 0 1 1.24-1.24h20.5a1.24 1.24 0 0 1 1.24 1.24v19.34z",
});

/** Icon-only store link; the store's name stays as the accessible name and the hover tooltip. */
const storeLink = (url: string, store: string, labelKey: string) =>
  `<a class="ps3-store ps3-store--${store}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"` +
  ` title="${t(labelKey)}" aria-label="${t(labelKey)}">` +
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="${STORE_ICONS[store]}"/></svg></a>`;

const DECK_STATUS: Readonly<Record<number, string>> = Object.freeze({ 0: "unknown", 1: "unsupported", 2: "playable", 3: "verified" });

const DECK_ICON_SHAPES: Readonly<Record<string, string>> = Object.freeze({
  verified:
    '<circle cx="12" cy="12" r="11" fill="#59BF40"/>' +
    '<path d="M7 12.5l3.3 3.3L17.2 9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  playable:
    '<circle cx="12" cy="12" r="11" fill="#FFC82C"/>' +
    '<circle cx="12" cy="7.3" r="1.6" fill="#1B2838"/><rect x="10.6" y="10.2" width="2.8" height="7.6" rx="1.4" fill="#1B2838"/>',
  unsupported:
    '<circle cx="12" cy="12" r="11" fill="#8B929A"/>' +
    '<circle cx="12" cy="12" r="5.6" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M8.2 15.8l7.6-7.6" stroke="#fff" stroke-width="2.2"/>',
  unknown:
    '<circle cx="12" cy="12" r="11" fill="#8B929A"/>' +
    '<path d="M9.4 9.4a2.6 2.6 0 1 1 3.8 2.3c-.8.4-1.2 1-1.2 1.8v.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="17.3" r="1.3" fill="#fff"/>',
});

const renderDeckStatus = (deck: number) => {
  const status = DECK_STATUS[deck] ?? "unknown";
  return (
    `<span class="ps3-deck" tabindex="0">` +
    `<svg class="ps3-deck-icon ps3-deck-icon--${status}" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">` +
    `${DECK_ICON_SHAPES[status]}</svg><span class="ps3-deck-label">${t("deck." + status)}</span></span>`
  );
};

const renderOsList = ({ appid, platforms }: PcGame, proton: string | null) => {
  const os = (label: string, ok: boolean) => `<span class="ps3-os">${label} ${ok ? "✓" : "✗"}</span>`;
  const linux =
    !platforms.linux && proton
      ? `<a class="ps3-os" href="https://www.protondb.com/app/${appid}" target="_blank" rel="noopener noreferrer">` +
        `Linux (Proton ${escapeHtml(proton[0].toUpperCase() + proton.slice(1))})</a>`
      : os("Linux", platforms.linux);
  return `${linux} ${os("macOS", platforms.mac)} ${os("Windows", platforms.windows)}`;
};

const renderPcCard = async (game: PcGame, fetcher: Fetch | null, context?: Ctx) => {
  const steamUrl = `https://store.steampowered.com/app/${game.appid}/`;
  const [artwork, proton, gog] = await Promise.all([
    state.settings.showCover ? resolveSteamArtwork(game.appid, fetcher) : null,
    state.settings.showDetails && !game.platforms.linux ? protonTier(game.appid, fetcher) : null,
    gogUrl(game.name, fetcher),
  ]);

  const rows: string[] = [];
  if (state.settings.showDetails) {
    if (game.tags.length) rows.push(detailRow("genre", escapeHtml(game.tags.join(" · "))));
    rows.push(detailRow("platforms", renderOsList(game, proton)), detailRow("steamDeck", renderDeckStatus(game.deck)));
  }

  return renderTemplate({
    id: escapeHtml(game.year),
    // A year, not a title id: same font as "PC" beside it.
    idClass: " ps3-id--year",
    name: escapeHtml(game.name),
    url: escapeHtml(steamUrl),
    platform: t("platform.pc"),
    region: "",
    cover: coverImg(
      artwork?.url && typeof context?.signProxyUrl === "function" ? context.signProxyUrl(artwork.url) : "",
    ),
    details: rows.length ? `<dl class="ps3-details">${rows.join("")}</dl>` : "",
    description:
      state.settings.showDescription && game.description
        ? `<p class="ps3-description">${escapeHtml(game.description)}</p>`
        : "",
    linkBlock:
      `<div class="ps3-links">${storeLink(steamUrl, "steam", "viewSteam")}` +
      `${gog ? storeLink(gog, "gog", "viewGog") : ""}</div>`,
  });
};

let tabGroupSeq = 0;

const renderTabs = (tabs: Tab[]) => {
  if (tabs.length === 1) return tabs[0].panel;
  const group = `ps3-tabs-${++tabGroupSeq}`;
  const id = (i: number) => `${group}-${i}`;
  const inputs = tabs
    .map((_, i) => `<input type="radio" class="ps3-tab-input" name="${group}" id="${id(i)}"${i === 0 ? " checked" : ""}>`)
    .join("");
  const labels = tabs
    .map((tab, i) => `<label class="ps3-tab-label" for="${id(i)}">${escapeHtml(tab.label)}</label>`)
    .join("");
  const panels = tabs.map((tab) => `<div class="ps3-tab-panel">${tab.panel}</div>`).join("");
  return `<div class="ps3-tabs">${inputs}<div class="ps3-tab-bar">${labels}</div><div class="ps3-tab-panels">${panels}</div></div>`;
};

const pcTabs = async (games: PcGame[], fetcher: Fetch | null, context?: Ctx): Promise<Tab[]> => {
  const panels = await Promise.all(
    games.map((game) =>
      withTimeout(renderPcCard(game, fetcher, context), CARD_TIMEOUT_MS).catch((error) => {
        debug(`could not render PC game ${game.appid}:`, error);
        return "";
      }),
    ),
  );
  return games
    .map((game, i) => ({ label: game.year ? `${game.name} (PC, ${game.year})` : `${game.name} (PC)`, panel: panels[i] }))
    .filter((tab) => tab.panel);
};

type CardExtras = { wiki: Wiki | null; emuWiki: string | null; coverUrl: string; region: boolean };

const renderCard = (card: ConsoleCard, { wiki, emuWiki, coverUrl, region }: CardExtras) => {
  const links = card.links(wiki, emuWiki);

  const rows: string[] = [];
  if (state.settings.showDetails) {
    if (card.compat) rows.push(renderCompat(card.compat));
  }

  return renderTemplate({
    id: escapeHtml(card.id),
    name: escapeHtml(card.name),
    url: escapeHtml(links.page),
    platform: t(`platform.${card.platform}`),
    region: region ? renderRegion(card.region) : "",
    cover: coverImg(coverUrl),
    details: rows.length ? `<dl class="ps3-details">${rows.join("")}</dl>` : "",
    description:
      state.settings.showDescription && wiki?.extract
        ? `<p class="ps3-description">${escapeHtml(wiki.extract)}</p>`
        : "",
    linkBlock: links.more
      ? `<a class="ps3-more" href="${escapeHtml(links.more)}" rel="noopener noreferrer">${t("viewPage")} ${EXTERNAL_ICON}</a>`
      : "",
  });
};

const renderTarget = async ({ platform: key, id }: Target, fetcher: Fetch | null, context?: Ctx, { region = false } = {}) => {
  const platform = PLATFORMS[key];
  try {
    const card = await platform.resolve(id, fetcher);
    if (!card) return "";

    const wantsCover = state.settings.showCover && Boolean(state.settings.steamGridDbApiKey);
    const artworkTask = wantsCover ? resolveArtwork(card.name, fetcher) : Promise.resolve(null);
    if (platform.adoptArtworkTitle) {
      const artwork = await artworkTask;
      if (artwork?.title) card.name = artwork.title;
    }
    const language = state.settings.browserLanguage ? wikiLanguage(context?.locale) : "en";
    const [artwork, wiki, emuWiki] = await Promise.all([
      artworkTask,
      state.settings.showDescription ? fetchWikiSummary(card.name, fetcher, platform.wikiHint, language) : null,
      findEmulatorWikiPage(key, card.name, fetcher),
    ]);

    const coverUrl =
      artwork?.url && typeof context?.signProxyUrl === "function"
        ? context.signProxyUrl(artwork.url)
        : "";
    return renderCard(card, { wiki, emuWiki, coverUrl, region });
  } catch (error) {
    debug(`could not render ${id}:`, error);
    return "";
  }
};

export const renderTargets = async (targets: Target[], fetcher: Fetch | null, context?: Ctx) => {
  const cards = (
    await Promise.all(
      targets.map((target) =>
        withTimeout(renderTarget(target, fetcher, context, { region: true }), CARD_TIMEOUT_MS).catch(() => ""),
      ),
    )
  ).filter(Boolean);
  return cards.length ? stack(cards) : "";
};

type NameSearch = { platforms: readonly Platform[]; title: string; key: string };

export const renderNameSearch = async ({ platforms, title, key }: NameSearch, fetcher: Fetch | null, context: Ctx | undefined, plain: Plain) => {
  const failed = (platform: Platform) => (error: unknown): never[] => {
    debug(`${platform} name search failed for "${title}":`, error);
    return [];
  };
  const pcSearch = platforms.includes("pc")
    ? searchPc(title, fetcher, {
        plain,
        language: state.settings.browserLanguage ? steamLanguage(context?.locale) : "english",
      }).catch(failed("pc"))
    : Promise.resolve<PcGame[]>([]);
  // A plain PC search shows nothing without a PC hit; console-only plain searches skip this.
  if (platforms.includes("pc") && !(await pcSearch).length) return "";
  const exact = pcMatchKey(title);
  const psTabs = (
    await Promise.all(
      platforms
        .filter((platform): platform is Console => platform !== "pc")
        .map((platform) =>
          searchTitles(platform, key, fetcher)
            .then((rows) => (!plain.hinted ? rows.filter((row) => pcMatchKey(row.name) === exact) : rows))
            .then(async (rows): Promise<Tab[]> => {
              const panel = rows.length ? await renderPsResult(platform, rows, fetcher, context) : "";
              return panel ? [{ label: `${rows[0].name} (${platform.toUpperCase()})`, panel }] : [];
            })
            .catch(failed(platform)),
        ),
    )
  ).flat();
  const pcRoom = MAX_TABS - psTabs.length;
  const pc = pcRoom > 0 ? await pcTabs((await pcSearch).slice(0, pcRoom), fetcher, context) : [];
  const tabs = [...pc, ...psTabs].slice(0, MAX_TABS);
  return tabs.length ? renderTabs(tabs) : "";
};
