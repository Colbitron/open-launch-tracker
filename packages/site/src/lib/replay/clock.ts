/**
 * The replay clock: which moment on the mission clock is on show. Viewing is
 * always "show the mission at mission-clock time t", live, in replay or in
 * preview, so this is the one place that decides t.
 *
 * A clock is plain, immutable data. Every function takes the clock and the
 * instant to answer for, read by the caller from its time source, and
 * returns the clock as of that instant. Nothing here reads a global clock,
 * so the same inputs always give the same clock.
 *
 * Modes, which say how the moment on show moves:
 * - **live**: shows the present moment on the mission clock, at real time,
 *   whatever the chosen speed.
 * - **running**: a chosen moment moving forward at the chosen speed.
 * - **paused**: a chosen moment, held.
 *
 * Ways of viewing, which say where the moment on show is ({@link viewing}):
 * - **live**: the mode of that name.
 * - **replay**: a chosen moment at or before the present.
 * - **preview**: a chosen moment later than the present, which shows the
 *   plan. Only a mission that can be live has one: an Ended mission, and one
 *   whose present is past the end of its coverage, are all replay.
 *
 * The way of viewing is never stored. It is read from the moment on show
 * and the present each time it is asked for, so nothing has to keep it
 * true: when the present reaches a paused preview's moment, that moment is
 * a replay from then on, still paused and still on show; and when T-zero
 * moves ({@link moveTZero}), each moment keeps its place on the mission
 * clock and is judged against the new present.
 *
 * Bounds. A chosen moment is one the mission's data covers: from the start
 * of the coverage to its end, the end of the plan.
 * - Seeking outside the coverage lands on its nearer end.
 * - A running replay that reaches the present joins live, and stays live:
 *   it does not run on into a preview by itself.
 * - A running preview runs on along the plan, ahead of the present, and
 *   pauses at the end of the coverage. So does a running replay of a
 *   mission that cannot be live. Playing from that end starts again from
 *   the start of the coverage.
 * - Live lasts while the present is not past the end of the coverage. When
 *   the present passes it, the clock pauses at the end, as a replay.
 * - While the present is still before the coverage starts, live is the
 *   countdown to it and every chosen moment is a preview. Live cannot be
 *   paused then: the present is not a moment the data covers, so there is
 *   nothing to hold.
 * - An Ended mission is never viewed live (see {@link ReplayClockOptions}):
 *   its present counts as past everything, so the whole coverage is a
 *   replay and live cannot be reached, whatever the time source says.
 * - Opened with no moment asked for, a clock that can be live opens live;
 *   one that cannot opens paused just before T-zero, not at the start of
 *   the coverage ({@link replayOpensAtSeconds}).
 *
 * A hold (docs/spec/live-mode.md, "Holds, scrubs and failures"). While the
 * mission clock is in a hold the present does not move: it is the held
 * value, whatever T-zero and the time source say ({@link hold}). Every
 * rule above reads the present in one place, so each holds as it stands:
 * live shows the held value and stays there; a chosen moment at or before
 * it is a replay and one after it a preview; a running replay that reaches
 * it joins live; a running preview runs on along the plan. When the hold
 * ends, live shows the present again, counted from the T-zero the clock
 * then has, and a chosen moment keeps its place and is judged against it.
 *
 * Leaving and returning to live. Pausing leaves live and holds the present
 * moment, which is a replay from then on. Seeking leaves live and keeps
 * running from the chosen moment: a replay if it is before the present, a
 * preview if it is after. The clock returns to live through {@link goLive},
 * or when a running replay catches up with the present.
 *
 * Readings of the time source. An instant that is not a finite number is no
 * reading at all (see {@link isReading}): every function given one returns
 * the clock unchanged. A running clock advances by the time between two
 * readings, capped at {@link LONGEST_COUNTED_GAP_MS}; a gap that is negative,
 * from a system clock set back, counts as no time. So a device that draws
 * fewer than four frames a second shows a replay in slow motion rather than
 * in leaps, and a laptop waking from sleep or a tab hidden for an hour
 * carries on from where it was. Live is not affected: it always shows the
 * present, wherever the time source says that is. A running preview that
 * the present has overtaken meanwhile is a running replay from then on.
 *
 * The coverage is set when the clock is created, and nothing here changes
 * it: a page that reuses one component for another mission must create a
 * new player for it, for example inside a `{#key}` block for the mission.
 *
 * Not built yet, and what it would need:
 * - "Match my stream" (milestone 4, docs/spec/live-mode.md) delays the
 *   display by up to about 60 seconds. It would be a second time source,
 *   offset from the first by the delay, passed in where the time source is;
 *   live then shows the delayed present. Changing the delay makes that
 *   source jump, and a running clock treats the jump like any other gap
 *   between readings: a jump back counts as no time, and a jump forward
 *   advances it by at most the cap.
 */
