// A link to a part of a page: a fragment that is not valid percent-encoding
// must not throw (it once broke the FAQ), and the header brings a target
// clear of itself only while the reader has done nothing since the page
// loaded, wherever the browser put it (at the page's end, lower than asked).
import { expect, test } from "vitest";
import {
  bringsTargetClear,
  browserLanding,
  fragmentId,
  isUnderHeader,
} from "#lib/site/fragment-target.js";

test("a fragment names its id, decoded, or as written where it cannot be", () => {
  expect(fragmentId("")).toBeUndefined();
  expect(fragmentId("#")).toBeUndefined();
  expect(fragmentId("#approximate")).toBe("approximate");
  expect(fragmentId("#caf%C3%A9")).toBe("café");
  expect(fragmentId("#%")).toBe("%");
  expect(fragmentId("#%E0%A4%A")).toBe("%E0%A4%A");
});

test("a target under the header is brought clear until the reader acts", () => {
  // Landed 16 px from the top, under a 95 px header.
  expect(bringsTargetClear({ top: 16, bottom: 60 }, 95, false)).toBe(true);
  // At the page's end the browser could not scroll as far as asked.
  expect(bringsTargetClear({ top: 26, bottom: 70 }, 95, false)).toBe(true);
  // The reader scrolled or pressed something before the header was measured.
  expect(bringsTargetClear({ top: 16, bottom: 60 }, 95, true)).toBe(false);
  // Already clear of the header, out of view, or a header that scrolls away.
  expect(bringsTargetClear({ top: 111, bottom: 150 }, 95, false)).toBe(false);
  expect(bringsTargetClear({ top: -80, bottom: -20 }, 95, false)).toBe(false);
  expect(bringsTargetClear({ top: 16, bottom: 60 }, 0, false)).toBe(false);
});

test("an element is under the header where its top is behind it and it shows", () => {
  expect(isUnderHeader({ top: 50, bottom: 90 }, 95)).toBe(true);
  expect(isUnderHeader({ top: 95, bottom: 140 }, 95)).toBe(false);
  expect(isUnderHeader({ top: -40, bottom: 0 }, 95)).toBe(false);
  // A header that scrolls away: an element the window's top cuts is not
  // under it (hydration once scrolled such a reader back 36 px).
  expect(isUnderHeader({ top: -36, bottom: 8 }, 0)).toBe(false);
});

test("the browser lands on a target as far as the page scrolls", () => {
  // 16 px of scroll margin and nothing kept clear: 16 px above the target.
  expect(browserLanding(3700, 16, 9000)).toBe(3684);
  // Near the page's end it stops at the furthest the page scrolls, and the
  // target is lower in the window than asked.
  expect(browserLanding(3700, 16, 3674)).toBe(3674);
  // And never above the page's top.
  expect(browserLanding(10, 81, 9000)).toBe(0);
});
