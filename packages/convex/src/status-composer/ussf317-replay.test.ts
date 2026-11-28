// USSF-317's real night, 2026-11-21, replayed through the interpreter and
// the composer as the scheduled publisher calls them: the countdown file's
// tries, Launch Library 2's stored launch and its query's reads, from the
// excerpt of the recording in data/snapshots/recordings/ussf317-liftoff.
// The recording kept no countdown file body, so its one answer from
// 18:51 UTC on 11-20 to 06:18:42 UTC is the entry the published status
// file gave (T-zero 04:20:35 UTC to the second, counting, unpaused); what
// the next answer held is not known, and the test tries what it might be.
// The record is the composer tests' one, sl-10-42's committed detail under
// USSF-317's link, its timeline cut to end, as USSF-317's did, 501 s after
// T-zero.
import { parseStatusFile } from "@open-launch-tracker/flight-model";
import { beforeAll, describe, expect, test } from "vitest";
import excerpt from "../../../../data/snapshots/recordings/ussf317-liftoff/liftoff-excerpt.json";
import {
  countdownEntry,
  listEntry,
  sl1042MissionDetail,
} from "../generation/test-rows";
import { generateUpcoming } from "../generation/upcoming";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import { interpretTiming, type CountdownSighting } from "../live-timing";
import { generationReferences } from "../publisher/data-folder";
import type { CountdownEntry } from "../spacex";
import {
  composeStatus,
  type ComposerAnswer,
  type GeneratedRecordAnswer,
} from "./compose-status";

const LINK = "ussf317";
const CORRELATION = `CORRELATION-${LINK}`;
const T = Date.parse("2026-11-21T04:20:35Z");
const LAST_PLANNED_EVENT_SECONDS = 501;
const ENDED_AT = T + LAST_PLANNED_EVENT_SECONDS * 1000;

/** The countdown file's answers, by the excerpt's keys. */
type AnswerB = CountdownEntry | null | undefined;
function sightingsAt(presentMs: number, answerB: AnswerB): CountdownSighting[] {
  return excerpt.countdownTries
    .filter(([triedAt]) => Number(triedAt) <= presentMs)
    .map(([triedAt, outcomeKind, answer]) => {
      const sighting = {
        triedAt: Number(triedAt),
        outcomeKind: String(outcomeKind),
      };
      if (answer === "A")
        return { ...sighting, entry: countdownEntry(CORRELATION, T) };
      return answerB === undefined ? sighting : { ...sighting, entry: answerB };
    });
}

/** The stored launch at `presentMs`, as the store held it then, and its query's last read. */
function launchAt(presentMs: number, statusesUntil: number) {
  const state = excerpt.launchLibrary2States
    .filter(
      ({ storedAtMs }) =>
        storedAtMs <= presentMs && storedAtMs <= statusesUntil,
    )
    .at(-1);
  if (state === undefined) return null;
  const lastReadAtMs = Math.max(
    ...excerpt.upcomingQueryStoredAtMs.filter((at) => at <= presentMs),
  );
  const launch: LaunchLibrary2Launch = {
    id: "76617033-4dc0-4448-b50c-e5b0d5a18539",
    name: "Falcon 9 Block 5 | USSF-317",
    status: state.status,
    lastUpdatedMs: state.storedAtMs,
    scheduledTZeroMs: state.netMs,
    scheduledTZeroPrecision: state.netPrecision,
    launchWindow: { openMs: state.netMs, closeMs: state.netMs },
    pad: null,
    rocketName: null,
    mission: null,
    spaceXInfoUrls: [],
    spaceXUpdateUrls: [],
    failReason: null,
    stages: [],
  };
  return { launch, lastReadAtMs };
}

let generated: GeneratedRecordAnswer;

