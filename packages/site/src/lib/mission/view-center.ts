// The view center: what the 3D view's camera stays with (docs/spec/3d-view.md,
// "View centers"). A viewer chooses Earth, a vehicle of the mission on show,
// or, for a mission whose files offer it, the Sun-Earth L2 point; the text
// view offers the choice and the 3D view places its camera by it, and both
// ask here what the choice means at a mission-clock time, so the control
// and the camera cannot disagree. A mission page opens on the center chosen
// here too (`openingCenter`), once, before the viewer has touched anything.
//
// Every position comes from the flight-model library's sampling, by the
// rule the markers and the text view share (vehicle-position.ts). Nothing
// here knows of CesiumJS.
import type {
  TrajectorySample,
  VehicleKind,
} from "@open-launch-tracker/flight-model";
import { distancesAt } from "#lib/3d-view/frame-center.js";
import type { FrameCenter } from "#lib/3d-view/frame-center.js";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * A view center. "l2" is the Sun-Earth L2 point, offered only for a mission
 * whose mission file names it (`viewCenters`), with the paths of its
 * followed payloads drawn in the Sun-Earth rotating frame about it
 * (src/lib/3d-view/frame-center.ts). "moon" is the Moon, a body, offered
 * the same way, for a mission whose files place it, the camera following
 * the Moon and those paths drawn relative to Earth in a frame that does not
 * rotate, by the same camera and drawing.
 */
export type ViewCenter =
  | { readonly kind: "earth" }
  | { readonly kind: "vehicle"; readonly vehicleId: string }
  | { readonly kind: "l2" }
  | { readonly kind: "moon" };

/** The kinds of view center that are a point in a turning frame. */
export type FramePointKind = "l2" | "moon";

/**
 * The whole Earth: the center a mission page opens on unless one vehicle
 * alone is still flying ({@link openingCenter}).
 */
export const EARTH_CENTER: ViewCenter = { kind: "earth" };

/** The Sun-Earth L2 point as the view center. */
export const L2_CENTER: ViewCenter = { kind: "l2" };

/** The Moon as the view center. */
export const MOON_CENTER: ViewCenter = { kind: "moon" };

/**
 * Where the viewer has put the camera about the view center: its zoom and
 * angle, which is what dragging, pinching, the wheel and the keys change.
 * It is relative to the center, so that it holds wherever the center has
 * gone, whatever size the canvas has, and with new files.
 *
 * - "vehicle": the camera's distance from the vehicle, and its compass
 *   bearing and elevation as seen from the vehicle, in the vehicle's local
 *   horizon frame (camera-pose.ts, `ViewOffset`). The vehicle is always in
 *   the middle of the free part of the view, and the camera always looks
 *   at it, so these say the whole of the view.
 * - "l2": the same as a vehicle's, in the Sun-Earth rotating frame about
 *   the L2 point (camera-pose.ts, `ViewOffset`): the bearing is from the
 *   frame's y axis, the way Earth goes round the Sun, toward its x axis,
 *   away from the Sun, and the elevation is above the ecliptic.
 * - "moon": the same, about the Moon, in axes that do not rotate,
 *   the Earth-Moon line and the Moon's orbit at the middle
 *   of its published span: the bearing is from the way the Moon went round
 *   Earth then toward the direction away from Earth, and the elevation is
 *   above the plane of the Moon's orbit.
 * - "earth": where the camera is over Earth, by longitude, latitude and
 *   height above the ellipsoid, and which way it looks there, by heading,
 *   pitch and roll, as CesiumJS names them. Earth does not move in its own
 *   frame, and with Earth the camera can look away from its middle, so the
 *   whole of the camera's place is kept.
 */
export type CameraView =
  | {
      readonly kind: "vehicle" | FramePointKind;
      readonly distanceM: number;
      readonly bearingRad: number;
      readonly elevationRad: number;
    }
  | {
      readonly kind: "earth";
      readonly longitudeRad: number;
      readonly latitudeRad: number;
      readonly heightM: number;
      readonly headingRad: number;
      readonly pitchRad: number;
      readonly rollRad: number;
    };

/** A camera view with the center it is about. */
export interface CenteredView {
  readonly center: ViewCenter;
  readonly view: CameraView;
}

/** Whether a camera view is one for a center: a vehicle's for a vehicle, Earth's for Earth. */
export function viewFits(view: CameraView, center: ViewCenter): boolean {
  return view.kind === center.kind;
}

export function sameCenter(a: ViewCenter, b: ViewCenter): boolean {
  if (a.kind === "vehicle") {
    return b.kind === "vehicle" && a.vehicleId === b.vehicleId;
  }
  return b.kind === a.kind;
}

