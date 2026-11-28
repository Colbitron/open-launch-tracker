/**
 * Version 1 of the rules that read SpaceX's countdown file for live timing,
 * written by the project before any launch was recorded. They are guesses
 * from the fields' names and from the one copy saved after a liftoff,
 * Flight 15's, which still gave its T-zero with `TZeroPaused` false hours
 * later; that copy does not show that liftoff happened. Some of them fail
 * toward a wrong clock rather than toward no timing (live-mode.md,
 * "Detection rules, version 1"). The package README ("Live timing") lists
 * them by the names used here.
 */
import { PUBLISHED_FILE_LIMITS } from "@open-launch-tracker/flight-model";
import {
  COUNTDOWN_INTERVAL_MS,
  COUNTDOWN_LIVE_INTERVAL_MS,
  LIVE_WINDOW_BEFORE_T_ZERO_MS,
  PLANNING_PERIOD_MS,
} from "../spacex/cadence";
import type { CountdownEntry } from "../spacex/countdown";
import type {
  CountdownSighting,
  NotRecognized,
  SourceNotUsed,
  StatusTiming,
  TimingInput,
  TimingRule,
  TZeroChange,
} from "./timing-state";

const MINUTE = 60_000;

/**
 * A starting value. Outside a live window, a read keeps the file current
 * for two reads at its cadence of 10 minutes and the planner's minute: 21
 * minutes. It measures how old our request is, not how old the content is.
 */
export const COUNTDOWN_READ_AGE_LIMIT_MS =
  2 * COUNTDOWN_INTERVAL_MS + PLANNING_PERIOD_MS;
/** A starting value. Inside a live window, where the file is read every minute: 3 minutes. */
export const COUNTDOWN_LIVE_READ_AGE_LIMIT_MS =
  2 * COUNTDOWN_LIVE_INTERVAL_MS + PLANNING_PERIOD_MS;
/**
 * A guess. A read is taken to show liftoff only if its request was started
 * this long after T-zero, so that a copy cached from just before T-zero is
 * not taken so. How old a copy SpaceX's host serves is not known.
 */
export const LIFTOFF_READ_DELAY_MS = MINUTE;

/**
 * The last moment at which a read started at `readAt` still keeps the file
 * current, for a mission with T-zero `tZeroMs`: 21 minutes after it, but no
 * later than 3 minutes after the later of the read and the opening of the
 * live window, when the cadence becomes a minute.
 */
export function countdownReadDeadline(
  readAt: number,
  tZeroMs: number | null,
): number {
  const outside = readAt + COUNTDOWN_READ_AGE_LIMIT_MS;
  if (tZeroMs === null) return outside;
  const opens = tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS;
  return Math.min(
    outside,
    Math.max(readAt, opens) + COUNTDOWN_LIVE_READ_AGE_LIMIT_MS,
  );
}

/** A try that read the mission's entry, with the entry when it was resolved. */
export interface Read {
  readonly triedAt: number;
  readonly entry: CountdownEntry | null | undefined;
}

/** Whether an instant is one the published files can hold. */
export function isFileInstant(ms: number): boolean {
  return (
    Number.isFinite(ms) &&
    ms >= PUBLISHED_FILE_LIMITS.earliestInstantMs &&
    ms < PUBLISHED_FILE_LIMITS.endOfInstantsMs
  );
}

/** An instant for a message: ISO 8601 where it is one, else the number. */
export function instantText(ms: number): string {
  return isFileInstant(ms) ? new Date(ms).toISOString() : String(ms);
}

function sameEntry(a: CountdownEntry, b: CountdownEntry): boolean {
  return (
    a.correlationId === b.correlationId &&
    Object.is(a.tZeroMs, b.tZeroMs) &&
    a.tZeroPaused === b.tZeroPaused &&
    a.tZeroStale === b.tZeroStale &&
    Object.is(a.tZeroValue, b.tZeroValue) &&
    Object.is(a.launchWindow?.openMs, b.launchWindow?.openMs) &&
    Object.is(a.launchWindow?.closeMs, b.launchWindow?.closeMs)
  );
}

/**
 * The tries that read the mission's entry, oldest first: every `read`, and
 * a `partlyRead` whose resolved answer holds the entry (in one that does
 * not, the entry may be the part that failed to read). A try started after
 * the present is left out. Two tries started at the same millisecond whose
 * resolved entries differ cannot be put in order, so `disagreement` names
 * them, and the file is then not recognized.
 */
