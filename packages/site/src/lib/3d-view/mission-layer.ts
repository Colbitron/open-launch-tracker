// Draws a mission on the globe: hands CesiumJS what mission-drawing.ts
// decided, and nothing else. CesiumJS interpolates nothing and converts no
// frame here. It is given vertices the flight-model library sampled, in
// the Earth-fixed frame the globe is drawn in, and the library's positions
// for the markers.
//
// The geometry of the lines is made once for a mission. A change of the
// mission-clock time moves markers, and for each line moves the join
// between flown and ahead and the ends of the parts that are drawn (five
// numbers) and sets how each part fades towards its ends (two numbers a
// fade), or hides a line none of which is drawn; it rebuilds nothing. A
// frame is asked for only when one of those changed what is on show.
//
// In a preview, where the moment on show is later than the live one, each
// vehicle has two markers: one where it is at the live moment, and one,
// between brackets and in the color of what is still ahead, where the
// plan puts it at the moment on show. The live moment moves on by itself,
// second by second, while the moment on show stands; a frame is asked for
// on its account only once something of it would move on screen by a
// pixel, so a paused preview whose live marker is behind Earth, or far
// off, draws nothing.
//
// At each frame it also works out which vehicles are out of view, behind
// Earth or outside the part of the canvas the interface leaves free
// (in-view.ts), and tells whoever asked when that changes.
//
// A vehicle that has a 3D model is drawn as one too (vehicle-models.ts).
// Its marker then stands beside the model, joined to it by a short tick,
// with its text, so that the model shows whole (marker-beside.ts); the
// vehicle's position is still where its line is joined and what "out of
// view" is judged from. Which of the two is drawn is the viewer's choice
// (vehicle-display.ts): a marker's image is left out only where markers are
// switched off and every vehicle at it has its model on show, and the text
// beside it never is.
import {
  ArcType,
  BillboardCollection,
  BlendingState,
  Cartesian2,
  Cartesian3,
  Color,
  ComponentDatatype,
  Ellipsoid,
  EllipsoidalOccluder,
  GeometryAttribute,
  GeometryInstance,
  HorizontalOrigin,
  LabelCollection,
  LabelStyle,
  PolylineGeometry,
  PolylineMaterialAppearance,
  Primitive,
  PrimitiveCollection,
  SceneTransforms,
  VerticalOrigin,
} from "cesium";
import type { Billboard, Label, Scene } from "cesium";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import type { FreeArea } from "#lib/3d-view/free-area.js";
import { hiddenBySphere, markerInView } from "#lib/3d-view/in-view.js";
import {
  besideDistancePx,
  besideStep,
  markerDiameterPx,
  newBesideState,
  takeSideAfresh,
  tickImage,
} from "#lib/3d-view/marker-beside.js";
import type { BesideState } from "#lib/3d-view/marker-beside.js";
import {
  BRACKETS_REACH_PX,
  MARKER_SIZE,
  markerImage,
} from "#lib/3d-view/marker-images.js";
import { vehiclesPickedAt } from "#lib/3d-view/marker-pick.js";
import type {
  CanvasPoint,
  PickTarget,
  PointerKind,
} from "#lib/3d-view/marker-pick.js";
import type {
  ModelUnderMarker,
  TextPlace,
  TextSurface,
} from "#lib/3d-view/marker-text.js";
import {
  middleClearOfTexts,
  modelsUnderMarker,
  placeMarkerTextClearOfModel,
  textFitsRightOf,
  widestMarkerText,
} from "#lib/3d-view/marker-text.js";
import { reducedMotion } from "#lib/reduced-motion.js";
import {
  lengthShareAt,
  missionDrawingAt,
} from "#lib/3d-view/mission-drawing.js";
import type {
  DrawnLine,
  LineFade,
  LineLabel,
  Marker,
  MissionDrawing,
} from "#lib/3d-view/mission-drawing.js";
import type { MissionLook } from "#lib/3d-view/mission-look.js";
import type { VehicleModelChoice } from "#lib/3d-view/vehicle-model-catalog.js";
import { createVehicleModels } from "#lib/3d-view/vehicle-models.js";
import { canBeCentered } from "#lib/mission/view-center.js";
import {
  DEFAULT_VEHICLE_DISPLAY,
  markerImageShown,
} from "#lib/vehicle-display.js";
import type { VehicleDisplay } from "#lib/vehicle-display.js";
import {
  FULL_STRENGTH,
  LINE_GEOMETRY_WIDTH_PX,
  NO_PART,
  placeAlongLine,
  SPAN_STEPS_ATTRIBUTE,
  trajectoryLineMaterial,
  trajectoryLineVertexShader,
} from "#lib/3d-view/trajectory-line-material.js";
import type {
  LineColors,
  TrajectoryLineUniforms,
} from "#lib/3d-view/trajectory-line-material.js";

/**
 * What a marker stands for: where a vehicle is at the moment on show; or,
 * in a preview, where it is at the live moment ("live") and where the plan
 * puts it at the moment on show, which has not happened ("preview").
 */
export type MarkerRole = "on-show" | "live" | "preview";

/** A mission as the 3D view draws it. */
export interface MissionOnShow {
  /** The plan of the drawing, from planMissionDrawing. */
  drawing: MissionDrawing;
  /**
   * The text shown beside a marker, in the interface's language. Each of
   * its lines should be one that `fits` across the part of the canvas the
   * interface leaves free, where it can be (marker-text.ts,
   * `breakBetweenNames`).
   */
  markerText: (
    marker: Marker,
    role: MarkerRole,
    fits: (line: string) => boolean,
  ) => string;
  /**
   * The 3D model each vehicle is drawn with, by vehicle id
   * (vehicle-model-catalog.ts). A vehicle with none keeps its marker.
   * None if omitted.
   */
  vehicleModels?: Readonly<Record<string, VehicleModelChoice>> | undefined;
}

/** The vehicles drawn about a frame center (`setAboutFrameCenter`). */
export interface AboutFrameCenter {
  readonly vehicleIds: readonly string[];
  readonly markersOnly: boolean;
  /**
   * Whether no line of this layer is drawn: with the Moon as the center,
   * where the other vehicles' lines, over the turning Earth 384,000 km off,
   * mean nothing, and the stages' last stretch, as Artemis I's upper stage's
   * Predicted disposal, out to 34,600 km, was a dashed stub beside Earth.
   */
  readonly linesHidden?: boolean;
}

