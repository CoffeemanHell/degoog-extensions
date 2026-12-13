// Run: bun run test:live  (hits the real Steam, ProtonDB, GOG, GameTDB, RPCS3 and Wikipedia APIs)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { slot } from "../plugins/emu-compat/index.ts";

const template = readFileSync(new URL("../plugins/emu-compat/template.html", import.meta.url), "utf8");
// like degoog: a miss is null, not undefined
slot.init({ template, useCache: () => ({ get: async () => null, set: async () => {}, clear: async () => {} }) });
slot.configure({});
const context = { signProxyUrl: (u) => `/api/proxy/image?url=${encodeURIComponent(u)}` };

const names = ["the witcher 3", "elden ring", "cyberpunk 2077", "stardew valley", "disco elysium", "hades", "celeste", "balatro", "hollow knight"];
for (const query of names) {
  const { html } = await slot.execute(query, context);
  assert.match(html, /store\.steampowered\.com\/app\/\d+/, query);
}
assert.match((await slot.execute("the witcher 3", context)).html, /gog\.com\/en\/game\//);

const ps3 = (await slot.execute("BLUS30443", context)).html;
assert.match(ps3, /Demon/);
assert.match(ps3, /ps3-region--us/);

console.log("games selftest: ok");