export function readsOfMission(
  sightings: readonly CountdownSighting[],
  presentMs: number,
): { reads: Read[]; disagreement: string | null } {
  const reads = sightings
    .filter(
      (sighting) =>
        sighting.triedAt <= presentMs &&
        (sighting.outcomeKind === "read" ||
          (sighting.outcomeKind === "partlyRead" &&
            sighting.entry !== undefined &&
            sighting.entry !== null)),
    )
    .map((sighting) => ({ triedAt: sighting.triedAt, entry: sighting.entry }))
    .sort((a, b) => a.triedAt - b.triedAt);
  let disagreement: string | null = null;
  const firstAt = new Map<number, CountdownEntry | null>();
  for (const { triedAt, entry } of reads) {
    if (entry === undefined) continue;
    const first = firstAt.get(triedAt);
    if (first === undefined) {
      firstAt.set(triedAt, entry);
    } else if (
      first === null || entry === null
        ? first !== entry
        : !sameEntry(first, entry)
    ) {
      disagreement ??= `two reads started at ${instantText(triedAt)} give different entries for the mission`;
    }
  }
  return { reads, disagreement };
}

/** `TZeroLaunchDate` to the millisecond, any fraction of one dropped. */
function tZeroOf(entry: CountdownEntry): number | null {
  return entry.tZeroMs === null ? null : Math.floor(entry.tZeroMs);
}

export interface CountdownScrub {
  readonly canceledTZeroMs: number;
  readonly rule: Extract<
    TimingRule,
    "countdown-scrub-t-zero-cleared" | "countdown-scrub-t-zero-past-window"
  >;
  readonly seenInTryAt: number;
}

type CountdownNotRecognized = Extract<
  NotRecognized,
  { source: "spacex-countdown" }
>;

/** What the resolved sightings show over time. */
export interface CountdownHistory {
  /** The T-zero a read after it was taken to show liftoff at. */
  readonly liftoff: { readonly tZeroMs: number; readonly tryAt: number } | null;
  readonly latestChange: TZeroChange | null;
  /** At most one per canceled T-zero, oldest first. */
  readonly scrubs: readonly CountdownScrub[];
  /** The T-zeros given beside `TZeroPaused` true. */
  readonly heldTZeros: ReadonlySet<number>;
  /** The T-zeros a later read moved away from or cleared. */
  readonly leftTZeros: ReadonlySet<number>;
  /** When the first read that gave each T-zero was started. */
  readonly firstSeenAt: ReadonlyMap<number, number>;
  /** What the history shows that the rules do not recognize, still in force. */
  readonly notRecognized: CountdownNotRecognized | null;
}

interface Attempt {
  /** A read started within the hour before this T-zero showed it. */
  reachedLiveWindow: boolean;
  /** The latest launch window given beside this T-zero that holds it. */
  window: { openMs: number; closeMs: number } | null;
}

/**
 * The rules that need more than one read, over the resolved reads oldest
 * first. An entry with `TZeroStale` true, or a T-zero that is no instant
 * the files can hold, is passed over.
 *
 * - **A T-zero that changed:** a read shows another T-zero, or none, than
 *   the read before it that had one. A T-zero set where there was none is
 *   not a change.
 * - **Scrub, T-zero cleared:** after a read in the hour before T-zero X
 *   showed X, a read started before X shows no T-zero, with `TZeroPaused`
 *   and `TZeroValue` unset too, as an entry looks before SpaceX sets one.
 * - **Scrub, T-zero past the window:** after a read in the hour before X
 *   showed X beside a `PrimaryLaunchWindow` that holds X, a read started
 *   before X shows a T-zero after that window's close. A new T-zero inside
 *   the window is a change only, as after a hold.
 * - Either at or after X is not recognized, until the T-zero changes again:
 *   it may be a scrub, or a launch that left.
 * - **Liftoff:** a read started at least `LIFTOFF_READ_DELAY_MS` after
 *   T-zero shows that T-zero with `TZeroPaused` false, for a T-zero first
 *   given by a read started before it, and never given beside
 *   `TZeroPaused` true, scrubbed, moved away from or cleared. It shows only
 *   that nothing in the file changed; the file does not say that liftoff
 *   happened. Every later read must show the same, or no entry at all.
 */
