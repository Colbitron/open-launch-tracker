// Flies the stretches of a vehicle's profile, turning each into phase drafts
// of time-tagged points. The drafts become phases once the vehicle's events
// are known (see phases.ts).

import type { ReferenceFrame } from "../geometry/frames";
import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
  inertialVectorFromEarthFixed,
} from "../geometry/frames";
import {
  earthFixedVelocityFromEastNorthUp,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, dot, length, scale, subtract } from "../geometry/vector";
import { integerPower } from "../math/math";
import type { BuilderPhaseName } from "../plan/vehicle-profile";
import { wholeMilliseconds } from "../trajectory/limits";
import type { PositionLabel, TrajectoryPoint } from "../trajectory/trajectory";
import type { LaunchPlane } from "./launch-plane";
import type { PoweredPath, TimedState } from "./powered-flight";
import { launchPlaneCoordinates, verticalSpeedMPerS } from "./launch-plane";
import { dragMPerS2, fly, gravityMPerS2 } from "./dynamics";
import { solveNewton } from "./solve";

/**
 * The widest gap between points the builder writes in the Earth-fixed
 * frame. Well inside the acceptance bar's 10 s, so playback follows a
 * booster's fall through the atmosphere closely, and few enough points for
 * a flight of minutes.
 */
export const POINT_SPACING_SECONDS = 2;

/**
 * The widest gap between points of a coast in the inertial frame. Points
 * this far apart follow a ballistic arc to well under a millimeter, and keep
 * the file's rounding of positions to the decimeter from showing as an
 * acceleration: at the 2 s spacing above, that rounding alone would look
 * like 0.15 m/s² against the acceptance bar's 0.2 m/s² of gravity residual.
 *
 * The file's rounding of times adds nothing, because every point time is on
 * a whole millisecond (`pointTimes`). Until 2026-11-18 the inner times were
 * equal fractions of a stretch, and the file's rounding of one moved its
 * point along the path by the vehicle's own speed times up to half a
 * millisecond, which shows as an acceleration as the rounding of positions
 * does: up to 3.9 m on Starship Flight 15's ship in its coast at 7.7 km/s,
 * about 45 times the 0.087 m the rounding of positions can move a point.
 */
export const INERTIAL_POINT_SPACING_SECONDS = 10;

/**
 * The drag above which unpowered flight is entry rather than a coast:
 * half the acceptance bar's `gravityResidualMPerS2`, so that a
 * coast, given in the inertial frame, stays held to gravity alone.
 */
export const ENTRY_DRAG_MPER_S2 = 0.1;

/** The name of the phase in which a falling vehicle meets the atmosphere. */
export const ENTRY_PHASE_NAME: BuilderPhaseName = "entry";

export const PREDICTED: PositionLabel = {
  kind: "Predicted",
  approximate: false,
};

/**
 * Part of a trajectory with one name and frame, before it becomes a phase:
 * the profile event it starts or ends at, if any, goes with it.
 */
export interface PhaseDraft {
  readonly name: string;
  readonly frame: ReferenceFrame;
  readonly startEvent?: string;
  readonly endEvent?: string;
  readonly points: readonly TrajectoryPoint[];
}

/**
 * Times from one to another at most `spacingSeconds` apart, by default
 * `POINT_SPACING_SECONDS`, both ends included exactly, and every time
 * between them on a whole millisecond: as evenly spaced as whole
 * milliseconds allow, so that, where both ends are whole milliseconds, no
 * two steps differ by more than one.
 *
 * The trajectory file writes times to the millisecond and positions as they
 * are (`pointAsWritten`), so a point at a time between two milliseconds
 * would be read back off its own path, by its speed times the rounding:
 * up to 4.8 m at the 9.65 km/s of Artemis I's trans-lunar injection, whose
 * 1,065 s burn in 533 equal steps of 1.99812 s once put most of its points
 * there. On whole milliseconds the file's rounding of a time moves nothing.
 * The ends are event times, already whole milliseconds, except a solved
 * instant: an aimed burn's solved cut-off (`flyAimedBurnEndingEarly`), and
 * the two moments a capsule's parachutes open, its drogues' and its mains',
 * each where its fall reaches their altitude (`flyCapsuleEntry`).
 *
 * The search for the number of steps ends, and is bounded. With n steps
 * over the span D, a time between the ends is the whole millisecond
 * nearest its even place, so, in milliseconds: two such times next to each
 * other are ⌊D/n⌋ or ⌈D/n⌉ apart, and an end is at most D/n + ½ from the
 * time next to it. So once D/n is no more than both the spacing's whole
 * milliseconds and the spacing less half a millisecond, every step is
 * within the spacing; a spacing of a millisecond or more makes that
 * n = ⌈D / min(⌊spacing⌋, spacing − ½)⌉ at most. Where both ends and the
 * spacing are whole milliseconds the first n, ⌈D/spacing⌉, already does.
 * An end between milliseconds can ask for one more, and for more than one
 * only past twice as many steps as the spacing has milliseconds, 4,000 at
 * the builder's 2 s. Past the bound the function throws rather than search
 * on: that would be a fault in this arithmetic, not an input's.
 */
