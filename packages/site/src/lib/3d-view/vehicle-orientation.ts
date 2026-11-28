// Which way a vehicle's model points. No source gives it: a published
// trajectory point is a time, a position, a velocity and a label, and
// webcast video is never read (CLAUDE.md). So every direction here is the
// site's own working-out, from the trajectory alone, by a few plain rules
// chosen by the vehicle's kind and the phase in force. Plain functions,
// with no CesiumJS in them; vehicle-models.ts draws what they give, and
// vehicle-orientation.test.ts tests them.
//
// The page does not say that the orientation is worked out; the FAQ says
// it, since the mission pages have little room for it.
//
// The rules:
//
// - "upright": the nose points straight up from the ground. For a vehicle
//   standing at its first point before its trajectory starts, or at rest
//   after it ends, and what every unpowered rule fades into as the speed
//   over the ground falls from 40 m/s to 10 m/s, where a velocity has no
//   direction worth drawing.
// - "thrust": under power, the nose points along the thrust the trajectory
//   itself implies: its acceleration with gravity, and the turning Earth's
//   share of it, taken out. For the phases the flight model's builder
//   names as burns. On an ascent that is within a few degrees of the
//   velocity; in a boostback it is the way the booster is pushed, back
//   toward the launch site, which the velocity never says; in a landing
//   burn it is nearly straight up. Drawn for Starship Flight 15, both
//   vehicles' orientations matched the thrust.
// - "prograde": a ship with no power, before its deorbit burn, points its
//   nose along its velocity over the ground, its windward side to Earth. A
//   neutral pose: what a ship really does on a coast is not known to us.
//   A second stage, such as Falcon 9's, with no power, does the same on
//   every coast.
// - "windward-first": a ship with no power, after its deorbit burn, holds
//   its nose up from its velocity, toward the sky, with its windward side
//   to the air: by 60° above 340 m/s, by 90° below 170 m/s, in proportion
//   between. Wikipedia's "SpaceX Starship" (read 2026-11-16) gives the
//   descent as "diving through the atmosphere at a 60° angle to the
//   ground"; 90° is a level fall. On Flight 15 the ship came belly down
//   until the last few seconds before its catch.
// - A booster with no power, after it has left the stack, by a rule of
//   BoosterUnpowered: Super Heavy by BOOSTER_UNPOWERED, a Falcon booster
//   by "tail-first-whole-coast".
// - A spacecraft, Orion, by the rules of an upper stage in flight, along
//   its velocity, the neutral pose, since its attitude is published
//   nowhere; then "heat-shield-first" in its entry, from entry interface
//   until its drogue parachutes open: its base, the heat shield, along its
//   velocity over the ground, the air it meets turning with Earth, its nose
//   against it, and its roll taken from that same velocity
//   (`rollSideAt`); and "upright" under its parachutes,
//   hanging under them (none is drawn).
// - An observatory, Roman, by the Sun alone, "sun-facing", from its
//   deployment on: its solar array toward the Sun and its telescope's axis
//   square to the Sun line, in the plane of Earth's orbit, within NASA's
//   stated limits at every moment (`sunFacingOrientation`).
//
// Far out, the velocity over the ground is mostly the turning Earth's: at
// 100 000 km, 7 km/s of it. A vehicle that flies there, Orion and the
// ICPS, points along its velocity in the inertial frame instead with no
// power, and takes its roll from it until its entry (CoastVelocity).
//
// How a vehicle is rolled about its nose is a separate matter, with one
// answer for every rule but "windward-first" (`RollReference`, below): its
// side stays square to the upright plane it flies in, so that it pitches
// in that plane and never spins about its own length. A ship falling
// windward side first takes its roll from the air instead (`Pointing`).
//
// Where the rule changes, as at a burn's start, the model turns from the
// direction the rule before ended with to the new rule's over EASE_SECONDS,
// so that it turns and does not snap. The ship's landing flip is that turn:
// from windward-first to the thrust of its landing burn.
//
// The answer depends on the time alone, never on the frame before, so a
// replay that jumps, or runs backward, shows the same thing.
import {
  earthFixedFromInertial,
  sampleTrajectory,
  sunEarthL2Frame,
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S as EARTH_RATE,
  WGS84_GM_M3_PER_S2 as GM,
  WGS84_SEMI_MAJOR_AXIS_M as SEMI_MAJOR_M,
  WGS84_SEMI_MINOR_AXIS_M as SEMI_MINOR_M,
} from "@open-launch-tracker/flight-model";
import type {
  Phase,
  Trajectory,
  TrajectorySample,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * How a booster with no power is pointed, after it has left the stack.
 * Which booster flies by which rule is the catalog's to say
 * (vehicle-model-catalog.ts, `boosterUnpowered`).
 *
 * - "nose-first-then-tail-first": while it still climbs, its nose points
 *   along its velocity over the ground; from the top of its arc it turns,
 *   pitching up through the vertical, so that by the time its path is
 *   TAIL_FIRST_BY_DEG below level it falls engines first, its nose against
 *   its velocity. How far it has turned depends on how steeply it falls
 *   and on nothing else, so at the top it is level, nose toward where it
 *   is going, and nothing snaps.
 * - "nose-first": its nose points along its velocity all the way, climbing
 *   and falling, and it turns engines first only for its landing burn,
 *   over the TURN_TO_BURN_SECONDS before the burn starts.
 * - "tail-first": the first drawing's, kept to compare. Its nose points
 *   against its velocity, with the vertical part always counted as
 *   downward, so that it lies level, engines first, at the top of its arc.
 * - "tail-first-whole-coast": its nose points against its velocity, all
 *   the way, climbing and falling: engines first, the sense in which
 *   "nose-first-then-tail-first" falls. While it climbs its nose is below
 *   the horizon, the way it came. It turns into it from the burn before
 *   pitching up through the vertical (`throughUp`), not by whichever half
 *   turn the two directions happen to give. A Falcon booster's rule (Falcon
 *   9's and Falcon Heavy's boosters): it turns tail first as soon as it
 *   separates (or after its boostback burn) and stays tail first down to
 *   its entry burn. Before a boostback burn, where
 *   one is flown, it turns to the burn (TURN_TO_BURN_SECONDS) as every
 *   booster does.
 */
export type BoosterUnpowered =
  | "nose-first-then-tail-first"
  | "nose-first"
  | "tail-first"
  | "tail-first-whole-coast";

/**
 * Super Heavy's rule: nose first up to the top of its arc, a turn, and
 * tail first coming down. "tail-first" looked wrong as the booster nears
 * its apogee, and the booster is seen climbing nose first. The others are
 * kept to draw them side by side.
 */
