// A view center that is a point with a frame of its own: the Sun-Earth L2
// point, in the Sun-Earth rotating frame, for Roman (docs/spec/3d-view.md,
// "View centers"); and the Moon, which the camera follows with the paths
// drawn relative to Earth, for Artemis I and II, one more `FrameCenter`. And the
// frame a path far from Earth is drawn in with Earth or a vehicle as the
// center: Earth-centered, and not turning with Earth (`EARTH_INERTIAL`).
//
// Everything here is decided without the 3D engine (docs/adr/0005). A
// trajectory drawn about such a center is turned into the center's own
// frame once, for every vertex at its own mission-clock time, so that it
// lies still in that frame: Roman's path about L2 is the loop the spec asks
// for, not a spiral wound round Earth once a day. The line is then drawn
// under one transform, the frame as it stands at the moment on show, which
// is all that changes as the mission clock runs (frame-center-layer.ts).
// This takes the place of CesiumJS's `PathGraphics.relativeTo`, which is
// experimental, and of an entity tracked with its INERTIAL setting: no
// entity, clock or date of CesiumJS's takes part.
//
// About the Moon the camera follows the Moon, and a path is drawn as in the
// far Earth and vehicle views: relative to Earth, in a frame that does not
// turn (`moonCenter`), so that Orion's free return is the figure eight it
// flew, with the Moon moving along its orbit into its tight end.
//
// The frames come from the flight-model library, in the inertial frame of
// the mission's T-zero, which the Earth-fixed frame the globe is drawn in
// turns away from by Earth's rotation since T-zero: `sunEarthL2Frame`, and
// for the Moon its published path (`sampleBody`), which covers the
// mission's span: outside it the Moon is placed nowhere.
import {
  bodySpan,
  earthMoonFrame,
  earthRotationAngleRad,
  inertialFromEarthFixed,
  MOON_MEAN_RADIUS_M,
  sampleBody,
  sampleTrajectory,
  sunEarthL2Frame,
} from "@open-launch-tracker/flight-model";
import type {
  BodyPath,
  MissionTrajectories,
  PositionLabel,
  Trajectory,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { FAR_FROM_EARTH_M } from "#lib/3d-view/camera-pose.js";
import type { CenterFrame } from "#lib/3d-view/camera-pose.js";
import type { DrawnLine, LineLabel } from "#lib/3d-view/mission-drawing.js";

/**
 * A frame of reference given in the inertial frame of a mission's T-zero:
 * its origin and its three axes, right-handed unit vectors.
 */
export interface InertialFrame {
  readonly originM: Vector3;
  readonly axes: readonly [x: Vector3, y: Vector3, z: Vector3];
}

/** The kinds of frame center, as `ViewCenter` names them. */
export type FrameCenterKind = "l2" | "moon";

/** A frame a trajectory's path is drawn in (`planFramePath`). */
export interface PathFrame {
  /**
   * The frame at a mission-clock time, in the inertial frame of T-zero. A
   * center placed only over a span, as the Moon is by its published path,
   * gives outside it the frame at the nearer end, where the camera rests
   * (`placedAt` says whether it is placed then), as a vehicle's camera
   * rests where its trajectory ends.
   */
  readonly inertialFrameAt: (missionClockSeconds: number) => InertialFrame;
  /** Whether the frame is placed at a mission-clock time: L2 always. */
  readonly placedAt: (missionClockSeconds: number) => boolean;
  /**
   * How far a drawn line may stray from the library's curve between two
   * of its vertices, in meters.
   */
  readonly toleranceM: number;
  /**
   * Whether the paths are drawn about Earth's center rather than the
   * frame's origin, in the frame's axes, as about the Moon (`moonCenter`).
   */
  readonly drawnAboutEarth?: boolean;
}

/**
 * The frame a path is drawn in at a mission-clock time: the frame then,
 * with its origin at Earth's center where the paths are drawn about it
 * (`drawnAboutEarth`).
 */
export function drawingFrameAt(
  frame: PathFrame,
  missionClockSeconds: number,
): InertialFrame {
  const at = frame.inertialFrameAt(missionClockSeconds);
  return frame.drawnAboutEarth === true
    ? { originM: [0, 0, 0], axes: at.axes }
    : at;
}

/**
 * A view center that is a point with a frame of its own. Its frame's third
 * axis is the camera's up, and the paths drawn about it lie in that frame.
 */
export interface FrameCenter extends PathFrame {
  readonly kind: FrameCenterKind;
  /** The mission's T-zero, as milliseconds since 1970 UTC. */
  readonly tZeroMs: number;
}

/** The inertial frame's own axes. */
const INERTIAL_AXES: InertialFrame["axes"] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/**
 * How far a drawn line far from Earth may stray from the library's curve
 * between two of its vertices: 5 m, as near Earth (mission-drawing.ts,
 * `LINE_TOLERANCE_M`). With a vehicle far out as the center the camera
 * comes as near as 500 m to it, so its marker is never seen off its line.
 */
export const FAR_LINE_TOLERANCE_M = 5;

/**
 * Earth-centered, and not turning with Earth: the inertial frame of
 * T-zero itself. A path far from Earth is drawn in it with Earth or a
 * vehicle as the view center (docs/spec/3d-view.md, "View centers"), so
 * that Orion's path to the Moon is the loop it flew among the stars, not
 * a coil wound round the turning Earth, and the Moon, drawn at its own
 * place, travels along its orbit to meet it.
 */
export const EARTH_INERTIAL: PathFrame = {
  inertialFrameAt: () => ({ originM: [0, 0, 0], axes: INERTIAL_AXES }),
  placedAt: () => true,
  toleranceM: FAR_LINE_TOLERANCE_M,
};

/**
 * The Sun-Earth L2 point, in the Sun-Earth rotating frame: x from Earth
 * directly away from the Sun, z toward the ecliptic's north pole, y the way
 * Earth goes round the Sun. Its distance from Earth is the library's,
 * computed, 1.48 to 1.53 million km over the year, "about 1.5 million km"
 * as the spec says (docs/spec/3d-view.md, "View centers").
 */
export function sunEarthL2Center(tZeroMs: number): FrameCenter {
  return {
    kind: "l2",
    tZeroMs,
    inertialFrameAt(missionClockSeconds) {
      const frame = sunEarthL2Frame({
        instantMs: tZeroMs + missionClockSeconds * 1000,
        tZeroMs,
      });
      return {
        originM: frame.originM,
        axes: [frame.xAxis, frame.yAxis, frame.zAxis],
      };
    },
    placedAt: () => true,
    toleranceM: FRAME_LINE_TOLERANCE_M,
  };
}

/** Whether a body's path is the Moon's. */
const isMoon = ({ bodyId }: { readonly bodyId: string }) => bodyId === "moon";

/** The Moon's published path in a mission's trajectories, if they place it. */
export function moonPathOf(
  trajectories: MissionTrajectories | undefined,
): BodyPath | undefined {
  return trajectories?.bodies?.paths.find(isMoon);
}

/** A mission-clock time brought within a body's span. */
function withinSpan(moon: BodyPath, missionClockSeconds: number): number {
  const { startMissionClockSeconds, endMissionClockSeconds } = bodySpan(moon);
  return Math.min(
    Math.max(missionClockSeconds, startMissionClockSeconds),
    endMissionClockSeconds,
  );
}

/**
 * The Moon, as the camera follows it: its origin the Moon's center, from
 * the Moon's published path; its axes fixed among the stars, those of the
 * Earth-Moon line and the Moon's orbit at the middle of the path's span
 * (the library's `earthMoonFrame` then): z toward the pole of the Moon's
 * orbit, which is the camera's up, x from Earth through the Moon then. It
 * is placed over the path's span, which runs a little more than half a
 * lunar month either side of the mission; past it the frame stays as it
 * stood at the span's end.
 *
 * Paths are drawn about Earth's center in its axes (`drawnAboutEarth`),
 * as in the far Earth and vehicle views: a free return is the figure eight
 * it flew among the stars, and the Moon moves along its orbit into its
 * tight end.
 */
export function moonCenter(moon: BodyPath, tZeroMs: number): FrameCenter {
  const { startMissionClockSeconds, endMissionClockSeconds } = bodySpan(moon);
  const middle = sampleBody(
    moon,
    (startMissionClockSeconds + endMissionClockSeconds) / 2,
  );
  if (middle === undefined) {
    throw new RangeError("The Moon's path holds no point.");
  }
  const fixed = earthMoonFrame(middle);
  const axes: InertialFrame["axes"] = [fixed.xAxis, fixed.yAxis, fixed.zAxis];
  return {
    kind: "moon",
    tZeroMs,
    inertialFrameAt(missionClockSeconds) {
      const state = sampleBody(moon, withinSpan(moon, missionClockSeconds));
      if (state === undefined) {
        throw new RangeError("The Moon's path holds no point.");
      }
      return { originM: state.positionM, axes };
    },
    placedAt: (missionClockSeconds) =>
      sampleBody(moon, missionClockSeconds) !== undefined,
    toleranceM: FAR_LINE_TOLERANCE_M,
    drawnAboutEarth: true,
  };
}

/** A sidereal month, the Moon's time round Earth among the stars, in seconds. */
export const SIDEREAL_MONTH_SECONDS = 27.321661 * 86_400;
/** The time between two points of the Moon's orbit line: an hour. */
const ORBIT_LINE_STEP_SECONDS = 3600;

/**
 * The Moon's orbit line about a moment: the Moon's path over one sidereal
 * month centered on it, in the inertial frame, as the mission-clock hours
 * it passes through and its positions then. Kept within the path's span,
 * which runs half a month and a little more either side of the mission, by
 * sliding the month along it, or shorter where the span is. Over a month
 * the path all but closes, so it reads as the orbit the Moon moves along.
 * Between two points an hour apart the line lies within 5 km of the path.
 * Empty where the path is placed nowhere at the moment.
 */
export function moonOrbitLine(
  moon: BodyPath,
  missionClockSeconds: number,
): { firstHour: number; lastHour: number; positionsM: Vector3[] } {
  const { startMissionClockSeconds: start, endMissionClockSeconds: end } =
    bodySpan(moon);
  if (missionClockSeconds < start || missionClockSeconds > end) {
    return { firstHour: Number.NaN, lastHour: Number.NaN, positionsM: [] };
  }
  let from = missionClockSeconds - SIDEREAL_MONTH_SECONDS / 2;
  let to = missionClockSeconds + SIDEREAL_MONTH_SECONDS / 2;
  if (from < start) {
    from = start;
    to = Math.min(end, start + SIDEREAL_MONTH_SECONDS);
  } else if (to > end) {
    to = end;
    from = Math.max(start, end - SIDEREAL_MONTH_SECONDS);
  }
  const firstHour = Math.ceil(from / ORBIT_LINE_STEP_SECONDS);
  const lastHour = Math.floor(to / ORBIT_LINE_STEP_SECONDS);
  const positionsM: Vector3[] = [];
  for (let hour = firstHour; hour <= lastHour; hour += 1) {
    const state = sampleBody(moon, hour * ORBIT_LINE_STEP_SECONDS);
    if (state !== undefined) positionsM.push(state.positionM);
  }
  return { firstHour, lastHour, positionsM };
}

/** A vector turned about the z axis, counterclockwise seen from +z. */
function turnedAboutZ(v: Vector3, angleRad: number): Vector3 {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return [cos * v[0] - sin * v[1], sin * v[0] + cos * v[1], v[2]];
}

/**
 * A frame given in the inertial frame, as it stands in the Earth-fixed
 * frame at a mission-clock time: turned back by as much as Earth has turned
 * since T-zero, as the library's `earthFixedFromInertial` turns a position.
 */
export function earthFixedFrameAt(
  frame: InertialFrame,
  missionClockSeconds: number,
): CenterFrame {
  const angleRad = -earthRotationAngleRad(missionClockSeconds);
  const [x, y, z] = frame.axes;
  return {
    originM: turnedAboutZ(frame.originM, angleRad),
    axes: [
      turnedAboutZ(x, angleRad),
      turnedAboutZ(y, angleRad),
      turnedAboutZ(z, angleRad),
    ],
  };
}

/** A position given in the inertial frame, in a frame's own coordinates. */
export function inFrame(frame: InertialFrame, positionM: Vector3): Vector3 {
  const offset: Vector3 = [
    positionM[0] - frame.originM[0],
    positionM[1] - frame.originM[1],
    positionM[2] - frame.originM[2],
  ];
  const along = (axis: Vector3) =>
    axis[0] * offset[0] + axis[1] * offset[1] + axis[2] * offset[2];
  return [along(frame.axes[0]), along(frame.axes[1]), along(frame.axes[2])];
}

/** A frame's own coordinates as a position in the frame it is given in. */
export function fromFrame(
  frame: { readonly originM: Vector3; readonly axes: CenterFrame["axes"] },
  local: Vector3,
): Vector3 {
  const [x, y, z] = frame.axes;
  return [
    frame.originM[0] + x[0] * local[0] + y[0] * local[1] + z[0] * local[2],
    frame.originM[1] + x[1] * local[0] + y[1] * local[1] + z[1] * local[2],
    frame.originM[2] + x[2] * local[0] + y[2] * local[1] + z[2] * local[2],
  ];
}

/**
 * How far a drawn line about L2 may stray from the library's curve
 * between two of its vertices: 1 km. With L2 as the center the
 * camera comes no nearer than 20,000 km (camera-pose.ts, `L2_LIMITS`),
 * from where a CSS pixel spans about 15 km.
 */
export const FRAME_LINE_TOLERANCE_M = 1000;

/** How many times a span between two points may be halved: into 1024 parts. */
const MOST_HALVINGS = 10;
/** The most vertices in one line, as for the lines about Earth. */
const MOST_VERTICES = 1024;

/** Where a trajectory is drawn at a mission-clock time, in a frame. */
function inCenterFrame(
  trajectory: Trajectory,
  frame: PathFrame,
  missionClockSeconds: number,
): { positionM: Vector3; label: PositionLabel } | undefined {
  // Nothing is drawn about a center where it is placed nowhere.
  if (!frame.placedAt(missionClockSeconds)) return undefined;
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) return undefined;
  const { positionM } = inertialFromEarthFixed(
    sample.earthFixed,
    missionClockSeconds,
  );
  return {
    positionM: inFrame(drawingFrameAt(frame, missionClockSeconds), positionM),
    label: sample.label,
  };
}