export function pointTimes(
  fromSeconds: number,
  toSeconds: number,
  spacingSeconds: number = POINT_SPACING_SECONDS,
): readonly number[] {
  if (!(spacingSeconds >= 0.001)) {
    throw new RangeError(
      `pointTimes: a spacing under a millisecond (${String(spacingSeconds)} s) cannot put its times on whole milliseconds`,
    );
  }
  const spanMs = (toSeconds - fromSeconds) * 1000;
  const spacingMs = spacingSeconds * 1000;
  // One more than the proof's, for the floating point in the bound itself.
  const mostIntervals =
    Math.ceil(spanMs / Math.min(Math.floor(spacingMs), spacingMs - 0.5)) + 1;
  let intervals = Math.max(
    1,
    Math.ceil((toSeconds - fromSeconds) / spacingSeconds),
  );
  for (;;) {
    const times = Array.from({ length: intervals + 1 }, (_, index) =>
      index === 0
        ? fromSeconds
        : index === intervals
          ? toSeconds
          : Math.round(
              fromSeconds * 1000 +
                ((toSeconds - fromSeconds) * 1000 * index) / intervals,
            ) / 1000,
    );
    // Whole-millisecond ends and spacing keep every step within the
    // spacing; an end between milliseconds can put the step next to it up
    // to half a millisecond over, and then one more interval is taken.
    if (
      times.every(
        (time, index) =>
          index === 0 ||
          time - (times[index - 1] ?? time) <=
            spacingSeconds + SPACING_ALLOWANCE_SECONDS,
      )
    ) {
      return times;
    }
    if (intervals >= mostIntervals) {
      throw new RangeError(
        `pointTimes: no times at most ${String(spacingSeconds)} s apart from ${String(fromSeconds)} s to ${String(toSeconds)} s within ${String(mostIntervals)} steps, which its own arithmetic rules out`,
      );
    }
    intervals += 1;
  }
}

/**
 * What a step may exceed its spacing by in floating point: a microsecond,
 * far above the arithmetic's error at any mission-clock time the model
 * accepts and far below the half millisecond an end between milliseconds
 * can add.
 */
const SPACING_ALLOWANCE_SECONDS = 1e-6;

/** An event a stretch passes, at which its phase is split. */
export interface Cut {
  readonly event: string;
  readonly missionClockSeconds: number;
}

/**
 * `pointTimes` from one time to another through each cut strictly between
 * them, so that every cut is a point time exactly.
 */
export function pointTimesThrough(
  fromSeconds: number,
  toSeconds: number,
  cuts: readonly Cut[],
  spacingSeconds: number = POINT_SPACING_SECONDS,
): readonly number[] {
  const bounds = [
    fromSeconds,
    ...cuts
      .map(({ missionClockSeconds }) => missionClockSeconds)
      .filter((time) => time > fromSeconds && time < toSeconds),
    toSeconds,
  ];
  return bounds.slice(1).flatMap((to, index) => {
    const times = pointTimes(bounds[index] ?? Number.NaN, to, spacingSeconds);
    return index === 0 ? times : times.slice(1);
  });
}

/**
 * A draft split at each cut that falls on one of its inner points: the
 * pieces share the point at the cut, which carries the cut's event.
 */
export function splitDraft(
  draft: PhaseDraft,
  cuts: readonly Cut[],
): readonly PhaseDraft[] {
  const pieces: PhaseDraft[] = [];
  let rest = draft;
  for (const cut of cuts) {
    const index = rest.points.findIndex(
      (candidate) => candidate.missionClockSeconds === cut.missionClockSeconds,
    );
    if (index <= 0 || index >= rest.points.length - 1) continue;
    const { endEvent, ...withoutEnd } = rest;
    pieces.push({
      ...withoutEnd,
      endEvent: cut.event,
      points: rest.points.slice(0, index + 1),
    });
    rest = {
      name: rest.name,
      frame: rest.frame,
      startEvent: cut.event,
      ...(endEvent === undefined ? {} : { endEvent }),
      points: rest.points.slice(index),
    };
  }
  return [...pieces, rest];
}

export function point(
  missionClockSeconds: number,
  { positionM, velocityMPerS }: CartesianState,
  label: PositionLabel = PREDICTED,
): TrajectoryPoint {
  return { missionClockSeconds, positionM, velocityMPerS, label };
}

/**
 * Powered flight along a path from one known state to another, ending
 * exactly at both, in the Earth-fixed frame.
 */
