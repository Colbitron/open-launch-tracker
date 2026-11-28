import {
  FIRST_REVISIONS,
  parseStatusFile,
  publishMission,
  serializeStatusFile,
} from "@open-launch-tracker/flight-model";
import { composerConditions } from "../publisher/composer-alerts";
import { fromGeneratedRecord } from "../publisher/data-folder";
import { beforeAll, describe, expect, test } from "vitest";
import { generationReferences } from "../publisher/data-folder";
import {
  countdownEntry,
  FUTURE_T_ZERO_MS,
  listEntry,
  PRESENT_MS,
  sl1042MissionDetail,
} from "../generation/test-rows";
import { generateUpcoming } from "../generation/upcoming";
import type { TimingState } from "../live-timing";
import { COUNTDOWN_SCRUB_REPORTER } from "../live-timing";
import {
  composeStatus,
  type ComposerAnswer,
  type ComposerInput,
  type GeneratedRecordAnswer,
} from "./compose-status";

// The composer's decisions over one generated record, sl-10-42's
// committed detail under an invented link, from SLC-40, where rule 2 lays
// a whole orbit in from the table of known orbits, and hand-made
// interpreter states: the table below is what the composer decides from
// each. What the interpreter concludes from the stores is its own tests'.
// As the scheduled publisher does, the record is built once, about a
// second, and passed to the composer (`built`), so that each of the many
// compositions below is quick.

const LINK = "sl-10-99";
const T = FUTURE_T_ZERO_MS;
const MINUTE = 60_000;
const DAY = 86_400_000;

let generated: GeneratedRecordAnswer;
let built: NonNullable<ComposerInput["built"]>;

beforeAll(async () => {
  const result = await generateUpcoming(
    {
      presentMs: PRESENT_MS,
      missionList: {
        version: 1,
        readInFull: true,
        fetchedAt: PRESENT_MS - MINUTE,
        entries: [
          { link: LINK, occurrence: 0, listed: true, entry: listEntry(LINK) },
        ],
      },
      countdown: {
        version: 2,
        fetchedAt: PRESENT_MS - MINUTE,
        entries: [countdownEntry(`CORRELATION-${LINK}`, T)],
      },
      launches: [],
      details: new Map([
        [LINK, { version: 4, changedAt: 5, detail: sl1042MissionDetail() }],
      ]),
      heldMatches: null,
    },
    generationReferences(),
    (text) => Promise.resolve(`digest of ${String(text.length)}`),
  );
  const [mission] = result.missions;
  if (mission?.recordText == null) throw new Error("no record generated");
  if (
    !mission.reports.some(({ code }) => code === "orbit-laid-from-known-orbit")
  )
    throw new Error("rule 2 did not lay the fixture's orbit in");
  const run = {
    runId: "run-1",
    at: PRESENT_MS,
    presentMs: PRESENT_MS,
    timing: mission.timing,
    inputs: { fetchedAt: mission.inputs.fetchedAt, launch: null },
  };
  generated = {
    latest: { ...run, outcome: "generated" },
    notConsidered: null,
    record: {
      text: mission.recordText,
      sha256: "the record's digest",
      runId: "run-1",
      firstMadeAt: PRESENT_MS,
      lastMadeAt: PRESENT_MS,
      timing: mission.timing,
      inputs: run.inputs,
    },
  };
  const read = fromGeneratedRecord(LINK, JSON.parse(mission.recordText));
  built = {
    read,
    mission: publishMission(read.input, {
      publishedAtMs: PRESENT_MS,
      revisions: FIRST_REVISIONS,
    }),
  };
});

/** An interpreter state, `notYet` from the countdown file unless given otherwise. */
function timing(parts: Partial<TimingState> = {}): TimingState {
  return {
    status: {
      timingSource: "spacex-countdown",
      tZeroMs: T,
      tZeroPrecision: "second",
    },
    scrubs: [],
    scrubOfCurrentTZero: false,
    liftoff: "notYet",
    tZeroChange: null,
    rules: ["countdown-counting"],
    sourcesNotUsed: [],
    notRecognized: null,
    ...parts,
  };
}