export const BOOSTER_UNPOWERED: BoosterUnpowered = "nose-first-then-tail-first";

/** The rule an orientation was worked out by. */
export type OrientationRule =
  | "upright"
  | "thrust"
  | "prograde"
  | "windward-first"
  | "booster-unpowered"
  | "heat-shield-first"
  | "sun-facing";

/**
 * What flies differently enough to need its own rules. An upper stage, such
 * as Falcon 9's second stage, is pointed as a ship is before its deorbit
 * burn: along its thrust under power and along its velocity on a coast. A
 * spacecraft, Orion, along its velocity, as an upper stage is on a coast, and
 * through its own burns too, not along its thrust: they are named `burn`,
 * which is not in POWERED_PHASES. That exception to the rule that the nose
 * points along the thrust under power is because Orion's burns are small
 * and measured, so the thrust its
 * trajectory implies would come only from its measured states, and its
 * direction would be dominated by the data's noise. In its entry it points
 * heat shield first, and under its parachutes upright (`ruleRuns`). An
 * observatory, Roman, is pointed by the Sun alone (`sunFacingOrientation`).
 */
export type OrientationKind =
  "booster" | "ship" | "upper-stage" | "spacecraft" | "observatory";

/**
 * Which velocity a vehicle with no power points along, and its roll is
 * taken from (`RollReference`): its velocity over the ground, the
 * Earth-fixed frame's, as every vehicle near Earth; or its velocity in the
 * inertial frame, the Earth-fixed velocity with the turning Earth's own
 * motion there put back, for one that flies far out, where the velocity
 * over the ground is mostly the turning Earth's.
 *
 * How far apart the two are, measured on the published trajectories of
 * Artemis I and II as the build publishes them, at every whole second of
 * each trajectory's span (sampleTrajectory), as the angle between the
 * published Earth-fixed velocity and that velocity with the turning
 * Earth's motion at the position added back:
 * - in low orbit, every second of the ICPS's and Orion's coasts between
 *   100 km and 2 000 km up: 0.2° to 2.7°;
 * - for the ICPS by the end of its trajectory: 32° on Artemis I,
 *   28 000 km up, and 65° on Artemis II, 39 000 km up;
 * - for Orion, at most: 171.4° on Artemis I, at T+670 513 s, 346 000 km
 *   up; and 172.2° on Artemis II, at T+48 916 s, 70 000 km up, near the
 *   top of its high Earth orbit.
 *
 * Which a vehicle uses is its model's (vehicle-model-catalog.ts,
 * `coastVelocity`). A ship's fall windward side first, and a spacecraft's
 * entry heat shield first, meet the air, which turns with Earth: they are
 * pointed by the velocity over the ground, and from a spacecraft's entry
 * on its roll is taken from that velocity too (`rollSideAt`).
 */
export type CoastVelocity = "over-the-ground" | "inertial";

/** How a vehicle's catalog entry says it is pointed, beyond its kind. */
export interface FlownBy {
  readonly coastVelocity?: CoastVelocity;
}

/** A vehicle's orientation, in the Earth-fixed frame. */
export interface VehicleOrientation {
  /** Where the vehicle is: its published position. */
  readonly positionM: Vector3;
  /** The way its nose points, of length 1. */
  readonly nose: Vector3;
  /** The way its windward side faces, of length 1, square to the nose. */
  readonly windward: Vector3;
  /** The rule in force. */
  readonly rule: OrientationRule;
}

/**
 * How long a model takes to turn from one rule's direction to the next's,
 * chosen by eye against 2 and 8 seconds.
 */
export const EASE_SECONDS = 4;
/**
 * How long a Falcon booster takes to turn tail first at stage separation,
 * its half turn through the vertical (`throughUp`) from the end of its
 * ascent: 6 seconds, where every other turn takes EASE_SECONDS, its half
 * turn after a boostback burn included. At 4 seconds the swing looked too
 * quick on Starlink Group 10-42; every other turn, Super Heavy's and the
 * ship's included, stays at 4 s.
 */
export const TAIL_FIRST_TURN_SECONDS = 6;
/**
 * In a vehicle's first run under power, from liftoff, the part of its
 * thrust across the upright plane it flies in, as a share of the whole,
 * is taken out wherever it is more than the first of these, wholly from
 * the second. The build's choice. On the missions published, every first
 * run keeps under 0.07 (Starship Flight 15's ship at hot staging, 0.062;
 * Starlink Group 10-42, 0.011), and is drawn as it was; on Falcon Heavy's
 * the trajectory swings across the plane by up to 0.71 over the three
 * seconds of its side boosters' engine cutoff, between two of its points,
 * which is the trajectory's interpolation, not a turn: drawn as it was, the
 * whole stack leaned up to 45° to one side and then the other.
 */
const ACROSS_FROM_SHARE = 0.08;
const ACROSS_GONE_SHARE = 0.12;
/**
 * Under power, a change of direction from one phase to the next larger
 * than this is a jump in the trajectory, not a turn, and the nose eases
 * across it over PHASE_JUMP_SECONDS, or the phase if that is shorter. The
 * build's choice. On the SpaceX missions published every jump is under 9°
 * (Starship Flight 15's ship at hot staging, 8.6°) and is drawn as it was,
 * but one: Falcon Heavy's center core on Roman, where its side boosters
 * leave it, 13°, after the guard above; on NROL-97 the same jump is 7.9°
 * and is drawn as a jump. SLS has one larger jump, which is eased: Artemis
 * I's core stage by 19.0° at T+132 s, as its boosters separate. Its core
 * stage's turn as the abort system goes, 7.2° at T+196 s on Artemis I and
 * 9.3° at T+198 s on Artemis II, and its turn from its thrust to its
 * velocity at main engine cutoff, 6.8° and 6.1°, are drawn as jumps. The
 * turns at the jettison were 25.9° and 31°, and eased, until the stretch
 * after it was flown at steady thrust (packages/flight-model/README.md,
 * "The core stage's long burn").
 */
const PHASE_JUMP_DEG = 10;
const PHASE_JUMP_SECONDS = 1;
/**
 * How long before a burn a booster with no power starts turning to it, so
 * that it points the way the burn pushes when its engines light; the whole
 * of a shorter coast. After hot staging that makes the booster's turn to
 * its boostback burn last the coast between the two.
 */
export const TURN_TO_BURN_SECONDS = 8;
/**
 * How far below level a booster's path is by the time it has turned
 * engines first, under "nose-first-then-tail-first". A figure chosen by
 * eye.
 */
export const TAIL_FIRST_BY_DEG = 75;

