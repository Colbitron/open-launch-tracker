// Outcomes from Launch Library 2: the rule, the cases it reports instead of
// settling, and a hand outcome holding over one from Launch Library 2.
// Every launch here is a small fragment invented for the test, in the shape
// of Launch Library 2's launches, with only the fields the rule reads, but
// two: Flight 15's, with the values Launch Library 2 gave, and its excerpt
// saved in the repository. The landing locations are the repository's
// table of them.

import { describe, expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import landingLocationsJson from "../../../../data/launch-library-2-landing-locations.json";
import flight15Excerpt from "../../../../data/snapshots/launch-library-2/starship-flight-15/launches-detailed-excerpt.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import sitesJson from "../../../../data/sites.json";
import { readEventCatalog } from "../plan/event-catalog";
import type { PlannedEndPoint, PlannedVehicle } from "../plan/mission-plan";
import { readSites } from "../plan/sites";
import { applyOverlay } from "./apply-overlay";
import { assembleMissionRecord } from "./assemble-mission-record";
import { readEventWordings } from "./event-wordings";
import { generateEvents } from "./generate-events";
import { readLaunchLibrary2LandingLocations } from "./launch-library-2-landing-locations";
import {
  addLaunchLibrary2Outcomes,
  launchLibrary2Outcomes,
} from "./launch-library-2-outcomes";
import { readMissionOverlay } from "./mission-overlay";
import type { PlannedReturn } from "./planned-return";
import { readSpaceXSiteNames } from "./spacex-site-names";

const eventCatalog = readEventCatalog(eventNamesJson);
const sites = readSites(sitesJson);
const landingLocations = readLaunchLibrary2LandingLocations(
  landingLocationsJson,
  sites,
);

const SUCCESS = { id: 3, name: "Launch Successful" };

function site(id: string) {
  const found = sites.get(id);
  if (found === undefined) throw new Error(`no site ${id}`);
  return found;
}
const atSite = (id: string, event = "landing"): PlannedEndPoint => ({
  kind: "fixed-site",
  site: site(id),
  event,
});
const DRONESHIP: PlannedEndPoint = {
  kind: "droneship",
  event: "landing",
  typicalPosition: { latitudeRad: 0.57, longitudeRad: -1.32, altitudeM: 0 },
  uncertainty: { kind: "radius", radiusM: 75000 },
  basis: "published",
};
const ORBIT: PlannedEndPoint = { kind: "orbit", event: "deployment" };
/** Planned returns from SpaceX's return site, as a generated record's booster has them. */
const DRONESHIP_RETURN: PlannedReturn = { kind: "droneship" };
const LZ_40_RETURN: PlannedReturn = {
  kind: "landing-zone",
  site: site("lz-40"),
};
const NO_LANDING: PlannedReturn = { kind: "no-landing" };
const SPLASHDOWN: PlannedReturn = { kind: "splashdown" };

const landing = (
  attempt: boolean | null,
  success: boolean | null,
  location?: readonly [number, string],
) => ({
  attempt,
  success,
  landing_location:
    location === undefined ? null : { id: location[0], name: location[1] },
});
const LZ_40 = [62, "Landing Zone 40"] as const;
const LZ_2 = [5, "Landing Zone 2"] as const;
const OLM_B = [53, "Orbital Launch Mount B"] as const;
const ASOG = [17, "A Shortfall of Gravitas"] as const;
const JRTI = [3, "Just Read the Instructions"] as const;
const GULF = [16, "Gulf of Mexico"] as const;

/** A launch with one launcher stage of each type given, and spacecraft stages. */
const launch = (
  coreLanding: unknown,
  {
    status = SUCCESS,
    spacecraft = null,
  }: { status?: unknown; spacecraft?: unknown } = {},
) => ({
  id: "invented-launch",
  status,
  rocket: {
    launcher_stage: [{ type: "Core", landing: coreLanding }],
    spacecraft_stage: spacecraft,
  },
});

const falcon9 = (end?: PlannedEndPoint, place?: PlannedReturn) => ({
  rocket: "Falcon 9",
  vehicles: [
    {
      id: "booster",
      kind: "booster",
      ...(end === undefined ? {} : { plannedEnd: end }),
    },
    { id: "upper-stage", kind: "upper-stage", plannedEnd: ORBIT },
  ] satisfies PlannedVehicle[],
  plannedReturns: new Map(place === undefined ? [] : [["booster", place]]),
  heldByHand: new Set<string>(),
});
const starship = (
  boosterEnd?: PlannedEndPoint,
  shipEnd?: PlannedEndPoint,
  boosterReturn?: PlannedReturn,
) => ({
  rocket: "Starship",
  vehicles: [
    {
      id: "booster",
      kind: "booster",
      ...(boosterEnd === undefined ? {} : { plannedEnd: boosterEnd }),
    },
    {
      id: "ship",
      kind: "ship",
      ...(shipEnd === undefined ? {} : { plannedEnd: shipEnd }),
    },
  ] satisfies PlannedVehicle[],
  plannedReturns: new Map<string, PlannedReturn>(
    boosterReturn === undefined ? [] : [["booster", boosterReturn]],
  ),
  heldByHand: new Set<string>(),
});

describe("the rule: landing attempted and successful at the planned place is as planned, elsewhere not as planned, not successful lost", () => {
  test.each([
    {
      case: "a landing at the planned landing zone",
      mission: falcon9(atSite("lz-40")),
      launches: [launch(landing(true, true, LZ_40))],
      outcomes: [["booster", "as-planned"]],
    },
    {
      case: "a landing elsewhere than the planned landing zone: another one, a droneship or an area of ocean",
      mission: falcon9(atSite("lz-40")),
      launches: [LZ_2, ASOG, GULF].map((place) =>
        launch(landing(true, true, place)),
      ),
      outcomes: [["booster", "not-as-planned"]],
    },
    {
      case: "a landing at a landing zone, where a droneship was planned",
      mission: falcon9(DRONESHIP),
      launches: [launch(landing(true, true, LZ_2))],
      outcomes: [["booster", "not-as-planned"]],
    },
    {
      // Any droneship counts, where SpaceX says only "Droneship".
      case: "a landing on any droneship, where SpaceX's return site plans a droneship, for people only",
      mission: falcon9(undefined, DRONESHIP_RETURN),
      launches: [ASOG, JRTI].map((place) => launch(landing(true, true, place))),
      outcomes: [["booster", "as-planned"]],
      forPeopleOnly: true,
    },
    {
      case: "a landing at the landing zone SpaceX's return site plans, for people only",
      mission: falcon9(undefined, LZ_40_RETURN),
      launches: [launch(landing(true, true, LZ_40))],
      outcomes: [["booster", "as-planned"]],
      forPeopleOnly: true,
    },
    {
      case: "a landing on a droneship, where SpaceX's return site plans a landing zone",
      mission: falcon9(undefined, LZ_40_RETURN),
      launches: [launch(landing(true, true, ASOG))],
      outcomes: [["booster", "not-as-planned"]],
    },
    {
      // "Expended", with a landing burn, is a splashdown at sea.
      case: "a landing at sea, in any area of ocean, where SpaceX's return site plans a splashdown, for people only",
      mission: starship(undefined, undefined, SPLASHDOWN),
      launches: [GULF, [6, "Atlantic Ocean"] as const].map((place) =>
        launch(landing(true, true, place)),
      ),
      outcomes: [["booster", "as-planned"]],
      forPeopleOnly: true,
    },
    {
      case: "a landing on a droneship, where SpaceX's return site plans a splashdown",
      mission: starship(undefined, undefined, SPLASHDOWN),
      launches: [launch(landing(true, true, ASOG))],
      outcomes: [["booster", "not-as-planned"]],
    },
    {
      // Starship Flights 12 and 13.
      case: "a landing attempted and not successful, where SpaceX's return site plans a splashdown",
      mission: starship(undefined, undefined, SPLASHDOWN),
      launches: [launch(landing(true, false, GULF))],
      outcomes: [["booster", "lost"]],
    },
    {
      case: "a planned end point by hand wins over the planned return from SpaceX's return site",
      mission: falcon9(atSite("lz-40"), DRONESHIP_RETURN),
      launches: [launch(landing(true, true, ASOG))],
      outcomes: [["booster", "not-as-planned"]],
    },
    {
      case: "a landing attempted and not successful, at the planned place or elsewhere",
      mission: falcon9(atSite("lz-40")),
      launches: [LZ_40, GULF].map((place) =>
        launch(landing(true, false, place)),
      ),
      outcomes: [["booster", "lost"]],
    },
    {
      case: "a landing attempted and not successful, for a vehicle with no planned end point",
      mission: starship(),
      launches: [launch(landing(true, false, GULF))],
      outcomes: [["booster", "lost"]],
    },
    {
      // Starship Flight 15's landings with the values Launch Library 2's
      // backfill of 2026-11-15 gives them, for launch
      // 0f867f0c-5422-4d44-93b8-d7faaae7019b: status 3, "Launch
      // Successful"; the booster's landing "attempt":true,
      // "success":false, the ship's "attempt":true, "success":true, each at
      // "landing_location":{"id":53,"name":"Orbital Launch Mount B". Only
      // the fields the rule reads are here. Its record says the booster
      // was lost. Orbital Launch Mount B is a default location, given for
      // the booster too, which ended in the Gulf, so the ship's landing
      // there is not read as its planned catch, though it was caught.
      case: "Flight 15's landings, as the backfill gives them",
      mission: starship(
        atSite("starbase-pad-2", "catch"),
        atSite("starbase-pad-2", "catch"),
      ),
      launches: [
        launch(landing(true, false, OLM_B), {
          spacecraft: [{ landing: landing(true, true, OLM_B) }],
        }),
      ],
      outcomes: [["booster", "lost"]],
      alsoReported: ["landing-place-not-matched"],
    },
    {
      case: "a booster expended, with no landing planned or attempted",
      mission: falcon9(),
      launches: [launch(landing(false, null, [6, "Atlantic Ocean"]))],
      outcomes: [],
    },
  ])(
    "$case",
    ({
      mission,
      launches,
      outcomes: expected,
      alsoReported = [],
      forPeopleOnly = false,
    }) => {
      for (const json of launches) {
        const { outcomes, reports } = launchLibrary2Outcomes(
          json,
          mission,
          landingLocations,
        );
        expect(
          outcomes.map(({ vehicleId, kind }) => [vehicleId, kind]),
        ).toEqual(expected);
        // Lost and not as planned are reported, as published only with a
        // hand correction; nothing else is, but what a row names.
        expect(reports.map(({ code }) => code).toSorted()).toEqual(
          [
            ...expected
              .filter(([, kind]) => kind !== "as-planned")
              .map(() => "outcome-needs-a-hand-correction"),
            ...alsoReported,
          ].toSorted(),
        );
        for (const { kind, entry } of outcomes) {
          const published = kind === "as-planned" && !forPeopleOnly;
          expect(entry).toMatchObject({
            outcomeKind: kind,
            ...(published
              ? { plannedEndReached: { reportedBy: "launch-library-2" } }
              : {
                  sources: [
                    {
                      source:
                        "https://ll.thespacedevs.com/2.3.0/launches/invented-launch/",
                    },
                  ],
                }),
          });
          expect(Object.hasOwn(entry, "plannedEndReached")).toBe(published);
          expect(Object.hasOwn(entry, "notPublished")).toBe(!published);
        }
      }
    },
  );
});

describe("what the rule cannot settle is reported, and no outcome is given", () => {
  test.each([
    {
      case: "a landing successful in a launch whose status is a failure",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(true, true, LZ_40), {
        status: { id: 4, name: "Launch Failure" },
      }),
      codes: [
        "launch-failure-names-no-vehicle",
        "landing-succeeded-in-a-failed-launch",
      ],
    },
    {
      case: "a launch whose status is not final",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(true, true, LZ_40), {
        status: { id: 1, name: "Go for Launch" },
      }),
      codes: ["launch-not-final"],
    },
    {
      case: "a location the table does not list",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(true, true, [12, "Unknown"])),
      codes: ["landing-place-not-matched"],
    },
    {
      // The must-fix case: Launch Library 2 gives Orbital Launch Mount B as a
      // default, also for a vehicle that came down in the ocean, so a
      // landing "successful" there is never read as a catch at Pad 2.
      case: "a catch planned at Pad 2, and a landing successful at Orbital Launch Mount B, a default location",
      mission: starship(atSite("starbase-pad-2", "catch")),
      launch: launch(landing(true, true, OLM_B)),
      codes: ["landing-place-not-matched"],
    },
    {
      case: "a location given with no id, as the repository's excerpt gives it",
      mission: falcon9(atSite("lz-40")),
      launch: launch({
        attempt: true,
        success: true,
        landing_location: { name: "Landing Zone 40" },
      }),
      codes: ["landing-place-not-matched"],
    },
    {
      // data/snapshots/launch-library-2/starship-flight-15/: its status is
      // 9, "Payload Deployed", and it was saved before the ship's return.
      case: "Flight 15's saved excerpt, as saved",
      mission: starship(
        atSite("starbase-pad-2", "catch"),
        atSite("starbase-pad-2", "catch"),
      ),
      launch: flight15Excerpt.results[0],
      codes: ["launch-not-final"],
    },
    {
      case: "a location listed under another name",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(true, true, [62, "Landing Zone Forty"])),
      codes: ["landing-place-not-matched"],
    },
    {
      // The rule that any droneship counts is for SpaceX's "Droneship",
      // not for a planned end point given by hand.
      case: "a landing on a droneship, where a planned end point by hand is a droneship naming no ship",
      mission: falcon9(DRONESHIP),
      launch: launch(landing(true, true, ASOG)),
      codes: ["landing-place-needs-a-judgment"],
    },
    {
      case: "a landing at Orbital Launch Mount B, a default location, where SpaceX's return site plans a droneship",
      mission: falcon9(undefined, DRONESHIP_RETURN),
      launch: launch(landing(true, true, OLM_B)),
      codes: ["landing-place-not-matched"],
    },
    {
      case: "a landing planned and not attempted",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(false, null, LZ_40)),
      codes: ["planned-landing-not-attempted"],
    },
    {
      case: "a landing attempted by a vehicle planned to end on its orbit",
      mission: starship(undefined, ORBIT),
      launch: launch(null, {
        spacecraft: [{ landing: landing(true, true, [32, "Indian Ocean"]) }],
      }),
      codes: ["landing-not-planned"],
    },
    {
      case: "a landing attempted, where SpaceX's return site plans no landing",
      mission: falcon9(undefined, NO_LANDING),
      launch: launch(landing(true, true, [6, "Atlantic Ocean"])),
      codes: ["landing-not-planned"],
    },
    {
      case: "a landing successful, for a vehicle with no planned end point",
      mission: falcon9(),
      launch: launch(landing(true, true, ASOG)),
      codes: ["no-planned-end-point"],
    },
    {
      case: "a landing whose success is not given",
      mission: falcon9(atSite("lz-40")),
      launch: launch(landing(true, null, LZ_40)),
      codes: ["landing-success-not-given"],
    },
    {
      case: "Falcon Heavy's two side boosters, which nothing tells apart",
      mission: {
        rocket: "Falcon Heavy",
        vehicles: [
          { id: "side-booster-1", kind: "booster", plannedEnd: atSite("lz-1") },
          { id: "side-booster-2", kind: "booster", plannedEnd: atSite("lz-2") },
          { id: "center-core", kind: "booster" },
        ] satisfies PlannedVehicle[],
        plannedReturns: new Map<string, PlannedReturn>(),
        heldByHand: new Set<string>(),
      },
      launch: {
        id: "invented-launch",
        status: SUCCESS,
        rocket: {
          launcher_stage: [
            {
              type: "Strap-On Booster",
              landing: landing(true, true, [4, "Landing Zone 1"]),
            },
            { type: "Strap-On Booster", landing: landing(true, true, LZ_2) },
          ],
        },
      },
      codes: ["stage-not-matched", "stage-not-matched"],
    },
    {
      case: "two first stages for a Falcon 9",
      mission: falcon9(atSite("lz-40")),
      launch: {
        id: "invented-launch",
        status: SUCCESS,
        rocket: {
          launcher_stage: [
            { type: "Core", landing: landing(true, true, LZ_40) },
            { type: "Core", landing: landing(true, true, LZ_2) },
          ],
        },
      },
      codes: ["stage-not-matched", "stage-not-matched"],
    },
    {
      case: "a launch that cannot be read",
      mission: falcon9(atSite("lz-40")),
      launch: { id: "invented-launch", rocket: {} },
      codes: ["launch-not-read"],
    },
  ])("$case", ({ mission, launch: json, codes }) => {
    const { outcomes, reports } = launchLibrary2Outcomes(
      json,
      mission,
      landingLocations,
    );
    expect(outcomes).toEqual([]);
    expect(reports.map(({ code }) => code)).toEqual(codes);
    expect(reports.every(({ severity }) => severity === "note")).toBe(true);
  });
});

