// What the mission page makes of the states live mode shows before liftoff
// (docs/spec/live-mode.md, "Timing sources, in order", "Holds, scrubs and
// failures"), from the hand-made status files of live-state-files.ts: for
// each, where the countdown stands, what the text view says of it, and
// what the mission's log announces as one gives way to the next.
import {
  crossFileInconsistencies,
  parseStatusFile,
  serializeStatusFile,
} from "@open-launch-tracker/flight-model";
import type { MissionStatus } from "@open-launch-tracker/flight-model";
import { createInstance } from "i18next";
import { expect, test } from "vitest";
import { createFormatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import { countdownNews, countdownSeen } from "#lib/mission/countdown-news.js";
import {
  countdownLineWords,
  countdownNotice,
  earlierScrubsNote,
} from "#lib/mission/countdown-words.js";
import type { MissionToShow } from "#lib/mission/mission-to-show.js";
import { missionKey } from "#lib/mission/mission-to-show.js";
import { liveStateWalk } from "#lib/mission-page/live-state-files.js";
import { missionFromFiles } from "#lib/mission-page/mission-from-files.js";
import { missionNotes } from "#lib/mission-page/mission-notes.js";
import { testFiles } from "#lib/mission-page/test-files.js";

const i18n = createInstance();
void i18n.init({
  lng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false },
});
const t: Translator = i18n.getFixedT("en");
const formatters = createFormatters("en-US");

/** Words as a viewer reads them: without the marks that isolate data. */
const plain = (text: string | undefined) => text?.replace(/[⁦-⁩]/g, "");

// The walk: live timing unavailable, a countdown, a hold, the countdown
// resumed, a hold again, a scrub of that attempt, a new countdown, its
// scrub as the countdown file gives one when it clears its T-zero, and
// scheduled timing, a minute apart from 10:00:00 UTC.
const START_MS = Date.UTC(2026, 10, 14, 10, 0, 0);
const MINUTE_MS = 60_000;
const files = testFiles();
const walk = liveStateWalk(files.status, START_MS, MINUTE_MS);
const at = (minutes: number, seconds: number) =>
  START_MS + minutes * MINUTE_MS + seconds * 1000;
/** The T-zero each countdown of the walk counts to. */
const T_ZERO = {
  first: at(11, 30),
  resumed: at(12, 30),
  newAttempt: at(16, 30),
  scheduled: at(18, 30),
};
/** The scrubbed attempts' T-zeros, as the page says them: to the minute. */
const canceled = `${formatters.localShortTime(T_ZERO.resumed)} (Nov 14, 2026, 10:12 AM UTC)`;
const canceledNewAttempt = `${formatters.localShortTime(T_ZERO.newAttempt)} (Nov 14, 2026, 10:16 AM UTC)`;
/** The countdown interpreter's reporter, said in words and never by its identifier. */
const BY_COUNTDOWN = "according to SpaceX's countdown";

function shown(status: MissionStatus): MissionToShow {
  const made = missionFromFiles({ ...files, status });
  if (made.show !== "mission") throw new Error("not shown as a mission");
  return made.mission;
}
const missions = walk.map(({ status }) => shown(status));

test("each hand-made status is one the library's writer writes and its reader reads back, in agreement with the mission's other files", () => {
  expect(walk.map(({ state }) => state)).toEqual([
    "timing-unavailable",
    "counting",
    "holding",
    "counting",
    "holding",
    "scrubbed",
    "counting",
    "scrubbed-no-t-zero",
    "scheduled",
  ]);
  for (const { state, status } of walk) {
    const read = parseStatusFile(serializeStatusFile(status));
    expect(read, state).toEqual(status);
    expect(
      crossFileInconsistencies({
        mission: files.mission,
        status: read,
        trajectories: files.trajectories,
      }),
      state,
    ).toEqual([]);
  }
});

