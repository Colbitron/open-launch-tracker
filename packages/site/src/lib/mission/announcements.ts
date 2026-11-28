// What is announced to a screen reader as the mission clock moves, and
// when, decided without a component.
//
// The mission clock and every vehicle's altitude and speed change many
// times a second; none of that is announced. What is:
//
// - an event the clock runs past, as it passes;
// - a change in what is said of a vehicle apart from its numbers, as the
//   clock runs: its phase, how its position is known, passing the end of
//   its trajectory, or passing the time it was reported lost;
// - the event a jump lands on, such as one made with the jump-to-event
//   buttons, since the viewer chose to go there. A jump announces nothing
//   else: whatever lay between was not shown;
// - a vehicle's outcome, lost, as planned or not as planned, each time it
//   comes to be said while the viewer watches (`outcomesToAnnounce`):
//   because the status file brought it, and the moment on show is not
//   before it, or because the running clock reached the moment it is said
//   from, again after a scrub back before it, as an event is. It is
//   announced as the report it is, in every way of viewing.
//
// A T-zero that moves, and a hold that begins or ends, announce none of
// these: ShownMission.svelte says the change (countdown-news.ts), and,
// while live, where live then stands.
//
// In a preview the moment on show is later than the live moment, and what
// the clock runs past there has not happened. Such a change is marked as
// planned, and is put into words that say it is the plan: a planned event
// is never announced as one that passed, and a vehicle the plan takes past
// the end of its trajectory ahead of live is never announced as having
// landed or gone (vehicle-words.ts).
//
// Announcements are spaced out. After one is made, whatever the running
// clock brings in the next few seconds is held and made together, so a
// replay running at hours a second says "12 events passed" once instead of
// twelve things at once. A jump is announced at once: the viewer asked for
// it, and is waiting to hear where it led.
//
// What is announced together is gathered into few lines, and never cut
// short: many events are counted rather than named, an event not flown as
// planned is never counted as passed, and vehicles of which the same is
// said share a line. Only lines already announced are let go.
import { outcomeKey } from "#lib/mission/mission-to-show.js";
import type {
  EventToShow,
  OutcomeToSay,
} from "#lib/mission/mission-to-show.js";
import {
  inPreview,
  outcomeSaidAt,
  reachedSecondOf,
  sameStanding,
  vehicleStatusAt,
} from "#lib/mission/text-view.js";
import type { VehicleStatus } from "#lib/mission/text-view.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";
import { LONGEST_COUNTED_GAP_MS } from "#lib/replay/clock.js";
import type { ReplayClockMode } from "#lib/replay/clock.js";

/** The least time between two announcements, in milliseconds of viewing. */
export const QUIET_BETWEEN_ANNOUNCEMENTS_MS = 3000;

/** What the replay player showed at one of its readings. */
export interface ClockReading {
  /** The mission-clock time on show, in seconds. */
  readonly seconds: number;
  readonly mode: ReplayClockMode;
  /** The chosen replay speed, in seconds of mission clock per second. */
  readonly speed: number;
  /**
   * The live moment on the mission clock, in seconds, for a mission that
   * can be viewed live; undefined for one that cannot, all of which has
   * happened.
   */
  readonly liveSeconds?: number | undefined;
  /**
   * T-zero, in milliseconds since the Unix epoch, as the player had it.
   * Between two readings with different ones T-zero moved, which is
   * announced on its own.
   */
  readonly tZeroMs?: number | undefined;
  /**
   * The value the mission clock is held at, in seconds, while it is in a
   * hold, as the player had it. Between two readings with different ones
   * a hold began, moved or ended, which is announced on its own.
   */
  readonly heldAtSeconds?: number | undefined;
}

/**
 * Whether two readings count the mission clock in the same way: from the
 * same T-zero, and both in the same hold or in none. Between two that do
 * not, live was moved, by the countdown and not by time passing.
 */