import { missionClockSeconds } from "@open-launch-tracker/flight-model";
import { REAL_TIME, type ReplaySpeed } from "#lib/replay/speeds.js";

/**
 * The most time between two readings of the time source that a running
 * replay counts, in milliseconds of viewing: about a quarter of a second.
 * Frames on a struggling device come a few hundred milliseconds apart; a
 * longer gap means the clock was not being drawn, or barely.
 */
export const LONGEST_COUNTED_GAP_MS = 250;

/**
 * How long before T-zero a clock that cannot be live opens when no moment
 * is asked for, in seconds of mission clock. Fifteen seconds before
 * liftoff, so that a replay opens on the flight about to start, a press of
 * Run away, rather than at the start of its coverage, which can be most of
 * an hour earlier with nothing moving. The number is the maintainer's
 * choice (packages/site/README.md, "Refreshing").
 */
export const OPENS_BEFORE_LIFTOFF_SECONDS = 15;

/**
 * The moment a clock that cannot be live opens at, paused, when no moment
 * is asked for: {@link OPENS_BEFORE_LIFTOFF_SECONDS} before T-zero, kept
 * within the coverage, so a coverage that starts later than that opens at
 * its start and one that ends sooner opens at its end. The countdown
 * before it stays on the timeline.
 */
export function replayOpensAtSeconds(coverage: MissionClockSpan): number {
  return clamp(-OPENS_BEFORE_LIFTOFF_SECONDS, coverage);
}

/**
 * How much viewing the clock remembers what it showed for, in milliseconds;
 * see {@link wasShownRecently}.
 */
const REMEMBERED_VIEWING_MS = 1000;

const MILLISECONDS_PER_SECOND = 1000;

