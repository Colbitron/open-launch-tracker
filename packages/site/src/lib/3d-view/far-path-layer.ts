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
// it is drawn as any launch is. It is prepared from when the mission is
// drawn, a slice of a few milliseconds at a time while the page is idle:
// planned a step at a time, its lines made a few at a time and drawn once,
// hidden, so that CesiumJS builds them. Until it is ready its line over the
// turning Earth stays, so no frame of a replay waits on it.
//
// CesiumJS only draws. The pieces near Earth are plain lines in the
// Earth-fixed frame; those far out are given Earth's turn since T-zero as
// their primitive's model matrix, as the paths about a frame center are
// (frame-center-layer.ts), so nothing of them is built again as the
// mission clock runs. A piece in the band is made again from its vertices
// (`blendedLineAt`), but only once it would have moved by a quarter
// of a CSS pixel where the camera sees it, and at most four a frame, the
// furthest behind first, so a paused view builds nothing and a fast replay
// little each frame. The lines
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
  bandMovedM,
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
  /** The vehicles whose paths are drawn now, of those ready. */
  setVehiclesShown: (vehicleIds: readonly string[]) => void;
  /** Whether a vehicle's path is prepared and can be drawn at once. */
  ready: (vehicleId: string) => boolean;
  /** Called once more vehicles' paths are ready. */
  setOnReady: (callback: () => void) => void;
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
  /** The moment it was made for. */
  madeForSeconds: number;
  /** Where its vertices lie, to judge how far the camera is from it. */
  readonly middleM: Cartesian3;
  readonly radiusM: number;
}

/** A vehicle's path as built: its pieces near and far, and in the band. */
interface VehicleShown {
  readonly fixed: ShownLine[];
  readonly turned: ShownLine[];
  readonly between: readonly BetweenShown[];
}

/**
 * How far a piece in the band may lag where it should be drawn, in CSS
 * pixels where the camera sees it, before it is made again.
 */
