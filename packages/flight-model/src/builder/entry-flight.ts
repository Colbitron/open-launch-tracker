// A vehicle's return from orbit: a burn straight back, a descent in which
// the air takes hold, and a glide on lift to an aim above its end site,
// solved together so that it arrives at the aim at the plan's time.

import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
} from "../geometry/frames";
import type { GeodeticPosition } from "../geometry/geodesy";
import {
  earthFixedFromGeodetic,
  earthFixedVelocityFromEastNorthUp,
} from "../geometry/geodesy";
import { osculatingOrbit } from "../geometry/orbit";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, length, scale, subtract } from "../geometry/vector";
import type { AimAboveEnd } from "../plan/vehicle-profile";
import type { PositionLabel } from "../trajectory/trajectory";
import type { Forces, LiftFractions } from "./dynamics";
import { airMPerS2, fly } from "./dynamics";
import type { Cut, OnBurnFailure, PhaseDraft } from "./flight";
import {
  ENTRY_DRAG_MPER_S2,
  MAX_SOLVED_ACCELERATION_MPER_S2,
  point,
  pointTimesThrough,
  PREDICTED,
  splitDraft,
} from "./flight";
import type { InertialState } from "./orbit-flight";
import {
  constantBurnEnd,
  flyConstantBurn,
  ORBIT_POINT_SPACING_SECONDS,
  timedStateOf,
} from "./orbit-flight";
import type { TimedState } from "./powered-flight";
import type { SolveOptions } from "./solve";
import { solveByContinuation, solveNewton } from "./solve";
import { atan2, cos, hypot, sin } from "../math/math";

/**
 * The longest integration step from the burn's end to the aim. Fourth-order
 * Runge–Kutta at this step follows a glide from orbit to the ground to
 * within centimeters: a quarter of it moves the glide's points by under
 * 5 cm.
 */
const RETURN_STEP_SECONDS = 1;

/**
 * The lift the first guess glides on, all of it upward: a typical glide
 * from low orbit. Only where the search starts: the profile's largest
 * lift-to-drag ratio is a ceiling the solved glide must stay under, not a
 * guess.
 */
const GUESSED_UPWARD_SHARE = 0.45;

/**
 * The burns the first guess's size is sought between: straight back, as
 * would bring the perigee, without air, to these altitudes. The smaller
 * leaves the vehicle grazing the air and coming down far beyond any aim;
 * the larger brings it down steeply, far short.
 */
const GUESSED_PERIGEE_RANGE_M = { gentle: 120_000, steep: 0 } as const;

/** How many halvings the first guess's search takes: to a meter per second. */
const GUESS_HALVINGS = 30;

/**
 * How many steps the continuation takes from where the first guess comes
 * down to the aim. Each moves the target by some hundreds of kilometers at
 * most, which Newton's method follows from the step before.
 */
const CONTINUATION_STEPS = 8;

/**
 * The solve's settings. Unknowns are the burn's acceleration along the
 * velocity, in m/s², and the lift's two shares of drag; the residual is in
 * kilometers, so its tolerance is a meter.
 */
const RETURN_SOLVE: SolveOptions = {
  differenceStep: [1e-3, 1e-4, 1e-4],
  tolerance: 1e-3,
  maxIterations: 60,
  largestStep: [0.5, 0.1, 0.1],
};

export interface DeorbitAndGlide {
  readonly burnName: string;
  readonly burnEndEvent: string;
  readonly burnEndSeconds: number;
  /** The phase from the burn's end to the descent's end event. */
  readonly descentName: string;
  readonly descentEndEvent: string;
  readonly descentEndSeconds: number;
  readonly glideName: string;
  readonly glideEndEvent: string;
  readonly glideEndSeconds: number;
  /** Events the glide passes, at which its phase is split. */
  readonly cuts: readonly Cut[];
  readonly ballisticCoefficientKgPerM2: number;
  /** The most lift the solved glide may use, as a ratio to its drag. */
  readonly largestLiftToDragRatio: number;
  /** The speed at which the lift has fallen to half (see `LiftFractions`). */
  readonly halfLiftSpeedMPerS: number;
  /** The launch direction over the ground, along which the aim is moved. */
  readonly launchAzimuthRad: number;
  /** The site the vehicle returns to, and where above it the glide ends. */
  readonly site: GeodeticPosition;
  readonly aim: AimAboveEnd;
  readonly label?: PositionLabel;
}