test("each state is shown as a mission, with where its countdown stands, and a clock only where there is one to stand behind", () => {
  const reportedBy = { otherSource: "spacex-countdown" };
  const scrub = { reportedBy, canceledTZeroMs: T_ZERO.resumed };
  const scrubOfNewAttempt = { reportedBy, canceledTZeroMs: T_ZERO.newAttempt };
  const none = { tZeroMs: undefined, tZeroPrecision: undefined };
  expect(
    missions.map(({ countdown, tZeroMs, tZeroPrecision, earlierScrubs }) => ({
      countdown,
      tZeroMs,
      tZeroPrecision,
      earlierScrubs,
    })),
  ).toEqual([
    { countdown: { state: "timing-unavailable" }, ...none, earlierScrubs: [] },
    {
      countdown: { state: "counting" },
      tZeroMs: T_ZERO.first,
      tZeroPrecision: "second",
      earlierScrubs: [],
    },
    // Held where the clock stood, a minute in: T-zero is still the one
    // planned when it stopped.
    {
      countdown: { state: "holding", heldAtSeconds: -570 },
      tZeroMs: T_ZERO.first,
      tZeroPrecision: "second",
      earlierScrubs: [],
    },
    // Resumed from the held value a minute later, with a new T-zero.
    {
      countdown: { state: "counting" },
      tZeroMs: T_ZERO.resumed,
      tZeroPrecision: "second",
      earlierScrubs: [],
    },
    {
      countdown: { state: "holding", heldAtSeconds: -510 },
      tZeroMs: T_ZERO.resumed,
      tZeroPrecision: "second",
      earlierScrubs: [],
    },
    // The file still carries the T-zero that was canceled; the mission
    // shown has none, and so no mission clock.
    { countdown: { state: "scrubbed", scrub }, ...none, earlierScrubs: [] },
    // The scrub stays on record, of an earlier attempt now.
    {
      countdown: { state: "counting" },
      tZeroMs: T_ZERO.newAttempt,
      tZeroPrecision: "second",
      earlierScrubs: [scrub],
    },
    // No T-zero, as the countdown interpreter writes a scrub when the
    // countdown file clears its T-zero: scrubbed, by the scrub of the
    // latest T-zero on record, and never "live timing unavailable".
    {
      countdown: { state: "scrubbed", scrub: scrubOfNewAttempt },
      ...none,
      earlierScrubs: [scrub],
    },
    {
      countdown: { state: "counting" },
      tZeroMs: T_ZERO.scheduled,
      tZeroPrecision: "minute",
      earlierScrubs: [scrub, scrubOfNewAttempt],
    },
  ]);
  expect(walk[5]?.status.tZeroMs).toBe(T_ZERO.resumed);
  expect(walk[7]?.status.tZeroMs).toBeUndefined();

  // Only gaining or losing the mission clock starts the mission on show
  // again: a hold and a new T-zero are given to the clock that runs.
  const keys = missions.map(missionKey);
  const withClock = keys[1];
  expect(keys[0]).not.toBe(withClock);
  expect(keys.map((key) => key === withClock)).toEqual([
    false,
    true,
    true,
    true,
    true,
    false,
    true,
    false,
    true,
  ]);
  expect(keys[5]).toBe(keys[0]);
  expect(keys[7]).toBe(keys[0]);

  // Scheduled timing is noted only where its T-zero is on show.
  expect(
    walk.map(
      ({ status, atMs }) =>
        missionNotes({ ...files, status }, atMs).scheduledTiming,
    ),
  ).toEqual([false, false, false, false, false, false, false, false, true]);
  const scrubbedOnScheduledTiming: MissionStatus = {
    ...(walk[5]?.status ?? files.status),
    timingSource: "launch-library-2",
  };
  expect(
    missionNotes({ ...files, status: scrubbedOnScheduledTiming }, START_MS)
      .scheduledTiming,
  ).toBe(false);
});

