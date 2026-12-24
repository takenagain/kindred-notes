import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LINKS_WAIT_MS, waitForLinks, type LinkCache } from "../src/links-ready";

// Obsidian's link cache as far as the wait uses it: a list of listeners, and a flag that says the links are complete.
function fakeCache(initialized: boolean): LinkCache & { finish(): void; listeners: Set<() => void> } {
  const listeners = new Set<() => void>();
  const cache = {
    initialized,
    listeners,
    on: (_name: string, callback: () => void) => {
      listeners.add(callback);
      return { id: callback };
    },
    offref: (ref: { id: () => void }) => listeners.delete(ref.id),
    onCleanCache: (done: () => void) => {
      if (cache.initialized) done();
    },
    finish() {
      cache.initialized = true;
      for (const listener of [...listeners]) listener();
    },
  };
  return cache as unknown as LinkCache & { finish(): void; listeners: Set<() => void> };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("waiting for Obsidian's links", () => {
  test("is at once when Obsidian has finished before the plugin started", async () => {
    const cache = fakeCache(true);
    await expect(waitForLinks(cache)).resolves.toBeUndefined();
    expect(cache.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("waits for the end of Obsidian's work, then goes on and stops listening", async () => {
    const cache = fakeCache(false);
    let resolved = false;
    const wait = waitForLinks(cache).then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(resolved).toBe(false);
    cache.finish();
    await wait;
    expect(resolved).toBe(true);
    expect(cache.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("gives up after a minute with a message that says why, and the next task may try again", async () => {
    const cache = fakeCache(false);
    const wait = waitForLinks(cache);
    const failed = expect(wait).rejects.toThrow("Obsidian did not finish resolving links within 60 seconds.");
    await vi.advanceTimersByTimeAsync(LINKS_WAIT_MS);
    await failed;
    expect(cache.listeners.size).toBe(0);
    // A late end of Obsidian's work does not resolve the old wait, and a new wait works.
    cache.finish();
    await expect(waitForLinks(cache)).resolves.toBeUndefined();
  });

  test("a version of Obsidian without the signal fails at once, with a clear message", async () => {
    const cache = { initialized: false, on: () => ({}), offref: () => undefined } as unknown as LinkCache;
    await expect(waitForLinks(cache)).rejects.toThrow("This version of Obsidian does not say when its links are complete.");
  });

  test("the limit is a minute", () => {
    expect(LINKS_WAIT_MS).toBe(60_000);
  });
});
