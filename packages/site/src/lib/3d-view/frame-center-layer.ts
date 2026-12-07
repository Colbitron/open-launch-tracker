// Draws what a frame center adds to the 3D view (frame-center.ts): for the
// Sun-Earth L2 point, the paths of the mission's followed payloads in the
// Sun-Earth rotating frame, the L2 point marked, a dashed line from Earth
// to it, the Sun's direction, and Earth marked, since from 1.5 million km
// it is a few pixels across. For the Moon, the paths relative to Earth in
// the frame that does not turn, as far from Earth in the other views, and
// Earth marked the same way; the Moon itself is
// drawn by moon-layer.ts, and marked here only from so far that its disc
// is a few pixels across, and there is no dashed line, which would run
// into the Moon, nor an arrow toward the Sun, which the Moon's lit side
// shows.
//
// A second of these layers, with no marks, draws the paths far from Earth
// in the frame that does not turn with Earth (`EARTH_INERTIAL`), each only
// while its vehicle is far from Earth (`setVehiclesShown`; viewer.ts).
//
// CesiumJS only draws. Each path's vertices are given once, in the
// center's own frame (planFramePath); before each frame the line is given
// the frame as it stands at the moment on show, as its primitive's model
// matrix, so nothing is sampled or rebuilt as the mission clock runs, and
// the loop about L2 stays still while the globe turns beneath it. The line
// has the trajectory's own material (trajectory-line-material.ts): flown
// wide and in the marker color, ahead narrow and pale, a Tracked line whole. In
// a preview nothing after the live moment is drawn as flown, as on the
// globe. The vehicles' markers are the mission layer's, at their published
// positions, which are the same places.
//
// Earth's marker is shown with the frame center as the view center, and
// with a payload drawn about it as the center far out once the camera is
// so far from Earth that the globe is a dot, so that Earth stays findable
// at any distance; no other view draws it. The surfaces of the
// marks and their words, as last placed, are handed to the mission layer,
// which keeps its markers' texts clear of them (`surfaces`).
//
// The paths alone are drawn with a followed payload far from Earth as the
// view center ("path"), in place of its line over the turning Earth, which
// winds round Earth once a day; the marks too with L2 as the center
// ("all").
import {
  ArcType,
  BillboardCollection,
  Cartesian2,
  Cartesian3,
  Color,
  Ellipsoid,
  EllipsoidalOccluder,
  HorizontalOrigin,
  LabelCollection,
  LabelStyle,
  Material,
  Matrix4,
  PerspectiveFrustum,
  PolylineCollection,
  PrimitiveCollection,
  SceneTransforms,
  VerticalOrigin,
} from "cesium";
import type { Billboard, Label, Polyline, Scene } from "cesium";
import { inertialFromEarthFixed } from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import type { CenterFrame } from "#lib/3d-view/camera-pose.js";
import type { FreeArea } from "#lib/3d-view/free-area.js";
import { hiddenBySphere } from "#lib/3d-view/in-view.js";
import {
  drawingFrameAt,
  earthFixedFrameAt,
  fromFrame,
  inFrame,
  verticesAt,
} from "#lib/3d-view/frame-center.js";
import type {
  FrameCenter,
  FrameCenterKind,
  PathFrame,
} from "#lib/3d-view/frame-center.js";
import { MARKER_SIZE } from "#lib/3d-view/marker-images.js";
import type { TextSurface } from "#lib/3d-view/marker-text.js";
import type { DrawnLine } from "#lib/3d-view/mission-drawing.js";
import { lengthShareAt } from "#lib/3d-view/mission-drawing.js";
import { shownLine } from "#lib/3d-view/mission-layer.js";
import type { ShownLine } from "#lib/3d-view/mission-layer.js";
import type { MissionLook } from "#lib/3d-view/mission-look.js";
import type { LineColors } from "#lib/3d-view/trajectory-line-material.js";

/** A frame center as the 3D view draws it. */
export interface FrameCenterOnShow<
  Center extends PathFrame & { readonly kind?: FrameCenterKind } = FrameCenter,