export function countdownHistory(reads: readonly Read[]): CountdownHistory {
  const attempts = new Map<number, Attempt>();
  const scrubs = new Map<number, CountdownScrub>();
  const heldTZeros = new Set<number>();
  const leftTZeros = new Set<number>();
  const firstSeenAt = new Map<number, number>();
  let previous: number | null | undefined;
  let latestChange: TZeroChange | null = null;
  let liftoff: CountdownHistory["liftoff"] = null;
  let changedAfterLiftoff: CountdownNotRecognized | null = null;
  // Not recognized until the T-zero changes from `tZeroMs` again.
  let pending: { tZeroMs: number | null; why: CountdownNotRecognized } | null =
    null;
  const why = (
    reason: CountdownNotRecognized["reason"],
    detail: string,
  ): CountdownNotRecognized => ({ source: "spacex-countdown", reason, detail });

  for (const { triedAt, entry } of reads) {
    if (entry === undefined || entry === null || entry.tZeroStale === true) {
      continue;
    }
    const tZeroMs = tZeroOf(entry);
    if (tZeroMs !== null && !isFileInstant(tZeroMs)) continue;
    if (liftoff !== null) {
      if (
        changedAfterLiftoff === null &&
        (tZeroMs !== liftoff.tZeroMs || entry.tZeroPaused !== false)
      ) {
        changedAfterLiftoff = why(
          "changed-after-liftoff",
          `the read started at ${instantText(triedAt)} gives TZeroLaunchDate ${tZeroMs === null ? "null" : instantText(tZeroMs)} and TZeroPaused ${String(entry.tZeroPaused)}, after the read started at ${instantText(liftoff.tryAt)} was taken to show liftoff at ${instantText(liftoff.tZeroMs)}`,
        );
      }
      continue;
    }
    if (pending !== null && tZeroMs !== pending.tZeroMs) pending = null;
    if (typeof previous === "number" && tZeroMs !== previous) {
      latestChange = { fromMs: previous, toMs: tZeroMs, seenInTryAt: triedAt };
      leftTZeros.add(previous);
      const attempt = attempts.get(previous);
      const cleared: boolean =
        tZeroMs === null &&
        entry.tZeroPaused === null &&
        entry.tZeroValue === null;
      const pastWindow: boolean =
        tZeroMs !== null &&
        attempt?.window != null &&
        tZeroMs > attempt.window.closeMs;
      if (
        attempt?.reachedLiveWindow === true &&
        !scrubs.has(previous) &&
        (cleared || pastWindow)
      ) {
        if (triedAt < previous) {
          scrubs.set(previous, {
            canceledTZeroMs: previous,
            rule: cleared
              ? "countdown-scrub-t-zero-cleared"
              : "countdown-scrub-t-zero-past-window",
            seenInTryAt: triedAt,
          });
        } else {
          pending = {
            tZeroMs,
            why: why(
              cleared
                ? "t-zero-cleared-after-t-zero"
                : "t-zero-moved-past-window-after-t-zero",
              `the read started at ${instantText(triedAt)}, at or after T-zero ${instantText(previous)}, ${cleared ? "gives no T-zero" : `gives T-zero ${instantText(tZeroMs ?? 0)}, after the window's close`}: a scrub, or a launch that left`,
            ),
          };
        }
      }
    }
    if (tZeroMs !== null) {
      if (entry.tZeroPaused === true) heldTZeros.add(tZeroMs);
      if (!firstSeenAt.has(tZeroMs)) firstSeenAt.set(tZeroMs, triedAt);
      const attempt = attempts.get(tZeroMs) ?? {
        reachedLiveWindow: false,
        window: null,
      };
      if (
        triedAt >= tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS &&
        triedAt < tZeroMs
      ) {
        attempt.reachedLiveWindow = true;
      }
      const window = entry.launchWindow;
      if (
        window !== null &&
        window.openMs <= tZeroMs &&
        tZeroMs <= window.closeMs
      ) {
        attempt.window = window;
      }
      attempts.set(tZeroMs, attempt);
      if (
        entry.tZeroPaused === false &&
        triedAt >= tZeroMs + LIFTOFF_READ_DELAY_MS &&
        (firstSeenAt.get(tZeroMs) ?? tZeroMs) < tZeroMs &&
        !heldTZeros.has(tZeroMs) &&
        !scrubs.has(tZeroMs) &&
        !leftTZeros.has(tZeroMs) &&
        pending === null
      ) {
        liftoff = { tZeroMs, tryAt: triedAt };
      }
    }
    previous = tZeroMs;
  }
  return {
    liftoff,
    latestChange,
    scrubs: [...scrubs.values()].sort((a, b) => a.seenInTryAt - b.seenInTryAt),
    heldTZeros,
    leftTZeros,
    firstSeenAt,
    notRecognized: changedAfterLiftoff ?? pending?.why ?? null,
  };
}