/** What a solved return asked for: its burn and its lift. */
export interface SolvedReturn {
  /** The burn's constant acceleration, inertial, straight back. */
  readonly burnMPerS2: Vector3;
  readonly lift: LiftFractions;
}

/**
 * The aim in the Earth-fixed frame: above the site by the aim's height,
 * moved along a heading over the ground (clockwise from north) by its
 * distance downrange. Over a few hundred meters the ground's curve is
 * centimeters, so the move is along the site's horizontal.
 */
export function aimFor(
  site: GeodeticPosition,
  aim: AimAboveEnd,
  azimuthRad: number,
): Vector3 {
  const place = { ...site, altitudeM: site.altitudeM + aim.heightAboveSiteM };
  const heading = earthFixedVelocityFromEastNorthUp(
    [sin(azimuthRad), cos(azimuthRad), 0],
    place,
  );
  return add(
    earthFixedFromGeodetic(place),
    scale(heading, aim.downrangeOfSiteM),
  );
}

/** The unit vector along the velocity at the burn's start. */
function straightAhead({ velocityMPerS }: CartesianState): Vector3 {
  return scale(velocityMPerS, 1 / length(velocityMPerS));
}

/**
 * Flies a return for given unknowns: the burn's acceleration along the
 * velocity (negative, straight back), then the lift's upward and sideways
 * shares of drag. Gives the inertial states at every point time from the
 * burn's end to the aim, at the usual spacing, through the descent's end
 * and the glide's cuts.
 */
function flown(
  from: InertialState,
  stretch: DeorbitAndGlide,
  x: readonly number[],
) {
  const burnMPerS2 = scale(straightAhead(from.inertial), x[0] ?? Number.NaN);
  const lift: LiftFractions = {
    upward: x[1] ?? Number.NaN,
    sideways: x[2] ?? Number.NaN,
    halfLiftSpeedMPerS: stretch.halfLiftSpeedMPerS,
  };
  const forces: Forces = {
    ballisticCoefficientKgPerM2: stretch.ballisticCoefficientKgPerM2,
    lift,
    gravity: "oblate",
    maxStepSeconds: RETURN_STEP_SECONDS,
  };
  const burnEnd = constantBurnEnd(from, stretch.burnEndSeconds, burnMPerS2);
  const times = pointTimesThrough(
    stretch.burnEndSeconds,
    stretch.glideEndSeconds,
    [
      {
        event: stretch.descentEndEvent,
        missionClockSeconds: stretch.descentEndSeconds,
      },
      ...stretch.cuts,
    ],
  );
  const states = fly(burnEnd, times, forces);
  const last = states.at(-1) ?? burnEnd;
  return {
    solved: { burnMPerS2, lift },
    forces,
    times,
    states,
    end: earthFixedFromInertial(last, stretch.glideEndSeconds),
  };
}

/**
 * The burn's acceleration along the velocity, straight back, that would
 * bring the perigee down to an altitude without air.
 */
function burnToPerigee(
  from: InertialState,
  stretch: DeorbitAndGlide,
  perigeeAltitudeM: number,
  onFailure: OnBurnFailure,
): number {
  const ahead = straightAhead(from.inertial);
  const burnSeconds = stretch.burnEndSeconds - from.missionClockSeconds;
  const result = solveNewton(
    ([along]) => [
      ((osculatingOrbit(
        constantBurnEnd(
          from,
          stretch.burnEndSeconds,
          scale(ahead, along ?? Number.NaN),
        ),
      )?.perigeeAltitudeM ?? Number.NaN) -
        perigeeAltitudeM) /
        1000,
    ],
    [-50 / burnSeconds],
    { differenceStep: 1e-3, tolerance: 1e-6, maxIterations: 50 },
  );
  if (!result.solved) onFailure(result.failure);
  return result.x[0] ?? Number.NaN;
}