export function poweredDraft(
  name: string,
  path: PoweredPath,
  from: TimedState,
  to: TimedState,
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel = PREDICTED,
): PhaseDraft {
  return {
    name,
    frame: "earth-fixed",
    ...events,
    points: pointTimes(from.missionClockSeconds, to.missionClockSeconds).map(
      (time, index, times) =>
        // The ends exactly, rather than the path's arithmetic for them.
        index === 0
          ? point(time, from.earthFixed, label)
          : index === times.length - 1
            ? point(time, to.earthFixed, label)
            : point(time, path(time), label),
    ),
  };
}

interface FlownSample {
  readonly missionClockSeconds: number;
  readonly inertial: CartesianState;
  readonly earthFixed: CartesianState;
  readonly dragMPerS2: number;
}

/** Unpowered flight from a state, sampled at `pointTimes`. */
function flownSamples(
  from: TimedState,
  toSeconds: number,
  ballisticCoefficientKgPerM2: number,
): readonly FlownSample[] {
  const times = pointTimes(from.missionClockSeconds, toSeconds);
  const states = fly(
    inertialFromEarthFixed(from.earthFixed, from.missionClockSeconds),
    times,
    { ballisticCoefficientKgPerM2 },
  );
  return states.map((inertial, index) => {
    const missionClockSeconds = times[index] ?? Number.NaN;
    return {
      missionClockSeconds,
      inertial,
      earthFixed:
        index === 0
          ? from.earthFixed
          : earthFixedFromInertial(inertial, missionClockSeconds),
      dragMPerS2: length(dragMPerS2(inertial, ballisticCoefficientKgPerM2)),
    };
  });
}

/**
 * Samples at most `INERTIAL_POINT_SPACING_SECONDS` apart in the inertial
 * frame, picked evenly from all of them, keeping the first and the last;
 * all of them in the Earth-fixed frame.
 */
function spacedFor(
  frame: ReferenceFrame,
  samples: readonly FlownSample[],
): readonly FlownSample[] {
  if (frame === "earth-fixed") return samples;
  const first = samples[0]?.missionClockSeconds ?? Number.NaN;
  const last = samples.at(-1)?.missionClockSeconds ?? Number.NaN;
  // Sample spacing is at most POINT_SPACING_SECONDS, so picking within a
  // window one sample spacing narrower than the limit keeps every gap
  // within the limit.
  const intervals = Math.max(
    1,
    Math.ceil(
      (last - first) / (INERTIAL_POINT_SPACING_SECONDS - POINT_SPACING_SECONDS),
    ),
  );
  const picked = Array.from({ length: intervals + 1 }, (_, index) =>
    Math.round(((samples.length - 1) * index) / intervals),
  );
  return [...new Set(picked)].flatMap((index) => samples[index] ?? []);
}

function draftOf(
  name: string,
  samples: readonly FlownSample[],
  frame: ReferenceFrame,
  label: PositionLabel,
): Omit<PhaseDraft, "startEvent" | "endEvent"> {
  return {
    name,
    frame,
    points: spacedFor(frame, samples).map((sample) =>
      point(
        sample.missionClockSeconds,
        frame === "earth-fixed" ? sample.earthFixed : sample.inertial,
        label,
      ),
    ),
  };
}

/**
 * Unpowered flight, as one or two drafts. Once the vehicle is falling
 * and drag passes `ENTRY_DRAG_MPER_S2`, the rest is entry, in the
 * Earth-fixed frame. Before that it carries the profile's phase name, in
 * the inertial frame if drag stays below that limit throughout, as the
 * package README asks of a coast above the atmosphere, and Earth-fixed
 * otherwise.
 */
function unpoweredDrafts(
  name: string,
  samples: readonly FlownSample[],
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel = PREDICTED,
): readonly PhaseDraft[] {
  const entryIndex = samples.findIndex(
    (sample) =>
      verticalSpeedMPerS(sample.earthFixed) < 0 &&
      sample.dragMPerS2 > ENTRY_DRAG_MPER_S2,
  );
  const coastEnd =
    entryIndex === -1 || entryIndex === samples.length - 1
      ? samples.length
      : entryIndex + 1;
  const coast = samples.slice(0, coastEnd);
  const entry = samples.slice(coastEnd - 1);
  const coastFrame: ReferenceFrame = coast
    .slice(0, coastEnd === samples.length ? undefined : -1)
    .every((sample) => sample.dragMPerS2 <= ENTRY_DRAG_MPER_S2)
    ? "earth-centered-inertial"
    : "earth-fixed";
  if (coastEnd === samples.length) {
    return [{ ...draftOf(name, coast, coastFrame, label), ...events }];
  }
  if (entryIndex === 0) {
    return [
      { ...draftOf(ENTRY_PHASE_NAME, entry, "earth-fixed", label), ...events },
    ];
  }
  return [
    {
      ...draftOf(name, coast, coastFrame, label),
      startEvent: events.startEvent,
    },
    {
      ...draftOf(ENTRY_PHASE_NAME, entry, "earth-fixed", label),
      endEvent: events.endEvent,
    },
  ];
}