> {
  /** The center, or for paths alone the frame they are drawn in. */
  readonly center: Center;
  /**
   * The paths drawn about it, in its own frame (planFramePath), each
   * naming its vehicle by its index in `vehicleIds`.
   */
  readonly lines: readonly DrawnLine[];
  /** The vehicles whose paths they are, in the mission's order. */
  readonly vehicleIds: readonly string[];
  /** The words beside the marks, in the interface's language. */
  readonly words: {
    readonly earth: string;
    readonly center: string;
    readonly sun: string;
  };
}

/** What the layer needs of the frame it draws in. */
type ShownFrame = PathFrame & { readonly kind?: FrameCenterKind };

/**
 * What of a frame center is drawn: nothing, its paths alone, as with a
 * followed payload far from Earth as the view center, or its paths and
 * marks, with the frame center as the view center.
 */
export type FrameCenterShown = "off" | "path" | "all";

export interface FrameCenterLayer {
  /** Draws a frame center's paths and marks; undefined draws none. */
  show: (drawing: FrameCenterOnShow<ShownFrame> | undefined) => void;
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /** The live moment, in a preview; undefined otherwise. */
  setLiveClockSeconds: (liveClockSeconds: number | undefined) => void;
  /** What is drawn of it (`FrameCenterShown`). */
  setShown: (shown: FrameCenterShown) => void;
  /**
   * The vehicles whose paths are drawn, of those it has; undefined draws
   * them all.
   */
  setVehiclesShown: (vehicleIds: readonly string[] | undefined) => void;
  /**
   * The surfaces of the marks and their words as placed for the frame
   * being drawn, on the canvas in CSS pixels: worked out before the mission
   * layer places its markers' texts, which keep clear of them.
   */
  surfaces: () => readonly TextSurface[];
  /**
   * Where to find the vehicles' markers as last drawn, which the marks'
   * words keep off (mission-layer.ts, `markerSpots`).
   */
  setMarkerSpots: (spots: () => readonly { x: number; y: number }[]) => void;
  /**
   * Where a vehicle drawn about the frame center is shown at the live
   * moment, in a preview: its place then in the center's frame, placed by
   * the frame as it stands at the moment on show, which is where the flown
   * part of its path ends. Undefined where the frame center draws nothing,
   * or not that vehicle, or there is no live moment.
   */
  placeLive: (
    vehicleIds: readonly string[],
    earthFixedPositionM: Vector3,
  ) => Vector3 | undefined;
  destroy: () => void;
}

/**
 * Beyond this distance of the camera from Earth's center Earth is marked
 * whatever the view center: from 1,000,000 km its disc is under 15 CSS
 * pixels across at 1440 × 900.
 */
const EARTH_MARKED_FROM_M = 1e9;
/**
 * Beyond this distance of the camera from the Moon's center the Moon is
 * marked: from 300,000 km its disc is under 15 CSS pixels across at
 * 1440 × 900.
 */
const MOON_MARKED_FROM_M = 3e8;
/**
 * The arrow toward the Sun on the canvas, in CSS pixels: 44 long, starting
 * 15 from Earth's mark's middle, so that it is the same size at every zoom
 * and its head never sits on Earth's mark (the design's choice).
 */
const SUN_ARROW_PX = 44;
const SUN_ARROW_FROM_PX = 15;
/** How wide the arrow is drawn, its head included, in CSS pixels. */
const SUN_ARROW_WIDTH_PX = 12;
/** The room between the arrow's tip and its words, in CSS pixels. */
const SUN_WORDS_GAP_PX = 6;
/** How far inside the free part words kept there stay, in CSS pixels. */
const INSIDE_PX = 4;
/** The room between a mark's text and the edge of its surface, in CSS pixels. */
const TEXT_PADDING = new Cartesian2(7, 5);
/** How far a mark's own surface reaches from its middle, in CSS pixels. */
const MARK_HALF_PX = 11;
/** The words under a mark start this far below its middle, in CSS pixels. */
const UNDER_MARK_PX = MARKER_SIZE / 2 + 2;
/**
 * From how wide Earth's disc is drawn, in CSS pixels, its ⊕ is hidden: the
 * disc says where Earth is itself, and the ⊕ drawn over it hid it. Its
 * words stay, below the disc's edge.
 */