export function sameTiming(before: ClockReading, after: ClockReading): boolean {
  return (
    before.tZeroMs === after.tZeroMs &&
    before.heldAtSeconds === after.heldAtSeconds
  );
}

/**
 * Set on a change that is of the plan and not of what has happened: it is
 * later than the live moment. Absent on one that has happened.
 */
interface Planned {
  readonly planned?: true;
}

/** Something worth announcing. */
export type Change =
  | ({
      /** The clock ran past these events, in the order it passed them. */
      readonly kind: "events-passed";
      readonly events: readonly EventToShow[];
    } & Planned)
  | ({
      /** A jump landed on the moment of these events. */
      readonly kind: "arrived";
      readonly events: readonly EventToShow[];
    } & Planned)
  | ({
      /** What is said of a vehicle changed, apart from its numbers. */
      readonly kind: "vehicle";
      readonly vehicleId: string;
      readonly status: VehicleStatus;
    } & Planned)
  | {
      /**
       * A vehicle's outcome came to be said. Never planned: an outcome is a
       * report of what has happened, whatever the way of viewing.
       */
      readonly kind: "outcome";
      readonly outcome: OutcomeToSay;
    };

const plannedIf = (planned: boolean): Planned =>
  planned ? { planned: true } : {};

/**
 * Whether the clock ran on from one reading to the next, or jumped. A
 * running replay moves forward by no more than its speed allows between two
 * readings (see LONGEST_COUNTED_GAP_MS in clock.ts), so a longer move, or
 * one backward, was a jump. Live always shows the present, so from live to
 * live the clock ran on however long the gap: what happened meanwhile did
 * pass. A paused clock only ever jumps.
 */
export function ranOn(before: ClockReading, after: ClockReading): boolean {
  if (before.mode === "paused" || after.seconds < before.seconds) return false;
  if (before.mode === "live" && after.mode === "live") return true;
  const speed = before.mode === "live" ? 1 : before.speed;
  const farthest = (LONGEST_COUNTED_GAP_MS / 1000) * speed;
  // A little slack, for sums of floating-point numbers.
  return after.seconds - before.seconds <= farthest * 1.001 + 1e-6;
}

/** What changed between two readings that is worth announcing. */
export function changesBetween(
  mission: {
    readonly events: readonly EventToShow[];
    readonly vehicles: readonly VehiclePositions[];
  },
  before: ClockReading,
  after: ClockReading,
): Change[] {
  if (after.seconds === before.seconds) return [];
  // T-zero moved, or a hold began or ended: that is said, with where live
  // then stands (ShownMission.svelte), and nothing else. Live jumps with
  // it, and what it jumps over did not pass: it was moved past.
  if (!sameTiming(before, after)) return [];
  const byTime = (a: EventToShow, b: EventToShow) =>
    a.missionClockSeconds - b.missionClockSeconds;

  // In a preview, what the moment on show comes to has not happened.
  const preview = inPreview(after.seconds, after.liveSeconds);

  if (!ranOn(before, after)) {
    const events = mission.events.filter(
      (event) => event.missionClockSeconds === after.seconds,
    );
    return events.length > 0
      ? [{ kind: "arrived", events, ...plannedIf(preview) }]
      : [];
  }

  const changes: Change[] = [];
  // Passed as the text view says: once the clock reads the event's second.
  const reached = mission.events
    .filter(
      ({ missionClockSeconds }) =>
        !reachedSecondOf(missionClockSeconds, before.seconds) &&
        reachedSecondOf(missionClockSeconds, after.seconds),
    )
    .sort(byTime);
  // And only if the live moment has reached it too. One it has not is an
  // event of the plan, which the clock on show ran past in a preview.
  const happened = ({ missionClockSeconds }: EventToShow) =>
    after.liveSeconds === undefined ||
    reachedSecondOf(missionClockSeconds, after.liveSeconds);
  const passed = reached.filter(happened);
  const planned = reached.filter((event) => !happened(event));
  if (passed.length > 0)
    changes.push({ kind: "events-passed", events: passed });
  if (planned.length > 0)
    changes.push({ kind: "events-passed", events: planned, planned: true });
  // Both judged by the same live moment, so that only the moment on show
  // moving makes a change: an end the plan reaches ahead of live is said
  // as the plan's.
  for (const positions of mission.vehicles) {
    const status = vehicleStatusAt(positions, after.seconds, after.liveSeconds);
    const earlier = vehicleStatusAt(
      positions,
      before.seconds,
      after.liveSeconds,
    );
    if (!sameStanding(earlier, status)) {
      changes.push({
        kind: "vehicle",
        vehicleId: positions.trajectory.vehicleId,
        status,
        ...plannedIf(preview),
      });
    }
  }
  return changes;
}