function distanceM(a: Vector3, b: Vector3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function sameLineLabel(a: LineLabel, b: LineLabel): boolean {
  return a.kind === b.kind && a.approximate === b.approximate;
}

/**
 * A trajectory's path in a frame: lines whose vertices are its positions
 * in the frame, each at its own mission-clock time, in meters, so that
 * drawn under the frame's transform at any moment they lie where the
 * vehicle was relative to where they are drawn about (`drawingFrameAt`)
 * when it was there.
 *
 * Vertices are every point of every phase and, between two, as many times
 * in between as keep the straight line from vertex to vertex within the
 * frame's tolerance of the curve, measured at each part's middle and
 * quarters, as the lines about Earth are (mission-drawing.ts). A new line
 * starts where the label changes and at `MOST_VERTICES`. `vehicleIndex` is
 * the vehicle's place among the vehicles drawn in the frame.
 */
export function planFramePath(
  trajectory: Trajectory,
  center: PathFrame,
  vehicleIndex: number,
  toleranceM = center.toleranceM,
): DrawnLine[] {
  const times = [
    ...new Set(
      trajectory.phases.flatMap(({ points }) =>
        points.map(({ missionClockSeconds }) => missionClockSeconds),
      ),
    ),
  ].sort((a, b) => a - b);
  const vertices: {
    seconds: number;
    positionM: Vector3;
    label: LineLabel;
  }[] = [];
  const at = (seconds: number) => {
    const placed = inCenterFrame(trajectory, center, seconds);
    if (placed === undefined) return undefined;
    return {
      seconds,
      positionM: placed.positionM,
      label: {
        kind: placed.label.kind,
        approximate: placed.label.approximate,
      },
    };
  };
  const refine = (
    from: NonNullable<ReturnType<typeof at>>,
    to: NonNullable<ReturnType<typeof at>>,
    halvings: number,
  ) => {
    const strays = [0.25, 0.5, 0.75].some((share) => {
      const seconds = from.seconds + (to.seconds - from.seconds) * share;
      const placed = at(seconds);
      if (placed === undefined) return false;
      const chord: Vector3 = [
        from.positionM[0] + (to.positionM[0] - from.positionM[0]) * share,
        from.positionM[1] + (to.positionM[1] - from.positionM[1]) * share,
        from.positionM[2] + (to.positionM[2] - from.positionM[2]) * share,
      ];
      return distanceM(chord, placed.positionM) > toleranceM;
    });
    if (strays && halvings < MOST_HALVINGS) {
      const middle = at((from.seconds + to.seconds) / 2);
      if (middle !== undefined) {
        refine(from, middle, halvings + 1);
        refine(middle, to, halvings + 1);
        return;
      }
    }
    vertices.push(to);
  };
  let last: NonNullable<ReturnType<typeof at>> | undefined;
  for (const seconds of times) {
    const vertex = at(seconds);
    if (vertex === undefined) continue;
    if (last === undefined) vertices.push(vertex);
    else refine(last, vertex, 0);
    last = vertex;
  }

  // Lines of one label, each at most MOST_VERTICES long, each starting
  // where the last ended. A label changes only at a point, so a vertex is
  // labeled as the span that ends at it.
  const lines: DrawnLine[] = [];
  let run: typeof vertices = [];
  let startAlongM = 0;
  const finish = () => {
    if (run.length >= 2) {
      const line = drawnLine(run, startAlongM, vehicleIndex);
      lines.push(line);
      startAlongM += line.lengthM;
    }
  };
  for (const vertex of vertices) {
    const previous = run.at(-1);
    if (
      previous !== undefined &&
      (!sameLineLabel(previous.label, vertex.label) ||
        run.length === MOST_VERTICES)
    ) {
      finish();
      run = [{ ...previous, label: vertex.label }];
    }
    run.push(vertex);
  }
  finish();
  return lines;
}

function drawnLine(
  run: readonly { seconds: number; positionM: Vector3; label: LineLabel }[],
  startAlongM: number,
  vehicleIndex: number,
): DrawnLine {
  const lengths = [0];
  for (let index = 1; index < run.length; index += 1) {
    const from = run[index - 1];
    const to = run[index];
    lengths.push(
      (lengths.at(-1) ?? 0) +
        (from && to ? distanceM(from.positionM, to.positionM) : 0),
    );
  }
  const lengthM = lengths.at(-1) ?? 0;
  return {
    label: run.at(-1)?.label ?? { kind: "Tracked", approximate: false },
    vertexSeconds: Float64Array.from(run.map(({ seconds }) => seconds)),
    vertexPositionsM: Float64Array.from(
      run.flatMap(({ positionM }) => positionM),
    ),
    vertexLengthShares: Float64Array.from(
      lengths.map((length) => (lengthM > 0 ? length / lengthM : 0)),
    ),
    lengthM,
    startAlongM,
    vehicles: [vehicleIndex],
  };
}

/**
 * The paths of a mission's vehicles that go far from Earth
 * (`FAR_FROM_EARTH_M`) at any point, drawn whole in the frame that does
 * not turn with Earth (`EARTH_INERTIAL`): each line names its vehicle by
 * its index in the `vehicleIds` returned, which keep the order given.
 */
export function planFarPaths(
  trajectories: readonly Trajectory[],
  vehicleIds: readonly string[],
): { vehicleIds: string[]; lines: DrawnLine[] } {
  const far = vehicleIds.filter((vehicleId) =>
    trajectories.some(
      (trajectory) =>
        trajectory.vehicleId === vehicleId &&
        trajectory.phases.some(({ points }) =>
          points.some(
            ({ positionM }) => Math.hypot(...positionM) > FAR_FROM_EARTH_M,
          ),
        ),
    ),
  );
  return {
    vehicleIds: far,
    lines: far.flatMap((vehicleId, index) =>
      trajectories
        .filter((trajectory) => trajectory.vehicleId === vehicleId)
        .flatMap((trajectory) =>
          planFramePath(trajectory, EARTH_INERTIAL, index),
        ),
    ),
  };
}

/**
 * How far along a line a mission-clock time is, counted in vertices as a
 * `MissionDrawingAt`'s places are: 0 before its first vertex, the last
 * index after its last, and in proportion between two by their times.
 */
export function verticesAt(
  { vertexSeconds }: Pick<DrawnLine, "vertexSeconds">,
  missionClockSeconds: number,
): number {
  const last = vertexSeconds.length - 1;
  if (last < 0) return 0;
  if (missionClockSeconds <= (vertexSeconds[0] ?? 0)) return 0;
  if (missionClockSeconds >= (vertexSeconds[last] ?? 0)) return last;
  let [low, high] = [0, last];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((vertexSeconds[middle] ?? 0) <= missionClockSeconds) low = middle;
    else high = middle;
  }
  const from = vertexSeconds[low] ?? 0;
  const to = vertexSeconds[high] ?? from;
  return low + (to > from ? (missionClockSeconds - from) / (to - from) : 0);
}