const EARTH_DISC_MARKED_BELOW_PX = 24;
/** Earth's radius for the size of its disc on the canvas: its equator's. */
const EARTH_RADIUS_M = Ellipsoid.WGS84.maximumRadius;

/**
 * The image of a mark that is not a vehicle, drawn on a canvas of our own:
 * Earth as ⊕, its astronomical symbol, a ring with a cross; a point such as
 * L2 as a diamond. Neither is a disc or a ring alone, which are the
 * vehicles' (marker-images.ts), so a vehicle's marker is never mistaken
 * for them.
 */
function markImage(
  kind: "earth" | "point",
  colors: { mark: string; casing: string },
  pixelRatio: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.ceil(MARKER_SIZE * pixelRatio);
  const context = canvas.getContext("2d");
  if (context === null) return canvas;
  context.scale(pixelRatio, pixelRatio);
  context.translate(MARKER_SIZE / 2, MARKER_SIZE / 2);
  const stroke = (draw: () => void, width: number, color: string) => {
    context.beginPath();
    draw();
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  };
  const shape =
    kind === "earth"
      ? () => {
          context.arc(0, 0, 8, 0, 2 * Math.PI);
          context.moveTo(-8, 0);
          context.lineTo(8, 0);
          context.moveTo(0, -8);
          context.lineTo(0, 8);
        }
      : () => {
          context.moveTo(0, -8);
          context.lineTo(8, 0);
          context.lineTo(0, 8);
          context.lineTo(-8, 0);
          context.closePath();
        };
  stroke(shape, 5, colors.casing);
  stroke(shape, 2, colors.mark);
  return canvas;
}

function matrixOf(frame: CenterFrame, result: Matrix4): Matrix4 {
  const { originM } = frame;
  const [x, y, z] = frame.axes;
  return Matrix4.clone(
    // Row by row: each column is where one of the frame's axes points, and
    // the last is the frame's origin.
    new Matrix4(
      ...[x[0], y[0], z[0], originM[0]],
      ...[x[1], y[1], z[1], originM[1]],
      ...[x[2], y[2], z[2], originM[2]],
      ...[0, 0, 0, 1],
    ),
    result,
  );
}

/**
 * Draws a frame center's paths and marks in a scene, in the mission's look.
 */
