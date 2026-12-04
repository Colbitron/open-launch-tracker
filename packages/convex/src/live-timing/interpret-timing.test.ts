// Version 1 of the timing rules on invented inputs: no value here comes from
// a real countdown file or Launch Library 2 answer. Each state is also
// written with the flight-model library's status file writer and read back,
// to show that the composer can pass it on as it is.
import {
  parseStatusFile,
  serializeStatusFile,
  type MissionStatus,
} from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import type { LaunchLibrary2Launch } from "../launch-library-2/launches";
import type { CountdownEntry } from "../spacex/countdown";
import {
  COUNTDOWN_SCRUB_REPORTER,
  interpretTiming,
  type CountdownSighting,
  type TimingState,
} from "./index";
import { launchReportedAt } from "./launch-library-2-rules";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse("2030-03-01T12:00:00Z");

function entry(fields: Partial<CountdownEntry>): CountdownEntry {
  return {
    correlationId: "A".repeat(64),
    tZeroMs: null,
    tZeroPaused: null,
    tZeroStale: null,
    launchWindow: null,
    tZeroValue: null,
    ...fields,
  };
}
const counting = (tZeroMs: number, fields: Partial<CountdownEntry> = {}) =>
  entry({ tZeroMs, tZeroPaused: false, tZeroValue: -1800, ...fields });

/** A read of the file started at `triedAt`, resolved to `mission` unless that is left out. */
function read(triedAt: number, mission?: CountdownEntry | null) {
  const sighting: CountdownSighting = { triedAt, outcomeKind: "read" };
  return mission === undefined ? sighting : { ...sighting, entry: mission };
}

function launch(fields: Partial<LaunchLibrary2Launch>): LaunchLibrary2Launch {
  return {
    id: "00000000-0000-4000-8000-000000000000",
    name: "Invented launch",
    status: { id: 1, name: "Go for Launch" },
    lastUpdatedMs: T0 - DAY,
    scheduledTZeroMs: T0 + 25 * SECOND,
    scheduledTZeroPrecision: { id: 1, name: "Minute" },
    launchWindow: { openMs: T0, closeMs: T0 + HOUR },
    pad: null,
    rocketName: null,
    mission: null,
    spaceXInfoUrls: [],
    spaceXUpdateUrls: [],
    failReason: null,
    stages: [],
    ...fields,
  };
}

function timing(
  presentMs: number,
  sightings: CountdownSighting[],
  options: {
    stored?: CountdownEntry;
    launch?: LaunchLibrary2Launch;
  } = {},
): TimingState {
  return interpretTiming({
    presentMs,
    countdown: {
      stored:
        options.stored === undefined
          ? null
          : { entry: options.stored, listed: true },
      sightings,
    },
    launchLibrary2:
      options.launch === undefined
        ? null
        : { launch: options.launch, lastReadAtMs: presentMs - 20 * MINUTE },
  });
}

/** The state as the status file's writer writes it and its reader reads it back. */
function written(state: TimingState): MissionStatus {
  const active = state.liftoff === "passed";
  return parseStatusFile(
    serializeStatusFile({
      lifecycleState: active ? "Active" : "Upcoming",
      missionFileRevision: 1,
      ...state.status,
      outcomes: active ? [] : state.scrubs,
      sourcesLastAnsweredMs: {},
    }),
  );
}

/** Reads every 10 minutes until the live window opens, then every minute, up to `until`. */
function cadence(until: number, mission?: CountdownEntry | null) {
  const reads: CountdownSighting[] = [];
  for (let at = T0 - 2 * HOUR; at <= until;) {
    reads.push(read(at, mission));
    at += at < T0 - HOUR ? 10 * MINUTE : MINUTE;
  }
  return reads;
}

