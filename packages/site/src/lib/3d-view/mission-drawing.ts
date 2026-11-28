// What the 3D view draws for a mission, decided without the 3D engine: the
// lines that show each vehicle's trajectory, and for a mission-clock time
// the markers, which part of each line is drawn and how much of it is
// flown. Every position here is the flight-model library's Earth-fixed
// sample, so the 3D view and the text view cannot disagree and the engine
// stays replaceable (docs/adr/0005-cesiumjs-for-the-3d-view.md).
// mission-layer.ts hands the result to CesiumJS, which only draws it.
import {
  ACCEPTANCE_TOLERANCES,
  asFlownSourceOfLabel,
  assertWellFormed,
  lastMeasurementMsOfLabel,
  sampleTrajectory,
  trajectorySpan,
} from "@open-launch-tracker/flight-model";
import type {
  MissionTrajectories,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectorySample,
  Vector3,
} from "@open-launch-tracker/flight-model";
import {
  endsGiven,
  planVehiclePositions,
  vehiclePositionAt,
} from "#lib/mission/vehicle-position.js";
import type { ReportedLoss } from "#lib/mission/mission-to-show.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * How far a drawn line may stray from the library's curve between two of
 * its vertices. A line is straight between vertices and the curve is not,
 * so each span between two points of a phase is cut into enough parts to
 * stay within this; `refineSpan` says how, and where it gives up.
 */
export const LINE_TOLERANCE_M = 5;
/**
 * How a part of a span is judged. Between two points the library's curve
 * is a cubic in the phase's frame, and so is any part of it; measured at
 * the same times, its offset from the part's straight line is then
 * d(s) = s(1 − s)(a + b·s) for s from 0 to 1. Measured at the midpoint and
 * the quarter points, this never exceeds
 *   |d(½)| + 8 / (9√3) · |d(¾) − d(¼)|,
 * since s(1 − s) is at most ¼ and s(1 − s)|s − ½| at most 1 / (12√3), with
 * b = 32/3 · (d(¾) − d(¼)). For a part that bows evenly the bound is its
 * offset at the middle exactly; for one that crosses its chord it is the
 * difference between the quarter points that counts.
 *
 * That is exact for a phase in the Earth-fixed frame. A phase in the
 * inertial frame is drawn in the Earth-fixed frame too, where its cubic is
 * turned with Earth and is a cubic no longer. The three measures are still
 * taken on the curve that is drawn, so the bound leaves out only how far
 * that curve is from a cubic within one part. A part that passes is a few
 * seconds of the trajectory, over which Earth's turn is smooth enough for
 * a cubic to follow it far within the tolerance; mission-drawing.test.ts
 * measures the lines of an orbit against the library's curve.
 */
const CROSSING_WEIGHT = 8 / (9 * Math.sqrt(3));
/**
 * The most times a span is halved: at most 1024 parts. Each halving brings
 * a part four times closer to its curve, so a span still beyond the
 * tolerance after that must bow thousands of kilometers from its chord, far
 * beyond anything the acceptance bar lets through (an orbit with points
 * 120 s apart bows about 17 km). Such a span is drawn in its 1024 parts all
 * the same, and strays further than the tolerance between them.
 */
const MOST_HALVINGS = 10;
/**
 * The most vertices in one line. A long phase becomes several lines, each
 * short enough for a graphics card's 32-bit numbers to place the join
 * between flown and ahead to well within a vertex.
 */
const MOST_VERTICES = 1024;
/** A vehicle that has moved less than this between vertices is standing still. */
const STILL_M = 0.01;
/**
 * The library's own figure for "in the same place", so the view and the
 * acceptance bar agree on it.
 */
const SAME_PLACE_M = ACCEPTANCE_TOLERANCES.coincidenceM;

/**
 * How much of a trajectory is drawn around the moment on show, and how
 * strongly. A turn is 360° of the angle the vehicle sweeps about Earth's
 * center along its line as it is drawn, or of the distance it travels
 * where that is more (`vehicleTurns` says how).
 *
 * The part drawn is what the vehicle flew in its last quarter turn about
 * Earth and what it will fly in its next three quarters: one lap in all,
 * so that a vehicle in orbit has a line right round Earth, whichever side
 * of Earth is in view, and a trajectory is never drawn over itself however
 * many laps it makes. It is at full strength from an eighth of a turn
 * behind the vehicle to three eighths ahead of it, and fades evenly from
 * there to nothing at each end of the part drawn.
 *
 * The fade is what says that the trajectory goes on. The part drawn used
 * to be cut off, a quarter turn behind and half a turn ahead, and its cut
 * ends, cased like the end of a dash, read as the trajectory's own: an
 * orbit that seemed to go half way round Earth and stop over an ocean (seen
 * on Starship Flight 15). Now only a
 * trajectory's own start and end are cut. An end of the part drawn fades
 * to nothing, so it has no place to be mistaken for an arrival; and the
 * line is strongest about the vehicle, which is where to look for it.
 *
 * It also lets a whole lap be drawn. Over the turning Earth a lap does not
 * close: it ends west of where it began by as much as Earth turns
 * meanwhile, about 22° of longitude in a low orbit. Cut off, the two ends
 * of a whole lap lay side by side on the side of Earth away from the
 * vehicle and looked like a break in one line, which is why a quarter turn
 * was left undrawn. Faded, both are at nothing where they come near each
 * other.
 *
 * One that makes less than an eighth of a turn from end to end, as a
 * booster's does, is drawn whole and at full strength at every moment.
 * Whatever of a longer one lies near the vehicle is drawn as near things
 * are: a ship's ascent stays at full strength until the ship is an eighth
 * of the way round Earth, and is gone when it is a quarter of the way
 * round; its entry and landing come into view, faint, from three quarters
 * of a turn before the entry begins, and are at full strength from three
 * eighths.
 *
 * More lies ahead than behind because where a vehicle goes next is what a
 * viewer most wants. Measured in turns and not by the time, the rule needs
 * no figure for any one orbit: a low orbit's turn is some 90 minutes and a
 * high orbit's is many hours, and each is drawn as the same share of a
 * lap.
 *
 * Nothing is drawn that the vehicle does not fly. The line is the
 * trajectory itself, and stops where the trajectory does: on a ship's last
 * lap it runs into the deorbit burn, the entry and the landing and ends
 * there, and an upper stage whose trajectory ends at a deployment has no
 * line after it. No ring is drawn for "the orbit", which would be a path
 * carried on from where the vehicle is now, over ground it may never
 * cross.
 */
