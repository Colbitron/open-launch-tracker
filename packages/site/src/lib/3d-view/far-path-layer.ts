// Draws the paths of the vehicles that go far from Earth with Earth or a
// vehicle as the view center, each point in the frame its own distance
// from Earth calls for (frame-center.ts, `planFarPath`, `drawnPlaceAt`):
// nearer than 90,000 km over the turning Earth, as every launch's lines;
// beyond 110,000 km in the frame that does not turn with Earth, so Orion's
// path to the Moon is the loop it flew; and in the band between, a blend
// of the two, so the line has no seam. A point once flown never moves as
// the vehicle crosses the band, outbound or back.
//
// A vehicle's path is drawn here, whole, in place of its line over the
// turning Earth (mission-layer.ts, `setLinesDrawnElsewhere`), from its
// last point before it first goes into the band (`FarPaths`); until then
// it is drawn as any launch is, and nothing of it is planned or built.
//
// CesiumJS only draws. The pieces near Earth are plain lines in the
// Earth-fixed frame; those far out are given Earth's turn since T-zero as
// their primitive's model matrix, as the paths about a frame center are
// (frame-center-layer.ts), so nothing of them is built again as the
// mission clock runs. A piece in the band is made again from its vertices
// (`blendedLineAt`), but only once it would have moved by a quarter
// of a CSS pixel where the camera sees it, so a paused view builds nothing
// and a replay builds a few hundred vertices at most each frame. The lines
// have the trajectory's own material, flown wide and ahead narrow, and in
// a preview nothing after the live moment is drawn as flown.
import {
  Cartesian3,
  Color,
  Matrix4,
  PerspectiveFrustum,
  PrimitiveCollection,
} from "cesium";
import type { Scene } from "cesium";
import { earthRotationAngleRad } from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import {
  BLEND_TO_M,
  blendedLineAt,
  drawnPlaceAt,
  forVehicle,
  verticesAt,
} from "#lib/3d-view/frame-center.js";
import type { BlendedLine, FarPaths } from "#lib/3d-view/frame-center.js";
import type { DrawnLine } from "#lib/3d-view/mission-drawing.js";
import { lengthShareAt } from "#lib/3d-view/mission-drawing.js";
import { shownLine } from "#lib/3d-view/mission-layer.js";
import type { ShownLine } from "#lib/3d-view/mission-layer.js";
import type { MissionLook } from "#lib/3d-view/mission-look.js";
import type { LineColors } from "#lib/3d-view/trajectory-line-material.js";

export interface FarPathLayer {
  /** Draws a mission's paths far from Earth; undefined draws none. */
  show: (paths: FarPaths | undefined) => void;
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /** The live moment, in a preview; undefined otherwise. */
  setLiveClockSeconds: (liveClockSeconds: number | undefined) => void;
  /** The vehicles whose paths are drawn now, of those that go far. */
  setVehiclesShown: (vehicleIds: readonly string[]) => void;
  /**
   * Where a vehicle drawn here is shown at the live moment, in a preview:
   * its place then, drawn as the moment on show draws a point of its
   * path, which is where the flown part ends. Undefined where none of the
   * vehicles is drawn here, or there is no live moment.
   */
  placeLive: (
    vehicleIds: readonly string[],
    earthFixedPositionM: Vector3,
  ) => Vector3 | undefined;
  destroy: () => void;
}

/** A piece in the band, and the line last made of it. */
interface BetweenShown {
  readonly blended: BlendedLine;
  shown: ShownLine | undefined;
  /** Earth's turn at the moment it was made for. */
  madeForRad: number;
  /** Where its vertices lie, to judge how far the camera is from it. */
  readonly middleM: Cartesian3;
  readonly radiusM: number;
}

/** A vehicle's path as built: its pieces near and far, and in the band. */
interface VehicleShown {
  readonly fixed: readonly ShownLine[];
  readonly turned: readonly ShownLine[];
  readonly between: readonly BetweenShown[];
}

