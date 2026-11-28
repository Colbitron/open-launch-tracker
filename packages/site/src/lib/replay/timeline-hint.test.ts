import { afterEach, expect, test, vi } from "vitest";
import {
  rememberTimelineHintShown,
  timelineHintWasShown,
} from "#lib/replay/timeline-hint.svelte.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The read in createTimelineHint is in an effect, which this test set-up
// does not run outside a mounted component; what it reads and writes with
// is tested here.
test("the hint is remembered as shown, and storage that throws breaks nothing", () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  expect(timelineHintWasShown()).toBe(false);
  rememberTimelineHintShown();
  expect(timelineHintWasShown()).toBe(true);
  // Storage refused, on read and on write: not remembered, so it shows.
  const refuse = () => {
    throw new DOMException("refused", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  expect(timelineHintWasShown()).toBe(false);
  expect(rememberTimelineHintShown).not.toThrow();
});
