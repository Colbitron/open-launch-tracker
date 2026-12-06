// Keeps the camera with the view center: Earth, a vehicle of the mission
// on show, or the Sun-Earth L2 point (docs/spec/3d-view.md, "View centers"). camera-pose.ts decides
// where the camera is and which way it looks, as plain functions; this
// module hands the result to CesiumJS and takes back what the viewer's
// dragging and zooming did.
//
// Positions stay ours. The camera's target is the flight-model library's
// position for the vehicle at the mission-clock time on show, by the rule
// the markers share (src/lib/mission/view-center.ts). CesiumJS's own clock,
// its calendar date and its entities take no part: the spec's
// `viewer.trackedEntity` would have CesiumJS's clock ask an entity for a
// position at a calendar date, so the camera is given the vehicle's frame
// directly instead (`Camera.lookAtTransform`, which is what a tracked
// entity comes to inside CesiumJS).
//
// With a vehicle or L2 as the center, CesiumJS's own controls turn the
// camera about the frame's origin and move it nearer and farther, as they
// do for a tracked entity. L2's frame is the Sun-Earth rotating frame, as
// it stands at the moment on show (frame-center.ts): the camera keeps its
// place in it as a vehicle's camera keeps its place in the vehicle's
// horizon frame, and that is all the "deep-space camera" is. A Moon center
// is one more frame given the same way. Before each frame this module reads where they left
// the camera, keeps that within what the ground allows, and puts the
// camera there in the vehicle's frame as it now is. It does so only when
// something changed: the mission clock, the viewer's hand, the canvas, or a
// move under way. With the clock paused and nothing moving the camera is
// not touched, so no frame is asked for.
//
// It also tells the page when the viewer's hand has moved the camera and
// the camera has come to rest, so that the place the viewer leaves the
// mission at keeps the camera's zoom and angle (place-left.ts), and it puts
// the camera back where a viewer left it about a center, once that center
// is the camera's (`restoreView`).
import { Cartesian3, Matrix4, PerspectiveFrustum } from "cesium";
import type { Camera, Viewer } from "cesium";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import {
  arrivalOffset,
  bearingOfTravelRad,
  centeredPose,
  centerNearEarth,
  DEFAULT_FACING,
  EARTH_FRAME,
  EARTH_LIMITS,
  facingOf,
  hasTurned,
  horizonFrameAt,
  l2Arrival,
  L2_LIMITS,
  lookAlongMove,
  middleOfFreePart,
  moonArrival,
  moonArrivalBearingRad,
  MOON_LIMITS,
  offsetOfPosition,
  planMove,
  poseAlongMove,
  VEHICLE_LIMITS,
  vehicleLimits,
  wholeEarthFit,
  wholeEarthPose,
  withinLimits,
} from "#lib/3d-view/camera-pose.js";
import {
  inertialFromEarthFixed,
  sunFromEarth,
} from "@open-launch-tracker/flight-model";
import { earthFixedFrameAt, inFrame } from "#lib/3d-view/frame-center.js";
import type { FrameCenter } from "#lib/3d-view/frame-center.js";
import type {
  CameraMove,
  CameraPose,
  CenterFrame,
  CenterLimits,
  Facing,
  MoveEnd,
  ViewOffset,
} from "#lib/3d-view/camera-pose.js";
import type { FreeArea } from "#lib/3d-view/free-area.js";
import { pointerKind, withinPress } from "#lib/3d-view/marker-pick.js";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { CanvasPoint, PointerKind } from "#lib/3d-view/marker-pick.js";
import {
  canBeCentered,
  centerStandingAt,
  EARTH_CENTER,
  sameCenter,
  viewFits,
} from "#lib/mission/view-center.js";
import type {
  CameraView,
  CenteredView,
  CenterStanding,
  ViewCenter,
} from "#lib/mission/view-center.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";
import { reducedMotion } from "#lib/reduced-motion.js";

/**
 * What of the camera outlives a viewer, so that one made after a lost
 * WebGL context shows what the last one did: the center, the viewer's
 * distance and angle from it, and, with Earth as the center, where the
 * viewer left the camera.
 */
export interface CameraState {
  readonly center: ViewCenter;
  readonly missionKey: string | undefined;
  /** With a vehicle or L2: which, and the viewer's distance and angle. */
  readonly withTarget:
    { readonly center: ViewCenter; readonly offset: ViewOffset } | undefined;
  /** Whether the whole Earth is still kept in view, and which side of it. */
  readonly fitting: boolean;
  readonly facing: Facing;
  /** With Earth, once moved by hand: where the camera was left. */
  readonly earthPose: CameraPose | undefined;
  /** What `movedByHand` said (`ViewCenterCamera.movedByHand`). */
  readonly movedByHand: boolean;
}