const LAUNCH_LIBRARY_2_AT_T = {
  timingSource: "launch-library-2",
  tZeroMs: T,
  tZeroPrecision: "minute",
} as const;
const SCRUB_OF_T = {
  kind: "scrub",
  reportedBy: COUNTDOWN_SCRUB_REPORTER,
  canceledTZeroMs: T,
} as const;

/** Composes with the mission built once (`built`), or, where `built` is `null`, built by the composer itself. */
function compose(
  presentMs: number,
  state: TimingState,
  {
    built: passed = built,
    ...more
  }: Partial<Omit<ComposerInput, "built">> & {
    built?: ComposerInput["built"] | null;
  } = {},
): ComposerAnswer {
  return composeStatus({
    missionId: LINK,
    presentMs,
    generated,
    timing: state,
    sourcesLastAnsweredMs: {
      "spacex-countdown": presentMs - 10_000,
      "spacex-mission-list": presentMs - MINUTE,
      "launch-library-2": null,
    },
    settings: null,
    previousText: null,
    ...(passed === null ? {} : { built: passed }),
    ...more,
  });
}

/** A status file the publisher last published, Active or Ended, from Launch Library 2's report at `tZeroMs`. */
function after(lifecycleState: "Active" | "Ended", tZeroMs = T): string {
  const answer = compose(
    T + 20 * MINUTE,
    timing({
      status: LAUNCH_LIBRARY_2_AT_T,
      liftoff: "passed",
      rules: ["launch-library-2-liftoff-reported"],
    }),
  );
  if (answer.outcome !== "composed") throw new Error(answer.message);
  return serializeStatusFile({ ...answer.status, lifecycleState, tZeroMs });
}

