// The state of a source (source-state.ts), as one table: for a source last
// answered so long before the present, at a given moment of a mission's
// live window, the line a viewer reads, or none. The thresholds are the
// project's choice: OK until a read is missed, late until two are, then
// not answering, measured on the fast cadence from the window's opening at
// the earliest, as the countdown interpreter measures. And the rule by
// which a change of state is said to a screen reader.
import type {
  LifecycleState,
  SourceId,
} from "@open-launch-tracker/flight-model";
import { createInstance } from "i18next";
import { expect, test } from "vitest";
import { createFormatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import {
  judgeSources,
  judgeSourcesFile,
  summaryOf,
} from "#lib/source-state.js";
import type { SourceJudged } from "#lib/source-state.js";
import {
  NOTHING_HEARD,
  sourceLine,
  sourcesChanged,
  STATE_STANDS_MS,
  statusPageLine,
} from "#lib/source-state-words.js";

const i18n = createInstance();
void i18n.init({
  lng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false },
});
const t: Translator = i18n.getFixedT("en");
const formatters = createFormatters("en-US");

const T_ZERO_MS = Date.UTC(2026, 11, 1, 12, 0, 0);
const S = 1000;
const MIN = 60 * S;
const HR = 60 * MIN;
/** The live window's opening, an hour before T-zero. */
const OPENS = -HR;
/**
 * How far past the present shown the latest the present can be lies: the
 * upper bound of the server's time, a little later, and a second's leeway.
 */
const LATEST_AHEAD = 3 * S;

interface Row {
  readonly source: SourceId;
  /** The present, from T-zero. */
  readonly at: number;
  /** How long before the present the source last answered. */
  readonly age: number;
  readonly line: string | undefined;
  readonly lifecycle?: LifecycleState;
  /** After a scrub of the current attempt, with its T-zero still in the file. */
  readonly scrubbed?: true;
}

