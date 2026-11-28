import { expect, test } from "vitest";
import { dataSaverByDefault } from "#lib/data-saver-choice.svelte.js";

test("the data saver is on to start with only where the browser says to save data or the connection is 3G or slower", () => {
  expect(dataSaverByDefault({ saveData: true, effectiveType: "4g" })).toBe(
    true,
  );
  for (const effectiveType of ["slow-2g", "2g", "3g"]) {
    expect(dataSaverByDefault({ saveData: false, effectiveType })).toBe(true);
  }
  expect(dataSaverByDefault({ saveData: false, effectiveType: "4g" })).toBe(
    false,
  );
  // A value a later browser may add, and no hint at all, as in Safari and
  // Firefox.
  expect(dataSaverByDefault({ effectiveType: "5g" })).toBe(false);
  expect(dataSaverByDefault({})).toBe(false);
  expect(dataSaverByDefault(undefined)).toBe(false);
});
