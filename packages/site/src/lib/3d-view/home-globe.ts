// The home page's live globe (docs/spec/3d-view.md, "The home page's
// globe"): Earth alone, by the project's rules (globe.ts), lit by the Sun
// with the night imagery on its night side (day-night.ts), on a
// see-through canvas over the page's own sky, seen by the home page's one
// camera (src/lib/home/earth-view.ts). The canvas is a square around
// Earth, Earth in its middle, as large as the page's picture of Earth, so
// that the globe takes the picture's place with Earth in the same place
// and at the same size.
//
// It turns and does nothing else: no zoom and no move, since a larger
// Earth would come under the page's words. The page scrolls over it: a
// mouse wheel over it is kept from CesiumJS, and a finger drawn up or down
// scrolls the page while one drawn across turns Earth. With the canvas in
// the keyboard's focus the arrow keys turn it. It draws a frame only when
// something changes, and once a minute for the Sun.
//
// The same module draws the prepared pictures of Earth, with a moment
// given in place of the present and the canvas kept readable
// (make-earth-pictures.ts).
import { Cartesian3, Math as CesiumMath, SceneTransforms } from "cesium";
import type { PerspectiveFrustum } from "cesium";
import { followMotionPreference } from "#lib/3d-view/camera-inertia.js";
import { reportWhenDrawingStops } from "#lib/3d-view/drawing-stops.js";
import { createGlobeViewer } from "#lib/3d-view/globe.js";
import { lightByTheSun } from "#lib/3d-view/day-night.js";
import { moveCameraByKeyboard } from "#lib/3d-view/keyboard-camera.js";
import { drawAtScreenDensity } from "#lib/3d-view/pixel-density.js";
import { cameraPose, FIELD_OF_VIEW } from "#lib/home/earth-view.js";

export interface HomeGlobeOptions {
  /** The square the globe draws in, with Earth's disc in its middle. */
  container: HTMLElement;
  /** Where the globe's credits are written. */
  creditContainer: HTMLElement;
  /** The address of the site's root, ending in a slash. */
  siteRoot: string;
  /** The data host's root, as globe.ts takes it. */
  imageryDataRoot: string | undefined;
  /** The Earth imagery's credit, as plain text. */
  imageryCredit: string;
  /** The viewer's "Data saver", to start with. */
  dataSaver: boolean;
  /** Whether the night side shows the night imagery, to start with. */
  nightImagery: boolean;
  /**
   * Whether a pointer and the keyboard may turn Earth. A globe drawn for a
   * picture is not.
   */
  turnable: boolean;
  /** The canvas's name for assistive technology, once it can be turned. */
  canvasLabel: string;
  /** The id of the element that says which keys turn it. */
  keysHintId: string | undefined;
  /**
   * The moment the globe is lit for, in milliseconds since the Unix epoch;
   * the present, kept up with, if omitted.
   */
  momentMs?: number | undefined;
  /** Whether the canvas can be read back as a picture; false if omitted. */
  readableCanvas?: boolean | undefined;
  /** Told when CesiumJS fails after the globe was made. */
  onFailure: (cause: unknown) => void;
}

export interface HomeGlobe {
  readonly canvas: HTMLCanvasElement;
  /**
   * Resolves once a frame has been drawn with all the imagery the view
   * asks for, and the night side looks as it will stay.
   */
  readonly ready: Promise<void>;
  /**
   * Where a place on Earth's surface is on the canvas now, as a share of
   * its width across from its left edge and of its height down from its
   * top; undefined where Earth is in front of it.
   */
  whereIs: (
    latitudeDeg: number,
    longitudeDeg: number,
  ) => { readonly across: number; readonly down: number } | undefined;
  /** Tells `listener` after each frame drawn with the camera moved. */
  onTurned: (listener: () => void) => () => void;
  /** Lets the canvas take the keyboard's focus, or keeps it out of the Tab order. */
  setInTabOrder: (inOrder: boolean) => void;
  setNightImagery: (wanted: boolean) => void;
  setDataSaver: (on: boolean) => void;
  /** Draws a frame now, as a picture is made. */
  draw: () => void;
  destroy: () => void;
}

/**
 * The longest the globe waits, from when it is made, for its view's tiles
 * and its night side before it is shown, in milliseconds.
 */
const READY_WAIT_MS = 20_000;

