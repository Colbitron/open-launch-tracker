// Generating a mission's events from SpaceX's timelines. Flight 15's saved
// mission detail must give its hand-written record's events exactly; the
// rules that report are each shown once on an invented timeline, read
// through an invented mapping, so that no real mission but Flight 15 is
// copied here. The wordings the neighbor checks name are the ones
// data/README.md names.

import { describe, expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import missionRecordJson from "../../../../data/missions/starship-flight-15.json";
import missionDetailJson from "../../../../data/snapshots/spacex/starship-flight-15/mission-detail.json";
import missionListEntryJson from "../../../../data/snapshots/spacex/starship-flight-15/mission-list-entry.json";
import type { EventCatalog } from "../plan/event-catalog";
import { readEventCatalog } from "../plan/event-catalog";
import { readEventWordings } from "./event-wordings";
import type { GeneratedEvents } from "./generate-events";
import { generateEvents } from "./generate-events";
import { readLaunchLibrary2TimelineTypes } from "./launch-library-2-timeline";
import type { ReportCode } from "./reports";
import { REPORT_SEVERITIES } from "./reports";
import { readSpaceXTime } from "./spacex-time";
import type { SpaceXTimelineEntry, TimelineName } from "./timelines";

const eventCatalog = readEventCatalog(eventNamesJson);

test("Starship Flight 15's saved mission detail gives its record's vehicles and events exactly", () => {
  const generated = generateEvents(
    {
      rocket: missionListEntryJson.vehicle,
      timelines: {
        preLaunchTimeline: missionDetailJson.preLaunchTimeline.timelineEntries,
        postLaunchTimeline:
          missionDetailJson.postLaunchTimeline.timelineEntries,
      },
    },
    {
      eventCatalog,
      wordings: readEventWordings(eventNamesJson, eventCatalog),
    },
  );

  expect(generated.reports).toEqual([]);
  expect(generated.vehicles).toEqual(
    missionRecordJson.vehicles.map(({ id, kind }) => ({ id, kind })),
  );
  expect(
    generated.events.map(
      ({ name, missionClockSeconds, vehicleIds, source, basis }) => ({
        name,
        missionClockSeconds,
        vehicleIds,
        ...source,
        basis,
      }),
    ),
  ).toEqual(
    missionRecordJson.events.map(
      ({
        name,
        missionClockSeconds,
        vehicleIds,
        timeline,
        entryId,
        wording,
        spacexTime,
      }) => ({
        name,
        missionClockSeconds,
        vehicleIds,
        timeline,
        entryId,
        wording,
        spacexTime,
        basis: "exact",
      }),
    ),
  );
  expect(
    generated.ignored.map(({ timeline, entryId, wording, spacexTime }) => ({
      timeline,
      entryId,
      wording,
      spacexTime,
    })),
  ).toEqual(
    missionRecordJson.ignoredTimelineEntries.map(
      ({ timeline, entryId, wording, spacexTime }) => ({
        timeline,
        entryId,
        wording,
        spacexTime,
      }),
    ),
  );
});

describe("each rule that reports, on an invented timeline", () => {
  // An invented mapping onto the real canonical events. The rideshare
  // wording gives the deployment pattern its outcome.
  const wordings = readEventWordings(
    {
      wordings: [
        ["Rocket leaves the pad", "liftoff", ["booster", "upper-stage"]],
        ["Ship and booster leave the pad", "liftoff", ["booster", "ship"]],
        ["Peak pressure", "max-q", ["booster", "upper-stage"]],
        ["Greatest stress", "max-q", ["booster", "upper-stage"]],
        ["Stages part", "stage-separation", ["booster", "upper-stage"]],
        ["Stages come apart", "stage-separation", ["booster", "upper-stage"]],
        ["Side boosters part", "side-booster-separation", ["booster"]],
        ["Hot stage", "hot-staging", ["booster", "ship"]],
        [
          "Upper engine lights (SES-1)",
          "second-engine-start-1",
          ["upper-stage"],
        ],
        [
          "Upper engine off (SECO-1)",
          "second-engine-cutoff-1",
          ["upper-stage"],
        ],
        [
          "Upper engine lights (SES-2)",
          "second-engine-start-2",
          ["upper-stage"],
        ],
        [
          "Upper engine off (SECO-2)",
          "second-engine-cutoff-2",
          ["upper-stage"],
        ],
        ["2nd stage engine starts", "second-engine-start-1", ["upper-stage"]],
        ["Boostback burn", "boostback-burn-start", ["booster"]],
        ["Boostback over", "boostback-burn-end", ["booster"]],
        ["Booster touches down", "landing", ["booster"]],
        ["Ship comes in", "entry", ["ship"]],
        ["Landing burn start", "landing-burn-start", ["ship"]],
        ["Landing flip", "landing-flip", ["ship"]],
        ["Tower holds ship", "catch", ["ship"]],
        [
          "Constellation released",
          "deployment",
          ["upper-stage", "payload-batch"],
        ],
        [
          "Gizmo-1 deploys, manifested by Acme",
          "deployment",
          ["upper-stage", "payload"],
        ],
        ["Capsule on its own power", "internal-power-transition", ["payload"]],
      ]
        .map(([wording, event, vehicleKinds]) => ({
          wording,
          event,
          vehicleKinds,
        }))
        .concat([
          { wording: "That's all", ignored: "a closing line" },
        ] as never),
    },
    eventCatalog,
  );

  // An invented mapping of Launch Library 2's timeline types, with
  // invented ids and abbrevs, onto the real canonical events.
  const launchLibrary2TimelineTypes = readLaunchLibrary2TimelineTypes(
    {
      rockets: ["Falcon 9"],
      types: (
        [
          [901, "Away", "liftoff", ["booster", "upper-stage"]],
          [902, "Apart", "stage-separation", ["booster", "upper-stage"]],
          [903, "Light 1", "second-engine-start-1", ["upper-stage"]],
          [904, "Off 1", "second-engine-cutoff-1", ["upper-stage"]],
          [905, "Down", "landing", ["booster"]],
          [906, "Released", "deployment", ["upper-stage", "payload-batch"]],
        ] as const
      ).map(([id, abbrev, event, vehicleKinds]) => ({
        id,
        abbrev,
        event,
        vehicleKinds,
        reasoning: "Invented for the test.",
        evidence: {
          source: "https://example.invalid/",
          quote: `"type":{"id":${String(id)},"abbrev":${JSON.stringify(abbrev)}`,
        },
      })),
    },
    eventCatalog,
  );
  /** An invented Launch Library 2 launch with a timeline of those types. */
  const launch = (
    timeline: readonly (readonly [number, string, string])[],
  ): unknown => ({
    id: "invented-launch",
    timeline: timeline.map(([id, abbrev, relativeTime]) => ({
      type: { id, abbrev, description: "Invented." },
      relative_time: relativeTime,
    })),
  });
  const launchLibrary2Timeline = [
    [901, "Away", "P0D"],
    [902, "Apart", "PT2M30S"],
    [903, "Light 1", "PT2M40S"],
    [904, "Off 1", "PT8M30S"],
    [905, "Down", "PT8M40S"],
    [906, "Released", "PT1H"],
  ] as const;

  type Entry = readonly [string, string];
  const falcon9 = {
    pre: [["Rocket leaves the pad", "00:00:00"]],
    post: [
      ["PEAK PRESSURE.\t", "00:01:00"],
      ["Stages part", "00:02:30"],
      ["Upper engine lights (SES-1)", "00:02:40"],
      ["Upper engine off (SECO-1)", "00:08:30"],
      ["Booster touches down", "00:08:40"],
      ["Constellation released", "01:00:00"],
      ["That's all", "01:00:00"],
    ],
  } as const;
  const starship = {
    pre: [],
    post: [
      ["Ship and booster leave the pad", "00:00:00"],
      ["Hot stage", "00:02:20"],
      ["Ship comes in", "01:00:00"],
      ["Landing burn start", "01:10:00"],
      ["Landing flip", "01:10:02"],
      ["Tower holds ship", "01:10:20"],
    ],
  } as const;

  function run(
    rocket: string,
    pre: readonly Entry[] | null,
    post: readonly Entry[] | null,
    catalog: EventCatalog = eventCatalog,
    hasTZero = false,
    launchLibrary2Launch?: unknown,
  ): GeneratedEvents {
    let id = 0;
    const entries = (list: readonly Entry[] | null) =>
      list?.map(([description, time]): SpaceXTimelineEntry => ({
        id: ++id,
        time,
        description,
      })) ?? null;
    return generateEvents(
      {
        rocket,
        timelines: {
          preLaunchTimeline: entries(pre),
          postLaunchTimeline: entries(post),
        },
        hasTZero,
        ...(launchLibrary2Launch === undefined ? {} : { launchLibrary2Launch }),
      },
      { eventCatalog: catalog, wordings, launchLibrary2TimelineTypes },
    );
  }
  /** The real catalog less one event, as a caller might pass by mistake. */
  const catalogWithout = (name: string): EventCatalog => ({
    vehicleKinds: eventCatalog.vehicleKinds,
    events: new Map(
      [...eventCatalog.events].filter(([event]) => event !== name),
    ),
  });

  test("the invented base timelines report nothing, through normalized matching", () => {
    const falcon = run("Falcon 9", falcon9.pre, falcon9.post);
    expect(falcon.reports).toEqual([]);
    expect(falcon.events.map(({ basis }) => basis)).toContain("normalized");
    expect(falcon.ignored).toHaveLength(1);
    expect(run("Starship", starship.pre, starship.post).reports).toEqual([]);
  });

  const insertAt = (
    list: readonly Entry[],
    index: number,
    ...added: Entry[]
  ): readonly Entry[] => [
    ...list.slice(0, index),
    ...added,
    ...list.slice(index),
  ];
  const without = (list: readonly Entry[], wording: string) =>
    list.filter(([description]) => description !== wording);

  test("accepts a Falcon Heavy whose center core separates twice, from its side boosters and then its second stage", () => {
    const heavy = run(
      "Falcon Heavy",
      falcon9.pre,
      insertAt(falcon9.post, 1, ["Side boosters part", "00:02:25"]),
    );
    expect(heavy.refused).toBe(false);
    expect(heavy.reports.map(({ code }) => code)).not.toContain(
      "not-one-separation",
    );
    expect(
      heavy.events
        .filter(
          ({ name, vehicleIds }) =>
            (name === "side-booster-separation" ||
              name === "stage-separation") &&
            vehicleIds.includes("center-core"),
        )
        .map(({ name }) => name),
    ).toEqual(["side-booster-separation", "stage-separation"]);
  });

  test("checks listing order per vehicle: a booster event listed after the upper stage's with an earlier time is not out of order, but one before the booster's own", () => {
    // As Crew-13's booster flip is listed after its upper stage's SES-1.
    const otherVehicle = run(
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 3, ["Boostback burn", "00:02:35"]),
    );
    expect(otherVehicle.reports).toEqual([]);
    expect(otherVehicle.refused).toBe(false);
    const sameVehicle = run(
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 3, ["Boostback burn", "00:02:25"]),
    );
    expect(sameVehicle.reports.map(({ code }) => code)).toEqual([
      "times-out-of-order",
    ]);
    expect(sameVehicle.refused).toBe(true);
  });

  // Each row: the rule's code, the timelines, and what it does: an entry
  // left out (by its wording), the mission refused, or a note only.
  type Does = { readonly leftOut: string } | "refused" | "note";
  type Row = readonly [
    ReportCode,
    string,
    readonly Entry[] | null,
    readonly Entry[] | null,
    Does,
    EventCatalog?,
    /** Whether a T-zero is supplied; not by default. */
    boolean?,
    /** The Launch Library 2 launch given; none by default. */
    unknown?,
  ];
  const rows: readonly Row[] = [
    [
      "unmapped-wording",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 1, ["Something new", "00:01:30"]),
      { leftOut: "Something new" },
    ],
    [
      "time-not-in-a-listed-form",
      "Falcon 9",
      falcon9.pre,
      falcon9.post.map(([description, time]) =>
        description === "Booster touches down"
          ? [description, "00:08:444"]
          : [description, time],
      ),
      { leftOut: "Booster touches down" },
    ],
    // A cutoff left out for its time leaves its start without one.
    [
      "engine-start-without-cutoff",
      "Falcon 9",
      falcon9.pre,
      [
        ...falcon9.post.slice(0, 4),
        ["Upper engine lights (SES-2)", "00:50:00"],
        ["Upper engine off (SECO-2)", "00:51:111"],
      ],
      "refused",
    ],
    // A catalog that lacks an event the mapping names, or one the
    // deployment rule places.
    [
      "event-not-in-the-catalog",
      "Falcon 9",
      falcon9.pre,
      falcon9.post,
      "refused",
      catalogWithout("max-q"),
    ],
    [
      "event-not-in-the-catalog",
      "Falcon 9",
      falcon9.pre,
      [...falcon9.post, ["Gizmo-1 deploys, manifested by Acme", "01:01:00"]],
      "refused",
      catalogWithout("deployment-end"),
    ],
    [
      "carried-event-before-liftoff",
      "Falcon 9",
      insertAt(falcon9.pre, 0, ["Greatest stress", "00:00:10"]),
      falcon9.post,
      { leftOut: "Greatest stress" },
    ],
    [
      "no-vehicle-of-its-kind",
      "Falcon 9",
      insertAt(falcon9.pre, 0, ["Capsule on its own power", "00:05:00"]),
      falcon9.post,
      { leftOut: "Capsule on its own power" },
    ],
    [
      "unnumbered-engine-start-out-of-place",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        without(
          without(falcon9.post, "Upper engine lights (SES-1)"),
          "Upper engine off (SECO-1)",
        ),
        1,
        ["2nd stage engine starts", "00:02:20"],
      ),
      { leftOut: "2nd stage engine starts" },
    ],
    [
      "ship-landing-burn-start-out-of-place",
      "Starship",
      starship.pre,
      without(without(starship.post, "Ship comes in"), "Landing flip"),
      { leftOut: "Landing burn start" },
    ],
    [
      "single-time-burn-has-an-end",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        falcon9.post,
        2,
        ["Boostback burn", "00:02:35"],
        ["Boostback over", "00:02:36"],
      ),
      { leftOut: "Boostback burn" },
    ],
    [
      "landing-flip-before-landing-burn",
      "Starship",
      starship.pre,
      [
        ...starship.post.slice(0, 3),
        ["Landing flip", "01:09:58"],
        starship.post[3],
        starship.post[5],
      ],
      { leftOut: "Landing flip" },
    ],
    ["unknown-rocket", "Falcon 10", falcon9.pre, falcon9.post, "refused"],
    [
      "wording-repeated",
      "Falcon 9",
      falcon9.pre,
      [
        ...falcon9.post,
        ["Gizmo-1 deploys, manifested by Acme", "01:01:00"],
        ["Gizmo-1 deploys, manifested by Acme", "01:02:00"],
      ],
      "refused",
    ],
    // The second copy is left out for its time, and still counts.
    [
      "wording-repeated",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 1, ["Peak pressure", "00:01:5"]),
      "refused",
    ],
    [
      "same-event-twice-for-a-vehicle",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 1, ["Greatest stress", "00:01:05"]),
      "refused",
    ],
    [
      "carried-events-in-one-millisecond",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        falcon9.post,
        5,
        ["Upper engine lights (SES-2)", "00:50:00"],
        ["Upper engine off (SECO-2)", "00:50:00"],
      ),
      "refused",
    ],
    [
      "times-out-of-order",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        falcon9.post,
        3,
        ["Upper engine lights (SES-2)", "00:50:00"],
        ["Upper engine off (SECO-2)", "00:51:00"],
      ),
      "refused",
    ],
    // Left out for want of a capsule, it is still listed out of order.
    [
      "times-out-of-order",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 2, ["Capsule on its own power", "00:00:30"]),
      "refused",
    ],
    ["no-liftoff", "Falcon 9", [], falcon9.post, "refused"],
    // T-zero is liftoff by definition.
    [
      "liftoff-added-at-t-zero",
      "Falcon 9",
      [],
      falcon9.post,
      "note",
      eventCatalog,
      true,
    ],
    // Falcon Heavy's center core takes part in two separations, and with
    // no side boosters' separation it has only one.
    [
      "not-one-separation",
      "Falcon Heavy",
      falcon9.pre,
      falcon9.post,
      "refused",
    ],
    // A second separation, left out for its time, still counts.
    [
      "not-one-separation",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 2, ["Stages come apart", "00:02:3"]),
      "refused",
    ],
    [
      "engine-start-without-cutoff",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        without(falcon9.post, "Upper engine off (SECO-1)"),
        4,
        ["Upper engine lights (SES-2)", "00:50:00"],
        ["Upper engine off (SECO-2)", "00:51:00"],
      ),
      "refused",
    ],
    [
      "engine-cutoff-without-start",
      "Falcon 9",
      falcon9.pre,
      insertAt(falcon9.post, 5, ["Upper engine off (SECO-2)", "00:51:00"]),
      "refused",
    ],
    [
      "engine-cutoff-before-start",
      "Falcon 9",
      falcon9.pre,
      insertAt(
        falcon9.post,
        5,
        ["Upper engine off (SECO-2)", "00:40:00"],
        ["Upper engine lights (SES-2)", "00:50:00"],
      ),
      "refused",
    ],
    ["timeline-missing", "Starship", null, starship.post, "note"],
    // SpaceX's detail has no timeline at all.
    [
      "events-from-launch-library-2",
      "Falcon 9",
      null,
      [],
      "note",
      eventCatalog,
      false,
      launch(launchLibrary2Timeline),
    ],
    [
      "unmapped-launch-library-2-type",
      "Falcon 9",
      null,
      null,
      { leftOut: "Peak" },
      eventCatalog,
      false,
      launch([...launchLibrary2Timeline, [907, "Peak", "PT1M12S"]]),
    ],
    // A note, on a mission then held for want of any event.
    [
      "launch-library-2-timeline-not-used",
      "Falcon Heavy",
      null,
      null,
      "refused",
      eventCatalog,
      false,
      launch(launchLibrary2Timeline),
    ],
    [
      "matched-by-pattern",
      "Falcon 9",
      falcon9.pre,
      [...falcon9.post, ["Widget-7 deploys, manifested by Acme", "01:01:00"]],
      "note",
    ],
    [
      "timeline-ends-at-engine-start",
      "Falcon 9",
      falcon9.pre,
      without(falcon9.post, "Upper engine off (SECO-1)"),
      "note",
    ],
  ];

  // An entry that concerns no vehicle, listed between two of the booster's
  // whose times are out of order, does not hide the second from the first.
  test("a vehicleless entry hides no vehicle's earlier event", () => {
    const generated = run("Falcon 9", falcon9.pre, [
      ["PEAK PRESSURE.\t", "00:01:00"],
      ["Stages part", "00:02:30"],
      ["Boostback burn", "00:03:30"],
      ["Upper engine lights (SES-1)", "00:02:40"],
      ["Capsule on its own power", "00:02:50"],
      ["Boostback over", "00:03:10"],
      ...falcon9.post.slice(3),
    ]);
    expect(
      generated.reports
        .filter(({ code }) => code === "times-out-of-order")
        .map(({ entries }) => entries.map(({ wording }) => wording)),
    ).toContainEqual(["Boostback burn", "Boostback over"]);
  });

  test.each(rows.map((row) => [row[0], row] as const))(
    "%s",
    (_, [code, rocket, pre, post, does, catalog, hasTZero, given]) => {
      const generated = run(rocket, pre, post, catalog, hasTZero, given);
      expect(generated.reports.map((found) => found.code)).toContain(code);
      if (does === "refused") {
        expect(generated.refused).toBe(true);
        return;
      }
      expect(generated.refused).toBe(false);
      const leftOut = generated.reports.filter(
        ({ severity }) => severity === "left-out",
      );
      if (does === "note") {
        expect(leftOut).toEqual([]);
        return;
      }
      expect(
        leftOut.map((found) => [found.code, found.entries[0]?.wording]),
      ).toEqual([[code, does.leftOut]]);
      expect(
        generated.events.map(({ source }) => source.wording),
      ).not.toContain(does.leftOut);
    },
  );

  test("every code is shown by a row", () => {
    expect([...new Set(rows.map(([code]) => code))].toSorted()).toEqual(
      Object.keys(REPORT_SEVERITIES).toSorted(),
    );
  });
});