export const TURNS_BEHIND = 0.25;
export const TURNS_AHEAD = 0.75;
export const FULL_TURNS_BEHIND = 0.125;
export const FULL_TURNS_AHEAD = 0.375;

/** How the positions along a line are known. */
export interface LineLabel {
  readonly kind: PositionLabel["kind"];
  readonly approximate: boolean;
}

/**
 * One line: a stretch of a trajectory with one label, as vertices sampled
 * from the library in time order, each in the Earth-fixed frame at its own
 * mission-clock time. The line is where the vehicle is over the turning
 * Earth, whichever frame its phases are given in, so the trajectory is in
 * one piece through every change of frame and the vehicle's marker moves
 * along a line that does not move. Vehicles that have not yet separated
 * share one line while their positions are known in the same way.
 */
export interface DrawnLine {
  readonly label: LineLabel;
  /** The mission-clock time of each vertex, strictly increasing. */
  readonly vertexSeconds: Float64Array;
  /** The x, y and z of each vertex in meters, in the Earth-fixed frame. */
  readonly vertexPositionsM: Float64Array;
  /**
   * The share of the line's length that lies before each vertex, from 0 at
   * the first to 1 at the last, measured along the line as it is drawn.
   */
  readonly vertexLengthShares: Float64Array;
  /** The length of the line as it is drawn, in meters. */
  readonly lengthM: number;
  /**
   * How far along the drawn lines of its trajectory this line starts, in
   * meters. Dashes are laid out by it, so they run on from one line into
   * the next.
   */
  readonly startAlongM: number;
  /**
   * The vehicles whose trajectory the line draws, as indexes into the
   * drawing's vehicles: the one it was sampled from, and any that have not
   * yet separated from it where the line starts.
   */
  readonly vehicles: readonly number[];
}

/**
 * How far a vehicle has turned about Earth's center by each point of its
 * trajectory, in turns from its first point, never decreasing: the measure
 * of the part drawn around a moment (TURNS_BEHIND, TURNS_AHEAD).
 */
export interface VehicleTurns {
  /** The mission-clock time of each point, never decreasing. */
  readonly seconds: Float64Array;
  /** The turns made by each of those times. */
  readonly turns: Float64Array;
  /** The x, y and z of each point in meters, in the Earth-fixed frame. */
  readonly positionsM: Float64Array;
}

/**
 * How strongly a line is drawn along one end of the part drawn: its
 * strength, from 0, not drawn, to 1, at two places on the line counted in
 * vertices as the places in a `MissionDrawingAt` are, and in proportion
 * between them and beyond, never under 0 nor over 1. The two places are
 * the same where the strength is the same all along the line.
 */
export interface LineFade {
  readonly fromVertices: number;
  readonly toVertices: number;
  readonly fromStrength: number;
  readonly toStrength: number;
}

/** A line at full strength from end to end. */
const NO_FADE: LineFade = {
  fromVertices: 0,
  toVertices: 0,
  fromStrength: 1,
  toStrength: 1,
};

/** Everything about a mission's drawing that does not change with time. */
export interface MissionDrawing {
  /** The vehicles that have a trajectory, in the mission's order. */
  readonly vehicleIds: readonly string[];
  readonly lines: readonly DrawnLine[];
  /**
   * Where each vehicle is shown at any time, inside its trajectory's span
   * and outside it, by the rule the text view shares
   * (src/lib/mission/vehicle-position.ts).
   */
  readonly vehicles: readonly VehiclePositions[];
  /** How far each vehicle has turned about Earth, in the same order. */
  readonly vehicleTurns: readonly VehicleTurns[];
}

/**
 * A marker: where one vehicle is, or several that have not yet separated
 * and whose positions are known in the same way.
 */
export interface Marker {
  /** The vehicles at this position, in the mission's order. */
  readonly vehicleIds: readonly string[];
  readonly earthFixedPositionM: Vector3;
  /** How the position is known: the same for every vehicle here. */
  readonly label: PositionLabel;
}

