// The 3D view's way in to CesiumJS. The 3D view component loads this module
// with a dynamic import, in the browser only, so prerendering never runs
// CesiumJS and the JavaScript a page starts with does not carry it. It puts
// a viewer together from parts that each do one job:
//
// - globe.ts               the CesiumJS viewer itself, by the project's rules;
// - pixel-density.ts       drawing at the screen's pixel density;
// - free-area.ts           the part of the canvas the interface leaves free;
// - view-center-camera.ts  the camera: the whole Earth, or with a vehicle;
// - keyboard-camera.ts     the keys that turn the camera and move it nearer;
// - pick-by-pointer.ts     a click or a tap on a vehicle, told to the page;
// - camera-inertia.ts      the reduced-motion preference;
// - day-night.ts           the Sun's light, and the Earth at night;
// - drawing-stops.ts       reporting a failed frame or a lost WebGL context;
// - mission-layer.ts       a mission's trajectories and markers, and with
//                          vehicle-models.ts its vehicles' 3D models;
// - frame-center-layer.ts  the L2 and Moon views: the paths about the L2
//                          point, in the Sun-Earth rotating frame, or with
//                          the Moon, relative to Earth in a frame that does
//                          not turn, and their marks;
// - far-path-layer.ts      with Earth or a vehicle as the center, the paths
//                          of vehicles that go far from Earth, each point
//                          in the frame its own distance calls for;
// - moon-layer.ts          the Moon and its orbit, on every mission.
//
// It also passes on planMissionDrawing, from mission-drawing.ts, and
// planFramePath, farPathsOf, sunEarthL2Center and moonCenter, from
// frame-center.ts, so that the flight-model library's sampling arrives
// with the viewer and is not in the JavaScript every page starts with.
import { followMotionPreference } from "#lib/3d-view/camera-inertia.js";
import { lightByTheSun } from "#lib/3d-view/day-night.js";
import type { DayNightOptions } from "#lib/3d-view/day-night.js";
import { reportWhenDrawingStops } from "#lib/3d-view/drawing-stops.js";
import type { DrawingStopsReports } from "#lib/3d-view/drawing-stops.js";
import { watchFreeArea } from "#lib/3d-view/free-area.js";
import { createGlobeViewer } from "#lib/3d-view/globe.js";
import { moveCameraByKeyboard } from "#lib/3d-view/keyboard-camera.js";
import type { GlobeOptions } from "#lib/3d-view/globe.js";
import { createFrameCenterLayer } from "#lib/3d-view/frame-center-layer.js";
import type { FrameCenterOnShow } from "#lib/3d-view/frame-center-layer.js";
import { FAR_FROM_EARTH_M } from "#lib/3d-view/camera-pose.js";
import { createFarPathLayer } from "#lib/3d-view/far-path-layer.js";
import type { FarPaths } from "#lib/3d-view/frame-center.js";
import { createMissionLayer } from "#lib/3d-view/mission-layer.js";
import { createMoonLayer } from "#lib/3d-view/moon-layer.js";
import type { MoonOnShow } from "#lib/3d-view/moon-layer.js";
import { pickByPointer } from "#lib/3d-view/pick-by-pointer.js";
import type { MarkerRole, MissionOnShow } from "#lib/3d-view/mission-layer.js";
import type { VehicleDisplay } from "#lib/vehicle-display.js";
import { readMissionLook } from "#lib/3d-view/mission-look.js";
import { drawAtScreenDensity } from "#lib/3d-view/pixel-density.js";
import { keepCameraWithCenter } from "#lib/3d-view/view-center-camera.js";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { CameraState } from "#lib/3d-view/view-center-camera.js";
import type { CenteredView, ViewCenter } from "#lib/mission/view-center.js";

export type {
  CameraState,
  FrameCenterOnShow,
  MarkerRole,
  MissionOnShow,
  MoonOnShow,
};

export { planMissionDrawing } from "#lib/3d-view/mission-drawing.js";
export {
  farPathsOf,
  forVehicle,
  moonCenter,
  moonPathOf,
  planFramePath,
  sunEarthL2Center,
} from "#lib/3d-view/frame-center.js";

