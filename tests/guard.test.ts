import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Guard } from "../src/index/guard";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let kept: unknown; // what the local storage of the device holds
let on: boolean;
let visible: boolean;
const guard = (): Guard => new Guard({ on: () => on, visible: () => visible, recall: () => kept, remember: (value) => (kept = value) });

beforeEach(() => {
  vi.useFakeTimers();
  kept = null;
  on = visible = true;
});
afterEach(() => vi.useRealTimers());

test("work is allowed while the app is in front and the switch is on", () => {
  const g = guard();
  expect(g.may()).toBe(true);
  expect(g.reason).toBe("");
  visible = false;
  expect(g.may()).toBe(false);
  expect(g.reason).toBe(""); // it goes on by itself, so there is nothing to say
  visible = true;
  on = false;
  expect(g.may()).toBe(false);
  expect(g.reason).toBe("off");
});

test("three minutes of work in an hour, then a rest until the hour is over", () => {
  const g = guard();
  g.spent(2 * MINUTE);
  vi.advanceTimersByTime(30 * MINUTE);
  expect(g.may()).toBe(true);
  g.spent(MINUTE);
  expect(g.may()).toBe(false);
  expect(g.reason).toBe("time");
  vi.advanceTimersByTime(29 * MINUTE);
  expect(g.may()).toBe(false);
  vi.advanceTimersByTime(MINUTE);
  expect(g.may()).toBe(true);
  expect(g.reason).toBe("");
});

test("when the app was ended in the middle of the work, there is none for a day", () => {
  const before = guard();
  before.start();
  expect(kept).toBe("working");
  // The app starts again, and the mark is still there.
  const g = guard();
  expect(g.may()).toBe(false);
  expect(g.reason).toBe("memory");
  vi.advanceTimersByTime(20 * HOUR);
  // One more start does not make it longer.
  const later = guard();
  expect(later.may()).toBe(false);
  vi.advanceTimersByTime(4 * HOUR);
  expect(later.may()).toBe(true);
  expect(guard().may()).toBe(true);
});

test("an app that ends after the work, or in the background, is no sign of too little memory", () => {
  const g = guard();
  g.start();
  g.stop();
  expect(guard().may()).toBe(true);
});

test("the mark is written once, not with every section", () => {
  const remember = vi.fn();
  const g = new Guard({ on: () => true, visible: () => true, recall: () => null, remember });
  g.start();
  g.start();
  g.stop();
  g.stop();
  expect(remember.mock.calls).toEqual([["working"], [null]]);
});

test("the switch forgets what went wrong", () => {
  guard().start();
  const g = guard();
  g.spent(5 * MINUTE);
  expect(g.may()).toBe(false);
  g.forget();
  expect(g.may()).toBe(true);
  expect(guard().may()).toBe(true);
});

test("something unknown in the storage does not matter", () => {
  kept = { a: 1 };
  expect(guard().may()).toBe(true);
});
