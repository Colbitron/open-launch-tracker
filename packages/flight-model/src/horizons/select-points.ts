import { distance } from "../geometry/vector";
import { interpolatedState } from "../trajectory/interpolation";
import type { TrajectoryPoint } from "../trajectory/trajectory";
import { pointAsWritten } from "../trajectory-file/serialize";

/**
 * How far the site's interpolation may stray, as published, from a Horizons
 * state that is left out of a published trajectory. Ten meters is far below
 * anything the 3D view can show of a spacecraft thousands of kilometers out,
 * keeps the speed the text view shows within 0.14 m/s of Horizons' near
 * Earth, and costs little: Roman's ephemeris to 2027-01-17 publishes 336
 * points, 25 kB, where 100 m would publish 186
 * (packages/flight-model/README.md, "Which states to publish").
 */
export const PUBLISHED_EPHEMERIS_TOLERANCE_M = 10;

/**
 * The points of an ephemeris to publish: as few as keep the site's
 * interpolation, as published, within `toleranceM` of every point left out.
 * For each gap it tries, it rounds the two points either side as the
 * trajectory file will hold them (`pointAsWritten`), runs the cubic Hermite
 * curve through them as the site will (`interpolatedState`), and measures the
 * curve against each point between at that point's own time, as given. A gap
 * between two neighbors leaves nothing out, so the tolerance can always be
 * met. The points are an inertial phase's, in strictly increasing time, as
 * `inertialPointsFromHorizons` gives them, and it refuses any other order;
 * the first and last are always kept. The points it returns are the given
 * ones, unrounded; the serializer rounds them as checked.
 *
 * From each point kept it keeps the farthest later point whose curve passes
 * within the tolerance of every point between, found by doubling and then
 * halving the stride. The search assumes a point that fails has no farther
 * point that passes, which holds where the miss grows with the gap, as it
 * does along an orbit; where it does not, as around a jump in the ephemeris,
 * it keeps more points than it needs, never fewer.
 *
 * The tolerance holds against the points given, not between them: how far the
 * curve may stray between two of the table's own states is the table's
 * spacing's to answer (packages/flight-model/README.md, "Which states to
 * publish").
 */
export function selectPublishedPoints(
  points: readonly TrajectoryPoint[],
  { toleranceM }: { readonly toleranceM: number },
): TrajectoryPoint[] {
  if (!(toleranceM >= 0) || !Number.isFinite(toleranceM)) {
    throw new RangeError("The tolerance must be a finite length, at least 0.");
  }
  for (let index = 1; index < points.length; index += 1) {
    const before = points[index - 1]?.missionClockSeconds ?? NaN;
    const after = points[index]?.missionClockSeconds ?? NaN;
    if (!(after > before)) {
      throw new RangeError(
        `The points' times must strictly increase; point ${String(index)} does not.`,
      );
    }
  }
  const first = points[0];
  if (first === undefined) return [];
  const written = points.map(pointAsWritten);

  const passes = (from: number, to: number): boolean => {
    const before = written[from];
    const after = written[to];
    if (before === undefined || after === undefined) return false;
    for (let index = from + 1; index < to; index += 1) {
      const point = points[index];
      if (point === undefined) return false;
      const state = interpolatedState(before, after, point.missionClockSeconds);
      // Written so that a miss that is not a number fails.
      if (!(distance(state.positionM, point.positionM) <= toleranceM))
        return false;
    }
    return true;
  };

  const kept: TrajectoryPoint[] = [first];
  const last = points.length - 1;
  let from = 0;
  while (from < last) {
    // Double the stride while the curve passes, then halve back.
    let passing = from + 1;
    let stride = 1;
    while (passing + stride <= last && passes(from, passing + stride)) {
      passing += stride;
      stride *= 2;
    }
    let failing = Math.min(passing + stride, last + 1);
    while (failing - passing > 1) {
      const middle = Math.floor((passing + failing) / 2);
      if (passes(from, middle)) passing = middle;
      else failing = middle;
    }
    const point = points[passing];
    if (point === undefined) break;
    kept.push(point);
    from = passing;
  }
  return kept;
}
