import { esc } from "./html.ts";
import type { Tab } from "./types.ts";

let groupSeq = 0;

// Hidden radios + :checked in style.css: works with JS off and under a strict CSP.
export const renderTabs = (tabs: Tab[]): string => {
  if (tabs.length === 1) return tabs[0].html;
  const group = `media-tabs-${++groupSeq}`;
  const id = (i: number) => `${group}-${i}`;
  const inputs = tabs
    .map((_, i) => `<input type="radio" class="media-tab-input" name="${group}" id="${id(i)}"${i === 0 ? " checked" : ""}>`)
    .join("");
  const labels = tabs.map((t, i) => `<label class="media-tab-label" for="${id(i)}">${esc(t.label)}</label>`).join("");
  const panels = tabs.map((t) => `<div class="media-tab-panel">${t.html}</div>`).join("");
  return `<div class="media-tabs">${inputs}<div class="media-tab-bar">${labels}</div><div class="media-tab-panels">${panels}</div></div>`;
};