/**
 * Which outcomes the page has had before it, by key (`outcomeKey`), each
 * with whether it was said at the last moment looked at.
 */
export type OutcomesSeen = ReadonlyMap<string, boolean>;

/**
 * What a mission's first look starts from. `known` holds the keys of the
 * outcomes the mission carried before this look: undefined for a mission
 * newly on show, all of whose outcomes were there when the viewer came
 * and are news to no one; and, for one that starts again while on show,
 * as when it becomes Ended, those its last value carried, so that an
 * outcome which arrived with the new value is still announced.
 */
export function outcomesSeenAtStart(
  known: ReadonlySet<string> | undefined,
  outcomes: readonly OutcomeToSay[],
): OutcomesSeen {
  return new Map(
    (known === undefined ? outcomes.map(outcomeKey) : [...known]).map(
      (key) => [key, true] as const,
    ),
  );
}

/**
 * The outcomes to announce at a look at the mission, and what has then
 * been seen. An outcome is announced when it comes to be said
 * (`outcomeSaidAt`) while the viewer watches:
 *
 * - it was not there at the last look, so the status file has just
 *   brought it, and it is said at the moment on show: at live, in a replay
 *   of a moment not before it, or in a preview;
 * - or it was there and not yet said, and the clock ran on (`ranOn`) to
 *   the moment it is said from. A jump past that moment announces nothing,
 *   as a jump announces no vehicle's change. A loss the clock runs past is
 *   left to the vehicle's own change, which says it.
 *
 * One that arrives while the moment on show is before it waits, and is
 * announced when the clock runs on to it. One already said is never said
 * again by a look that finds it still said, so reading the status file
 * again announces nothing. One the viewer goes back before is no longer
 * said, and is announced again when the clock runs on to it, as an event
 * the clock runs past again is: the text view says it again then.
 */
export function outcomesToAnnounce(
  seen: OutcomesSeen,
  outcomes: readonly OutcomeToSay[],
  missionClockSeconds: number,
  ranOn: boolean,
): { readonly changes: Change[]; readonly seen: OutcomesSeen } {
  const changes: Change[] = [];
  const next = new Map<string, boolean>();
  for (const outcome of outcomes) {
    const key = outcomeKey(outcome);
    const said = outcomeSaidAt(outcome, missionClockSeconds);
    const before = seen.get(key);
    const arrived = before === undefined;
    const reached = before === false && ranOn && outcome.kind !== "lost";
    if (said && (arrived || reached))
      changes.push({ kind: "outcome", outcome });
    next.set(key, said);
  }
  return { changes, seen: next };
}

/** Changes held back until enough time has passed since the last announcement. */
export interface HeldAnnouncements {
  /** When the last announcement was made; undefined before the first. */
  readonly saidAtMs: number | undefined;
  readonly held: readonly Change[];
}

export const NOTHING_HELD: HeldAnnouncements = {
  saidAtMs: undefined,
  held: [],
};