/**
 * What a viewer needs. If it stops drawing after it was created, onFailure
 * or onContextLost is called: only one of the two, only once, and never
 * from inside CesiumJS's own callbacks, so either may destroy the viewer.
 */
export interface ViewerOptions
  extends GlobeOptions, DayNightOptions, DrawingStopsReports {
  /** The accessible name of the canvas. */
  canvasLabel: string;
  /**
   * The credit for the Moon's imagery, as plain text, shown beside the
   * Earth's while the Moon is drawn.
   */
  moonImageryCredit: string;
  /**
   * The id of the element whose text says which keys move the camera: the
   * canvas's description.
   */
  keysHintId: string;
  /**
   * The element laid over the part of the canvas the interface does not
   * cover (free-area.ts). The whole Earth is fitted to it, a vehicle that
   * is the view center is put in the middle of it, and the text beside a
   * marker is kept inside it.
   */
  freeArea: HTMLElement;
  /**
   * Told when the viewer picks a vehicle on the globe, with a click or a
   * tap on its marker or on the text beside it: the vehicles there, in the
   * mission's order, which are several while they share a marker. The
   * view does nothing more about it: the page chooses the view center.
   */
  onPick: (vehicleIds: readonly string[]) => void;
  /**
   * Told when the viewer has moved the camera by hand and it has come to
   * rest, never for the camera's own moves (view-center-camera.ts).
   */
  onCameraMoved: () => void;
  /**
   * Told which vehicles are out of view, in the mission's order, whenever
   * that changes: those with a position at the moment on show whose marker
   * is behind Earth or outside the free part of the canvas (in-view.ts). A
   * new viewer starts with none. It is told while a frame is drawn, so it
   * must only take note.
   */
  onOutOfView: (vehicleIds: readonly string[]) => void;
  /**
   * How vehicles are drawn to start with (vehicle-display.ts): given when
   * the viewer is made, so that no model's file is asked for before the
   * viewer's choice is known.
   */
  vehicleDisplay: VehicleDisplay;
  /**
   * The camera of an earlier viewer, from its `cameraState()`: the view
   * center and the viewer's distance and angle carry on from it, as after a
   * lost WebGL context.
   */
  camera?: CameraState | undefined;
}