function lastState(samples: readonly FlownSample[]): TimedState {
  const last = samples.at(-1);
  if (last === undefined) throw new Error("Unpowered flight with no samples.");
  return {
    missionClockSeconds: last.missionClockSeconds,
    earthFixed: last.earthFixed,
  };
}

/** Unpowered flight from a state until a time. */
export function flyUnpoweredStretch(
  name: string,
  from: TimedState,
  toSeconds: number,
  ballisticCoefficientKgPerM2: number,
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel = PREDICTED,
): { readonly drafts: readonly PhaseDraft[]; readonly end: TimedState } {
  const samples = flownSamples(from, toSeconds, ballisticCoefficientKgPerM2);
  return {
    drafts: unpoweredDrafts(name, samples, events, label),
    end: lastState(samples),
  };
}

/** A burn's end, at constant Earth-fixed acceleration from a state. */
function afterBurn(
  from: TimedState,
  accelerationMPerS2: Vector3,
  seconds: number,
): CartesianState {
  return {
    positionM: add(
      add(
        from.earthFixed.positionM,
        scale(from.earthFixed.velocityMPerS, seconds),
      ),
      scale(accelerationMPerS2, (seconds * seconds) / 2),
    ),
    velocityMPerS: add(
      from.earthFixed.velocityMPerS,
      scale(accelerationMPerS2, seconds),
    ),
  };
}

/** How close a solved flight must come to its target, in meters. */
const TARGET_TOLERANCE_M = 0.001;

/**
 * The largest acceleration a solved burn may have: the acceptance bar's
 * limit for an Earth-fixed phase, about 10 g. A burn that needs
 * more to meet the plan's times is no burn a rocket flies.
 */
export const MAX_SOLVED_ACCELERATION_MPER_S2 = 100;

/** How a solved burn failed to meet its target. */
export type BurnFailure =
  | "no-improvement"
  | "singular"
  | "no-convergence"
  | "too-hard"
  | "mass-share-out-of-range"
  | "too-much-lift"
  | "too-much-thrust"
  | "too-little-thrust"
  | "no-early-cut-off"
  | "through-the-air";

/** Says why a burn could not be solved; never returns. */
export type OnBurnFailure = (failure: BurnFailure) => never;

function solveBurn(
  residual: (x: readonly number[]) => readonly number[],
  guess: readonly number[],
  accelerationsOf: (x: readonly number[]) => readonly Vector3[],
  onFailure: OnBurnFailure,
): readonly number[] {
  const result = solveNewton(residual, guess, {
    differenceStep: 1e-3,
    tolerance: TARGET_TOLERANCE_M,
    maxIterations: 50,
  });
  if (!result.solved) onFailure(result.failure);
  if (
    accelerationsOf(result.x).some(
      (acceleration) =>
        !(length(acceleration) <= MAX_SOLVED_ACCELERATION_MPER_S2),
    )
  ) {
    onFailure("too-hard");
  }
  return result.x;
}

function vector(x: readonly number[], from: number): Vector3 {
  return [
    x[from] ?? Number.NaN,
    x[from + 1] ?? Number.NaN,
    x[from + 2] ?? Number.NaN,
  ];
}

export interface AimedBurnAndFall {
  readonly burnName: string;
  readonly burnEndEvent: string;
  readonly burnEndSeconds: number;
  readonly fallName: string;
  readonly fallEndEvent: string;
  readonly fallEndSeconds: number;
  /** Where the fall ends, in the Earth-fixed frame. */
  readonly aimM: Vector3;
  readonly ballisticCoefficientKgPerM2: number;
  /** The label of the burn's first point, and of every point after it. */
  readonly startLabel: PositionLabel;
  readonly label: PositionLabel;
}

/**
 * A burn at constant acceleration in the Earth-fixed frame, then an
 * unpowered fall, with the acceleration chosen so that the fall reaches the
 * aim at its end time: how a boostback burn sends a booster back. The
 * acceleration is solved by Newton's method from the answer without drag;
 * `onFailure` is called when it cannot be, or when it would exceed
 * `MAX_SOLVED_ACCELERATION_MPER_S2`.
 */
