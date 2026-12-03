// A link to a part of a page: a fragment that is not valid percent-encoding
// must not throw (it once broke the FAQ), and the header brings a target
// clear of itself only where the reader has not scrolled since.
import { expect, test } from "vitest";
import { bringsTargetClear, fragmentId } from "#lib/site/fragment-target.js";

test("a fragment names its id, decoded, or as written where it cannot be", () => {
  expect(fragmentId("")).toBeUndefined();
  expect(fragmentId("#")).toBeUndefined();
  expect(fragmentId("#approximate")).toBe("approximate");
  expect(fragmentId("#caf%C3%A9")).toBe("café");
  expect(fragmentId("#%")).toBe("%");
  expect(fragmentId("#%E0%A4%A")).toBe("%E0%A4%A");
});

test("a target is brought clear only under the header and where it landed", () => {
  // Landed 16 px from the top, under a 95 px header.
  expect(bringsTargetClear({ top: 16, bottom: 60 }, 95, 16)).toBe(true);
  // The reader scrolled on 78 px before the header was measured.
  expect(bringsTargetClear({ top: -62, bottom: -18 }, 95, 16)).toBe(false);
  // Already clear of the header.
  expect(bringsTargetClear({ top: 111, bottom: 150 }, 95, 111)).toBe(false);
  // A header that scrolls away covers nothing.
  expect(bringsTargetClear({ top: 16, bottom: 60 }, 0, 16)).toBe(false);
});