/** The phases flown under power, by the builder's names. */
const POWERED_PHASES = new Set([
  "ascent",
  "boostback",
  "entry burn",
  "insertion burn",
  "departure burn",
  "deorbit burn",
  "landing",
]);
/** Thrust weaker than this is none: the trajectory's own roundings. */
const LEAST_THRUST_M_PER_S2 = 1;
/** Half the stretch of time an acceleration is measured over. */
const HALF_STEP_SECONDS = 0.5;
/** Below the first speed a vehicle is drawn upright; from the second, by its rule. */
const UPRIGHT_BELOW_M_PER_S = 10;
const BY_RULE_FROM_M_PER_S = 40;
/** The ship's angle above its velocity on the way down, and the speeds it changes between. */
const ENTRY_ANGLE_RAD = (60 * Math.PI) / 180;
const LEVEL_ANGLE_RAD = Math.PI / 2;
const ENTRY_ANGLE_ABOVE_M_PER_S = 340;
const LEVEL_ANGLE_BELOW_M_PER_S = 170;
/**
 * A ship falling windward side first takes its heading from its velocity
 * over the ground while that is HEADING_FROM_VELOCITY_ABOVE_M_PER_S or
 * more, and from the upright plane it last flew in (`RollReference`) once
 * it is LEAST_GROUND_SPEED_M_PER_S or less, between the two in proportion.
 * Falling nearly straight down at the end of its fall, its few meters a
 * second over the ground turn round and round, and its nose, level, swept
 * round with them, two whole turns in two minutes on Flight 15, up to 10°
 * a second, which looked like the ship turning cartwheels facing the
 * ground.
 * Held to that plane, its heading stays where its path left it.
 */
const HEADING_FROM_VELOCITY_ABOVE_M_PER_S = 40;

const add = (a: Vector3, b: Vector3): Vector3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
const scaled = (a: Vector3, by: number): Vector3 => [
  a[0] * by,
  a[1] * by,
  a[2] * by,
];
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const size = (a: Vector3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vector3, otherwise: Vector3): Vector3 => {
  const length = size(a);
  return length > 1e-9 ? scaled(a, 1 / length) : otherwise;
};
/** The part of a vector square to a direction of length 1. */
const squareTo = (a: Vector3, direction: Vector3): Vector3 =>
  add(a, scaled(direction, -dot(a, direction)));
const smooth = (share: number) => {
  const s = Math.min(Math.max(share, 0), 1);
  return s * s * (3 - 2 * s);
};

/** Straight up from the ellipsoid at a position. */
export function upAt(positionM: Vector3): Vector3 {
  return unit(
    [
      positionM[0] / (SEMI_MAJOR_M * SEMI_MAJOR_M),
      positionM[1] / (SEMI_MAJOR_M * SEMI_MAJOR_M),
      positionM[2] / (SEMI_MINOR_M * SEMI_MINOR_M),
    ],
    [0, 0, 1],
  );
}

/** East at a position; at a pole, any level direction. */
function eastAt(positionM: Vector3): Vector3 {
  return unit([-positionM[1], positionM[0], 0], [1, 0, 0]);
}

/**
 * A sample's velocity, in the Earth-fixed frame's axes: over the ground,
 * as published, or in the inertial frame, with the turning Earth's motion
 * at the position put back (CoastVelocity).
 */
function velocityOf(
  sample: TrajectorySample,
  coastVelocity: CoastVelocity,
): Vector3 {
  const { positionM, velocityMPerS } = sample.earthFixed;
  return coastVelocity === "inertial"
    ? add(velocityMPerS, cross([0, 0, EARTH_RATE], positionM))
    : velocityMPerS;
}

/**
 * A direction a share of the way from one to another, both of length 1,
 * turning at an even rate. Two that are opposite turn through whichever
 * way is square to both first.
 */
function turned(from: Vector3, to: Vector3, share: number): Vector3 {
  const cosine = Math.min(Math.max(dot(from, to), -1), 1);
  const angle = Math.acos(cosine);
  if (angle < 1e-6) return to;
  const across = unit(
    squareTo(to, from),
    unit(cross(from, [0, 0, 1]), [1, 0, 0]),
  );
  return add(
    scaled(from, Math.cos(angle * share)),
    scaled(across, Math.sin(angle * share)),
  );
}

/** The way a rule points a vehicle's nose, and where its roll comes from. */
interface Pointing {
  readonly nose: Vector3;
  /**
   * How much of its roll is taken from the air it meets, from 0 to 1: 1
   * for a ship falling windward side first, whose windward side faces its
   * velocity; 0 for every other rule, whose roll is the level direction's
   * (`RollReference`). Between the two while a model turns from one rule
   * to the next.
   */
  readonly byAir: number;
  /** The direction it moves in, where `byAir` is more than 0. */
  readonly air?: Vector3;
  /**
   * How far it is rolled about its nose from the side its roll reference
   * gives, in radians: 0 for every rule but a ship's deorbit burn, which
   * holds its heat shield down by a half turn (SHIELD_DOWN_ROLL_RAD).
   */
  readonly rollRad?: number;
}

/**
 * A ship's roll through its deorbit burn. To point the burn backward its
 * nose turns a half turn from along its velocity, and its windward side,
 * the heat shield, which faces Earth on the coast, would turn with it to
 * face up. Rolled a half turn about its own length as its nose turns,
 * over the same EASE_SECONDS, it keeps the shield down through the burn;
 * after it, as the ship turns windward side first into the air, the shield
 * goes from there to the air it meets. The roll takes the nose's own 4 s,
 * from the burn's start.
 */
export const SHIELD_DOWN_ROLL_RAD = Math.PI;

/**
 * A pointing a share of the way from one to another. Its roll about the
 * nose goes evenly from one's to the other's, but where its roll comes
 * more and more from the air, it keeps the roll it leaves, and where less
 * and less, the roll it arrives at: so it turns once, to or from the air,
 * not twice. Wholly by the air, its roll does not count.
 */
function between(from: Pointing, to: Pointing, share: number): Pointing {
  const air = to.air ?? from.air;
  const fromRoll = from.rollRad ?? 0;
  const toRoll = to.rollRad ?? 0;
  const rollRad =
    to.byAir > from.byAir
      ? fromRoll
      : to.byAir < from.byAir
        ? toRoll
        : fromRoll + (toRoll - fromRoll) * share;
  return {
    nose: turned(unit(from.nose, to.nose), unit(to.nose, from.nose), share),
    byAir: from.byAir + (to.byAir - from.byAir) * share,
    ...(air === undefined ? {} : { air }),
    ...(rollRad === 0 ? {} : { rollRad }),
  };
}

/**
 * A pointing a share of the way from one to another, turning at an even
 * rate through straight up, `up`: the nose pitches up to the vertical and
 * on over to where it is going. For a half turn, which `between` would
 * make about whichever axis the two directions' small differences give.
 */
