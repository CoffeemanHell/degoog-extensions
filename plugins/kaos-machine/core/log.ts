const isDebug = () =>
  String((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.LOG_LEVEL ?? "").toLowerCase() === "debug";

/** Logged only with LOG_LEVEL=debug, under one prefix for every source. */
export const debug = (...args: unknown[]) => {
  if (isDebug()) console.debug("[media]", ...args);
};
