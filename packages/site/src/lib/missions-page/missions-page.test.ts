import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import {
  findTerms,
  foldedForFinding,
} from "#lib/missions-page/find-by-name.js";
import {
  filtersFor,
  missionsShown,
  type MissionsShown,
} from "#lib/missions-page/missions-table.js";
import {
  acceptedDay,
  cappedSearch,
  DEFAULT_VIEW,
  MAX_SEARCH_LENGTH,
  NOT_LISTED,
  ownedAfter,
  queryForView,
  replacesStep,
  tZeroRange,
  viewFromQuery,
  withTZeroDay,
  type MissionsView,
} from "#lib/missions-page/missions-view.js";

// Invented missions, never the published ones. `listed` gives the rocket,
// launch site and whether reviewed; without it the entry is one written
// before the list carried them.
const mission = (
  missionId: string,
  name: string,
  lifecycleState: MissionListEntry["lifecycleState"],
  tZero: string | undefined,
  listed?: { rocket: string; site: string; reviewed: boolean },
): MissionListEntry => ({
  missionId,
  name,
  lifecycleState,
  missionFile: `missions/${missionId}/mission.json`,
  ...(tZero === undefined ? {} : { tZeroMs: Date.parse(tZero) }),
  ...(listed === undefined
    ? {}
    : {
        rocket: { name: listed.rocket },
        launchSite: { name: listed.site },
        reviewed: listed.reviewed,
      }),
});

const MISSIONS = [
  mission("next", "Crew-14 Mission", "Upcoming", "2026-12-04T12:00:00Z", {
    rocket: "Falcon 9",
    site: "Pad B",
    reviewed: false,
  }),
  mission("someday", "Beacon", "Upcoming", undefined, {
    rocket: "Falcon 9",
    site: "Pad A",
    reviewed: false,
  }),
  mission("telescope", "Telescope", "Active", "2026-08-30T11:00:00Z", {
    rocket: "Falcon Heavy",
    site: "Pad C",
    reviewed: true,
  }),
  mission("crew-13", "Crew-13 Mission", "Ended", "2026-10-01T15:00:00Z", {
    rocket: "Falcon 9",
    site: "Pad A",
    reviewed: false,
  }),
  mission("old", "Árbol", "Ended", "2026-03-01T00:00:00Z"),
  mission("older", "Zephyr", "Ended", "2025-12-31T23:00:00Z"),
  mission("flight", "Flight 15", "Ended", "2026-11-13T22:00:00Z", {
    rocket: "Starship",
    site: "Pad D",
    reviewed: true,
  }),
];

const english = new Intl.Collator("en", { numeric: true }).compare;
const view = (parts: Partial<MissionsView>): MissionsView => ({
  ...DEFAULT_VIEW,
  ...parts,
});
const groups = (shown: MissionsShown) =>
  shown.groups.map(({ kind, missions }) => [
    kind,
    missions.map(({ missionId }) => missionId),
  ]);
// Days start at midnight UTC here, so the test does not hang on the
// machine's own time zone.
const utcDays = (day: string) => Date.parse(`${day}T00:00:00Z`);

test("opens with Upcoming and Active on top, then Ended, each latest first", () => {
  const shown = missionsShown(MISSIONS, DEFAULT_VIEW, {}, english);
  expect(groups(shown)).toEqual([
    ["upcoming-and-active", ["someday", "next", "telescope"]],
    ["ended", ["flight", "crew-13", "old", "older"]],
  ]);
  expect([shown.total, shown.found]).toEqual([7, 7]);
});

test("sorts by a column within each group, with missions that do not list it last in either order", () => {
  const ascending = missionsShown(
    MISSIONS,
    view({ sort: "rocket", order: "ascending" }),
    {},
    english,
  );
  expect(groups(ascending)).toEqual([
    ["upcoming-and-active", ["someday", "next", "telescope"]],
    ["ended", ["crew-13", "flight", "old", "older"]],
  ]);
  const descending = missionsShown(
    MISSIONS,
    view({ sort: "rocket", order: "descending" }),
    {},
    english,
  );
  expect(groups(descending)).toEqual([
    ["upcoming-and-active", ["telescope", "someday", "next"]],
    ["ended", ["flight", "crew-13", "old", "older"]],
  ]);
  // Names in the viewer's collation: "Árbol" before "Crew-13".
  const byName = missionsShown(
    MISSIONS,
    view({ sort: "mission", order: "ascending", states: ["Ended"] }),
    {},
    english,
  );
  expect(groups(byName)).toEqual([
    ["ended", ["old", "crew-13", "flight", "older"]],
  ]);
});