export interface MissionLayer {
  /** Draws a mission in place of the one on show; undefined draws none. */
  show: (mission: MissionOnShow | undefined) => void;
  /** Moves the drawing to a mission-clock time; undefined is no time. */
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /**
   * Tells the drawing the live moment on the mission clock, for a mission
   * viewed in preview; undefined otherwise. While the moment on show is
   * later than it, the drawing is a preview's (missionDrawingAt).
   */
  setLiveClockSeconds: (liveClockSeconds: number | undefined) => void;
  /**
   * The vehicles at a place on the canvas, in CSS pixels, as a pointer of
   * that kind would pick them: those of the marker there, or of the text
   * beside it, as the last frame drew them, in the mission's order; none
   * where there is no marker (marker-pick.ts). Only a vehicle that can be
   * the view center at the moment on show is offered (canBeCentered), so a
   * preview's live marker of a vehicle that has no position then is no
   * target.
   */
  vehiclesAt: (point: CanvasPoint, kind: PointerKind) => readonly string[];
  /** Where the markers in sight were drawn in the last frame, in CSS pixels. */
  markerSpots: () => readonly CanvasPoint[];
  /**
   * How vehicles are drawn, as markers, as 3D models or as both, and how
   * large the models are: the viewer's choices (vehicle-display.ts).
   */
  setVehicleDisplay: (display: VehicleDisplay) => void;
  /**
   * The vehicles whose paths are drawn about a frame center in place of
   * their lines over the turning Earth, which a path to L2 winds round
   * once a day, and whether only their markers are drawn, as with the
   * frame center as the view center, where the mission's other vehicles,
   * near Earth, are where Earth's own mark is (frame-center-layer.ts).
   * Undefined draws every line and marker.
   */
  setAboutFrameCenter: (about: AboutFrameCenter | undefined) => void;
  /**
   * The vehicles whose lines another layer draws, far from Earth, in the
   * frame that does not turn with Earth (viewer.ts): this layer leaves
   * their lines out, and keeps their markers and models.
   */
  setLinesDrawnElsewhere: (vehicleIds: readonly string[]) => void;
  /** Takes the drawing off the globe for good. */
  destroy: () => void;
}

/** How many frames to ask for after text or a marker's image is set. */
const FRAMES_FOR_TEXT = 6;
/** The room between the text and the edge of its surface, in CSS pixels. */
const TEXT_PADDING = new Cartesian2(7, 5);
/** The height of a line of the text, in its font's size. */
const TEXT_LINE_HEIGHT = 1.3;
/**
 * How much wider than a plain marker one between a preview's brackets is,
 * on every side, in CSS pixels: its text keeps that much further off.
 */
const BRACKETS_WIDER_PX = 6;
/**
 * How far something that moves with the live moment must move on screen,
 * in CSS pixels, before a frame is drawn for it alone.
 */
const LIVE_STEP_PX = 1;

export interface ShownLine {
  line: DrawnLine;
  primitive: Primitive;
  uniforms: TrajectoryLineUniforms;
}

interface ShownMarker {
  billboard: Billboard;
  label: Label;
  /** The vehicles at the marker's position, in the mission's order. */
  vehicleIds: readonly string[];
  /** What the image and the text were last made for. */
  shownFor: string;
  /** Whether a vehicle is at the marker's position at the time on show. */
  placed: boolean;
  /** Whether the marker stands between a preview's brackets. */
  bracketed: boolean;
  /** How wide and how tall the text's surface is, in CSS pixels. */
  textWidth: number;
  textHeight: number;
  /** Where the text's surface begins from the marker's middle, to the right. */
  textLeft: number;
  /** Where the middle of the text is from the marker's middle, downwards. */
  textMiddle: number;
  /** Where the marker is on the canvas, in CSS pixels, when in sight. */
  onCanvas: Cartesian2;
  /** Whether the marker was in view at the last frame (in-view.ts). */
  inView: boolean;
  /**
   * Whether the marker's place was on the canvas, on the near side of
   * Earth, at the last frame, whether or not its image is drawn there:
   * the image is left out where its vehicles' models stand for it.
   */
  inSight: boolean;
  /** Whether the position is approximate, which sets the marker's size. */
  approximate: boolean;
  /** The short line that joins the marker to its vehicle's model. */
  tick: Billboard;
  /** Where the marker stands about its vehicle's model (marker-beside.ts). */
  beside: BesideState;
  /** The models of its vehicles as one, as measured at this frame. */
  model: ModelUnderMarker | undefined;
  /**
   * Where the marker's text is placed from, as an offset from the marker's
   * position, in CSS pixels: where it settles beside its model, or none.
   */
  anchor: { x: number; y: number };
  /** Where the marker is drawn, as an offset from its position. */
  drawn: { x: number; y: number };
}

interface Shown {
  mission: MissionOnShow;
  lines: ShownLine[];
  /** The marker of each vehicle at the moment on show, by vehicle id. */
  markers: Map<string, ShownMarker>;
  /** The marker of each vehicle at the live moment, used in a preview. */
  liveMarkers: Map<string, ShownMarker>;
  /** What moved with the live moment when the drawing was last brought up to date. */
  livePoints: readonly Cartesian3[];
}

function cartesians(positionsM: Float64Array): Cartesian3[] {
  const result: Cartesian3[] = [];
  for (let index = 0; index + 2 < positionsM.length; index += 3) {
    result.push(
      new Cartesian3(
        positionsM[index],
        positionsM[index + 1],
        positionsM[index + 2],
      ),
    );
  }
  return result;
}

/**
 * The geometry of a line, straight from vertex to vertex, with each
 * corner's place along the line in meters (`placeAlongLine`) in place of
 * the equal amounts per vertex that CesiumJS counts along a polyline. The
 * material places the join between flown and ahead, the ends of the part
 * drawn and the dashes by it, so each is where it should be in meters
 * however unevenly the vertices are spaced.
 */
function lineGeometry(line: DrawnLine) {
  const geometry = PolylineGeometry.createGeometry(
    new PolylineGeometry({
      positions: cartesians(line.vertexPositionsM),
      width: LINE_GEOMETRY_WIDTH_PX,
      // CesiumJS adds no points of its own, which would not be the
      // library's.
      arcType: ArcType.NONE,
      vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT,
    }),
  );
  const st = geometry?.attributes.st?.values;
  const vertices = line.vertexLengthShares.length;
  // CesiumJS 1.147 makes two corners for the first vertex and the last and
  // four for each between, in order: the end of one span and the start of
  // the next. Anything else is not a line it made from these vertices.
  if (geometry === undefined || st?.length !== 2 * (4 * vertices - 4)) {
    throw new Error("CesiumJS did not build the line from its vertices.");
  }
  Object.assign(geometry.attributes, {
    [SPAN_STEPS_ATTRIBUTE]: new GeometryAttribute({
      componentDatatype: ComponentDatatype.FLOAT,
      componentsPerAttribute: 1,
      values: placeAlongLine(line, st),
    }),
  });
  return geometry;
}