export interface ViewerHandle {
  /** Changes the accessible name of the canvas. */
  setCanvasLabel: (label: string) => void;
  /**
   * Draws a mission's trajectories, in place of any drawn before, at the
   * mission-clock time last set. Undefined shows the bare globe.
   * `missionKey` tells one mission from another: when it changes, a mission
   * has arrived, and the whole Earth is shown, turned to the side its
   * vehicles are on, unless the camera has been moved by hand.
   */
  drawMission: (
    mission: MissionOnShow | undefined,
    missionKey?: string,
    frameCenter?: FrameCenterOnShow,
    /** The Moon, where the mission's files place it. */
    moon?: MoonOnShow,
    /**
     * The paths of the vehicles that go far from Earth (frame-center.ts,
     * `farPathsOf`), each drawn point by point in place of its line over
     * the turning Earth once its vehicle first nears the band.
     */
    farPaths?: FarPaths,
  ) => void;
  /**
   * Moves the mission on show to a mission-clock time: its markers, and
   * which part of each trajectory is flown. With undefined no vehicle has a
   * position, and each trajectory is drawn from its start, as still ahead.
   */
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /**
   * Tells the drawing the live moment on the mission clock, while the
   * mission is viewed in preview; undefined otherwise. Each vehicle is
   * then marked where it is at the live moment as well, and nothing after
   * that place is drawn as flown. The camera stays with the moment on
   * show.
   */
  setLiveClockSeconds: (liveClockSeconds: number | undefined) => void;
  /**
   * Lights the globe from where the Sun is at the moment on show, given in
   * milliseconds since the Unix epoch; with undefined, as with no mission,
   * from where it is at the present (day-night.ts).
   */
  setMomentOnShow: (momentMs: number | undefined) => void;
  /**
   * Shows the night imagery on Earth's night side, or takes it away: the
   * viewer's choice (day-night.ts).
   */
  setNightImagery: (wanted: boolean) => void;
  /**
   * Switches the viewer's "Data saver" on or off: while it is on, nothing
   * sharper than what the site holds is asked for (imagery-reachable.ts);
   * switched off, the view sharpens where it is (day-night.ts).
   */
  setDataSaver: (on: boolean) => void;
  /**
   * How vehicles are drawn, as markers, as 3D models or as both, and how
   * large the models are: the viewer's choices (vehicle-display.ts).
   */
  setVehicleDisplay: (display: VehicleDisplay) => void;
  /**
   * Makes Earth or a vehicle of the mission on show the view center. The
   * camera moves there, keeping the new center in view, or is put there at
   * once if reduced motion is asked for.
   */
  setViewCenter: (center: ViewCenter) => void;
  /**
   * Stops keeping the whole Earth in view as the canvas changes size, as
   * the first move of the camera by hand also does. Call it before placing
   * the camera anywhere else.
   */
  stopFittingWholeEarth: () => void;
  /**
   * Puts the camera about a center as a viewer left it, once that center is
   * the view center (view-center-camera.ts, `restoreView`).
   */
  restoreCameraView: (restore: CenteredView) => void;
  /**
   * The camera's zoom and angle about the view center now, with the center
   * they are about; undefined while the camera places itself, as with the
   * whole Earth fitted to the view.
   */
  cameraView: () => CenteredView | undefined;
  /**
   * Whether the viewer has moved the camera by hand since the view center
   * was last set (view-center-camera.ts, `movedByHand`).
   */
  cameraMovedByHand: () => boolean;
  /** The camera's state, for a viewer made in this one's place. */
  cameraState: () => CameraState;
  /**
   * Gives the canvas the keyboard's focus, without scrolling the page to
   * it: for a control over the view that goes while it has the focus.
   */
  focus: () => void;
  /**
   * Stops drawing and frees everything the viewer holds, its WebGL context
   * included. It does not throw: if a part fails to let go, the rest are
   * freed all the same and the failure goes to the console.
   */
  destroy: () => void;
}

/**
 * The canvas takes the keyboard's focus, so that the keys can move the
 * camera as a pointer does (keyboard-camera.ts). To assistive technology it
 * is an application, which is what hands it the arrow keys, named by what
 * it shows and described by which keys do what.
 */
function describeCanvas(
  canvas: HTMLCanvasElement,
  label: string,
  keysHintId?: string,
): void {
  canvas.setAttribute("role", "application");
  canvas.setAttribute("aria-label", label);
  if (keysHintId !== undefined) {
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-describedby", keysHintId);
  }
}

/**
 * Creates the CesiumJS viewer by the project's rules. Call it after
 * loadStyles, in cesium-files.ts, has resolved. Throws if CesiumJS cannot
 * start, for instance when WebGL is unavailable; whatever had been made by
 * then is released first.
 */