describe("the composer's decisions", () => {
  // [what, present, interpreter state, settings, lifecycle, timing source, T-zero, an alert]
  const rows: [
    string,
    number,
    () => TimingState,
    ComposerInput["settings"],
    string,
    string,
    number | null,
    string | null,
  ][] = [
    [
      "counting, a day before T-zero",
      T - DAY,
      () => timing(),
      null,
      "Upcoming",
      "spacex-countdown",
      T,
      null,
    ],
    [
      "held",
      T - MINUTE,
      () =>
        timing({
          status: {
            timingSource: "spacex-countdown",
            tZeroMs: T,
            tZeroPrecision: "second",
            hold: { missionClockSeconds: -60 },
          },
          rules: ["countdown-hold"],
        }),
      null,
      "Upcoming",
      "spacex-countdown",
      T,
      null,
    ],
    [
      "Launch Library 2's time, 30 s after it, unconfirmed: the clock runs, the mission stays Upcoming",
      T + 30_000,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "unconfirmed",
          rules: ["launch-library-2-liftoff-unconfirmed"],
        }),
      null,
      "Upcoming",
      "launch-library-2",
      T,
      null,
    ],
    [
      "neither source: live timing unavailable",
      T - DAY,
      () =>
        timing({
          status: { timingSource: "none" },
          liftoff: "unknown",
          rules: ["neither-source"],
        }),
      null,
      "Upcoming",
      "none",
      null,
      null,
    ],
    [
      "not recognized: unavailable, with an alert",
      T - MINUTE,
      () =>
        timing({
          status: { timingSource: "none" },
          liftoff: "unknown",
          rules: [],
          notRecognized: {
            source: "spacex-countdown",
            reason: "held-value-missing",
            detail: "TZeroPaused true, TZeroValue null",
          },
        }),
      null,
      "Upcoming",
      "none",
      null,
      "timingNotRecognized",
    ],
    [
      "a scrub of the current T-zero wins over an unconfirmed liftoff, and its T-zero is withheld",
      T + 30_000,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "unconfirmed",
          scrubs: [SCRUB_OF_T],
          scrubOfCurrentTZero: true,
          rules: [
            "launch-library-2-liftoff-unconfirmed",
            "countdown-scrub-t-zero-cleared",
          ],
        }),
      null,
      "Upcoming",
      "none",
      null,
      "timingWithheldForAScrub",
    ],
    [
      "a reported launch at a T-zero the reads show scrubbed: Upcoming, unavailable",
      T + 20 * MINUTE,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "passed",
          scrubs: [SCRUB_OF_T],
          scrubOfCurrentTZero: true,
          rules: [
            "launch-library-2-liftoff-reported",
            "countdown-scrub-t-zero-cleared",
          ],
        }),
      null,
      "Upcoming",
      "none",
      null,
      "launchReportedAgainstAScrub",
    ],
    [
      "an earlier attempt's scrub, a new T-zero counting: the scrub is not published",
      T - DAY,
      () =>
        timing({
          scrubs: [{ ...SCRUB_OF_T, canceledTZeroMs: T - 2 * DAY }],
          rules: [
            "countdown-counting",
            "countdown-t-zero-changed",
            "countdown-scrub-t-zero-past-window",
          ],
        }),
      null,
      "Upcoming",
      "spacex-countdown",
      T,
      null,
    ],
    [
      "liftoff reported by Launch Library 2, during the flight: Active",
      T + 20 * MINUTE,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "passed",
          rules: ["launch-library-2-liftoff-reported"],
        }),
      null,
      "Active",
      "launch-library-2",
      T,
      null,
    ],
    [
      "liftoff reported, a day later: Ended by the rule",
      T + DAY,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "passed",
          rules: ["launch-library-2-liftoff-reported"],
        }),
      null,
      "Ended",
      "launch-library-2",
      T,
      null,
    ],
    [
      "liftoff assumed from the countdown file: not shown, Upcoming with the clock running",
      T + 20 * MINUTE,
      () =>
        timing({
          liftoff: "passed",
          rules: ["countdown-counting", "countdown-liftoff-assumed"],
        }),
      null,
      "Upcoming",
      "spacex-countdown",
      T,
      "liftoffAssumedNotShown",
    ],
    [
      "liftoff assumed, with a settings entry: Upcoming all the same, as an entry says nothing of liftoff",
      T + DAY,
      () =>
        timing({
          liftoff: "passed",
          rules: ["countdown-counting", "countdown-liftoff-assumed"],
        }),
      { changeId: "change-3", lifecycle: { kind: "keep-active" } },
      "Upcoming",
      "spacex-countdown",
      T,
      "liftoffAssumedNotShown",
    ],
    [
      "liftoff reported, a day later, kept Active by its settings entry: Active",
      T + DAY,
      () =>
        timing({
          status: LAUNCH_LIBRARY_2_AT_T,
          liftoff: "passed",
          rules: ["launch-library-2-liftoff-reported"],
        }),
      { changeId: "change-1", lifecycle: { kind: "keep-active" } },
      "Active",
      "launch-library-2",
      T,
      null,
    ],
    [
      "kept Active by its settings entry, before T-zero: Upcoming all the same",
      T - DAY,
      () => timing(),
      { changeId: "change-2", lifecycle: { kind: "keep-active" } },
      "Upcoming",
      "spacex-countdown",
      T,
      null,
    ],
  ];

  test.each(rows)(
    "%s",
    (_what, presentMs, state, settings, lifecycle, source, tZeroMs, alert) => {
      const answer = compose(presentMs, state(), { settings });
      if (answer.outcome !== "composed") throw new Error(answer.message);
      // The text is what the library's own reader accepts.
      expect(parseStatusFile(answer.text)).toEqual(answer.status);
      expect(answer.status).toMatchObject({
        lifecycleState: lifecycle,
        timingSource: source,
        outcomes: [],
      });
      expect(answer.status.tZeroMs ?? null).toBe(tZeroMs);
      expect(answer.account.toAlert.map(({ kind }) => kind)).toEqual(
        alert === null ? [] : [alert],
      );
      // The interpreter's own account is kept whole, inferred scrubs with it.
      expect(answer.account.interpreter.rules).toEqual(state().rules);
      expect(answer.account.scrubsNotPublished).toEqual(state().scrubs);
    },
  );

  test("the library alone, from the record's T-zero, would call a scrubbed mission Ended", () => {
    const answer = compose(
      T + DAY,
      timing({
        status: { timingSource: "none" },
        liftoff: "unknown",
        rules: ["neither-source"],
      }),
    );
    expect(answer).toMatchObject({
      outcome: "composed",
      status: { lifecycleState: "Upcoming", timingSource: "none" },
      account: { record: { libraryLifecycleFromRecordTZero: "Ended" } },
    });
  });

  test("after liftoff, the lifecycle and the status follow the interpreter's T-zero, not the record's", () => {
    const actualMs = T + 2 * DAY;
    const answer = compose(
      actualMs + 20 * MINUTE,
      timing({
        status: { ...LAUNCH_LIBRARY_2_AT_T, tZeroMs: actualMs },
        liftoff: "passed",
        rules: ["launch-library-2-liftoff-reported"],
      }),
    );
    expect(answer).toMatchObject({
      outcome: "composed",
      status: { lifecycleState: "Active", tZeroMs: actualMs },
      // From the record's T-zero, two days earlier, the flight is long over.
      account: { record: { libraryLifecycleFromRecordTZero: "Ended" } },
    });
  });

  test("every Falcon 9 record is events-only: the status names a trajectory file with no trajectory", () => {
    const answer = compose(T - DAY, timing());
    if (answer.outcome !== "composed") throw new Error(answer.message);
    expect(answer.status.trajectoryFile).toMatchObject({
      revision: 1,
      upgraded: [],
    });
    expect(answer.status.sourcesLastAnsweredMs).toEqual({
      "spacex-countdown": T - DAY - 10_000,
      "spacex-mission-list": T - DAY - MINUTE,
    });
  });
});