export function flyAimedBurnAndFall(
  from: TimedState,
  startEvent: string,
  stretch: AimedBurnAndFall,
  onFailure: OnBurnFailure,
): { readonly drafts: readonly PhaseDraft[]; readonly end: TimedState } {
  const accelerationMPerS2 = aimedBurnAcceleration(from, stretch, onFailure);
  const burnEnd: TimedState = {
    missionClockSeconds: stretch.burnEndSeconds,
    earthFixed: afterBurn(
      from,
      accelerationMPerS2,
      stretch.burnEndSeconds - from.missionClockSeconds,
    ),
  };
  const burn: PhaseDraft = {
    name: stretch.burnName,
    frame: "earth-fixed",
    startEvent,
    endEvent: stretch.burnEndEvent,
    points: pointTimes(from.missionClockSeconds, stretch.burnEndSeconds).map(
      (time, index, times) =>
        point(
          time,
          index === 0
            ? from.earthFixed
            : index === times.length - 1
              ? burnEnd.earthFixed
              : afterBurn(
                  from,
                  accelerationMPerS2,
                  time - from.missionClockSeconds,
                ),
          index === 0 ? stretch.startLabel : stretch.label,
        ),
    ),
  };
  const samples = flownSamples(
    burnEnd,
    stretch.fallEndSeconds,
    stretch.ballisticCoefficientKgPerM2,
  );
  return {
    drafts: [
      burn,
      ...unpoweredDrafts(
        stretch.fallName,
        samples,
        { startEvent: stretch.burnEndEvent, endEvent: stretch.fallEndEvent },
        stretch.label,
      ),
    ],
    end: lastState(samples),
  };
}

/**
 * The constant Earth-fixed acceleration of an aimed burn: solved by
 * Newton's method, from the answer without drag, so that the fall after
 * the burn reaches the aim at its end time.
 */
function aimedBurnAcceleration(
  from: TimedState,
  stretch: AimedBurnAndFall,
  onFailure: OnBurnFailure,
): Vector3 {
  const burnSeconds = stretch.burnEndSeconds - from.missionClockSeconds;
  const fallSeconds = stretch.fallEndSeconds - stretch.burnEndSeconds;
  const { aimM } = stretch;
  const fall = (accelerationMPerS2: Vector3) =>
    flownSamples(
      {
        missionClockSeconds: stretch.burnEndSeconds,
        earthFixed: afterBurn(from, accelerationMPerS2, burnSeconds),
      },
      stretch.fallEndSeconds,
      stretch.ballisticCoefficientKgPerM2,
    );
  const miss = (x: readonly number[]): readonly number[] =>
    subtract(lastState(fall(vector(x, 0))).earthFixed.positionM, aimM);

  // Without drag, and with the gravity at the aim throughout:
  // aim = p₀ + v₀(T₁ + T₂) + a(T₁²/2 + T₁T₂) + g T₂²/2.
  const guess = scale(
    subtract(
      subtract(
        subtract(aimM, from.earthFixed.positionM),
        scale(from.earthFixed.velocityMPerS, burnSeconds + fallSeconds),
      ),
      scale(gravityMPerS2(aimM), (fallSeconds * fallSeconds) / 2),
    ),
    1 / ((burnSeconds * burnSeconds) / 2 + burnSeconds * fallSeconds),
  );
  return vector(
    solveBurn(miss, guess, (x) => [vector(x, 0)], onFailure),
    0,
  );
}

/**
 * How close a solved cut-off must bring the fall to its downrange target,
 * in meters. The fall moves several kilometers for each second the burn
 * ends earlier, so this asks the cut-off to well under a microsecond.
 */
const CUT_OFF_TOLERANCE_M = 0.001;

/**
 * The shortest stretch the builder leaves between a solved cut-off and the
 * burn's published end, so that the two cannot fall in the same whole
 * millisecond of the trajectory file.
 */
const SHORTEST_STRETCH_AFTER_CUT_OFF_SECONDS = 0.01;

/**
 * An aimed burn that ends early, then the fall: the burn flies exactly as
 * planned, at the acceleration the plan's aim needs, and stops at a cut-off
 * solved so that the fall reaches `fallEndDownrangeM` along the launch
 * direction at its end time. Up to the cut-off the points are the planned
 * burn's own, at its times, labeled `startLabel`; from there the vehicle
 * falls, labeled `label`, through the burn's published end, which it
 * passes unpowered and at which the fall is split so that the event keeps
 * its published time. The stretch from the cut-off to that event is given
 * in the Earth-fixed frame: it can be shorter than a second, and an
 * inertial phase that short is pushed past the acceptance bar's gravity
 * residual by the file's rounding alone. Returns the cut-off with the
 * drafts; `onFailure` is called with `no-early-cut-off` when no cut-off
 * between the burn's start and its published end reaches the target.
 */
