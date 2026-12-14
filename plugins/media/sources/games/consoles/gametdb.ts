import { indexed, regionOf } from "./common.ts";
import { normalizeName } from "../util/url.ts";
import { createRemoteDb } from "../util/remote-db.ts";
import type { ConsoleCard, Fetch, Row } from "../types.ts";

export type TdbConsole = "gc" | "wii" | "wiiu" | "ds" | "3ds" | "switch";

/** GameTDB file and page folder per console; GameCube and Wii share one file. */
const FILES: Readonly<Record<TdbConsole, { file: string; folder: string }>> = Object.freeze({
  gc: { file: "wii", folder: "Wii" },
  wii: { file: "wii", folder: "Wii" },
  wiiu: { file: "wiiu", folder: "WiiU" },
  ds: { file: "ds", folder: "DS" },
  "3ds": { file: "3ds", folder: "3DS" },
  switch: { file: "switch", folder: "Switch" },
});

/** "RMCE01 = Mario Kart Wii" lines; the first line names the list. */
export const parseTdb = (text: unknown) => {
  const db = new Map<string, string>();
  for (const line of (typeof text === "string" ? text : "").split(/\r?\n/)) {
    const match = /^([A-Z0-9]{4,6}) = (.+)$/.exec(line.trim());
    if (match) db.set(match[1], match[2].trim());
  }
  return db;
};

const databases = new Map(
  [...new Set(Object.values(FILES).map(({ file }) => file))].map((file) => [
    file,
    createRemoteDb({
      name: `gametdb-${file}`,
      urls: [`https://www.gametdb.com/${file}tdb.txt?LANG=EN`],
      parse: parseTdb,
      empty: () => new Map<string, string>(),
    }),
  ]),
);

/** In the shared Wii file, disc IDs starting with G or D are GameCube games. */
const belongs = (platform: TdbConsole, id: string) => {
  if (platform === "gc") return /^[GD]/.test(id);
  return platform !== "wii" || !/^[GD]/.test(id);
};

const load = (platform: TdbConsole, fetcher: Fetch | null) => databases.get(FILES[platform].file)!.load(fetcher);

export const resolveTdbCard = async (platform: TdbConsole, id: string, fetcher: Fetch | null): Promise<ConsoleCard | null> => {
  const name = (await load(platform, fetcher)).get(id);
  if (!name || !belongs(platform, id)) return null;
  const tdbPage = `https://www.gametdb.com/${FILES[platform].folder}/${id}`;
  // Dolphin's wiki redirects a disc ID to the game's page.
  const dolphin = platform === "gc" || platform === "wii" ? `https://wiki.dolphin-emu.org/index.php?title=${id}` : "";
  return {
    id,
    platform,
    region: regionOf(platform, id),
    name,
    compat: null,
    links: (wiki, emuWiki) => {
      // The title opens Wikipedia; "more" is the emulator's or the database's page.
      const more = emuWiki || dolphin || tdbPage;
      return { page: wiki?.url || more, more };
    },
  };
};

export const searchTdb = async (platform: TdbConsole, key: string, fetcher: Fetch | null) => {
  const db = await load(platform, fetcher);
  const index = indexed(db, (map) => [...map].map(([id, name]) => ({ id, name, normalized: normalizeName(name) })));
  const rows: Row[] = [];
  for (const { id, name, normalized } of index) {
    if (belongs(platform, id) && normalized.includes(key)) {
      rows.push({ id, platform, name, region: regionOf(platform, id), tone: "unknown" });
    }
  }
  return rows;
};
