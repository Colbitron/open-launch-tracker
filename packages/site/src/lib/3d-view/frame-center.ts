// A view center that is a point with a frame of its own: the Sun-Earth L2
// point, in the Sun-Earth rotating frame, for Roman (docs/spec/3d-view.md,
// "View centers"); and the Moon, which the camera follows with the paths
// drawn relative to Earth, for Artemis I and II, one more `FrameCenter`. And
// how a path far from Earth is drawn with Earth or a vehicle as the center:
// each point in the frame its own distance from Earth calls for, over the
// turning Earth near it and among the stars far from it (`planFarPath`).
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

/** The inertial frame's own axes. */
const INERTIAL_AXES: InertialFrame["axes"] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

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
   * Whether the paths are drawn in the inertial frame itself, about
   * Earth's center, rather than about the frame's origin in its axes, as
   * about the Moon (`moonCenter`): the very lines of a path far from Earth
   * (`FarPath`'s `inertial`).
   */
  readonly drawnAboutEarth?: boolean;
}

/**
 * The frame a path is drawn in at a mission-clock time: the frame then, or
 * the inertial frame where the paths are drawn about Earth
 * (`drawnAboutEarth`).
 */
export function drawingFrameAt(
  frame: PathFrame,
  missionClockSeconds: number,
): InertialFrame {
  return frame.drawnAboutEarth === true
    ? { originM: [0, 0, 0], axes: INERTIAL_AXES }
    : frame.inertialFrameAt(missionClockSeconds);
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

/**
 * How far a drawn line far from Earth may stray from the library's curve
 * between two of its vertices: 5 m, as near Earth (mission-drawing.ts,
 * `LINE_TOLERANCE_M`). With a vehicle far out as the center the camera
 * comes as near as 500 m to it, so its marker is never seen off its line.
 */
export const FAR_LINE_TOLERANCE_M = 5;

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
 * Paths are drawn about Earth's center in the inertial frame
 * (`drawnAboutEarth`), as far from Earth in the Earth and vehicle views: a
 * free return is the figure eight it flew among the stars, and the Moon
 * moves along its orbit into its tight end.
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
 * The hours the Moon's orbit line about a moment runs between: one
 * sidereal month centered on it, kept within the path's span, which runs
 * half a month and a little more either side of the mission, by sliding
 * the month along it, or shorter where the span is. Both NaN where the
 * path is placed nowhere at the moment. Cheap: the line itself is sampled
 * only when these change (`moonOrbitLine`).
 */
export function moonOrbitHours(
  moon: BodyPath,
  missionClockSeconds: number,
): { firstHour: number; lastHour: number } {
  const { startMissionClockSeconds: start, endMissionClockSeconds: end } =
    bodySpan(moon);
  if (missionClockSeconds < start || missionClockSeconds > end) {
    return { firstHour: Number.NaN, lastHour: Number.NaN };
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
  return {
    firstHour: Math.ceil(from / ORBIT_LINE_STEP_SECONDS),
    lastHour: Math.floor(to / ORBIT_LINE_STEP_SECONDS),
  };
}

/**
 * The Moon's orbit line over the hours `moonOrbitHours` gives: the Moon's
 * positions in the inertial frame at each of them. Over a month the path
 * all but closes, so it reads as the orbit the Moon moves along. Between
 * two points an hour apart the line lies within 5 km of the path.
 */
export function moonOrbitLine(
  moon: BodyPath,
  { firstHour, lastHour }: { firstHour: number; lastHour: number },
): Vector3[] {
  const positionsM: Vector3[] = [];
  for (let hour = firstHour; hour <= lastHour; hour += 1) {
    const state = sampleBody(moon, hour * ORBIT_LINE_STEP_SECONDS);
    if (state !== undefined) positionsM.push(state.positionM);
  }
  return positionsM;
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
 * From this distance from Earth's center a point of a path far from Earth
 * starts to be drawn in the frame that does not turn with Earth, and from
 * `BLEND_TO_M` it is drawn in it alone: a band 20,000 km wide about
 * `FAR_FROM_EARTH_M`, in which a point is drawn between its place over the
 * turning Earth and its place in that frame by its own distance
 * (`blendWeight`), so the line runs on through the band with no seam.
 */
export const BLEND_FROM_M = 9e7;
export const BLEND_TO_M = 1.1e8;

/**
 * How much of a point's place in the frame that does not turn with Earth
 * it is drawn at, by its distance from Earth's center: 0 nearer than
 * `BLEND_FROM_M`, 1 beyond `BLEND_TO_M`, and between them the quintic
 * smoothstep, whose rate and its change are both nothing at either end: the
 * line meets the parts on either side without a bend, and where the two
 * frames are far apart it turns back to the vehicle's own heading gently,
 * not in a tight hook at the band's edge.
 */
export function blendWeight(fromEarthM: number): number {
  const share = (fromEarthM - BLEND_FROM_M) / (BLEND_TO_M - BLEND_FROM_M);
  if (share <= 0) return 0;
  if (share >= 1) return 1;
  return share * share * share * (share * (6 * share - 15) + 10);
}

/**
 * Where a point of a path far from Earth is drawn, in the Earth-fixed
 * frame the globe is drawn in: from its Earth-fixed position at its own
 * mission-clock time, as the moment on show places it. Near Earth it is
 * that position, over the turning Earth, as every launch's lines; beyond
 * the band it is its place in the inertial frame, its Earth-fixed position
 * turned back by Earth's turn since, so it lies still among the stars; in
 * the band, turned its `blendWeight`'s share of the way from the one to
 * the other along the great circle between them (`turnedPartWay`), so it
 * stays at its own distance from Earth however far the two frames have
 * turned apart, and moves on smoothly as they turn on. Its place depends
 * only on its own distance, never on where the vehicle is now, so no point
 * moves as the vehicle crosses the band; and at the moment on show itself
 * the two places are one, so the vehicle's marker is always on its line.
 */
export function drawnPlaceAt(
  earthFixedPositionM: Vector3,
  pointSeconds: number,
  missionClockSeconds: number,
): Vector3 {
  return turnedPartWay(
    earthFixedPositionM,
    blendWeight(Math.hypot(...earthFixedPositionM)),
    earthRotationAngleRad(pointSeconds) -
      earthRotationAngleRad(missionClockSeconds),
  );
}

/**
 * A point's Earth-fixed position turned a share of the way to its place
 * among the stars, which is it turned about Earth's axis by `turnRad`:
 * along the great circle between the two directions, at its own distance.
 * Along the great circle, not about Earth's axis, so the line never winds
 * round Earth however many turns the two frames are apart, and passes over
 * a pole where they face opposite ways. Only a point on the equator at an
 * exact half turn has no one great circle, and is turned about the axis.
 */
function turnedPartWay(
  earthFixedM: Vector3,
  share: number,
  turnRad: number,
): Vector3 {
  if (share <= 0) return earthFixedM;
  const far = turnedAboutZ(earthFixedM, turnRad);
  if (share >= 1) return far;
  const radiusM = Math.hypot(...earthFixedM);
  if (!(radiusM > 0)) return earthFixedM;
  const cos = Math.min(
    1,
    Math.max(
      -1,
      (earthFixedM[0] * far[0] +
        earthFixedM[1] * far[1] +
        earthFixedM[2] * far[2]) /
        (radiusM * radiusM),
    ),
  );
  const apartRad = Math.acos(cos);
  const sin = Math.sin(apartRad);
  if (apartRad < 1e-12) return earthFixedM;
  if (sin < 1e-9) return turnedAboutZ(earthFixedM, share * turnRad);
  const from = Math.sin((1 - share) * apartRad) / sin;
  const to = Math.sin(share * apartRad) / sin;
  return [
    from * earthFixedM[0] + to * far[0],
    from * earthFixedM[1] + to * far[1],
    from * earthFixedM[2] + to * far[2],
  ];
}

/**
 * A line of a path far from Earth that lies in the band (`BLEND_FROM_M`),
 * drawn anew as the moment on show changes (`blendedLineAt`). Its `line`
 * has the vertices in the inertial frame; it is measured again as drawn.
 */
export interface BlendedLine {
  readonly line: DrawnLine;
  /** The x, y and z of each vertex in the Earth-fixed frame at its own time. */
  readonly earthFixedPositionsM: Float64Array;
  /** Each vertex's `blendWeight`. */
  readonly weights: Float64Array;
}

/**
 * A path far from Earth, planned once (`planFarPath`), each line naming
 * its vehicle as 0: whole in the inertial frame, as the Moon view draws
 * it; and in three kinds of piece, as Earth and vehicle views draw it,
 * each point in the frame its own distance from Earth calls for
 * (`drawnPlaceAt`), the pieces meeting at shared vertices.
 */
export interface FarPath {
  /** The whole path, in the inertial frame. */
  readonly inertial: readonly DrawnLine[];
  /** The pieces nearer than the band, in the Earth-fixed frame. */
  readonly near: readonly DrawnLine[];
  /** The pieces beyond the band, in the inertial frame. */
  readonly far: readonly DrawnLine[];
  /** The pieces in the band. */
  readonly between: readonly BlendedLine[];
}

/**
 * The most a vertex's blend weight may differ from the next one's: across
 * the band a line has 32 vertices at least, so the line between the two
 * frames bends smoothly however far apart they have turned.
 */
const MOST_WEIGHT_STEP = 1 / 32;

/** A vertex of a path far from Earth, in both frames. */
interface FarVertex {
  readonly seconds: number;
  readonly inertialM: Vector3;
  readonly earthFixedM: Vector3;
  readonly weight: number;
  readonly label: LineLabel;
}

/**
 * The most vertices in one line in the band, which is made again as the
 * moment on show changes: only the lines near the camera need be, so a
 * crossing is cut into several.
 */
const MOST_VERTICES_BETWEEN = 128;

/**
 * Cuts vertices into runs, each a line: a new one where the label changes,
 * at `MOST_VERTICES` (`MOST_VERTICES_BETWEEN` in the band), and where
 * `kindOf` a span differs from the span before it. A label changes only at
 * a point, so a vertex is labeled as the span that ends at it.
 */
function runsOf(
  vertices: readonly FarVertex[],
  kindOf: (from: FarVertex, to: FarVertex) => string = () => "",
): { kind: string; run: FarVertex[] }[] {
  const runs: { kind: string; run: FarVertex[] }[] = [];
  let run: FarVertex[] = [];
  let kind = "";
  for (const vertex of vertices) {
    const previous = run.at(-1);
    if (previous === undefined) {
      run.push(vertex);
      continue;
    }
    const spanKind = kindOf(previous, vertex);
    if (
      run.length >= 2 &&
      (!sameLineLabel(previous.label, vertex.label) ||
        run.length ===
          (kind === "between" ? MOST_VERTICES_BETWEEN : MOST_VERTICES) ||
        spanKind !== kind)
    ) {
      runs.push({ kind, run });
      run = [{ ...previous, label: vertex.label }];
    }
    kind = spanKind;
    run.push(vertex);
  }
  if (run.length >= 2) runs.push({ kind, run });
  return runs;
}

/**
 * A trajectory's path far from Earth, for `FarPath`: its vertices every
 * point of every phase and, between two, as many times in between as keep
 * the straight line from vertex to vertex within `FAR_LINE_TOLERANCE_M` of
 * the curve: in the Earth-fixed frame near Earth, in the inertial frame
 * far out, and in the band of the curve as drawn while the vehicle passes;
 * and across the band as many as keep each step of the blend weight within
 * `MOST_WEIGHT_STEP`. Planned a step at a time, each a span between two
 * points or one line, so that it can be done a slice at a time while the
 * page is idle (far-path-layer.ts).
 */
export function* farPathSteps(
  trajectory: Trajectory,
): Generator<undefined, FarPath, undefined> {
  const times = [
    ...new Set(
      trajectory.phases.flatMap(({ points }) =>
        points.map(({ missionClockSeconds }) => missionClockSeconds),
      ),
    ),
  ].sort((a, b) => a - b);
  const at = (seconds: number): FarVertex | undefined => {
    const sample = sampleTrajectory(trajectory, seconds);
    if (sample === undefined) return undefined;
    const earthFixedM = sample.earthFixed.positionM;
    return {
      seconds,
      inertialM: inertialFromEarthFixed(sample.earthFixed, seconds).positionM,
      earthFixedM,
      weight: blendWeight(Math.hypot(...earthFixedM)),
      label: { kind: sample.label.kind, approximate: sample.label.approximate },
    };
  };
  const vertices: FarVertex[] = [];
  const chordOff = (
    from: Vector3,
    to: Vector3,
    placed: Vector3,
    share: number,
  ) =>
    distanceM(
      [
        from[0] + (to[0] - from[0]) * share,
        from[1] + (to[1] - from[1]) * share,
        from[2] + (to[2] - from[2]) * share,
      ],
      placed,
    );
  const refine = (from: FarVertex, to: FarVertex, halvings: number) => {
    // Judged as the line is drawn as the vehicle passes: in the band a
    // point is then turned from its place over Earth by its weight's share
    // of Earth's turn, so the line bends as much as the frames' curves do
    // in that proportion.
    const strays =
      Math.abs(to.weight - from.weight) > MOST_WEIGHT_STEP ||
      [0.25, 0.5, 0.75].some((share) => {
        const placed = at(from.seconds + (to.seconds - from.seconds) * share);
        if (placed === undefined) return false;
        const { weight } = placed;
        const offM =
          (weight > 0
            ? weight *
              chordOff(from.inertialM, to.inertialM, placed.inertialM, share)
            : 0) +
          (weight < 1
            ? (1 - weight) *
              chordOff(
                from.earthFixedM,
                to.earthFixedM,
                placed.earthFixedM,
                share,
              )
            : 0);
        return offM > FAR_LINE_TOLERANCE_M;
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
  let last: FarVertex | undefined;
  for (const seconds of times) {
    const vertex = at(seconds);
    if (vertex === undefined) continue;
    if (last === undefined) vertices.push(vertex);
    else refine(last, vertex, 0);
    last = vertex;
    yield;
  }

  const lineOf = (
    run: readonly FarVertex[],
    positionOf: (vertex: FarVertex) => Vector3,
    startAlongM: number,
  ) =>
    drawnLine(
      run.map((vertex) => ({
        seconds: vertex.seconds,
        positionM: positionOf(vertex),
        label: vertex.label,
      })),
      startAlongM,
      0,
    );
  const inertial: DrawnLine[] = [];
  let alongM = 0;
  for (const { run } of runsOf(vertices)) {
    const line = lineOf(run, (vertex) => vertex.inertialM, alongM);
    inertial.push(line);
    alongM += line.lengthM;
    yield;
  }
  const near: DrawnLine[] = [];
  const far: DrawnLine[] = [];
  const between: BlendedLine[] = [];
  alongM = 0;
  const pieces = runsOf(vertices, (from, to) =>
    from.weight === 0 && to.weight === 0
      ? "near"
      : from.weight === 1 && to.weight === 1
        ? "far"
        : "between",
  );
  for (const { kind, run } of pieces) {
    const line = lineOf(
      run,
      (vertex) => (kind === "near" ? vertex.earthFixedM : vertex.inertialM),
      alongM,
    );
    alongM += line.lengthM;
    if (kind === "near") near.push(line);
    else if (kind === "far") far.push(line);
    else {
      between.push({
        line,
        earthFixedPositionsM: Float64Array.from(
          run.flatMap(({ earthFixedM }) => earthFixedM),
        ),
        weights: Float64Array.from(run.map(({ weight }) => weight)),
      });
    }
    yield;
  }
  return { inertial, near, far, between };
}

/** `farPathSteps` run to its end at once. */
export function planFarPath(trajectory: Trajectory): FarPath {
  const steps = farPathSteps(trajectory);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * The vertices of a line in the band as drawn at a mission-clock time, in
 * the Earth-fixed frame (`drawnPlaceAt`).
 */
export function blendedPositionsAt(
  { line, earthFixedPositionsM, weights }: BlendedLine,
  missionClockSeconds: number,
): Float64Array {
  const drawn = new Float64Array(earthFixedPositionsM.length);
  const nowRad = earthRotationAngleRad(missionClockSeconds);
  for (let index = 0; index < weights.length; index += 1) {
    drawn.set(
      turnedPartWay(
        [
          earthFixedPositionsM[3 * index] ?? 0,
          earthFixedPositionsM[3 * index + 1] ?? 0,
          earthFixedPositionsM[3 * index + 2] ?? 0,
        ],
        weights[index] ?? 0,
        earthRotationAngleRad(line.vertexSeconds[index] ?? 0) - nowRad,
      ),
      3 * index,
    );
  }
  return drawn;
}

/**
 * How far behind the moment on show a line in the band drawn for an
 * earlier one is, in pixels as the camera sees it: for each span between
 * two vertices, the most either end has moved since, over the camera's
 * distance from the span as drawn now, times `focalPx`, the canvas's
 * height in pixels over twice the tangent of half the field of view. Its
 * ends are among them, which it shares with the lines beside it, and the
 * spans nearest the camera count most, however close it comes.
 */
export function bandLagPx(
  drawnThenM: Float64Array,
  drawnNowM: Float64Array,
  cameraM: Vector3,
  focalPx: number,
  nearestM: number,
): number {
  const count = Math.min(drawnThenM.length, drawnNowM.length) / 3;
  const movedAt = (index: number) =>
    Math.hypot(
      (drawnNowM[3 * index] ?? 0) - (drawnThenM[3 * index] ?? 0),
      (drawnNowM[3 * index + 1] ?? 0) - (drawnThenM[3 * index + 1] ?? 0),
      (drawnNowM[3 * index + 2] ?? 0) - (drawnThenM[3 * index + 2] ?? 0),
    );
  let mostPx = 0;
  let movedBefore = movedAt(0);
  for (let index = 0; index < Math.max(count - 1, 1); index += 1) {
    const next = Math.min(index + 1, count - 1);
    const movedNext = movedAt(next);
    const movedM = Math.max(movedBefore, movedNext);
    movedBefore = movedNext;
    if (!(movedM > 0)) continue;
    // The camera's distance from the span, as drawn now.
    const from: Vector3 = [
      drawnNowM[3 * index] ?? 0,
      drawnNowM[3 * index + 1] ?? 0,
      drawnNowM[3 * index + 2] ?? 0,
    ];
    const along: Vector3 = [
      (drawnNowM[3 * next] ?? 0) - from[0],
      (drawnNowM[3 * next + 1] ?? 0) - from[1],
      (drawnNowM[3 * next + 2] ?? 0) - from[2],
    ];
    const toCamera: Vector3 = [
      cameraM[0] - from[0],
      cameraM[1] - from[1],
      cameraM[2] - from[2],
    ];
    const lengthSquared = along[0] ** 2 + along[1] ** 2 + along[2] ** 2;
    const share =
      lengthSquared > 0
        ? Math.min(
            1,
            Math.max(
              0,
              (toCamera[0] * along[0] +
                toCamera[1] * along[1] +
                toCamera[2] * along[2]) /
                lengthSquared,
            ),
          )
        : 0;
    const distanceM = Math.max(
      Math.hypot(
        toCamera[0] - share * along[0],
        toCamera[1] - share * along[1],
        toCamera[2] - share * along[2],
      ),
      nearestM,
    );
    mostPx = Math.max(mostPx, (movedM / distanceM) * focalPx);
  }
  return mostPx;
}

/**
 * How far apart round Earth two neighboring points of a line in the band
 * may be drawn: 2°, so the line between them stays within 0.02% of their
 * distance from Earth.
 */
const MOST_TURN_STEP_RAD = (2 * Math.PI) / 180;
/** The most points put between two vertices: half a turn's worth. */
const MOST_PARTS_BETWEEN = 90;
/**
 * How sharply a line in the band may turn at one of its points: 1°; where
 * it turns more, the spans on either side are cut into as many parts as
 * bring each turn to that, up to `MOST_PARTS_FOR_TURNS`.
 */
const MOST_TURN_RAD = Math.PI / 180;
const MOST_PARTS_FOR_TURNS = 8;

/**
 * A line in the band as drawn at a mission-clock time (`drawnPlaceAt`),
 * with points between vertices turned far apart, and its length measured
 * as drawn: the material places the flown part and the dashes, and tells
 * a corner from the line, by the meters along it.
 */
export function blendedLineAt(
  { line, earthFixedPositionsM, weights }: BlendedLine,
  missionClockSeconds: number,
): DrawnLine {
  const nowRad = earthRotationAngleRad(missionClockSeconds);
  const count = weights.length;
  const at = (index: number, share: number) => {
    const next = Math.min(index + 1, count - 1);
    const mix = (a: number, b: number) => a + (b - a) * share;
    const from = line.vertexSeconds[index] ?? 0;
    const seconds = mix(from, line.vertexSeconds[next] ?? from);
    const fixed: Vector3 = [0, 1, 2].map((axis) =>
      mix(
        earthFixedPositionsM[3 * index + axis] ?? 0,
        earthFixedPositionsM[3 * next + axis] ?? 0,
      ),
    ) as unknown as Vector3;
    return {
      seconds,
      // Its weight from its own distance, not mixed from its neighbors,
      // so that it changes smoothly through them: mixed, its rate would
      // change at each vertex, and the line would turn there.
      positionM: turnedPartWay(
        fixed,
        share === 0 ? (weights[index] ?? 0) : blendWeight(Math.hypot(...fixed)),
        earthRotationAngleRad(seconds) - nowRad,
      ),
    };
  };
  // Each point by where it lies among the vertices: a vertex's index, or
  // between two, the share of the way.
  const placeOf = (place: number) => {
    const index = Math.min(Math.floor(place), Math.max(count - 2, 0));
    return at(index, place - index);
  };
  const apartRad = (a: Vector3, b: Vector3) =>
    Math.acos(
      Math.min(
        1,
        Math.max(
          -1,
          (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) /
            (Math.hypot(...a) * Math.hypot(...b)),
        ),
      ),
    );
  // Where two neighbors are drawn far apart round Earth, points between
  // keep the line at their distance.
  let places: number[] = [];
  for (let index = 0; index < count; index += 1) {
    places.push(index);
    if (index + 1 >= count) break;
    const parts = Math.min(
      Math.ceil(
        apartRad(at(index, 0).positionM, at(index + 1, 0).positionM) /
          MOST_TURN_STEP_RAD,
      ),
      MOST_PARTS_BETWEEN,
    );
    for (let part = 1; part < parts; part += 1)
      places.push(index + part / parts);
  }
  // Where the line turns sharply at a point, as where the two frames are
  // far apart and it turns back to the vehicle's heading near the band's
  // edges, more points on either side, so it bends evenly.
  let points = places.map(placeOf);
  const turnRad = (index: number) => {
    const [a, b, c] = [points[index - 1], points[index], points[index + 1]];
    if (a === undefined || b === undefined || c === undefined) return 0;
    const into: Vector3 = [
      b.positionM[0] - a.positionM[0],
      b.positionM[1] - a.positionM[1],
      b.positionM[2] - a.positionM[2],
    ];
    const out: Vector3 = [
      c.positionM[0] - b.positionM[0],
      c.positionM[1] - b.positionM[1],
      c.positionM[2] - b.positionM[2],
    ];
    return Math.hypot(...into) > 0 && Math.hypot(...out) > 0
      ? apartRad(into, out)
      : 0;
  };
  const turns = points.map((_, index) => turnRad(index));
  const finer: number[] = [];
  places.forEach((place, index) => {
    finer.push(place);
    const next = places[index + 1];
    if (next === undefined) return;
    const parts = Math.min(
      Math.ceil(
        Math.max(turns[index] ?? 0, turns[index + 1] ?? 0) / MOST_TURN_RAD,
      ),
      MOST_PARTS_FOR_TURNS,
    );
    for (let part = 1; part < parts; part += 1) {
      finer.push(place + ((next - place) * part) / parts);
    }
  });
  if (finer.length > places.length) {
    places = finer;
    points = places.map(placeOf);
  }
  const seconds = points.map((point) => point.seconds);
  const positionsM = points.flatMap((point) => point.positionM);
  const vertices = seconds.length;
  const lengths = new Float64Array(vertices);
  for (let index = 1; index < vertices; index += 1) {
    lengths[index] =
      (lengths[index - 1] ?? 0) +
      Math.hypot(
        (positionsM[3 * index] ?? 0) - (positionsM[3 * index - 3] ?? 0),
        (positionsM[3 * index + 1] ?? 0) - (positionsM[3 * index - 2] ?? 0),
        (positionsM[3 * index + 2] ?? 0) - (positionsM[3 * index - 1] ?? 0),
      );
  }
  const lengthM = lengths[vertices - 1] ?? 0;
  return {
    ...line,
    vertexSeconds: Float64Array.from(seconds),
    vertexPositionsM: Float64Array.from(positionsM),
    vertexLengthShares: lengths.map((length) =>
      lengthM > 0 ? length / lengthM : 0,
    ),
    lengthM,
  };
}

/**
 * A path far from Earth as Earth and vehicle views draw it at a mission-
 * clock time, piece by piece in the Earth-fixed frame, in the order
 * `FarPath` holds them: near, far, then the band.
 */
export function farPathDrawnAt(
  path: FarPath,
  missionClockSeconds: number,
): { seconds: Float64Array; positionsM: Float64Array }[] {
  const turned = (line: DrawnLine) => {
    const turn = -earthRotationAngleRad(missionClockSeconds);
    const positionsM = new Float64Array(line.vertexPositionsM.length);
    for (let index = 0; index < line.vertexSeconds.length; index += 1) {
      const v: Vector3 = [
        line.vertexPositionsM[3 * index] ?? 0,
        line.vertexPositionsM[3 * index + 1] ?? 0,
        line.vertexPositionsM[3 * index + 2] ?? 0,
      ];
      positionsM.set(turnedAboutZ(v, turn), 3 * index);
    }
    return positionsM;
  };
  return [
    ...path.near.map((line) => ({
      seconds: line.vertexSeconds,
      positionsM: line.vertexPositionsM,
    })),
    ...path.far.map((line) => ({
      seconds: line.vertexSeconds,
      positionsM: turned(line),
    })),
    ...path.between.map((blended) => ({
      seconds: blended.line.vertexSeconds,
      positionsM: blendedPositionsAt(blended, missionClockSeconds),
    })),
  ];
}

/**
 * The paths of a mission's vehicles that go far from Earth, each planned
 * once (`farPathSteps`), a step at a time while the page is idle or the
 * rest at once when asked for: for Earth and vehicle views, and the Moon
 * view's paths, which are the same lines in the inertial frame, so the
 * costly sampling is done once for both and never holds up a frame.
 */
export interface FarPaths {
  /**
   * The vehicles that go far from Earth (`FAR_FROM_EARTH_M`) at any point,
   * in the order given.
   */
  readonly vehicleIds: readonly string[];
  /**
   * From when a vehicle's path is drawn point by point: its last point
   * before it first goes into the band. Until then it is a launch like any
   * other, drawn over the turning Earth.
   */
  readonly drawnFromSeconds: ReadonlyMap<string, number>;
  /**
   * Plans a step more of a vehicle's path (`farPathSteps`); says whether
   * it is planned.
   */
  readonly step: (vehicleId: string) => boolean;
  /**
   * A vehicle's path, the rest of it planned now if it is not yet;
   * undefined with none.
   */
  readonly pathOf: (vehicleId: string) => FarPath | undefined;
}

/** The distance of a phase's point from Earth's center. */
const fromEarthM = ({ positionM }: { readonly positionM: Vector3 }) =>
  Math.hypot(...positionM);

/** A mission's paths far from Earth, nothing of them planned yet. */
export function farPathsOf(
  trajectories: readonly Trajectory[],
  vehicleIds: readonly string[],
): FarPaths {
  const drawnFromSeconds = new Map<string, number>();
  for (const vehicleId of vehicleIds) {
    const points = trajectories
      .filter((trajectory) => trajectory.vehicleId === vehicleId)
      .flatMap(({ phases }) => phases.flatMap(({ points }) => points))
      .sort((a, b) => a.missionClockSeconds - b.missionClockSeconds);
    if (!points.some((point) => fromEarthM(point) > FAR_FROM_EARTH_M)) {
      continue;
    }
    const into = points.findIndex((point) => fromEarthM(point) > BLEND_FROM_M);
    const from = points[Math.max(into - 1, 0)];
    if (from !== undefined) {
      drawnFromSeconds.set(vehicleId, from.missionClockSeconds);
    }
  }
  /** Each vehicle's planning, as far as it has gone. */
  const planning = new Map<
    string,
    {
      steps: Generator<undefined, FarPath | undefined, undefined>;
      done: boolean;
      path: FarPath | undefined;
    }
  >();
  function* vehicleSteps(
    vehicleId: string,
  ): Generator<undefined, FarPath | undefined, undefined> {
    const paths: FarPath[] = [];
    for (const trajectory of trajectories) {
      if (trajectory.vehicleId === vehicleId) {
        paths.push(yield* farPathSteps(trajectory));
      }
    }
    return paths.length === 0
      ? undefined
      : {
          inertial: paths.flatMap(({ inertial }) => inertial),
          near: paths.flatMap(({ near }) => near),
          far: paths.flatMap(({ far }) => far),
          between: paths.flatMap(({ between }) => between),
        };
  }
  const step = (vehicleId: string) => {
    let state = planning.get(vehicleId);
    if (state === undefined) {
      state = { steps: vehicleSteps(vehicleId), done: false, path: undefined };
      planning.set(vehicleId, state);
    }
    if (!state.done) {
      const next = state.steps.next();
      if (next.done) {
        state.done = true;
        state.path = next.value;
      }
    }
    return state.done;
  };
  return {
    vehicleIds: vehicleIds.filter((vehicleId) =>
      drawnFromSeconds.has(vehicleId),
    ),
    drawnFromSeconds,
    step,
    pathOf(vehicleId) {
      while (!step(vehicleId));
      return planning.get(vehicleId)?.path;
    },
  };
}

/** A line as drawn for the vehicle at a place among those drawn. */
export function forVehicle<Line extends DrawnLine>(
  line: Line,
  vehicleIndex: number,
): Line {
  return { ...line, vehicles: [vehicleIndex] };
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