/** What changes with the mission-clock time. */
export interface MissionDrawingAt {
  /** Where each vehicle is at the moment on show. */
  readonly markers: readonly Marker[];
  /**
   * Whether the moment on show is a preview: later than the live moment
   * given, so that no vehicle has yet been where its marker is.
   */
  readonly preview: boolean;
  /**
   * In a preview, where each vehicle is at the live moment; none
   * otherwise, when the markers at the moment on show are all there is.
   */
  readonly liveMarkers: readonly Marker[];
  /**
   * For each line, how far along it the flown part reaches, counted in
   * vertices: 0 when none of it is flown, the index of a vertex when the
   * vehicle is there, and the last index when all of it is flown. In a
   * preview it reaches the vehicle's place at the live moment and no
   * further: nothing after live is flown, however far ahead the moment on
   * show is.
   */
  readonly flownVertices: readonly number[];
  /**
   * For each line, the part of it that is drawn around the moment on show,
   * counted in vertices as `flownVertices` is: from the first number to
   * the second. The two are equal for a line none of which is drawn.
   */
  readonly drawnFromVertices: readonly number[];
  readonly drawnToVertices: readonly number[];
  /**
   * For each line, how the part drawn fades out towards its end behind the
   * vehicle and towards its end ahead of it (`LineFade`): the line is at
   * the lesser of the two strengths.
   */
  readonly fadeBehind: readonly LineFade[];
  readonly fadeAhead: readonly LineFade[];
  /**
   * For each line, in a preview, the flown part behind the vehicle's place
   * at the live moment that is drawn as well, TURNS_BEHIND long, in the
   * same count: it may lie apart from the part around the moment on show,
   * or run into it. The two are equal where there is none.
   */
  readonly liveFromVertices: readonly number[];
  readonly liveToVertices: readonly number[];
  /** For each line, how that part fades out towards its far end. */
  readonly liveFadeBehind: readonly LineFade[];
  /**
   * In a preview, the places on the globe that move as the live moment
   * does: each vehicle's place at the live moment and the far end of the
   * flown part drawn behind it, in the Earth-fixed frame, in the vehicles'
   * order. What draws them can tell from these whether a new live moment
   * would show.
   */
  readonly livePointsM: readonly Vector3[];
}

function distanceM(a: Vector3, b: Vector3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Earth's center. */
const ORIGIN: Vector3 = [0, 0, 0];

/**
 * Whether two positions are known in the same way: the same kind, the same
 * approximate mark and, for Tracked, the same last measurement or the same
 * source of as-flown data. Only such
 * vehicles share a marker or a line, so that what the drawing says of each
 * is what the text view will say of it.
 */
function sameLabel(a: PositionLabel, b: PositionLabel): boolean {
  if (a.kind === "Tracked") {
    return (
      b.kind === "Tracked" &&
      a.approximate === b.approximate &&
      lastMeasurementMsOfLabel(a) === lastMeasurementMsOfLabel(b) &&
      asFlownSourceOfLabel(a) === asFlownSourceOfLabel(b)
    );
  }
  return b.kind === "Predicted" && a.approximate === b.approximate;
}

function sampleInside(
  trajectory: Trajectory,
  missionClockSeconds: number,
): TrajectorySample {
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) {
    throw new RangeError(
      `Vehicle ${trajectory.vehicleId} has no position at ${String(missionClockSeconds)} s, inside its own span.`,
    );
  }
  return sample;
}

/** Every point time of a trajectory, in order. */
function pointTimes(trajectory: Trajectory): readonly number[] {
  return trajectory.phases.flatMap((phase) =>
    phase.points.map((point) => point.missionClockSeconds),
  );
}

/** The times of two ordered lists from a time on, in order, each once. */
function mergedTimes(
  one: readonly number[],
  other: readonly number[],
  fromSeconds: number,
): number[] {
  const merged: number[] = [];
  let [i, j] = [0, 0];
  while (i < one.length || j < other.length) {
    const a = one[i] ?? Number.POSITIVE_INFINITY;
    const b = other[j] ?? Number.POSITIVE_INFINITY;
    const time = Math.min(a, b);
    if (a === time) i += 1;
    if (b === time) j += 1;
    if (time >= fromSeconds && time !== merged.at(-1)) merged.push(time);
  }
  return merged;
}

/**
 * Until when a later vehicle's trajectory can be drawn as an earlier
 * one's, from the later one's start: the last of the two trajectories'
 * point times, and the times midway between them, at which the two are
 * still in the same place and known in the same way. A label changes only
 * at a point, so between those times it is the same as at the midway one.
 * Undefined if they differ from the start.
 */
function coincidesUntil(
  earlier: Trajectory,
  later: Trajectory,
  pointTimesOf: (trajectory: Trajectory) => readonly number[],
): number | undefined {
  const times = mergedTimes(
    pointTimesOf(earlier),
    pointTimesOf(later),
    trajectorySpan(later).startMissionClockSeconds,
  );
  let until: number | undefined;
  for (const [index, time] of times.entries()) {
    const previous = times[index - 1];
    const checked =
      previous === undefined ? [time] : [(previous + time) / 2, time];
    for (const seconds of checked) {
      const one = sampleTrajectory(earlier, seconds);
      const other = sampleTrajectory(later, seconds);
      if (
        one === undefined ||
        other === undefined ||
        distanceM(one.earthFixed.positionM, other.earthFixed.positionM) >
          SAME_PLACE_M ||
        !sameLabel(one.label, other.label)
      ) {
        return until;
      }
      until = seconds;
    }
  }
  return until;
}

/** A line as it is sampled, before it is given its place in the drawing. */
type SampledLine = Pick<
  DrawnLine,
  "label" | "vertexSeconds" | "vertexPositionsM"
>;

/** Collects the vertices of the lines drawn for one phase. */
class LineBuilder {
  readonly lines: SampledLine[] = [];
  private seconds: number[] = [];
  private positions: number[] = [];
  private label: LineLabel | undefined;
  private last: { seconds: number; positionM: Vector3 } | undefined;