function throughUp(
  from: Pointing,
  to: Pointing,
  up: Vector3,
  share: number,
): Pointing {
  const angle = (a: Vector3, b: Vector3) =>
    Math.acos(Math.min(Math.max(dot(unit(a, b), unit(b, a)), -1), 1));
  const first = angle(from.nose, up);
  const second = angle(up, to.nose);
  const total = first + second;
  if (total < 1e-9) return to;
  const along = share * total;
  const vertical: Pointing = { nose: up, byAir: 0 };
  return along <= first
    ? between(from, vertical, first > 0 ? along / first : 1)
    : between(vertical, to, second > 0 ? (along - first) / second : 1);
}

/**
 * A vehicle's roll: which way its side faces, all along its trajectory.
 *
 * The nose says nothing of how a vehicle is rolled about it, and a rule
 * that takes the roll from the nose, as "windward side as near to Earth as
 * the nose allows" does, spins the vehicle about its own length as its
 * nose passes straight up or down: the answer changes side there. So the
 * roll has a reference of its own, which no nose is ever near: the level
 * direction square to the way the vehicle flies, the normal of the upright
 * plane it flies in. A vehicle pitches in that plane, about that normal,
 * and its windward side, square to both the normal and the nose, goes
 * round with the nose and never flips.
 *
 * The normal is taken at each of the trajectory's points, as straight up
 * crossed with the velocity over the ground, wherever the vehicle moves
 * over the ground at LEAST_GROUND_SPEED_M_PER_S or more; where it does
 * not, as on the pad, on a climb straight up and at the moment a booster
 * turns back, there is no such plane, and the nearest point before that
 * has one gives it, or the first that has one for those before it. And it
 * keeps its side: a booster that flies back the way it came flies in the
 * same plane, so where a point's normal comes out opposite the one
 * before, it is taken the other way round. Between two points it is a
 * share of the way from one's to the other's.
 */
interface RollReference {
  /** The mission-clock time of each point, never decreasing. */
  readonly seconds: readonly number[];
  /** The side's direction at each, of length 1. */
  readonly sides: readonly Vector3[];
}

/** A vehicle slower than this over the ground flies in no upright plane worth the name. */
const LEAST_GROUND_SPEED_M_PER_S = 20;

function rollReference(
  trajectory: Trajectory,
  coastVelocity: CoastVelocity,
): RollReference {
  const seconds: number[] = [];
  const found: (Vector3 | undefined)[] = [];
  let before: Vector3 | undefined;
  for (const phase of trajectory.phases) {
    for (const point of phase.points) {
      const sample = sampleTrajectory(trajectory, point.missionClockSeconds);
      if (sample === undefined) continue;
      const { positionM } = sample.earthFixed;
      const across = cross(upAt(positionM), velocityOf(sample, coastVelocity));
      let side: Vector3 | undefined;
      if (size(across) >= LEAST_GROUND_SPEED_M_PER_S) {
        side = unit(across, across);
        if (before !== undefined && dot(side, before) < 0) {
          side = scaled(side, -1);
        }
        before = side;
      }
      seconds.push(point.missionClockSeconds);
      found.push(side ?? before);
    }
  }
  // Those before the first that has one take the first's; a trajectory
  // that never moves over the ground is rolled to face north.
  const first = found.find((side) => side !== undefined);
  const start = trajectory.phases[0]?.points[0]?.positionM ?? [1, 0, 0];
  const otherwise = unit(cross(upAt(start), eastAt(start)), [0, 0, 1]);
  return { seconds, sides: found.map((side) => side ?? first ?? otherwise) };
}

const rollOf = new WeakMap<
  Trajectory,
  Partial<Record<CoastVelocity, RollReference>>
>();

/** Which way a vehicle's side faces at a time: see `RollReference`. */
function sideAt(
  trajectory: Trajectory,
  missionClockSeconds: number,
  coastVelocity: CoastVelocity,
): Vector3 {
  let byVelocity = rollOf.get(trajectory);
  if (byVelocity === undefined) {
    byVelocity = {};
    rollOf.set(trajectory, byVelocity);
  }
  let reference = byVelocity[coastVelocity];
  if (reference === undefined) {
    reference = rollReference(trajectory, coastVelocity);
    byVelocity[coastVelocity] = reference;
  }
  const { seconds, sides } = reference;
  const last = seconds.length - 1;
  const fallback: Vector3 = [0, 0, 1];
  if (last < 0) return fallback;
  if (missionClockSeconds <= (seconds[0] ?? 0)) return sides[0] ?? fallback;
  if (missionClockSeconds >= (seconds[last] ?? 0)) {
    return sides[last] ?? fallback;
  }
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((seconds[middle] ?? 0) <= missionClockSeconds) low = middle;
    else high = middle;
  }
  const from = sides[low] ?? fallback;
  const to = sides[high] ?? from;
  const span = (seconds[high] ?? 0) - (seconds[low] ?? 0);
  const share =
    span > 0 ? (missionClockSeconds - (seconds[low] ?? 0)) / span : 1;
  return unit(add(scaled(from, 1 - share), scaled(to, share)), to);
}

/**
 * The thrust a sample's phase implies there, as an acceleration in the
 * Earth-fixed frame: how the velocity changes over a second, less gravity
 * and less what the turning frame adds. Measured inside the phase alone, so
 * that no burn's start or end is straddled.
 */
function thrustAt(vehicleId: string, sample: TrajectorySample): Vector3 {
  const { phase } = sample;
  const alone: Trajectory = { vehicleId, phases: [phase] };
  const first = phase.points[0]?.missionClockSeconds ?? Number.NaN;
  const last = phase.points.at(-1)?.missionClockSeconds ?? Number.NaN;
  const from = Math.max(sample.missionClockSeconds - HALF_STEP_SECONDS, first);
  const to = Math.min(sample.missionClockSeconds + HALF_STEP_SECONDS, last);
  const before = sampleTrajectory(alone, from)?.earthFixed;
  const after = sampleTrajectory(alone, to)?.earthFixed;
  if (before === undefined || after === undefined || !(to > from)) {
    return [0, 0, 0];
  }
  const acceleration = scaled(
    add(after.velocityMPerS, scaled(before.velocityMPerS, -1)),
    1 / (to - from),
  );
  const { positionM, velocityMPerS } = sample.earthFixed;
  const distance = size(positionM);
  const gravity = scaled(positionM, -GM / (distance * distance * distance));
  const turn: Vector3 = [0, 0, EARTH_RATE];
  return add(
    add(acceleration, scaled(gravity, -1)),
    add(
      scaled(cross(turn, velocityMPerS), 2),
      cross(turn, cross(turn, positionM)),
    ),
  );
}