test("a scrub that names no attempt is taken as the current one's only while no scrub is reported after it, and is said as naming none; one that names the file's T-zero, at its precision, is the current attempt's", () => {
  const counting = walk[1]?.status ?? files.status;
  const unnamed = { kind: "scrub", reportedBy: "launch-library-2" } as const;
  const named = (canceledTZeroMs: number) =>
    ({
      kind: "scrub",
      reportedBy: "spacex-mission-list",
      canceledTZeroMs,
    }) as const;
  const perhaps = shown({ ...counting, outcomes: [unnamed] });
  expect(perhaps.countdown).toEqual({
    state: "scrubbed",
    scrub: { reportedBy: "launch-library-2", canceledTZeroMs: undefined },
  });
  expect(perhaps.tZeroMs).toBeUndefined();
  expect(countdownNotice(t, formatters, perhaps.countdown, 0)).toEqual({
    lead: "A launch attempt was scrubbed, according to Launch Library 2. The report does not say which attempt.",
    body: "The T-zero published for this mission may be the one that was canceled, so no countdown is shown. The mission stays Upcoming, and gets a new T-zero when one is published.",
  });
  // The status cannot say when it was reported, so a new T-zero published
  // after it is held up by it too (the README's "Known limits").
  expect(
    shown({ ...counting, tZeroMs: T_ZERO.scheduled, outcomes: [unnamed] })
      .countdown.state,
  ).toBe("scrubbed");

  // A scrub of another attempt reported after it puts it behind that one.
  const behind = shown({
    ...counting,
    outcomes: [unnamed, named(at(5, 0))],
  });
  expect(behind.countdown).toEqual({ state: "counting" });
  expect(behind.tZeroMs).toBe(T_ZERO.first);
  expect(behind.earlierScrubs).toHaveLength(2);

  // One that names the file's T-zero is the current attempt's, wherever it is.
  const both = shown({
    ...counting,
    outcomes: [named(T_ZERO.first), unnamed],
  });
  expect(both.countdown).toEqual({
    state: "scrubbed",
    scrub: { reportedBy: "spacex-mission-list", canceledTZeroMs: T_ZERO.first },
  });
  expect(both.earlierScrubs).toHaveLength(1);
  expect(plain(countdownNotice(t, formatters, both.countdown, 1)?.body)).toBe(
    "No countdown is running. The mission stays Upcoming, and gets a new T-zero when one is published. 1 earlier attempt was scrubbed too.",
  );

  // A scrub read from the countdown names its T-zero to the second; Launch
  // Library 2 may still give that attempt's time, to the minute, or to the
  // second. Either way it is the current attempt that was scrubbed.
  const canceledAt = at(0, 30);
  expect(
    [at(0, 0), canceledAt].map(
      (tZeroMs) =>
        shown({
          ...counting,
          tZeroMs,
          tZeroPrecision: "minute",
          timingSource: "launch-library-2",
          outcomes: [named(canceledAt)],
        }).countdown,
    ),
  ).toEqual([
    {
      state: "scrubbed",
      scrub: { reportedBy: "spacex-mission-list", canceledTZeroMs: canceledAt },
    },
    {
      state: "scrubbed",
      scrub: { reportedBy: "spacex-mission-list", canceledTZeroMs: canceledAt },
    },
  ]);

  // With no T-zero it names no attempt to be scrubbed: timing is unavailable.
  const noTiming = walk[0]?.status ?? files.status;
  const unavailable = shown({ ...noTiming, outcomes: [unnamed] });
  expect(unavailable.countdown).toEqual({ state: "timing-unavailable" });
  expect(unavailable.earlierScrubs).toHaveLength(1);
});

test("the text view says each state once, plainly: the notice under the mission's name, and the standing note of an earlier scrub", () => {
  const notices = missions.map(({ countdown, earlierScrubs }) => {
    const notice = countdownNotice(
      t,
      formatters,
      countdown,
      earlierScrubs.length,
    );
    return notice && { lead: plain(notice.lead), body: plain(notice.body) };
  });
  const hold = (clock: string) => ({
    lead: `In a hold at ${clock}.`,
    body: "The mission clock is stopped. When the countdown resumes, T-zero moves and the clock runs again.",
  });
  expect(notices).toEqual([
    {
      lead: "Live timing unavailable.",
      body: "The mission clock and the animation are stopped, and no T-zero is shown. The vehicles are shown where they start. This page keeps checking, and carries on by itself when timing returns.",
    },
    undefined,
    hold("T-00:09:30"),
    undefined,
    hold("T-00:08:30"),
    {
      lead: `The launch attempt planned for ${canceled} was scrubbed, ${BY_COUNTDOWN}.`,
      body: "No countdown is running. The mission stays Upcoming, and gets a new T-zero when one is published.",
    },
    undefined,
    {
      lead: `The launch attempt planned for ${canceledNewAttempt} was scrubbed, ${BY_COUNTDOWN}.`,
      body: "No countdown is running. The mission stays Upcoming, and gets a new T-zero when one is published. 1 earlier attempt was scrubbed too.",
    },
    undefined,
  ]);
  expect(
    plain(earlierScrubsNote(t, formatters, missions[6]?.earlierScrubs ?? [])),
  ).toBe(
    `An earlier launch attempt, planned for ${canceled}, was scrubbed, ${BY_COUNTDOWN}. The countdown shown is to a new T-zero.`,
  );
  expect(
    plain(earlierScrubsNote(t, formatters, missions[8]?.earlierScrubs ?? [])),
  ).toBe(
    `2 earlier launch attempts were scrubbed. The latest, planned for ${canceledNewAttempt}, was scrubbed, ${BY_COUNTDOWN}. The countdown shown is to a new T-zero.`,
  );
  expect(earlierScrubsNote(t, formatters, [])).toBeUndefined();
});