export interface ViewCenterCamera {
  /**
   * The vehicles of the mission on show, with their positions planned, or
   * undefined for none. `missionKey` tells one mission from another: when
   * it changes a mission has arrived, and the whole Earth is shown, turned
   * to the side its vehicles are on.
   */
  setMission: (
    vehicles: readonly VehiclePositions[] | undefined,
    missionKey: string | undefined,
    frameCenter?: FrameCenter,
    /** The vehicles whose paths are drawn about the frame center. */
    frameVehicleIds?: readonly string[],
  ) => void;
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /**
   * Makes Earth, a vehicle or the mission's frame center the center. The
   * camera moves there, keeping the new center in view, or is put there at
   * once if reduced motion is asked for.
   */
  setCenter: (center: ViewCenter) => void;
  /**
   * Takes the camera round its center, by steps of 10° to its own right
   * and up, the way the arrow points, with Earth or a vehicle alike; for
   * the keyboard.
   */
  turn: (stepsRight: number, stepsUp: number) => void;
  /** Moves the camera nearer its center, or farther with a negative count. */
  zoom: (stepsNearer: number) => void;
  /** Stops keeping the whole Earth in view as the canvas changes size. */
  stopFittingWholeEarth: () => void;
  /**
   * Puts the camera about a center as a viewer left it, once that center is
   * the camera's, whichever of the two is set first: about a vehicle, at
   * once if the camera is with that vehicle already, and otherwise as the
   * camera arrives there, in place of where it would arrive; over Earth,
   * before the next frame. A view of another kind than its center's is not
   * taken. One not yet taken is let go when the center changes away from
   * its center, or the mission goes. The camera brings it within its own
   * limits.
   */
  restoreView: (restore: CenteredView) => void;
  /**
   * The camera's zoom and angle about its center, with that center;
   * undefined while it places itself: with the whole Earth fitted to the
   * view, or on its way to Earth.
   */
  view: () => CenteredView | undefined;
  state: () => CameraState;
  /**
   * Whether the camera is on its own move to a new center, not yet handed
   * to the viewer: nothing counts as out of view meanwhile.
   */
  moving: () => boolean;
  /**
   * Whether the viewer has moved the camera by hand, by a pointer, the
   * wheel or the keys, since the view center was last set, a mission last
   * arrived or the last one went from the globe: true from the first frame
   * the move shows in, before the camera comes to rest. So, with the globe
   * bare, it says whether the viewer has moved the camera since the last
   * mission went, not whether the camera is somewhere other than at first.
   */
  movedByHand: () => boolean;
  destroy: () => void;
}

/**
 * CesiumJS's own ratio of the far plane to the near for one frustum with a
 * logarithmic depth buffer, kept wherever the far plane allows it.
 */
const NEAR_EARTH_FAR_TO_NEAR_RATIO = 1e9;

/**
 * How far past Earth's center the far plane always reaches, beyond the
 * camera's own distance from it: 450,000 km, past the Moon at its farthest
 * from Earth, 406,700 km, with its radius and a margin, so that the Moon
 * and its orbit line, drawn on every mission (moon-layer.ts), are never
 * cut off, wherever the camera is about Earth.
 */
const PAST_THE_MOON_M = 4.5e8;

/** How far one step of the keyboard turns the camera. */
const TURN_STEP_RAD = (10 * Math.PI) / 180;

/**
 * Takes a camera with Earth as the center round Earth by steps of the
 * keyboard: to its own right, and up, the way the arrow points. CesiumJS
 * names the turn by which way the camera then looks, not by which way it
 * goes: `rotateDown` takes the camera up the view, as `rotateUp` would take
 * it down, from the equator to the south.
 */
export function turnRoundEarth(
  camera: Pick<Camera, "rotateRight" | "rotateDown">,
  stepsRight: number,
  stepsUp: number,
): void {
  camera.rotateRight(stepsRight * TURN_STEP_RAD);
  camera.rotateDown(stepsUp * TURN_STEP_RAD);
}

/**
 * The viewer's distance and angle from a vehicle after steps of the
 * keyboard: the camera goes round the vehicle to its own right, and up,
 * the way the arrow points, as it goes round Earth.
 */
export function turnedRoundVehicle(
  offset: ViewOffset,
  stepsRight: number,
  stepsUp: number,
): ViewOffset {
  return {
    ...offset,
    // The bearing is clockwise from north, and the camera's right, seen
    // from the vehicle, is counterclockwise.
    bearingRad: offset.bearingRad - stepsRight * TURN_STEP_RAD,
    elevationRad: offset.elevationRad + stepsUp * TURN_STEP_RAD,
  };
}
/** A vehicle's camera view as the offset this module keeps. */
function offsetOf(view: Exclude<CameraView, { kind: "earth" }>): ViewOffset {
  return {
    bearingRad: view.bearingRad,
    elevationRad: view.elevationRad,
    distanceM: view.distanceM,
  };
}

/** By how much one step of the keyboard brings the camera nearer. */
const ZOOM_STEP = 0.8;
/**
 * How long the viewer's hand must have left the camera alone for a move to
 * have ended: long enough for a drag that pauses, or the inertia after it,
 * to be one move.
 */
const MOVE_RESTS_MS = 400;

function vector({ x, y, z }: Cartesian3): Vector3 {
  return [x, y, z];
}

/**
 * What the camera stays with, other than Earth, at a moment: the center,
 * its frame, the ground beneath it that the camera keeps above, if any,
 * and its limits.
 */
interface Target {
  readonly center: ViewCenter;
  readonly frame: CenterFrame;
  readonly ground:
    { readonly radiusM: number; readonly altitudeM: number } | undefined;
  readonly limits: CenterLimits;
}

/**
 * How far out the far plane must reach for the camera to see Earth from
 * where it is, and past it: never nearer than the center's own.
 */
function farPlaneFor(limits: CenterLimits, cameraM: Vector3): number {
  return Math.max(limits.farPlaneM, 3 * Math.hypot(...cameraM));
}

/**
 * Beyond this distance from Earth's center a vehicle does not decide which
 * side of Earth the whole Earth shows: seen from there it is on no side of
 * the disc, and Roman at L2 would turn the view to Earth's night side, away
 * from the launch.
 */
const FACES_EARTH_WITHIN_M = 1e8;