describe("the composer's refusals", () => {
  const rows: [string, () => ComposerAnswer, string][] = [
    [
      "never considered",
      () => compose(T - DAY, timing(), { generated: null }),
      "never-considered",
    ],
    [
      "a hand-written record",
      () =>
        compose(T - DAY, timing(), {
          generated: {
            ...generated,
            latest: { ...generated.latest, outcome: "handWritten" },
            record: null,
          },
        }),
      "hand-written",
    ],
    [
      "no record, the detail not stored",
      () =>
        compose(T - DAY, timing(), {
          generated: {
            ...generated,
            latest: { ...generated.latest, outcome: "awaitingDetail" },
            record: null,
          },
        }),
      "no-record",
    ],
    [
      "no longer listed",
      () =>
        compose(T - DAY, timing(), {
          generated: {
            ...generated,
            notConsidered: {
              runId: "run-2",
              at: 1,
              presentMs: 1,
              reason: "notListed",
              note: "no listed entry has the link",
            },
          },
        }),
      "not-listed",
    ],
    [
      "a record the library refuses",
      () =>
        compose(T - DAY, timing(), {
          generated: {
            ...generated,
            record: generated.record && { ...generated.record, text: "{}" },
          },
          built: null,
        }),
      "record-not-read",
    ],
    [
      "Ended before, and Active by the rule now: an Ended mission is not refreshed",
      () =>
        compose(
          T + 20 * MINUTE,
          timing({
            status: LAUNCH_LIBRARY_2_AT_T,
            liftoff: "passed",
            rules: ["launch-library-2-liftoff-reported"],
          }),
          { previousText: after("Ended") },
        ),
      "ended-is-not-refreshed",
    ],
    [
      "a stored status file the library's reader refuses",
      () => compose(T - DAY, timing(), { previousText: "{}" }),
      "previous-not-read",
    ],
    [
      "a settings entry's end before T-zero",
      () =>
        compose(
          T + DAY,
          timing({
            status: LAUNCH_LIBRARY_2_AT_T,
            liftoff: "passed",
            rules: ["launch-library-2-liftoff-reported"],
          }),
          {
            settings: {
              changeId: "c",
              lifecycle: {
                kind: "end",
                endsAt: "2030-01-01T00:00:00Z",
                endsAtMs: T - DAY,
              },
            },
          },
        ),
      "settings-end-before-t-zero",
    ],
  ];
  test.each(rows)("%s", (_what, answer, code) => {
    const got = answer();
    expect(got).toMatchObject({ outcome: "refused", code });
    expect(got.account.toAlert.at(-1)?.kind).toBe("refused");
  });

  test("an older record is composed from, and said so", () => {
    const answer = compose(T - DAY, timing(), {
      generated: {
        ...generated,
        latest: { ...generated.latest, runId: "run-2", outcome: "refused" },
      },
    });
    expect(answer).toMatchObject({
      outcome: "composed",
      account: {
        record: { olderThanLatestRun: true },
        toAlert: [{ kind: "recordOlderThanLatestRun" }],
      },
    });
  });
});

