// Which host and format each level of Earth's imagery is asked for.
import { describe, expect, test } from "vitest";
import {
  earthDataAddresses,
  earthTileAddress,
  imageryDataRoot,
} from "#lib/3d-view/earth-tiles.js";

const SITE = "/";
const DATA = "https://staging-data.openlaunchtracker.org/";

describe("earthTileAddress", () => {
  test("levels 0 to 3 come from the site as JPEG, levels 4 to 6 from the data host as AVIF, and nothing finer", () => {
    const asked = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (level) =>
        earthTileAddress("day", level, 1, 0, { site: SITE, data: DATA })?.url,
    );
    expect(asked).toEqual([
      "/imagery/blue-marble-2004-08/0/1/0.jpg",
      "/imagery/blue-marble-2004-08/1/1/0.jpg",
      "/imagery/blue-marble-2004-08/2/1/0.jpg",
      "/imagery/blue-marble-2004-08/3/1/0.jpg",
      `${DATA}imagery/blue-marble-2004-08-500m/4/1/0.avif`,
      `${DATA}imagery/blue-marble-2004-08-500m/5/1/0.avif`,
      `${DATA}imagery/blue-marble-2004-08-500m/6/1/0.avif`,
      undefined,
    ]);
    expect(
      earthTileAddress("night", 6, 127, 63, { site: SITE, data: DATA }),
    ).toEqual({
      host: "data",
      folder: "black-marble-2016-500m",
      url: `${DATA}imagery/black-marble-2016-500m/6/127/63.avif`,
    });
  });

  test("levels 4 to 6 are never asked of the site, not even with no data host", () => {
    for (const set of ["day", "night"] as const) {
      for (const level of [4, 5, 6]) {
        expect(
          earthTileAddress(set, level, 0, 0, { site: SITE, data: undefined }),
        ).toBeUndefined();
        expect(
          earthTileAddress(set, level, 0, 0, { site: SITE, data: DATA })?.host,
        ).toBe("data");
      }
    }
  });

  test("the data host is the published files' address only when it is another origin's", () => {
    const page = "https://staging.openlaunchtracker.org";
    expect(imageryDataRoot(DATA, page)).toBe(DATA);
    expect(imageryDataRoot("http://localhost:5271/", page)).toBe(
      "http://localhost:5271/",
    );
    expect(imageryDataRoot("/published/", page)).toBeUndefined();
    // An absolute address on the page's own origin is the site's host.
    expect(imageryDataRoot(`${page}/published/`, page)).toBeUndefined();
    expect(
      imageryDataRoot(
        "http://localhost:5271/published/",
        "http://localhost:5271",
      ),
    ).toBeUndefined();
    expect(earthDataAddresses(DATA)).toEqual({
      "blue-marble-2004-08-500m": `${DATA}imagery/blue-marble-2004-08-500m/`,
      "black-marble-2016-500m": `${DATA}imagery/black-marble-2016-500m/`,
    });
    expect(earthDataAddresses(undefined)).toEqual({
      "blue-marble-2004-08-500m": undefined,
      "black-marble-2016-500m": undefined,
    });
  });
});
