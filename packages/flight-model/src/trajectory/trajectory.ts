import type { ReferenceFrame } from "../geometry/frames";
import type { Vector3 } from "../geometry/vector";

/**
 * How a position is known. Every position carries one label, Predicted or
 * Tracked; either can also be marked approximate when we can only place the
 * vehicle roughly, as with a droneship or a diverted booster's splashdown.
 */
export type PositionLabel =
  | { readonly kind: "Predicted"; readonly approximate: boolean }
  | {
      readonly kind: "Tracked";
      readonly approximate: boolean;
      /**
       * When the last measurement behind this position was made, in UTC
       * milliseconds since the Unix epoch. Tracked includes positions
       * projected forward from a measurement, so this can be well before the
       * position's own time.
       */
      readonly lastMeasurementMs: number;
      /** A label gives a last measurement or an as-flown source, never both. */
      readonly asFlownSource?: never;
    }
  | {
      readonly kind: "Tracked";
      readonly approximate: boolean;
      /**
       * Who gave the as-flown data this position comes from, such as
       * "NASA": measurements of a flight that is over, worked into one
       * trajectory afterward, in which every position is measured as of its
       * own moment. So it has no date of a last measurement, the one
       * exception to a Tracked position showing one (docs/spec/product.md,
       * "Position labels").
       */
      readonly asFlownSource: string;
      readonly lastMeasurementMs?: never;
    };

/** A Tracked label, of either kind. */
export type TrackedLabel = Extract<PositionLabel, { kind: "Tracked" }>;

/** A Tracked label's last measurement, or undefined for as-flown data. */
export function lastMeasurementMsOfLabel(
  label: PositionLabel,
): number | undefined {
  return label.kind === "Tracked" ? label.lastMeasurementMs : undefined;
}

/** The source of a Tracked label's as-flown data, or undefined otherwise. */
export function asFlownSourceOfLabel(label: PositionLabel): string | undefined {
  return label.kind === "Tracked" ? label.asFlownSource : undefined;
}

/**
 * A vehicle's position and velocity at one mission-clock time, in the frame
 * of the phase that holds it.
 */
export interface TrajectoryPoint {
  readonly missionClockSeconds: number;
  readonly positionM: Vector3;
  readonly velocityMPerS: Vector3;
  readonly label: PositionLabel;
}

/**
 * A named stretch of a trajectory with one kind of motion, such as ascent,
 * boostback, coast, entry or landing.
 *
 * A phase holds at least two points in strictly increasing time. Each phase
 * after the first begins at the time its predecessor ends, so a boundary
 * time appears in both, and the phase that begins there is the current one.
 */
export interface Phase {
  readonly name: string;
  readonly frame: ReferenceFrame;
  /** The name of the event this phase begins with, if it begins with one. */
  readonly startEvent?: string;
  /** The name of the event this phase ends with, if it ends with one. */
  readonly endEvent?: string;
  readonly points: readonly TrajectoryPoint[];
}

/**
 * One vehicle's path over time, as consecutive phases. Before vehicles
 * separate, their trajectories coincide: each holds the same points.
 */
export interface Trajectory {
  readonly vehicleId: string;
  readonly phases: readonly Phase[];
  /**
   * How it ends, where it ends at rest on the ground at its planned end;
   * none otherwise, as for an orbit, a separation or a corrected flight
   * (`TrajectoryEnd`).
   */
  readonly end?: TrajectoryEnd;
}

/**
 * How a trajectory ends, where it is built to end at rest on the ground:
 * on a fixed site, exactly, or on a droneship, at the typical position the
 * mission record gives, with that position's uncertainty, a radius where
 * one is known, and its basis, "published" or "inferred"
 * (packages/flight-model/README.md, "Planned ends"). A vehicle is shown at
 * its last point after its trajectory only where it ends so.
 *
 * The kinds are an open set: a reader keeps a kind it does not know as
 * `other`, a trajectory that does not end at rest on the ground, so a kind
 * can be added without a new version of the file.
 */
export type TrajectoryEnd =
  | { readonly kind: "fixed-site" }
  | {
      readonly kind: "droneship";
      readonly uncertaintyRadiusM?: number;
      readonly basis: string;
    }
  | { readonly kind: "other" };

/** The kinds of end that are at rest on the ground. */
export function endsAtRest(end: TrajectoryEnd | undefined): boolean {
  return end?.kind === "fixed-site" || end?.kind === "droneship";
}

/**
 * A named moment on the mission clock, tied to the vehicles it concerns. A
 * vehicle's events have distinct names, so a phase can refer to one by name.
 * An event may concern a vehicle that has no trajectory, such as a payload
 * batch at its deployment.
 */
export interface MissionEvent {
  readonly name: string;
  readonly missionClockSeconds: number;
  readonly vehicleIds: readonly string[];
}

/**
 * The bodies a mission's files may place: natural objects the view can be
 * centered on that are not vehicles, such as the Moon (the glossary's
 * Body). The set is open: a reader leaves out a body it does not know.
 */
export const BODY_IDS = ["moon"] as const;

export type BodyId = (typeof BODY_IDS)[number];

/** A body's position and velocity at one mission-clock time. */
export interface BodyPoint {
  readonly missionClockSeconds: number;
  readonly positionM: Vector3;
  readonly velocityMPerS: Vector3;
}

/**
 * Where a body is over a stretch of the mission clock: its center, from
 * Earth's center, in the `earth-centered-inertial` frame, at points in
 * strictly increasing time, at least two, between which it follows the
 * same cubic Hermite rule as a trajectory's phase. A body is not a
 * vehicle, so its path is not a trajectory and its positions carry no
 * label: they come from an ephemeris of the body, not from measurements
 * of a vehicle.
 */
export interface BodyPath {
  readonly bodyId: BodyId;
  readonly points: readonly BodyPoint[];
}

/** The bodies a mission's trajectory file places, with what turns them. */
export interface MissionBodies {
  /**
   * The inertial frame's axes, Earth's x, y and z at the mission's T-zero,
   * as unit vectors in the ICRF: what turns a body's orientation, which is
   * given against the stars, into the inertial frame, as the 3D view turns
   * the Moon's.
   */
  readonly inertialAxesInIcrf: readonly [x: Vector3, y: Vector3, z: Vector3];
  /** Each body once, in no order that matters. */
  readonly paths: readonly BodyPath[];
}

/** One mission's trajectories and events: what a trajectory file holds. */
export interface MissionTrajectories {
  readonly events: readonly MissionEvent[];
  readonly trajectories: readonly Trajectory[];
  /**
   * Present only where the mission's files place a body, as Artemis I's and
   * II's place the Moon for the view centered on it.
   */
  readonly bodies?: MissionBodies;
}