/**
 * How far a piece in the band may lag where it should be drawn, in CSS
 * pixels where the camera sees it, before it is made again.
 */
const MOST_LAG_PX = 0.25;
/** The nearest the camera is taken to be to a piece, so a lag stays finite. */
const NEAREST_M = 100;

/** Where a line's vertices lie: their middle and how far they reach from it. */
function extentOf(positionsM: Float64Array): {
  middleM: Cartesian3;
  radiusM: number;
} {
  const count = positionsM.length / 3;
  const middle = [0, 0, 0];
  for (let index = 0; index < count; index += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      middle[axis] = (middle[axis] ?? 0) + (positionsM[3 * index + axis] ?? 0);
    }
  }
  const middleM = new Cartesian3(
    (middle[0] ?? 0) / count,
    (middle[1] ?? 0) / count,
    (middle[2] ?? 0) / count,
  );
  let radiusM = 0;
  for (let index = 0; index < count; index += 1) {
    radiusM = Math.max(
      radiusM,
      Math.hypot(
        (positionsM[3 * index] ?? 0) - middleM.x,
        (positionsM[3 * index + 1] ?? 0) - middleM.y,
        (positionsM[3 * index + 2] ?? 0) - middleM.z,
      ),
    );
  }
  return { middleM, radiusM };
}