/**
 * What is still held once the viewer has jumped to `missionClockSeconds`:
 * an outcome held back by the spacing is kept if it is still said at the
 * moment the jump lands on, so that a viewer who jumps just after it
 * arrived still hears it, after the jump's own line; one that the moment
 * landed on is before is let go, since the text view no longer says it.
 * Whatever else is held stays to `announceWhenDue`.
 */
export function heldAfterJump(
  { saidAtMs, held }: HeldAnnouncements,
  missionClockSeconds: number,
): HeldAnnouncements {
  return {
    saidAtMs,
    held: held.filter(
      (change) =>
        change.kind !== "outcome" ||
        outcomeSaidAt(change.outcome, missionClockSeconds),
    ),
  };
}

/**
 * Adds changes to those held, keeping only what is still true: events
 * passed are gathered into one list, and planned ones into another, a
 * vehicle keeps only its latest change, and a jump drops everything held
 * before it, which the viewer has left behind, but an outcome: what is
 * held of outcomes after a jump is what still applies where it landed
 * (`heldAfterJump`), and is said after it.
 */
function gathered(
  held: readonly Change[],
  changes: readonly Change[],
): Change[] {
  let result = [...held];
  for (const change of changes) {
    if (change.kind === "arrived") {
      result = [change, ...result.filter((one) => one.kind === "outcome")];
    } else if (change.kind === "events-passed") {
      // Those that passed in one list, and those of the plan in another.
      const earlier = result.flatMap((one) =>
        one.kind === "events-passed" && one.planned === change.planned
          ? [one]
          : [],
      )[0];
      result = result.filter((one) => one !== earlier);
      result.unshift({
        ...change,
        events: [...(earlier?.events ?? []), ...change.events],
      });
    } else if (change.kind === "outcome") {
      // An outcome is held once, however often it is brought.
      const key = outcomeKey(change.outcome);
      result = result.filter(
        (one) => one.kind !== "outcome" || outcomeKey(one.outcome) !== key,
      );
      result.push(change);
    } else {
      result = result.filter(
        (one) => one.kind !== "vehicle" || one.vehicleId !== change.vehicleId,
      );
      result.push(change);
    }
  }
  return result;
}

/**
 * Takes in new changes as of `nowMs` and says what to announce now: all
 * that is held, if nothing was announced in the last few seconds, and
 * nothing otherwise. A jump is the exception: the viewer has just asked for
 * it, so the event it lands on is announced at once. Call this with no
 * changes when the quiet time is up, to let out what is still held;
 * `waitMs` says how long that is from now.
 */
export function announceWhenDue(
  { saidAtMs, held }: HeldAnnouncements,
  changes: readonly Change[],
  nowMs: number,
): {
  readonly say: readonly Change[];
  readonly next: HeldAnnouncements;
  /** How long until what is still held may be announced; undefined when nothing is held. */
  readonly waitMs: number | undefined;
} {
  const all = gathered(held, changes);
  const sinceLastMs =
    saidAtMs === undefined ? Number.POSITIVE_INFINITY : nowMs - saidAtMs;
  if (all.length === 0) {
    return { say: [], next: { saidAtMs, held: [] }, waitMs: undefined };
  }
  const jumped = changes.some((change) => change.kind === "arrived");
  if (
    jumped ||
    sinceLastMs >= QUIET_BETWEEN_ANNOUNCEMENTS_MS ||
    sinceLastMs < 0
  ) {
    return { say: all, next: { saidAtMs: nowMs, held: [] }, waitMs: undefined };
  }
  return {
    say: [],
    next: { saidAtMs, held: all },
    waitMs: QUIET_BETWEEN_ANNOUNCEMENTS_MS - sinceLastMs,
  };
}

/** More events than this, passing at once, are counted, not named one by one. */
const NAMED_AT_ONCE = 3;

/**
 * One line to announce, before it is put into words. One marked as planned
 * must be said as the plan, never as something that happened.
 */