/**
 * A thrust with the part of it across the upright plane whose normal is
 * `side` taken out, by ACROSS_FROM_SHARE and ACROSS_GONE_SHARE; unchanged
 * where no plane is given.
 */
function inPlane(thrust: Vector3, side: Vector3 | undefined): Vector3 {
  if (side === undefined) return thrust;
  const across = dot(thrust, side);
  const share = Math.abs(across) / Math.max(size(thrust), 1e-9);
  const out = smooth(
    (share - ACROSS_FROM_SHARE) / (ACROSS_GONE_SHARE - ACROSS_FROM_SHARE),
  );
  return out > 0 ? add(thrust, scaled(side, -across * out)) : thrust;
}

/**
 * Which way a booster with no power points, by a rule of BoosterUnpowered:
 * as its nose's pitch above level, in the upright plane it flies in,
 * measured from the level direction it is going over the ground. 0° is
 * level, nose toward where it is going; 90° is straight up; past that the
 * nose leans back the way it came.
 */
function boosterUnpoweredNose(
  rule: BoosterUnpowered,
  velocityMPerS: Vector3,
  up: Vector3,
  east: Vector3,
): Vector3 {
  const climb = dot(velocityMPerS, up);
  const overGround = squareTo(velocityMPerS, up);
  const level = unit(overGround, east);
  // How steeply it climbs, or, negative, falls.
  const pathRad = Math.atan2(climb, size(overGround));
  let pitchRad: number;
  if (rule === "tail-first-whole-coast") {
    // Against its velocity: the way it came, below the horizon while it
    // climbs, above it as it falls.
    pitchRad = Math.PI + pathRad;
  } else if (rule === "nose-first" || (rule !== "tail-first" && pathRad >= 0)) {
    pitchRad = pathRad;
  } else if (rule === "tail-first") {
    pitchRad = Math.PI - Math.abs(pathRad);
  } else {
    const fallRad = -pathRad;
    pitchRad =
      smooth(fallRad / ((TAIL_FIRST_BY_DEG * Math.PI) / 180)) *
      (Math.PI - fallRad);
  }
  return add(scaled(level, Math.cos(pitchRad)), scaled(up, Math.sin(pitchRad)));
}

/** Which way a rule points a vehicle at a sample of its trajectory. */
function pointingBy(
  rule: OrientationRule,
  vehicleId: string,
  sample: TrajectorySample,
  boosterUnpowered: BoosterUnpowered,
  plane?: Vector3,
  flownBy: FlownBy = {},
): Pointing {
  const { positionM, velocityMPerS } = sample.earthFixed;
  const up = upAt(positionM);
  const east = eastAt(positionM);
  const upright: Pointing = { nose: up, byAir: 0 };
  if (rule === "upright") return upright;

  const speed = sample.groundRelativeSpeedMPerS;
  const along = unit(
    velocityOf(sample, flownBy.coastVelocity ?? "over-the-ground"),
    up,
  );
  let byRule: Pointing = { nose: along, byAir: 0 };
  if (rule === "thrust") {
    const thrust = inPlane(thrustAt(vehicleId, sample), plane);
    if (size(thrust) >= LEAST_THRUST_M_PER_S2) {
      return { nose: unit(thrust, up), byAir: 0 };
    }
    // No thrust to speak of: along the velocity, like a coast before it.
  } else if (rule === "booster-unpowered") {
    byRule = {
      nose: boosterUnpoweredNose(boosterUnpowered, velocityMPerS, up, east),
      byAir: 0,
    };
  } else if (rule === "heat-shield-first") {
    // Its base along the velocity it meets the air with: its nose against it.
    byRule = { nose: scaled(unit(velocityMPerS, up), -1), byAir: 0 };
  } else if (rule === "windward-first") {
    const share =
      (ENTRY_ANGLE_ABOVE_M_PER_S - speed) /
      (ENTRY_ANGLE_ABOVE_M_PER_S - LEVEL_ANGLE_BELOW_M_PER_S);
    const angle =
      ENTRY_ANGLE_RAD +
      (LEVEL_ANGLE_RAD - ENTRY_ANGLE_RAD) * Math.min(Math.max(share, 0), 1);
    // Its heading over the ground: its velocity's, or, slower, the
    // upright plane's it last flew in (`plane`, its side), so that it does
    // not sweep round (HEADING_FROM_VELOCITY_ABOVE_M_PER_S).
    let path = along;
    if (plane !== undefined) {
      const velocity = velocityOf(
        sample,
        flownBy.coastVelocity ?? "over-the-ground",
      );
      const vertical = dot(velocity, up);
      const across = add(velocity, scaled(up, -vertical));
      const ground = size(across);
      const track = unit(cross(plane, up), across);
      const share = smooth(
        (ground - LEAST_GROUND_SPEED_M_PER_S) /
          (HEADING_FROM_VELOCITY_ABOVE_M_PER_S - LEAST_GROUND_SPEED_M_PER_S),
      );
      const heading =
        share >= 1
          ? unit(across, track)
          : unit(
              add(scaled(track, 1 - share), scaled(unit(across, track), share)),
              track,
            );
      path =
        share >= 1
          ? along
          : unit(add(scaled(up, vertical), scaled(heading, ground)), along);
    }
    const skyward = unit(squareTo(up, path), east);
    byRule = {
      nose: add(
        scaled(path, Math.cos(angle)),
        scaled(skyward, Math.sin(angle)),
      ),
      // Its windward side to the air it meets, whichever way its nose
      // has been turned: falling nearly straight down, its nose is level
      // and set by its heading (above), which the level direction's roll
      // would turn belly up.
      byAir: 1,
      air: path,
    };
  }
  // Too slow for the velocity to say anything: upright.
  return between(
    upright,
    byRule,
    smooth(
      (speed - UPRIGHT_BELOW_M_PER_S) /
        (BY_RULE_FROM_M_PER_S - UPRIGHT_BELOW_M_PER_S),
    ),
  );
}

/** A stretch of a trajectory flown by one rule. */
interface RuleRun {
  readonly rule: OrientationRule;
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** The run's first and last phases, to say where the rule begins and leaves the vehicle pointing. */
  readonly firstPhase: Phase;
  readonly lastPhase: Phase;
}

