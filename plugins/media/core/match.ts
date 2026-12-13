export type Weights = { exact: number; prefix: number; partialMax: number; separators?: RegExp };

export const DEFAULT_WEIGHTS: Weights = { exact: 1, prefix: 0.9, partialMax: 1 };

const SEPARATORS = /[^\p{L}\p{N}\p{S}'#]+/u;

export const words = (s: string, separators = SEPARATORS): string[] =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ı", "i")
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .split(separators)
    .filter(Boolean);

const startsWith = (a: string[], b: string[]) => b.every((w, i) => a[i] === w);

export const similarity = (a: string, b: string, w: Weights = DEFAULT_WEIGHTS): number => {
  const q = words(a, w.separators);
  const t = words(b, w.separators);
  if (!q.length || !t.length) return 0;
  if (q.join(" ") === t.join(" ")) return w.exact;
  if (startsWith(t, q) || startsWith(q, t)) return w.prefix;
  const common = [...new Set(q)].filter((x) => t.includes(x)).length;
  return Math.min(common / Math.max(q.length, t.length), w.partialMax);
};
