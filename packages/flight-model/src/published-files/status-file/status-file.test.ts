import { describe, expect, test } from "vitest";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import { edited, expectRefused } from "../testing/file-text";
import { STATUSES, T_ZERO_MS } from "../testing/flight-15";
import type { MissionStatus } from "./mission-status";
import { parseStatusFile } from "./parse";
import { serializeStatusFile } from "./serialize";

const active = serializeStatusFile(STATUSES.active);
const inAHold = serializeStatusFile(STATUSES.inAHold);
const upcoming = serializeStatusFile(STATUSES.upcomingWithoutTZero);
const scheduled = serializeStatusFile(STATUSES.upcomingScheduled);
const scrubbedTwice = serializeStatusFile(STATUSES.scrubbedTwice);
const ended = serializeStatusFile(STATUSES.ended);

const DAY_MS = 86_400_000;

/**
 * Roman as it will be for months after its launch: Active, outside any live
 * window, with no timing source, refreshed slowly. Its T-zero, trajectory
 * revision and source times are examples.
 */
const romanCruising: MissionStatus = {
  lifecycleState: "Active",
  missionFileRevision: 1,
  tZeroMs: Date.parse("2027-01-01T00:00:00.000Z"),
  tZeroPrecision: "minute",
  outcomes: [],
  trajectoryFile: {
    path: "missions/roman-space-telescope/trajectories-4.json",
    revision: 4,
    upgraded: [{ vehicleId: "roman", revision: 4 }],
  },
  sourcesLastAnsweredMs: {
    "jpl-horizons": Date.parse("2027-04-02T06:00:00.000Z"),
  },
};

/** An id or a name as long as a realistic one, such as `side-booster-1`. */
const longId = (index: number): string =>
  `falcon-heavy-side-booster-${String(index).padStart(3, "0")}`;

/**
 * The largest status file we can realistically foresee, as the README
 * states it: 20 vehicles upgraded, at three-digit revisions, with 29-
 * character ids and a 65-character path; every source; three outcomes of
 * kinds this version does not know, each from an unknown reporter with a
 * 40-character name; and either, before liftoff, five scrubs, each with its
 * T-zero, and a hold, or, after it, five vehicles each with an outcome as
 * planned, the largest kind, at an event with a 40-character name and with
 * a reported time.
 */
function largestRealistic(before: boolean): MissionStatus {
  const unknown = Array.from({ length: 3 }, (_, index) => ({
    kind: "uninterpreted" as const,
    reportedKind: `engine-anomaly-${String(index)}`.padEnd(40, "x"),
    reportedBy: {
      otherSource: `space-agency-${String(index)}`.padEnd(40, "x"),
    },
  }));
  const reported: MissionStatus["outcomes"] = before
    ? Array.from({ length: 5 }, (_, index) => ({
        kind: "scrub" as const,
        reportedBy: "spacex-mission-list" as const,
        canceledTZeroMs: T_ZERO_MS - (index + 1) * DAY_MS,
      }))
    : Array.from({ length: 5 }, (_, index) => ({
        kind: "vehicle-as-planned" as const,
        reportedBy: "spacex-mission-list" as const,
        vehicleId: longId(index),
        event: "second-landing-burn-shutdown-and-catch-1",
        reportedTime: {
          startMs: T_ZERO_MS + 86_399_000,
          precision: "second" as const,
        },
      }));
  return {
    lifecycleState: before ? "Upcoming" : "Active",
    missionFileRevision: 999,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    ...(before ? { hold: { missionClockSeconds: -2_399.999 } } : {}),
    timingSource: "spacex-countdown",
    outcomes: [...reported, ...unknown],
    trajectoryFile: {
      path: "missions/falcon-heavy-roman-space-telescope/trajectories-999.json",
      revision: 999,
      upgraded: Array.from({ length: 20 }, (_, index) => ({
        vehicleId: longId(index),
        revision: 980 + index,
      })),
    },
    sourcesLastAnsweredMs: {
      "spacex-countdown": T_ZERO_MS + 1,
      "spacex-mission-list": T_ZERO_MS + 2,
      "spacex-mission-detail": T_ZERO_MS + 3,
      "spacex-vehicle-tracker": T_ZERO_MS + 4,
      "launch-library-2": T_ZERO_MS + 5,
      celestrak: T_ZERO_MS + 6,
      "jpl-horizons": T_ZERO_MS + 7,
    },
  };
}