/**
 * How far along the vehicle's path a position at the glide's end time lies
 * beyond the aim, as an angle about the axis of the orbit the burn starts
 * from: positive beyond, negative short.
 */
function beyondAimRad(
  from: InertialState,
  stretch: DeorbitAndGlide,
  endM: Vector3,
  aimM: Vector3,
): number {
  const axis = cross(from.inertial.positionM, from.inertial.velocityMPerS);
  const at = (positionM: Vector3) =>
    inertialFromEarthFixed(
      { positionM, velocityMPerS: [0, 0, 0] },
      stretch.glideEndSeconds,
    ).positionM;
  const end = at(endM);
  const aim = at(aimM);
  return atan2(dot(axis, cross(aim, end)) / length(axis), dot(aim, end));
}

/**
 * The first guess: lift all upward at `GUESSED_UPWARD_SHARE`, and the burn
 * straight back, sought by halving between `GUESSED_PERIGEE_RANGE_M`'s two
 * burns, that brings the vehicle down level with the aim along its path. A
 * bigger burn always comes down shorter, so the halving cannot go astray;
 * what is left for the search is mostly the aim's distance to the side.
 * `onFailure` is called when the two burns do not straddle the aim.
 */
function guessed(
  from: InertialState,
  stretch: DeorbitAndGlide,
  aimM: Vector3,
  onFailure: OnBurnFailure,
): readonly number[] {
  const beyond = (along: number) =>
    beyondAimRad(
      from,
      stretch,
      flown(from, stretch, [along, GUESSED_UPWARD_SHARE, 0]).end.positionM,
      aimM,
    );
  let gentle = burnToPerigee(
    from,
    stretch,
    GUESSED_PERIGEE_RANGE_M.gentle,
    onFailure,
  );
  let steep = burnToPerigee(
    from,
    stretch,
    GUESSED_PERIGEE_RANGE_M.steep,
    onFailure,
  );
  if (!(beyond(gentle) > 0 && beyond(steep) < 0)) onFailure("no-convergence");
  for (let halving = 0; halving < GUESS_HALVINGS; halving += 1) {
    const middle = (gentle + steep) / 2;
    if (beyond(middle) > 0) gentle = middle;
    else steep = middle;
  }
  return [(gentle + steep) / 2, GUESSED_UPWARD_SHARE, 0];
}

/**
 * The inertial states at a list of times, kept at most
 * `ORBIT_POINT_SPACING_SECONDS` apart, evenly picked, with the first and
 * the last, from samples at the usual spacing.
 */
function thinned(
  times: readonly number[],
  states: readonly CartesianState[],
): readonly number[] {
  const first = times[0] ?? Number.NaN;
  const last = times.at(-1) ?? Number.NaN;
  // Samples are at most 2 s apart, so picking within a window 2 s narrower
  // than the limit keeps every gap within it.
  const intervals = Math.max(
    1,
    Math.ceil((last - first) / (ORBIT_POINT_SPACING_SECONDS - 2)),
  );
  const picked = Array.from({ length: intervals + 1 }, (_, index) =>
    Math.round(((states.length - 1) * index) / intervals),
  );
  return [...new Set(picked)];
}

/**
 * Flies a return from orbit as one stretch: a burn at constant inertial
 * acceleration straight back along the velocity at its start, then flight
 * under gravity (with Earth's oblateness), drag and lift to the aim. The
 * lift is a constant share of the drag, upward and sideways (a constant
 * bank), fading as the vehicle slows (see `LiftFractions`); above 150 km
 * there is no air. Three numbers, the burn's size and the lift's two
 * shares, are solved so that the vehicle ends at the aim at the glide's
 * end time: by continuation, from whichever of a few first guesses comes
 * down nearest the aim, moving the target from there to the aim in steps.
 * The descent's end event, such as entry, falls wherever the flight is at
 * its time. `onFailure` is called when it cannot be solved, when the burn
 * would exceed `MAX_SOLVED_ACCELERATION_MPER_S2`, or when the glide would
 * need more lift than the vehicle's largest lift-to-drag ratio.
 *
 * Gives the burn as an Earth-fixed draft; the descent as an inertial draft
 * while the air's pull stays within `ENTRY_DRAG_MPER_S2` and an Earth-fixed
 * one after, both under the descent's name; the glide as Earth-fixed drafts
 * split at its cuts; the state at the glide's end; and what was solved.
 */