/**
 * Which side of Earth a mission newly on show turns the whole Earth to: the
 * side its vehicles are on at the moment on show; or, with none placed, or
 * no moment, the side its trajectories start on. A vehicle drawn about a
 * frame center (`frameVehicleIds`), as Roman about L2, does not decide it
 * more than 100,000 km out, where it is on no side of the disc, and its
 * trajectory's start, in space at its deployment, is not the launch: so
 * Roman's page faces the launch (milestone 7's piece 3). Every other
 * mission faces as it always did. Orion, drawn about the Moon, is such a
 * vehicle since milestone 6, so Artemis's pages face the launch too.
 */
export function firstFacing(
  vehicles: readonly VehiclePositions[],
  missionClockSeconds: number | undefined,
  frameVehicleIds: readonly string[] = [],
): Facing {
  const aboutFrame = (positions: VehiclePositions) =>
    frameVehicleIds.includes(positions.trajectory.vehicleId);
  const placed = vehicles.flatMap((positions) => {
    const at = centerStandingAt(
      [positions],
      { kind: "vehicle", vehicleId: positions.trajectory.vehicleId },
      missionClockSeconds,
    );
    return at.at === "vehicle" &&
      (!aboutFrame(positions) ||
        Math.hypot(...at.sample.earthFixed.positionM) <= FACES_EARTH_WITHIN_M)
      ? [at.sample.earthFixed.positionM]
      : [];
  });
  const starts = vehicles.filter((positions) => !aboutFrame(positions));
  return (
    facingOf(
      placed.length > 0
        ? placed
        : (starts.length > 0 ? starts : vehicles).map(
            ({ atStart }) => atStart.earthFixed.positionM,
          ),
    ) ?? DEFAULT_FACING
  );
}

/**
 * Keeps a viewer's camera with the view center. It starts with Earth: the
 * whole of it, kept in view as the canvas changes size until the camera is
 * first moved by hand. `restore` is the state of an earlier viewer's
 * camera, to carry on from. `onMoved` is told when the viewer has moved the
 * camera by hand, by a pointer or the keys, and it has been at rest for a
 * moment since; never for the camera's own moves, nor as it follows a
 * vehicle.
 */