  /** Whether no vertex has been added yet. */
  get empty(): boolean {
    return this.last === undefined;
  }

  /**
   * Adds the next vertex. A new line starts when the label changes, when a
   * line is full, and when the vehicle has not moved.
   */
  add(missionClockSeconds: number, positionM: Vector3, label: LineLabel) {
    const { last } = this;
    if (last !== undefined) {
      const changed =
        this.label?.kind !== label.kind ||
        this.label.approximate !== label.approximate;
      // A vehicle standing still draws nothing; its marker shows it. The
      // line ends where it stopped, and the next starts when it moves on.
      const still = distanceM(last.positionM, positionM) < STILL_M;
      if (changed || still || this.seconds.length === MOST_VERTICES) {
        this.finish();
        // The next line starts where this one ended.
        if (!still) this.push(last.seconds, last.positionM);
      }
    }
    this.label = label;
    this.push(missionClockSeconds, positionM);
    this.last = { seconds: missionClockSeconds, positionM };
  }

  /** Ends the line in progress. One vertex alone draws nothing. */
  finish() {
    if (this.label !== undefined && this.seconds.length >= 2) {
      this.lines.push({
        label: this.label,
        vertexSeconds: Float64Array.from(this.seconds),
        vertexPositionsM: Float64Array.from(this.positions),
      });
    }
    this.seconds = [];
    this.positions = [];
  }

  private push(missionClockSeconds: number, positionM: Vector3) {
    this.seconds.push(missionClockSeconds);
    this.positions.push(...positionM);
  }
}

/**
 * The lines of one phase from a mission-clock time on. `labelAt` gives the
 * label of the positions around a time strictly between two points.
 */
function phaseLines(
  vehicleId: string,
  phase: Phase,
  fromSeconds: number,
  labelAt: (missionClockSeconds: number) => LineLabel,
): readonly SampledLine[] {
  // The phase is sampled alone, so that the vertex at its end is its own
  // last point and not the first point of the phase that follows.
  const alone: Trajectory = { vehicleId, phases: [phase] };
  const positionAt = (missionClockSeconds: number): Vector3 =>
    sampleInside(alone, missionClockSeconds).earthFixed.positionM;

  const builder = new LineBuilder();
  let before: Vertex | undefined;
  phase.points.forEach((point, index) => {
    const next = phase.points[index + 1];
    if (next === undefined || next.missionClockSeconds <= fromSeconds) return;
    if (before === undefined) {
      const seconds = Math.max(point.missionClockSeconds, fromSeconds);
      before = { seconds, positionM: positionAt(seconds) };
    }
    const after: Vertex = {
      seconds: next.missionClockSeconds,
      positionM: positionAt(next.missionClockSeconds),
    };
    const label = labelAt((before.seconds + after.seconds) / 2);
    if (builder.empty) builder.add(before.seconds, before.positionM, label);
    refineSpan(before, after, positionAt, (vertex) => {
      builder.add(vertex.seconds, vertex.positionM, label);
    });
    builder.add(after.seconds, after.positionM, label);
    before = after;
  });
  builder.finish();
  return builder.lines;
}

interface Vertex {
  readonly seconds: number;
  readonly positionM: Vector3;
}

/** The point a share of the way along the chord from one vertex to another. */
function alongChord(from: Vertex, to: Vertex, share: number): Vector3 {
  const at = (axis: 0 | 1 | 2) =>
    from.positionM[axis] + (to.positionM[axis] - from.positionM[axis]) * share;
  return [at(0), at(1), at(2)];
}

/**
 * Adds the vertices strictly between two others that keep the straight
 * line through them within the tolerance of the library's curve. The span
 * is halved until each part is within it, measured at the part's midpoint
 * and quarter points, or has been halved MOST_HALVINGS times; the curve
 * may cross its chord, so the middle alone would not do. Vertices are
 * added in time order.
 */
function refineSpan(
  from: Vertex,
  to: Vertex,
  positionAt: (missionClockSeconds: number) => Vector3,
  addVertex: (vertex: Vertex) => void,
): void {
  const between = (start: Vertex, end: Vertex): Vertex => {
    const seconds = (start.seconds + end.seconds) / 2;
    return { seconds, positionM: positionAt(seconds) };
  };
  // A part from start to end, whose middle is already sampled.
  const refine = (
    start: Vertex,
    middle: Vertex,
    end: Vertex,
    halvings: number,
  ): void => {
    if (halvings === MOST_HALVINGS) return;
    const firstQuarter = between(start, middle);
    const thirdQuarter = between(middle, end);
    const offset = (vertex: Vertex, share: number): Vector3 => {
      const chord = alongChord(start, end, share);
      return [
        vertex.positionM[0] - chord[0],
        vertex.positionM[1] - chord[1],
        vertex.positionM[2] - chord[2],
      ];
    };
    const largestOffsetM =
      distanceM(offset(middle, 0.5), [0, 0, 0]) +
      CROSSING_WEIGHT *
        distanceM(offset(thirdQuarter, 0.75), offset(firstQuarter, 0.25));
    const within = largestOffsetM <= LINE_TOLERANCE_M;
    if (within) return;
    refine(start, firstQuarter, middle, halvings + 1);
    addVertex(middle);
    refine(middle, thirdQuarter, end, halvings + 1);
  };
  refine(from, between(from, to), to, 0);
}

/**
 * A sampled line with its lengths: how much of it lies before each vertex,
 * how long it is, and how far along its trajectory's lines it starts.
 */
