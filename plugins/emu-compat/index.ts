/**
 * EmuCompat: PlayStation title IDs and PC games for degoog.
 * Substantially inspired by https://github.com/EthanC/degoog-extensions (AGPL-3.0).
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { caches, getCache } from "./core/cache.ts";
import { withTimeout } from "./core/http.ts";
import { ALL_PLATFORMS, CONSOLE_PLAIN_MIN_KEY, CONSOLE_PLAIN_PLATFORMS, analyzeQuery, pcMinReviews } from "./query.ts";
import { renderNameSearch, renderTargets } from "./render.ts";
import { CARD_TIMEOUT_MS, DEFAULT_SETTINGS, PLUGIN_ID, SETTINGS_SCHEMA, debug, parseToggle, safely, state, toSettings } from "./state.ts";
import type { Ctx, InitCtx } from "./types.ts";

const EMPTY_RESULT = Object.freeze({ title: "", html: "" });

function setup(ctx: InitCtx) {
  state.template = typeof ctx?.template === "string" ? ctx.template : "";
  state.fetch = typeof ctx?.fetch === "function" ? ctx.fetch : null;
  state.cacheFactory = typeof ctx?.useCache === "function" ? ctx.useCache : null;
  caches.clear();
}

function configure(next: Record<string, unknown> | null | undefined) {
  const previousKey = state.settings.steamGridDbApiKey;
  const values = next ?? {};
  const fallback = DEFAULT_SETTINGS as Record<string, boolean | string>;
  state.settings = toSettings((field) =>
    field.type === "toggle"
      ? parseToggle(values[field.key], fallback[field.key] as boolean)
      : String(values[field.key] ?? fallback[field.key]).trim(),
  );
  if (previousKey && state.settings.steamGridDbApiKey !== previousKey) {
    void safely(async () => getCache("artwork").clear?.());
  }
}

export const slot = {
  id: PLUGIN_ID,
  name: "EmuCompat",
  description:
    "Looks up PlayStation 2, 3 and 4 title IDs and PC game names: emulator compatibility (PCSX2, RPCS3, ShadPS4), Steam and ProtonDB details and SteamGridDB cover art.",
  isClientExposed: false,
  supportsNojs: true,
  position: "at-a-glance",
  slotPositions: ["at-a-glance", "above-results", "above-sidebar", "below-sidebar"],
  settingsSchema: SETTINGS_SCHEMA,

  init: setup,
  configure: configure,

  trigger(query: unknown) {
    return analyzeQuery(query) !== null;
  },

  async execute(query: unknown, context?: Ctx) {
    const analysis = analyzeQuery(query);
    if (!analysis || !state.template) return EMPTY_RESULT;
    const fetcher = context?.fetch ?? state.fetch;
    if (analysis.kind === "ids") {
      const html = await renderTargets(analysis.targets, fetcher, context);
      return html ? { title: "", html } : EMPTY_RESULT;
    }
    const minReviews = pcMinReviews();
    const _firstMatch = async () => {
      if (analysis.kind === "console") {
        return renderNameSearch(analysis, fetcher, context, { minReviews, intent: true, hinted: true });
      }
      for (const name of analysis.names) {
        const plain = { minReviews, intent: name.intent };
        const html = await renderNameSearch({ ...name, platforms: ALL_PLATFORMS }, fetcher, context, plain);
        if (html) return html;
      }
      // No PC game: console-only games by exact name, from the local databases.
      for (const name of analysis.names) {
        // A lone short word ("cars", "up") needs a game word; "skate 3" is specific enough.
        const oneWord = !/\s/.test(name.title.trim());
        if (!name.intent && oneWord && name.key.length < CONSOLE_PLAIN_MIN_KEY) continue;
        const plain = { minReviews, intent: name.intent };
        const html = await renderNameSearch({ ...name, platforms: CONSOLE_PLAIN_PLATFORMS }, fetcher, context, plain);
        if (html) return html;
      }
      return "";
    };
    try {
      const html = await withTimeout(_firstMatch(), CARD_TIMEOUT_MS);
      return html ? { title: "", html } : EMPTY_RESULT;
    } catch (error) {
      debug(`plain search failed for "${analysis.kind === "console" ? analysis.title : analysis.names[0].title}":`, error);
      return EMPTY_RESULT;
    }
  },
};