describe("the scheduled publisher's use of the composer", () => {
  test("a mission built once and passed in composes the same status as one the composer builds itself", () => {
    const passed = compose(T - 2 * MINUTE, timing());
    expect(passed).toEqual(compose(T - 2 * MINUTE, timing(), { built: null }));
    expect(passed.outcome).toBe("composed");
  });

  test("tells of a refusal and of each notice once, by a signature with nothing volatile, and of Launch Library 2 not recognized only inside the live window", () => {
    const notRecognized = (at: number) =>
      compose(
        at,
        timing({
          status: { timingSource: "none" },
          liftoff: "unknown",
          rules: [],
          notRecognized: {
            source: "launch-library-2",
            reason: "status-not-recognized",
            detail: `"To Be Confirmed", read at ${new Date(at).toISOString()}`,
          },
        }),
      );
    expect(composerConditions(LINK, notRecognized(T - DAY), false)).toEqual([]);
    const [inside] = composerConditions(LINK, notRecognized(T - MINUTE), true);
    const [later] = composerConditions(LINK, notRecognized(T - 30_000), true);
    expect(inside).toMatchObject({
      kind: "statusNotice",
      key: "notice:timingNotRecognized:launch-library-2:status-not-recognized",
    });
    expect(later?.message).not.toBe(inside?.message);
    expect(later?.signature).toBe(inside?.signature);

    const previous = compose(
      T + MINUTE,
      timing({
        liftoff: "passed",
        rules: ["launch-library-2-liftoff-reported"],
        status: LAUNCH_LIBRARY_2_AT_T,
      }),
    );
    if (previous.outcome !== "composed") throw new Error(previous.message);
    // A liftoff once published is kept, with a notice while the
    // interpreter no longer gives it.
    const kept = compose(T + 2 * MINUTE, timing({ liftoff: "unknown" }), {
      previousText: previous.text,
    });
    expect(kept.outcome).toBe("composed");
    expect(composerConditions(LINK, kept, true)).toEqual([
      expect.objectContaining({
        kind: "statusNotice",
        key: "notice:liftoffKeptFromPublished",
      }),
    ]);
    // A refusal is told once, by its code alone.
    const refused = compose(
      T + 20 * MINUTE,
      timing({
        liftoff: "passed",
        status: LAUNCH_LIBRARY_2_AT_T,
        rules: ["launch-library-2-liftoff-reported"],
      }),
      {
        previousText: after("Ended"),
      },
    );
    expect(refused.outcome).toBe("refused");
    expect(composerConditions(LINK, refused, true)).toEqual([
      expect.objectContaining({
        kind: "publishRefused",
        key: "composer",
        signature: `${LINK}: the status composer refuses its status file (ended-is-not-refreshed)`,
      }),
    ]);
  });

  test("holds a liftoff taken and not shown while Launch Library 2's read after T-zero is still due, and tells it once that read left the mission Upcoming", () => {
    const assumed = (at: number) => {
      const answer = compose(
        at,
        timing({
          liftoff: "passed",
          rules: ["countdown-counting", "countdown-liftoff-assumed"],
        }),
      );
      expect(answer.account.toAlert).toMatchObject([
        { kind: "liftoffAssumedNotShown" },
      ]);
      return answer;
    };
    const told = (at: number, lastReadAtMs: number | null) =>
      composerConditions(LINK, assumed(at), true, {
        lastReadAtMs,
        presentMs: at,
      }).map(({ key }) => key);
    const beforeT = T - 4 * MINUTE;
    // Held: the last read was before T-zero, and the next is due.
    expect(told(T + 2 * MINUTE, beforeT)).toEqual([]);
    expect(told(T + 39 * MINUTE, beforeT)).toEqual([]);
    // No read since T-zero by 40 minutes after it: told.
    expect(told(T + 40 * MINUTE, beforeT)).toEqual([
      "notice:liftoffAssumedNotShown",
    ]);
    // A read since T-zero that left the mission Upcoming: told.
    expect(told(T + 5 * MINUTE, T + 4 * MINUTE)).toEqual([
      "notice:liftoffAssumedNotShown",
    ]);
    // No launch matched or read: no report can come, so told as before.
    expect(told(T + 2 * MINUTE, null)).toEqual([
      "notice:liftoffAssumedNotShown",
    ]);
    // Without the reads' times, as before.
    expect(
      composerConditions(LINK, assumed(T + 2 * MINUTE), true).map(
        ({ key }) => key,
      ),
    ).toEqual(["notice:liftoffAssumedNotShown"]);
  });
});