function measured(
  line: SampledLine,
  startAlongM: number,
  vehicles: readonly number[],
): DrawnLine {
  const { vertexSeconds, vertexPositionsM } = line;
  const vertexAt = (vertex: number): Vector3 => [
    vertexPositionsM[3 * vertex] ?? Number.NaN,
    vertexPositionsM[3 * vertex + 1] ?? Number.NaN,
    vertexPositionsM[3 * vertex + 2] ?? Number.NaN,
  ];
  const vertexLengthShares = new Float64Array(vertexSeconds.length);
  let lengthM = 0;
  for (let vertex = 1; vertex < vertexSeconds.length; vertex += 1) {
    lengthM += distanceM(vertexAt(vertex - 1), vertexAt(vertex));
    vertexLengthShares[vertex] = lengthM;
  }
  // A line has two vertices or more and no two in one place, so it has a
  // length.
  for (let vertex = 1; vertex < vertexSeconds.length; vertex += 1) {
    vertexLengthShares[vertex] = (vertexLengthShares[vertex] ?? 0) / lengthM;
  }
  return { ...line, vertexLengthShares, lengthM, startAlongM, vehicles };
}

/** The angle between two positions as seen from Earth's center, in turns. */
function turnsBetween(a: Vector3, b: Vector3): number {
  const cross = Math.hypot(
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  );
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.atan2(cross, dot) / (2 * Math.PI);
}

/**
 * The turns a vehicle makes from one position to another near it, as
 * `vehicleTurns` measures them.
 */
function turnsOfStep(from: Vector3, to: Vector3): number {
  const radiusM = (distanceM(from, ORIGIN) + distanceM(to, ORIGIN)) / 2;
  return Math.max(
    turnsBetween(from, to),
    distanceM(from, to) / (2 * Math.PI * radiusM),
  );
}

/**
 * How far a vehicle has turned about Earth's center by each of its
 * trajectory's points, in the Earth-fixed frame the lines are drawn in:
 * from each point to the next, the angle between them or, if more, the
 * distance between them as a share of a circle round Earth's center as far
 * out as they are, added up. Points are close enough together (the
 * acceptance bar sees to it) for the angle between two to be the angle
 * swept between them.
 *
 * Along a coast the vehicle flies across Earth's center, and the two
 * measures agree to within two parts in ten thousand on Starship Flight
 * 15's coasts.
 * Where it climbs or comes down nearly straight, as at a landing, it
 * sweeps almost no angle, and by the angle alone the ends of the part drawn
 * would leap along the rest of the trajectory while it moved: 16 km in half
 * a second at the end of a ship's landing. By the distance they move about
 * as far as the vehicle does, in proportion to how far each is from
 * Earth's center (`turnsMadeAt` says how far the vehicle has come between
 * two points).
 */
function vehicleTurns(
  trajectory: Trajectory,
  pointSeconds: readonly number[],
): VehicleTurns {
  const turns = new Float64Array(pointSeconds.length);
  const positionsM = new Float64Array(3 * pointSeconds.length);
  let before: Vector3 | undefined;
  let made = 0;
  pointSeconds.forEach((seconds, index) => {
    const { positionM } = sampleInside(trajectory, seconds).earthFixed;
    positionsM.set(positionM, 3 * index);
    if (before !== undefined) made += turnsOfStep(before, positionM);
    turns[index] = made;
    before = positionM;
  });
  return { seconds: Float64Array.from(pointSeconds), turns, positionsM };
}

/**
 * Whether the line of any of a mission's trajectories ever fades: one
 * makes turns enough for an end of the part drawn to lie short of its own
 * start or end at some moment. The key says what a fading line means only
 * where there can be one. The trajectories must be well formed.
 *
 * The part drawn reaches TURNS_BEHIND back from the vehicle and TURNS_AHEAD
 * on, and the vehicle is somewhere from its trajectory's start to its end,
 * so that happens on a trajectory of more turns than the shorter of the
 * two. One of fewer turns is drawn to its own start and end at every
 * moment, cut off there, although it may be faint near them.
 */
export function someLineFades(mission: MissionTrajectories): boolean {
  const reach = Math.min(TURNS_BEHIND, TURNS_AHEAD);
  return mission.trajectories.some(
    (trajectory) =>
      (vehicleTurns(trajectory, pointTimes(trajectory)).turns.at(-1) ?? 0) >
      reach,
  );
}

/**
 * Plans the drawing of a mission's trajectories: everything that does not
 * depend on the mission-clock time. It samples every trajectory, so call it
 * once for a mission and keep the result. Throws a
 * `MalformedTrajectoriesError` for trajectories that are not well formed.
 *
 * `losses` are the vehicles reported lost: from its loss on, a vehicle has
 * no marker, by the rule the text view shares (vehicle-position.ts). Its
 * line stays, flown to its end, which is where it was lost.
 */