type CountdownNotUsed = Extract<SourceNotUsed, { source: "spacex-countdown" }>;

export type CountdownAssessment =
  | {
      readonly kind: "usable";
      readonly status: Extract<
        StatusTiming,
        { timingSource: "spacex-countdown" }
      >;
      readonly liftoff: "notYet" | "unconfirmed" | "passed";
      readonly rules: readonly TimingRule[];
    }
  | { readonly kind: "notUsed"; readonly notUsed: CountdownNotUsed }
  | {
      readonly kind: "notRecognized";
      readonly notRecognized: CountdownNotRecognized;
    };

const notUsed = (
  reason: CountdownNotUsed["reason"],
  detail: string,
): CountdownAssessment => ({
  kind: "notUsed",
  notUsed: { source: "spacex-countdown", reason, detail },
});

const notRecognized = (
  reason: CountdownNotRecognized["reason"],
  detail: string,
): CountdownAssessment => ({
  kind: "notRecognized",
  notRecognized: { source: "spacex-countdown", reason, detail },
});

/**
 * Whether the countdown file is the timing source, and what it says: what
 * the history does not recognize, then its liftoff, then the rules for one
 * entry, applied to the mission's current entry.
 *
 * The current entry is the newest read's, where that is resolved, and
 * otherwise the stored one.
 */