export function keepCameraWithCenter(
  viewer: Viewer,
  freeArea: FreeArea,
  restore?: CameraState,
  onMoved?: () => void,
): ViewCenterCamera {
  const { scene, camera, canvas } = viewer;
  const controller = scene.screenSpaceCameraController;
  const motion = reducedMotion();

  let vehicles: readonly VehiclePositions[] = [];
  let frameCenter: FrameCenter | undefined;
  /** The vehicles whose paths the frame center draws. */
  let frameVehicleIds: readonly string[] = [];
  let missionKey = restore?.missionKey;
  let seconds: number | undefined;
  let center = restore?.center ?? EARTH_CENTER;
  /** Where the center stands at the time on show; worked out when either changes. */
  let standing: CenterStanding = { at: "earth" };
  let standingIsStale = true;

  /**
   * The vehicle or frame center the camera is with, and the viewer's
   * distance and angle from it.
   */
  let withTarget: { center: ViewCenter; offset: ViewOffset } | undefined;
  /** An earlier viewer's, to take up when its center has a place here. */
  let toRestore = restore?.withTarget;
  /**
   * A view a page restores, with the center it is about: held until that
   * is the center, and then taken as the camera gets there.
   */
  let requested: CenteredView | undefined;
  /** When the viewer's hand last moved the camera, until that is told. */
  let handMovedMs: number | undefined;
  /**
   * Whether the viewer's hand has moved the camera since the center was
   * set, a mission arrived or one went; carried over from the last viewer.
   */
  let movedSinceCenter = restore?.movedByHand ?? false;
  /** Where the camera was with Earth at the last frame, to see a hand move it. */
  const earthSeenAt = Cartesian3.clone(camera.positionWC);
  const earthSeenLooking = Cartesian3.clone(camera.directionWC);
  /** With Earth: whether the whole of it is kept in view, and which side. */
  let fitting = restore?.fitting ?? true;
  let facing = restore?.facing ?? DEFAULT_FACING;
  /** Whether a mission has arrived whose vehicles the whole Earth should face. */
  let toFace = false;

  /** A move under way; `handedOver` once the viewer has taken the camera. */
  let move:
    { plan: CameraMove; startedMs: number; handedOver: boolean } | undefined;
  /** Whether the next change of center is the viewer's choice, and so a move. */
  let chosen = false;
  /**
   * Whether the next change of center is at once whatever the viewer chose:
   * a mission has arrived or gone, and nothing of the last one is left to
   * move from.
   */
  let atOnce = false;
  /** Whether the camera is to be placed again before the next frame. */
  let stale = true;
  /** The camera's position in its frame, as this module last put it. */
  const placedAt = new Cartesian3();
  /**
   * Whether that was in the frame of the target the camera is with, so
   * that a camera found elsewhere has been moved by CesiumJS's controls.
   */
  let placedWithTarget = false;
  /** The limits last set, so that they are set again only when they change. */
  let limitsInUse: CenterLimits | undefined;

  // CesiumJS's own settings for when its zoom looks for the ground.
  const pickingTerrain = {
    height: controller.minimumPickingTerrainHeight,
    distanceWithInertia: controller.minimumPickingTerrainDistanceWithInertia,
  };

  const fieldOfViewRad = () =>
    camera.frustum instanceof PerspectiveFrustum
      ? (camera.frustum.fov ?? Math.PI / 3)
      : Math.PI / 3;

  const useLimits = (limits: CenterLimits, vehicle: boolean) => {
    // The minimum zoom distance and the far plane are the whole view's, so
    // each center sets them (docs/spec/3d-view.md); and a vehicle's change
    // as it goes far from Earth (vehicleLimits).
    limitsInUse = limits;
    controller.minimumZoomDistance = limits.nearestM;
    controller.maximumZoomDistance = limits.farthestM;
    keepFarPlane();
    // With a vehicle, the camera always looks at it, so looking round from
    // where it stands is off; and this module keeps the camera above the
    // ground, by a rule that knows where the vehicle is, in place of
    // CesiumJS's, which lifts the camera straight up.
    controller.enableLook = !vehicle;
    controller.enableCollisionDetection = !vehicle;
    // In a center's frame CesiumJS zooms by the camera's distance from the
    // ground it sees in the middle of the canvas, when the camera is low
    // enough for it to look. The vehicle is not in the middle of the
    // canvas, and the ground there is often nearer than the vehicle, which
    // stops the zoom short of it. With these at nothing CesiumJS zooms by
    // the distance to the frame's origin, which is the vehicle.
    controller.minimumPickingTerrainHeight = vehicle
      ? 0
      : pickingTerrain.height;
    controller.minimumPickingTerrainDistanceWithInertia = vehicle
      ? 0
      : pickingTerrain.distanceWithInertia;
  };

  /**
   * The far plane, for where the camera is: the center's own, or farther
   * while the camera is on its way in from far out, so that Earth is not
   * cut off in the middle of a move from L2; and always past the Moon's
   * orbit (`PAST_THE_MOON_M`).
   */
  const keepFarPlane = () => {
    if (!(camera.frustum instanceof PerspectiveFrustum)) return;
    // A mission that offers no frame center keeps its center's own far
    // plane and CesiumJS's own ratio, as before frame centers came, but for
    // reaching past the Moon: from 1 m, the near plane's least, to the
    // farthest a camera about Earth reaches is still one frustum.
    const limits = limitsInUse ?? EARTH_LIMITS;
    const cameraM = vector(camera.positionWC);
    const far = Math.max(
      frameCenter === undefined
        ? limits.farPlaneM
        : farPlaneFor(limits, cameraM),
      Math.hypot(...cameraM) + PAST_THE_MOON_M,
    );
    if (camera.frustum.far !== far) camera.frustum.far = far;
    // One frustum from the near plane to the far one. CesiumJS splits a
    // view deeper than its ratio into several frustums and draws the
    // farther first; a marker's text and the surface it sits on are two
    // collections, and where they fell into different frustums, as with
    // L2 as the center, the surface was drawn over the text. The
    // logarithmic depth buffer keeps the depth precise across the whole.
    const ratio =
      frameCenter === undefined
        ? NEAR_EARTH_FAR_TO_NEAR_RATIO
        : Math.max(
            NEAR_EARTH_FAR_TO_NEAR_RATIO,
            far / Math.max(camera.frustum.near, 1e-3),
          );
    if (scene.logarithmicDepthFarToNearRatio !== ratio) {
      scene.logarithmicDepthFarToNearRatio = ratio;
    }
  };

  // The camera in CesiumJS's terms. In a center's frame CesiumJS turns the
  // camera about the frame's origin; with Earth the frame is the
  // Earth-fixed one, where it handles the globe as it always did.
  const transform = new Matrix4();
  const place = (frame: CenterFrame, pose: CameraPose) => {
    const { originM } = frame;
    const [x, y, z] = frame.axes;
    Matrix4.clone(
      // Row by row: each column is where one of the frame's axes points,
      // and the last is the frame's origin.
      new Matrix4(
        ...[x[0], y[0], z[0], originM[0]],
        ...[x[1], y[1], z[1], originM[1]],
        ...[x[2], y[2], z[2], originM[2]],
        ...[0, 0, 0, 1],
      ),
      transform,
    );
    camera.lookAtTransform(transform);
    // A vector in the frame: its part along each of the frame's axes.
    const inFrame = (v: Vector3, result: Cartesian3) => {
      const along = (axis: Vector3) =>
        axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
      result.x = along(x);
      result.y = along(y);
      result.z = along(z);
    };
    inFrame(
      [
        pose.positionM[0] - originM[0],
        pose.positionM[1] - originM[1],
        pose.positionM[2] - originM[2],
      ],
      camera.position,
    );
    inFrame(pose.direction, camera.direction);
    inFrame(pose.up, camera.up);
    Cartesian3.cross(camera.direction, camera.up, camera.right);
    Cartesian3.clone(camera.position, placedAt);
  };

  /**
   * Whether the camera is somewhere else in its frame than where it was
   * put. CesiumJS takes the camera out of its frame and back while it
   * draws (to read its heading and pitch), which changes the last digits
   * of its position; a pointer moves it by far more than the millionth of
   * its distance from the center that is allowed for that here.
   */
  const movedFrom = (placed: Cartesian3) =>
    Cartesian3.distance(camera.position, placed) >
    Math.max(1e-3, 1e-6 * Cartesian3.magnitude(placed));

  const here = (): CameraPose => ({
    positionM: vector(camera.positionWC),
    direction: vector(camera.directionWC),
    up: vector(camera.upWC),
  });

  /**
   * The whole Earth as the camera would show it now, as the end of a move
   * there, or undefined with no room: in the middle of the canvas, or of
   * its free part, as the page's layout says.
   */
  const wholeEarth = (): MoveEnd | undefined => {
    const fit = wholeEarthFit(freeArea.viewport(), fieldOfViewRad());
    return fit === undefined
      ? undefined
      : {
          pose: wholeEarthPose(facing, fit.rangeM, fit.seenAt),
          targetM: EARTH_FRAME.originM,
          zenith: EARTH_FRAME.axes[2],
          seenAt: fit.seenAt,
        };
  };

  /** How far through a move the camera is, as a share of its time. */
  const timeShare = () =>
    move === undefined
      ? 1
      : (performance.now() - move.startedMs) /
        (move.plan.durationSeconds * 1000);

  /** Begins a move from where the camera is, unless it is to be at once. */
  const beginMove = (end: MoveEnd) => {
    move =
      chosen && !atOnce && !motion.matches
        ? {
            plan: planMove(here(), end),
            startedMs: performance.now(),
            handedOver: false,
          }
        : undefined;
  };

  /** Goes over to Earth as the center, from a vehicle or a frame center. */
  const goToEarth = () => {
    withTarget = undefined;
    placedWithTarget = false;
    useLimits(EARTH_LIMITS, false);
    if (chosen && !atOnce) {
      // The viewer's choice: the whole Earth, from above where the camera
      // has been, so the vehicle it was with is in the middle of it.
      facing = facingOf([vector(camera.positionWC)]) ?? facing;
    } else {
      // The vehicle is gone, with its mission or from it: the whole Earth
      // as a mission starts with it.
      toFace = vehicles.length > 0;
    }
    // In the Earth-fixed frame again, where it is.
    place(EARTH_FRAME, here());
    fitting = true;
    const end = wholeEarth();
    if (end !== undefined) beginMove(end);
    else move = undefined;
    stale = true;
  };

  /**
   * What the camera stays with at the moment on show, for a standing that
   * is not Earth's: a vehicle's horizon frame at its position, or the frame
   * center's turning frame as it stands then; undefined where there is
   * nothing to place, as for L2 in a mission that does not offer it.
   */
  const targetOf = (at: CenterStanding): Target | undefined => {
    if (at.at === "frame") {
      // A mission offers one frame center at most, L2 or the Moon; one of
      // another kind is placed nowhere.
      if (frameCenter?.kind !== at.kind) return undefined;
      return {
        center: { kind: at.kind },
        frame: earthFixedFrameAt(
          frameCenter.inertialFrameAt(at.missionClockSeconds),
          at.missionClockSeconds,
        ),
        // The Moon's surface is inside the nearest the camera comes to it.
        ground: undefined,
        limits: at.kind === "moon" ? MOON_LIMITS : L2_LIMITS,
      };
    }
    if (at.at === "earth" || at.at === "nowhere") return undefined;
    return {
      center: { kind: "vehicle", vehicleId: at.vehicleId },
      frame: horizonFrameAt(at.sample.earthFixed.positionM),
      ground: centerNearEarth(at.sample),
      // Only a vehicle drawn about a frame center, as Roman about L2, may
      // be followed far out with the camera beyond 60,000 km; every other
      // keeps the limits it always had.
      limits: frameVehicleIds.includes(at.vehicleId)
        ? vehicleLimits(at.sample)
        : VEHICLE_LIMITS,
    };
  };

  /**
   * Where the camera arrives at the Moon at a mission-clock time: from the
   * side the Sun lights, and as far out as brings Orion, the vehicle drawn
   * about the Moon, into view (camera-pose.ts, `moonArrival`).
   */
  const arrivalAtMoon = (missionClockSeconds: number): ViewOffset => {
    const viewport = freeArea.viewport();
    if (frameCenter === undefined) {
      return moonArrival(viewport, fieldOfViewRad(), undefined);
    }
    const frame = frameCenter.inertialFrameAt(missionClockSeconds);
    const sun = sunFromEarth({
      instantMs: frameCenter.tZeroMs + missionClockSeconds * 1000,
      tZeroMs: frameCenter.tZeroMs,
    });
    const sunM: Vector3 = [
      sun.direction[0] * sun.distanceM,
      sun.direction[1] * sun.distanceM,
      sun.direction[2] * sun.distanceM,
    ];
    const bearingRad = moonArrivalBearingRad(inFrame(frame, sunM));
    const positions = vehicles.find(({ trajectory }) =>
      frameVehicleIds.includes(trajectory.vehicleId),
    );
    const position =
      positions === undefined
        ? undefined
        : vehiclePositionAt(positions, missionClockSeconds);
    const orionInFrame =
      position === undefined || !("sample" in position)
        ? undefined
        : inFrame(
            frame,
            inertialFromEarthFixed(
              position.sample.earthFixed,
              missionClockSeconds,
            ).positionM,
          );
    return moonArrival(viewport, fieldOfViewRad(), orionInFrame, bearingRad);
  };

  /**
   * Goes over to a vehicle or a frame center as the center, from Earth or
   * another of them.
   */
  const goToTarget = (at: CenterStanding, target: Target) => {
    let arrival =
      at.at === "frame" && at.kind === "moon"
        ? arrivalAtMoon(at.missionClockSeconds)
        : l2Arrival(freeArea.viewport(), fieldOfViewRad());
    if (at.at !== "frame" && at.at !== "earth" && at.at !== "nowhere") {
      const positions = vehicles.find(
        ({ trajectory }) => trajectory.vehicleId === at.vehicleId,
      );
      arrival = arrivalOffset(
        at.sample,
        positions === undefined
          ? undefined
          : bearingOfTravelRad(positions, at.sample),
        target.limits,
      );
    }
    // goToTarget runs only for the center, so a request about the center
    // is about this target.
    const asked =
      requested !== undefined &&
      requested.view.kind !== "earth" &&
      sameCenter(requested.center, center)
        ? offsetOf(requested.view)
        : undefined;
    if (asked !== undefined) requested = undefined;
    // Where the viewer left the camera about it; or else carried over from
    // a viewer whose WebGL context was lost; or else, from Earth or a frame
    // center, the arrival, and from another vehicle to a vehicle the angle
    // the viewer has, at the distance that suits this one.
    const fromVehicle =
      withTarget?.center.kind === "vehicle" && target.center.kind === "vehicle";
    const offset =
      asked ??
      (toRestore !== undefined && sameCenter(toRestore.center, target.center)
        ? toRestore.offset
        : withTarget === undefined || !fromVehicle
          ? arrival
          : { ...withTarget.offset, distanceM: arrival.distanceM });
    toRestore = undefined;
    withTarget = {
      center: target.center,
      offset: withinLimits(offset, target.ground, target.limits),
    };
    fitting = false;
    placedWithTarget = false;
    useLimits(target.limits, true);
    beginMove(targetEnd(target.frame, withTarget.offset));
    stale = true;
  };

  const targetEnd = (frame: CenterFrame, offset: ViewOffset): MoveEnd => {
    const seenAt = middleOfFreePart(freeArea.viewport(), fieldOfViewRad());
    return {
      pose: centeredPose(frame, offset, seenAt),
      targetM: frame.originM,
      zenith: frame.axes[2],
      seenAt,
    };
  };

  /** Puts the camera where it belongs with its vehicle or frame center. */
  const stayWithTarget = (target: Target) => {
    if (withTarget === undefined) return;
    // A vehicle's limits change as it goes far from Earth.
    if (target.limits !== limitsInUse) useLimits(target.limits, true);
    // Where CesiumJS's controls have left the camera since it was placed.
    if (placedWithTarget && movedFrom(placedAt)) {
      handMoved();
      withTarget.offset = withinLimits(
        offsetOfPosition(vector(camera.position)),
        target.ground,
        target.limits,
      );
      if (move !== undefined) move.handedOver = true;
      stale = true;
    }
    if (!stale && move === undefined) return;
    // The ground's limits move with the vehicle: a camera low beside a
    // booster in the air is lifted as the booster comes down.
    withTarget.offset = withinLimits(
      withTarget.offset,
      target.ground,
      target.limits,
    );
    const { frame } = target;
    const end = targetEnd(frame, withTarget.offset);
    const share = timeShare();
    if (
      move === undefined ||
      share >= 1 ||
      (move.handedOver && hasTurned(move.plan, share))
    ) {
      move = undefined;
      place(frame, end.pose);
    } else if (move.handedOver) {
      // The viewer has the camera; it only finishes turning to the center.
      place(frame, {
        positionM: end.pose.positionM,
        ...lookAlongMove(move.plan, share, end.pose.positionM, end),
      });
    } else {
      place(frame, poseAlongMove(move.plan, share, end));
    }
    keepFarPlane();
    placedWithTarget = true;
    stale = false;
  };

  /**
   * Puts the camera where it belongs with Earth, if anything is to be done.
   * `told` is whether the mission, the moment or the center has been set
   * since the last frame.
   */
  const stayWithEarth = (told: boolean) => {
    if (toFace && fitting && told) {
      facing = firstFacing(vehicles, seconds, frameVehicleIds);
      stale = true;
    }
    // Faced once the moment is known; until then, again when it is.
    if (seconds !== undefined || !fitting) toFace = false;
    if (move !== undefined) {
      const end = wholeEarth();
      const share = timeShare();
      if (end === undefined || share >= 1) {
        move = undefined;
        stale = true;
      } else {
        place(EARTH_FRAME, poseAlongMove(move.plan, share, end));
        return;
      }
    }
    if (!stale) return;
    stale = false;
    if (!fitting) return;
    const end = wholeEarth();
    if (end !== undefined) place(EARTH_FRAME, end.pose);
  };

  const handMoved = () => {
    handMovedMs = performance.now();
    movedSinceCenter = true;
  };

  /** Puts the camera over Earth where a viewer left it. */
  const putOverEarth = (view: Extract<CameraView, { kind: "earth" }>) => {
    // In the Earth-fixed frame, where CesiumJS names the camera's place.
    place(EARTH_FRAME, here());
    camera.setView({
      destination: Cartesian3.fromRadians(
        view.longitudeRad,
        view.latitudeRad,
        Math.min(
          Math.max(view.heightM, EARTH_LIMITS.nearestM),
          EARTH_LIMITS.farthestM,
        ),
      ),
      orientation: {
        heading: view.headingRad,
        pitch: view.pitchRad,
        roll: view.rollRad,
      },
    });
    fitting = false;
    toFace = false;
    move = undefined;
    stale = false;
    Cartesian3.clone(camera.positionWC, earthSeenAt);
    Cartesian3.clone(camera.directionWC, earthSeenLooking);
  };

  /**
   * With Earth, once the camera is the viewer's, whether their hand moved
   * it since the last frame. CesiumJS's controls move it directly, so it is
   * compared with where it was, by the allowance `movedFrom` gives.
   */
  const watchHandOverEarth = () => {
    if (withTarget !== undefined || fitting || move !== undefined) return;
    const position = camera.positionWC;
    const direction = camera.directionWC;
    if (
      Cartesian3.distance(position, earthSeenAt) >
        Math.max(1e-3, 1e-6 * Cartesian3.magnitude(position)) ||
      Cartesian3.distance(direction, earthSeenLooking) > 1e-6
    ) {
      handMoved();
      Cartesian3.clone(position, earthSeenAt);
      Cartesian3.clone(direction, earthSeenLooking);
    }
  };

  /**
   * Tells the page of a move by hand once the camera has rested a moment.
   * It is looked at before every animation frame, with the clock paused and
   * nothing drawn as well: in request-render mode CesiumJS's render loop
   * still calls `Scene.render` each frame, which raises `preUpdate` before
   * it decides whether to draw (CesiumJS 1.147, `Scene.prototype.render`).
   * So it needs no frame asked for, nor a timer.
   */
  const tellWhenRested = () => {
    if (
      handMovedMs === undefined ||
      performance.now() - handMovedMs < MOVE_RESTS_MS
    ) {
      return;
    }
    handMovedMs = undefined;
    try {
      onMoved?.();
    } catch (cause) {
      // For whoever looks into it: the camera is not the page's to keep.
      console.warn("The page could not be told the camera moved.", cause);
    }
  };

  // Before each frame CesiumJS considers: after its own controls have
  // moved the camera, and before it decides whether anything changed.
  // Where the target stands at the moment on show, worked out again only
  // when the standing changes.
  let target: Target | undefined;
  const stopPlacing = scene.preUpdate.addEventListener(() => {
    const told = standingIsStale;
    if (told) {
      const was = standing.at;
      standing = centerStandingAt(vehicles, center, seconds);
      target = targetOf(standing);
      standingIsStale = false;
      // With Earth, a new moment moves nothing.
      if (standing.at !== "earth" || was !== "earth") stale = true;
    }
    const withCenter = withTarget?.center;
    if (
      target === undefined
        ? withCenter !== undefined
        : withCenter === undefined || !sameCenter(withCenter, target.center)
    ) {
      if (target === undefined) goToEarth();
      else goToTarget(standing, target);
    }
    atOnce = false;
    chosen = false;
    // A view to restore about the center: over Earth once the camera is
    // with Earth, after going over to it, in place of the whole Earth; about
    // a vehicle or a frame center the camera is with already, at once.
    // About one it is not yet with, goToTarget takes it as the camera
    // arrives.
    if (requested !== undefined && sameCenter(requested.center, center)) {
      const { view } = requested;
      if (
        view.kind === "earth" &&
        withTarget === undefined &&
        standing.at === "earth"
      ) {
        putOverEarth(view);
        requested = undefined;
      } else if (
        view.kind !== "earth" &&
        withTarget !== undefined &&
        sameCenter(withTarget.center, center)
      ) {
        // Brought within the limits as the camera is placed.
        withTarget.offset = offsetOf(view);
        move = undefined;
        stale = true;
        requested = undefined;
      }
    }
    if (withTarget !== undefined && target !== undefined) {
      stayWithTarget(target);
    } else {
      stayWithEarth(told);
      watchHandOverEarth();
      keepFarPlane();
    }
    tellWhenRested();
  });

  // The viewer takes the camera over the moment they drag, scroll or use
  // its keys, or press while it moves by itself: a move under way hands it
  // to them, and the whole Earth is no longer fitted to the canvas.
  const takeOver = () => {
    if (withTarget === undefined) {
      fitting = false;
      move = undefined;
    } else if (move !== undefined && !move.handedOver && placedWithTarget) {
      move.handedOver = true;
      withTarget.offset = offsetOfPosition(vector(camera.position));
    }
  };
  // A press takes over a move under way at once. With none under way the
  // camera is the viewer's only once the press moves further than a pick
  // allows, or a second pointer makes it a pinch: a press that stays
  // within a pick of where it went down, a click or a tap, picks a vehicle
  // or does nothing (pick-by-pointer.ts, by the same withinPress), and the
  // whole Earth goes on being fitted to the canvas after it.
  let press: { id: number; at: CanvasPoint; kind: PointerKind } | undefined;
  const pointOf = (event: PointerEvent): CanvasPoint => ({
    x: event.clientX,
    y: event.clientY,
  });
  const onPointerDown = (event: PointerEvent) => {
    // A second pointer makes it a pinch. A press by the same pointer again
    // is a new one: the end of the last was not seen, as when it lifted
    // outside the canvas.
    const pinch = press !== undefined && press.id !== event.pointerId;
    if (move !== undefined || pinch) {
      press = undefined;
      takeOver();
      return;
    }
    press = {
      id: event.pointerId,
      at: pointOf(event),
      kind: pointerKind(event.pointerType),
    };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== press?.id) return;
    // A mouse with no button held lifted where its end was not seen.
    if (event.buttons === 0) {
      press = undefined;
      return;
    }
    if (withinPress(press.at, pointOf(event), press.kind)) return;
    press = undefined;
    takeOver();
  };
  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId === press?.id) press = undefined;
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerEnd);
  canvas.addEventListener("pointercancel", onPointerEnd);
  canvas.addEventListener("wheel", takeOver, { passive: true });
  const stopWatchingFreeArea = freeArea.onChange(() => {
    stale = true;
    scene.requestRender();
  });

  useLimits(EARTH_LIMITS, false);
  if (restore?.earthPose !== undefined && !fitting) {
    place(EARTH_FRAME, restore.earthPose);
    stale = false;
    // Where the camera now is, so that the first frame does not take the
    // pose carried over for a move by hand.
    Cartesian3.clone(camera.positionWC, earthSeenAt);
    Cartesian3.clone(camera.directionWC, earthSeenLooking);
  } else if (fitting) {
    // The whole Earth at once, before the first frame.
    const end = wholeEarth();
    if (end !== undefined) place(EARTH_FRAME, end.pose);
  }

  return {
    setMission(planned, key, frame, frameVehicles) {
      // With no key to tell missions apart, one arrives where there was none.
      const arrived =
        key !== missionKey ||
        (key === undefined && vehicles.length === 0 && planned !== undefined);
      // A mission goes where one was on show; the bare globe drawn again,
      // as by a viewer made after a lost WebGL context, is none going.
      const went =
        planned === undefined &&
        (missionKey !== undefined || vehicles.length > 0);
      vehicles = planned ?? [];
      frameCenter = planned === undefined ? undefined : frame;
      frameVehicleIds =
        planned === undefined || frame === undefined
          ? []
          : (frameVehicles ?? []);
      missionKey = key;
      standingIsStale = true;
      if (went || (planned !== undefined && arrived)) movedSinceCenter = false;
      if (planned === undefined) {
        requested = undefined;
        // Back to the bare globe, as it starts.
        if (fitting || withTarget !== undefined) facing = DEFAULT_FACING;
        toFace = false;
        atOnce = true;
        stale = true;
      } else if (arrived) {
        toFace = true;
        atOnce = true;
      }
      scene.requestRender();
    },
    setMissionClockSeconds(missionClockSeconds) {
      const next =
        missionClockSeconds !== undefined &&
        Number.isFinite(missionClockSeconds)
          ? missionClockSeconds
          : undefined;
      if (next === seconds) return;
      seconds = next;
      standingIsStale = true;
    },
    setCenter(next) {
      if (sameCenter(next, center)) return;
      // A view asked for about the center is let go as the center changes
      // away from it; one about a center still to come is held for it.
      if (requested !== undefined && sameCenter(requested.center, center)) {
        requested = undefined;
      }
      center = next;
      movedSinceCenter = false;
      // A vehicle with no position cannot be chosen; one asked for all the
      // same becomes the center, at once, when it has one. A frame center
      // has a place at every moment.
      chosen =
        next.kind === "vehicle"
          ? canBeCentered(
              vehicles.find(
                ({ trajectory }) => trajectory.vehicleId === next.vehicleId,
              ),
              seconds,
            )
          : true;
      standingIsStale = true;
      scene.requestRender();
    },
    turn(stepsRight, stepsUp) {
      takeOver();
      handMoved();
      if (withTarget === undefined) {
        turnRoundEarth(camera, stepsRight, stepsUp);
        return;
      }
      withTarget.offset = turnedRoundVehicle(
        withTarget.offset,
        stepsRight,
        stepsUp,
      );
      stale = true;
      scene.requestRender();
    },
    zoom(stepsNearer) {
      takeOver();
      handMoved();
      const factor = ZOOM_STEP ** stepsNearer;
      if (withTarget === undefined) {
        const heightM = camera.positionCartographic.height;
        const next = Math.min(
          Math.max(heightM * factor, EARTH_LIMITS.nearestM),
          EARTH_LIMITS.farthestM,
        );
        camera.zoomIn(heightM - next);
        return;
      }
      const { offset } = withTarget;
      withTarget.offset = { ...offset, distanceM: offset.distanceM * factor };
      stale = true;
      scene.requestRender();
    },
    stopFittingWholeEarth() {
      if (withTarget === undefined) fitting = false;
    },
    restoreView(asked) {
      if (!viewFits(asked.view, asked.center)) return;
      requested = asked;
      scene.requestRender();
    },
    view() {
      if (requested !== undefined && sameCenter(requested.center, center)) {
        return requested;
      }
      if (center.kind !== "earth") {
        const offset =
          withTarget !== undefined && sameCenter(withTarget.center, center)
            ? withTarget.offset
            : toRestore !== undefined && sameCenter(toRestore.center, center)
              ? toRestore.offset
              : undefined;
        return offset === undefined
          ? undefined
          : { center, view: { kind: center.kind, ...offset } };
      }
      if (withTarget !== undefined || fitting || move !== undefined) {
        return undefined;
      }
      const at = camera.positionCartographic;
      return {
        center,
        view: {
          kind: "earth",
          longitudeRad: at.longitude,
          latitudeRad: at.latitude,
          heightM: at.height,
          headingRad: camera.heading,
          pitchRad: camera.pitch,
          rollRad: camera.roll,
        },
      };
    },
    state: () => ({
      center,
      missionKey,
      // A view still to restore about a vehicle or a frame center that is
      // the center is carried over as if the camera had been there.
      withTarget:
        withTarget !== undefined
          ? { center: withTarget.center, offset: withTarget.offset }
          : requested !== undefined &&
              requested.view.kind !== "earth" &&
              center.kind !== "earth" &&
              sameCenter(requested.center, center)
            ? { center, offset: offsetOf(requested.view) }
            : toRestore,
      fitting,
      facing,
      earthPose: withTarget === undefined && !fitting ? here() : undefined,
      movedByHand: movedSinceCenter,
    }),
    moving: () => move !== undefined && !move.handedOver,
    movedByHand: () => movedSinceCenter,
    destroy() {
      stopPlacing();
      stopWatchingFreeArea();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerEnd);
      canvas.removeEventListener("pointercancel", onPointerEnd);
      canvas.removeEventListener("wheel", takeOver);
    },
  };
}