/** A stretch of the mission clock, in seconds, with start ≤ end. */
export interface MissionClockSpan {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** Whether the clock is live, or shows a chosen moment that is running or paused. */
export type ReplayClockMode = "live" | "running" | "paused";

/**
 * Which side of the present the moment on show is on: live at it, a replay
 * at or before it, a preview after it.
 */
export type Viewing = "live" | "replay" | "preview";

/**
 * What was on show between two readings while the moment on show moved
 * steadily forward, or stood still: from `fromSeconds` at `fromMs` to
 * `toSeconds` at `toMs`.
 */
interface ShownStretch {
  readonly fromMs: number;
  readonly fromSeconds: number;
  readonly toMs: number;
  readonly toSeconds: number;
}

export interface ReplayClock {
  /** T-zero, in milliseconds since the Unix epoch. */
  readonly tZeroMs: number;
  /** The stretch of the mission clock that the mission's data covers. */
  readonly coverage: MissionClockSpan;
  readonly mode: ReplayClockMode;
  /** The mission-clock time on show, in seconds. */
  readonly missionSeconds: number;
  /** The chosen speed, of a replay or a preview. Live always runs at real time. */
  readonly speed: ReplaySpeed;
  /** Whether the mission is Ended, and so never viewed live. */
  readonly ended: boolean;
  /**
   * The value the mission clock is held at, in seconds, while it is in a
   * hold: the present, for as long as the hold lasts. Undefined while the
   * mission clock counts.
   */
  readonly heldAtSeconds: number | undefined;
  /** The instant, from the time source, that this clock answers for. */
  readonly readAtMs: number;
  /**
   * What was on show during the last second of viewing, since the last
   * jump, oldest first. The last stretch ends at the moment on show now.
   */
  readonly recentlyShown: readonly ShownStretch[];
}

export interface ReplayClockOptions {
  /** T-zero, in milliseconds since the Unix epoch. */
  tZeroMs: number;
  /** The stretch of the mission clock that the mission's data covers. */
  coverage: MissionClockSpan;
  /**
   * A moment to open at, paused, such as one from the address. Without one
   * the clock opens live if it can, and otherwise paused just before T-zero
   * ({@link replayOpensAtSeconds}). The moment is kept within the coverage, so one before it
   * starts opens at its start, and one after it ends opens at its end. A
   * moment later than the present opens as a preview, and the same moment
   * opened once the present has passed it opens as a replay.
   */
  openAtSeconds?: number | undefined;
  /**
   * Whether the clock runs on from the moment to open at, at the chosen
   * speed, where it would otherwise open paused there: for a viewer coming
   * back to a replay or a preview they left running. It means nothing
   * without a moment to open at. False if omitted.
   */
  openRunning?: boolean | undefined;
  /** The replay speed to start with; real time if omitted. */
  speed?: ReplaySpeed | undefined;
  /**
   * The mission is Ended. An Ended mission is never viewed live: its whole
   * coverage is a replay, which opens paused just before T-zero or at the
   * moment asked for, whatever the time source says. Without this, a viewer whose
   * device clock is wrong, or a mission whose T-zero is recent, could open
   * an Ended mission as live. False if omitted.
   */
  ended?: boolean | undefined;
  /**
   * The value the mission clock is held at, in seconds, for a mission in a
   * hold as the clock is created; see {@link hold}. Counting if omitted.
   */
  heldAtSeconds?: number | undefined;
}

/**
 * Whether an instant from the time source is a reading: a finite number.
 * Anything else counts as no reading, and leaves a clock as it was.
 */
export function isReading(instantMs: number): boolean {
  return Number.isFinite(instantMs);
}

/**
 * Creates a clock as of `instantMs`.
 *
 * @throws {RangeError} if T-zero, the coverage, the opening moment or the
 *   held value is not finite, the coverage ends before it starts, or
 *   `instantMs` is not a reading. These come from the mission's data, from a checked address or
 *   from a reading the caller has checked with {@link isReading}, so such a
 *   value is a bug, not something a viewer did.
 */
export function createReplayClock(
  {
    tZeroMs,
    coverage,
    openAtSeconds,
    openRunning = false,
    speed = REAL_TIME,
    ended = false,
    heldAtSeconds,
  }: ReplayClockOptions,
  instantMs: number,
): ReplayClock {
  const { startSeconds, endSeconds } = coverage;
  if (
    !Number.isFinite(tZeroMs) ||
    !Number.isFinite(startSeconds) ||
    !Number.isFinite(endSeconds) ||
    startSeconds > endSeconds ||
    (openAtSeconds !== undefined && !Number.isFinite(openAtSeconds)) ||
    (heldAtSeconds !== undefined && !Number.isFinite(heldAtSeconds)) ||
    !isReading(instantMs)
  ) {
    throw new RangeError(
      "T-zero, the coverage, the opening moment, the held value and the instant must be finite, and the coverage must not end before it starts.",
    );
  }
  const base: ReplayClock = {
    tZeroMs,
    coverage: { startSeconds, endSeconds },
    mode: "paused",
    missionSeconds: startSeconds,
    speed,
    ended,
    heldAtSeconds,
    readAtMs: instantMs,
    recentlyShown: [],
  };
  const opened =
    openAtSeconds !== undefined
      ? settle({
          ...base,
          mode: openRunning ? "running" : "paused",
          missionSeconds: openAtSeconds,
        })
      : settle(
          canGoLive(base)
            ? { ...base, mode: "live" }
            : { ...base, missionSeconds: replayOpensAtSeconds(coverage) },
        );
  return { ...opened, recentlyShown: [standingAt(opened)] };
}

/** The clock as of `instantMs`: what it shows once the time since its last reading has passed. */
export function advance(clock: ReplayClock, instantMs: number): ReplayClock {
  return transition(clock, instantMs, (current) => current);
}

/**
 * Runs a paused clock, a replay or a preview. Paused at the end of the
 * coverage, it starts again from the start. Live and a running clock are
 * unchanged.
 */
export function play(clock: ReplayClock, instantMs: number): ReplayClock {
  return transition(clock, instantMs, (current) => {
    if (current.mode !== "paused") {
      return current;
    }
    const { startSeconds, endSeconds } = current.coverage;
    return settle({
      ...current,
      mode: "running",
      missionSeconds:
        current.missionSeconds >= endSeconds
          ? startSeconds
          : current.missionSeconds,
    });
  });
}

/**
 * Holds the moment on show. Pausing live leaves it, holding the present,
 * unless the present is before the coverage starts: it is then no moment
 * the data covers, and the clock stays live.
 */
export function pause(clock: ReplayClock, instantMs: number): ReplayClock {
  return transition(clock, instantMs, (current) =>
    current.mode === "live" &&
    current.missionSeconds < current.coverage.startSeconds
      ? current
      : settle({ ...current, mode: "paused" }),
  );
}

/**
 * Shows a chosen moment, kept within the coverage: a replay if it is at or
 * before the present, a preview if it is after. A paused clock stays
 * paused. Live and a running clock run on from the moment, except that
 * seeking from live to the present itself stays live.
 *
 * @throws {RangeError} if `missionSeconds` is not finite. A moment from the
 *   address is checked when it is read, so such a value is a bug.
 */
export function seek(
  clock: ReplayClock,
  missionSeconds: number,
  instantMs: number,
): ReplayClock {
  if (!Number.isFinite(missionSeconds)) {
    throw new RangeError("A moment on the mission clock must be finite.");
  }
  return transition(clock, instantMs, (current) => {
    if (current.mode === "live" && missionSeconds === current.missionSeconds) {
      return current;
    }
    return settle({
      ...current,
      mode: current.mode === "live" ? "running" : current.mode,
      missionSeconds,
    });
  });
}

/**
 * Changes the replay speed. The moment on show is unchanged: the time up to
 * `instantMs` runs at the old speed and the time after it at the new one.
 */
export function setSpeed(
  clock: ReplayClock,
  speed: ReplaySpeed,
  instantMs: number,
): ReplayClock {
  return transition(clock, instantMs, (current) =>
    settle({ ...current, speed }),
  );
}

/** Shows the present moment, if live is possible; see {@link canGoLive}. */
export function goLive(clock: ReplayClock, instantMs: number): ReplayClock {
  return transition(clock, instantMs, (current) =>
    canGoLive(current) ? settle({ ...current, mode: "live" }) : current,
  );
}

/**
 * Applies a new T-zero, as when a hold ends or a scrubbed mission is given
 * its next attempt. The plan moves with T-zero, so every moment keeps its
 * place on the mission clock: a paused or running clock shows the same
 * mission-clock time as before, and runs on or stays paused as it was. What
 * moves is the present. Live follows it at once. A chosen moment is judged
 * against it anew ({@link viewing}): a preview is still one while its
 * moment is later than the new present, and a replay whose moment the new
 * T-zero has put back ahead of the present is a preview.
 *
 * @throws {RangeError} if `tZeroMs` is not finite.
 */
export function moveTZero(
  clock: ReplayClock,
  tZeroMs: number,
  instantMs: number,
): ReplayClock {
  if (!Number.isFinite(tZeroMs)) {
    throw new RangeError("T-zero must be finite.");
  }
  return transition(clock, instantMs, (current) =>
    settle({ ...current, tZeroMs }),
  );
}

/**
 * Begins a hold at a value of the mission clock, moves one to another
 * value, or, with undefined, ends it. While it lasts the present is the
 * held value: live stands there, and a chosen moment keeps its place on
 * the mission clock and is judged against it ({@link viewing}), as it is
 * against a new T-zero. When it ends, the present is counted again from
 * the clock's T-zero, so the T-zero the countdown resumed with is applied
 * first, by {@link moveTZero}, as of the same instant.
 *
 * @throws {RangeError} if `heldAtSeconds` is neither finite nor undefined.
 */
export function hold(
  clock: ReplayClock,
  heldAtSeconds: number | undefined,
  instantMs: number,
): ReplayClock {
  if (heldAtSeconds !== undefined && !Number.isFinite(heldAtSeconds)) {
    throw new RangeError("A held value of the mission clock must be finite.");
  }
  return transition(clock, instantMs, (current) =>
    settle({ ...current, heldAtSeconds }),
  );
}

/**
 * Whether the mission clock is in a hold as the clock has it: the present
 * stands still at the held value.
 */
export function isHeld(clock: ReplayClock): boolean {
  return !clock.ended && clock.heldAtSeconds !== undefined;
}

/**
 * Whether the clock can be live as of its last reading: the mission is not
 * Ended, and the present is not past the end of the coverage.
 */
export function canGoLive(clock: ReplayClock): boolean {
  return presentSeconds(clock) <= clock.coverage.endSeconds;
}

/**
 * The live moment on the mission clock as of the clock's last reading: the
 * present, for a mission that can be live. Undefined for one that cannot,
 * which has no live moment to be before or after. It can be earlier than
 * the coverage starts.
 */
export function liveSeconds(clock: ReplayClock): number | undefined {
  return canGoLive(clock) ? presentSeconds(clock) : undefined;
}

/**
 * How the mission is viewed as of the clock's last reading: live, in
 * replay, or in preview, which is a chosen moment later than the live one.
 * A mission that cannot be live is always viewed in replay.
 */
export function viewing(clock: ReplayClock): Viewing {
  if (clock.mode === "live") return "live";
  const live = liveSeconds(clock);
  return live !== undefined && clock.missionSeconds > live
    ? "preview"
    : "replay";
}

/**
 * Whether the moment on show reached or passed a moment on the mission
 * clock during the last second of viewing, as of the clock's last reading,
 * and has moved on from it since without a jump. A moment reached by a jump
 * counts; one jumped over, or left behind by a later jump, does not.
 */
export function wasShownRecently(
  clock: ReplayClock,
  missionSeconds: number,
): boolean {
  return clock.recentlyShown.some(
    ({ fromSeconds, toSeconds }) =>
      fromSeconds <= missionSeconds && missionSeconds <= toSeconds,
  );
}

/**
 * Whether two clocks show the same: they may differ in the reading they
 * answer for, but nothing a viewer could see from them differs. Every
 * function here that does not take an instant gives the same answer for
 * both, but for {@link liveSeconds}, which is the same to the whole second.
 */
export function showsTheSame(a: ReplayClock, b: ReplayClock): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.tZeroMs === b.tZeroMs &&
    a.ended === b.ended &&
    a.heldAtSeconds === b.heldAtSeconds &&
    a.coverage.startSeconds === b.coverage.startSeconds &&
    a.coverage.endSeconds === b.coverage.endSeconds &&
    a.mode === b.mode &&
    a.missionSeconds === b.missionSeconds &&
    a.speed === b.speed &&
    viewing(a) === viewing(b) &&
    shownLiveSecond(a) === shownLiveSecond(b) &&
    a.recentlyShown.length === b.recentlyShown.length &&
    a.recentlyShown.every((stretch, index) => {
      const other = b.recentlyShown[index];
      return (
        other?.fromSeconds === stretch.fromSeconds &&
        other.toSeconds === stretch.toSeconds
      );
    })
  );
}