/**
 * A fade along a line as its material takes it: the strength at a share s
 * of the line's length is slope × s + offset, kept between 0 and 1.
 */
function fadeAlong(
  line: DrawnLine,
  fade: LineFade | undefined,
): { slope: number; offset: number } {
  if (fade === undefined) return FULL_STRENGTH;
  const from = lengthShareAt(line, fade.fromVertices);
  const to = lengthShareAt(line, fade.toVertices);
  // The same strength all along: the fade's two places are one.
  if (to <= from) return { slope: 0, offset: fade.fromStrength };
  const slope = (fade.toStrength - fade.fromStrength) / (to - from);
  return { slope, offset: fade.fromStrength - slope * from };
}

/**
 * How CesiumJS draws a trajectory's line: hidden by Earth, but hiding
 * nothing itself. CesiumJS makes everything opaque write its depth, which
 * would let a line cover a marker or its text, and would make two lines
 * that lie on each other flicker. With no depth written, whatever is drawn
 * later shows: markers over lines, and of two lines the one added last.
 * A line's pixels are blended over what is drawn before them by their
 * opacity, which is how a line fades towards the ends of the part drawn;
 * the lines are still drawn with the opaque things, in the order they were
 * added, after the globe.
 * Its vertex shader is CesiumJS's own, which also hands each corner's span
 * to the material (`placeAlongLine`).
 */
class TrajectoryLineAppearance extends PolylineMaterialAppearance {
  override getRenderState(): unknown {
    return {
      ...(super.getRenderState() as object),
      depthMask: false,
      // CesiumJS's types give its blending states no type.
      blending: BlendingState.ALPHA_BLEND as object,
    };
  }
}

let lineVertexShader: string | undefined;

/**
 * A line handed to CesiumJS, with its material's uniforms: also used for
 * the paths drawn about a frame center (frame-center-layer.ts), which give
 * the primitive a model matrix.
 */
export function shownLine(line: DrawnLine, colors: LineColors): ShownLine {
  const material = trajectoryLineMaterial(line, colors);
  const primitive = new Primitive({
    geometryInstances: new GeometryInstance({ geometry: lineGeometry(line) }),
    appearance: new TrajectoryLineAppearance({
      material,
      translucent: false,
      vertexShaderSource: (lineVertexShader ??= trajectoryLineVertexShader(
        new PolylineMaterialAppearance().vertexShaderSource,
      )),
    }),
    // Made in the frame that first draws it, so lines and markers appear
    // together. A line has at most a thousand vertices.
    asynchronous: false,
    // CesiumJS packs each corner's place along the line into 12 bits by
    // default, rounding down, which would put the join between flown and
    // ahead kilometers from the marker and break the dashes up.
    // Uncompressed it is two 32-bit numbers (`placeAlongLine`).
    compressVertices: false,
    allowPicking: false,
  });
  return {
    line,
    primitive,
    uniforms: material.uniforms as TrajectoryLineUniforms,
  };
}

/**
 * Draws missions in a scene, in the given look. The text beside a marker is
 * kept inside the part of the canvas the interface leaves free.
 *
 * `onOutOfView` is told which vehicles are out of view, in the mission's
 * order, whenever that changes: those with a position at the moment on
 * show whose marker is behind Earth or outside the free part (in-view.ts).
 * It is told from inside the drawing of a frame, so it must only take
 * note: it must not throw, nor call back into the layer or the scene.
 *
 * `siteRoot` is the address of the site's root, ending in a slash, where
 * the vehicles' models are (static/models/). `vehicleDisplay` is how
 * vehicles are drawn to start with: it is given here, and not only by
 * `setVehicleDisplay` afterwards, so that a viewer who has switched 3D
 * models off is never sent a model's file by a mission shown before the
 * choice arrives.
 */
