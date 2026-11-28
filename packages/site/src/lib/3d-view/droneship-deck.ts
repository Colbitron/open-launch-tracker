// Where and when a droneship's deck is drawn under a booster whose
// trajectory ends on one (its `end`, vehicle-position.ts, `onDroneship`).
// The deck is not a vehicle: it has no marker, no label and no row, and a
// click on it picks nothing; only the booster's row says it is there
// (docs/spec/3d-view.md, "Vehicles and imagery", "Droneships"). It is
// drawn in true proportion, mid gray, with nothing of its own, from 60
// seconds before the landing to the end of the replay.
//
// Far out it fades as the camera pulls back, and with the whole Earth in
// view it is not drawn; up close nothing changes. Drawn to its
// booster's scale, larger than life far out, it was a slab from about
// Florida to Bermuda there. While it shows, a faint circle on the sea
// around it says how far from it the booster may be (`UncertaintyCircle`).
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { sampleTrajectory } from "@open-launch-tracker/flight-model";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * How long before its booster's landing, the end of its trajectory, the
 * deck is drawn: a minute.
 */
export const DECK_BEFORE_LANDING_SECONDS = 60;

/**
 * How far the camera may be from the deck with it drawn whole, and from how
 * far it is not drawn: the project's numbers. Whole at the ordinary close
 * views, 25 and 200 km, and as far as 1,000 km; gone from 4,000 km, far
 * nearer than the page's view of the whole Earth, which on Starlink Group
 * 10-42 has the camera about 26,000 km from the deck at 1440 by 900 and
 * 25,000 on a phone. Between, it fades evenly in the logarithm of the
 * distance, smoothed at both ends, as the size of models shrinks evenly
 * with distance.
 */
export const DECK_WHOLE_WITHIN_M = 1_000_000;
export const DECK_GONE_FROM_M = 4_000_000;

/**
 * How much of the deck is drawn with the camera `awayM` from it, from 1,
 * whole, to 0, not drawn. Depends on the camera alone, never on the frame
 * before.
 */
export function deckShare(awayM: number): number {
  if (!(awayM > DECK_WHOLE_WITHIN_M)) return 1;
  if (awayM >= DECK_GONE_FROM_M) return 0;
  const t =
    Math.log(awayM / DECK_WHOLE_WITHIN_M) /
    Math.log(DECK_GONE_FROM_M / DECK_WHOLE_WITHIN_M);
  return 1 - t * t * (3 - 2 * t);
}

/**
 * The circle of the landing's uncertainty, drawn on the sea around the deck
 * while the deck shows: a fill alone, with no ring or mark at its middle,
 * so that it reads as an area the booster is somewhere in, not a target.
 * White at this alpha while the whole circle fits in the canvas's height,
 * faint against the night sea and still seen there: the project's choice,
 * from pictures.
 */
export const UNCERTAINTY_FILL_ALPHA = 0.09;
/**
 * Up close the circle is far larger than the canvas and its edge out of
 * view, so its fill would only tint the whole sea: from once the canvas's
 * height across to four times it, its alpha eases to this share of the
 * above, a trace, the project's choice.
 */
const UNCERTAINTY_CLOSE_SHARE = 0.25;
const UNCERTAINTY_CLOSE_FROM = 1;
const UNCERTAINTY_CLOSE_TO = 4;

/**
 * The circle's alpha: drawn `diameterPx` across in a canvas `viewHeightPx`
 * tall, and as much as the deck is drawn (deckShare), whose fade it shares
 * far out, being drawn only while the deck shows.
 */
export function uncertaintyAlpha(
  diameterPx: number,
  viewHeightPx: number,
  share: number,
): number {
  const across = diameterPx / Math.max(viewHeightPx, 1);
  const t =
    across <= UNCERTAINTY_CLOSE_FROM
      ? 0
      : across >= UNCERTAINTY_CLOSE_TO
        ? 1
        : Math.log(across / UNCERTAINTY_CLOSE_FROM) /
          Math.log(UNCERTAINTY_CLOSE_TO / UNCERTAINTY_CLOSE_FROM);
  const close = 1 - (1 - UNCERTAINTY_CLOSE_SHARE) * t * t * (3 - 2 * t);
  return UNCERTAINTY_FILL_ALPHA * close * share;
}

/** Where a deck lies and which way. */
export interface DeckPlace {
  /** The middle of the deck's top, in the Earth-fixed frame, in meters. */
  readonly deckM: Vector3;
  /** The landing point under it, the trajectory's last, in the same frame. */
  readonly landingM: Vector3;
  /** Along its length, toward the bow: level, the way the booster came. */
  readonly bow: Vector3;
  /** Straight up from the ground there. */
  readonly up: Vector3;
}

const length = (v: Vector3) => Math.hypot(v[0], v[1], v[2]);
const scaled = (v: Vector3, by: number): Vector3 => [
  v[0] * by,
  v[1] * by,
  v[2] * by,
];
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The WGS 84 ellipsoid's normal at a point: straight up from the ground. */
function upAt(positionM: Vector3): Vector3 {
  const a2 = 6_378_137 ** 2;
  const b2 = 6_356_752.314_245_179 ** 2;
  const normal: Vector3 = [
    positionM[0] / a2,
    positionM[1] / a2,
    positionM[2] / b2,
  ];
  return scaled(normal, 1 / length(normal));
}

/**
 * Whether a booster's deck is drawn at a mission-clock time: where its
 * trajectory ends on a droneship, from DECK_BEFORE_LANDING_SECONDS before
 * its end on.
 */
export function deckShownAt(
  positions: VehiclePositions,
  missionClockSeconds: number,
): boolean {
  return (
    positions.onDroneship &&
    missionClockSeconds >=
      positions.span.endMissionClockSeconds - DECK_BEFORE_LANDING_SECONDS
  );
}

/**
 * Where a booster's deck lies: at the trajectory's last point, which the
 * flight model lands on the mission record's typical droneship position,
 * as approximate as that point is marked; raised `liftM`, a pixel's worth
 * where it is drawn, so that the deck and the sea under it are not drawn
 * into each other; and its length along the way the booster flies over the
 * ground when the deck is first drawn, the project's choice. None for a
 * booster whose trajectory does not end on a droneship.
 */
export function deckPlace(
  positions: VehiclePositions,
  liftM: number,
): DeckPlace | undefined {
  const { afterEnd, span, trajectory } = positions;
  if (!positions.onDroneship || afterEnd === undefined) return undefined;
  const landingM = afterEnd.earthFixed.positionM;
  const up = upAt(landingM);
  const approach = sampleTrajectory(
    trajectory,
    Math.max(
      span.startMissionClockSeconds,
      span.endMissionClockSeconds - DECK_BEFORE_LANDING_SECONDS,
    ),
  );
  const velocity = approach?.earthFixed.velocityMPerS ?? [0, 0, 0];
  const level: Vector3 = [
    velocity[0] - up[0] * dot(velocity, up),
    velocity[1] - up[1] * dot(velocity, up),
    velocity[2] - up[2] * dot(velocity, up),
  ];
  // Pointed north where the booster comes straight down, which none does.
  const north = cross(cross(up, [0, 0, 1]), up);
  const along = length(level) >= 1 ? level : north;
  return {
    deckM: [
      landingM[0] + up[0] * liftM,
      landingM[1] + up[1] * liftM,
      landingM[2] + up[2] * liftM,
    ],
    landingM,
    bow: scaled(along, 1 / length(along)),
    up,
  };
}
