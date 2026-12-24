import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Later } from "../src/view/later";

describe("a pause that can be cancelled", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("runs once, after the delay", () => {
    const later = new Later(globalThis);
    const run = vi.fn();
    later.schedule(run, 300);
    vi.advanceTimersByTime(299);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledOnce();
  });

  test("a new call replaces the one waiting", () => {
    const later = new Later(globalThis);
    const first = vi.fn();
    const second = vi.fn();
    later.schedule(first, 300);
    later.schedule(second, 300);
    vi.advanceTimersByTime(300);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  test("cancel drops the call waiting, so an old text cannot be applied later", () => {
    const later = new Later(globalThis);
    const run = vi.fn();
    later.schedule(run, 300);
    later.cancel();
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });

  test("cancel with nothing waiting does nothing", () => {
    const later = new Later(globalThis);
    expect(() => later.cancel()).not.toThrow();
  });
});