export type AnnouncementLine =
  | ({
      /** A jump landed on the moment of these events. */
      readonly kind: "arrived";
      readonly events: readonly EventToShow[];
    } & Planned)
  | ({
      /**
       * The clock passed this event, or, for one not flown as planned, the
       * time it was planned for, which the line must say.
       */
      readonly kind: "event-passed";
      readonly event: EventToShow;
    } & Planned)
  | ({
      /** The clock passed this many events flown as planned; `last` is the last of them. */
      readonly kind: "events-passed";
      readonly count: number;
      readonly last: EventToShow;
    } & Planned)
  | {
      /** Among many passed at once, these were not flown as planned. */
      readonly kind: "events-not-as-planned";
      readonly events: readonly EventToShow[];
    }
  | ({
      /** The same is now said of each of these vehicles. */
      readonly kind: "vehicles";
      readonly vehicleIds: readonly string[];
      readonly status: Exclude<VehicleStatus, { readonly state: "unknown" }>;
    } & Planned)
  | {
      /** A vehicle's outcome, to be said as the report it is. */
      readonly kind: "outcome";
      readonly outcome: OutcomeToSay;
    };

/**
 * The lines that announce some changes, all of them, in as few lines as
 * keeps them clear. A few events are named one by one. More are counted,
 * and the count is of the events flown as planned only, since an event not
 * flown as planned did not pass as one; those are named in a line of their
 * own. Vehicles of which the same is now said share one line. A vehicle
 * with nothing to say, as when there is no time, is left out. Each outcome
 * has a line of its own, after the vehicles.
 */
export function announcementLines(
  changes: readonly Change[],
): AnnouncementLine[] {
  const lines: AnnouncementLine[] = [];
  const vehicleLines: ({
    kind: "vehicles";
    vehicleIds: string[];
    status: Exclude<VehicleStatus, { readonly state: "unknown" }>;
  } & Planned)[] = [];
  const outcomeLines: AnnouncementLine[] = [];
  for (const change of changes) {
    if (change.kind === "arrived") {
      lines.push(change);
    } else if (change.kind === "outcome") {
      outcomeLines.push(change);
    } else if (change.kind === "events-passed") {
      const { events } = change;
      const planned = plannedIf(change.planned === true);
      if (events.length <= NAMED_AT_ONCE) {
        for (const event of events) {
          lines.push({ kind: "event-passed", event, ...planned });
        }
        continue;
      }
      const flown = events.filter(({ flownState }) => flownState === undefined);
      const notAsPlanned = events.filter(
        ({ flownState }) => flownState !== undefined,
      );
      const last = flown.at(-1);
      if (flown.length === 1 && last !== undefined) {
        lines.push({ kind: "event-passed", event: last, ...planned });
      } else if (last !== undefined) {
        lines.push({
          kind: "events-passed",
          count: flown.length,
          last,
          ...planned,
        });
      }
      if (notAsPlanned.length > 0) {
        lines.push({ kind: "events-not-as-planned", events: notAsPlanned });
      }
    } else {
      const { status, vehicleId } = change;
      if (status.state === "unknown") continue;
      const same = vehicleLines.find(
        (line) =>
          sameStanding(line.status, status) && line.planned === change.planned,
      );
      if (same === undefined) {
        vehicleLines.push({
          kind: "vehicles",
          vehicleIds: [vehicleId],
          status,
          ...plannedIf(change.planned === true),
        });
      } else {
        same.vehicleIds.push(vehicleId);
      }
    }
  }
  return [...lines, ...vehicleLines, ...outcomeLines];
}

/**
 * The lines to keep in the log once a batch is added: the whole batch,
 * however long, and as many of the latest lines before it as keep the log
 * at `most` lines. A line is let go only once it has been announced.
 */
export function keptAnnouncements<Line>(
  kept: readonly Line[],
  batch: readonly Line[],
  most: number,
): Line[] {
  const room = Math.max(0, most - batch.length);
  return [...kept.slice(kept.length - Math.min(room, kept.length)), ...batch];
}