/**
 * Which of the vehicles that share a marker comes first, by its kind: a
 * ship or an upper stage ahead of its booster: Starship ahead of Super
 * Heavy, and a Falcon 9 second stage ahead of its booster. A payload has
 * the same rank as the stage that carries it, so of the two the mission's
 * order decides, as it does among boosters.
 */
const PICK_RANK: Readonly<Record<VehicleKind, number>> = {
  ship: 0,
  "upper-stage": 0,
  payload: 0,
  booster: 1,
  // Shown once, with no trajectory, so never at a marker.
  "payload-batch": 2,
};

/**
 * The vehicles at a marker picked, in the order a pick takes them (see
 * `PICK_RANK`), given in the mission's order and with each one's kind.
 * Vehicles of one rank, such as Falcon Heavy's three boosters, keep the
 * mission's order, and one of no known kind comes last.
 */
export function inPickOrder(
  vehicleIds: readonly string[],
  kindOf: (vehicleId: string) => VehicleKind | undefined,
): string[] {
  const rank = (vehicleId: string) => {
    const kind = kindOf(vehicleId);
    return kind === undefined ? Number.POSITIVE_INFINITY : PICK_RANK[kind];
  };
  // A sort that keeps the order of equals, as every one now is.
  return [...vehicleIds].sort((a, b) => rank(a) - rank(b));
}

/**
 * The view center that a pick on the globe makes, given the vehicles at
 * the marker picked, in the order a pick takes them (`inPickOrder`), and
 * the center there is now; undefined where the pick changes nothing.
 *
 * - One vehicle: that vehicle; and if it is the center already, Earth, as
 *   the button in its row does when pressed again. So a double click on a vehicle makes
 *   it the center and then goes back to Earth.
 * - Several, which share a marker until they separate: the first, the one
 *   that flies on; and if one of them is the center already, the one
 *   after it. So each click on the marker moves on to the next vehicle
 *   there, and every one of them can be reached; a click on the last of
 *   them, the center, goes back to Earth, as on a marker of one.
 * - None: nothing changes.
 */
export function centerFromPick(
  pickedVehicleIds: readonly string[],
  center: ViewCenter,
): ViewCenter | undefined {
  if (pickedVehicleIds.length === 0) return undefined;
  const now =
    center.kind === "vehicle" ? pickedVehicleIds.indexOf(center.vehicleId) : -1;
  const vehicleId = pickedVehicleIds[now + 1];
  return vehicleId === undefined
    ? EARTH_CENTER
    : { kind: "vehicle", vehicleId };
}

/**
 * Whether a vehicle can be chosen as the view center at a mission-clock
 * time: only one that has a position then, which is one with a marker on
 * the globe. `positions` is undefined for a vehicle with no trajectory, and
 * the time for a clock that has not started.
 */
export function canBeCentered(
  positions: VehiclePositions | undefined,
  missionClockSeconds: number | undefined,
): boolean {
  if (
    positions === undefined ||
    missionClockSeconds === undefined ||
    !Number.isFinite(missionClockSeconds)
  ) {
    return false;
  }
  const { state } = vehiclePositionAt(positions, missionClockSeconds);
  return state !== "past-end" && state !== "lost" && state !== "before-start";
}

/**
 * The view center a mission page opens on, by the rule in
 * docs/spec/3d-view.md, "What a mission page opens on", from what is still
 * flying at the moment it opens at. A vehicle is still flying where its
 * position then is "flying" (vehicle-position.ts).
 *
 * - One vehicle still flying: that vehicle; or L2, where its path is drawn
 *   about L2 (`l2`) and it is nearer L2 than Earth's center.
 * - None, or several, or no moment to judge by: the whole Earth.
 * - Never the Moon (docs/spec/3d-view.md, "View centers").
 *
 * Which of this, a place left, or the center on show wins is opening.ts's
 * to say (`startingCenter`).
 */