/** The rule of each phase of a trajectory, joined into runs of one rule. */
function ruleRuns(trajectory: Trajectory, kind: OrientationKind): RuleRun[] {
  const runs: RuleRun[] = [];
  let deorbited = false;
  for (const phase of trajectory.phases) {
    if (phase.name === "deorbit burn") deorbited = true;
    const rule: OrientationRule = POWERED_PHASES.has(phase.name)
      ? "thrust"
      : kind === "booster"
        ? "booster-unpowered"
        : kind === "ship" && (deorbited || phase.name === "entry")
          ? "windward-first"
          : kind === "spacecraft" && phase.name === "entry"
            ? "heat-shield-first"
            : kind === "spacecraft" && phase.name === "descent"
              ? "upright"
              : "prograde";
    const startSeconds = phase.points[0]?.missionClockSeconds ?? Number.NaN;
    const endSeconds = phase.points.at(-1)?.missionClockSeconds ?? Number.NaN;
    const last = runs.at(-1);
    if (last?.rule === rule) {
      runs[runs.length - 1] = { ...last, endSeconds, lastPhase: phase };
    } else {
      runs.push({
        rule,
        startSeconds,
        endSeconds,
        firstPhase: phase,
        lastPhase: phase,
      });
    }
  }
  return runs;
}

const runsOf = new WeakMap<Trajectory, Map<OrientationKind, RuleRun[]>>();

function cachedRuns(trajectory: Trajectory, kind: OrientationKind): RuleRun[] {
  let byKind = runsOf.get(trajectory);
  if (byKind === undefined) {
    byKind = new Map();
    runsOf.set(trajectory, byKind);
  }
  let runs = byKind.get(kind);
  if (runs === undefined) {
    runs = ruleRuns(trajectory, kind);
    byKind.set(kind, runs);
  }
  return runs;
}

/** Where a rule has the vehicle pointing at a moment, worked out inside one phase alone. */
function pointingInPhase(
  rule: OrientationRule,
  phase: Phase,
  seconds: number,
  vehicleId: string,
  boosterUnpowered: BoosterUnpowered,
  plane: Vector3 | undefined,
  flownBy: FlownBy,
): Pointing | undefined {
  const sample = sampleTrajectory({ vehicleId, phases: [phase] }, seconds);
  return (
    sample &&
    pointingBy(rule, vehicleId, sample, boosterUnpowered, plane, flownBy)
  );
}

/**
 * Where a run's rule has the vehicle pointing at the run's first moment,
 * or at its last, worked out inside that phase alone.
 */
function pointingAtEdgeOf(
  run: RuleRun,
  edge: "start" | "end",
  vehicleId: string,
  boosterUnpowered: BoosterUnpowered,
  planeAt: (run: RuleRun, seconds: number) => Vector3 | undefined,
  flownBy: FlownBy,
): Pointing | undefined {
  const phase = edge === "start" ? run.firstPhase : run.lastPhase;
  const alone: Trajectory = { vehicleId, phases: [phase] };
  const sample = sampleTrajectory(
    alone,
    edge === "start" ? run.startSeconds : run.endSeconds,
  );
  const seconds = edge === "start" ? run.startSeconds : run.endSeconds;
  return (
    sample &&
    pointingBy(
      run.rule,
      vehicleId,
      sample,
      boosterUnpowered,
      planeAt(run, seconds),
      flownBy,
    )
  );
}

/** The angle about `direction` from `fromSide` to `toAir`, from -π to π. */
function airAngle(direction: Vector3, fromSide: Vector3, toAir: Vector3) {
  return Math.atan2(
    dot(cross(fromSide, toAir), direction),
    dot(fromSide, toAir),
  );
}

/**
 * How far a ship falling windward side first is rolled about its nose from
 * the side its roll reference gives (`orientation`): the angle from that
 * side to the air it meets.
 */
function rollInTheAir(
  positionM: Vector3,
  { nose, air }: Pointing,
  side: Vector3,
): number {
  const direction = unit(nose, upAt(positionM));
  const fromSide = unit(
    cross(side, direction),
    unit(squareTo(eastAt(positionM), direction), [1, 0, 0]),
  );
  if (air === undefined) return 0;
  return airAngle(
    direction,
    fromSide,
    unit(squareTo(air, direction), fromSide),
  );
}

/**
 * An orientation from a pointing and a side (`RollReference`). By the
 * side, the windward side is square to both, the way that is down for a
 * vehicle flying level and nose first: so a ship on a coast has its
 * windward side to Earth. By the air, for a ship falling windward side
 * first, it is the part of the velocity square to the nose, so it faces
 * the air the ship meets. Between the two it turns about the nose, the
 * shorter way, by the pointing's share.
 */
function orientation(
  positionM: Vector3,
  { nose, byAir, air, rollRad = 0 }: Pointing,
  rule: OrientationRule,
  side: Vector3,
): VehicleOrientation {
  const up = upAt(positionM);
  const direction = unit(nose, up);
  const fromSide = unit(
    cross(side, direction),
    // A nose along the side itself, which no rule gives.
    unit(squareTo(eastAt(positionM), direction), [1, 0, 0]),
  );
  // How far the windward side is turned about the nose from that side:
  // by its roll, as a ship through its deorbit burn (SHIELD_DOWN_ROLL_RAD),
  // and toward the air it meets by `byAir`, the shorter way from the side.
  // As the air takes over, the roll gives way to it in the same share, so
  // that the two never pull opposite ways. Wholly by the air, the roll
  // does not count; with no roll, this is the turn toward the air alone.
  let turn = rollRad;
  let toAir: Vector3 | undefined;
  if (byAir > 0 && air !== undefined) {
    toAir = unit(squareTo(air, direction), fromSide);
    const angle = airAngle(direction, fromSide, toAir);
    const share = Math.min(byAir, 1);
    turn = rollRad * (1 - share) + angle * share;
  }
  const windward =
    turn === 0
      ? fromSide
      : unit(
          add(
            scaled(fromSide, Math.cos(turn)),
            scaled(cross(direction, fromSide), Math.sin(turn)),
          ),
          toAir ?? fromSide,
        );
  return { positionM, nose: direction, windward, rule };
}

/**
 * Which way a vehicle's side faces at a time (`RollReference`), by the
 * velocity its catalog entry gives it with no power; but from a
 * spacecraft's entry on, by its velocity over the ground. From entry
 * interface its nose is pointed by the air it meets, which turns with
 * Earth ("heat-shield-first"), and so is its roll: Orion's, taken from its
 * inertial velocity out to there, turns to the one over the ground over
 * EASE_SECONDS from entry interface, as its nose turns heat shield
 * first: the two velocities are 2.2° apart there on Artemis I and 1.3° on
 * Artemis II (measured as in CoastVelocity). Its side keeps the way it
 * faced at entry interface from then on, through its descent and on the
 * water, where its velocity over the ground says little.
 */