export function flyAimedBurnEndingEarly(
  from: TimedState,
  startEvent: string,
  stretch: AimedBurnAndFall,
  plane: LaunchPlane,
  fallEndDownrangeM: number,
  onFailure: OnBurnFailure,
): {
  readonly drafts: readonly PhaseDraft[];
  readonly end: TimedState;
  readonly cutOffSeconds: number;
} {
  const accelerationMPerS2 = aimedBurnAcceleration(from, stretch, onFailure);
  const startSeconds = from.missionClockSeconds;
  const cutOffState = (cutOffSeconds: number): TimedState => ({
    missionClockSeconds: cutOffSeconds,
    earthFixed: afterBurn(
      from,
      accelerationMPerS2,
      cutOffSeconds - startSeconds,
    ),
  });
  const fallTo = (fromState: TimedState, toSeconds: number) =>
    flownSamples(fromState, toSeconds, stretch.ballisticCoefficientKgPerM2);
  // Falling to the burn's published end, then on, as the drafts below fly it.
  const flown = (cutOffSeconds: number) => {
    const toBurnEnd = fallTo(
      cutOffState(cutOffSeconds),
      stretch.burnEndSeconds,
    );
    const after = fallTo(lastState(toBurnEnd), stretch.fallEndSeconds);
    return { toBurnEnd, after };
  };
  const beyond = (cutOffSeconds: number): number =>
    launchPlaneCoordinates(
      plane,
      lastState(flown(cutOffSeconds).after).earthFixed.positionM,
    ).downrangeDistanceM - fallEndDownrangeM;

  // Ending earlier leaves more of the speed away from the pad, so the fall
  // comes down further along the launch direction: halve the interval
  // between the burn's start and its published end, which is deterministic
  // and sure to converge where the two ends bracket the target.
  let early = startSeconds;
  let late = stretch.burnEndSeconds - SHORTEST_STRETCH_AFTER_CUT_OFF_SECONDS;
  if (!(beyond(early) > 0 && beyond(late) < 0)) onFailure("no-early-cut-off");
  let cutOffSeconds = (early + late) / 2;
  for (let step = 0; step < 100; step += 1) {
    cutOffSeconds = (early + late) / 2;
    const miss = beyond(cutOffSeconds);
    if (Math.abs(miss) <= CUT_OFF_TOLERANCE_M) break;
    if (miss > 0) early = cutOffSeconds;
    else late = cutOffSeconds;
  }
  if (!(Math.abs(beyond(cutOffSeconds)) <= CUT_OFF_TOLERANCE_M)) {
    onFailure("no-convergence");
  }
  // A cut-off in the start's whole millisecond is no burn at all.
  if (wholeMilliseconds(cutOffSeconds) === wholeMilliseconds(startSeconds)) {
    onFailure("no-early-cut-off");
  }

  const burn: PhaseDraft = {
    name: stretch.burnName,
    frame: "earth-fixed",
    startEvent,
    points: [
      // The planned burn's own times before the cut-off, then the cut-off.
      // A planned time in the cut-off's whole millisecond is left out: the
      // file would write the two as one time, which the trajectory model
      // refuses. The points kept are still the plan's own.
      //
      // The cut-off alone is left where it is solved, between milliseconds,
      // so that it moves smoothly with the target as the halving needs. The
      // file's rounding of its time moves it along the path by up to half a
      // millisecond's travel: Starship Flight 15's booster's, 0.06 ms off at
      // 457 m/s, by 2.8 cm, less than the file's rounding of positions.
      ...pointTimes(startSeconds, stretch.burnEndSeconds).filter(
        (time) =>
          time < cutOffSeconds &&
          wholeMilliseconds(time) !== wholeMilliseconds(cutOffSeconds),
      ),
      cutOffSeconds,
    ].map((time, index) =>
      point(
        time,
        index === 0
          ? from.earthFixed
          : afterBurn(from, accelerationMPerS2, time - startSeconds),
        stretch.startLabel,
      ),
    ),
  };
  const { toBurnEnd, after } = flown(cutOffSeconds);
  const fallToBurnEnd = draftOf(
    stretch.fallName,
    toBurnEnd,
    "earth-fixed",
    stretch.label,
  );
  return {
    drafts: [
      burn,
      {
        ...fallToBurnEnd,
        endEvent: stretch.burnEndEvent,
        // The point at the cut-off is the burn's last, still the plan's.
        points: fallToBurnEnd.points.map((fallen, index) =>
          index === 0 ? { ...fallen, label: stretch.startLabel } : fallen,
        ),
      },
      ...unpoweredDrafts(
        stretch.fallName,
        after,
        { startEvent: stretch.burnEndEvent, endEvent: stretch.fallEndEvent },
        stretch.label,
      ),
    ],
    end: lastState(after),
    cutOffSeconds,
  };
}

/**
 * How fast a landing burn's sideways thrust, the lean that carries the
 * vehicle across, dies away: as (1 − τ)⁴ over the fraction τ of the burn.
 * By half way it is a sixteenth of its start, so the sideways travel is
 * done early and the final descent is close to vertical, as a catch at a
 * tower needs.
 */