/** How far one press of an arrow key turns Earth, in degrees. */
const KEY_TURN_DEG = 5;

/**
 * Makes the home page's globe in `options.container`. Throws if CesiumJS
 * cannot start, for instance when WebGL is unavailable, after letting go
 * of whatever had been made.
 */
export function createHomeGlobe(options: HomeGlobeOptions): HomeGlobe {
  const { viewer, earthImagery } = createGlobeViewer({
    container: options.container,
    creditContainer: options.creditContainer,
    siteRoot: options.siteRoot,
    imageryDataRoot: options.imageryDataRoot,
    imageryCredit: options.imageryCredit,
    dataSaver: options.dataSaver,
    transparent: true,
    readableCanvas: options.readableCanvas,
  });
  const undo: (() => void)[] = [];
  // As the mission page's viewer does (viewer.ts): CesiumJS's destroy
  // leaves the canvas's WebGL context alive until it is collected, so the
  // context is taken before and given back after, and a visitor who shows
  // and hides the globe again and again holds no more than one.
  const release = () => {
    const context =
      viewer.canvas.getContext("webgl2") ?? viewer.canvas.getContext("webgl");
    for (const step of undo.reverse()) {
      try {
        step();
      } catch {
        // Let go of the rest.
      }
    }
    if (!viewer.isDestroyed()) viewer.destroy();
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const { scene, camera, canvas } = viewer;
    // A failure while drawing, or the WebGL context taken away, ends the
    // globe: the page goes back to its picture. Reported after CesiumJS's
    // own code has returned, so that the page may destroy the viewer
    // (drawing-stops.ts).
    undo.push(
      reportWhenDrawingStops(scene, canvas, {
        onFailure: options.onFailure,
        onContextLost: () => {
          options.onFailure(new Error("The WebGL context was lost."));
        },
      }),
    );
    undo.push(drawAtScreenDensity(viewer));
    const dayNight = lightByTheSun(viewer, earthImagery, {
      nightImagery: options.nightImagery,
    });
    if (options.momentMs !== undefined) {
      dayNight.setMomentOnShow(options.momentMs);
    }
    undo.push(dayNight.destroy);

    // Turning only.
    const controller = scene.screenSpaceCameraController;
    controller.enableZoom = false;
    controller.enableTranslate = false;
    controller.enableTilt = false;
    controller.enableLook = false;
    controller.enableRotate = options.turnable;
    controller.enableInputs = options.turnable;
    undo.push(followMotionPreference(controller));

    // The camera: where the pictures were made from, seeing the whole
    // square canvas with Earth's disc filling its middle.
    const pose = cameraPose();
    camera.position = new Cartesian3(...pose.positionM);
    camera.direction = new Cartesian3(...pose.direction);
    camera.up = new Cartesian3(...pose.up);
    camera.right = new Cartesian3(...pose.right);
    const frustum = camera.frustum as PerspectiveFrustum;
    frustum.fov = FIELD_OF_VIEW;
    const fitCanvas = () => {
      const { clientWidth, clientHeight } = canvas;
      if (clientWidth > 0 && clientHeight > 0) {
        frustum.aspectRatio = clientWidth / clientHeight;
        scene.requestRender();
      }
    };
    fitCanvas();
    const sizes = new ResizeObserver(fitCanvas);
    sizes.observe(canvas);
    undo.push(() => {
      sizes.disconnect();
    });

    // Out of the way of the page: a wheel scrolls it, a finger drawn up or
    // down scrolls it, and the canvas is no stop of the Tab key and no part
    // of what a screen reader reads until the page says otherwise.
    const keepWheel = (event: WheelEvent) => {
      event.stopPropagation();
    };
    options.container.addEventListener("wheel", keepWheel, { capture: true });
    undo.push(() => {
      options.container.removeEventListener("wheel", keepWheel, {
        capture: true,
      });
    });
    // CesiumJS's stylesheet takes every touch for itself on its widget
    // (touch-action: none); here a finger drawn up or down, or two pinching,
    // are the page's.
    canvas.style.touchAction = "pan-y pinch-zoom";
    for (const widget of options.container.querySelectorAll<HTMLElement>(
      ".cesium-widget",
    )) {
      widget.style.touchAction = "pan-y pinch-zoom";
    }
    canvas.tabIndex = -1;
    canvas.setAttribute("aria-hidden", "true");
    if (options.turnable) {
      undo.push(
        moveCameraByKeyboard(
          canvas,
          {
            turn(right, up) {
              const angle = CesiumMath.toRadians(KEY_TURN_DEG);
              // Earth turns the way the arrow points, as a drag would
              // turn it.
              if (right !== 0) camera.rotateLeft(right * angle);
              if (up !== 0) camera.rotateDown(up * angle);
              scene.requestRender();
            },
            zoom() {
              // Earth is never brought nearer or taken farther.
            },
          },
          options.onFailure,
        ),
      );
    }

    // Each frame drawn with the camera moved is told, so that what the
    // page lays over the globe follows it.
    const listeners = new Set<() => void>();
    const lastSeen = {
      position: Cartesian3.clone(camera.positionWC),
      direction: Cartesian3.clone(camera.directionWC),
    };
    undo.push(
      scene.postRender.addEventListener(() => {
        if (
          Cartesian3.equals(camera.positionWC, lastSeen.position) &&
          Cartesian3.equals(camera.directionWC, lastSeen.direction)
        ) {
          return;
        }
        Cartesian3.clone(camera.positionWC, lastSeen.position);
        Cartesian3.clone(camera.directionWC, lastSeen.direction);
        for (const listener of listeners) listener();
      }),
    );

    // Ready once tiles have been asked for and all have come, and the
    // night side has settled; or, whatever is still loading, READY_WAIT_MS
    // after the globe was made, so that a tile or a night layer that never
    // answers leaves the globe drawn from what it has, the coarser levels
    // as for a set out of reach, rather than the page waiting for good.
    let tilesAsked = false;
    undo.push(
      scene.globe.tileLoadProgressEvent.addEventListener((waiting: number) => {
        if (waiting > 0) tilesAsked = true;
      }),
    );
    const tilesIn = new Promise<void>((resolve) => {
      const stop = scene.postRender.addEventListener(() => {
        if (tilesAsked && scene.globe.tilesLoaded) {
          stop();
          resolve();
        }
      });
      undo.push(stop);
    });
    const waitedLongEnough = new Promise<void>((resolve) => {
      const deadline = window.setTimeout(resolve, READY_WAIT_MS);
      undo.push(() => {
        window.clearTimeout(deadline);
      });
    });
    const ready = Promise.race([
      Promise.all([tilesIn, dayNight.nightSettled]),
      waitedLongEnough,
    ]).then(() => {
      scene.requestRender();
    });

    const placeOf = new Cartesian3();
    const toPlace = new Cartesian3();
    return {
      canvas,
      ready,
      whereIs(latitudeDeg, longitudeDeg) {
        Cartesian3.fromDegrees(
          longitudeDeg,
          latitudeDeg,
          0,
          undefined,
          placeOf,
        );
        Cartesian3.subtract(placeOf, camera.positionWC, toPlace);
        const upThere = scene.globe.ellipsoid.geodeticSurfaceNormal(placeOf);
        if (Cartesian3.dot(toPlace, upThere) >= 0) {
          return undefined;
        }
        const onCanvas = SceneTransforms.worldToWindowCoordinates(
          scene,
          placeOf,
        );
        if (onCanvas === undefined) return undefined;
        return {
          across: onCanvas.x / canvas.clientWidth,
          down: onCanvas.y / canvas.clientHeight,
        };
      },
      onTurned(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      setInTabOrder(inOrder) {
        if (inOrder) {
          canvas.tabIndex = 0;
          canvas.removeAttribute("aria-hidden");
          canvas.setAttribute("role", "application");
          canvas.setAttribute("aria-label", options.canvasLabel);
          if (options.keysHintId !== undefined) {
            canvas.setAttribute("aria-describedby", options.keysHintId);
          }
        } else {
          canvas.tabIndex = -1;
          canvas.setAttribute("aria-hidden", "true");
        }
      },
      setNightImagery: dayNight.setNightImagery,
      setDataSaver(on) {
        earthImagery.reachable.setDataSaver(on);
      },
      draw() {
        // The viewer's own render, which draws for its clock's time: the
        // scene's, given no time, would draw for the present.
        viewer.render();
      },
      destroy: release,
    };
  } catch (cause) {
    release();
    throw cause;
  }
}