export function assessCountdown(
  input: TimingInput,
  {
    reads,
    disagreement,
  }: { reads: readonly Read[]; disagreement: string | null },
  history: CountdownHistory,
): CountdownAssessment {
  const { presentMs } = input;
  if (disagreement !== null) {
    return notRecognized("simultaneous-reads-disagree", disagreement);
  }
  if (history.notRecognized !== null) {
    return { kind: "notRecognized", notRecognized: history.notRecognized };
  }
  if (history.liftoff !== null) {
    // Taken as the actual moment, it no longer changes, so the read's age is
    // no matter.
    return {
      kind: "usable",
      status: {
        timingSource: "spacex-countdown",
        tZeroMs: history.liftoff.tZeroMs,
        tZeroPrecision: "second",
      },
      liftoff: "passed",
      rules: ["countdown-liftoff-assumed"],
    };
  }

  const newest = reads.at(-1);
  if (newest === undefined) {
    return notUsed("no-read", "no try of the countdown file has read");
  }
  let entry: CountdownEntry;
  if (newest.entry === null) {
    return notUsed(
      "not-in-newest-read",
      `the read started at ${instantText(newest.triedAt)} has no entry for the mission`,
    );
  } else if (newest.entry !== undefined) {
    entry = newest.entry;
  } else {
    const { stored } = input.countdown;
    if (stored === null) {
      return notUsed(
        "no-entry",
        "the countdown file has had no entry for the mission",
      );
    }
    if (!stored.listed) {
      return notUsed(
        "entry-not-listed",
        "the countdown file no longer has the mission's entry",
      );
    }
    entry = stored.entry;
  }

  // TZeroStale: true is taken to mean what its name says.
  if (entry.tZeroStale === true) {
    return notUsed("stale-flag", "TZeroStale is true");
  }
  const tZeroMs = tZeroOf(entry);
  if (tZeroMs !== null && !isFileInstant(tZeroMs)) {
    return notRecognized(
      "t-zero-out-of-range",
      `TZeroLaunchDate is ${String(entry.tZeroMs)} ms, no instant the published files can hold`,
    );
  }
  const deadline = countdownReadDeadline(newest.triedAt, tZeroMs);
  if (presentMs > deadline) {
    return notUsed(
      "read-too-old",
      `the newest read was started at ${instantText(newest.triedAt)}; it kept the file current until ${instantText(deadline)}`,
    );
  }
  if (tZeroMs === null) {
    if (entry.tZeroPaused === null && entry.tZeroValue === null) {
      return notUsed("no-t-zero", "TZeroLaunchDate is null");
    }
    return notRecognized(
      "fields-without-t-zero",
      `TZeroLaunchDate is null beside TZeroPaused ${String(entry.tZeroPaused)} and TZeroValue ${String(entry.tZeroValue)}`,
    );
  }
  if (entry.tZeroPaused === null) {
    return notRecognized(
      "paused-unset-with-t-zero",
      `TZeroPaused is null beside TZeroLaunchDate ${instantText(tZeroMs)}`,
    );
  }
  const scrubbed = history.scrubs.find(
    (scrub) => scrub.canceledTZeroMs === tZeroMs,
  );
  if (scrubbed !== undefined) {
    return notRecognized(
      "scrubbed-t-zero-returned",
      `TZeroLaunchDate is ${instantText(tZeroMs)} again, after the read started at ${instantText(scrubbed.seenInTryAt)} showed that attempt scrubbed (${scrubbed.rule})`,
    );
  }
  // A T-zero the file moved away from or cleared, given again: an old copy,
  // or a change the rules do not know. Until the T-zero changes to one not
  // given before.
  if (history.leftTZeros.has(tZeroMs)) {
    return notRecognized(
      "t-zero-given-again",
      `TZeroLaunchDate is ${instantText(tZeroMs)} again, after a later read had moved away from it or cleared it`,
    );
  }
  const status = {
    timingSource: "spacex-countdown",
    tZeroMs,
    tZeroPrecision: "second",
  } as const;

  if (entry.tZeroPaused) {
    // A hold: TZeroValue is taken to be the held clock value in seconds.
    const held = entry.tZeroValue;
    if (held === null) {
      return notRecognized(
        "held-value-missing",
        "TZeroPaused is true and TZeroValue is null",
      );
    }
    const { maxHoldBeforeTZeroSeconds } = PUBLISHED_FILE_LIMITS;
    if (
      !Number.isFinite(held) ||
      held > 0 ||
      held < -maxHoldBeforeTZeroSeconds
    ) {
      return notRecognized(
        "held-value-out-of-range",
        `TZeroPaused is true and TZeroValue is ${String(held)}, outside -${String(maxHoldBeforeTZeroSeconds)} to 0`,
      );
    }
    return {
      kind: "usable",
      status: { ...status, hold: { missionClockSeconds: held } },
      liftoff: "notYet",
      rules: ["countdown-hold"],
    };
  }

  // Counting, at a T-zero that an earlier read gave beside a hold: the hold
  // has ended and the file gives no new T-zero, so the clock it would run is
  // the planned one, which the hold has made wrong.
  if (history.heldTZeros.has(tZeroMs)) {
    return notRecognized(
      "hold-ended-without-new-t-zero",
      `TZeroPaused is false again at TZeroLaunchDate ${instantText(tZeroMs)}, which an earlier read gave beside TZeroPaused true`,
    );
  }
  // Counting at a T-zero no read gave before it came: a countdown is not seen
  // to run up to it, so liftoff is never taken. This also leaves a mission
  // whose kept reads begin after its T-zero not recognized.
  const firstSeen = history.firstSeenAt.get(tZeroMs);
  if (firstSeen !== undefined && firstSeen >= tZeroMs) {
    return notRecognized(
      "t-zero-first-given-after-itself",
      `TZeroLaunchDate ${instantText(tZeroMs)} was first given by the read started at ${instantText(firstSeen)}, at or after it`,
    );
  }

  // Counting down, or past T-zero with no read after it yet.
  if (presentMs < tZeroMs) {
    return {
      kind: "usable",
      status,
      liftoff: "notYet",
      rules: ["countdown-counting"],
    };
  }
  const readBy =
    tZeroMs + LIFTOFF_READ_DELAY_MS + COUNTDOWN_LIVE_READ_AGE_LIMIT_MS;
  if (presentMs <= readBy) {
    return {
      kind: "usable",
      status,
      liftoff: "unconfirmed",
      rules: ["countdown-counting", "countdown-liftoff-unconfirmed"],
    };
  }
  return notRecognized(
    "no-read-after-t-zero",
    `T-zero ${instantText(tZeroMs)} has passed and no resolved read started ${String(LIFTOFF_READ_DELAY_MS / 1000)} s after it gives it unchanged by ${instantText(readBy)}`,
  );
}