test("a hand outcome in the overlay holds over Launch Library 2's, and without one Launch Library 2's is read as its report, against the planned return from SpaceX's return site where no planned end point is given", () => {
  const wordings = readEventWordings(eventNamesJson, eventCatalog);
  const assembled = assembleMissionRecord(
    {
      link: "sl-99-2",
      listEntry: {
        title: "Starlink Mission",
        vehicle: "Falcon 9",
        launchSite: "SLC-40, Florida",
        returnSite: "Landing Zone",
        missionStatus: "final",
      },
      events: generateEvents(
        {
          rocket: "Falcon 9",
          timelines: {
            preLaunchTimeline: [
              { id: 1, time: "00:00:00", description: "Falcon 9 liftoff" },
            ],
            postLaunchTimeline: [
              {
                id: 2,
                time: "00:02:30",
                description: "1st stage main engine cutoff (MECO)",
              },
              {
                id: 3,
                time: "00:02:34",
                description: "1st and 2nd stages separate",
              },
              {
                id: 4,
                time: "00:02:40",
                description: "2nd stage engine starts (SES-1)",
              },
              {
                id: 5,
                time: "00:07:30",
                description: "1st stage lands at LZ-40",
              },
              {
                id: 6,
                time: "00:08:40",
                description: "2nd stage engine cutoff (SECO-1)",
              },
              {
                id: 7,
                time: "00:59:00",
                description: "Starlink satellites deploy",
              },
            ],
          },
        },
        { eventCatalog, wordings },
      ),
      tZero: {
        utc: "2030-01-02T03:04:05Z",
        precision: "minute",
        source: "https://ll.thespacedevs.com/2.3.0/launches/invented-launch/",
        sourceField: "net",
      },
      repeatedTitles: new Map(),
    },
    {
      eventCatalog,
      sites,
      siteNames: readSpaceXSiteNames(siteNamesJson, sites),
    },
  );
  if (assembled.refused) throw new Error(JSON.stringify(assembled.reports));
  const INVENTED = "https://example.com/invented-report";
  const plannedEnds = [
    // A planned end point needs the launch direction and target orbit.
    {
      kind: "launch-direction",
      launchDirection: {
        direction: "northeast",
        azimuthInertialDeg: 43,
        azimuthGroundRelativeDeg: 40.5,
        source: INVENTED,
      },
      replaces: null,
      source: INVENTED,
    },
    {
      kind: "target-orbit",
      targetOrbit: {
        perigeeAltitudeM: 279000,
        apogeeAltitudeM: 279000,
        inclinationDeg: 53.16,
        source: INVENTED,
      },
      replaces: null,
      source: INVENTED,
    },
    {
      kind: "planned-end-point",
      vehicleId: "booster",
      plannedEndPoint: {
        kind: "fixed-site",
        siteId: "lz-40",
        event: "landing",
      },
      replaces: null,
      source: INVENTED,
    },
  ];
  const handOutcome = {
    kind: "outcome",
    outcome: {
      vehicleId: "booster",
      plannedEndReached: {
        event: "landing",
        sources: [{ source: INVENTED, quote: "the booster landed at LZ-40" }],
      },
    },
    replaces: null,
    source: INVENTED,
  };
  const withOutcomes = (items: readonly unknown[]) => {
    const overlaid = applyOverlay(
      assembled.record,
      readMissionOverlay({ missionId: "sl-99-2", items }),
      { eventCatalog, sites },
    );
    if (overlaid.refused) throw new Error(JSON.stringify(overlaid.reports));
    const added = addLaunchLibrary2Outcomes(
      overlaid,
      launch(landing(true, true, LZ_40)),
      { eventCatalog, sites, landingLocations },
    );
    if (added.refused) throw new Error(JSON.stringify(added.reports));
    return added;
  };

  // Without a hand outcome, Launch Library 2's is laid in, and read as its.
  const fromLaunchLibrary2 = withOutcomes(plannedEnds);
  expect(fromLaunchLibrary2.given).toEqual([
    { vehicleId: "booster", kind: "as-planned" },
  ]);
  expect(fromLaunchLibrary2.display.plannedEndsReached.get("booster")).toEqual({
    event: "landing",
    reportedBy: "launch-library-2",
  });

  // With one, the hand outcome holds, alone, and the other is reported.
  const byHand = withOutcomes([...plannedEnds, handOutcome]);
  expect(byHand.given).toEqual([]);
  expect(byHand.reports.map(({ code }) => code)).toEqual([
    "outcome-held-by-hand",
  ]);
  expect(byHand.display.plannedEndsReached.get("booster")).toEqual({
    event: "landing",
    reportedBy: "hand-entered-report",
  });
  expect((byHand.record.flown as { outcomes: unknown[] }).outcomes).toEqual([
    { ...handOutcome.outcome, byHand: { source: INVENTED } },
  ]);

  // With no planned end point, the booster's planned return, from SpaceX's
  // "Landing Zone" and the landing's "1st stage lands at LZ-40", is judged
  // against: as planned, for people only, so nothing published reads it.
  expect(assembled.record.vehicles[0]?.plannedReturn).toMatchObject({
    kind: "landing-zone",
    siteId: "lz-40",
  });
  const fromThePlace = addLaunchLibrary2Outcomes(
    assembled,
    launch(landing(true, true, LZ_40)),
    { eventCatalog, sites, landingLocations },
  );
  if (fromThePlace.refused) throw new Error("refused");
  expect(fromThePlace.given).toEqual([
    { vehicleId: "booster", kind: "as-planned" },
  ]);
  expect(fromThePlace.display.plannedEndsReached.size).toBe(0);

  // A splashdown read from the record, as a Starship's "Expended" booster
  // has it, is judged against an area of ocean.
  const withPlannedReturn = (plannedReturn: unknown) =>
    addLaunchLibrary2Outcomes(
      {
        record: {
          ...assembled.record,
          vehicles: assembled.record.vehicles.map((vehicle) =>
            vehicle.id === "booster" ? { ...vehicle, plannedReturn } : vehicle,
          ),
        } as typeof assembled.record,
        plan: assembled.plan,
      },
      launch(landing(true, true, GULF)),
      { eventCatalog, sites, landingLocations },
    );
  const splashdown = withPlannedReturn({ kind: "splashdown" });
  if (splashdown.refused) throw new Error("refused");
  expect(splashdown.given).toEqual([
    { vehicleId: "booster", kind: "as-planned" },
  ]);

  // A planned return not in its form is reported, and not read.
  const unread = addLaunchLibrary2Outcomes(
    {
      record: {
        ...assembled.record,
        vehicles: assembled.record.vehicles.map((vehicle) =>
          vehicle.id === "booster"
            ? {
                ...vehicle,
                plannedReturn: { kind: "landing-zone", siteId: "lz-9" },
              }
            : vehicle,
        ),
      } as typeof assembled.record,
      plan: assembled.plan,
    },
    launch(landing(true, true, LZ_40)),
    { eventCatalog, sites, landingLocations },
  );
  expect(unread.reports.map(({ code }) => code)).toEqual([
    "planned-return-not-read",
    "no-planned-end-point",
  ]);
});
