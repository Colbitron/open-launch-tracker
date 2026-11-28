// A capsule's return from beyond the atmosphere: from a state in space,
// through entry on the capsule's own lift and a descent under drogue and
// main parachutes, to a splashdown at the plan's time, solved together.
// Orion's entry, from its last measured state (packages/flight-model/
// README.md, "Orion's entry").

import { earthFixedFromInertial } from "../geometry/frames";
import type { GeodeticPosition } from "../geometry/geodesy";
import {
  earthFixedFromGeodetic,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { length, scale, subtract } from "../geometry/vector";
import { exp, hypot, log } from "../math/math";
import type { PositionLabel } from "../trajectory/trajectory";
import type { Forces } from "./dynamics";
import { airMPerS2, fly } from "./dynamics";
import type { OnBurnFailure, PhaseDraft } from "./flight";
import { ENTRY_DRAG_MPER_S2, point, pointTimesThrough } from "./flight";
import type { InertialState } from "./orbit-flight";
import { ORBIT_POINT_SPACING_SECONDS } from "./orbit-flight";
import type { SolveOptions } from "./solve";
import { solveNewton } from "./solve";

/**
 * The longest integration step. Fourth-order Runge–Kutta at this step
 * follows an entry at 11 km/s, whose drag passes 5 g within a minute, to
 * well under a meter: a quarter of it moves the splashdown by centimeters.
 */
const ENTRY_STEP_SECONDS = 0.25;

/** How finely the search steps toward a parachute's opening altitude. */
const SEARCH_STEP_SECONDS = 1;

/** How many halvings find the instant a parachute opens: to a microsecond. */
const OPENING_HALVINGS = 20;

/**
 * The main parachutes' ballistic coefficient the search starts from, in
 * kg/m²: a fall of about 8.5 m/s at sea level, a capsule's usual one.
 */
const GUESSED_MAIN_BALLISTIC_COEFFICIENT_KG_PER_M2 = 4.5;

/** How many halvings the first guess's search for the lift takes. */
const GUESS_HALVINGS = 40;

/**
 * The solve's settings. The unknowns are the lift's upward and sideways
 * shares of drag and the logarithm of the main parachutes' ballistic
 * coefficient; the residual is in kilometers, so its tolerance is a meter.
 * The upward share's step is short because the distance flown turns on it:
 * a hundredth more lift carries a capsule skipping off the air hundreds of
 * kilometers farther.
 */
const ENTRY_SOLVE: SolveOptions = {
  differenceStep: [1e-6, 1e-5, 1e-3],
  tolerance: 1e-3,
  maxIterations: 80,
  largestStep: [0.01, 0.05, 0.5],
};

/** A capsule's entry and descent to a splashdown. */
export interface CapsuleEntry {
  /** The phase from the start to entry interface, above the air. */
  readonly coastName: string;
  /** Entry interface: its event and time, after the start. */
  readonly entryEvent: string;
  readonly entrySeconds: number;
  /** The phase from entry interface until the drogue parachutes open. */
  readonly entryName: string;
  /** The phase under parachutes, to the splashdown. */
  readonly descentName: string;
  readonly splashdownEvent: string;
  readonly splashdownSeconds: number;
  /** Where the capsule comes down, on the ellipsoid. */
  readonly site: GeodeticPosition;
  /** The capsule's ballistic coefficient before its parachutes open. */
  readonly ballisticCoefficientKgPerM2: number;
  /** The most lift the solved entry may use, as a ratio to its drag. */
  readonly largestLiftToDragRatio: number;
  /** The altitude at which the drogue parachutes open, and the capsule's ballistic coefficient under them. */
  readonly drogueOpeningAltitudeM: number;
  readonly drogueBallisticCoefficientKgPerM2: number;
  /** The altitude at which the main parachutes open. */
  readonly mainOpeningAltitudeM: number;
  /**
   * How long the main parachutes take to open fully: over it the capsule's
   * drag area grows steadily from the drogues' to the mains', so that the
   * path does not slow all at once, which no parachute does.
   */
  readonly mainInflationSeconds: number;
  /**
   * The slowest and the fastest the capsule may be falling at the
   * splashdown, which the solved main parachutes must give.
   */
  readonly splashdownSpeedMPerS: { readonly min: number; readonly max: number };
  /** The label of every point up to entry interface, the one there too. */
  readonly label: PositionLabel;
  /** The label of every point after entry interface. */
  readonly labelAfterEntry: PositionLabel;
}

/** What a solved entry asked for. */
export interface SolvedCapsuleEntry {
  /** The lift's upward and sideways shares of drag, held throughout. */
  readonly liftUpward: number;
  readonly liftSideways: number;
  /** The main parachutes' ballistic coefficient, in kg/m². */
  readonly mainBallisticCoefficientKgPerM2: number;
  /** When the drogue and the main parachutes open, on the mission clock. */
  readonly drogueOpeningSeconds: number;
  readonly mainOpeningSeconds: number;
  /** How fast the capsule falls at the splashdown, in m/s. */
  readonly splashdownSpeedMPerS: number;
}

function altitudeM(inertial: CartesianState): number {
  // Altitude is the same in either frame, which differ by a turn about
  // Earth's axis.
  return geodeticFromEarthFixed(inertial.positionM).altitudeM;
}

/**
 * When a flight under given forces first comes down to an altitude, at or
 * before a latest time, and the state there; undefined if it does not. The
 * flight is stepped a second at a time and the instant found by halving
 * within the second it passes the altitude in, so it moves smoothly with
 * the forces.
 */
function downTo(
  from: InertialState,
  altitude: number,
  latestSeconds: number,
  forces: Forces,
): InertialState | undefined {
  let { missionClockSeconds: time, inertial } = from;
  if (altitudeM(inertial) <= altitude) return from;
  while (time < latestSeconds) {
    const next = Math.min(time + SEARCH_STEP_SECONDS, latestSeconds);
    const after = fly(inertial, [time, next], forces)[1] ?? inertial;
    if (altitudeM(after) <= altitude) {
      let above = time;
      let below = next;
      for (let halving = 0; halving < OPENING_HALVINGS; halving += 1) {
        const middle = (above + below) / 2;
        const state = fly(inertial, [time, middle], forces)[1] ?? inertial;
        if (altitudeM(state) <= altitude) below = middle;
        else above = middle;
      }
      return {
        missionClockSeconds: below,
        inertial: fly(inertial, [time, below], forces)[1] ?? inertial,
      };
    }
    time = next;
    inertial = after;
  }
  return undefined;
}

interface Flown {
  readonly solved: SolvedCapsuleEntry;
  /** The times of the points, and the inertial state at each. */
  readonly times: readonly number[];
  readonly states: readonly CartesianState[];
  /** The forces in force from each point to the next. */
  readonly forces: readonly Forces[];
  /** The Earth-fixed position at the splashdown's time. */
  readonly endM: Vector3;
}

/**
 * Flies an entry for given unknowns: the lift's two shares of drag and the
 * logarithm of the main parachutes' ballistic coefficient. Undefined where
 * the capsule does not come down to its parachutes' altitudes before the
 * splashdown's time.
 */
function flown(
  from: InertialState,
  stretch: CapsuleEntry,
  x: readonly number[],
): Flown | undefined {
  const liftUpward = x[0] ?? Number.NaN;
  const liftSideways = x[1] ?? Number.NaN;
  const mainBallisticCoefficientKgPerM2 = exp(x[2] ?? Number.NaN);
  const capsule: Forces = {
    ballisticCoefficientKgPerM2: stretch.ballisticCoefficientKgPerM2,
    lift: { upward: liftUpward, sideways: liftSideways },
    gravity: "oblate",
    maxStepSeconds: ENTRY_STEP_SECONDS,
  };
  const underDrogues: Forces = {
    ballisticCoefficientKgPerM2: stretch.drogueBallisticCoefficientKgPerM2,
    gravity: "oblate",
    maxStepSeconds: ENTRY_STEP_SECONDS,
  };
  const end = stretch.splashdownSeconds;
  const drogues = downTo(from, stretch.drogueOpeningAltitudeM, end, capsule);
  if (drogues === undefined || !(drogues.missionClockSeconds < end)) {
    return undefined;
  }
  const mains = downTo(
    drogues,
    stretch.mainOpeningAltitudeM,
    end,
    underDrogues,
  );
  if (mains === undefined || !(mains.missionClockSeconds < end)) {
    return undefined;
  }
  // The points' own flight, through each opening, so that what is solved
  // is what is published.
  const times = pointTimesThrough(from.missionClockSeconds, end, [
    { event: stretch.entryEvent, missionClockSeconds: stretch.entrySeconds },
    { event: "", missionClockSeconds: drogues.missionClockSeconds },
    { event: "", missionClockSeconds: mains.missionClockSeconds },
  ]);
  // Under the main parachutes, from one point to the next: the drag area,
  // one over the ballistic coefficient, as far open as it is midway.
  const underMains = (index: number): Forces => {
    const midway =
      ((times[index] ?? Number.NaN) + (times[index + 1] ?? end)) / 2;
    const open =
      stretch.mainInflationSeconds > 0
        ? Math.min(
            1,
            (midway - mains.missionClockSeconds) / stretch.mainInflationSeconds,
          )
        : 1;
    return {
      ballisticCoefficientKgPerM2:
        1 /
        ((1 - open) / stretch.drogueBallisticCoefficientKgPerM2 +
          open / mainBallisticCoefficientKgPerM2),
      gravity: "oblate",
      maxStepSeconds: ENTRY_STEP_SECONDS,
    };
  };
  const forces = times.map((time, index) =>
    time < drogues.missionClockSeconds
      ? capsule
      : time < mains.missionClockSeconds
        ? underDrogues
        : underMains(index),
  );
  const states: CartesianState[] = [from.inertial];
  for (let index = 1; index < times.length; index += 1) {
    const before = states[index - 1] ?? from.inertial;
    states.push(
      fly(
        before,
        [times[index - 1] ?? Number.NaN, times[index] ?? Number.NaN],
        forces[index - 1] ?? capsule,
      )[1] ?? before,
    );
  }
  const last = earthFixedFromInertial(states.at(-1) ?? from.inertial, end);
  return {
    solved: {
      liftUpward,
      liftSideways,
      mainBallisticCoefficientKgPerM2,
      drogueOpeningSeconds: drogues.missionClockSeconds,
      mainOpeningSeconds: mains.missionClockSeconds,
      splashdownSpeedMPerS: length(last.velocityMPerS),
    },
    times,
    states,
    forces,
    endM: last.positionM,
  };
}

/**
 * Flies a capsule's return as one stretch: from a state above the air,
 * under gravity with Earth's oblateness, drag and lift, until it has come
 * down to the altitude at which its drogue parachutes open; under them,
 * with no lift, to the altitude at which its main parachutes open; and
 * under those to the sea. The lift is a constant share of the drag, upward
 * and sideways: a constant bank, where a real capsule turns its lift about
 * as it flies. Three numbers, the lift's two shares and the main
 * parachutes' ballistic coefficient, are solved so that the capsule is at
 * the splashdown point, on the ellipsoid, at the splashdown's time: the
 * lift sets how far it flies and to which side, and the parachutes how long
 * the last of the fall takes. The first guess has no lift to the side and
 * the upward share, found by halving, that brings the capsule down level
 * with the point along its path.
 *
 * `onFailure` is called when it cannot be solved, when the entry would
 * need more lift than the capsule's largest lift-to-drag ratio, and when
 * the main parachutes solved would not let it fall within the speeds given
 * for a splashdown, which says the times and the place do not fit a
 * capsule's fall.
 *
 * Gives a coast in the inertial frame to entry interface; the entry, in
 * the inertial frame while the air's pull stays within
 * `ENTRY_DRAG_MPER_S2` and Earth-fixed after; and the descent under
 * parachutes, Earth-fixed, to the splashdown. Points after entry interface
 * carry `labelAfterEntry`.
 */
export function flyCapsuleEntry(
  from: InertialState,
  stretch: CapsuleEntry,
  onFailure: OnBurnFailure,
): {
  readonly drafts: readonly PhaseDraft[];
  readonly solved: SolvedCapsuleEntry;
} {
  const targetM = earthFixedFromGeodetic({ ...stretch.site, altitudeM: 0 });
  const startM = earthFixedFromInertial(
    from.inertial,
    from.missionClockSeconds,
  ).positionM;
  const main = log(GUESSED_MAIN_BALLISTIC_COEFFICIENT_KG_PER_M2);
  // With no lift a capsule comes down short of any point a skip reaches,
  // and with all its lift upward it skips off the air and beyond it.
  const beyond = (upward: number): boolean => {
    const flight = flown(from, stretch, [upward, 0, main]);
    return (
      flight === undefined ||
      length(subtract(flight.endM, startM)) > length(subtract(targetM, startM))
    );
  };
  let short = 0;
  let long = stretch.largestLiftToDragRatio;
  if (beyond(short) || !beyond(long)) onFailure("no-convergence");
  for (let halving = 0; halving < GUESS_HALVINGS; halving += 1) {
    const middle = (short + long) / 2;
    if (beyond(middle)) long = middle;
    else short = middle;
  }
  const result = solveNewton(
    (x) => {
      const flight = flown(from, stretch, x);
      // A flight that never comes down has no end to compare; a residual
      // that is not a number is refused as no improvement.
      return flight === undefined
        ? [Number.NaN, Number.NaN, Number.NaN]
        : scale(subtract(flight.endM, targetM), 1 / 1000);
    },
    [short, 0, main],
    ENTRY_SOLVE,
  );
  if (!result.solved) onFailure(result.failure);
  const flight = flown(from, stretch, result.x);
  if (flight === undefined) onFailure("no-convergence");
  const { solved } = flight;
  if (
    !(
      hypot(solved.liftUpward, solved.liftSideways) <=
      stretch.largestLiftToDragRatio
    )
  ) {
    onFailure("too-much-lift");
  }
  if (!(
    solved.splashdownSpeedMPerS >= stretch.splashdownSpeedMPerS.min &&
    solved.splashdownSpeedMPerS <= stretch.splashdownSpeedMPerS.max
  )) {
    onFailure("too-hard");
  }

  const { times, states } = flight;
  const indexOfTime = (seconds: number) => times.indexOf(seconds);
  const entryIndex = indexOfTime(stretch.entrySeconds);
  const drogueIndex = indexOfTime(solved.drogueOpeningSeconds);
  if (entryIndex <= 0 || drogueIndex <= entryIndex) {
    onFailure("no-convergence");
  }
  const labelAt = (index: number) =>
    index <= entryIndex ? stretch.label : stretch.labelAfterEntry;
  const inertialPoint = (index: number) =>
    point(
      times[index] ?? Number.NaN,
      states[index] ?? from.inertial,
      labelAt(index),
    );
  const earthFixedPoint = (index: number) => {
    const time = times[index] ?? Number.NaN;
    return point(
      time,
      earthFixedFromInertial(states[index] ?? from.inertial, time),
      labelAt(index),
    );
  };
  // Inertial points at most a minute apart, evenly picked, as a coast's.
  const picked = (first: number, last: number): readonly number[] => {
    const seconds = (times[last] ?? Number.NaN) - (times[first] ?? Number.NaN);
    const intervals = Math.max(
      1,
      Math.ceil(seconds / (ORBIT_POINT_SPACING_SECONDS - 2)),
    );
    return [
      ...new Set(
        Array.from(
          { length: intervals + 1 },
          (_, index) =>
            first + Math.round(((last - first) * index) / intervals),
        ),
      ),
    ];
  };
  // The entry stays inertial up to the last point before the air's pull
  // first passes the limit; from there it is Earth-fixed.
  const firstInAir = states.findIndex(
    (state, index) =>
      index >= entryIndex &&
      index <= drogueIndex &&
      length(airMPerS2(state, flight.forces[index] ?? {}) ?? [0, 0, 0]) >
        ENTRY_DRAG_MPER_S2,
  );
  const switchIndex =
    firstInAir === -1 ? drogueIndex : Math.max(entryIndex, firstInAir - 1);
  const range = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
  const drafts: PhaseDraft[] = [
    {
      name: stretch.coastName,
      frame: "earth-centered-inertial",
      endEvent: stretch.entryEvent,
      points: picked(0, entryIndex).map(inertialPoint),
    },
    ...(switchIndex > entryIndex
      ? [
          {
            name: stretch.entryName,
            frame: "earth-centered-inertial" as const,
            startEvent: stretch.entryEvent,
            points: picked(entryIndex, switchIndex).map(inertialPoint),
          },
        ]
      : []),
    {
      name: stretch.entryName,
      frame: "earth-fixed",
      ...(switchIndex > entryIndex ? {} : { startEvent: stretch.entryEvent }),
      points: range(switchIndex, drogueIndex).map(earthFixedPoint),
    },
    {
      name: stretch.descentName,
      frame: "earth-fixed",
      endEvent: stretch.splashdownEvent,
      points: range(drogueIndex, times.length - 1).map(earthFixedPoint),
    },
  ];
  return { drafts, solved };
}