describe("a liftoff once published is remembered (option E)", () => {
  // Each would otherwise be a refusal, and an Active mission refused so
  // would never reach Ended.
  const rows: [string, () => ComposerAnswer][] = [
    [
      "Active before, and now no timing: the published file stands",
      () =>
        compose(
          T + 30 * MINUTE,
          timing({
            status: { timingSource: "none" },
            liftoff: "unknown",
            rules: [],
            notRecognized: {
              source: "spacex-countdown",
              reason: "changed-after-liftoff",
              detail: "paused",
            },
          }),
          {
            previousText: after("Active"),
          },
        ),
    ],
    [
      "Active before, at another T-zero",
      () =>
        compose(
          T + 30 * MINUTE,
          timing({
            status: LAUNCH_LIBRARY_2_AT_T,
            liftoff: "passed",
            rules: ["launch-library-2-liftoff-reported"],
          }),
          {
            previousText: after("Active", T - MINUTE),
          },
        ),
    ],
    [
      "Active before, and now a liftoff only assumed with no settings entry",
      () =>
        compose(
          T + 30 * MINUTE,
          timing({
            liftoff: "passed",
            rules: ["countdown-counting", "countdown-liftoff-assumed"],
          }),
          {
            previousText: after("Active"),
          },
        ),
    ],
  ];
  test.each(rows)(
    "%s: Active at the published T-zero, with a notice",
    (_what, answer) => {
      const got = answer();
      if (got.outcome !== "composed") throw new Error(got.message);
      expect(got.status).toMatchObject({
        lifecycleState: "Active",
        timingSource: "launch-library-2",
      });
      // The published T-zero, a minute before T where the interpreter now
      // gives T.
      expect(got.status.tZeroMs).toBe(
        _what.includes("another T-zero") ? T - MINUTE : T,
      );
      expect(got.account.projectChoices).toContain(
        "liftoff-remembered-from-the-published-file",
      );
      expect(got.account.toAlert.map(({ kind }) => kind)).toEqual([
        "liftoffKeptFromPublished",
      ]);
      expect(got.endsAtMs).toBeGreaterThan(T + 30 * MINUTE);
    },
  );

  test("and goes on to Ended by the rule from its T-zero, through a lapsed read", () => {
    const lapsed = timing({
      status: { timingSource: "none" },
      liftoff: "unknown",
      rules: ["neither-source"],
    });
    const active = compose(T + 30 * MINUTE, lapsed, {
      previousText: after("Active"),
    });
    if (active.outcome !== "composed" || active.endsAtMs === null)
      throw new Error("not composed Active");
    const ended = compose(active.endsAtMs, lapsed, {
      previousText: active.text,
    });
    expect(ended).toMatchObject({
      outcome: "composed",
      status: { lifecycleState: "Ended" },
      endsAtMs: null,
    });
  });
});
