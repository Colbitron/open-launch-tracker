// The table of known orbits: its reader refuses what it could not use,
// saying where; its one row holds sl-10-42's orbit and gives sl-10-42's
// droneship; and a mission gets its family's default row, or none.

import { describe, expect, test } from "vitest";
import knownOrbitsJson from "../../../../data/known-orbits.json";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, SITES } from "../testing/flight-15";
import { DRONESHIP_POSITIONS, PLAN as SL_10_42 } from "../testing/sl-10-42";
import type { KnownOrbitRow, MissionForKnownOrbit } from "./known-orbits";
import {
  knownOrbitDroneship,
  knownOrbitFor,
  readKnownOrbits,
} from "./known-orbits";

const SEEDED_ID = "slc-40-starlink-group-10-droneship-northeast";

const read = (json: unknown) =>
  readKnownOrbits(json, SITES, DRONESHIP_POSITIONS);

function seededRow(): KnownOrbitRow {
  const row = read(knownOrbitsJson).get(SEEDED_ID);
  if (row === undefined) throw new Error(`No row "${SEEDED_ID}".`);
  return row;
}

function site(id: string) {
  const found = SITES.get(id);
  if (found === undefined) throw new Error(`No site "${id}".`);
  return found;
}

/** The table with the seeded row copied after it, with `changes`. */
function withSecondRow(
  json: unknown,
  changes: Readonly<Record<string, unknown>>,
): unknown {
  return edited(json, "rows", (rows) => {
    const [first] = rows as readonly Record<string, unknown>[];
    return [...(rows as readonly unknown[]), { ...first, ...changes }];
  });
}

const SOUTHEAST = {
  id: "second-row",
  directionFlown: "southeast",
  droneshipRowId: "slc-40-starlink-53-degree-shell-southeast",
};

describe("reading the table of known orbits", () => {
  test.each([
    {
      what: "an orbit with no source beside its numbers",
      json: edited(knownOrbitsJson, "rows[0].targetOrbit", (value) => {
        const rest = { ...(value as Record<string, unknown>) };
        delete rest.source;
        return rest;
      }),
      at: "rows[0].targetOrbit",
      problem: /is missing "source"/,
    },
    {
      what: "a mission record as a source without the record's own sources",
      json: edited(
        knownOrbitsJson,
        "rows[0].directionFlownSource.recordSources",
        () => [],
      ),
      at: "rows[0].directionFlownSource.recordSources",
      problem: /must give the record's own sources/,
    },
    {
      what: "a droneship row that does not exist",
      json: edited(knownOrbitsJson, "rows[0].droneshipRowId", () => "no-row"),
      at: "rows[0].droneshipRowId",
      problem: /no row "no-row" in the table of typical droneship positions/,
    },
    {
      what: "a droneship row for another pad",
      json: edited(
        knownOrbitsJson,
        "rows[0].droneshipRowId",
        () => "slc-4e-starlink-groups-4-6-7-southeast",
      ),
      at: "rows[0].droneshipRowId",
      problem: /names a row for missions from "slc-4e", not from "slc-40"/,
    },
    {
      what: "a droneship row for another direction",
      json: edited(
        knownOrbitsJson,
        "rows[0].droneshipRowId",
        () => "slc-40-starlink-53-degree-shell-southeast",
      ),
      at: "rows[0].droneshipRowId",
      problem: /names a row for missions flown southeast, not northeast/,
    },
    {
      what: "a second row for one pad, family, booster return and direction",
      json: withSecondRow(knownOrbitsJson, { id: "second-row" }),
      at: "rows[1]",
      problem: new RegExp(
        `same pad, family, booster return and direction flown as row "${SEEDED_ID}"`,
      ),
    },
    {
      what: "a second default for one pad, family and booster return",
      json: withSecondRow(knownOrbitsJson, SOUTHEAST),
      at: "rows[1].default",
      problem: new RegExp(`row "${SEEDED_ID}" is already the default`),
    },
    {
      what: "a direction flown that the orbit contradicts",
      json: edited(
        knownOrbitsJson,
        "rows[0].directionFlown",
        () => "northwest",
      ),
      at: "rows[0].directionFlown",
      problem:
        /does not fit the row: "northwest" heads west, but an orbit inclined 53.16° is prograde/,
    },
    {
      what: "an orbit kind other than insertion or early operations",
      json: edited(
        knownOrbitsJson,
        "rows[0].targetOrbit.orbitKind",
        () => "measured",
      ),
      at: "rows[0].targetOrbit.orbitKind",
      problem: /expected "insertion" or "early-operations"/,
    },
    {
      what: "an orbit no direct ascent from the pad reaches",
      json: edited(
        knownOrbitsJson,
        "rows[0].targetOrbit.inclinationDeg",
        () => 27,
      ),
      at: "rows[0].targetOrbit.inclinationDeg",
      problem:
        /no direct ascent from latitude 28.5619° reaches an orbit inclined 27°/,
    },
    {
      what: "a droneship row for a booster that does not land on one",
      json: edited(
        knownOrbitsJson,
        "rows[0].boosterReturn",
        () => "landing-zone",
      ),
      at: "rows[0].droneshipRowId",
      problem: /names a droneship, but the booster's return is "landing-zone"/,
    },
    {
      what: "a family's link pattern that would close the anchoring group",
      json: edited(knownOrbitsJson, "families[0].linkPattern", () => "a)|(b"),
      at: "families[0].linkPattern",
      problem: /is not a regular expression/,
    },
  ])("refuses $what", ({ json, at, problem }) => {
    expectRefusal(() => read(json), `knownOrbits.${at}`, problem);
  });
});