const SIDEWAYS_DECAY_POWER = 4;

/** τ(1 − τ)ⁿ peaks at τ = 1/(n + 1); this scales its peak to one. */
function peakScale(n: number): number {
  return 1 / ((1 / (n + 1)) * integerPower(n / (n + 1), n));
}

/**
 * The numbers that fix a landing burn's thrust; see
 * `landingBurnThrustMPerS2`. Vertical and horizontal are those of the end
 * point.
 */
export interface LandingBurnThrust {
  /** The unit vector up at the end point. */
  readonly up: Vector3;
  /** The vertical thrust acceleration at ignition. */
  readonly verticalAtIgnitionMPerS2: number;
  /** The vertical thrust acceleration at the end. */
  readonly verticalAtEndMPerS2: number;
  /** The horizontal thrust acceleration at ignition. */
  readonly sidewaysAtIgnition: Vector3;
  /** The largest of a second horizontal part, which peaks 1/(n + 1) in. */
  readonly sidewaysEarlyPeak: Vector3;
}

/**
 * A landing burn's thrust acceleration, in the Earth-fixed frame, at a
 * fraction τ of the burn. Its vertical part moves from its value at
 * ignition to its value at the end as 1 − (1 − τ)², fastest at first, as
 * when most engines shut down early in the burn and a few finish it. Its
 * horizontal part, which leans the vehicle to carry it across, is
 * `sidewaysAtIgnition`·(1 − τ)ⁿ plus `sidewaysEarlyPeak` times τ(1 − τ)ⁿ
 * scaled to peak at one, with n = 4 (`SIDEWAYS_DECAY_POWER`). Both die
 * away by half way and vanish at the end, so the vehicle finishes its
 * sideways travel early and arrives upright.
 */
export function landingBurnThrustMPerS2(
  thrust: LandingBurnThrust,
  fraction: number,
): Vector3 {
  const n = SIDEWAYS_DECAY_POWER;
  const remaining = 1 - fraction;
  const vertical =
    thrust.verticalAtEndMPerS2 +
    (thrust.verticalAtIgnitionMPerS2 - thrust.verticalAtEndMPerS2) *
      remaining *
      remaining;
  const decay = integerPower(remaining, n);
  return add(
    scale(thrust.up, vertical),
    add(
      scale(thrust.sidewaysAtIgnition, decay),
      scale(thrust.sidewaysEarlyPeak, peakScale(n) * fraction * decay),
    ),
  );
}

export interface LandingBurn {
  readonly name: string;
  readonly startEvent: string;
  /** The event the burn ends at, if it ends at one. */
  readonly endEvent?: string;
  /**
   * Events the burn passes before its end, in order, at which it is cut:
   * events of the burn itself, such as engines shutting down, or the
   * planned end event, when a hand correction ends a vehicle later.
   */
  readonly cuts: readonly Cut[];
  /** The place to come to rest, and when. */
  readonly end: TimedState;
  readonly ballisticCoefficientKgPerM2: number;
  /** The label of the point at ignition, and of every point after it. */
  readonly startLabel: PositionLabel;
  readonly label: PositionLabel;
}

/**
 * A landing burn: thrust as `landingBurnThrustMPerS2`, with gravity and
 * drag, from a state to rest at an end point at an end time. Its six
 * numbers, the vertical thrust at ignition and at the end and the two
 * horizontal parts, are solved by Newton's method so that the flight
 * arrives there, from an answer without drag; `onFailure` is called when
 * they cannot be, or when the thrust at ignition, a fifth of the way in or
 * at the end would exceed `MAX_SOLVED_ACCELERATION_MPER_S2`. Whether the thrust falls throughout,
 * stays above what holds the vehicle up and stays near vertical depends on
 * where the burn starts; `poweredFlightReport` measures it.
 */