export function planMissionDrawing(
  mission: MissionTrajectories,
  losses: readonly ReportedLoss[] = [],
): MissionDrawing {
  assertWellFormed(mission);
  const fromEnd = endsGiven(mission);
  const vehicles = mission.trajectories.map((trajectory) =>
    planVehiclePositions(
      trajectory,
      losses.find(({ vehicleId }) => vehicleId === trajectory.vehicleId),
      fromEnd,
    ),
  );

  // sharedUntil[later][earlier]: until when the later vehicle's trajectory
  // coincides with the earlier one's, known in the same way. The earlier
  // vehicle's lines stand for both until then, so a stretch they share is
  // drawn once, and with the label each of them has there.
  const times = new Map(
    vehicles.map(({ trajectory }) => [trajectory, pointTimes(trajectory)]),
  );
  const pointTimesOf = (trajectory: Trajectory) => times.get(trajectory) ?? [];
  const sharedUntil = vehicles.map((later, index) =>
    vehicles
      .slice(0, index)
      .map((earlier) =>
        coincidesUntil(earlier.trajectory, later.trajectory, pointTimesOf),
      ),
  );

  const lines: DrawnLine[] = [];
  vehicles.forEach(({ trajectory }, index) => {
    const ownFromSeconds = Math.max(
      Number.NEGATIVE_INFINITY,
      ...(sharedUntil[index] ?? []).filter((until) => until !== undefined),
    );
    const labelAt = (missionClockSeconds: number): LineLabel =>
      sampleInside(trajectory, missionClockSeconds).label;
    // A line stands for a later vehicle too, where it starts before that
    // vehicle separates from this one.
    const standsFor = (line: SampledLine): number[] => [
      index,
      ...vehicles.flatMap((_, later) => {
        const until = sharedUntil[later]?.[index];
        return until !== undefined && (line.vertexSeconds[0] ?? 0) < until
          ? [later]
          : [];
      }),
    ];

    let alongM = 0;
    for (const phase of trajectory.phases) {
      const sampledLines = phaseLines(
        trajectory.vehicleId,
        phase,
        ownFromSeconds,
        labelAt,
      );
      for (const sampledLine of sampledLines) {
        const line = measured(sampledLine, alongM, standsFor(sampledLine));
        alongM += line.lengthM;
        lines.push(line);
      }
    }
  });

  return {
    vehicleIds: vehicles.map(({ trajectory }) => trajectory.vehicleId),
    lines,
    vehicles,
    vehicleTurns: vehicles.map(({ trajectory }) =>
      vehicleTurns(trajectory, pointTimesOf(trajectory)),
    ),
  };
}

function markersAt(
  vehicles: readonly VehiclePositions[],
  missionClockSeconds: number,
): readonly Marker[] {
  const markers: {
    vehicleIds: string[];
    earthFixedPositionM: Vector3;
    label: PositionLabel;
  }[] = [];
  // The marker's position and label are its first vehicle's.
  for (const vehicle of vehicles) {
    const position = vehiclePositionAt(vehicle, missionClockSeconds);
    // No position, before the start of a trajectory that starts in
    // space, past the end of one or once reported lost: no marker. A marker
    // left at a lost vehicle's last point would say that it came to rest
    // there, as if it had landed.
    if (
      position.state === "past-end" ||
      position.state === "lost" ||
      position.state === "before-start"
    ) {
      continue;
    }
    const { sample } = position;
    const { positionM } = sample.earthFixed;
    // Vehicles in the same place, as before they separate, share a marker
    // if their positions are known in the same way; otherwise each has its
    // own, so that the marker says of each what the text view will.
    const shared = markers.find(
      (marker) =>
        distanceM(marker.earthFixedPositionM, positionM) <= SAME_PLACE_M &&
        sameLabel(marker.label, sample.label),
    );
    if (shared === undefined) {
      markers.push({
        vehicleIds: [vehicle.trajectory.vehicleId],
        earthFixedPositionM: positionM,
        label: sample.label,
      });
    } else {
      shared.vehicleIds.push(vehicle.trajectory.vehicleId);
    }
  }
  return markers;
}

/**
 * The value a table gives at a place between its entries, where `at` lists
 * the places in order and `values` what belongs to each: the nearest end's
 * value outside the table, and inside it the value as far between two
 * entries as the place is between theirs. Of entries at one place, the
 * last counts.
 */
function interpolated(
  at: Float64Array,
  values: Float64Array,
  place: number,
): number {
  const last = at.length - 1;
  if (place <= (at[0] ?? Number.NaN)) return values[0] ?? Number.NaN;
  if (place >= (at[last] ?? Number.NaN)) return values[last] ?? Number.NaN;
  const low = lastAtOrBefore(at, place);
  const high = low + 1;
  const before = at[low] ?? Number.NaN;
  const after = at[high] ?? Number.NaN;
  const from = values[low] ?? Number.NaN;
  const to = values[high] ?? Number.NaN;
  return from + ((to - from) * (place - before)) / (after - before);
}

/**
 * The index of the last of a table's places that is at or before a place
 * strictly between its first and its last.
 */