describe("the seeded row", () => {
  test("holds sl-10-42's target orbit, as an insertion orbit", () => {
    const row = seededRow();
    expect(row.targetOrbit).toEqual(SL_10_42.targetOrbit);
    expect(row.orbitKind).toBe("insertion");
  });

  test("gives the droneship position sl-10-42's record holds", () => {
    const end = SL_10_42.vehicles.find(
      ({ id }) => id === "booster",
    )?.plannedEnd;
    if (end?.kind !== "droneship") throw new Error("No droneship end.");
    expect(knownOrbitDroneship(seededRow())).toEqual({
      typicalPosition: end.typicalPosition,
      uncertainty: end.uncertainty,
      basis: end.basis,
    });
  });
});

describe("the row a mission gets", () => {
  const groupTen: MissionForKnownOrbit = {
    link: "sl-10-99",
    launchSite: site("slc-40"),
    boosterReturn: "droneship",
  };

  const like = (
    changes: Partial<MissionForKnownOrbit>,
  ): MissionForKnownOrbit => ({ ...groupTen, ...changes });

  test.each([
    {
      what: "a Group 10 mission from SLC-40, its booster on a droneship, gets the default row",
      json: knownOrbitsJson,
      mission: groupTen,
      expected: { kind: "row", rowIds: [SEEDED_ID] },
    },
    {
      what: "a mission from another pad gets none",
      json: knownOrbitsJson,
      mission: like({ launchSite: site("lc-39a") }),
      expected: { kind: "none", reason: "no-row", rowIds: [] },
    },
    {
      what: "a mission with another booster return gets none",
      json: knownOrbitsJson,
      mission: like({ boosterReturn: "landing-zone" }),
      expected: { kind: "none", reason: "no-row", rowIds: [] },
    },
    {
      what: "a link a family's pattern matches only in part gets none",
      json: edited(
        knownOrbitsJson,
        "families[0].linkPattern",
        () => "sl-10-1|sl-10-4",
      ),
      mission: like({ link: "xxsl-10-4" }),
      expected: { kind: "none", reason: "no-row", rowIds: [] },
    },
    {
      what: "a link two families' patterns match gets none",
      json: withSecondRow(
        edited(knownOrbitsJson, "families", (families) => [
          ...(families as readonly unknown[]),
          { id: "any-starlink-group", linkPattern: "sl-[0-9]+-[0-9]+" },
        ]),
        { id: "second-row", familyId: "any-starlink-group" },
      ),
      mission: groupTen,
      expected: {
        kind: "none",
        reason: "several-families",
        rowIds: [SEEDED_ID, "second-row"],
      },
    },
    {
      what: "a family with two rows and no default gives none",
      json: withSecondRow(
        edited(knownOrbitsJson, "rows[0].default", () => false),
        { ...SOUTHEAST, default: false },
      ),
      mission: groupTen,
      expected: {
        kind: "none",
        reason: "no-default",
        rowIds: [SEEDED_ID, "second-row"],
      },
    },
  ])("$what", ({ json, mission, expected }) => {
    const found = knownOrbitFor(read(json), mission);
    expect(
      found.kind === "row"
        ? { kind: "row", rowIds: [found.row.id] }
        : {
            kind: "none",
            reason: found.reason,
            rowIds: found.rows.map(({ id }) => id),
          },
    ).toEqual(expected);
  });
});
