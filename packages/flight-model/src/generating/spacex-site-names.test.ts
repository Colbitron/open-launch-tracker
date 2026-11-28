// The reader of SpaceX's launch site names refuses a table it could not
// look a name up in truthfully, saying what is wrong and where.

import { expect, test } from "vitest";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import sitesJson from "../../../../data/sites.json";
import { readSites } from "../plan/sites";
import { edited } from "../testing/flight-15";
import { expectRefusal } from "../testing/expect-refusal";
import { readSpaceXSiteNames } from "./spacex-site-names";

const sites = readSites(sitesJson);

test("reads the data folder's table, names exactly as written", () => {
  const { siteIds, notMapped } = readSpaceXSiteNames(siteNamesJson, sites);
  expect(siteIds.get("SLC-4E, California ")).toBe("slc-4e");
  expect(siteIds.has("SLC-4E, California  ")).toBe(false);
  expect(siteIds.get("Pad 1, Starbase")).toBe("starbase-pad-1");
  expect(notMapped.has("Starbase, Texas")).toBe(true);
});

test("reads the landing wordings that name a landing zone, exactly as written", () => {
  const { landingZoneWordings } = readSpaceXSiteNames(siteNamesJson, sites);
  expect(landingZoneWordings.get("1st stage lands at LZ-40")).toBe("lz-40");
  expect(landingZoneWordings.has("1st stage landing")).toBe(false);
});

test.each([
  {
    what: "a name listed twice",
    path: "names[1].spacexName",
    change: () => "SLC-40, Florida",
    problem: /"SLC-40, Florida" is listed twice/,
  },
  {
    what: "a name both mapped and not mapped",
    path: "notMapped[0].spacexName",
    change: () => "SLC-40, Florida",
    problem: /"SLC-40, Florida" is listed twice/,
  },
  {
    what: "a site id the sites do not have",
    path: "names[0].siteId",
    change: () => "slc-41",
    problem: /no site "slc-41" in the sites file/,
  },
  {
    what: "a landing wording listed twice",
    path: "landingZoneWordings[1].wording",
    change: () => "1st stage lands on Landing Zone 2",
    problem: /"1st stage lands on Landing Zone 2" is listed twice/,
  },
  {
    what: "a landing zone the sites do not have",
    path: "landingZoneWordings[0].siteId",
    change: () => "lz-9",
    problem: /no site "lz-9" in the sites file/,
  },
  {
    what: "a name not mapped without its reason",
    path: "notMapped[0].reason",
    change: () => undefined,
    problem: /is missing "reason"/,
    at: "notMapped[0]",
  },
])("refuses $what", ({ path, change, problem, at }) => {
  // Through JSON, as the file is read, so that a key left out is absent.
  const json: unknown = JSON.parse(
    JSON.stringify(edited(siteNamesJson, path, change)),
  );
  expectRefusal(
    () => readSpaceXSiteNames(json, sites),
    `spacexSiteNames.${at ?? path}`,
    problem,
  );
});