test.each<Row>([
  // SpaceX's countdown file, read every minute in the window.
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 4 * S,
    line: "SpaceX timing: OK, updated 4 sec ago",
  },
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 2 * MIN - 1,
    line: "SpaceX timing: OK, updated 1 min 59 sec ago",
  },
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 2 * MIN,
    line: "SpaceX timing: late, updated 2 min 0 sec ago",
  },
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 3 * MIN - 1,
    line: "SpaceX timing: late, updated 2 min 59 sec ago",
  },
  // Not answering where the countdown interpreter finds it too old.
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 3 * MIN,
    line: "SpaceX timing: not answering, updated 3 min 0 sec ago",
  },
  // At the window's opening, read 9 minutes before on the 10-minute cadence:
  // current until 3 minutes after the opening, as the interpreter has it.
  {
    source: "spacex-countdown",
    at: OPENS,
    age: 9 * MIN,
    line: "SpaceX timing: OK, updated 9 min 0 sec ago",
  },
  {
    source: "spacex-countdown",
    at: OPENS + 3 * MIN - 1,
    age: 12 * MIN - 1,
    line: "SpaceX timing: late, updated 11 min 59 sec ago",
  },
  {
    source: "spacex-countdown",
    at: OPENS + 3 * MIN,
    age: 12 * MIN,
    line: "SpaceX timing: not answering, updated 12 min 0 sec ago",
  },
  // Read 21 minutes before the opening, two slow reads missed: no better for it.
  {
    source: "spacex-countdown",
    at: OPENS,
    age: 21 * MIN,
    line: "SpaceX timing: not answering, updated 21 min 0 sec ago",
  },
  // After a scrub of the current attempt it is read every 10 minutes.
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 3 * MIN,
    scrubbed: true,
    line: "SpaceX timing: OK, updated 3 min 0 sec ago",
  },
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: 11 * MIN,
    scrubbed: true,
    line: "SpaceX timing: late, updated 11 min 0 sec ago",
  },
  // Launch Library 2 after a scrub: still read every 30 minutes while it
  // lists the scrubbed T-zero, so judged from the window's opening.
  {
    source: "launch-library-2",
    at: 10 * MIN,
    age: 80 * MIN,
    scrubbed: true,
    line: "Launch Library 2: not answering, updated 1 hr 20 min ago",
  },
  // Known limit: one T-zero for every source (source-state.ts). Launch
  // Library 2 gives the timing, T-zero 10:05; SpaceX's own is 10:00 and its
  // countdown file last answered at 09:01. The interpreter has dropped it
  // as too old since 09:04; at 09:05:30 the line says OK.
  {
    source: "spacex-countdown",
    at: -(59 * MIN + 30 * S),
    age: 4 * MIN + 30 * S,
    line: "SpaceX timing: OK, updated 4 min 30 sec ago",
  },
  // Known limit, the other way: SpaceX gives the timing, T-zero 10:45;
  // Launch Library 2's own is 10:00 and it last answered at 09:00. The
  // interpreter takes it as too old from 10:05; at 10:06 the line says OK.
  {
    source: "launch-library-2",
    at: -39 * MIN,
    age: 66 * MIN,
    line: "Launch Library 2: OK, updated 1 hr 6 min ago",
  },
  // An answer the present has not reached yet is no time ago, but one
  // later than the latest the present can be is left out.
  {
    source: "launch-library-2",
    at: -10 * MIN,
    age: -HR,
    line: undefined,
  },
  {
    source: "spacex-countdown",
    at: -10 * MIN,
    age: -2 * S,
    line: "SpaceX timing: OK, updated 0 sec ago",
  },
  // The mission detail, every 5 minutes in the window, hourly before it.
  {
    source: "spacex-mission-detail",
    at: -10 * MIN,
    age: 6 * MIN,
    line: "SpaceX mission details: late, updated 6 min 0 sec ago",
  },
  {
    source: "spacex-mission-detail",
    at: -10 * MIN,
    age: 11 * MIN,
    line: "SpaceX mission details: not answering, updated 11 min 0 sec ago",
  },
  {
    source: "spacex-mission-detail",
    at: OPENS,
    age: 30 * MIN,
    line: "SpaceX mission details: OK, updated 30 min 0 sec ago",
  },
  // The mission list, hourly.
  {
    source: "spacex-mission-list",
    at: -10 * MIN,
    age: 61 * MIN,
    line: "SpaceX mission list: late, updated 1 hr 1 min ago",
  },
  {
    source: "spacex-mission-list",
    at: -10 * MIN,
    age: 121 * MIN,
    line: "SpaceX mission list: not answering, updated 2 hr 1 min ago",
  },
  // Launch Library 2, every 30 minutes in its window, too old at 65.
  {
    source: "launch-library-2",
    at: -10 * MIN,
    age: 34 * MIN,
    line: "Launch Library 2: OK, updated 34 min 0 sec ago",
  },
  {
    source: "launch-library-2",
    at: -10 * MIN,
    age: 35 * MIN,
    line: "Launch Library 2: late, updated 35 min 0 sec ago",
  },
  {
    source: "launch-library-2",
    at: HR,
    age: 65 * MIN,
    lifecycle: "Active",
    line: "Launch Library 2: not answering, updated 1 hr 5 min ago",
  },
  // Read 6 hours before the opening, every 12 hours.
  {
    source: "launch-library-2",
    at: OPENS,
    age: 6 * HR,
    line: "Launch Library 2: OK, updated 6 hr 0 min ago",
  },
  // Its job's window closes 3 hours after T-zero; then every 12 hours. A
  // read 70 minutes old is not answering just before, and OK just after.
  {
    source: "launch-library-2",
    at: 2 * HR + 59 * MIN,
    age: 70 * MIN,
    lifecycle: "Active",
    line: "Launch Library 2: not answering, updated 1 hr 10 min ago",
  },
  {
    source: "launch-library-2",
    at: 3 * HR + MIN,
    age: 70 * MIN,
    lifecycle: "Active",
    line: "Launch Library 2: OK, updated 1 hr 10 min ago",
  },
  {
    source: "launch-library-2",
    at: 4 * HR,
    age: 70 * MIN,
    lifecycle: "Active",
    line: "Launch Library 2: OK, updated 1 hr 10 min ago",
  },
  {
    source: "launch-library-2",
    at: 16 * HR,
    age: 13 * HR,
    lifecycle: "Active",
    line: "Launch Library 2: late, updated 13 hr 0 min ago",
  },
  // The vehicle tracker is read only once the mission is Active.
  {
    source: "spacex-vehicle-tracker",
    at: -10 * MIN,
    age: 30 * S,
    line: undefined,
  },
  {
    source: "spacex-vehicle-tracker",
    at: 10 * MIN,
    age: 30 * S,
    lifecycle: "Active",
    line: "SpaceX vehicle tracker: OK, updated 30 sec ago",
  },
])(
  "$source, $age ms old at T$at ms: $line",
  ({ source, at, age, line, lifecycle, scrubbed }) => {
    const presentMs = T_ZERO_MS + at;
    const judged = judgeSources(
      { [source]: presentMs - age },
      { presentMs, latestMs: presentMs + LATEST_AHEAD },
      {
        lifecycleState: lifecycle ?? "Upcoming",
        fastWindow: {
          opensMs: T_ZERO_MS + OPENS,
          tZeroMs: T_ZERO_MS,
          scrubbed: scrubbed === true,
        },
      },
    );
    expect(judged.map((one) => sourceLine(t, formatters, one))).toEqual(
      line === undefined ? [] : [line],
    );
  },
);