function rollSideAt(
  trajectory: Trajectory,
  runs: readonly RuleRun[],
  missionClockSeconds: number,
  coastVelocity: CoastVelocity,
): Vector3 {
  const own = sideAt(trajectory, missionClockSeconds, coastVelocity);
  const entrySeconds = runs.find(
    ({ rule }) => rule === "heat-shield-first",
  )?.startSeconds;
  if (
    coastVelocity === "over-the-ground" ||
    entrySeconds === undefined ||
    !(missionClockSeconds > entrySeconds)
  ) {
    return own;
  }
  // Each reference keeps its own side along the trajectory, so the two
  // may face opposite ways: the one over the ground is taken the way
  // round that is nearer the other at entry interface.
  const way =
    dot(
      sideAt(trajectory, entrySeconds, coastVelocity),
      sideAt(trajectory, entrySeconds, "over-the-ground"),
    ) < 0
      ? -1
      : 1;
  const byAir = scaled(
    sideAt(trajectory, missionClockSeconds, "over-the-ground"),
    way,
  );
  const share = smooth((missionClockSeconds - entrySeconds) / EASE_SECONDS);
  return unit(add(scaled(own, 1 - share), scaled(byAir, share)), byAir);
}

/**
 * A vehicle's orientation at a mission-clock time, which must be finite;
 * undefined where it has no position, past the end of a trajectory that
 * does not end at rest, or once it is reported lost: the rule the marker
 * follows (vehicle-position.ts).
 *
 * `boosterUnpowered` is the rule for a booster with no power: the one its
 * model's catalog entry names, BOOSTER_UNPOWERED, Super Heavy's, if none.
 * `flownBy` says which velocity it points along with no power, and takes
 * its roll from, and what its thrust is measured from: over the ground and
 * from its positions, where its catalog entry says nothing. `tZeroMs`, the
 * mission's T-zero, places the Sun for an observatory, which has no
 * orientation without it.
 */
export function vehicleOrientationAt(
  positions: VehiclePositions,
  kind: OrientationKind,
  missionClockSeconds: number,
  boosterUnpowered: BoosterUnpowered = BOOSTER_UNPOWERED,
  flownBy: FlownBy = {},
  tZeroMs?: number,
): VehicleOrientation | undefined {
  const coastVelocity = flownBy.coastVelocity ?? "over-the-ground";
  const position = vehiclePositionAt(positions, missionClockSeconds);
  if (
    position.state === "past-end" ||
    position.state === "lost" ||
    position.state === "before-start"
  ) {
    return undefined;
  }
  const { sample } = position;
  const { positionM } = sample.earthFixed;
  if (kind === "observatory") {
    return tZeroMs === undefined
      ? undefined
      : sunFacingOrientation(positionM, missionClockSeconds, tZeroMs);
  }
  const { vehicleId } = positions.trajectory;
  const runs = cachedRuns(positions.trajectory, kind);
  const side = rollSideAt(
    positions.trajectory,
    runs,
    missionClockSeconds,
    coastVelocity,
  );
  // A ship's deorbit burn holds its heat shield down by a half-turn roll
  // (SHIELD_DOWN_ROLL_RAD).
  const shieldDown = (one: RuleRun, pointing: Pointing): Pointing => {
    if (kind !== "ship" || one.rule !== "thrust") return pointing;
    if (one.firstPhase.name === "deorbit burn") {
      return { ...pointing, rollRad: SHIELD_DOWN_ROLL_RAD };
    }
    // A ship's landing burn, after its fall windward side first, keeps the
    // roll it fell with, so that its flip is a pitch alone and it does not
    // spin about its length as it comes down, which the webcast does not show.
    const fall = runs[runs.indexOf(one) - 1];
    if (fall?.rule !== "windward-first") return pointing;
    const atEnd = vehiclePositionAt(positions, fall.endSeconds);
    const falling = pointingAtEdgeOf(
      fall,
      "end",
      vehicleId,
      boosterUnpowered,
      planeAt,
      flownBy,
    );
    if (atEnd.state !== "flying" || falling === undefined) return pointing;
    return {
      ...pointing,
      rollRad: rollInTheAir(
        atEnd.sample.earthFixed.positionM,
        falling,
        rollSideAt(positions.trajectory, runs, fall.endSeconds, coastVelocity),
      ),
    };
  };

  // The first run under power, from liftoff, is drawn in the upright
  // plane the vehicle flies in (inPlane).
  // And a ship's fall windward side first holds its heading to the
  // plane it last flew in (HEADING_FROM_VELOCITY_ABOVE_M_PER_S).
  const planeAt = (one: RuleRun, seconds: number) =>
    (one === runs[0] && one.rule === "thrust") || one.rule === "windward-first"
      ? sideAt(positions.trajectory, seconds, coastVelocity)
      : undefined;
  // At rest, upright; past the end of its trajectory, with the roll its
  // last run left it, as a ship caught after its landing burn.
  const standing = () => {
    const last = runs.at(-1);
    const upright = pointingBy("upright", vehicleId, sample, boosterUnpowered);
    return orientation(
      positionM,
      last !== undefined && missionClockSeconds >= last.endSeconds
        ? shieldDown(last, upright)
        : upright,
      "upright",
      side,
    );
  };
  if (position.state !== "flying") return standing();
  const index = runs.findLastIndex(
    ({ startSeconds }) => startSeconds <= missionClockSeconds,
  );
  const run = runs[index];
  if (run === undefined) return standing();
  let now = shieldDown(
    run,
    pointingBy(
      run.rule,
      vehicleId,
      sample,
      boosterUnpowered,
      planeAt(run, missionClockSeconds),
      flownBy,
    ),
  );
  // Under power from one phase into the next, the thrust a trajectory
  // implies can change direction at once where nothing turned, as where
  // Falcon Heavy's side boosters leave the center core: there the nose
  // turns from where the phase before left it, over PHASE_JUMP_SECONDS or
  // the phase, if that is shorter, so that the turn is done by its end.
  if (run.rule === "thrust" && sample.phase !== run.firstPhase) {
    const { phases } = positions.trajectory;
    const phase = sample.phase;
    const previous = phases[phases.indexOf(phase) - 1];
    const from = phase.points[0]?.missionClockSeconds ?? Number.NaN;
    const to = phase.points.at(-1)?.missionClockSeconds ?? Number.NaN;
    const turnSeconds = Math.min(PHASE_JUMP_SECONDS, to - from);
    const since = missionClockSeconds - from;
    if (previous !== undefined && since < turnSeconds) {
      const plane = planeAt(run, from);
      const left = pointingInPhase(
        "thrust",
        previous,
        previous.points.at(-1)?.missionClockSeconds ?? from,
        vehicleId,
        boosterUnpowered,
        plane,
        flownBy,
      );
      const arriving = pointingInPhase(
        "thrust",
        phase,
        from,
        vehicleId,
        boosterUnpowered,
        plane,
        flownBy,
      );
      if (
        left !== undefined &&
        arriving !== undefined &&
        dot(left.nose, arriving.nose) <
          Math.cos((PHASE_JUMP_DEG * Math.PI) / 180)
      ) {
        // The phase left is of the same run, so it has the run's roll:
        // without it a deorbit burn recorded in two phases would turn
        // its heat shield over in one step.
        now = between(shieldDown(run, left), now, smooth(since / turnSeconds));
      }
    }
  }
  // A booster with no power turns to the burn that follows, so that it
  // points the way the burn pushes when its engines light.
  const next = runs[index + 1];
  if (run.rule === "booster-unpowered" && next?.rule === "thrust") {
    const lead = Math.min(
      TURN_TO_BURN_SECONDS,
      run.endSeconds - run.startSeconds,
    );
    const toBurn = pointingAtEdgeOf(
      next,
      "start",
      vehicleId,
      boosterUnpowered,
      planeAt,
      flownBy,
    );
    const since = missionClockSeconds - (run.endSeconds - lead);
    if (toBurn !== undefined && lead > 0 && since > 0) {
      now = between(now, toBurn, smooth(since / lead));
    }
  }
  // And any vehicle turns from where the rule before left it.
  const before = runs[index - 1];
  const since = missionClockSeconds - run.startSeconds;
  if (
    before !== undefined &&
    since < Math.max(EASE_SECONDS, TAIL_FIRST_TURN_SECONDS)
  ) {
    // A booster that turned to this burn was left pointing its way.
    const left =
      before.rule === "booster-unpowered" && run.rule === "thrust"
        ? pointingAtEdgeOf(
            run,
            "start",
            vehicleId,
            boosterUnpowered,
            planeAt,
            flownBy,
          )
        : pointingAtEdgeOf(
            before,
            "end",
            vehicleId,
            boosterUnpowered,
            planeAt,
            flownBy,
          );
    // A booster that turns tail first from a burn that left it nose
    // first, as a Falcon booster does at stage separation, pitches up
    // through the vertical. Whether it does is settled at the run's
    // start, so that it never changes partway through the turn. That turn
    // takes TAIL_FIRST_TURN_SECONDS where it follows the ascent, at stage
    // separation, and EASE_SECONDS anywhere else, as after a boostback.
    const arriving =
      run.rule === "booster-unpowered" &&
      boosterUnpowered === "tail-first-whole-coast"
        ? pointingAtEdgeOf(
            run,
            "start",
            vehicleId,
            boosterUnpowered,
            planeAt,
            flownBy,
          )
        : undefined;
    const halfTurn =
      left !== undefined &&
      arriving !== undefined &&
      dot(left.nose, arriving.nose) < 0;
    const atSeparation = halfTurn && before.lastPhase.name === "ascent";
    // A booster's coast shorter than its turn, with a burn after it,
    // finishes the turn by its end, where its pointing is the burn's (it
    // turns to the burn over TURN_TO_BURN_SECONDS): the burn starts from
    // there and does not snap.
    const turnSeconds = Math.min(
      atSeparation ? TAIL_FIRST_TURN_SECONDS : EASE_SECONDS,
      run.rule === "booster-unpowered" && next?.rule === "thrust"
        ? run.endSeconds - run.startSeconds
        : Infinity,
    );
    if (left !== undefined && since < turnSeconds) {
      const share = smooth(since / turnSeconds);
      // A ship's landing flip, from its fall windward side first: the
      // fall left its windward side at the roll the burn keeps
      // (shieldDown), so the flip starts from that roll and turns the nose
      // alone, a pitch with no roll.
      const leftRolled =
        before.rule === "windward-first" && now.rollRad !== undefined
          ? { nose: left.nose, byAir: 0, rollRad: now.rollRad }
          : shieldDown(before, left);
      now = halfTurn
        ? throughUp(leftRolled, now, upAt(positionM), share)
        : between(leftRolled, now, share);
    }
  }
  return orientation(positionM, now, run.rule, side);
}