export function flyLandingBurn(
  from: TimedState,
  burn: LandingBurn,
  onFailure: OnBurnFailure,
): readonly PhaseDraft[] {
  const fromSeconds = from.missionClockSeconds;
  const toSeconds = burn.end.missionClockSeconds;
  const durationSeconds = toSeconds - fromSeconds;
  const times = pointTimesThrough(fromSeconds, toSeconds, burn.cuts);
  const target = burn.end.earthFixed;
  // The end point's vertical and horizontal directions, in which the
  // thrust's end and its sideways part are given: six unknowns in all.
  const endPlace = geodeticFromEarthFixed(target.positionM);
  const [east, north, up] = (
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as const
  ).map((axis) => earthFixedVelocityFromEastNorthUp(axis, endPlace));
  const horizontal = (x: readonly number[], from: number): Vector3 =>
    add(
      scale(east ?? [1, 0, 0], x[from] ?? Number.NaN),
      scale(north ?? [0, 1, 0], x[from + 1] ?? Number.NaN),
    );
  const thrustOf = (x: readonly number[]): LandingBurnThrust => ({
    up: up ?? [0, 0, 1],
    verticalAtIgnitionMPerS2: x[0] ?? Number.NaN,
    verticalAtEndMPerS2: x[1] ?? Number.NaN,
    sidewaysAtIgnition: horizontal(x, 2),
    sidewaysEarlyPeak: horizontal(x, 4),
  });
  const start = inertialFromEarthFixed(from.earthFixed, fromSeconds);
  const flown = (x: readonly number[]) => {
    const thrust = thrustOf(x);
    return fly(start, times, {
      ballisticCoefficientKgPerM2: burn.ballisticCoefficientKgPerM2,
      thrust: (missionClockSeconds) =>
        inertialVectorFromEarthFixed(
          landingBurnThrustMPerS2(
            thrust,
            (missionClockSeconds - fromSeconds) / durationSeconds,
          ),
          missionClockSeconds,
        ),
    }).map((inertial, index) =>
      earthFixedFromInertial(inertial, times[index] ?? Number.NaN),
    );
  };
  // Position and velocity misses, the latter times the burn's length, so
  // both are in meters.
  const miss = (x: readonly number[]): readonly number[] => {
    const end = flown(x).at(-1) ?? {
      positionM: [NaN, NaN, NaN],
      velocityMPerS: [NaN, NaN, NaN],
    };
    return [
      ...subtract(end.positionM, target.positionM),
      ...scale(
        subtract(end.velocityMPerS, target.velocityMPerS),
        durationSeconds,
      ),
    ];
  };

  // A first guess without drag, with the gravity g at the end point
  // throughout. The burn must change the velocity by T·V and, beyond its
  // starting velocity, the position by T²·P, with V = Δv/T − g and
  // P = (Δp − v₀T)/T² − g/2; a thrust part shaped f(τ) contributes ∫f to V
  // and ∫(1 − τ)f to P. Vertically, with thrust a at ignition and b at the
  // end: (a + 2b)/3 = V and (a + b)/4 = P. Horizontally, the two decaying
  // parts give a two-by-two system per direction.
  const g = gravityMPerS2(target.positionM);
  const velocityTerm = subtract(
    scale(
      subtract(target.velocityMPerS, from.earthFixed.velocityMPerS),
      1 / durationSeconds,
    ),
    g,
  );
  const positionTerm = subtract(
    scale(
      subtract(
        subtract(target.positionM, from.earthFixed.positionM),
        scale(from.earthFixed.velocityMPerS, durationSeconds),
      ),
      1 / (durationSeconds * durationSeconds),
    ),
    scale(g, 0.5),
  );
  const n = SIDEWAYS_DECAY_POWER;
  const [v1, v2, p1, p2] = [
    1 / (n + 1),
    peakScale(n) / ((n + 1) * (n + 2)),
    1 / (n + 2),
    peakScale(n) / ((n + 2) * (n + 3)),
  ];
  const determinant = v1 * p2 - v2 * p1;
  const sideways = (axis: Vector3 | undefined): readonly [number, number] => {
    const v = dot(velocityTerm, axis ?? [0, 0, 0]);
    const p = dot(positionTerm, axis ?? [0, 0, 0]);
    return [(v * p2 - v2 * p) / determinant, (v1 * p - v * p1) / determinant];
  };
  const [eastNow, eastEarly] = sideways(east);
  const [northNow, northEarly] = sideways(north);
  const verticalV = dot(velocityTerm, up ?? [0, 0, 1]);
  const verticalP = dot(positionTerm, up ?? [0, 0, 1]);
  const guess = [
    8 * verticalP - 3 * verticalV,
    3 * verticalV - 4 * verticalP,
    eastNow,
    northNow,
    eastEarly,
    northEarly,
  ];
  const x = solveBurn(
    miss,
    guess,
    (y) => {
      const thrust = thrustOf(y);
      return [
        landingBurnThrustMPerS2(thrust, 0),
        landingBurnThrustMPerS2(thrust, 1 / (n + 1)),
        landingBurnThrustMPerS2(thrust, 1),
      ];
    },
    onFailure,
  );
  const states = flown(x);
  const points = times.map((time, index) =>
    index === 0
      ? point(time, from.earthFixed, burn.startLabel)
      : index === times.length - 1
        ? // The end exactly, within the solve's millimeter.
          point(time, target, burn.label)
        : point(time, states[index] ?? target, burn.label),
  );
  return splitDraft(
    {
      name: burn.name,
      frame: "earth-fixed",
      startEvent: burn.startEvent,
      ...(burn.endEvent === undefined ? {} : { endEvent: burn.endEvent }),
      points,
    },
    burn.cuts,
  );
}