test("filters by every part of the view, and counts each value against the rest of it", () => {
  const chosen = view({
    rockets: ["Falcon 9", NOT_LISTED],
    search: "crew",
    from: "2026-01-01",
    to: "2026-12-04",
  });
  const range = tZeroRange(chosen, utcDays);
  // "someday" has no T-zero, so no range holds it; "old" lists no rocket
  // and has no "crew" in its name.
  expect(groups(missionsShown(MISSIONS, chosen, range, english))).toEqual([
    ["upcoming-and-active", ["next"]],
    ["ended", ["crew-13"]],
  ]);

  const counted = filtersFor(
    MISSIONS,
    view({ rockets: ["Falcon 9"] }),
    {},
    english,
  );
  expect(counted.states).toEqual([
    { value: "Upcoming", count: 2 },
    { value: "Active", count: 0 },
    { value: "Ended", count: 1 },
  ]);
  // A filter's own choice does not narrow its counts, which add up to
  // every mission; those that list no rocket have a value of their own,
  // last.
  expect(counted.rockets).toEqual([
    { value: "Falcon 9", count: 3 },
    { value: "Falcon Heavy", count: 1 },
    { value: "Starship", count: 1 },
    { value: NOT_LISTED, count: 2 },
  ]);
  expect(counted.reviewed).toEqual([
    { value: "reviewed", count: 0 },
    { value: "not-reviewed", count: 3 },
    { value: "not-listed", count: 0 },
  ]);

  // A rocket a shared link names that no mission has can still be cleared.
  const unknown = filtersFor(
    MISSIONS,
    view({ rockets: ["Electron"] }),
    {},
    english,
  );
  expect(unknown.rockets.at(-2)).toEqual({ value: "Electron", count: 0 });
});

test("keeps the whole view in the address, one address for one view, and leaves the rest of the query alone", () => {
  const full = view({
    states: ["Upcoming", "Ended"],
    rockets: [NOT_LISTED, "Falcon 9"],
    launchSites: ["Space Launch Complex 40"],
    reviewed: ["not-listed"],
    from: "2026-01-01",
    to: "2026-06-30",
    search: "crew 1",
    sort: "launch-site",
    order: "descending",
  });
  const query = queryForView(full, new URLSearchParams("utm_source=feed&q=x"));
  expect(query.toString()).toBe(
    "q=crew+1&state=upcoming&state=ended&rocket=&rocket=Falcon+9&site=Space+Launch+Complex+40&from=2026-01-01&to=2026-06-30&reviewed=not-listed&sort=site&order=desc&utm_source=feed",
  );
  expect(viewFromQuery(query)).toEqual(full);

  // The same choices made in another order give the same address.
  expect(
    queryForView(
      view({
        states: ["Ended", "Upcoming"],
        rockets: ["Falcon 9", NOT_LISTED, "Falcon 9"],
        reviewed: ["not-listed", "reviewed"],
      }),
    ).toString(),
  ).toBe(
    queryForView(
      view({
        states: ["Upcoming", "Ended"],
        rockets: [NOT_LISTED, "Falcon 9"],
        reviewed: ["reviewed", "not-listed"],
      }),
    ).toString(),
  );

  // The default view is the bare address; a column's first order is left out.
  expect(queryForView(DEFAULT_VIEW).toString()).toBe("");
  expect(
    queryForView(view({ sort: "mission", order: "ascending" })).toString(),
  ).toBe("sort=mission");

  // What the page does not know is dropped, not guessed at.
  expect(
    viewFromQuery(
      new URLSearchParams(
        "state=Landed&state=active&state=active&from=2026-02-30&to=soon&sort=fun&order=up&reviewed=maybe",
      ),
    ),
  ).toEqual(view({ states: ["Active"] }));
});