/**
 * The live moment as a viewer sees it beside a chosen one: to the whole
 * second, the unit the mission clock shows. So a paused clock shows
 * something new once a second, as the live moment moves on, and not at
 * every reading.
 */
function shownLiveSecond(clock: ReplayClock): number | undefined {
  const live = liveSeconds(clock);
  return live === undefined ? undefined : Math.floor(live);
}

/**
 * How fast the moment on show moves, in seconds of mission clock per second
 * of viewing: real time when live, or zero in a hold, the chosen speed
 * when running, and zero when paused.
 */
function missionSecondsPerSecond(clock: ReplayClock): number {
  switch (clock.mode) {
    case "live":
      return isHeld(clock) ? 0 : REAL_TIME;
    case "running":
      return clock.speed;
    case "paused":
      return 0;
  }
}

/**
 * The present moment on the mission clock as of the clock's last reading.
 * Every rule that depends on the present reads it here. An Ended mission's
 * present is past everything it covers, so it is never live. In a hold the
 * present is the held value, whatever T-zero and the reading say.
 */
function presentSeconds({
  readAtMs,
  tZeroMs,
  ended,
  heldAtSeconds,
}: ReplayClock): number {
  if (ended) return Number.POSITIVE_INFINITY;
  if (heldAtSeconds !== undefined) return heldAtSeconds;
  return missionClockSeconds({ instantMs: readAtMs, tZeroMs });
}