test("each change of the countdown is announced once, in the notice's words where there is one, with where live then stands", () => {
  // Live stands at the held value in a hold, and where the new T-zero
  // puts the present once a countdown runs.
  const live = (index: number) => {
    const mission = missions[index];
    const step = walk[index];
    if (mission?.tZeroMs === undefined || step === undefined) return undefined;
    return mission.countdown.state === "holding"
      ? mission.countdown.heldAtSeconds
      : (step.atMs - mission.tZeroMs) / 1000;
  };
  const tZero = (ms: number, utc: string) =>
    `${formatters.localTime(ms)} (${utc})`;
  const said = missions.map((mission, index) => {
    const before = missions[index - 1];
    return countdownNews(
      before && countdownSeen(before),
      countdownSeen(mission),
    ).map((line) =>
      plain(countdownLineWords(t, formatters, line, mission, live(index))),
    );
  });
  const scrubbedMeans =
    "No countdown is running. The mission stays Upcoming, and gets a new T-zero when one is published.";
  expect(said).toEqual([
    // The page opens on live timing unavailable, and says so.
    [
      "Live timing unavailable. The mission clock and the animation are stopped, and no T-zero is shown. The vehicles are shown where they start. This page keeps checking, and carries on by itself when timing returns.",
    ],
    [
      `Live timing is back. T-zero is ${tZero(T_ZERO.first, formatters.utcTime(T_ZERO.first))}.`,
    ],
    [
      "In a hold at T-00:09:30. The mission clock is stopped. When the countdown resumes, T-zero moves and the clock runs again.",
    ],
    [
      `The hold has ended. T-zero is now ${tZero(T_ZERO.resumed, formatters.utcTime(T_ZERO.resumed))}. Live is at T-00:09:30.`,
    ],
    [
      "In a hold at T-00:08:30. The mission clock is stopped. When the countdown resumes, T-zero moves and the clock runs again.",
    ],
    [
      `The launch attempt planned for ${canceled} was scrubbed, ${BY_COUNTDOWN}. ${scrubbedMeans}`,
    ],
    [
      `A new T-zero is published: ${tZero(T_ZERO.newAttempt, formatters.utcTime(T_ZERO.newAttempt))}. The countdown is running again.`,
    ],
    [
      `The launch attempt planned for ${canceledNewAttempt} was scrubbed, ${BY_COUNTDOWN}. ${scrubbedMeans} 1 earlier attempt was scrubbed too.`,
    ],
    // To the minute, as a T-zero known to the minute is shown.
    [
      `A new T-zero is published: ${formatters.localShortTime(T_ZERO.scheduled)} (Nov 14, 2026, 10:18 AM UTC). The countdown is running again.`,
    ],
  ]);

  // A read that finds the countdown as it was says nothing.
  for (const mission of missions) {
    const seen = countdownSeen(mission);
    expect(countdownNews(seen, seen)).toEqual([]);
  }

  // A page that opens on a countdown that is not counting says where it
  // stands; one that opens on a countdown says nothing, an earlier scrub
  // on record included.
  expect(
    missions.map((mission) =>
      countdownNews(undefined, countdownSeen(mission)).map(({ kind }) => kind),
    ),
  ).toEqual([
    ["timing-unavailable"],
    [],
    ["hold"],
    [],
    ["hold"],
    ["scrubbed"],
    [],
    ["scrubbed"],
    [],
  ]);

  // A scrub and the new T-zero that follows it, brought by one read: the
  // scrub is said, then that T-zero moved, with where live now stands.
  const counting = missions[3];
  const newAttempt = missions[6];
  if (counting === undefined || newAttempt === undefined) throw new Error();
  expect(
    countdownNews(countdownSeen(counting), countdownSeen(newAttempt)).map(
      (line) =>
        plain(countdownLineWords(t, formatters, line, newAttempt, -630)),
    ),
  ).toEqual([
    `An earlier launch attempt, planned for ${canceled}, was scrubbed, ${BY_COUNTDOWN}.`,
    `T-zero has moved to ${tZero(T_ZERO.newAttempt, formatters.utcTime(T_ZERO.newAttempt))}. The plan moves with it. Live is now at T-00:10:30.`,
  ]);
  // A viewer in a replay or a preview keeps their moment through a hold's end.
  const resumed = missions[3];
  const held = missions[2];
  if (resumed === undefined || held === undefined) throw new Error();
  expect(
    countdownNews(countdownSeen(held), countdownSeen(resumed)).map((line) =>
      plain(countdownLineWords(t, formatters, line, resumed, undefined)),
    ),
  ).toEqual([
    `The hold has ended. T-zero is now ${tZero(T_ZERO.resumed, formatters.utcTime(T_ZERO.resumed))}. The moment on show keeps its place on the mission clock.`,
  ]);
});