export function flyDeorbitAndGlide(
  from: InertialState,
  startEvent: string,
  stretch: DeorbitAndGlide,
  onFailure: OnBurnFailure,
): {
  readonly drafts: readonly PhaseDraft[];
  readonly end: TimedState;
  readonly solved: SolvedReturn;
} {
  const label = stretch.label ?? PREDICTED;
  const aimM = aimFor(stretch.site, stretch.aim, stretch.launchAzimuthRad);
  const guess = guessed(from, stretch, aimM, onFailure);
  const guessEnd = flown(from, stretch, guess).end.positionM;
  const result = solveByContinuation(
    (x, fraction) => {
      const target = add(guessEnd, scale(subtract(aimM, guessEnd), fraction));
      return scale(
        subtract(flown(from, stretch, x).end.positionM, target),
        1 / 1000,
      );
    },
    guess,
    CONTINUATION_STEPS,
    RETURN_SOLVE,
  );
  if (!result.solved) onFailure(result.failure);
  const flight = flown(from, stretch, result.x);
  if (!(length(flight.solved.burnMPerS2) <= MAX_SOLVED_ACCELERATION_MPER_S2)) {
    onFailure("too-hard");
  }
  const { upward, sideways } = flight.solved.lift;
  if (!(hypot(upward, sideways) <= stretch.largestLiftToDragRatio)) {
    onFailure("too-much-lift");
  }

  const burn = flyConstantBurn(
    stretch.burnName,
    from,
    stretch.burnEndSeconds,
    flight.solved.burnMPerS2,
    { startEvent, endEvent: stretch.burnEndEvent },
    label,
  );
  const descentEnd = flight.times.indexOf(stretch.descentEndSeconds);
  // The descent stays inertial up to the last sample before the air's
  // pull first passes the limit; from there it is Earth-fixed.
  const firstInAir = flight.states.findIndex(
    (state, index) =>
      index <= descentEnd &&
      length(airMPerS2(state, flight.forces) ?? [0, 0, 0]) > ENTRY_DRAG_MPER_S2,
  );
  const switchIndex =
    firstInAir === -1 ? descentEnd : Math.max(0, firstInAir - 1);
  const earthFixedPoint = (index: number) => {
    const time = flight.times[index] ?? Number.NaN;
    const state = flight.states[index] ?? burn.end.inertial;
    return point(time, earthFixedFromInertial(state, time), label);
  };
  const inertialPart = thinned(
    flight.times.slice(0, switchIndex + 1),
    flight.states.slice(0, switchIndex + 1),
  );
  const descent: PhaseDraft[] = [
    {
      name: stretch.descentName,
      frame: "earth-centered-inertial",
      startEvent: stretch.burnEndEvent,
      ...(switchIndex === descentEnd
        ? { endEvent: stretch.descentEndEvent }
        : {}),
      points: inertialPart.map((index) =>
        point(
          flight.times[index] ?? Number.NaN,
          flight.states[index] ?? burn.end.inertial,
          label,
        ),
      ),
    },
    ...(switchIndex === descentEnd
      ? []
      : [
          {
            name: stretch.descentName,
            frame: "earth-fixed" as const,
            endEvent: stretch.descentEndEvent,
            points: flight.times
              .slice(switchIndex, descentEnd + 1)
              .map((_, offset) => earthFixedPoint(switchIndex + offset)),
          },
        ]),
  ];
  const glide = splitDraft(
    {
      name: stretch.glideName,
      frame: "earth-fixed",
      startEvent: stretch.descentEndEvent,
      endEvent: stretch.glideEndEvent,
      points: flight.times
        .slice(descentEnd)
        .map((_, offset) => earthFixedPoint(descentEnd + offset)),
    },
    stretch.cuts,
  );
  return {
    drafts: [burn.draft, ...descent, ...glide],
    end: timedStateOf({
      missionClockSeconds: stretch.glideEndSeconds,
      inertial: flight.states.at(-1) ?? burn.end.inertial,
    }),
    solved: flight.solved,
  };
}