beforeAll(async () => {
  const detail = sl1042MissionDetail();
  const cut = {
    ...detail,
    postLaunchTimeline: (detail.postLaunchTimeline ?? [])
      .filter(({ missionClockSeconds }) => missionClockSeconds < 500)
      .concat({
        id: 99_002,
        time: "00:08:21",
        missionClockSeconds: LAST_PLANNED_EVENT_SECONDS,
        description: "2nd stage engine cutoff (SECO-1)",
      }),
  };
  const madeAt = T - 3 * 3_600_000;
  const result = await generateUpcoming(
    {
      presentMs: madeAt,
      missionList: {
        version: 1,
        readInFull: true,
        fetchedAt: madeAt,
        entries: [
          {
            link: LINK,
            occurrence: 0,
            listed: true,
            entry: listEntry(LINK, { launchDate: "2026-11-21" }),
          },
        ],
      },
      countdown: {
        version: 2,
        fetchedAt: madeAt,
        entries: [countdownEntry(CORRELATION, T)],
      },
      launches: [],
      details: new Map([[LINK, { version: 4, changedAt: 5, detail: cut }]]),
      heldMatches: null,
    },
    generationReferences(),
    (text) => Promise.resolve(`digest of ${String(text.length)}`),
  );
  const [mission] = result.missions;
  if (mission?.recordText == null) throw new Error("no record generated");
  const run = {
    runId: "run-1",
    at: madeAt,
    presentMs: madeAt,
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
      firstMadeAt: madeAt,
      lastMadeAt: madeAt,
      timing: mission.timing,
      inputs: run.inputs,
    },
  };
});

/** Each present composed in turn, each against the status file the one before it gave, as the publisher's store would hold it. */
function replay(
  presents: readonly number[],
  answerB?: AnswerB,
  /** Launch Library 2's stored statuses up to this instant only, as for a late scrub it never reports as a launch. */
  statusesUntil = Infinity,
) {
  let previousText: string | null = null;
  const answers: ComposerAnswer[] = [];
  for (const presentMs of presents) {
    const matched = launchAt(presentMs, statusesUntil);
    const timing = interpretTiming({
      presentMs,
      countdown: {
        stored: { entry: countdownEntry(CORRELATION, T), listed: true },
        sightings: sightingsAt(presentMs, answerB),
      },
      launchLibrary2: matched,
    });
    const answer = composeStatus({
      missionId: LINK,
      presentMs,
      generated,
      timing,
      sourcesLastAnsweredMs: {
        "spacex-countdown": presentMs - 10_000,
        "launch-library-2": matched?.lastReadAtMs ?? null,
      },
      settings: null,
      previousText,
    });
    answers.push(answer);
    if (answer.outcome === "composed") previousText = answer.text;
  }
  return answers;
}

const at = (time: string) => Date.parse(`2026-11-21T${time}Z`);
// The recording's chosen snapshots, and the moments between.
const SNAPSHOTS = [
  at("04:18:32"),
  at("04:24:56"),
  at("04:31:19"),
  at("06:53:33"),
  at("07:18:59"),
];

describe("USSF-317's night, replayed (option E)", () => {
  test("Upcoming before T-zero, Active once Launch in Flight is stored, Ended when the rule says, never Upcoming again", () => {
    const answers = replay(SNAPSHOTS);
    expect(
      answers.map((answer) =>
        answer.outcome === "composed"
          ? [
              answer.status.lifecycleState,
              answer.status.timingSource,
              answer.status.tZeroMs,
            ]
          : answer.code,
      ),
    ).toEqual([
      ["Upcoming", "spacex-countdown", T],
      ["Active", "spacex-countdown", T],
      ["Ended", "spacex-countdown", T],
      ["Ended", "spacex-countdown", T],
      ["Ended", "spacex-countdown", T],
    ]);
    // Active: the publisher is told when it ends, 501 s after T-zero.
    expect(answers[1]).toMatchObject({ endsAtMs: ENDED_AT });
    expect(ENDED_AT).toBe(at("04:28:56"));
  });

  test("Ended at the rule's instant, before the publisher's last compose in the window", () => {
    const { lastComposeAtMs, windowClosesAtMs } = excerpt.publisher;
    expect(ENDED_AT).toBeLessThan(lastComposeAtMs);
    expect(lastComposeAtMs).toBeLessThan(windowClosesAtMs);
    const [before, ended, last] = replay([
      ENDED_AT - 1,
      ENDED_AT,
      lastComposeAtMs,
    ]).map((answer) =>
      answer.outcome === "composed"
        ? parseStatusFile(answer.text).lifecycleState
        : answer.code,
    );
    expect([before, ended, last]).toEqual(["Active", "Ended", "Ended"]);
  });

  test("before Launch in Flight was stored, at 04:23, it stayed Upcoming, the liftoff only assumed", () => {
    const [answer] = replay([at("04:23:00")]);
    expect(answer).toMatchObject({
      outcome: "composed",
      status: { lifecycleState: "Upcoming" },
      account: { toAlert: [{ kind: "liftoffAssumedNotShown" }] },
    });
  });

  test.each([
    ["not resolved", undefined],
    ["the entry gone", null],
    ["T-zero cleared", countdownEntry(CORRELATION, null)],
    ["another T-zero", countdownEntry(CORRELATION, at("23:00:00"))],
  ] as const)(
    "whatever the countdown file's answer of 06:18:42 held (%s), Ended stands",
    (_, answerB) => {
      const answers = replay(SNAPSHOTS, answerB);
      expect(
        answers.map((answer) =>
          answer.outcome === "composed"
            ? answer.status.lifecycleState
            : answer.code,
        ),
      ).toEqual(["Upcoming", "Active", "Ended", "Ended", "Ended"]);
    },
  );

  test("a late scrub: the countdown file unchanged past T-zero and Launch Library 2 still Go for Launch stays Upcoming, as before", () => {
    const answers = replay(SNAPSHOTS, undefined, at("04:20:00"));
    expect(
      answers.map((answer) =>
        answer.outcome === "composed"
          ? [answer.status.lifecycleState, answer.account.liftoff.how]
          : answer.code,
      ),
    ).toEqual([
      ["Upcoming", "not-passed"],
      ["Upcoming", "assumed"],
      ["Upcoming", "assumed"],
      ["Upcoming", "assumed"],
      ["Upcoming", "assumed"],
    ]);
  });
});