/** Draws a mission's paths far from Earth in a scene, in the mission's look. */
export function createFarPathLayer(
  scene: Scene,
  look: MissionLook,
): FarPathLayer {
  const colors: LineColors = {
    flown: Color.fromCssColorString(look.flown),
    ahead: Color.fromCssColorString(look.ahead),
    casing: Color.fromCssColorString(look.casing),
  };
  const root = scene.primitives.add(new PrimitiveCollection());

  let paths: FarPaths | undefined;
  let built = new Map<string, VehicleShown>();
  let shownIds: readonly string[] = [];
  let seconds: number | undefined;
  let liveSeconds: number | undefined;
  /** Earth's turn since T-zero at the moment on show, as a model matrix. */
  const turnedMatrix = new Matrix4();

  /** Nothing after the live moment is flown. */
  const flownSeconds = () =>
    seconds !== undefined && liveSeconds !== undefined && liveSeconds < seconds
      ? liveSeconds
      : seconds;

  const setFlown = ({ line, uniforms }: ShownLine) => {
    const flown = flownSeconds();
    if (flown === undefined) return;
    uniforms.flownShare = lengthShareAt(line, verticesAt(line, flown));
  };

  /** A line, added to the scene with the trajectory's material. */
  const add = (line: DrawnLine, overEarth: boolean): ShownLine => {
    const each = shownLine(line, colors);
    // A line far out is not to be told from the ground; one near Earth
    // keeps the rule the lines over the turning Earth keep.
    if (!overEarth) each.uniforms.skyRule = 0;
    root.add(each.primitive);
    return each;
  };

  /** A vehicle's path, planned and built on first showing. */
  const builtFor = (vehicleId: string): VehicleShown | undefined => {
    const existing = built.get(vehicleId);
    if (existing !== undefined) return existing;
    const path = paths?.pathOf(vehicleId);
    if (path === undefined || paths === undefined) return undefined;
    const index = paths.vehicleIds.indexOf(vehicleId);
    const made: VehicleShown = {
      fixed: path.near.map((line) => add(forVehicle(line, index), true)),
      turned: path.far.map((line) => add(forVehicle(line, index), false)),
      between: path.between.map((blended) => ({
        blended: { ...blended, line: forVehicle(blended.line, index) },
        shown: undefined,
        madeForRad: Number.NaN,
        ...extentOf(blended.earthFixedPositionsM),
      })),
    };
    built.set(vehicleId, made);
    return made;
  };

  /** Makes a piece in the band again, as drawn at the moment on show. */
  const remake = (piece: BetweenShown, at: number) => {
    if (piece.shown !== undefined) root.remove(piece.shown.primitive);
    piece.shown = add(blendedLineAt(piece.blended, at), false);
    piece.madeForRad = earthRotationAngleRad(at);
    setFlown(piece.shown);
  };

  /** Brings the drawing to the moment on show; asks for a frame. */
  const update = () => {
    if (paths === undefined) return;
    const showing = seconds === undefined ? [] : shownIds;
    if (seconds !== undefined) {
      const turn = -earthRotationAngleRad(seconds);
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      Matrix4.clone(
        new Matrix4(
          ...[cos, -sin, 0, 0],
          ...[sin, cos, 0, 0],
          ...[0, 0, 1, 0],
          ...[0, 0, 0, 1],
        ),
        turnedMatrix,
      );
    }
    for (const vehicleId of showing) builtFor(vehicleId);
    for (const [vehicleId, vehicle] of built) {
      const on = showing.includes(vehicleId);
      for (const each of [...vehicle.fixed, ...vehicle.turned]) {
        each.primitive.show = on;
        if (on) setFlown(each);
      }
      for (const each of vehicle.turned)
        each.primitive.modelMatrix = turnedMatrix;
      for (const piece of vehicle.between) {
        if (on && piece.shown === undefined && seconds !== undefined) {
          remake(piece, seconds);
        }
        if (piece.shown !== undefined) {
          piece.shown.primitive.show = on;
          if (on) setFlown(piece.shown);
        }
      }
    }
    scene.requestRender();
  };

  // Before each frame: each piece in the band shown is made again where it
  // has fallen behind the moment on show by more than MOST_LAG_PX.
  const stopPreparingFrames = scene.preRender.addEventListener(() => {
    if (seconds === undefined || built.size === 0) return;
    const nowRad = earthRotationAngleRad(seconds);
    const frustum = scene.camera.frustum;
    const heightPx = scene.canvas.clientHeight;
    const fovyRad =
      frustum instanceof PerspectiveFrustum ? frustum.fovy : undefined;
    const focalPx =
      fovyRad === undefined || !(heightPx > 0)
        ? undefined
        : heightPx / (2 * Math.tan(fovyRad / 2));
    for (const vehicleId of shownIds) {
      for (const piece of built.get(vehicleId)?.between ?? []) {
        // A point in the band moves at most its distance from Earth's
        // center times Earth's turn since the piece was made.
        const lagM = BLEND_TO_M * Math.abs(nowRad - piece.madeForRad);
        if (!(lagM > 0)) continue;
        const fromCameraM = Math.max(
          Cartesian3.distance(scene.camera.positionWC, piece.middleM) -
            piece.radiusM,
          NEAREST_M,
        );
        const lagPx =
          focalPx === undefined
            ? Number.POSITIVE_INFINITY
            : (lagM / fromCameraM) * focalPx;
        if (lagPx > MOST_LAG_PX) remake(piece, seconds);
      }
    }
  });

  return {
    show(next) {
      if (next === paths) return;
      root.removeAll();
      built = new Map();
      paths = next;
      update();
    },
    setMissionClockSeconds(missionClockSeconds) {
      if (missionClockSeconds === seconds) return;
      seconds = missionClockSeconds;
      update();
    },
    setLiveClockSeconds(liveClockSeconds) {
      if (liveClockSeconds === liveSeconds) return;
      liveSeconds = liveClockSeconds;
      update();
    },
    setVehiclesShown(vehicleIds) {
      if (vehicleIds.join("\n") === shownIds.join("\n")) return;
      shownIds = vehicleIds;
      update();
    },
    placeLive(vehicleIds, earthFixedPositionM) {
      if (
        seconds === undefined ||
        liveSeconds === undefined ||
        !vehicleIds.some((vehicleId) => shownIds.includes(vehicleId))
      ) {
        return undefined;
      }
      return drawnPlaceAt(earthFixedPositionM, liveSeconds, seconds);
    },
    destroy() {
      stopPreparingFrames();
      paths = undefined;
      built = new Map();
      if (!scene.isDestroyed()) scene.primitives.remove(root);
    },
  };
}