describe("the timing interpreter, version 1", () => {
  test("a plain upcoming T-zero, from the stored entry when the reads are not resolved", () => {
    const state = timing(T0 - 30 * MINUTE, cadence(T0 - 30 * MINUTE), {
      stored: counting(T0),
    });
    expect(state).toMatchObject({
      status: {
        timingSource: "spacex-countdown",
        tZeroMs: T0,
        tZeroPrecision: "second",
      },
      liftoff: "notYet",
      rules: ["countdown-counting"],
      scrubs: [],
      notRecognized: null,
    });
    const status = written(state);
    expect(status).toMatchObject({
      timingSource: "spacex-countdown",
      tZeroMs: T0,
    });
    expect(status).not.toHaveProperty("hold");
  });

  test("a hold, at TZeroValue, keeps the T-zero planned when the clock stopped", () => {
    const reads = [
      ...cadence(T0 - 12 * MINUTE, counting(T0)),
      read(
        T0 - 11 * MINUTE,
        entry({ tZeroMs: T0, tZeroPaused: true, tZeroValue: -600 }),
      ),
    ];
    const state = timing(T0 - 10 * MINUTE, reads);
    expect(state).toMatchObject({
      status: { tZeroMs: T0, hold: { missionClockSeconds: -600 } },
      liftoff: "notYet",
      rules: ["countdown-hold"],
    });
    expect(written(state)).toMatchObject({
      timingSource: "spacex-countdown",
      hold: { missionClockSeconds: -600 },
    });
  });

  test("a T-zero that changed inside its window is a new T-zero, not a scrub", () => {
    const later = T0 + 15 * MINUTE;
    const reads = [
      ...cadence(T0 - 12 * MINUTE, counting(T0)),
      read(
        T0 - 11 * MINUTE,
        entry({ tZeroMs: T0, tZeroPaused: true, tZeroValue: -600 }),
      ),
      read(T0 - 10 * MINUTE, counting(later)),
    ];
    const state = timing(T0 - 9 * MINUTE, reads);
    expect(state).toMatchObject({
      status: { tZeroMs: later },
      tZeroChange: { fromMs: T0, toMs: later, seenInTryAt: T0 - 10 * MINUTE },
      rules: ["countdown-counting", "countdown-t-zero-changed"],
      scrubs: [],
    });
    expect(written(state).tZeroMs).toBe(later);
  });

  test("a scrub: a T-zero moved past its window's close, or cleared", () => {
    const window = { openMs: T0 - HOUR, closeMs: T0 + HOUR };
    const nextDay = T0 + DAY;
    const pastWindow = timing(T0 - 4 * MINUTE, [
      ...cadence(T0 - 6 * MINUTE, counting(T0, { launchWindow: window })),
      read(T0 - 5 * MINUTE, counting(nextDay)),
    ]);
    expect(pastWindow).toMatchObject({
      status: { timingSource: "spacex-countdown", tZeroMs: nextDay },
      scrubs: [
        {
          kind: "scrub",
          reportedBy: COUNTDOWN_SCRUB_REPORTER,
          canceledTZeroMs: T0,
        },
      ],
      scrubOfCurrentTZero: false,
    });
    expect(written(pastWindow).outcomes).toEqual([
      {
        kind: "scrub",
        reportedBy: { otherSource: "spacex-countdown" },
        canceledTZeroMs: T0,
      },
    ]);

    // Cleared, while Launch Library 2 still gives the canceled T-zero: the
    // scrub concerns the current attempt, which has no new T-zero yet.
    const cleared = timing(
      T0 - 4 * MINUTE,
      [
        ...cadence(T0 - 6 * MINUTE, counting(T0)),
        read(T0 - 5 * MINUTE, entry({})),
      ],
      { launch: launch({ scheduledTZeroMs: T0 }) },
    );
    expect(cleared).toMatchObject({
      status: { timingSource: "launch-library-2", tZeroMs: T0 },
      rules: [
        "launch-library-2-scheduled",
        "countdown-t-zero-changed",
        "countdown-scrub-t-zero-cleared",
      ],
      scrubOfCurrentTZero: true,
      sourcesNotUsed: [{ source: "spacex-countdown", reason: "no-t-zero" }],
    });
    expect(written(cleared).outcomes).toHaveLength(1);

    // Launch Library 2's net is compared to the minute: a scrub of 12:00:30
    // is of net 12:00:00, and not of 12:01:00. The countdown file's own
    // T-zero is compared exactly: its new T-zero of 12:00:50 is another
    // attempt's. With no timing source, no scrub is the current attempt's.
    const scrubbed = T0 + 30 * SECOND;
    for (const [netMs, newTZeroMs, source, current] of [
      [T0, null, "launch-library-2", true],
      [T0 + MINUTE, null, "launch-library-2", false],
      [null, T0 + 50 * SECOND, "spacex-countdown", false],
      [null, null, "none", false],
    ] as const) {
      const state = timing(
        T0 - 3 * MINUTE,
        [
          ...cadence(T0 - 6 * MINUTE, counting(scrubbed)),
          read(T0 - 5 * MINUTE, entry({})),
          ...(newTZeroMs === null
            ? []
            : [read(T0 - 4 * MINUTE, counting(newTZeroMs))]),
        ],
        netMs === null ? {} : { launch: launch({ scheduledTZeroMs: netMs }) },
      );
      const tZeroMs = netMs ?? newTZeroMs;
      expect(state).toMatchObject({
        status: {
          timingSource: source,
          ...(tZeroMs === null ? {} : { tZeroMs }),
        },
        scrubs: [{ canceledTZeroMs: scrubbed }],
        scrubOfCurrentTZero: current,
      });
    }
  });

  test("liftoff: unconfirmed from T-zero, taken as passed once a read a minute later still gives it, whatever the reads' age then", () => {
    const toLiftoff = cadence(T0 - MINUTE, counting(T0));
    expect(timing(T0 + 40 * SECOND, toLiftoff)).toMatchObject({
      liftoff: "unconfirmed",
      rules: ["countdown-counting", "countdown-liftoff-unconfirmed"],
    });
    const state = timing(T0 + 2 * HOUR, [
      ...toLiftoff,
      read(T0 + 30 * SECOND, counting(T0)),
      read(T0 + 70 * SECOND, counting(T0, { tZeroValue: -3000 })),
    ]);
    expect(state).toMatchObject({
      status: { timingSource: "spacex-countdown", tZeroMs: T0 },
      liftoff: "passed",
      rules: ["countdown-liftoff-assumed"],
    });
    expect(written(state).lifecycleState).toBe("Active");
  });

  test("a stale countdown file falls back to Launch Library 2's net, to the minute", () => {
    const net = launch({ scheduledTZeroPrecision: { id: 0, name: "Second" } });
    const expected = {
      status: {
        timingSource: "launch-library-2",
        tZeroMs: T0 + 25 * SECOND,
        tZeroPrecision: "minute",
      },
      liftoff: "notYet",
    };
    const flagged = timing(
      T0 - 30 * MINUTE,
      [
        ...cadence(T0 - 31 * MINUTE, counting(T0)),
        read(T0 - 30 * MINUTE, counting(T0, { tZeroStale: true })),
      ],
      { launch: net },
    );
    expect(flagged).toMatchObject({
      ...expected,
      sourcesNotUsed: [{ source: "spacex-countdown", reason: "stale-flag" }],
    });
    // Inside the live window the newest read is too old after 3 minutes.
    const old = timing(
      T0 - 26 * MINUTE,
      cadence(T0 - 30 * MINUTE, counting(T0)),
      { launch: net },
    );
    expect(old).toMatchObject({
      ...expected,
      sourcesNotUsed: [{ source: "spacex-countdown", reason: "read-too-old" }],
    });
    expect(written(old)).toMatchObject({ tZeroPrecision: "minute" });
  });

  test("neither source: live timing unavailable", () => {
    const state = timing(T0 - 3 * DAY, [read(T0 - 3 * DAY, entry({}))], {
      launch: launch({ scheduledTZeroPrecision: { id: 7, name: "Month" } }),
    });
    expect(state).toEqual({
      status: { timingSource: "none" },
      scrubs: [],
      scrubOfCurrentTZero: false,
      liftoff: "unknown",
      tZeroChange: null,
      rules: ["neither-source"],
      sourcesNotUsed: [
        {
          source: "spacex-countdown",
          reason: "no-t-zero",
          detail: "TZeroLaunchDate is null",
        },
        {
          source: "launch-library-2",
          reason: "precision-not-usable",
          detail: 'net_precision is id 7, "Month"',
        },
      ],
      notRecognized: null,
    });
    expect(written(state)).toMatchObject({ timingSource: "none" });
  });

  test("what the rules do not recognize gives the safe state, even with the other source at hand", () => {
    const held = timing(
      T0 - 20 * MINUTE,
      [read(T0 - 20 * MINUTE, entry({ tZeroMs: T0, tZeroPaused: true }))],
      { launch: launch({}) },
    );
    expect(held).toMatchObject({
      status: { timingSource: "none" },
      liftoff: "unknown",
      notRecognized: {
        source: "spacex-countdown",
        reason: "held-value-missing",
        detail: "TZeroPaused is true and TZeroValue is null",
      },
    });

    // "To Be Confirmed" is in saved answers and no rule reads it yet.
    const toBeConfirmed = timing(T0 + 2 * MINUTE, [read(T0, entry({}))], {
      launch: launch({ status: { id: 8, name: "To Be Confirmed" } }),
    });
    expect(toBeConfirmed).toMatchObject({
      status: { timingSource: "none" },
      notRecognized: {
        source: "launch-library-2",
        reason: "status-not-recognized",
        detail: 'status is id 8, "To Be Confirmed"',
      },
    });
    expect(written(toBeConfirmed)).toMatchObject({ timingSource: "none" });

    // No instant a file can hold, as the stored validator allows.
    expect(
      timing(T0, [read(T0 - MINUTE, counting(Number.NaN))]).notRecognized,
    ).toMatchObject({ reason: "t-zero-out-of-range" });
    // Two reads started at the same millisecond that disagree.
    expect(
      timing(T0 - 5 * MINUTE, [
        read(T0 - 6 * MINUTE, counting(T0)),
        read(T0 - 5 * MINUTE, counting(T0)),
        read(T0 - 5 * MINUTE, entry({})),
      ]).notRecognized,
    ).toMatchObject({ reason: "simultaneous-reads-disagree" });
  });

  // The four states the review found given with confidence and wrong.
  const unrecognized = (state: TimingState, reason: string) => {
    expect(state).toMatchObject({
      status: { timingSource: "none" },
      liftoff: "unknown",
      scrubs: [],
      notRecognized: { reason },
    });
    expect(written(state)).toMatchObject({ timingSource: "none" });
  };

  test.each<[string, () => TimingState, string]>([
    [
      "a hold that ends past T-zero with the planned T-zero still given",
      () => {
        const reads = cadence(T0 - 10 * MINUTE, counting(T0));
        for (let at = T0 - 9 * MINUTE; at <= T0 + 30 * MINUTE; at += MINUTE) {
          reads.push(
            read(
              at,
              entry({ tZeroMs: T0, tZeroPaused: true, tZeroValue: -540 }),
            ),
          );
        }
        reads.push(read(T0 + 31 * MINUTE, counting(T0)));
        return timing(T0 + 31 * MINUTE + 5 * SECOND, reads);
      },
      "hold-ended-without-new-t-zero",
    ],
    [
      "a scrubbed T-zero given again after it passed",
      () =>
        timing(T0 + 2 * MINUTE + SECOND, [
          ...cadence(T0 - 6 * MINUTE, counting(T0)),
          read(T0 - 5 * MINUTE, entry({})),
          read(T0 + 2 * MINUTE, counting(T0)),
        ]),
      "scrubbed-t-zero-returned",
    ],
    [
      "a T-zero cleared at or after T-zero, whatever Launch Library 2 says",
      () =>
        timing(
          T0 + 6 * SECOND,
          [
            ...cadence(T0 - MINUTE, counting(T0)),
            read(T0 + 5 * SECOND, entry({})),
          ],
          {
            launch: launch({
              scheduledTZeroMs: T0,
              status: { id: 3, name: "Launch Successful" },
            }),
          },
        ),
      "t-zero-cleared-after-t-zero",
    ],
    [
      "Launch Library 2's launched status with net still to come",
      () =>
        timing(T0 - 30 * MINUTE, [], {
          launch: launch({
            scheduledTZeroMs: T0 + 2 * DAY,
            status: { id: 3, name: "Launch Successful" },
          }),
        }),
      "launched-with-net-ahead",
    ],
    [
      "a T-zero first given when it is already past, whatever Launch Library 2 says",
      () =>
        timing(
          T0 - 4 * MINUTE,
          [
            ...cadence(T0 - 6 * MINUTE, counting(T0)),
            read(T0 - 5 * MINUTE, counting(T0 - 20 * MINUTE)),
          ],
          { launch: launch({}) },
        ),
      "t-zero-first-given-after-itself",
    ],
    [
      "a T-zero the file moved away from, given again by one old copy",
      () =>
        timing(T0 + 95 * SECOND, [
          ...cadence(T0 - 2 * MINUTE, counting(T0)),
          read(T0 - MINUTE, counting(T0 + 20 * MINUTE)),
          read(T0, counting(T0 + 20 * MINUTE)),
          read(T0 + 90 * SECOND, counting(T0)),
        ]),
      "t-zero-given-again",
    ],
  ])("%s is not liftoff", (_what, state, reason) => {
    unrecognized(state(), reason);
  });

  test("over generated timelines, liftoff is taken only at a T-zero first given before it, never held, scrubbed, cleared or replaced, and read unpaused a minute after it", () => {
    // A seeded generator, so every run tries the same timelines.
    let seed = 20261117;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
    const pick = <T>(choices: readonly T[]): T =>
      choices[Math.floor(random() * choices.length)] as T;
    const states: readonly (CountdownEntry | null | undefined)[] = [
      counting(T0),
      counting(T0 + 20 * MINUTE),
      counting(T0 - 20 * MINUTE),
      entry({ tZeroMs: T0, tZeroPaused: true, tZeroValue: -300 }),
      entry({ tZeroMs: T0 + 20 * MINUTE, tZeroPaused: true, tZeroValue: -60 }),
      entry({}),
      null,
      undefined,
    ];
    let passed = 0;
    for (let run = 0; run < 3000; run++) {
      const reads: CountdownSighting[] = [];
      let at = T0 - 70 * MINUTE + Math.floor(random() * 50) * MINUTE;
      // Mostly a count to T0, which some timelines leave for another state.
      let state = random() < 0.6 ? states[0] : pick(states);
      const count = 10 + Math.floor(random() * 50);
      for (let index = 0; index < count; index++) {
        if (random() < 0.08) state = pick(states);
        reads.push(read(at, state));
        at += (1 + Math.floor(random() * 150)) * SECOND;
      }
      const result = timing(at + Math.floor(random() * 4) * MINUTE, reads);
      written(result);
      if (
        result.liftoff !== "passed" ||
        result.status.timingSource !== "spacex-countdown"
      ) {
        continue;
      }
      passed += 1;
      const tZero = result.status.tZeroMs;
      const given = reads.flatMap((r) =>
        r.entry === undefined || r.entry === null
          ? []
          : [{ triedAt: r.triedAt, entry: r.entry }],
      );
      const first = given.findIndex((r) => r.entry.tZeroMs === tZero);
      expect(given[first]?.triedAt).toBeLessThan(tZero);
      // From its first read on, every read gives it, never paused: it was
      // never held, scrubbed, cleared or replaced.
      for (const later of given.slice(first)) {
        expect(later.entry.tZeroMs).toBe(tZero);
        expect(later.entry.tZeroPaused).toBe(false);
      }
      expect(
        given.some(
          (r) => r.entry.tZeroMs === tZero && r.triedAt >= tZero + MINUTE,
        ),
      ).toBe(true);
    }
    // The property is not empty: some timelines do give liftoff.
    expect(passed).toBeGreaterThan(100);
  });
});