export function createMissionLayer(
  scene: Scene,
  look: MissionLook,
  freeArea: FreeArea,
  onOutOfView: (vehicleIds: readonly string[]) => void = () => undefined,
  siteRoot = "/",
  vehicleDisplay: VehicleDisplay = DEFAULT_VEHICLE_DISPLAY,
  around: {
    /**
     * Surfaces on the canvas that markers' texts keep clear of, as the
     * marks of a frame center are placed for the frame being drawn.
     */
    readonly surfacesTaken?: () => readonly TextSurface[];
    /**
     * Whether the camera is on its own move to a new center: nothing is
     * out of view meanwhile, so that the page's hold before it names one
     * starts when the move ends.
     */
    readonly moving?: () => boolean;
    /**
     * Where the Moon is drawn at the moment on show, if it is: a marker
     * behind it is hidden with its text, and out of view, as one behind
     * Earth is (moon-layer.ts).
     */
    readonly moon?: () =>
      | {
          readonly centerM: readonly [number, number, number];
          readonly radiusM: number;
        }
      | undefined;
    /**
     * Where a preview's marker at the live moment goes, for vehicles drawn
     * about a frame center: where the flown part of the path drawn ends,
     * not at its place over the turning Earth (frame-center-layer.ts);
     * undefined to leave it there.
     */
    readonly placeLive?: (
      vehicleIds: readonly string[],
      earthFixedPositionM: Vector3,
    ) => Vector3 | undefined;
  } = {},
): MissionLayer {
  const colors: LineColors = {
    flown: Color.fromCssColorString(look.flown),
    ahead: Color.fromCssColorString(look.ahead),
    casing: Color.fromCssColorString(look.casing),
  };
  const textColor = Color.fromCssColorString(look.labelText);
  const textSurface = Color.fromCssColorString(look.labelSurface);

  // Lines first, so that markers and their text are drawn over them.
  const root = scene.primitives.add(new PrimitiveCollection());
  const lines = root.add(new PrimitiveCollection());
  // The models after the lines and before the markers, so that a marker
  // on top of a model too wide to stand beside is drawn over it; and the
  // ticks before the markers, so that each runs out from under its marker.
  const models = createVehicleModels(scene, root, siteRoot, colors.casing);
  models.setDisplay(vehicleDisplay);
  const ticks = root.add(new BillboardCollection({ scene }));
  const billboards = root.add(new BillboardCollection({ scene }));
  const labels = root.add(new LabelCollection({ scene }));
  const motion = reducedMotion();
  // When the last frame was drawn, by the frame clock, for the markers'
  // easing about their models.
  let lastFrameMs: number | undefined;

  let shown: Shown | undefined;
  let aboutFrameCenter: AboutFrameCenter | undefined;
  let linesElsewhere: readonly string[] = [];
  let seconds: number | undefined;
  let liveSeconds: number | undefined;
  // Set while the live moment has moved on by less than would show since
  // the drawing was last brought up to date.
  let liveBehind = false;
  // The canvas has up to two pixels per CSS pixel (pixel-density.ts), and
  // a marker's image is drawn with as many, to stay sharp.
  const canvasPixelRatio = () =>
    scene.canvas.clientWidth > 0
      ? scene.drawingBufferWidth / scene.canvas.clientWidth
      : 1;
  let pixelRatio = canvasPixelRatio();
  // Text and marker images reach the graphics card a frame or two after
  // they are set, and CesiumJS does not ask for the frame that then shows
  // them. So a few more frames are asked for after each such change.
  let framesOwed = 0;
  // And a frame owed at a moment to come: as a marker's hold ends
  // (marker-beside.ts), the change of side it kept back is due, and with
  // the clock paused and the camera still nothing else would draw it.
  let wakeAtMs = Number.POSITIVE_INFINITY;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  const wakeAt = (atMs: number) => {
    if (atMs >= wakeAtMs) return;
    if (wakeTimer !== undefined) clearTimeout(wakeTimer);
    wakeAtMs = atMs;
    wakeTimer = setTimeout(
      () => {
        wakeTimer = undefined;
        wakeAtMs = Number.POSITIVE_INFINITY;
        if (!scene.isDestroyed()) scene.requestRender();
      },
      Math.max(0, atMs - performance.now()) + 1,
    );
  };
  const images = new Map<string, HTMLCanvasElement>();

  // A position in preview is in the color of what is still ahead, between
  // brackets; any other is in the marker color of what has been flown.
  const imageFor = (
    label: LineLabel,
    preview: boolean,
  ): [id: string, HTMLCanvasElement] => {
    const id = `marker ${label.kind} ${String(label.approximate)} ${String(preview)} ${String(pixelRatio)}`;
    let image = images.get(id);
    if (image === undefined) {
      image = markerImage(
        label,
        { mark: preview ? look.ahead : look.flown, casing: look.casing },
        pixelRatio,
        preview,
      );
      images.set(id, image);
    }
    return [id, image];
  };
  // A tick's image, for its length in quarter pixels, in its marker's color.
  const tickImages = new Map<string, ReturnType<typeof tickImage>>();
  const setTickImage = (
    tick: Billboard,
    lengthPx: number,
    bracketed: boolean,
  ) => {
    const length = Math.round(lengthPx * 4) / 4;
    const mark = bracketed ? look.ahead : look.flown;
    const id = `tick ${String(length)} ${mark} ${String(pixelRatio)}`;
    let image = tickImages.get(id);
    if (image === undefined) {
      image = tickImage(length, { mark, casing: look.casing }, pixelRatio);
      tickImages.set(id, image);
    }
    if (tick.image !== id) {
      tick.setImage(id, image.canvas);
      framesOwed = Math.max(framesOwed, FRAMES_FOR_TEXT);
    }
    if (tick.width !== image.width) tick.width = image.width;
    if (tick.height !== image.height) tick.height = image.height;
  };

  // The width of a marker's text is measured as the browser would set it
  // in the same font, which is near enough to how CesiumJS sets it.
  const ruler = document.createElement("canvas").getContext("2d");
  if (ruler !== null) ruler.font = look.labelFont;
  // Text of more than one line, as a Tracked position's is with the date of
  // its last measurement beneath, is as wide as its widest line.
  const textWidth = (text: string) =>
    Math.max(
      ...text.split("\n").map((line) => ruler?.measureText(line).width ?? 0),
    ) +
    2 * TEXT_PADDING.x;
  const fontSizePx =
    Number.parseFloat(/([\d.]+)px/.exec(look.labelFont)?.[1] ?? "") || 13;
  const textHeight = (text: string) =>
    text.split("\n").length * TEXT_LINE_HEIGHT * fontSizePx +
    2 * TEXT_PADDING.y;

  // The text is placed from where the marker settles, and drawn from where
  // it is drawn, so that it rides with the marker as it steps out, back or
  // across its model.
  const placeText = ({ label, textLeft, textMiddle, drawn }: ShownMarker) => {
    label.pixelOffset = new Cartesian2(
      drawn.x + textLeft + TEXT_PADDING.x,
      drawn.y + textMiddle,
    );
  };

  /**
   * Moves a marker on by one frame about its vehicle's model, if it has one
   * on show (marker-beside.ts): where its image, its tick and its text are
   * drawn, and where its text is placed from. `inSight` is whether it is
   * drawn at all; `neighbor` is what the text placing found about the
   * nearest other marker. Answers whether it stands beside its model.
   */
  const drawAboutModel = (
    marker: ShownMarker,
    nowMs: number,
    frameMs: number,
    inSight: boolean,
    neighbor: { above: boolean; nearestRisePx: number | undefined } = {
      above: true,
      nearestRisePx: undefined,
    },
  ): boolean => {
    const { billboard, tick } = marker;
    const step = besideStep(marker.beside, {
      onShow: inSight && billboard.show,
      model: marker.model,
      approximate: marker.approximate,
      bracketed: marker.bracketed,
      above: neighbor.above,
      nearestRisePx: neighbor.nearestRisePx,
      nowMs,
      frameMs,
      reducedMotion: motion.matches,
    });
    marker.anchor = step.anchor;
    const { drawn } = step;
    if (marker.drawn.x !== drawn.x || marker.drawn.y !== drawn.y) {
      marker.drawn = drawn;
      billboard.pixelOffset = new Cartesian2(drawn.x, drawn.y);
      placeText(marker);
    }
    const shape = step.tick;
    const showTick = shape !== undefined && billboard.show;
    if (showTick) {
      setTickImage(tick, shape.lengthPx, marker.bracketed);
      tick.pixelOffset = new Cartesian2(shape.middle.x, shape.middle.y);
      tick.rotation = shape.rotation;
      if (tick.color.alpha !== shape.opacity) {
        tick.color = Color.WHITE.withAlpha(shape.opacity);
      }
    }
    if (tick.show !== showTick) tick.show = showTick;
    if (step.moving) framesOwed = Math.max(framesOwed, 1);
    if (step.wakeAtMs !== undefined) wakeAt(step.wakeAtMs);
    return step.beside;
  };

  const build = (mission: MissionOnShow): Shown => {
    const { drawing } = mission;
    const shownLines = drawing.lines.map((line) => shownLine(line, colors));
    // Later lines are added first, so that earlier ones are drawn over
    // them: where a flown line and one still ahead lie on each other, the
    // flown one shows.
    drawing.lines
      .map((line, index) => ({ starts: line.vertexSeconds[0] ?? 0, index }))
      .sort((a, b) => b.starts - a.starts)
      .forEach(({ index }) => {
        const line = shownLines[index];
        if (line !== undefined) lines.add(line.primitive);
      });

    // One marker for each vehicle, hidden until it has a position. Vehicles
    // that share a marker, in one place and known in the same way, use the
    // first one's, so none is ever added or taken away as the mission clock
    // runs. A second one for each is kept for its place at the live moment,
    // which a preview shows as well.
    const newMarker = (): ShownMarker => {
      const marker: ShownMarker = {
        billboard: billboards.add({
          show: false,
          position: new Cartesian3(),
          width: MARKER_SIZE,
          height: MARKER_SIZE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        }),
        label: labels.add({
          show: false,
          position: new Cartesian3(),
          font: look.labelFont,
          style: LabelStyle.FILL,
          fillColor: textColor,
          // Text never sits on the globe itself, only on a surface.
          showBackground: true,
          backgroundColor: textSurface,
          backgroundPadding: TEXT_PADDING,
          horizontalOrigin: HorizontalOrigin.LEFT,
          verticalOrigin: VerticalOrigin.CENTER,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        }),
        vehicleIds: [],
        shownFor: "",
        placed: false,
        bracketed: false,
        textWidth: 0,
        textHeight: 0,
        textLeft: 0,
        textMiddle: 0,
        onCanvas: new Cartesian2(),
        inView: true,
        inSight: false,
        approximate: false,
        tick: ticks.add({
          show: false,
          position: new Cartesian3(),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        }),
        beside: newBesideState(),
        model: undefined,
        anchor: { x: 0, y: 0 },
        drawn: { x: 0, y: 0 },
      };
      placeText(marker);
      return marker;
    };
    const markers = new Map<string, ShownMarker>();
    const liveMarkers = new Map<string, ShownMarker>();
    for (const vehicleId of drawing.vehicleIds) {
      liveMarkers.set(vehicleId, newMarker());
    }
    // After those at the live moment, so that where the two are in one
    // place the marker of the moment on show is the one seen.
    for (const vehicleId of drawing.vehicleIds) {
      markers.set(vehicleId, newMarker());
    }

    return {
      mission,
      lines: shownLines,
      markers,
      liveMarkers,
      livePoints: [],
    };
  };

  // The vehicles out of view, as last told: told again only when they
  // change.
  let toldOutOfView = "";
  const tellOutOfView = (vehicleIds: readonly string[]) => {
    const key = vehicleIds.join("\n");
    if (key === toldOutOfView) return;
    toldOutOfView = key;
    onOutOfView(vehicleIds);
  };
  // The free part can change with nothing else to draw, as when the sheet
  // comes to rest over a marker: a frame is drawn, which looks again.
  // A change of its width can change what fits on a line of a marker's
  // text, which is then made again; a change of its height alone, as while
  // the sheet moves, cannot.
  let freeWidth = widestMarkerText(freeArea.viewport().free);
  const stopWatchingFreePart = freeArea.onChange(() => {
    const width = widestMarkerText(freeArea.viewport().free);
    const widthChanged = width !== freeWidth;
    freeWidth = width;
    if (shown === undefined) return;
    if (widthChanged) update();
    scene.requestRender();
  });

  // Whether a place is on the near side of Earth, as the camera sees it.
  const sight = new EllipsoidalOccluder(Ellipsoid.WGS84);
  const onCanvas = (position: Cartesian3) =>
    sight.isPointVisible(position)
      ? SceneTransforms.worldToWindowCoordinates(scene, position)
      : undefined;

  /**
   * Whether what moves with the live moment would show a change: one of
   * its places has come into sight or gone out of it, or has moved by
   * LIVE_STEP_PX on the canvas.
   */
  const liveMovedOnScreen = (
    before: readonly Cartesian3[],
    after: readonly Cartesian3[],
  ) => {
    if (before.length !== after.length) return true;
    sight.cameraPosition = scene.camera.positionWC;
    return after.some((place, index) => {
      const was = before[index];
      const from = was && onCanvas(was);
      const to = onCanvas(place);
      if (from === undefined || to === undefined) return from !== to;
      return Cartesian2.distance(from, to) >= LIVE_STEP_PX;
    });
  };

  /**
   * Brings what is on show to the mission-clock time and the live moment.
   * With `liveOnly`, only the live moment has changed, by itself: if the
   * change would not show, it is left for the next frame that is drawn
   * anyway.
   */
  const update = (liveOnly = false) => {
    if (shown === undefined) return;
    const { mission, markers, liveMarkers } = shown;
    const at = missionDrawingAt(mission.drawing, seconds, liveSeconds);
    // The models stand at the moment on show, as its markers do.
    const modelsMoved = !liveOnly && models.setMissionClockSeconds(seconds);
    const livePoints = at.livePointsM.map((point) => new Cartesian3(...point));
    if (liveOnly && !liveMovedOnScreen(shown.livePoints, livePoints)) {
      liveBehind = true;
      return;
    }
    liveBehind = false;
    shown.livePoints = livePoints;
    let changed = liveOnly || modelsMoved;

    shown.lines.forEach(({ line, primitive, uniforms }, index) => {
      const from = at.drawnFromVertices[index] ?? 0;
      const to = at.drawnToVertices[index] ?? 0;
      const liveFrom = at.liveFromVertices[index] ?? 0;
      const liveTo = at.liveToVertices[index] ?? 0;
      // A line none of which is drawn is not handed to the graphics card,
      // nor one of a vehicle whose path is drawn about a frame center.
      const leftOut =
        (aboutFrameCenter !== undefined &&
          (aboutFrameCenter.linesHidden === true ||
            line.vehicles.every((vehicle) =>
              aboutFrameCenter?.vehicleIds.includes(
                mission.drawing.vehicleIds[vehicle] ?? "",
              ),
            ))) ||
        (linesElsewhere.length > 0 &&
          line.vehicles.every((vehicle) =>
            linesElsewhere.includes(mission.drawing.vehicleIds[vehicle] ?? ""),
          ));
      const drawn = !leftOut && (to > from || liveTo > liveFrom);
      if (primitive.show !== drawn) {
        primitive.show = drawn;
        changed = true;
      }
      if (!drawn) return;
      const behind = fadeAlong(line, at.fadeBehind[index]);
      const ahead = fadeAlong(line, at.fadeAhead[index]);
      const liveBehind = fadeAlong(line, at.liveFadeBehind[index]);
      const places: Omit<TrajectoryLineUniforms, "skyRule"> = {
        flownShare: lengthShareAt(line, at.flownVertices[index] ?? 0),
        drawnFromShare: to > from ? lengthShareAt(line, from) : NO_PART.from,
        drawnToShare: to > from ? lengthShareAt(line, to) : NO_PART.to,
        liveFromShare:
          liveTo > liveFrom ? lengthShareAt(line, liveFrom) : NO_PART.from,
        liveToShare:
          liveTo > liveFrom ? lengthShareAt(line, liveTo) : NO_PART.to,
        fadeBehindSlope: behind.slope,
        fadeBehindOffset: behind.offset,
        fadeAheadSlope: ahead.slope,
        fadeAheadOffset: ahead.offset,
        liveFadeBehindSlope: liveBehind.slope,
        liveFadeBehindOffset: liveBehind.offset,
      };
      if (
        uniforms.flownShare !== places.flownShare ||
        uniforms.drawnFromShare !== places.drawnFromShare ||
        uniforms.drawnToShare !== places.drawnToShare ||
        uniforms.liveFromShare !== places.liveFromShare ||
        uniforms.liveToShare !== places.liveToShare ||
        uniforms.fadeBehindSlope !== places.fadeBehindSlope ||
        uniforms.fadeBehindOffset !== places.fadeBehindOffset ||
        uniforms.fadeAheadSlope !== places.fadeAheadSlope ||
        uniforms.fadeAheadOffset !== places.fadeAheadOffset ||
        uniforms.liveFadeBehindSlope !== places.liveFadeBehindSlope ||
        uniforms.liveFadeBehindOffset !== places.liveFadeBehindOffset
      ) {
        Object.assign(uniforms, places);
        changed = true;
      }
    });

    const inUse = new Set<ShownMarker>();
    const place = (
      drawn: Marker,
      role: MarkerRole,
      among: Map<string, ShownMarker>,
    ) => {
      const marker = among.get(drawn.vehicleIds[0] ?? "");
      if (marker === undefined) return;
      inUse.add(marker);
      // A marker that comes to stand for other vehicles, as the shared one
      // at a separation does, takes its side afresh (marker-beside.ts), so
      // that the two markers of vehicles just apart lean away from each
      // other; it slides there from where it is drawn.
      if (marker.vehicleIds.join("\n") !== drawn.vehicleIds.join("\n")) {
        takeSideAfresh(marker.beside);
      }
      marker.vehicleIds = drawn.vehicleIds;
      const { billboard, label } = marker;
      const position = new Cartesian3(
        ...((role === "live"
          ? around.placeLive?.(drawn.vehicleIds, drawn.earthFixedPositionM)
          : undefined) ?? drawn.earthFixedPositionM),
      );
      if (!marker.placed || !Cartesian3.equals(billboard.position, position)) {
        billboard.position = label.position = marker.tick.position = position;
        marker.placed = true;
        changed = true;
      }
      const { kind, approximate } = drawn.label;
      marker.approximate = approximate;
      // A Tracked position's text gives its last measurement, or the
      // source of its as-flown data, so a new one makes new text.
      const measured =
        drawn.label.kind !== "Tracked"
          ? ""
          : (drawn.label.asFlownSource ?? drawn.label.lastMeasurementMs);
      // The text is made to fit across the free part.
      const widest = widestMarkerText(freeArea.viewport().free);
      const shownFor = `${drawn.vehicleIds.join("\n")}\n${role} ${kind} ${String(approximate)} ${String(measured)} ${String(pixelRatio)} ${String(widest)}`;
      if (marker.shownFor !== shownFor) {
        marker.shownFor = shownFor;
        marker.bracketed = role === "preview";
        billboard.setImage(...imageFor(drawn.label, marker.bracketed));
        label.text = mission.markerText(
          drawn,
          role,
          (line) => textWidth(line) <= widest,
        );
        marker.textWidth = textWidth(label.text);
        marker.textHeight = textHeight(label.text);
        framesOwed = FRAMES_FOR_TEXT;
        changed = true;
      }
    };
    for (const drawn of at.liveMarkers) place(drawn, "live", liveMarkers);
    for (const drawn of at.markers) {
      place(drawn, at.preview ? "preview" : "on-show", markers);
    }
    for (const marker of [...markers.values(), ...liveMarkers.values()]) {
      if (!inUse.has(marker) && marker.placed) {
        marker.placed = false;
        changed = true;
      }
    }

    if (changed) scene.requestRender();
  };

  // Just before each frame is drawn: follow the canvas's pixel density,
  // which is known once CesiumJS has sized the canvas and changes with the
  // page's zoom and the screen; show each marker that has a position and
  // is not behind Earth; and place its text. Markers and their text are
  // drawn over everything, so that no line covers them and none is cut in
  // half at Earth's edge; this test hides a marker and its text together
  // instead. The test is against the ellipsoid the globe is drawn on, with
  // no allowance, which a vehicle on a pad does not need. A marker below
  // the ellipsoid, as on a pad where sea level lies beneath it, is still in
  // sight wherever it is on the near side of the plane through Earth's
  // edge as the camera sees it. It is hidden early only along that edge, in
  // a band at most a few hundred meters wide on the ground and seen edge
  // on, so thinner than a pixel.
  const stopPreparingFrames = scene.preRender.addEventListener(() => {
    if (shown === undefined) return;
    const ratio = canvasPixelRatio();
    if (ratio !== pixelRatio) {
      pixelRatio = ratio;
      update();
    } else if (liveBehind) {
      // A frame is being drawn anyway: the live moment is brought up to
      // date with it.
      update();
    }
    sight.cameraPosition = scene.camera.positionWC;
    const moon = around.moon?.();
    const cameraM: [number, number, number] = [
      scene.camera.positionWC.x,
      scene.camera.positionWC.y,
      scene.camera.positionWC.z,
    ];
    const behindMoon = ({ x, y, z }: Cartesian3) =>
      moon !== undefined && hiddenBySphere(cameraM, [x, y, z], moon);
    models.prepareFrame();
    const nowMs = performance.now();
    const frameMs = lastFrameMs === undefined ? 0 : nowMs - lastFrameMs;
    lastFrameMs = nowMs;
    // The marker of the moment on show that a vehicle's model is under; a
    // preview's marker at the live moment has no model.
    const modelsAt = (marker: ShownMarker) =>
      shown?.markers.get(marker.vehicleIds[0] ?? "") === marker
        ? marker.vehicleIds
        : [];
    const inSight: ShownMarker[] = [];
    for (const marker of [
      ...shown.liveMarkers.values(),
      ...shown.markers.values(),
    ]) {
      const { billboard, label } = marker;
      const visible =
        marker.placed &&
        (aboutFrameCenter?.markersOnly !== true ||
          marker.vehicleIds.some((vehicleId) =>
            aboutFrameCenter?.vehicleIds.includes(vehicleId),
          )) &&
        sight.isPointVisible(billboard.position) &&
        !behindMoon(billboard.position) &&
        SceneTransforms.worldToWindowCoordinates(
          scene,
          billboard.position,
          marker.onCanvas,
        ) !== undefined;
      marker.inSight = visible;
      // The image is left out only where the viewer has switched markers
      // off and every vehicle at the marker has its model on show; the
      // text stays (vehicle-display.ts).
      const image =
        visible &&
        markerImageShown(
          vehicleDisplay,
          marker.vehicleIds.map(
            (vehicleId) =>
              modelsAt(marker).includes(vehicleId) && models.onShow(vehicleId),
          ),
        );
      if (billboard.show !== image) billboard.show = image;
      if (label.show !== visible) label.show = visible;
      marker.model = visible
        ? modelsUnderMarker(
            modelsAt(marker).flatMap((vehicleId) => {
              const model = models.onCanvas(vehicleId);
              return model === undefined ? [] : [model];
            }),
          )
        : undefined;
      if (visible) {
        inSight.push(marker);
      } else {
        drawAboutModel(marker, nowMs, frameMs, false);
      }
    }
    // Which vehicles are out of view at the moment on show: those of each
    // marker there that is behind Earth or the Moon, or outside the free
    // part. A preview's markers at the live moment are not asked: the view
    // center stays with the moment on show. Nor are those a frame center
    // leaves out by choice (`markersOnly`), which are not drawn at all.
    const { free } = freeArea.viewport();
    const out = new Set<string>();
    for (const marker of shown.markers.values()) {
      if (
        aboutFrameCenter?.markersOnly === true &&
        !marker.vehicleIds.some((vehicleId) =>
          aboutFrameCenter?.vehicleIds.includes(vehicleId),
        )
      ) {
        marker.inView = true;
        continue;
      }
      marker.inView =
        !marker.placed ||
        markerInView(
          marker.inView,
          marker.inSight ? marker.onCanvas : undefined,
          free,
        );
      if (!marker.inView) {
        for (const vehicleId of marker.vehicleIds) out.add(vehicleId);
      }
    }
    tellOutOfView(
      around.moving?.() === true
        ? []
        : shown.mission.drawing.vehicleIds.filter((vehicleId) =>
            out.has(vehicleId),
          ),
    );
    // Where each marker's text goes: inside the part of the canvas the
    // interface leaves free (marker-text.ts says how). And it is above the
    // marker unless the nearest other marker is higher up, so that the
    // texts of two vehicles that have just separated lean away from each
    // other. Of two markers at the same height, as for vehicles in one
    // place whose positions are known in different ways, the first in the
    // mission's order has its text above and the other below.
    //
    // Text that would still lie over text already placed, as that of three
    // markers within a few pixels of each other does, is moved on the way
    // it leans, a line at a time, until it is clear, or on the other side
    // of its marker where that way would take it out of the free part
    // (middleClearOfTexts in marker-text.ts): no text is read through
    // another. The order is the same in every frame, so none of them
    // changes place as the clock runs.
    // A frame center's marks, which keep their places: the texts keep
    // clear of them too.
    const marks = around.surfacesTaken?.() ?? [];
    const taken: TextSurface[] = [...marks];
    for (const [index, marker] of inSight.entries()) {
      const { y } = marker.onCanvas;
      let nearest: ShownMarker | undefined;
      let nearestIndex = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const [otherIndex, other] of inSight.entries()) {
        if (other === marker) continue;
        const distance = Cartesian2.distance(marker.onCanvas, other.onCanvas);
        if (distance < nearestDistance) {
          nearest = other;
          nearestIndex = otherIndex;
          nearestDistance = distance;
        }
      }
      // Canvas positions are measured down from the top.
      const above =
        nearest === undefined ||
        y < nearest.onCanvas.y ||
        (y === nearest.onCanvas.y && index < nearestIndex);
      // Where the marker stands about its model, if it has one on show
      // (marker-beside.ts). Its text is then placed from where it settles,
      // above or below it by its own flag, and on its right or over or
      // under it, never on its left, across the model.
      const standsBeside = drawAboutModel(marker, nowMs, frameMs, true, {
        above,
        nearestRisePx:
          nearest === undefined
            ? undefined
            : Math.abs(nearest.onCanvas.y - marker.onCanvas.y),
      });
      const markerAt = new Cartesian2(
        marker.onCanvas.x + marker.anchor.x,
        marker.onCanvas.y + marker.anchor.y,
      );
      const widerPx = marker.bracketed ? BRACKETS_WIDER_PX : 0;
      let place: TextPlace = placeMarkerTextClearOfModel(
        markerAt,
        { width: marker.textWidth, height: marker.textHeight },
        free,
        standsBeside ? (marker.beside.up ?? above) : above,
        widerPx,
        marker.model,
        standsBeside
          ? textFitsRightOf(
              marker.onCanvas,
              besideDistancePx(marker.approximate, marker.bracketed),
              marker.textWidth,
              free,
              widerPx,
            )
          : undefined,
      );
      const text = { width: marker.textWidth, height: marker.textHeight };
      // Where the text beside its marker lies over a frame center's mark or
      // its words, the other side of the marker is tried first, inside the
      // free part, before it is moved a line at a time: as Roman's text
      // beside the L2 point's mark. Over another marker's text it is moved
      // a line at a time as it always was, so with no frame center drawn
      // every text goes where it did before.
      const surfaceAt = ({ surfaceLeft, middle }: TextPlace) => ({
        left: markerAt.x + surfaceLeft,
        right: markerAt.x + surfaceLeft + text.width,
        top: markerAt.y + middle - text.height / 2,
        bottom: markerAt.y + middle + text.height / 2,
      });
      const covers = (
        here: TextSurface,
        among: readonly TextSurface[] = taken,
      ) =>
        among.some(
          (other) =>
            here.left < other.right &&
            here.right > other.left &&
            here.top < other.bottom &&
            here.bottom > other.top,
        );
      let middle: number;
      if (covers(surfaceAt(place), marks)) {
        // Over a frame center's mark or words, which do not move: from
        // each side of the marker, beside it on the other side, and above
        // or below it on the other side, the text is moved a line at a time
        // as always, and the place that ends nearest the marker inside the
        // free part is taken. Where none is, see the fallbacks below. Beside
        // a model, the text is never put on the marker's left.
        const beside =
          !standsBeside &&
          (place.surfaceLeft >= 0 || place.surfaceLeft + text.width <= 0);
        const tries: TextPlace[] = [
          place,
          ...(beside
            ? [
                {
                  surfaceLeft: -place.surfaceLeft - text.width,
                  middle: place.middle,
                },
              ]
            : []),
          { surfaceLeft: place.surfaceLeft, middle: -place.middle },
        ];
        // Where it ends from a try, moved clear of `among`, and whether
        // that is inside the free part and clear of `among`.
        const endFrom = (each: TextPlace, among: readonly TextSurface[]) => {
          const at = middleClearOfTexts(markerAt, text, each, among, free);
          const there = surfaceAt({ ...each, middle: at });
          return {
            place: each,
            middle: at,
            inside:
              !covers(there, among) &&
              there.left >= free.left &&
              there.right <= free.right &&
              there.top >= free.top &&
              there.bottom <= free.bottom,
          };
        };
        const nearestInside = (ends: ReturnType<typeof endFrom>[]) =>
          ends
            .filter(({ inside }) => inside)
            .sort((a, b) => Math.abs(a.middle) - Math.abs(b.middle))[0];
        // Clear of everything inside the free part; else, where the free
        // part has no such room, as on a narrow phone, inside it and
        // clear of the other vehicles' texts, over a frame center's mark
        // or words if it must be: a text over a mark is better than one
        // under the site's name or off the canvas. Where neither is
        // possible (a preview on a narrow phone, where the live marker's
        // text also needs room), the place it began on.
        const texts = taken.slice(marks.length);
        const best =
          nearestInside(tries.map((each) => endFrom(each, taken))) ??
          nearestInside(tries.map((each) => endFrom(each, texts))) ??
          endFrom(place, taken);
        place = best.place;
        middle = best.middle;
      } else {
        middle = middleClearOfTexts(markerAt, text, place, taken, free);
      }
      const { surfaceLeft } = place;
      taken.push(surfaceAt({ surfaceLeft, middle }));
      if (marker.textLeft !== surfaceLeft || marker.textMiddle !== middle) {
        marker.textLeft = surfaceLeft;
        marker.textMiddle = middle;
        placeText(marker);
      }
    }
  });
  const stopPayingFrames = scene.postRender.addEventListener(() => {
    if (framesOwed === 0) return;
    framesOwed -= 1;
    scene.requestRender();
  });

  return {
    show(mission) {
      if (mission !== undefined && mission.drawing === shown?.mission.drawing) {
        // The same drawing with new text: the lines stay as they are.
        shown.mission = mission;
        for (const marker of [
          ...shown.markers.values(),
          ...shown.liveMarkers.values(),
        ]) {
          marker.shownFor = "";
        }
      } else {
        lines.removeAll();
        ticks.removeAll();
        billboards.removeAll();
        labels.removeAll();
        shown = mission === undefined ? undefined : build(mission);
        models.show(mission?.drawing, mission?.vehicleModels ?? {});
        // Another mission's vehicles, or none: the next frame says which
        // of them are out of view.
        tellOutOfView([]);
        scene.requestRender();
      }
      update();
    },
    setMissionClockSeconds(missionClockSeconds) {
      seconds = missionClockSeconds;
      update();
    },
    setLiveClockSeconds(liveClockSeconds) {
      if (liveClockSeconds === liveSeconds) return;
      // Entering or leaving a preview changes what is drawn; within one,
      // the live moment has only moved on.
      const within =
        liveClockSeconds !== undefined && liveSeconds !== undefined;
      liveSeconds = liveClockSeconds;
      update(within);
    },
    markerSpots() {
      if (shown === undefined) return [];
      return [...shown.liveMarkers.values(), ...shown.markers.values()]
        .filter(({ inSight }) => inSight)
        .map(({ onCanvas: { x, y } }) => ({ x, y }));
    },
    vehiclesAt(point, kind) {
      if (shown === undefined) return [];
      // Markers as the last frame drew them: those in sight, each with its
      // text where it was placed. Those at the live moment come first, as
      // they are drawn first, under the others.
      // Of each, only the vehicles a pick would make the view center: in a
      // preview, a live marker stands for a vehicle that may be past the
      // end of its trajectory, or lost, by the moment on show, and a click
      // on it would change nothing, under a hand, while its row's button
      // says why it cannot be chosen. Such a marker is not a target, so a
      // mouse over it keeps its cursor and a pick there finds what else is
      // near.
      const { vehicles } = shown.mission.drawing;
      const centerable = (vehicleId: string) =>
        canBeCentered(
          vehicles.find(({ trajectory }) => trajectory.vehicleId === vehicleId),
          seconds,
        );
      const targets = [...shown.liveMarkers.values(), ...shown.markers.values()]
        .filter(({ inSight }) => inSight)
        .flatMap((marker): PickTarget[] => {
          const vehicleIds = marker.vehicleIds.filter(centerable);
          if (vehicleIds.length === 0) return [];
          // Where the marker and its text are drawn, beside a model or not.
          const x = marker.onCanvas.x + marker.drawn.x;
          const y = marker.onCanvas.y + marker.drawn.y;
          const left = x + marker.textLeft;
          return [
            {
              vehicleIds,
              middle: { x, y },
              // The marker as drawn: its disc or rings, or a preview's
              // brackets to their corners; none where its image is not
              // drawn, as with markers off: a press there is measured from
              // the position as before.
              radiusPx: !marker.billboard.show
                ? 0
                : marker.bracketed
                  ? BRACKETS_REACH_PX
                  : markerDiameterPx(marker.approximate, false) / 2,
              // A pick on a vehicle's model does what a pick on its
              // marker does. Models stand at the moment on show.
              models:
                shown?.markers.get(marker.vehicleIds[0] ?? "") === marker
                  ? marker.vehicleIds.flatMap((vehicleId) => {
                      const model = models.onCanvas(vehicleId);
                      return model === undefined ? [] : [model];
                    })
                  : [],
              text: {
                left,
                right: left + marker.textWidth,
                top: y + marker.textMiddle - marker.textHeight / 2,
                bottom: y + marker.textMiddle + marker.textHeight / 2,
              },
            },
          ];
        });
      return vehiclesPickedAt(
        point,
        targets,
        kind,
        shown.mission.drawing.vehicleIds,
      );
    },
    setVehicleDisplay(display) {
      vehicleDisplay = display;
      models.setDisplay(display);
    },
    setLinesDrawnElsewhere(vehicleIds) {
      if (vehicleIds.join("\n") === linesElsewhere.join("\n")) return;
      linesElsewhere = vehicleIds;
      update();
      scene.requestRender();
    },
    setAboutFrameCenter(about) {
      const key = (each: AboutFrameCenter | undefined) =>
        `${each?.vehicleIds.join("\n") ?? ""} ${String(each?.markersOnly)} ${String(each?.linesHidden)}`;
      if (key(about) === key(aboutFrameCenter)) return;
      aboutFrameCenter = about;
      // The models of the mission's other vehicles go too, in the frame
      // center's view and with a payload drawn about it far out as the
      // center: near Earth they would stand over Earth's mark, turning
      // with Earth. Their markers keep to the rule above.
      models.setOnly(about?.vehicleIds);
      update();
      scene.requestRender();
    },
    destroy() {
      models.destroy();
      stopPreparingFrames();
      stopPayingFrames();
      if (wakeTimer !== undefined) clearTimeout(wakeTimer);
      stopWatchingFreePart();
      shown = undefined;
      if (!scene.isDestroyed()) scene.primitives.remove(root);
    },
  };
}