/**
 * Every change goes through here: the clock is advanced to `instantMs`,
 * `change` is applied as of that instant, and what was on show is noted.
 * An instant that is not a reading leaves the clock unchanged.
 */
function transition(
  clock: ReplayClock,
  instantMs: number,
  change: (current: ReplayClock) => ReplayClock,
): ReplayClock {
  if (!isReading(instantMs)) {
    return clock;
  }
  const moved = settle(ranOnTo(clock, instantMs));
  const changed = change(moved);
  return {
    ...changed,
    recentlyShown: noteShown(clock, moved, changed),
  };
}

/**
 * The clock at a later reading, before its bounds are applied. A running
 * clock has moved on by the time counted between the two readings. One that
 * was a replay, at or behind the present, and has now caught up with it
 * joins live; one that was a preview, ahead of the present, runs on ahead.
 */
function ranOnTo(clock: ReplayClock, instantMs: number): ReplayClock {
  const read: ReplayClock = { ...clock, readAtMs: instantMs };
  if (clock.mode !== "running") {
    return read;
  }
  const missionSeconds =
    clock.missionSeconds +
    (countedGapMs(clock.readAtMs, instantMs) / MILLISECONDS_PER_SECOND) *
      clock.speed;
  const wasReplay = clock.missionSeconds <= presentSeconds(clock);
  const caughtUp =
    wasReplay && canGoLive(read) && missionSeconds >= presentSeconds(read);
  return caughtUp ? { ...read, mode: "live" } : { ...read, missionSeconds };
}