export function createFrameCenterLayer(
  scene: Scene,
  look: MissionLook,
  freeArea: FreeArea,
  /** Where the Moon is drawn, if it is: Earth's mark is hidden behind it. */
  moon: () =>
    | {
        readonly centerM: readonly [number, number, number];
        readonly radiusM: number;
      }
    | undefined = () => undefined,
  /** Whether it marks anything, or draws paths alone. */
  marks = true,
): FrameCenterLayer {
  const colors: LineColors = {
    flown: Color.fromCssColorString(look.flown),
    ahead: Color.fromCssColorString(look.ahead),
    casing: Color.fromCssColorString(look.casing),
  };
  const textColor = Color.fromCssColorString(look.labelText);
  const textSurface = Color.fromCssColorString(look.labelSurface);

  const root = scene.primitives.add(new PrimitiveCollection());
  const lines = root.add(new PrimitiveCollection());
  const arrows = root.add(new PolylineCollection());
  const billboards = root.add(new BillboardCollection({ scene }));
  const labels = root.add(new LabelCollection({ scene }));

  const pixelRatio = () =>
    scene.canvas.clientWidth > 0
      ? Math.min(2, scene.drawingBufferWidth / scene.canvas.clientWidth)
      : 1;
  const words = (horizontal: HorizontalOrigin, vertical: VerticalOrigin) =>
    labels.add({
      show: false,
      position: new Cartesian3(),
      font: look.labelFont,
      style: LabelStyle.FILL,
      fillColor: textColor,
      showBackground: true,
      backgroundColor: textSurface,
      backgroundPadding: TEXT_PADDING,
      horizontalOrigin: horizontal,
      verticalOrigin: vertical,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
  const mark = (kind: "earth" | "point") => {
    const billboard: Billboard = billboards.add({
      show: false,
      position: new Cartesian3(),
      image: markImage(
        kind,
        { mark: look.ahead, casing: look.casing },
        pixelRatio(),
      ),
      width: MARKER_SIZE,
      height: MARKER_SIZE,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    // Below the mark, where a vehicle's text, which goes beside it, does
    // not go.
    const label = words(HorizontalOrigin.CENTER, VerticalOrigin.TOP);
    label.pixelOffset = new Cartesian2(0, UNDER_MARK_PX + TEXT_PADDING.y);
    return { billboard, label };
  };
  const earth = mark("earth");
  const point = mark("point");
  const sunText = words(HorizontalOrigin.CENTER, VerticalOrigin.CENTER);
  // The arrow toward the Sun, and the dashed line from Earth to L2, both
  // in the center's frame, where the Sun lies along the negative x axis.
  const sunArrow: Polyline = arrows.add({
    show: false,
    positions: [new Cartesian3(), new Cartesian3(1, 0, 0)],
    width: SUN_ARROW_WIDTH_PX,
    arcType: ArcType.NONE,
    material: Material.fromType(Material.PolylineArrowType, {
      color: colors.ahead,
    }),
  });
  const axis: Polyline = arrows.add({
    show: false,
    positions: [new Cartesian3(), new Cartesian3(1, 0, 0)],
    width: 1.5,
    arcType: ArcType.NONE,
    material: Material.fromType(Material.PolylineDashType, {
      color: Color.fromCssColorString(look.ahead).withAlpha(0.55),
      dashLength: 10,
    }),
  });

  // The size of a mark's words, measured as the browser sets them in the
  // same font, which is near enough to how CesiumJS sets them.
  const ruler = document.createElement("canvas").getContext("2d");
  if (ruler !== null) ruler.font = look.labelFont;
  const fontPx =
    Number.parseFloat(/([\d.]+)px/.exec(look.labelFont)?.[1] ?? "") || 13;
  const sizeOf = (text: string) => ({
    width: (ruler?.measureText(text).width ?? 0) + 2 * TEXT_PADDING.x,
    height: fontPx * 1.2 + 2 * TEXT_PADDING.y,
  });

  let shown:
    | { drawing: FrameCenterOnShow<ShownFrame>; lines: readonly ShownLine[] }
    | undefined;
  let seconds: number | undefined;
  let liveSeconds: number | undefined;
  let what: FrameCenterShown = "off";
  let vehiclesShown: readonly string[] | undefined;
  /** The frame at the moment on show, worked out when that changes. */
  let frame: CenterFrame | undefined;
  /**
   * The frame the paths are drawn in then, which about the Moon has its
   * origin where they are drawn about (frame-center.ts, `drawingFrameAt`).
   */
  let lineFrame: CenterFrame | undefined;
  /** Earth in the center's frame then. */
  let earthLocal: Vector3 = [0, 0, 0];
  const matrix = new Matrix4();
  const lineMatrix = new Matrix4();
  let taken: TextSurface[] = [];

  /** Brings the drawing to the moment on show; asks for a frame. */
  const update = () => {
    const drawing = shown?.drawing;
    if (drawing === undefined) {
      // Nothing on show: nothing to bring up to date, and no frame to ask
      // for, so that another mission is not drawn again each second.
      frame = undefined;
      return;
    }
    frame = undefined;
    lineFrame = undefined;
    if (seconds !== undefined && what !== "off") {
      const inertial = drawing.center.inertialFrameAt(seconds);
      frame = earthFixedFrameAt(inertial, seconds);
      matrixOf(frame, matrix);
      lineFrame = earthFixedFrameAt(
        drawingFrameAt(drawing.center, seconds),
        seconds,
      );
      matrixOf(lineFrame, lineMatrix);
      // Nothing after the live moment is flown.
      const flownSeconds =
        liveSeconds !== undefined && liveSeconds < seconds
          ? liveSeconds
          : seconds;
      for (const { line, primitive, uniforms } of shown?.lines ?? []) {
        primitive.modelMatrix = lineMatrix;
        uniforms.flownShare = lengthShareAt(
          line,
          verticesAt(line, flownSeconds),
        );
      }
      earthLocal = inFrame(inertial, [0, 0, 0]);
      arrows.modelMatrix = matrix;
      axis.positions = [new Cartesian3(...earthLocal), new Cartesian3()];
      point.billboard.position = point.label.position = new Cartesian3(
        ...frame.originM,
      );
    }
    for (const { line, primitive } of shown?.lines ?? []) {
      primitive.show =
        frame !== undefined &&
        (vehiclesShown === undefined ||
          line.vehicles.some((vehicle) =>
            vehiclesShown?.includes(drawing.vehicleIds[vehicle] ?? ""),
          ));
    }
    const marks =
      frame !== undefined && what === "all" && drawing.center.kind === "l2";
    sunArrow.show = axis.show = marks;
    scene.requestRender();
  };

  const sight = new EllipsoidalOccluder(Ellipsoid.WGS84);
  const onCanvas = (position: Cartesian3) =>
    SceneTransforms.worldToWindowCoordinates(scene, position, new Cartesian2());
  /** Where the vehicles' markers were drawn in the last frame. */
  let markerSpots: () => readonly { x: number; y: number }[] = () => [];
  /** Whether a surface lies on a vehicle's marker. */
  const onAMarker = (surface: TextSurface) =>
    markerSpots().some(
      ({ x, y }) =>
        x > surface.left - MARKER_SIZE / 2 &&
        x < surface.right + MARKER_SIZE / 2 &&
        y > surface.top - MARKER_SIZE / 2 &&
        y < surface.bottom + MARKER_SIZE / 2,
    );
  /**
   * A mark's surface and its words', below it, or above it where below they
   * would lie on a vehicle's marker, as the L2 point's on Roman's on a
   * narrow phone: a marker is where its vehicle is, and its own text can
   * move away from the words, where the marker cannot.
   */
  const markSurfaces = (
    at: Cartesian2,
    label: Label,
    /**
     * Where the mark is a disc of its own, as Earth's when it is drawn
     * large, its radius in CSS pixels: the mark is not drawn, and its words
     * are set below the disc's edge.
     */
    discRadiusPx?: number,
  ): TextSurface[] => {
    const size = sizeOf(label.text);
    const underPx =
      discRadiusPx === undefined ? UNDER_MARK_PX : discRadiusPx + 2;
    const words = (below: boolean): TextSurface => ({
      left: at.x - size.width / 2,
      right: at.x + size.width / 2,
      top: below ? at.y + underPx : at.y - underPx - size.height,
      bottom: below ? at.y + underPx + size.height : at.y - underPx,
    });
    const below = !onAMarker(words(true)) || onAMarker(words(false));
    const origin = below ? VerticalOrigin.TOP : VerticalOrigin.BOTTOM;
    const offsetY = (below ? 1 : -1) * (underPx + TEXT_PADDING.y);
    if (label.verticalOrigin !== origin || label.pixelOffset.y !== offsetY) {
      label.verticalOrigin = origin;
      label.pixelOffset = new Cartesian2(0, offsetY);
    }
    if (discRadiusPx !== undefined) return [words(below)];
    return [
      {
        left: at.x - MARK_HALF_PX,
        right: at.x + MARK_HALF_PX,
        top: at.y - MARK_HALF_PX,
        bottom: at.y + MARK_HALF_PX,
      },
      words(below),
    ];
  };

  /**
   * How far from its middle Earth's disc is drawn on the canvas, in CSS
   * pixels, from the camera's distance and field of view, as if it were in
   * the middle of the view: near enough wherever it is in a view 60° wide.
   */
  const earthDiscRadiusPx = (cameraFromEarthM: number): number => {
    if (cameraFromEarthM <= EARTH_RADIUS_M) return Number.POSITIVE_INFINITY;
    const frustum = scene.camera.frustum;
    const heightPx = scene.canvas.clientHeight;
    const fovyRad =
      frustum instanceof PerspectiveFrustum ? frustum.fovy : undefined;
    if (fovyRad === undefined || !(heightPx > 0)) return 0;
    const focalPx = heightPx / 2 / Math.tan(fovyRad / 2);
    const angleRad = Math.asin(EARTH_RADIUS_M / cameraFromEarthM);
    return focalPx * Math.tan(angleRad);
  };

  // Before each frame, and before the mission layer places its texts: what
  // is shown, the arrow toward the Sun a fixed length on the canvas with
  // its words, and the surfaces the marks take.
  const stopPreparingFrames = scene.preRender.addEventListener(() => {
    taken = [];
    const placed = marks && shown !== undefined && frame !== undefined;
    const all = placed && what === "all";
    const cameraFromEarthM = Cartesian3.magnitude(scene.camera.positionWC);
    // Earth's mark is drawn over everything, so the Moon hides it as it
    // hides a vehicle's marker (in-view.ts).
    const sphere = moon();
    const { x, y, z } = scene.camera.positionWC;
    const earthShown =
      placed &&
      (all || cameraFromEarthM > EARTH_MARKED_FROM_M) &&
      (sphere === undefined || !hiddenBySphere([x, y, z], [0, 0, 0], sphere));
    const discRadiusPx = earthDiscRadiusPx(cameraFromEarthM);
    const discMarks = 2 * discRadiusPx >= EARTH_DISC_MARKED_BELOW_PX;
    const symbolShown = earthShown && !discMarks;
    if (earth.billboard.show !== symbolShown) {
      earth.billboard.show = symbolShown;
    }
    if (earth.label.show !== earthShown) earth.label.show = earthShown;
    // The L2 point is hidden behind Earth as a vehicle's marker is; the
    // Moon is marked only from far off, where its disc is a few pixels.
    sight.cameraPosition = scene.camera.positionWC;
    const moonCenter = shown?.drawing.center.kind === "moon";
    const pointShown =
      all &&
      sight.isPointVisible(point.billboard.position) &&
      (!moonCenter ||
        Cartesian3.distance(scene.camera.positionWC, point.billboard.position) >
          MOON_MARKED_FROM_M);
    if (point.billboard.show !== pointShown) {
      point.billboard.show = point.label.show = pointShown;
    }
    let sunShown = false;
    if (earthShown) {
      const earthAt = onCanvas(Cartesian3.ZERO);
      if (earthAt !== undefined) {
        taken.push(
          ...markSurfaces(
            earthAt,
            earth.label,
            discMarks ? discRadiusPx : undefined,
          ),
        );
        if (all && frame !== undefined && !moonCenter) {
          sunShown = placeSunArrow(frame, earthAt);
        }
      }
    }
    if (sunText.show !== sunShown) sunText.show = sunShown;
    if (pointShown) {
      const pointAt = onCanvas(point.billboard.position);
      if (pointAt !== undefined) {
        taken.push(...markSurfaces(pointAt, point.label));
      }
    }
    // The dashed line's ends are the two marks, whose surfaces are taken.
  });

  /**
   * Puts the arrow toward the Sun 44 CSS pixels long on the canvas, 15 from
   * Earth's mark, and its words beyond its tip; where they would cross the
   * free part's edge, 4 pixels inside it, above the arrow, or under
   * "Earth" where above is outside too. Says whether it could be placed.
   */
  const placeSunArrow = (at: CenterFrame, earthAt: Cartesian2): boolean => {
    // How far a step toward the Sun goes on the canvas, near Earth.
    const stepM = 1e8;
    const towardSun = (meters: number): Vector3 => [
      earthLocal[0] - meters,
      earthLocal[1],
      earthLocal[2],
    ];
    const probe = onCanvas(new Cartesian3(...fromFrame(at, towardSun(stepM))));
    if (probe === undefined) return false;
    const lengthPx = Math.hypot(probe.x - earthAt.x, probe.y - earthAt.y);
    if (lengthPx < 1e-6) return false;
    const ux = (probe.x - earthAt.x) / lengthPx;
    const uy = (probe.y - earthAt.y) / lengthPx;
    const metersPerPx = stepM / lengthPx;
    const from = towardSun(SUN_ARROW_FROM_PX * metersPerPx);
    const tip = towardSun((SUN_ARROW_FROM_PX + SUN_ARROW_PX) * metersPerPx);
    const [was0, was1] = sunArrow.positions;
    const next0 = new Cartesian3(...from);
    const next1 = new Cartesian3(...tip);
    if (
      was0 === undefined ||
      was1 === undefined ||
      !Cartesian3.equalsEpsilon(was0, next0, 1e-9, 1) ||
      !Cartesian3.equalsEpsilon(was1, next1, 1e-9, 1)
    ) {
      sunArrow.positions = [next0, next1];
    }
    const tipAt = {
      x: earthAt.x + ux * (SUN_ARROW_FROM_PX + SUN_ARROW_PX),
      y: earthAt.y + uy * (SUN_ARROW_FROM_PX + SUN_ARROW_PX),
    };
    const size = sizeOf(sunText.text);
    // Beyond the tip, along the arrow, far enough for the whole surface.
    const beyond =
      SUN_ARROW_WIDTH_PX / 2 +
      SUN_WORDS_GAP_PX +
      (size.width / 2) * Math.abs(ux) +
      (size.height / 2) * Math.abs(uy);
    let x = tipAt.x + ux * beyond;
    let y = tipAt.y + uy * beyond;
    const { free } = freeArea.viewport();
    const within = (value: number, half: number, low: number, high: number) =>
      Math.max(
        low + INSIDE_PX + half,
        Math.min(value, high - INSIDE_PX - half),
      );
    const keptX = within(x, size.width / 2, free.left, free.right);
    const keptY = within(y, size.height / 2, free.top, free.bottom);
    // The arrow's own surface, from its start to its tip and as wide as
    // its head, which a vehicle's text keeps clear of too.
    const startAt = {
      x: earthAt.x + ux * SUN_ARROW_FROM_PX,
      y: earthAt.y + uy * SUN_ARROW_FROM_PX,
    };
    const halfHead = SUN_ARROW_WIDTH_PX / 2;
    taken.push({
      left: Math.min(startAt.x, tipAt.x) - halfHead,
      right: Math.max(startAt.x, tipAt.x) + halfHead,
      top: Math.min(startAt.y, tipAt.y) - halfHead,
      bottom: Math.max(startAt.y, tipAt.y) + halfHead,
    });
    // Beyond the tip, as it is or kept inside the free part; else above
    // the arrow and Earth's mark; else centered by Earth, under its mark
    // and its words, or over them.
    const earthWords = sizeOf(earth.label.text).height;
    const earthWordsBelow = earth.label.verticalOrigin === VerticalOrigin.TOP;
    const byEarth = within(earthAt.x, size.width / 2, free.left, free.right);
    const tries = [
      { x, y },
      // Beyond the tip, kept 4 pixels inside the free part.
      { x: keptX, y: keptY },
      {
        x: keptX,
        y:
          Math.min(earthAt.y - MARK_HALF_PX, tipAt.y - SUN_ARROW_WIDTH_PX / 2) -
          INSIDE_PX -
          size.height / 2,
      },
      {
        x: byEarth,
        y:
          earthAt.y +
          UNDER_MARK_PX +
          (earthWordsBelow ? earthWords + INSIDE_PX : 0) +
          size.height / 2,
      },
      {
        x: byEarth,
        y:
          earthAt.y -
          UNDER_MARK_PX -
          (earthWordsBelow ? 0 : earthWords + INSIDE_PX) -
          size.height / 2,
      },
    ];
    const surfaceOf = (place: { x: number; y: number }): TextSurface => ({
      left: place.x - size.width / 2,
      right: place.x + size.width / 2,
      top: place.y - size.height / 2,
      bottom: place.y + size.height / 2,
    });
    const inside = (surface: TextSurface) =>
      surface.left >= free.left + INSIDE_PX - 0.5 &&
      surface.right <= free.right - INSIDE_PX + 0.5 &&
      surface.top >= free.top + INSIDE_PX - 0.5 &&
      surface.bottom <= free.bottom - INSIDE_PX + 0.5;
    const clearOfWords = (surface: TextSurface) =>
      !taken.some(
        (other) =>
          surface.left < other.right &&
          surface.right > other.left &&
          surface.top < other.bottom &&
          surface.bottom > other.top,
      );
    // A vehicle's marker is where its vehicle is, and is never covered
    // where any place avoids it: clear of all and inside the free part
    // first, then off the markers and inside, then off the markers.
    const offMarkers = tries.filter((place) => !onAMarker(surfaceOf(place)));
    const chosen = offMarkers.find((place) => {
      const surface = surfaceOf(place);
      return inside(surface) && clearOfWords(surface);
    }) ??
      offMarkers.find((place) => inside(surfaceOf(place))) ??
      offMarkers[0] ??
      tries.find((place) => inside(surfaceOf(place))) ?? { x: keptX, y: keptY };
    x = chosen.x;
    y = chosen.y;
    sunText.position = new Cartesian3(...fromFrame(at, tip));
    const offset = new Cartesian2(x - tipAt.x, y - tipAt.y);
    if (!Cartesian2.equalsEpsilon(sunText.pixelOffset, offset, 0, 0.25)) {
      sunText.pixelOffset = offset;
    }
    taken.push({
      left: x - size.width / 2,
      right: x + size.width / 2,
      top: y - size.height / 2,
      bottom: y + size.height / 2,
    });
    return true;
  };

  return {
    show(drawing) {
      if (drawing === shown?.drawing) return;
      lines.removeAll();
      shown =
        drawing === undefined
          ? undefined
          : {
              drawing,
              lines: drawing.lines.map((line) => {
                const each = shownLine(line, colors);
                // About a frame center a line near Earth is not to be
                // told from the ground: the sky rule is off.
                each.uniforms.skyRule = 0;
                lines.add(each.primitive);
                return each;
              }),
            };
      earth.label.text = drawing?.words.earth ?? "";
      point.label.text = drawing?.words.center ?? "";
      sunText.text = drawing?.words.sun ?? "";
      if (drawing === undefined) {
        sunArrow.show = axis.show = false;
        scene.requestRender();
      }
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
    setShown(next) {
      if (next === what) return;
      what = next;
      update();
    },
    setVehiclesShown(vehicleIds) {
      if (vehicleIds?.join("\n") === vehiclesShown?.join("\n")) return;
      vehiclesShown = vehicleIds;
      update();
    },
    surfaces: () => taken,
    setMarkerSpots(spots) {
      markerSpots = spots;
    },
    placeLive(vehicleIds, earthFixedPositionM) {
      const drawing = shown?.drawing;
      if (
        drawing === undefined ||
        lineFrame === undefined ||
        liveSeconds === undefined ||
        !vehicleIds.some(
          (vehicleId) =>
            drawing.vehicleIds.includes(vehicleId) &&
            (vehiclesShown === undefined || vehiclesShown.includes(vehicleId)),
        )
      ) {
        return undefined;
      }
      const { positionM } = inertialFromEarthFixed(
        { positionM: earthFixedPositionM, velocityMPerS: [0, 0, 0] },
        liveSeconds,
      );
      return fromFrame(
        lineFrame,
        inFrame(drawingFrameAt(drawing.center, liveSeconds), positionM),
      );
    },
    destroy() {
      stopPreparingFrames();
      shown = undefined;
      if (!scene.isDestroyed()) scene.primitives.remove(root);
    },
  };
}
