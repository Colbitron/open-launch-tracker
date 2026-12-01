import { existsSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import {
  pictureFor,
  pictureName,
  PICTURE_SUN_LATITUDES,
  PICTURE_SUN_LONGITUDES,
} from "./src/lib/home/earth-view.js";

// The home page asks for the picture of the present hour, and a missing
// picture at that address would be answered 404 and kept a year
// (README, "What the imagery is sent with"): every name it can ask for
// must be in the set, and the set nothing else.
test("has a picture for every place of the Sun the page can ask for", () => {
  const folder = new URL(
    "static/imagery/earth-pictures-1/1200/",
    import.meta.url,
  );
  for (const latitude of PICTURE_SUN_LATITUDES)
    for (const longitude of PICTURE_SUN_LONGITUDES)
      expect(
        existsSync(new URL(pictureName(latitude, longitude), folder)),
        pictureName(latitude, longitude),
      ).toBe(true);
  // Nothing else is in the set.
  // Hidden files, such as the .DS_Store that Finder leaves, are no part of
  // the set.
  expect(
    readdirSync(folder).filter((name) => !name.startsWith(".")).length,
  ).toBe(PICTURE_SUN_LATITUDES.length * PICTURE_SUN_LONGITUDES.length);
  // A year of hours, each picked from the set.
  const names = new Set(
    PICTURE_SUN_LATITUDES.flatMap((latitude) =>
      PICTURE_SUN_LONGITUDES.map((longitude) =>
        pictureName(latitude, longitude),
      ),
    ),
  );
  const start = Date.parse("2027-01-01T00:00:00Z");
  for (let hour = 0; hour < 366 * 24; hour += 7)
    expect(names.has(pictureFor(start + hour * 3_600_000).name)).toBe(true);
  // At the June solstice, noon in Greenwich: the Sun over 23° N, 0°.
  expect(pictureFor(Date.parse("2027-06-21T12:02:00Z")).name).toBe(
    "sun-n23-e000.avif",
  );
});