export function createViewer(options: ViewerOptions): ViewerHandle {
  const { viewer, earthImagery } = createGlobeViewer(options);
  const { scene, canvas } = viewer;

  // What each part set up, undone newest first, and then the viewer
  // itself, with its WebGL context. Every step runs even if one before it
  // throws, so nothing is left holding the canvas. Returns what failed.
  const undo: (() => void)[] = [];
  const release = (): unknown[] => {
    const failures: unknown[] = [];
    // CesiumJS's destroy leaves the canvas's WebGL context alive until it is
    // collected, and a page that moves between globe pages and text pages
    // would hold one more each time, past the browser's limit. The canvas
    // returns the context it already has, so it is taken before destroy and
    // given back after.
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    const steps = [
      ...undo.reverse(),
      () => {
        viewer.destroy();
      },
      () => {
        context?.getExtension("WEBGL_lose_context")?.loseContext();
      },
    ];
    for (const step of steps) {
      try {
        step();
      } catch (cause) {
        failures.push(cause);
      }
    }
    undo.length = 0;
    return failures;
  };

  try {
    undo.push(drawAtScreenDensity(viewer));
    const dayNight = lightByTheSun(viewer, earthImagery, options);
    undo.push(dayNight.destroy);
    describeCanvas(canvas, options.canvasLabel, options.keysHintId);
    const freeArea = watchFreeArea(options.container, options.freeArea);
    undo.push(freeArea.destroy);
    const camera = keepCameraWithCenter(
      viewer,
      freeArea,
      options.camera,
      options.onCameraMoved,
    );
    undo.push(camera.destroy);
    undo.push(moveCameraByKeyboard(canvas, camera, options.onFailure));
    undo.push(followMotionPreference(scene.screenSpaceCameraController));
    undo.push(reportWhenDrawingStops(scene, canvas, options));
    // Made first, so that before each frame its marks are placed before the
    // mission layer places its markers' texts clear of them; and drawn
    // first, under the markers.
    const moonLayer = createMoonLayer(
      viewer,
      options.siteRoot,
      options.moonImageryCredit,
      readMissionLook(options.container).ahead,
    );
    undo.push(moonLayer.destroy);
    const frames = createFrameCenterLayer(
      scene,
      readMissionLook(options.container),
      freeArea,
      moonLayer.sphere,
    );
    undo.push(frames.destroy);
    const farFromEarth = createFarPathLayer(
      scene,
      readMissionLook(options.container),
    );
    undo.push(farFromEarth.destroy);
    const mission = createMissionLayer(
      scene,
      readMissionLook(options.container),
      freeArea,
      options.onOutOfView,
      options.siteRoot,
      options.vehicleDisplay,
      {
        surfacesTaken: frames.surfaces,
        moving: camera.moving,
        placeLive: (vehicleIds, positionM) =>
          frames.placeLive(vehicleIds, positionM) ??
          farFromEarth.placeLive(vehicleIds, positionM),
        moon: moonLayer.sphere,
      },
    );
    undo.push(mission.destroy);
    frames.setMarkerSpots(mission.markerSpots);
    // The vehicles whose paths the frame center draws, and what of it is
    // drawn: with the frame center as the view center, its paths and marks,
    // and of the mission layer those vehicles' markers alone; with one of
    // those vehicles as the center far from Earth, for L2, its path about
    // L2 in place of its line over the turning Earth. Otherwise, with Earth
    // or a vehicle as the center, each vehicle that goes far from Earth has
    // its whole path drawn point by point (far-path-layer.ts) from its last
    // point before it first nears the band, in place of its line over the
    // turning Earth; before then, and for every launch that stays near
    // Earth, the lines are drawn over the turning Earth as they always were.
    let framePaths: readonly string[] = [];
    /** Which frame center the mission offers: L2 or the Moon. */
    let frameKind: string | undefined;
    /** The paths that go far from Earth (`farPathsOf`). */
    let farPaths: FarPaths | undefined;
    let center: ViewCenter = { kind: "earth" };
    let seconds: number | undefined;
    let vehicles: MissionOnShow["drawing"]["vehicles"] = [];
    /** Where a vehicle is at the moment on show, if it has a position. */
    const placedNow = (vehicleId: string) => {
      if (seconds === undefined) return undefined;
      const positions = vehicles.find(
        ({ trajectory }) => trajectory.vehicleId === vehicleId,
      );
      const at =
        positions === undefined
          ? undefined
          : vehiclePositionAt(positions, seconds);
      return at !== undefined &&
        (at.state === "flying" || at.state === "at-rest")
        ? at.sample.earthFixed.positionM
        : undefined;
    };
    /** Whether a vehicle is far from Earth at the moment on show. */
    const farFromEarthNow = (vehicleId: string) => {
      const at = placedNow(vehicleId);
      return at !== undefined && Math.hypot(...at) > FAR_FROM_EARTH_M;
    };
    /**
     * Whether a vehicle's path is drawn point by point now: from its point
     * before the band, once it is prepared; until then its line over the
     * turning Earth stays.
     */
    const pointByPointNow = (vehicleId: string) => {
      const from = farPaths?.drawnFromSeconds.get(vehicleId);
      return (
        from !== undefined &&
        seconds !== undefined &&
        seconds >= from &&
        placedNow(vehicleId) !== undefined &&
        farFromEarth.ready(vehicleId)
      );
    };
    const showFrameCenter = () => {
      let shown: "off" | "path" | "all" = "off";
      if (framePaths.length > 0 && center.kind === frameKind) {
        shown = "all";
      } else if (
        frameKind === "l2" &&
        center.kind === "vehicle" &&
        framePaths.includes(center.vehicleId) &&
        farFromEarthNow(center.vehicleId)
      ) {
        shown = "path";
      }
      const far =
        shown === "all"
          ? []
          : (farPaths?.vehicleIds ?? []).filter(
              (vehicleId) =>
                !(shown === "path" && framePaths.includes(vehicleId)) &&
                pointByPointNow(vehicleId),
            );
      farFromEarth.setVehiclesShown(far);
      mission.setLinesDrawnElsewhere(far);
      frames.setShown(shown);
      mission.setAboutFrameCenter(
        shown === "off"
          ? undefined
          : {
              vehicleIds: framePaths,
              markersOnly: shown === "all",
              linesHidden: shown === "all" && frameKind === "moon",
            },
      );
    };
    farFromEarth.setOnReady(showFrameCenter);

    undo.push(
      pickByPointer(
        canvas,
        mission.vehiclesAt,
        options.onPick,
        options.onFailure,
      ),
    );

    return {
      setCanvasLabel(label) {
        describeCanvas(canvas, label);
      },
      drawMission(shown, missionKey, frameCenter, moon, far) {
        const about = shown === undefined ? undefined : frameCenter;
        farPaths = shown === undefined ? undefined : far;
        mission.show(shown);
        frames.show(about);
        farFromEarth.show(farPaths);
        moonLayer.show(shown === undefined ? undefined : moon);
        framePaths = about?.vehicleIds ?? [];
        frameKind = about?.center.kind;
        vehicles = shown?.drawing.vehicles ?? [];
        showFrameCenter();
        camera.setMission(
          shown?.drawing.vehicles,
          missionKey,
          about?.center,
          about?.vehicleIds,
        );
      },
      // The frame center first: the mission layer asks it where a live
      // marker goes in the frame drawn (`placeLive`).
      setMissionClockSeconds(missionClockSeconds) {
        frames.setMissionClockSeconds(missionClockSeconds);
        farFromEarth.setMissionClockSeconds(missionClockSeconds);
        moonLayer.setMissionClockSeconds(missionClockSeconds);
        seconds = missionClockSeconds;
        showFrameCenter();
        mission.setMissionClockSeconds(missionClockSeconds);
        camera.setMissionClockSeconds(missionClockSeconds);
      },
      setLiveClockSeconds(liveClockSeconds) {
        frames.setLiveClockSeconds(liveClockSeconds);
        farFromEarth.setLiveClockSeconds(liveClockSeconds);
        mission.setLiveClockSeconds(liveClockSeconds);
      },
      setMomentOnShow: dayNight.setMomentOnShow,
      setNightImagery: dayNight.setNightImagery,
      setDataSaver(on) {
        earthImagery.reachable.setDataSaver(on);
      },
      setVehicleDisplay: mission.setVehicleDisplay,
      setViewCenter(next) {
        center = next;
        showFrameCenter();
        camera.setCenter(next);
      },
      stopFittingWholeEarth: camera.stopFittingWholeEarth,
      restoreCameraView: camera.restoreView,
      cameraView: camera.view,
      cameraMovedByHand: camera.movedByHand,
      cameraState: camera.state,
      focus() {
        canvas.focus({ preventScroll: true });
      },
      destroy() {
        if (viewer.isDestroyed()) return;
        const failures = release();
        // For whoever looks into it. Not thrown: the caller is letting the
        // viewer go, often to make another, and everything else is freed.
        if (failures.length > 0) {
          console.warn("Part of the 3D view could not be released.", failures);
        }
      },
    };
  } catch (cause) {
    // The failure that stopped the viewer starting is the one to report;
    // any in releasing what was made would only hide it.
    release();
    throw cause;
  }
}
