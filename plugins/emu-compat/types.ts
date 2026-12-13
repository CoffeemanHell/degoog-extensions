export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Store = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, ttlMs?: number): Promise<unknown>;
  clear?(): Promise<unknown>;
};

export type UseCache = (namespace: string, ttlMs: number) => Store;

export type Ctx = { fetch?: Fetch; locale?: string; signProxyUrl?: (url: string) => string };

export type InitCtx = { template?: string; fetch?: Fetch; useCache?: UseCache };

export type Policy = { hit: number; miss: number; error: number };

export type Console = "ps2" | "ps3" | "ps4";

export type Platform = "pc" | Console;

export type Region = "us" | "eu" | "jp" | "kr" | "asia";

export type Target = { platform: Console; id: string };

/** One title ID found by a name search. */
export type Row = { id: string; platform: Console; name: string; region: Region | null; tone: string };

export type Compat = { labelKey: string; tone: string; url: string };

export type Wiki = { extract: string; url: string; title?: string };

/** What a console resolver knows about one title ID, before rendering. */
export type ConsoleCard = {
  id: string;
  platform: Console;
  region: Region | null;
  name: string;
  compat: Compat | null;
  links(wiki: Wiki | null, emuWiki: string | null): { page: string; more: string };
};

export type PcGame = {
  appid: number;
  name: string;
  year: string;
  tags: string[];
  platforms: { linux: boolean; mac: boolean; windows: boolean };
  deck: number;
  reviews: number;
  description: string;
};

/** How a plain search judges a match: review floor, and whether the query named a game ("… game"). */
export type Plain = { minReviews: number; intent: boolean; hinted?: boolean };