/** The distance traveled along a trajectory, sampled once for each one. */
const traveled = new WeakMap<
  Trajectory,
  { readonly seconds: Float64Array; readonly meters: Float64Array }
>();
/** How many parts each span between two points is cut into, to measure it. */
const PARTS_OF_A_SPAN = 8;

/**
 * The share of a trip made by a mission-clock time, the way NASA's "Where
 * Is Webb?" gives it: the distance traveled along the trajectory since its
 * start, in an Earth-centered frame that does not turn with Earth (the
 * inertial frame), over the distance traveled along it from its start to
 * the arrival. Undefined before the start or after the arrival, or with
 * no trajectory there: it shows only up to the arrival. It is shown only
 * once NASA states the arrival moment, in live and replay up to arrival;
 * until then there is no percent.
 */
export function tripShareAt(
  trajectory: Trajectory,
  arrivalSeconds: number,
  missionClockSeconds: number,
): number | undefined {
  let table = traveled.get(trajectory);
  if (table === undefined) {
    const times = [
      ...new Set(
        trajectory.phases.flatMap(({ points }) =>
          points.map(({ missionClockSeconds: at }) => at),
        ),
      ),
    ].sort((a, b) => a - b);
    const seconds: number[] = [];
    const meters: number[] = [];
    let last: Vector3 | undefined;
    let sum = 0;
    times.forEach((time, index) => {
      const next = times[index + 1];
      const parts = next === undefined ? 1 : PARTS_OF_A_SPAN;
      for (let part = 0; part < parts; part += 1) {
        const at =
          next === undefined ? time : time + ((next - time) * part) / parts;
        const sample = sampleTrajectory(trajectory, at);
        if (sample === undefined) continue;
        const { positionM } = inertialFromEarthFixed(sample.earthFixed, at);
        if (last !== undefined) sum += distanceM(last, positionM);
        last = positionM;
        seconds.push(at);
        meters.push(sum);
      }
    });
    table = {
      seconds: Float64Array.from(seconds),
      meters: Float64Array.from(meters),
    };
    traveled.set(trajectory, table);
  }
  const start = table.seconds[0];
  if (
    start === undefined ||
    missionClockSeconds < start ||
    missionClockSeconds > arrivalSeconds ||
    arrivalSeconds > (table.seconds.at(-1) ?? start)
  ) {
    return undefined;
  }
  const along = (at: number) => {
    const vertices = verticesAt({ vertexSeconds: table.seconds }, at);
    const before = Math.floor(vertices);
    const from = table.meters[before] ?? 0;
    const to = table.meters[before + 1] ?? from;
    return from + (to - from) * (vertices - before);
  };
  const whole = along(arrivalSeconds);
  return whole > 0 ? along(missionClockSeconds) / whole : undefined;
}