// NROL-136's timing as the development deployment held it at 23:05 UTC on
// 2026-11-21: SpaceX's countdown T-zero 12:23:56 UTC on 11-22, to the
// second; Launch Library 2 "Go for Launch", net 12:16:00 to the minute,
// window 12:16 to 12:46. The record stays USSF-317's, ending 501 s after
// T-zero; only the timing is NROL-136's.
const nrol = (time: string) => Date.parse(`2026-11-22T${time}Z`);
const NROL_T = nrol("12:23:56");
const NROL_NET = nrol("12:16:00");
const NROL_WINDOW = { openMs: nrol("12:16:00"), closeMs: nrol("12:46:00") };
const IN_FLIGHT = { id: 6, name: "Launch in Flight" };
const GO = { id: 1, name: "Go for Launch" };

/** The countdown file read every 10 minutes, then every minute from an hour before T-zero, each giving `entryAt(triedAt)`. */
function nrolSightings(
  presentMs: number,
  entryAt: (triedAt: number) => CountdownEntry = () =>
    countdownEntry(CORRELATION, NROL_T),
) {
  const sightings: CountdownSighting[] = [];
  for (let triedAt = NROL_T - 3 * 3_600_000; triedAt <= presentMs;) {
    sightings.push({ triedAt, outcomeKind: "read", entry: entryAt(triedAt) });
    triedAt += triedAt < NROL_T - 3_600_000 ? 600_000 : 60_000;
  }
  return sightings;
}

interface NrolRead {
  presentMs: number;
  status?: LaunchLibrary2Launch["status"];
  netMs?: number;
  window?: LaunchLibrary2Launch["launchWindow"];
  entryAt?: (triedAt: number) => CountdownEntry;
}

/** Each read composed in turn, each against the status file the one before it gave. */
function nrolReplay(reads: readonly NrolRead[]) {
  let previousText: string | null = null;
  return reads.map(
    ({
      presentMs,
      status = IN_FLIGHT,
      netMs = NROL_NET,
      window = NROL_WINDOW,
      entryAt,
    }) => {
      const matched = {
        launch: {
          id: "00000000-0000-4000-8000-000000000136",
          name: "Falcon 9 Block 5 | NROL-136",
          status,
          lastUpdatedMs: nrol("12:25:00"),
          scheduledTZeroMs: netMs,
          scheduledTZeroPrecision: { id: 1, name: "Minute" },
          launchWindow: window,
          pad: null,
          rocketName: null,
          mission: null,
          spaceXInfoUrls: [],
          spaceXUpdateUrls: [],
          failReason: null,
          stages: [],
        } satisfies LaunchLibrary2Launch,
        lastReadAtMs: presentMs - 2 * 60_000,
      };
      const answer = composeStatus({
        missionId: LINK,
        presentMs,
        generated,
        timing: interpretTiming({
          presentMs,
          countdown: {
            stored: {
              entry: countdownEntry(CORRELATION, NROL_T),
              listed: true,
            },
            sightings: nrolSightings(presentMs, entryAt),
          },
          launchLibrary2: matched,
        }),
        sourcesLastAnsweredMs: {
          "spacex-countdown": presentMs - 10_000,
          "launch-library-2": matched.lastReadAtMs,
        },
        settings: null,
        previousText,
      });
      if (answer.outcome === "composed") previousText = answer.text;
      return answer.outcome === "composed"
        ? [
            answer.status.lifecycleState,
            answer.status.timingSource,
            answer.status.tZeroMs,
          ]
        : answer.code;
    },
  );
}