export function openingCenter(
  vehicles: readonly VehiclePositions[],
  missionClockSeconds: number | undefined,
  l2?: {
    readonly center: FrameCenter;
    /** The vehicles whose paths are drawn about it. */
    readonly vehicleIds: readonly string[];
  },
): ViewCenter {
  if (
    missionClockSeconds === undefined ||
    !Number.isFinite(missionClockSeconds)
  ) {
    return EARTH_CENTER;
  }
  const flying = vehicles.filter(
    (positions) =>
      vehiclePositionAt(positions, missionClockSeconds).state === "flying",
  );
  const [only] = flying;
  if (only === undefined || flying.length > 1) return EARTH_CENTER;
  const { vehicleId } = only.trajectory;
  // Only L2: a frame center of another kind, the Moon, is never opened on,
  // and is refused here too should a caller hand one over.
  if (l2?.center.kind === "l2" && l2.vehicleIds.includes(vehicleId)) {
    const distances = distancesAt(
      only.trajectory,
      l2.center,
      missionClockSeconds,
    );
    if (
      distances !== undefined &&
      distances.fromCenterM < distances.fromEarthM
    ) {
      return L2_CENTER;
    }
  }
  return { kind: "vehicle", vehicleId };
}

/**
 * Where a view center stands at a mission-clock time.
 *
 * - "earth": the center is Earth.
 * - "vehicle": the center is a vehicle that has a position; the camera's
 *   target is that position, the library's sample for the vehicle, which is
 *   the one its marker is drawn at.
 * - "trajectory-end": the center is a vehicle that has no position at this
 *   time, past the end of its trajectory or from the time it was reported
 *   lost. It stays the center, and the camera's target is the last position
 *   its trajectory gives: the end of its line on the globe. So a camera
 *   that was with the vehicle comes to rest there instead of moving away by
 *   itself, and is with the vehicle again when the mission clock goes back.
 * - "trajectory-start": the same, before the start of a trajectory that
 *   starts away from the ground, as a payload's does after its deployment:
 *   the camera's target is the trajectory's first point, where the vehicle
 *   will appear.
 * - "nowhere": the center is a vehicle of which nothing can be placed: the
 *   mission clock has not started, or the mission has no such trajectory.
 *   The camera has no target, and shows Earth until there is one.
 * - "frame": the center is a point in a turning frame, the L2 point or the
 *   Moon, at a mission-clock time; where the frame stands then is the
 *   camera's to work out (frame-center.ts), as the mission's T-zero, or the
 *   Moon's published path, places it.
 */
export type CenterStanding =
  | { readonly at: "earth" }
  | {
      readonly at: "vehicle" | "trajectory-end" | "trajectory-start";
      readonly vehicleId: string;
      readonly sample: TrajectorySample;
    }
  | { readonly at: "nowhere"; readonly vehicleId: string }
  | {
      readonly at: "frame";
      readonly kind: FramePointKind;
      readonly missionClockSeconds: number;
    };

/**
 * Where a center stands at a mission-clock time, among the vehicles whose
 * positions were planned for the mission on show. It is a function of the
 * time alone: a seek, a jump to an event and a running clock all give the
 * same answer for the same time, so a long jump of the clock needs nothing
 * of its own.
 */
export function centerStandingAt(
  vehicles: readonly VehiclePositions[],
  center: ViewCenter,
  missionClockSeconds: number | undefined,
): CenterStanding {
  if (center.kind === "earth") return { at: "earth" };
  if (center.kind === "l2" || center.kind === "moon") {
    // With no moment there is no frame to place, and Earth is shown.
    return missionClockSeconds === undefined ||
      !Number.isFinite(missionClockSeconds)
      ? { at: "earth" }
      : { at: "frame", kind: center.kind, missionClockSeconds };
  }
  const { vehicleId } = center;
  const positions = vehicles.find(
    ({ trajectory }) => trajectory.vehicleId === vehicleId,
  );
  if (
    positions === undefined ||
    missionClockSeconds === undefined ||
    !Number.isFinite(missionClockSeconds)
  ) {
    return { at: "nowhere", vehicleId };
  }
  const position = vehiclePositionAt(positions, missionClockSeconds);
  if (position.state === "before-start") {
    return { at: "trajectory-start", vehicleId, sample: positions.atStart };
  }
  if (position.state !== "past-end" && position.state !== "lost") {
    return { at: "vehicle", vehicleId, sample: position.sample };
  }
  // The last position the trajectory gives: its end, or the time of the
  // loss if that is earlier. A trajectory starts at or before either.
  const { span, loss } = positions;
  const lastSeconds = Math.max(
    span.startMissionClockSeconds,
    Math.min(
      span.endMissionClockSeconds,
      loss?.missionClockSeconds ?? Number.POSITIVE_INFINITY,
    ),
  );
  const last = vehiclePositionAt(
    { ...positions, loss: undefined },
    lastSeconds,
  );
  if (
    last.state === "past-end" ||
    last.state === "lost" ||
    last.state === "before-start"
  ) {
    return { at: "nowhere", vehicleId };
  }
  return { at: "trajectory-end", vehicleId, sample: last.sample };
}