function lastAtOrBefore(at: Float64Array, place: number): number {
  let low = 0;
  let high = at.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((at[middle] ?? Number.NaN) <= place) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * How many turns a vehicle has made by a time (`vehicleTurns`). Between two
 * points it has made as large a share of the turns between them as it has
 * come of the way from one to the other, by the same measure: its turns
 * from the first as a share of its turns from the first and to the second.
 * So the turns grow as the vehicle moves, and not merely as the time
 * passes, which would make them grow at the vehicle's mean speed between
 * the two points while it was setting off from a standstill or coming to
 * one. Along a circle at an even speed, as on a coast, the two agree.
 */
function turnsMadeAt(
  { seconds, turns, positionsM }: VehicleTurns,
  trajectory: Trajectory,
  missionClockSeconds: number,
): number {
  const last = seconds.length - 1;
  if (missionClockSeconds <= (seconds[0] ?? Number.NaN)) {
    return turns[0] ?? Number.NaN;
  }
  if (missionClockSeconds >= (seconds[last] ?? Number.NaN)) {
    return turns[last] ?? Number.NaN;
  }
  const before = lastAtOrBefore(seconds, missionClockSeconds);
  const pointAt = (index: number): Vector3 => [
    positionsM[3 * index] ?? Number.NaN,
    positionsM[3 * index + 1] ?? Number.NaN,
    positionsM[3 * index + 2] ?? Number.NaN,
  ];
  const { positionM } = sampleInside(
    trajectory,
    missionClockSeconds,
  ).earthFixed;
  const come = turnsOfStep(pointAt(before), positionM);
  const going = turnsOfStep(positionM, pointAt(before + 1));
  const share = come + going > 0 ? come / (come + going) : 0;
  const from = turns[before] ?? Number.NaN;
  const to = turns[before + 1] ?? Number.NaN;
  return from + (to - from) * share;
}

/**
 * The stretch of a vehicle's trajectory that is drawn around a time, and
 * how strongly: see `reachAt`.
 */
interface Reach {
  /** Where the part drawn begins and ends, as mission-clock times. */
  readonly fromSeconds: number;
  readonly toSeconds: number;
  /** Where it is at full strength, from the one time to the other. */
  readonly fullFromSeconds: number;
  readonly fullToSeconds: number;
  /**
   * How strong the line is at a time for being behind the vehicle, and for
   * being ahead of it, each from 0 to 1.
   */
  readonly strengthBehind: (seconds: number) => number;
  readonly strengthAhead: (seconds: number) => number;
}

/**
 * The stretch of a vehicle's trajectory that is drawn around a time: from
 * TURNS_BEHIND before where the vehicle is to TURNS_AHEAD after it, and no
 * further than the trajectory's ends; at full strength from
 * FULL_TURNS_BEHIND before it to FULL_TURNS_AHEAD after it, and fading
 * evenly, by the turns, from there to nothing where the part drawn ends. A
 * time outside the trajectory's span counts as the nearest end, and no
 * time at all as the start: a vehicle with no position is shown its way
 * from where it will start.
 *
 * The strength at a time between two of the trajectory's points is taken
 * as if the vehicle made its turns between them at an even rate. That is
 * the table the ends of the part drawn are read from, so the strength is
 * nothing exactly where the part drawn ends, wherever the trajectory
 * itself goes on; where the trajectory ends first, the line stops there at
 * whatever strength it has.
 */
function reachAt(
  vehicleTurns: VehicleTurns,
  trajectory: Trajectory,
  missionClockSeconds: number | undefined,
): Reach {
  const { seconds, turns } = vehicleTurns;
  const made = turnsMadeAt(
    vehicleTurns,
    trajectory,
    missionClockSeconds ?? Number.NEGATIVE_INFINITY,
  );
  const timeAt = (turnsFromVehicle: number) =>
    interpolated(turns, seconds, made + turnsFromVehicle);
  const turnsAt = (at: number) => interpolated(seconds, turns, at) - made;
  return {
    fromSeconds: timeAt(-TURNS_BEHIND),
    toSeconds: timeAt(TURNS_AHEAD),
    fullFromSeconds: timeAt(-FULL_TURNS_BEHIND),
    fullToSeconds: timeAt(FULL_TURNS_AHEAD),
    strengthBehind: (at) =>
      (turnsAt(at) + TURNS_BEHIND) / (TURNS_BEHIND - FULL_TURNS_BEHIND),
    strengthAhead: (at) =>
      (TURNS_AHEAD - turnsAt(at)) / (TURNS_AHEAD - FULL_TURNS_AHEAD),
  };
}

/**
 * The share of a line's length that lies before a place on it counted in
 * vertices, as the places in a `MissionDrawingAt` are.
 */
export function lengthShareAt(
  { vertexLengthShares }: DrawnLine,
  vertices: number,
): number {
  const before = Math.min(
    Math.max(Math.floor(vertices), 0),
    vertexLengthShares.length - 1,
  );
  const from = vertexLengthShares[before] ?? Number.NaN;
  const to = vertexLengthShares[before + 1] ?? from;
  return from + (to - from) * (vertices - before);
}

/** How far along a line a time is, in vertices: the flown part's reach. */
function flownVerticesAt(
  { vertexSeconds }: DrawnLine,
  missionClockSeconds: number,
): number {
  let low = 0;
  let high = vertexSeconds.length - 1;
  if (missionClockSeconds <= (vertexSeconds[low] ?? Number.NaN)) return low;
  if (missionClockSeconds >= (vertexSeconds[high] ?? Number.NaN)) return high;
  // The last vertex at or before the time.
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((vertexSeconds[middle] ?? Number.NaN) <= missionClockSeconds) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const before = vertexSeconds[low] ?? Number.NaN;
  const after = vertexSeconds[high] ?? Number.NaN;
  return low + (missionClockSeconds - before) / (after - before);
}

/**
 * What to draw of a mission at a mission-clock time. With no time, or one
 * that is not a finite number, no vehicle has a position: there are no
 * markers, nothing is flown, and each trajectory is drawn from its start as
 * far as TURNS_AHEAD.
 *
 * `liveClockSeconds` is the live moment on the mission clock, for a mission
 * being viewed in preview. Where the moment on show is later than it, the
 * drawing is a preview's: each vehicle has a second marker where it is at
 * the live moment, the flown part of each trajectory reaches that place
 * and no further, and the flown part behind it is drawn, TURNS_BEHIND
 * long, beside the part around the moment on show. So what a vehicle has
 * flown is told from what the plan gives next whichever of the two the
 * camera is looking at. Without it, or where the moment on show is not
 * later than it, nothing here differs from a drawing with no live moment.
 */
export function missionDrawingAt(
  drawing: MissionDrawing,
  missionClockSeconds: number | undefined,
  liveClockSeconds?: number,
): MissionDrawingAt {
  const seconds =
    missionClockSeconds !== undefined && Number.isFinite(missionClockSeconds)
      ? missionClockSeconds
      : undefined;
  const live =
    seconds !== undefined &&
    liveClockSeconds !== undefined &&
    Number.isFinite(liveClockSeconds) &&
    liveClockSeconds < seconds
      ? liveClockSeconds
      : undefined;
  const reaches = drawing.vehicles.map(({ trajectory }, vehicle) => {
    const turns = drawing.vehicleTurns[vehicle];
    return turns && reachAt(turns, trajectory, seconds);
  });
  // The flown part behind each vehicle's place at the live moment: none
  // for a vehicle whose trajectory has not started by then. It ends at
  // that place, at full strength.
  const liveReaches = drawing.vehicles.map(({ trajectory }, vehicle) => {
    const turns = drawing.vehicleTurns[vehicle];
    if (live === undefined || turns === undefined) return undefined;
    const reach = reachAt(turns, trajectory, live);
    const { endMissionClockSeconds } = trajectorySpan(trajectory);
    const toSeconds = Math.min(live, endMissionClockSeconds);
    return toSeconds > reach.fromSeconds
      ? { ...reach, toSeconds, fullToSeconds: toSeconds }
      : undefined;
  });
  // A line is drawn where any of the vehicles it stands for is within
  // reach of it.
  const drawnBy = (line: DrawnLine, reach: readonly (Reach | undefined)[]) => {
    let fromSeconds = Number.POSITIVE_INFINITY;
    let toSeconds = Number.NEGATIVE_INFINITY;
    for (const vehicle of line.vehicles) {
      const span = reach[vehicle];
      if (span === undefined) continue;
      fromSeconds = Math.min(fromSeconds, span.fromSeconds);
      toSeconds = Math.max(toSeconds, span.toSeconds);
    }
    const from = flownVerticesAt(line, fromSeconds);
    return [from, Math.max(from, flownVerticesAt(line, toSeconds))] as const;
  };
  // How a line fades towards one end of the part drawn: as it does for the
  // vehicle it is strongest for, of those it stands for. The strength is
  // worked out at the places on this line where it stops changing, or at
  // the line's own ends where those lie beyond them; so two lines that
  // meet have the same strength where they meet.
  const fadeBy = (
    line: DrawnLine,
    reach: readonly (Reach | undefined)[],
    end: "behind" | "ahead",
  ): LineFade => {
    const first = line.vertexSeconds[0] ?? Number.NaN;
    const last = line.vertexSeconds.at(-1) ?? Number.NaN;
    const within = (at: number) => Math.min(Math.max(at, first), last);
    const strength = (value: number) => Math.min(Math.max(value, 0), 1);
    let strongest: LineFade | undefined;
    for (const vehicle of line.vehicles) {
      const span = reach[vehicle];
      if (span === undefined) continue;
      const [fromSeconds, toSeconds, strengthAt] =
        end === "behind"
          ? [span.fromSeconds, span.fullFromSeconds, span.strengthBehind]
          : [span.fullToSeconds, span.toSeconds, span.strengthAhead];
      const fade: LineFade = {
        fromVertices: flownVerticesAt(line, fromSeconds),
        toVertices: flownVerticesAt(line, toSeconds),
        fromStrength: strength(strengthAt(within(fromSeconds))),
        toStrength: strength(strengthAt(within(toSeconds))),
      };
      if (
        strongest === undefined ||
        fade.fromStrength + fade.toStrength >
          strongest.fromStrength + strongest.toStrength
      ) {
        strongest = fade;
      }
    }
    return strongest ?? NO_FADE;
  };
  const isDrawn = (part: readonly [number, number] | undefined) =>
    part !== undefined && part[1] > part[0];
  const drawn = drawing.lines.map((line) => drawnBy(line, reaches));
  const liveDrawn = drawing.lines.map((line) => drawnBy(line, liveReaches));
  const flownTo = live ?? seconds;
  return {
    markers: seconds === undefined ? [] : markersAt(drawing.vehicles, seconds),
    preview: live !== undefined,
    liveMarkers: live === undefined ? [] : markersAt(drawing.vehicles, live),
    flownVertices: drawing.lines.map((line) =>
      flownTo === undefined ? 0 : flownVerticesAt(line, flownTo),
    ),
    drawnFromVertices: drawn.map(([from]) => from),
    drawnToVertices: drawn.map(([, to]) => to),
    // Worked out only for the lines of which something is drawn.
    fadeBehind: drawing.lines.map((line, index) =>
      isDrawn(drawn[index]) ? fadeBy(line, reaches, "behind") : NO_FADE,
    ),
    fadeAhead: drawing.lines.map((line, index) =>
      isDrawn(drawn[index]) ? fadeBy(line, reaches, "ahead") : NO_FADE,
    ),
    liveFromVertices: liveDrawn.map(([from]) => from),
    liveToVertices: liveDrawn.map(([, to]) => to),
    liveFadeBehind: drawing.lines.map((line, index) =>
      isDrawn(liveDrawn[index]) ? fadeBy(line, liveReaches, "behind") : NO_FADE,
    ),
    livePointsM: drawing.vehicles.flatMap(({ trajectory }, vehicle) => {
      const span = liveReaches[vehicle];
      return span === undefined
        ? []
        : [span.fromSeconds, span.toSeconds].map(
            (at) => sampleInside(trajectory, at).earthFixed.positionM,
          );
    }),
  };
}
