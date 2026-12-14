import english from "../locales/en.json" with { type: "json" };
import { esc } from "./html.ts";

/** The shared "Use browser language" setting; the slot's configure() sets it for every source. */
export const language = { browser: true };

/** On unless set to false (" FALSE " too): every source reads this one value. */
export const setBrowserLanguage = (value: unknown) => {
  language.browser = !(value === false || (typeof value === "string" && value.trim().toLowerCase() === "false"));
};

/** "tr-TR", "zh-Hant-TW" → "tr", "zh"; "en" when the locale is missing or not a language code. */
export const wikiLanguage = (locale: unknown) => {
  const match = /^([a-z]{2,3})(?:[-_][a-z0-9]+)*$/i.exec((typeof locale === "string" ? locale : "").trim());
  return match ? match[1].toLowerCase() : "en";
};

/** Wikipedia's code for a language: Norwegian Bokmål's wiki is "no", not "nb". */
export const wikiCode = (language: string) => (language === "nb" ? "no" : language);

/** The language for fetched text (Wikipedia, Wikidata): the visitor's, or English with the setting off. */
export const contentLanguage = (locale: unknown) => (language.browser ? wikiLanguage(locale) : "en");

const lookup = (path: string) =>
  path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], english);

/**
 * The plugin's own labels: a `{{ t:namespace.key }}` tag degoog fills in the visitor's language,
 * or the English text right away when the setting is off.
 */
export const translator = (namespace: string) => (key: string) => {
  const text = language.browser ? null : lookup(`${namespace}.${key}`);
  return typeof text === "string" ? esc(text) : `{{ t:${namespace}.${key} }}`;
};