describe("option E: a liftoff Launch Library 2 reports while the countdown file times the mission", () => {
  // Counting to T0 and still giving it unpaused after T0, as USSF-317's file
  // did through its liftoff on 2026-11-21.
  const unchanged = cadence(T0 + 3 * MINUTE, counting(T0));
  // The window opens and closes at net, so only the tolerance applies.
  const at = (status: LaunchLibrary2Launch["status"], netMs = T0) =>
    timing(T0 + 3 * MINUTE, unchanged, {
      launch: launch({
        status,
        scheduledTZeroMs: netMs,
        scheduledTZeroPrecision: { id: 0, name: "Second" },
        launchWindow: { openMs: netMs, closeMs: netMs },
      }),
    });

  test.each([
    ["Launch in Flight", { id: 6, name: "Launch in Flight" }],
    ["Launch Successful", { id: 3, name: "Launch Successful" }],
    ["Payload Deployed", { id: 9, name: "Payload Deployed" }],
    ["Launch Failure", { id: 4, name: "Launch Failure" }],
  ])("%s at the countdown file's T-zero is a reported liftoff", (_, status) => {
    const state = at(status);
    expect(state).toMatchObject({
      status: { timingSource: "spacex-countdown", tZeroMs: T0 },
      liftoff: "passed",
      rules: ["countdown-liftoff-assumed", "launch-library-2-liftoff-reported"],
    });
    expect(written(state).lifecycleState).toBe("Active");
  });

  test("not taken: still Go for Launch (a late scrub or hold the file does not show), a net a minute away, a status no answer has shown, or a hold", () => {
    const assumed = {
      liftoff: "passed",
      rules: ["countdown-liftoff-assumed"],
    };
    expect(at({ id: 1, name: "Go for Launch" })).toMatchObject(assumed);
    expect(at({ id: 6, name: "Launch in Flight" }, T0 + MINUTE)).toMatchObject(
      assumed,
    );
    expect(at({ id: 6, name: "Launch in Flight" }, T0 - MINUTE)).toMatchObject(
      assumed,
    );
    expect(at({ id: 7, name: "Launch was a Partial Failure" })).toMatchObject(
      assumed,
    );
    // Unconfirmed, a minute after T-zero: reported once the library says so.
    expect(
      timing(T0 + 30 * SECOND, cadence(T0 + 30 * SECOND, counting(T0)), {
        launch: launch({
          status: { id: 6, name: "Launch in Flight" },
          scheduledTZeroMs: T0,
        }),
      }),
    ).toMatchObject({
      liftoff: "passed",
      rules: [
        "countdown-counting",
        "countdown-liftoff-unconfirmed",
        "launch-library-2-liftoff-reported",
      ],
    });
    // A hold is the countdown file's alone, whatever the library says.
    const held = [
      ...cadence(T0 - 2 * MINUTE, counting(T0)),
      read(
        T0 - MINUTE,
        entry({ tZeroMs: T0, tZeroPaused: true, tZeroValue: -60 }),
      ),
    ];
    expect(
      timing(T0 + MINUTE, held, {
        launch: launch({
          status: { id: 6, name: "Launch in Flight" },
          scheduledTZeroMs: T0,
        }),
      }),
    ).toMatchObject({ liftoff: "notYet", rules: ["countdown-hold"] });
  });

  test("the tolerance: a net less than a minute from the countdown file's T-zero, either way, across a minute's end", () => {
    // NROL-136's net, 12:16:00 to the minute, as Launch Library 2 gave it.
    const net = Date.parse("2026-11-22T12:16:00Z");
    const reported = (netMs: number, tZeroMs: number) =>
      launchReportedAt(
        {
          launch: launch({
            status: { id: 6, name: "Launch in Flight" },
            scheduledTZeroMs: netMs,
            scheduledTZeroPrecision: { id: 1, name: "Minute" },
          }),
          lastReadAtMs: tZeroMs + 2 * MINUTE,
        },
        tZeroMs,
        tZeroMs + 3 * MINUTE,
      ).reported;
    // A countdown T-zero of 12:15:58, in the minute before, and 12:16:40.
    expect(reported(net, net - 2 * SECOND)).toBe(true);
    expect(reported(net, net + 40 * SECOND)).toBe(true);
    // A net of 12:17:30 against a T-zero of 12:16:00: another attempt.
    expect(reported(Date.parse("2026-11-22T12:17:30Z"), net)).toBe(false);
    // The minute's end: a millisecond either side of 12:16:00 is taken,
    // and a full minute either way is not.
    expect(reported(net, net - 1)).toBe(true);
    expect(reported(net - 1, net)).toBe(true);
    expect(reported(net, net - MINUTE)).toBe(false);
    expect(reported(net, net + MINUTE)).toBe(false);
  });

  test("Launch in Flight and Launch Failure on Launch Library 2's own time are launched statuses too", () => {
    for (const status of [
      { id: 6, name: "Launch in Flight" },
      { id: 4, name: "Launch Failure" },
    ]) {
      expect(
        timing(T0 + 5 * MINUTE, [], {
          launch: launch({ status, scheduledTZeroMs: T0 }),
        }),
      ).toMatchObject({
        status: { timingSource: "launch-library-2", tZeroMs: T0 },
        liftoff: "passed",
        rules: ["launch-library-2-liftoff-reported"],
      });
    }
  });
});
