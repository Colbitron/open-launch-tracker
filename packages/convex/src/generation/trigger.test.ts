import { describe, expect, test } from "vitest";
import { LIFTOFF_READ_DELAY_MS } from "../live-timing";
import {
  decideRun,
  FLOOR_MS,
  MIN_RUN_GAP_MS,
  type SeenInputs,
  type TickView,
  type TriggerState,
} from "./trigger";

const NOW = Date.parse("2026-11-20T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const seen: SeenInputs = {
  missionList: 10,
  countdown: 20,
  details: [{ link: "nrol136", version: 30 }],
  launchLibrary2: { upcoming: 40, previous: 41 },
  dataSha256: "data",
};
/** The last run started `agoMs` before now and finished a second later, having read `seen`. */
const ranAgo = (
  agoMs: number,
  fields: Partial<TriggerState> = {},
): TriggerState => ({
  lastStartedAt: NOW - agoMs,
  lastFinishedAt: NOW - agoMs + 1000,
  seen,
  clockDue: [],
  liftoffDue: [],
  ...fields,
});
const view = (fields: Partial<TickView> = {}): TickView => ({
  nowMs: NOW,
  missionListComplete: true,
  countdownFetchedAt: NOW - MINUTE,
  seen,
  ...fields,
});
const withSeen = (fields: Partial<SeenInputs>) =>
  view({ seen: { ...seen, ...fields } });

describe("when the scheduled tick runs the generation job", () => {
  test("the gap and the floor are the project's choices", () => {
    expect(MIN_RUN_GAP_MS).toBe(2 * HOUR);
    expect(FLOOR_MS).toBe(6 * HOUR);
  });

  test.each<[string, TriggerState | null, TickView, string, boolean]>([
    ["no run yet", null, view(), "firstRun", true],
    [
      "no run yet, the list not completely stored",
      null,
      view({ missionListComplete: false }),
      "missionListIncomplete",
      false,
    ],
    [
      "nothing changed, 10 minutes on",
      ranAgo(10 * MINUTE),
      view(),
      "unchanged",
      false,
    ],
    [
      "the countdown file stored new content, 10 minutes after a run",
      ranAgo(10 * MINUTE),
      withSeen({ countdown: 21 }),
      "waitingForGap",
      false,
    ],
    [
      "the same change, the gap passed",
      ranAgo(MIN_RUN_GAP_MS),
      withSeen({ countdown: 21 }),
      "inputsChanged",
      true,
    ],
    [
      "a detail stored for the first time",
      ranAgo(3 * HOUR),
      withSeen({ details: [{ link: "nrol136", version: 31 }] }),
      "inputsChanged",
      true,
    ],
    [
      "Launch Library 2's upcoming query stored new content",
      ranAgo(3 * HOUR),
      withSeen({ launchLibrary2: { upcoming: 42, previous: 41 } }),
      "inputsChanged",
      true,
    ],
    [
      "the data folder changed with a push",
      ranAgo(3 * HOUR),
      withSeen({ dataSha256: "data, edited" }),
      "inputsChanged",
      true,
    ],
    [
      "a newer measured orbit",
      ranAgo(3 * HOUR, { seen: { ...seen, measuredOrbits: 50 } }),
      withSeen({ measuredOrbits: 60 }),
      "inputsChanged",
      true,
    ],
    [
      "a changed input, while the list is being stored",
      ranAgo(3 * HOUR),
      view({
        missionListComplete: false,
        seen: { ...seen, missionList: null },
      }),
      "missionListIncomplete",
      false,
    ],
    [
      "a T-zero has come, 10 minutes after a run: not held by the gap",
      ranAgo(10 * MINUTE, { clockDue: [NOW - MINUTE] }),
      view(),
      "tZeroCame",
      true,
    ],
    [
      "a T-zero still to come",
      ranAgo(10 * MINUTE, { clockDue: [NOW + MINUTE] }),
      view(),
      "unchanged",
      false,
    ],
    [
      "the countdown file fetched a minute after its T-zero: a liftoff may show",
      ranAgo(10 * MINUTE, {
        liftoffDue: [NOW - 2 * MINUTE + LIFTOFF_READ_DELAY_MS],
      }),
      view({ countdownFetchedAt: NOW - MINUTE }),
      "liftoffRead",
      true,
    ],
    [
      "the countdown file fetched only 30 seconds after its T-zero",
      ranAgo(10 * MINUTE, {
        liftoffDue: [NOW - MINUTE / 2 + LIFTOFF_READ_DELAY_MS],
      }),
      view({ countdownFetchedAt: NOW - MINUTE }),
      "unchanged",
      false,
    ],
    ["nothing changed for 6 hours", ranAgo(FLOOR_MS), view(), "floor", true],
    [
      "a run started 10 minutes ago and never finished, a T-zero come",
      ranAgo(10 * MINUTE, { lastFinishedAt: null, clockDue: [NOW - MINUTE] }),
      view(),
      "waitingForGap",
      false,
    ],
    [
      "a run started 2 hours ago and never finished",
      ranAgo(MIN_RUN_GAP_MS, { lastFinishedAt: NOW - 3 * HOUR }),
      view(),
      "afterUnfinishedRun",
      true,
    ],
  ])("%s", (_, state, tick, reason, run) => {
    expect(decideRun(state, tick)).toMatchObject({ reason, run });
  });
});