describe("the status file", () => {
  test("reads back each state as written, and stays small", () => {
    for (const status of [...Object.values(STATUSES), romanCruising]) {
      const text = serializeStatusFile(status);
      expect(parseStatusFile(text)).toEqual(status);
      expect(serializeStatusFile(parseStatusFile(text))).toBe(text);
    }
    // Re-read every 5 seconds by every viewer: the Active status, with a
    // loss, an upgraded trajectory and six sources, is under 1 KB. It is
    // ASCII, so its length is its size in bytes.
    expect(active).toMatch(/^[\x20-\x7e]*$/);
    expect(active.length).toBeLessThan(1024);

    // A time finer than a millisecond is read as the file would write it,
    // so reading a file and writing it again changes nothing, and rules
    // judge the time as written: a loss 0.4 ms before liftoff is at 0.
    const fine = edited(active, "outcomes[0].missionClockSeconds", () => -4e-4);
    const read = parseStatusFile(fine);
    expect(read.outcomes[0]).toMatchObject({ missionClockSeconds: 0 });
    expect(parseStatusFile(serializeStatusFile(read))).toEqual(read);
  });

  test("keeps the largest realistic file within its byte budget", () => {
    const budget = PUBLISHED_FILE_LIMITS.maxStatusFileBytes;
    for (const before of [true, false]) {
      const text = serializeStatusFile(largestRealistic(before));
      expect(parseStatusFile(text)).toEqual(largestRealistic(before));
      // 2744 bytes before liftoff and 3361 after: well under half the
      // budget.
      expect(text).toMatch(/^[\x20-\x7e]*$/);
      expect(text.length).toBeLessThan(3_400);
    }

    // The writer counts bytes of UTF-8, not characters, and refuses a file
    // over the budget; the reader refuses one before parsing it.
    const tooMany = {
      ...STATUSES.active,
      outcomes: Array.from({ length: 30 }, () => ({
        kind: "uninterpreted" as const,
        reportedKind: "é".repeat(150),
        reportedBy: "launch-library-2" as const,
      })),
    };
    expectRefused(
      () => serializeStatusFile(tooMany),
      [["", "bytes; a status file is at most 8192"]],
    );
    expectRefused(parseStatusFile, [
      [
        edited(active, "padding", () => " ".repeat(budget)),
        `file: is ${String(active.length + budget + 13)} characters long; a status file is at most 8192 bytes`,
      ],
    ]);
  });

  test("ignores keys it does not know, without copying them", () => {
    const withUnknownKeys = edited(active, "outcomes[0]", (outcome) => ({
      ...(outcome as object),
      reportedAt: "2026-11-13T22:59:00.000Z",
    }))
      .replace(
        '"sourcesLastAnswered":{',
        '"sourcesLastAnswered":{"space-track":"2026-11-13T22:59:00.000Z","__proto__":{"polluted":true},',
      )
      .replace(
        '{"format"',
        '{"__proto__":{"polluted":true},"futureKey":1,"format"',
      );
    const parsed = parseStatusFile(withUnknownKeys);
    expect(parsed).toEqual(STATUSES.active);
    expect(parsed.outcomes[0]).not.toHaveProperty("reportedAt");
    expect(parsed.sourcesLastAnsweredMs).not.toHaveProperty("space-track");
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(parsed).not.toHaveProperty("polluted");
    expect({}).not.toHaveProperty("polluted");

    // Likewise in an outcome as planned and its reported time.
    const withUnknownOutcomeKeys = edited(ended, "outcomes[1].sources", () => [
      "https://x.test",
    ]).replace(
      '"reportedTime":{"utc"',
      '"reportedTime":{"__proto__":{"polluted":true},"published":true,"utc"',
    );
    expect(withUnknownOutcomeKeys).toContain(
      '{"__proto__":{"polluted":true},"published"',
    );
    const ship = parseStatusFile(withUnknownOutcomeKeys).outcomes[1];
    expect(ship).toEqual(STATUSES.ended.outcomes[1]);
    expect(ship).not.toHaveProperty("sources");
    const shipTime = (ship as { reportedTime?: object }).reportedTime;
    expect(shipTime).not.toHaveProperty("published");
    expect(Object.getPrototypeOf(shipTime)).toBe(Object.prototype);
    expect({}).not.toHaveProperty("polluted");
  });

  test("keeps what this version cannot interpret rather than refuse the file", () => {
    // An outcome of a kind it does not know, from a reporter it does not
    // know, is kept with its kind and reporter as text, and written back.
    const newer = edited(active, "outcomes", (outcomes) => [
      ...(outcomes as unknown[]),
      {
        kind: "payload-off-nominal",
        reportedBy: "esa-mission-control",
        payloadId: "roman",
      },
    ]);
    const parsed = parseStatusFile(newer);
    expect(parsed.outcomes).toEqual([
      ...STATUSES.active.outcomes,
      {
        kind: "uninterpreted",
        reportedKind: "payload-off-nominal",
        reportedBy: { otherSource: "esa-mission-control" },
      },
    ]);
    expect(parseStatusFile(serializeStatusFile(parsed))).toEqual(parsed);

    // As a reader that predates them reads the vehicle outcomes added
    // since: an unknown kind's keys are not read, so even ones malformed
    // for this version do not refuse the file, and none is copied.
    const fromALaterVersion = edited(active, "outcomes", (outcomes) => [
      ...(outcomes as unknown[]),
      {
        kind: "vehicle-handed-over",
        reportedBy: "hand-entered-report",
        vehicleId: 7,
        event: ["catch"],
        reportedTime: { utc: "about 21:20", precision: "minute" },
        missionClockSeconds: -1,
      },
    ]);
    expect(parseStatusFile(fromALaterVersion).outcomes.at(-1)).toEqual({
      kind: "uninterpreted",
      reportedKind: "vehicle-handed-over",
      reportedBy: "hand-entered-report",
    });

    // A known kind from an unknown reporter keeps its meaning.
    expect(
      parseStatusFile(
        edited(active, "outcomes[0].reportedBy", () => "nasa-blog"),
      ).outcomes[0],
    ).toEqual({
      ...STATUSES.active.outcomes[0],
      reportedBy: { otherSource: "nasa-blog" },
    });

    // A source's last answer it cannot read is left out; the rest are kept.
    const { celestrak, ...others } = STATUSES.active.sourcesLastAnsweredMs;
    expect(celestrak).toBeDefined();
    expect(
      parseStatusFile(
        edited(active, "sourcesLastAnswered.celestrak", () => "yesterday"),
      ).sourcesLastAnsweredMs,
    ).toEqual(others);

    // The writer refuses text that would read back as a known value.
    expectRefused(
      () =>
        serializeStatusFile({
          ...STATUSES.active,
          outcomes: [
            {
              kind: "uninterpreted",
              reportedKind: "scrub",
              reportedBy: { otherSource: "launch-library-2" },
            },
          ],
        }),
      [["", 'outcomes[0].reportedBy: is a known reporter, "launch-library-2"']],
    );
  });

  test("writes a reported time to its precision, so that a time to the minute cannot be read as one to the second", () => {
    expect(ended).toContain(
      '{"kind":"vehicle-as-planned","reportedBy":"hand-entered-report","vehicleId":"ship","event":"catch","reportedTime":{"utc":"2026-11-14T21:20Z","precision":"minute"}}',
    );
    expectRefused(parseStatusFile, [
      [
        edited(
          ended,
          "outcomes[1].reportedTime.utc",
          () => "2026-11-14T21:20:00Z",
        ),
        'file.outcomes[1].reportedTime.utc: expected a UTC time to the minute, such as "2026-11-14T21:20Z", got "2026-11-14T21:20:00Z"',
      ],
    ]);
    expectRefused(
      () =>
        serializeStatusFile({
          ...STATUSES.ended,
          outcomes: [
            {
              kind: "vehicle-as-planned",
              reportedBy: "hand-entered-report",
              vehicleId: "ship",
              event: "catch",
              reportedTime: {
                startMs: Date.parse("2026-11-14T21:20:10Z"),
                precision: "minute",
              },
            },
          ],
        }),
      [
        [
          "",
          "outcomes[0].reportedTime.startMs: must be the start of a whole minute",
        ],
      ],
    );
    // A precision this version does not know leaves the time out, and keeps
    // the outcome, which says nothing false without it, whatever else the
    // time holds.
    const { reportedTime, ...untimed } = STATUSES.ended.outcomes[1];
    expect(reportedTime).toBeDefined();
    for (const utc of ["2026-11-14T21", null, undefined, "x".repeat(201)]) {
      expect(
        parseStatusFile(
          edited(ended, "outcomes[1].reportedTime", () => ({
            utc,
            precision: "hour",
          })),
        ).outcomes[1],
      ).toEqual(untimed);
    }
  });

  test("ties T-zero, the timing source, a hold and outcomes to the state", () => {
    expectRefused(parseStatusFile, [
      // A hold is a pause before liftoff, of SpaceX's countdown.
      [
        edited(active, "hold", () => ({ missionClockSeconds: -10 })),
        "file.hold: a hold is a pause before liftoff, so an Active mission has none",
      ],
      [
        edited(inAHold, "hold.missionClockSeconds", () => 5),
        "file.hold.missionClockSeconds: is 5; a hold is before liftoff, so at most 0",
      ],
      [
        edited(inAHold, "hold.missionClockSeconds", () => -172_801),
        "file.hold.missionClockSeconds: is -172801; a countdown is held at most 172800 s before T-zero",
      ],
      [
        edited(scheduled, "hold", () => ({ missionClockSeconds: -600 })),
        'file.hold: needs "timingSource" "spacex-countdown", the only source of a held clock value, not "launch-library-2"',
      ],
      [
        edited(upcoming, "hold", () => ({ missionClockSeconds: -600 })),
        'file.hold: needs "timingSource" "spacex-countdown", the only source of a held clock value, not "none"',
      ],
      // A scrubbed attempt is not held; an earlier attempt's scrub is no
      // matter.
      [
        edited(inAHold, "outcomes", () => [
          { kind: "scrub", reportedBy: "launch-library-2" },
        ]),
        "file.hold: cannot be beside file.outcomes[0], a scrub that may concern the current T-zero",
      ],
      [
        edited(inAHold, "outcomes", () => [
          {
            kind: "scrub",
            reportedBy: "launch-library-2",
            canceledTZero: new Date(T_ZERO_MS).toISOString(),
          },
        ]),
        "file.hold: cannot be beside file.outcomes[0], a scrub that canceled the current T-zero",
      ],
      // T-zero is never guessed, and is known after liftoff.
      [
        edited(upcoming, "tZero", () => "2026-11-13T22:47:36.000Z"),
        'file.tZero: must be absent while "timingSource" is "none"',
      ],
      [
        edited(inAHold, "tZero", () => undefined),
        'file: needs "tZero" while "timingSource" is "spacex-countdown"',
      ],
      [
        edited(upcoming, "timingSource", () => undefined),
        'file: an Upcoming mission needs "timingSource"',
      ],
      [
        edited(active, "tZero", () => undefined),
        'file: an Active mission needs "tZero"',
      ],
      [
        edited(active, "timingSource", () => "none"),
        'file.timingSource: cannot be "none" once the mission is Active',
      ],
      // A scrub is before liftoff and a loss after it; each attempt is
      // scrubbed once, and each vehicle lost once.
      [
        edited(active, "outcomes", () => [
          { kind: "scrub", reportedBy: "launch-library-2" },
        ]),
        "file.outcomes[0]: a scrub is reported only while the mission is Upcoming",
      ],
      [
        edited(scrubbedTwice, "outcomes[1].canceledTZero", () =>
          new Date(T_ZERO_MS - 2 * DAY_MS).toISOString(),
        ),
        "file.outcomes[1].canceledTZero: a second scrub of the attempt at this T-zero",
      ],
      [
        edited(inAHold, "outcomes", () => STATUSES.active.outcomes),
        "file.outcomes[0]: a vehicle is lost only after liftoff, so the mission cannot be Upcoming",
      ],
      [
        edited(active, "outcomes[0].missionClockSeconds", () => -1),
        "file.outcomes[0].missionClockSeconds: is -1; a vehicle is lost after liftoff, so at least 0",
      ],
      [
        edited(active, "outcomes", (outcomes) => [
          ...(outcomes as unknown[]),
          ...(outcomes as unknown[]),
        ]),
        'file.outcomes[1]: vehicle "booster" already has an outcome, at file.outcomes[0]',
      ],
      // A vehicle's part ends once, in one way: not both lost and as
      // planned.
      [
        edited(ended, "outcomes[1].vehicleId", () => "booster"),
        'file.outcomes[1]: vehicle "booster" already has an outcome, at file.outcomes[0]',
      ],
      [
        edited(
          ended,
          "outcomes[1].reportedTime.utc",
          () => "2026-11-13T22:46Z",
        ),
        "file.outcomes[1].reportedTime: ends before T-zero; a vehicle's part ends after liftoff",
      ],
      // The site's own labels say how an outcome got into its data: a
      // hand correction reports no vehicle as planned, and a hand-entered
      // report no loss, which needs a corrected trajectory.
      [
        edited(ended, "outcomes[1].reportedBy", () => "hand-correction"),
        'file.outcomes[1].reportedBy: "hand-correction" reports only "vehicle-lost" or "vehicle-not-as-planned", not "vehicle-as-planned"',
      ],
      [
        edited(ended, "outcomes[0].reportedBy", () => "hand-entered-report"),
        'file.outcomes[0].reportedBy: "hand-entered-report" reports only "scrub" or "vehicle-as-planned", not "vehicle-lost"',
      ],
      [
        edited(scrubbedTwice, "outcomes[0].vehicleId", () => "booster"),
        'file.outcomes[0]: a scrub has no "vehicleId"',
      ],
      // An upgrade comes after the first file and no later than the current
      // one, and names a vehicle once, at its latest upgrade.
      [
        edited(active, "trajectoryFile.upgraded[0].revision", () => 3),
        "file.trajectoryFile.upgraded[0].revision: expected a whole number from 2 to 2, got 3",
      ],
      [
        edited(active, "trajectoryFile.upgraded[0].revision", () => 1),
        "file.trajectoryFile.upgraded[0].revision: expected a whole number from 2 to 2, got 1",
      ],
      [
        edited(active, "trajectoryFile.upgraded", () => [
          { vehicleId: "booster", revision: 2 },
          { vehicleId: "booster", revision: 2 },
        ]),
        'file.trajectoryFile.upgraded[1]: a second entry for vehicle "booster"',
      ],
    ]);

    // A revision may name an earlier upgrade beside its own.
    const later = edited(active, "trajectoryFile", () => ({
      path: "missions/starship-flight-15/trajectories-5.json",
      revision: 5,
      upgraded: [
        { vehicleId: "booster", revision: 2 },
        { vehicleId: "ship", revision: 5 },
      ],
    }));
    expect(parseStatusFile(later).trajectoryFile?.revision).toBe(5);

    // And may upgrade nothing, as one that changes only events does.
    for (const upgraded of [[{ vehicleId: "booster", revision: 2 }], []]) {
      const eventsOnly = edited(active, "trajectoryFile", () => ({
        path: "missions/starship-flight-15/trajectories-3.json",
        revision: 3,
        upgraded,
      }));
      expect(parseStatusFile(eventsOnly).trajectoryFile).toEqual({
        path: "missions/starship-flight-15/trajectories-3.json",
        revision: 3,
        upgraded,
      });
    }
  });

  test("refuses malformed and hostile input, by its shape and size", () => {
    expectRefused(parseStatusFile, [
      ["[1,", "file: is not valid JSON"],
      [
        edited(active, "format", () => "open-launch-tracker-mission"),
        'file.format: expected "open-launch-tracker-status", got "open-launch-tracker-mission"',
      ],
      [
        edited(active, "version", () => 2),
        "file.version: this reader understands version 1 only, got 2",
      ],
      [
        edited(active, "lifecycleState", () => "Scheduled"),
        'file.lifecycleState: expected "Upcoming" or "Active" or "Ended", got "Scheduled"',
      ],
      [
        edited(active, "missionFileRevision", () => undefined),
        'file: is missing "missionFileRevision"',
      ],
      [
        edited(active, "outcomes[0].kind", () => 7),
        "file.outcomes[0].kind: expected a string, got 7",
      ],
      [
        edited(active, "outcomes[0].reportedBy", () => " "),
        "file.outcomes[0].reportedBy: must be a non-empty name",
      ],
      // T-zero's precision is given exactly when T-zero is, and is one
      // this version knows.
      [
        edited(active, "tZeroPrecision", () => undefined),
        'file: needs "tZeroPrecision" beside "tZero"',
      ],
      [
        edited(active, "tZeroPrecision", () => "hour"),
        'file.tZeroPrecision: expected "second" or "minute", got "hour"',
      ],
      [
        edited(upcoming, "tZeroPrecision", () => "second"),
        'file.tZeroPrecision: must be absent when "tZero" is',
      ],
      [
        edited(active, "tZero", () => 1794610056000),
        "file.tZero: expected a string, got 1794610056000",
      ],
      [
        edited(active, "tZero", () => "2026-11-13T22:47:36Z"),
        'file.tZero: expected a UTC date-time such as "2026-11-14T03:00:00.000Z", got "2026-11-13T22:47:36Z"',
      ],
      [
        edited(active, "tZero", () => "1956-12-31T23:59:59.999Z"),
        'file.tZero: expected an instant from 1957-01-01T00:00:00.000Z to before 2100-01-01T00:00:00.000Z, got "1956-12-31T23:59:59.999Z"',
      ],
      [
        edited(active, "outcomes[0].vehicleId", () => "b".repeat(5_000_000)),
        "file: is 5000",
      ],
      [
        edited(active, "outcomes[0].vehicleId", () => "b".repeat(201)),
        "file.outcomes[0].vehicleId: is 201 characters long; at most 200 allowed",
      ],
      [
        edited(ended, "outcomes[1].event", () => "c".repeat(201)),
        "file.outcomes[1].event: is 201 characters long; at most 200 allowed",
      ],
      [
        edited(ended, "outcomes[1].reportedTime.utc", () => "2".repeat(201)),
        "file.outcomes[1].reportedTime.utc: is 201 characters long; at most 200 allowed",
      ],
      [
        edited(active, "trajectoryFile.revision", () => 1.5),
        "file.trajectoryFile.revision: expected a whole number from 1 to 1000000000, got 1.5",
      ],
      [
        edited(active, "trajectoryFile.path", () => "../../secrets.json"),
        'file.trajectoryFile.path: expected a path within the published area, such as "missions/starship-flight-15/status.json", got "../../secrets.json"',
      ],
    ]);

    // T-zero without its precision is never written.
    expectRefused(() => {
      const withoutPrecision: MissionStatus = { ...STATUSES.active };
      delete (withoutPrecision as { tZeroPrecision?: unknown }).tZeroPrecision;
      return serializeStatusFile(withoutPrecision);
    }, [["", 'tZeroMs: needs "tZeroPrecision" beside it']]);

    // An instant the model holds as a fraction of a millisecond, or one
    // outside the files' range, is refused before it is written.
    for (const tZeroMs of [1.5, Date.UTC(2100, 0, 1), Number.NaN]) {
      expectRefused(
        () => serializeStatusFile({ ...STATUSES.active, tZeroMs }),
        [["", "tZeroMs: must be a whole number of milliseconds"]],
      );
    }
  });
});