const MOST_LAG_PX = 0.25;
/** The nearest the camera is taken to be to a piece, so a lag stays finite. */
const NEAREST_M = 100;
/** The most pieces in the band made again in one frame. */
const MOST_REMAKES_PER_FRAME = 4;
/** The longest slice of preparing, in milliseconds. */
const SLICE_MS = 8;
/** How long preparing waits for an idle moment before it takes a slice anyway. */
const IDLE_WAIT_MS = 200;
/** Where a line hidden by its material is drawn from and to: past its end. */
const HIDDEN_SHARE = 2;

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

  /**
   * A line, added to the scene with the trajectory's material: hidden by
   * its material while it is prepared ahead of being shown (`prepare`),
   * since CesiumJS builds a primitive only once it is drawn.
   */
  const add = (
    line: DrawnLine,
    overEarth: boolean,
    hidden = false,
  ): ShownLine => {
    const each = shownLine(line, colors);
    // A line far out is not to be told from the ground; one near Earth
    // keeps the rule the lines over the turning Earth keep.
    if (!overEarth) each.uniforms.skyRule = 0;
    if (hidden) {
      each.uniforms.drawnFromShare = HIDDEN_SHARE;
      each.uniforms.drawnToShare = HIDDEN_SHARE;
    }
    root.add(each.primitive);
    return each;
  };

  /**
   * Each vehicle's path as prepared so far: planned a step at a time, then
   * its lines made a few at a time, then drawn once hidden so that CesiumJS
   * builds them, all while the page is idle, so that no frame waits on it.
   */
  let prepared = new Map<
    string,
    {
      made: VehicleShown | undefined;
      toMake: (() => void)[];
      /** Whether its last lines have been drawn once, hidden. */
      ready: boolean;
      awaitingFrame: boolean;
    }
  >();
  let onReady: () => void = () => undefined;

  /** Every line of a vehicle as prepared. */
  const linesOf = (vehicle: VehicleShown) => [
    ...vehicle.fixed,
    ...vehicle.turned,
    ...vehicle.between.flatMap(({ shown }) =>
      shown === undefined ? [] : [shown],
    ),
  ];

  /** Does what preparing is left for as long as `budgetMs` allows. */
  const prepare = (budgetMs: number) => {
    if (paths === undefined) return;
    const endMs = performance.now() + budgetMs;
    for (const vehicleId of paths.vehicleIds) {
      let state = prepared.get(vehicleId);
      if (state === undefined) {
        state = {
          made: undefined,
          toMake: [],
          ready: false,
          awaitingFrame: false,
        };
        prepared.set(vehicleId, state);
      }
      if (state.ready || state.awaitingFrame) continue;
      while (state.made === undefined && performance.now() < endMs) {
        if (!paths.step(vehicleId)) continue;
        const path = paths.pathOf(vehicleId);
        const index = paths.vehicleIds.indexOf(vehicleId);
        const made: VehicleShown = {
          fixed: [],
          turned: [],
          between: (path?.between ?? []).map((blended) => ({
            blended: { ...blended, line: forVehicle(blended.line, index) },
            shown: undefined,
            madeForSeconds: Number.NaN,
            ...extentOf(blended.earthFixedPositionsM),
          })),
        };
        state.made = made;
        state.toMake = [
          ...(path?.near ?? []).map((line) => () => {
            made.fixed.push(add(forVehicle(line, index), true, true));
          }),
          ...(path?.far ?? []).map((line) => () => {
            made.turned.push(add(forVehicle(line, index), false, true));
          }),
          ...made.between.map((piece) => () => {
            remake(piece, seconds ?? 0, true);
          }),
        ];
      }
      while (state.toMake.length > 0 && performance.now() < endMs) {
        state.toMake.shift()?.();
      }
      if (state.made !== undefined && state.toMake.length === 0) {
        state.awaitingFrame = true;
      }
      scene.requestRender();
      if (performance.now() >= endMs) break;
    }
    schedule();
  };

  let scheduled = false;
  /** Asks for the next slice of preparing, while there is any left. */
  const schedule = () => {
    if (
      scheduled ||
      paths === undefined ||
      paths.vehicleIds.every(
        (vehicleId) =>
          prepared.get(vehicleId)?.ready === true ||
          prepared.get(vehicleId)?.awaitingFrame === true,
      )
    ) {
      return;
    }
    scheduled = true;
    const run = (budgetMs: number) => {
      scheduled = false;
      prepare(budgetMs);
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(
        (deadline) => {
          run(
            deadline.didTimeout
              ? SLICE_MS
              : Math.min(deadline.timeRemaining(), SLICE_MS),
          );
        },
        { timeout: IDLE_WAIT_MS },
      );
    } else {
      setTimeout(() => {
        run(SLICE_MS);
      }, 0);
    }
  };

  // After a frame has drawn a vehicle's last lines once, hidden, so that
  // CesiumJS has built them: it is ready, and its lines hide until shown.
  const stopNoticingFrames = scene.postRender.addEventListener(() => {
    let any = false;
    for (const [vehicleId, state] of prepared) {
      if (!state.awaitingFrame || state.made === undefined) continue;
      state.awaitingFrame = false;
      state.ready = true;
      for (const { primitive, uniforms } of linesOf(state.made)) {
        primitive.show = false;
        uniforms.drawnFromShare = 0;
        uniforms.drawnToShare = 1;
      }
      built.set(vehicleId, state.made);
      any = true;
    }
    if (any) {
      update();
      onReady();
    }
  });

  /** Makes a piece in the band again, as drawn at the moment on show. */
  const remake = (piece: BetweenShown, at: number, hidden = false) => {
    if (piece.shown !== undefined) root.remove(piece.shown.primitive);
    piece.shown = add(blendedLineAt(piece.blended, at), false, hidden);
    piece.madeForSeconds = at;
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
    for (const [vehicleId, vehicle] of built) {
      const on = showing.includes(vehicleId);
      for (const each of [...vehicle.fixed, ...vehicle.turned]) {
        each.primitive.show = on;
        if (on) setFlown(each);
      }
      for (const each of vehicle.turned)
        each.primitive.modelMatrix = turnedMatrix;
      for (const piece of vehicle.between) {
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
    const frustum = scene.camera.frustum;
    const heightPx = scene.canvas.clientHeight;
    const fovyRad =
      frustum instanceof PerspectiveFrustum ? frustum.fovy : undefined;
    const focalPx =
      fovyRad === undefined || !(heightPx > 0)
        ? undefined
        : heightPx / (2 * Math.tan(fovyRad / 2));
    const lagging: { piece: BetweenShown; lagPx: number }[] = [];
    for (const vehicleId of shownIds) {
      for (const piece of built.get(vehicleId)?.between ?? []) {
        if (piece.madeForSeconds === seconds) continue;
        const lagM = bandMovedM(piece.blended, piece.madeForSeconds, seconds);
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
        if (lagPx > MOST_LAG_PX) lagging.push({ piece, lagPx });
      }
    }
    // The furthest behind first, a few a frame, so that a fast replay
    // costs each frame little; the rest in the frames after.
    lagging.sort((a, b) => b.lagPx - a.lagPx);
    for (const { piece } of lagging.slice(0, MOST_REMAKES_PER_FRAME)) {
      remake(piece, seconds);
    }
    if (lagging.length > MOST_REMAKES_PER_FRAME) scene.requestRender();
  });

  return {
    show(next) {
      if (next === paths) return;
      root.removeAll();
      built = new Map();
      prepared = new Map();
      paths = next;
      update();
      schedule();
    },
    ready: (vehicleId) => built.has(vehicleId),
    setOnReady(callback) {
      onReady = callback;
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
      stopNoticingFrames();
      paths = undefined;
      built = new Map();
      prepared = new Map();
      if (!scene.isDestroyed()) scene.primitives.remove(root);
    },
  };
}