const READ_AT = nrol("12:26:00");

describe("NROL-136's window: a launch Launch Library 2 reports when the countdown T-zero is in its window", () => {
  test("Launch in Flight read at 12:26:00, net still 12:16:00, gives Active at the countdown T-zero; Go for Launch stays Upcoming", () => {
    expect(nrolReplay([{ presentMs: READ_AT }])).toEqual([
      ["Active", "spacex-countdown", NROL_T],
    ]);
    expect(nrolReplay([{ presentMs: READ_AT, status: GO }])).toEqual([
      ["Upcoming", "spacex-countdown", NROL_T],
    ]);
  });

  test("a countdown T-zero a minute or more outside the window stays Upcoming; less than a minute is taken", () => {
    const closing = (closeMs: number) =>
      nrolReplay([
        { presentMs: READ_AT, window: { openMs: NROL_NET, closeMs } },
      ])[0];
    expect(closing(nrol("12:22:00"))).toEqual([
      "Upcoming",
      "spacex-countdown",
      NROL_T,
    ]);
    expect(closing(NROL_T - 60_000)).toEqual([
      "Upcoming",
      "spacex-countdown",
      NROL_T,
    ]);
    expect(closing(NROL_T - 59_999)).toEqual([
      "Active",
      "spacex-countdown",
      NROL_T,
    ]);
  });

  test("a window wider than 6 hours falls back to the minute's tolerance around net", () => {
    const wide = { openMs: NROL_NET, closeMs: NROL_NET + 6 * 3_600_000 + 1 };
    expect(nrolReplay([{ presentMs: READ_AT, window: wide }])).toEqual([
      ["Upcoming", "spacex-countdown", NROL_T],
    ]);
    expect(
      nrolReplay([
        { presentMs: READ_AT, window: wide, netMs: nrol("12:23:00") },
      ]),
    ).toEqual([["Active", "spacex-countdown", NROL_T]]);
  });

  test("a net corrected or moved after liftoff does not move the published T-zero", () => {
    expect(
      nrolReplay([
        { presentMs: READ_AT },
        // Corrected to the minute of liftoff, then "Launch Successful".
        {
          presentMs: nrol("12:30:00"),
          netMs: nrol("12:24:00"),
          status: { id: 3, name: "Launch Successful" },
        },
        // Moved somewhere no rule takes, the window too.
        {
          presentMs: nrol("12:40:00"),
          netMs: nrol("14:00:00"),
          window: { openMs: nrol("14:00:00"), closeMs: nrol("14:00:00") },
        },
      ]),
    ).toEqual([
      ["Active", "spacex-countdown", NROL_T],
      ["Active", "spacex-countdown", NROL_T],
      ["Ended", "spacex-countdown", NROL_T],
    ]);
  });

  test("the countdown file changed after an assumed liftoff: a launch Launch Library 2 reports is taken at the liftoff's T-zero; without one, as before", () => {
    // Paused from 12:25:30, after the read of 12:24:56 was taken to show liftoff.
    const pausedAfter = (triedAt: number) =>
      countdownEntry(CORRELATION, NROL_T, {
        paused: triedAt >= nrol("12:25:30"),
      });
    expect(nrolReplay([{ presentMs: READ_AT, entryAt: pausedAfter }])).toEqual([
      ["Active", "spacex-countdown", NROL_T],
    ]);
    expect(
      nrolReplay([{ presentMs: READ_AT, entryAt: pausedAfter, status: GO }]),
    ).toEqual([["Upcoming", "none", undefined]]);
    // A new T-zero after it, a recycle or another attempt: as before.
    const recycled = (triedAt: number) =>
      countdownEntry(
        CORRELATION,
        triedAt >= nrol("12:25:30") ? nrol("12:40:00") : NROL_T,
      );
    expect(nrolReplay([{ presentMs: READ_AT, entryAt: recycled }])).toEqual([
      ["Upcoming", "none", undefined],
    ]);
  });
});