test("takes only whole days from 1957 on in a range that does not end before it starts, and caps the name searched for without splitting a character", () => {
  // What a date field gives while a year is typed digit by digit, and a
  // year past four digits, are neither read nor written, and give nothing
  // to write.
  for (const day of [
    "0002-05-01",
    "0099-12-31",
    "1956-12-31",
    "20266-01-01",
    "2026-13-01",
  ]) {
    expect(acceptedDay(day)).toBeUndefined();
    expect(
      viewFromQuery(new URLSearchParams({ from: day })).from,
    ).toBeUndefined();
    expect(queryForView(view({ from: day })).toString()).toBe("");
    expect(
      withTZeroDay(view({ from: "2026-01-01" }), "from", day),
    ).toBeUndefined();
  }
  expect(acceptedDay("1957-01-01")).toBe("1957-01-01");
  expect(
    withTZeroDay(view({ to: "2026-06-30" }), "from", "2026-01-01"),
  ).toEqual(view({ from: "2026-01-01", to: "2026-06-30" }));
  // An emptied field clears its end.
  expect(withTZeroDay(view({ from: "2026-01-01" }), "from", "")).toEqual(
    DEFAULT_VIEW,
  );

  // A range that would end before it starts is not made, and one in an
  // address is written from its start alone.
  expect(
    withTZeroDay(view({ to: "2026-06-30" }), "from", "2026-07-01"),
  ).toBeUndefined();
  expect(
    withTZeroDay(view({ from: "2026-07-01" }), "to", "2026-06-30"),
  ).toBeUndefined();
  expect(
    withTZeroDay(view({ from: "2026-07-01" }), "to", "2026-07-01"),
  ).toEqual(view({ from: "2026-07-01", to: "2026-07-01" }));
  expect(
    queryForView(view({ from: "2026-07-01", to: "2026-06-30" })).toString(),
  ).toBe("from=2026-07-01");

  // 199 letters and a rocket, which takes two UTF-16 code units: the
  // rocket would be cut in half at 200, so it goes whole.
  const long = `${"a".repeat(MAX_SEARCH_LENGTH - 1)}🚀`;
  expect(cappedSearch(long)).toBe("a".repeat(MAX_SEARCH_LENGTH - 1));
  expect(cappedSearch(`${"a".repeat(MAX_SEARCH_LENGTH - 2)}🚀b`)).toBe(
    `${"a".repeat(MAX_SEARCH_LENGTH - 2)}🚀`,
  );
  // Written and read alike, so a shared link finds what its sender found.
  const written = queryForView(view({ search: `${long}tail` }));
  expect(viewFromQuery(written).search).toBe(cappedSearch(long));
});

test("an edit takes the place only of the step it wrote itself, and writing nothing claims no step", () => {
  const january = "/missions/?from=2026-01-01";
  // The first write of an edit is a step of its own; later ones of the same
  // edit, on the step it wrote, take its place.
  expect(replacesStep(undefined, "from", january)).toBe(false);
  const wrote = ownedAfter(undefined, "from", true, january);
  expect(replacesStep(wrote, "from", january)).toBe(true);
  expect(replacesStep(wrote, "to", january)).toBe(false);
  expect(replacesStep(wrote, "from", "/missions/?from=2026-01-02")).toBe(false);
  // A change that is no edit, such as a filter, ends it.
  expect(ownedAfter(wrote, undefined, true, "/missions/?state=ended")).toBe(
    undefined,
  );

  // Reached by back, January is no step the page wrote: retyping the same
  // month writes nothing and must not make it one, so February is a step
  // of its own and back still finds January.
  const afterNothing = ownedAfter(undefined, "from", false, january);
  expect(afterNothing).toBeUndefined();
  expect(replacesStep(afterNothing, "from", january)).toBe(false);
  // Writing nothing leaves what the page owned as it was.
  expect(ownedAfter(wrote, "from", false, january)).toBe(wrote);
});

test("finds a mission by every word typed, whatever its accents, apostrophes and case", () => {
  const matches = (name: string, typed: string) =>
    findTerms(typed).every((term) => foldedForFinding(name).includes(term));
  expect(findTerms("  rover   12 ")).toEqual(["rover", "12"]);
  expect(matches("Rover-12 Mission", "  rover   12 ")).toBe(true);
  expect(matches("Rover-9 Mission", "rover 12")).toBe(false);
  expect(matches("LMA’s Relay 2", "lma's")).toBe(true);
  expect(matches("Satélite Uno", "SATELITE")).toBe(true);
});