test.each<readonly [string, TimelineName, number | "not read"]>([
  ["00:53:00", "preLaunchTimeline", -3180],
  ["- 00:53:00", "preLaunchTimeline", -3180],
  ["00:00:00", "preLaunchTimeline", 0],
  ["- 00:00:00", "preLaunchTimeline", 0],
  ["00:02:31", "postLaunchTimeline", 151],
  ["00:02:31 ", "postLaunchTimeline", 151],
  ["00:02:31\t", "postLaunchTimeline", 151],
  ["0:54:39", "postLaunchTimeline", 3279],
  ["0:54:39\t\t", "postLaunchTimeline", 3279],
  ["22:32:34", "postLaunchTimeline", 81154],
  ["00:54:444", "postLaunchTimeline", "not read"],
  ["3:30 p.m. ET | January 14", "preLaunchTimeline", "not read"],
  ["- 00:02:31", "postLaunchTimeline", "not read"],
  ["-00:53:00", "preLaunchTimeline", "not read"],
  [" 00:53:00", "preLaunchTimeline", "not read"],
  ["00:60:00", "postLaunchTimeline", "not read"],
  ["02:31", "postLaunchTimeline", "not read"],
  // The Convex package's mission-detail reader's rule, string for string.
  ["100:00:00", "postLaunchTimeline", 360000],
  [`00:02:31${" ".repeat(64)}`, "postLaunchTimeline", 151],
  [`00:02:31${" ".repeat(65)}`, "postLaunchTimeline", "not read"],
  ["00:02:31\n", "postLaunchTimeline", "not read"],
  ["00:02:31\u00a0", "postLaunchTimeline", "not read"],
])("the time %j in the %s", (time, timeline, expected) => {
  const read = readSpaceXTime(time, timeline);
  if (expected === "not read") {
    expect(read).toHaveProperty("problem");
  } else {
    expect(read).toHaveProperty("missionClockSeconds");
    // Object.is tells 0 from −0, which a mission record must not hold.
    expect(
      Object.is(
        (read as { missionClockSeconds: number }).missionClockSeconds,
        expected,
      ),
    ).toBe(true);
  }
});
