// Waits until Obsidian has resolved every link in the vault. Obsidian's link cache is not in its typings, so this file
// says what it uses. Nothing here needs Obsidian to run, so the wait is tested on its own.
import type { EventRef } from "obsidian";

export interface LinkCache {
  initialized?: boolean; // the cache of the whole vault has been built
  onCleanCache?: (done: () => void) => void; // runs done at once when no link work is left, and after that when it is
  on(name: "finished", callback: () => void): EventRef;
  offref(ref: EventRef): void;
}

// If Obsidian does not say it is finished within this time, the work fails and is tried again later. Without the limit a
// renamed event would stall every later task of the index.
export const LINKS_WAIT_MS = 60_000;

// Resolves once Obsidian has all links, also when that was before this plugin loaded.
export function waitForLinks(cache: LinkCache, limitMs = LINKS_WAIT_MS): Promise<void> {
  const clean = cache.onCleanCache;
  if (!clean) return Promise.reject(new Error("This version of Obsidian does not say when its links are complete."));
  return new Promise<void>((resolve, reject) => {
    let ref: EventRef | undefined;
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`Obsidian did not finish resolving links within ${limitMs / 1000} seconds.`));
    }, limitMs);
    const stop = (): void => {
      clearTimeout(timer);
      if (ref) cache.offref(ref);
    };
    const done = (): void => {
      stop();
      resolve();
    };
    // True when Obsidian is finished and the wait can end.
    const ask = (): boolean => {
      if (!cache.initialized) return false;
      clean.call(cache, done);
      return true;
    };
    if (!ask()) ref = cache.on("finished", () => void ask());
  });
}