function countedGapMs(fromMs: number, toMs: number): number {
  return Math.min(Math.max(toMs - fromMs, 0), LONGEST_COUNTED_GAP_MS);
}

/**
 * What was on show in the last second once `before` has moved on to
 * `moved` and then become `after`. The last stretch carries on while the
 * moment on show keeps moving forward at the same rate, and a change of
 * rate starts a new one. A jump, or a reading earlier than the last, starts
 * again from the moment on show: what came before no longer led to it.
 */
function noteShown(
  before: ReplayClock,
  moved: ReplayClock,
  after: ReplayClock,
): ShownStretch[] {
  const earlier = before.recentlyShown.slice(0, -1);
  const last = before.recentlyShown.at(-1);
  if (
    last === undefined ||
    moved.readAtMs < last.toMs ||
    moved.missionSeconds < last.toSeconds ||
    after.missionSeconds !== moved.missionSeconds
  ) {
    return [standingAt(after)];
  }
  const carriedOn: ShownStretch = {
    ...last,
    toMs: moved.readAtMs,
    toSeconds: moved.missionSeconds,
  };
  const stretches =
    missionSecondsPerSecond(after) === missionSecondsPerSecond(before)
      ? [...earlier, carriedOn]
      : [...earlier, carriedOn, standingAt(after)];
  return withinLastSecond(stretches, after.readAtMs - REMEMBERED_VIEWING_MS);
}

/** A stretch of no length: the moment on show at the clock's last reading. */
function standingAt({ readAtMs, missionSeconds }: ReplayClock): ShownStretch {
  return {
    fromMs: readAtMs,
    fromSeconds: missionSeconds,
    toMs: readAtMs,
    toSeconds: missionSeconds,
  };
}

/** The parts of the stretches on show from `sinceMs` on. */
function withinLastSecond(
  stretches: readonly ShownStretch[],
  sinceMs: number,
): ShownStretch[] {
  return stretches
    .filter(({ toMs }) => toMs >= sinceMs)
    .map((stretch) => {
      const { fromMs, fromSeconds, toMs, toSeconds } = stretch;
      if (fromMs >= sinceMs) {
        return stretch;
      }
      const share = (sinceMs - fromMs) / (toMs - fromMs);
      return {
        ...stretch,
        fromMs: sinceMs,
        fromSeconds: fromSeconds + (toSeconds - fromSeconds) * share,
      };
    });
}

function clamp(
  missionSeconds: number,
  { startSeconds, endSeconds }: MissionClockSpan,
): number {
  return Math.min(Math.max(missionSeconds, startSeconds), endSeconds);
}

/** Applies the bounds and the live rules to a clock as of its last reading. */
function settle(clock: ReplayClock): ReplayClock {
  const { coverage } = clock;
  const pausedAtEnd: ReplayClock = {
    ...clock,
    mode: "paused",
    missionSeconds: coverage.endSeconds,
  };
  switch (clock.mode) {
    case "live":
      return canGoLive(clock)
        ? { ...clock, missionSeconds: presentSeconds(clock) }
        : pausedAtEnd;
    case "running":
      // The end of the plan, for a preview; the end of what there is to
      // replay, for a mission that cannot be live.
      return clock.missionSeconds >= coverage.endSeconds
        ? pausedAtEnd
        : { ...clock, missionSeconds: clamp(clock.missionSeconds, coverage) };
    case "paused":
      return {
        ...clock,
        missionSeconds: clamp(clock.missionSeconds, coverage),
      };
  }
}