test("a change of state is said once it has stood for 6 seconds, and a change taken back is not said", () => {
  const countdown = (state: SourceJudged["state"]): SourceJudged[] => [
    { source: "spacex-countdown", state, ageMs: 0 },
  ];
  // First seen: nothing said.
  let step = sourcesChanged(NOTHING_HEARD, countdown("late"), 0);
  expect(step.changed).toEqual([]);
  // Not answering for a moment, then late again: nothing said.
  step = sourcesChanged(step.heard, countdown("not-answering"), 1000);
  expect(step.changed).toEqual([]);
  step = sourcesChanged(step.heard, countdown("late"), 2000);
  expect(step.changed).toEqual([]);
  // OK, standing: said once at 6 seconds, not before and not after.
  step = sourcesChanged(step.heard, countdown("ok"), 3000);
  step = sourcesChanged(
    step.heard,
    countdown("ok"),
    3000 + STATE_STANDS_MS - 1,
  );
  expect(step.changed).toEqual([]);
  step = sourcesChanged(step.heard, countdown("ok"), 3000 + STATE_STANDS_MS);
  expect(step.changed.map(({ state }) => state)).toEqual(["ok"]);
  step = sourcesChanged(step.heard, countdown("ok"), 20_000);
  expect(step.changed).toEqual([]);
  // A source new to the list is first seen, not a change: nothing is said
  // when it appears, nor once it has stood there.
  const withLaunchLibrary2: SourceJudged[] = [
    ...countdown("ok"),
    { source: "launch-library-2", state: "late", ageMs: 0 },
  ];
  step = sourcesChanged(step.heard, withLaunchLibrary2, 30_000);
  expect(step.changed).toEqual([]);
  step = sourcesChanged(
    step.heard,
    withLaunchLibrary2,
    30_000 + STATE_STANDS_MS,
  );
  expect(step.changed).toEqual([]);
  step = sourcesChanged(step.heard, withLaunchLibrary2, 60_000);
  expect(step.changed).toEqual([]);
});

// The status page, from the sources file: each source on its cadence
// between live windows, with the 6.5 minutes the file can lag; CelesTrak
// from the later of its last answer and its job's last run with nothing to
// ask, since it asks only once for each launch (its job runs twice a day);
// the vehicle tracker as read only while a mission is Active once it is not
// OK; and the lines that are no state.
test("the status page's lines, from the sources file", () => {
  const now = Date.UTC(2026, 10, 21, 12, 0, 0);
  const lines = judgeSourcesFile(
    {
      "spacex-countdown": { lastAnsweredMs: now - 17 * MIN },
      "spacex-mission-list": { lastAnsweredMs: now - 68 * MIN },
      "spacex-mission-detail": { lastAnsweredMs: now - HR, shapeChanged: true },
      "spacex-vehicle-tracker": { lastAnsweredMs: now - 9 * MIN },
      celestrak: {
        lastAnsweredMs: now - 2 * 24 * HR,
        lastNothingToAskMs: now - 11 * HR,
      },
      "jpl-horizons": {
        lastAnsweredMs: now - 49 * HR,
        // Later than the latest the present can be: not counted.
        lastNothingToAskMs: now + HR,
      },
    },
    { presentMs: now, latestMs: now + LATEST_AHEAD },
  );
  expect(lines.map((line) => statusPageLine(t, formatters, line))).toEqual([
    "SpaceX timing: OK, updated 17 min 0 sec ago",
    "SpaceX mission list: late, updated 1 hr 8 min ago",
    "SpaceX mission details: answering in a form the site does not read; showing its last good data",
    "SpaceX vehicle tracker: read only while a mission is Active",
    "Launch Library 2: not read yet",
    "CelesTrak: OK, updated 2 days 0 hr ago",
    "JPL Horizons: not answering, updated 2 days 1 hr ago",
  ]);
  expect(summaryOf(lines)).toEqual({
    count: 5,
    pressing: 3,
    shapeChanged: true,
  });
});
