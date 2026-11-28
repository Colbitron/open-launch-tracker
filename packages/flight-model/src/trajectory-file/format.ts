// The published trajectory file, version 1. The package README documents it
// for readers without this code; change both together. A reader ignores
// keys it does not know, so adding a key keeps the version; any change that
// would make a version-1 reader misread a file, such as removing, renaming
// or redefining a key or a point column, raises it.

export const TRAJECTORY_FILE_FORMAT = "open-launch-tracker-trajectories";
export const TRAJECTORY_FILE_VERSION = 1;

/** What each number in a point's array is, in order. */
export const POINT_COLUMNS = [
  "missionClockSeconds",
  "xM",
  "yM",
  "zM",
  "vxMPerS",
  "vyMPerS",
  "vzMPerS",
  "label",
] as const;

/**
 * How finely the serializer rounds each kind of number, as decimal places.
 * A millisecond, a decimeter and a millimeter per second are far finer than
 * any Predicted or Tracked position is known, and keep the file small.
 */
export const DECIMAL_PLACES = {
  missionClockSeconds: 3,
  positionM: 1,
  velocityMPerS: 3,
} as const;

export interface LabelJson {
  readonly kind: "Predicted" | "Tracked";
  readonly approximate: boolean;
  /**
   * Tracked only, and then this or `asFlownSource`: an ISO 8601 UTC
   * date-time such as 2026-11-14T03:00:00.000Z.
   */
  readonly lastMeasurement?: string;
  /**
   * Tracked only, in place of `lastMeasurement`: who gave the as-flown data
   * the position comes from, such as "NASA".
   */
  readonly asFlownSource?: string;
}

export interface EventJson {
  readonly name: string;
  readonly missionClockSeconds: number;
  readonly vehicleIds: readonly string[];
}

/** Columns as in `POINT_COLUMNS`; the last is an index into `labels`. */
export type PointJson = readonly [
  missionClockSeconds: number,
  xM: number,
  yM: number,
  zM: number,
  vxMPerS: number,
  vyMPerS: number,
  vzMPerS: number,
  label: number,
];

export interface PhaseJson {
  readonly name: string;
  readonly frame: "earth-fixed" | "earth-centered-inertial";
  readonly startEvent?: string;
  readonly endEvent?: string;
  readonly points: readonly PointJson[];
}

/**
 * How a trajectory ends, where it is built to end at rest on the ground at
 * its planned end: `fixed-site`, or `droneship` with the typical position's
 * uncertainty (a radius, where one is known) and its basis ("published" or
 * "inferred"). Added on 2026-11-19 without a change of version: a reader
 * from before it ignores it. The kinds are an open set: a reader takes a
 * kind it does not know as a trajectory that does not end at rest.
 */
export type TrajectoryEndJson =
  | { readonly kind: "fixed-site" }
  | {
      readonly kind: "droneship";
      readonly uncertaintyRadiusM?: number;
      readonly basis: string;
    };

export interface TrajectoryJson {
  readonly vehicleId: string;
  /** Present only where the trajectory ends at rest on the ground at its planned end. */
  readonly end?: TrajectoryEndJson;
  readonly phases: readonly PhaseJson[];
}

/**
 * A body's point: the first seven columns of `POINT_COLUMNS`, time,
 * position and velocity in the inertial frame, with no label, since a
 * body's position is not a vehicle's.
 */
export type BodyPointJson = readonly [
  missionClockSeconds: number,
  xM: number,
  yM: number,
  zM: number,
  vxMPerS: number,
  vyMPerS: number,
  vzMPerS: number,
];

export interface BodyPathJson {
  /** One of `BODY_IDS`; a reader leaves out a body it does not know. */
  readonly bodyId: string;
  readonly points: readonly BodyPointJson[];
}

export interface BodiesJson {
  /** Earth's x, y and z axes at T-zero, as unit vectors in the ICRF. */
  readonly inertialAxesInIcrf: readonly [
    readonly number[],
    readonly number[],
    readonly number[],
  ];
  readonly paths: readonly BodyPathJson[];
}

export interface TrajectoryFileJson {
  readonly format: typeof TRAJECTORY_FILE_FORMAT;
  readonly version: typeof TRAJECTORY_FILE_VERSION;
  readonly pointColumns: typeof POINT_COLUMNS;
  readonly labels: readonly LabelJson[];
  readonly events: readonly EventJson[];
  readonly trajectories: readonly TrajectoryJson[];
  /**
   * Present only where the mission's files place a body, as Artemis I's
   * and II's place the Moon. Added on 2026-11-18 without a change of
   * version: a reader from before it ignores it, as it ignores every key
   * it does not know.
   */
  readonly bodies?: BodiesJson;
}
