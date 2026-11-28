// The status page's read that falls due while the page is hidden or
// offline: remembered, and made when the page is seen or online again.
import { expect, test } from "vitest";
import { ReadWhenSeen } from "#lib/status-page/read-when-seen.js";

test("a read wanted while hidden is made once the page is seen, and only once", () => {
  let seen = false;
  const reads = new ReadWhenSeen(() => seen);
  // Opened in a background tab: the first read waits.
  expect(reads.wanted()).toBe(false);
  expect(reads.resumed()).toBe(false);
  seen = true;
  expect(reads.resumed()).toBe(true);
  // Made: a later return asks for nothing more.
  expect(reads.resumed()).toBe(false);
  expect(reads.wanted()).toBe(true);
  expect(reads.resumed()).toBe(false);
});