/**
 * An observatory's orientation at a position and a mission-clock time:
 * Roman's, from its deployment on, by the Sun alone. Its model's +Z, the
 * side its solar array is on, faces the Sun; its nose, the telescope's
 * axis, is square to the Sun line, in the plane of Earth's orbit, the way
 * Earth goes around the Sun. The Sun is the flight model's (`sunFromEarth`,
 * through `sunEarthL2Frame`, whose x axis points directly away from it and
 * whose z axis is the ecliptic's north pole), seen from Earth's center:
 * from L2 it is about 0.6° elsewhere.
 *
 * No source gives Roman's attitude at any moment; the pose is the site's
 * working-out, within the limits NASA states for it
 * (https://science.nasa.gov/mission/roman-space-telescope/observatory-technical/,
 * read 2026-11-18): "Allowed pitch angle range: 54-126 degrees (0 degrees
 * = towards the Sun; 180 degrees = away from the Sun)", "Allowed roll
 * angle range: -15 to +15 degrees around angle providing max solar
 * power", "Allowed yaw angle range: 0-360 degrees (about the Sun line)".
 * Its pitch is the middle of that range, 90°, and its roll 0°, the array
 * square to the Sun, as NASA's "Building Roman"
 * (https://science.nasa.gov/missions/roman-space-telescope/building-roman/)
 * says: "The panels will spend the entirety of the mission facing the
 * Sun". Its yaw, any of the whole circle, is chosen so that the L2 view,
 * whose camera looks down from 50° above the plane of Earth's orbit, sees
 * its side: pointed at the ecliptic's pole it was seen nearly end on. It
 * stays within NASA's stated limits at every moment, and the FAQ says the
 * pose is the site's working-out. It does not turn with Roman's path, so it needs no easing:
 * the Sun line turns about a degree a day.
 */
export function sunFacingOrientation(
  positionM: Vector3,
  missionClockSeconds: number,
  tZeroMs: number,
): VehicleOrientation {
  const frame = sunEarthL2Frame({
    instantMs: tZeroMs + missionClockSeconds * 1000,
    tZeroMs,
  });
  // A direction in T-zero's inertial frame, in the Earth-fixed frame at
  // this moment: only turned.
  const earthFixed = (direction: Vector3): Vector3 =>
    earthFixedFromInertial(
      { positionM: direction, velocityMPerS: [0, 0, 0] },
      missionClockSeconds,
    ).positionM;
  const sun = earthFixed(scaled(frame.xAxis, -1));
  const ahead = earthFixed(frame.yAxis);
  return {
    positionM,
    nose: unit(ahead, upAt(positionM)),
    windward: unit(squareTo(sun, ahead), sun),
    rule: "sun-facing",
  };
}