/**
 * Where a vehicle is from a frame center's origin, and from Earth's
 * center, at a mission-clock time, in meters: for the text view.
 */
export function distancesAt(
  trajectory: Trajectory,
  center: FrameCenter,
  missionClockSeconds: number,
): { fromCenterM: number; fromEarthM: number } | undefined {
  if (!center.placedAt(missionClockSeconds)) return undefined;
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) return undefined;
  const { positionM } = sample.earthFixed;
  const local = inFrame(
    center.inertialFrameAt(missionClockSeconds),
    inertialFromEarthFixed(sample.earthFixed, missionClockSeconds).positionM,
  );
  return {
    fromCenterM: Math.hypot(...local),
    fromEarthM: Math.hypot(...positionM),
  };
}

/**
 * Where a vehicle is from the Moon at a mission-clock time, for the text
 * view: its distance from the Moon's center, its height above the Moon's
 * surface, a sphere of the Moon's mean radius, as the 3D view draws it,
 * and its speed relative to the Moon's center, all from the vehicle's
 * trajectory and the Moon's published path, in the inertial frame.
 * Undefined where either places nothing.
 */
export function moonReadingsAt(
  trajectory: Trajectory,
  moon: BodyPath,
  missionClockSeconds: number,
):
  | {
      readonly fromCenterM: number;
      readonly aboveSurfaceM: number;
      readonly speedMPerS: number;
    }
  | undefined {
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  const body = sampleBody(moon, missionClockSeconds);
  if (sample === undefined || body === undefined) return undefined;
  const { positionM, velocityMPerS } = inertialFromEarthFixed(
    sample.earthFixed,
    missionClockSeconds,
  );
  const fromCenterM = distanceM(positionM, body.positionM);
  return {
    fromCenterM,
    aboveSurfaceM: fromCenterM - MOON_MEAN_RADIUS_M,
    speedMPerS: distanceM(velocityMPerS, body.velocityMPerS),
  };
}
