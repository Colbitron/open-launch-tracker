// Draws a mission's vehicles as 3D models: hands CesiumJS a glTF file for
// each vehicle that has one (vehicle-model-catalog.ts) and, before every
// frame, puts each where vehicle-model-placing.ts says, pointing the way
// vehicle-orientation.ts works out. CesiumJS decides nothing here.
// mission-layer.ts owns this, and asks it which vehicles' models are on
// show, so that a vehicle with none keeps its marker, and where each lies
// on the canvas, so that a pick on a model picks its vehicle and a
// marker's text keeps clear of it.
//
// A model's file is asked for only once it is wanted: none for a mission
// with no models, and none while 3D models are switched off
// (vehicle-model-loading.ts). A vehicle drawn with one model after another,
// as Orion is, has each of its files asked for at once, so that the next is
// ready when its moment comes, and one at a time is shown.
//
// The models are lit as the viewer chooses (vehicle-display.ts,
// VehicleLighting): by default by a light that stays with the camera,
// above it and to its left, so that a model looks the same by day and by
// night, as a vehicle's marker does; or by the Sun, with the camera's
// light dimmed in Earth's shadow, or by the Sun alone. The color of a part is
// its own; the light only shades it. Each has a thin dark edge, like the
// casing of a trajectory's line, so that a pale model stays legible on
// cloud and ice.
import type { Vector3 } from "@open-launch-tracker/flight-model";
import {
  Cartesian2,
  Cartesian3,
  CircleGeometry,
  Color,
  ColorGeometryInstanceAttribute,
  CustomShader,
  Ellipsoid,
  EllipsoidalOccluder,
  GeometryInstance,
  GroundPrimitive,
  JulianDate,
  LightingModel,
  Matrix3,
  Matrix4,
  Model,
  PerInstanceColorAppearance,
  PrimitiveCollection,
  SceneTransforms,
  ShadowMode,
  Simon1994PlanetaryPositions,
  Transforms,
  UniformType,
} from "cesium";
import type { ModelNode, PerspectiveFrustum, Scene } from "cesium";
import { sunlitShare } from "#lib/3d-view/earth-shadow.js";
import type { MissionDrawing } from "#lib/3d-view/mission-drawing.js";
import { VEHICLE_MODELS } from "#lib/3d-view/vehicle-model-catalog.js";
import type {
  ModelShape,
  VehicleModelChoice,
  VehicleModelSpec,
} from "#lib/3d-view/vehicle-model-catalog.js";
import { createModelLoading } from "#lib/3d-view/vehicle-model-loading.js";
import {
  deckPlace,
  deckShare,
  deckShownAt,
  uncertaintyAlpha,
} from "#lib/3d-view/droneship-deck.js";
import {
  modelShapeAt,
  placeModels,
  positionsToPlace,
  roomAt,
} from "#lib/3d-view/vehicle-model-placing.js";
import type { ModelToPlace } from "#lib/3d-view/vehicle-model-placing.js";
import { vehicleOrientationAt } from "#lib/3d-view/vehicle-orientation.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";
import type { VehicleDisplay, VehicleLighting } from "#lib/vehicle-display.js";

/** A model as it lies on the canvas, in CSS pixels: a line with a width. */
export interface ModelOnCanvas {
  /** Its base, and its nose. */
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  /** Half its width. */
  readonly radiusPx: number;
}

export interface VehicleModels {
  /**
   * Draws a mission's models in place of those drawn: `models` gives the
   * model of each vehicle that has one, by vehicle id, and when its
   * fairing goes. Undefined draws none.
   */
  show: (
    drawing: MissionDrawing | undefined,
    models: Readonly<Record<string, VehicleModelChoice>>,
  ) => void;
  /** Moves the models to a mission-clock time. Returns whether any moved. */
  setMissionClockSeconds: (seconds: number | undefined) => boolean;
  /** Whether models are drawn at all, and how large: the viewer's choices. */
  setDisplay: (
    display: Pick<VehicleDisplay, "models" | "modelLengthPx" | "lighting">,
  ) => void;
  /**
   * Draws only the models of these vehicles, as while a frame center draws
   * their paths, where the others are near Earth, at its mark; undefined
   * draws every one, as always.
   */
  setOnly: (vehicleIds: readonly string[] | undefined) => void;
  /** Just before a frame is drawn: places every model for the camera. */
  prepareFrame: () => void;
  /** Whether a vehicle's model is on show, as the last frame was prepared. */
  onShow: (vehicleId: string) => boolean;
  /** Where a vehicle's model lies on the canvas, if it is on show. */
  onCanvas: (vehicleId: string) => ModelOnCanvas | undefined;
  destroy: () => void;
}

interface ShownModel extends ModelToPlace {
  /** Its own trajectory's positions; none for a vehicle with no trajectory. */
  readonly ownPositions: VehiclePositions | undefined;
  readonly fairingSeparationSeconds: number | undefined;
  /** When it separates from the carrier it rides on, if it rides on one. */
  readonly carrierSeparationSeconds: number | undefined;
  /** The mission's T-zero, for a model pointed by the Sun. */
  readonly tZeroMs: number | undefined;
  /** Its first model, and those that take its place (`modelShapeAt`). */
  readonly first: VehicleModelSpec;
  readonly shapes: readonly ModelShape[] | undefined;
  /** The model it is drawn with at the moment on show. */
  spec: VehicleModelSpec;
  /** The carrier it rides on, if it is shown. */
  carrier: ShownModel | undefined;
  orientation: ModelToPlace["orientation"];
  form: NonNullable<ModelToPlace["form"]>;
  roomM: number;
  lastFlying: ModelToPlace["lastFlying"];
  /**
   * The last lastFlying worked out, and the positions and rules it was
   * worked out from: it is the same at every moment past the end.
   */
  lastFlyingFrom:
    | {
        readonly positions: VehiclePositions;
        readonly by: VehicleModelSpec;
        readonly orientation: ModelToPlace["lastFlying"];
      }
    | undefined;
  onCanvas: ModelOnCanvas | undefined;
}

/**
 * In Earth's shadow, with "sun-dim-night", how much of the camera's light
 * a model keeps: chosen by pictures, so that night shows on it and it
 * stays plain to see against the night side (the project's choice).
 */
const NIGHT_SHARE = 0.5;
/**
 * Lit by the Sun, how much of its color a part turned from the Sun keeps,
 * and a whole model in Earth's shadow with "sun-only": a little, so that
 * the shape still reads against black (the prototype's figure).
 */
const SUN_AMBIENT = 0.06;
/** Each lighting as the shader takes it. */
const LIGHTING_CODE: Readonly<Record<VehicleLighting, number>> = {
  camera: 0,
  "sun-dim-night": 1,
  "sun-only": 2,
};
const glsl = (value: number) => value.toFixed(4);

/**
 * The shading of one model: its own, as each is lit by where its vehicle
 * is. The camera's light is above the camera and to its left: a part facing
 * it has its own color, one facing away keeps under half of it, so that the
 * shape still reads. The Sun's is CesiumJS's, for the moment on show to
 * within the 15 s that day-night.ts keeps CesiumJS's clock; `u_sunlit` is
 * how much of the Sun the vehicle sees past Earth (earth-shadow.ts).
 */
const shading = () =>
  new CustomShader({
    lightingModel: LightingModel.UNLIT,
    uniforms: {
      u_lighting: { type: UniformType.FLOAT, value: 0 },
      u_sunlit: { type: UniformType.FLOAT, value: 1 },
    },
    fragmentShaderText: `
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        vec3 normal = normalize(fsInput.attributes.normalEC);
        vec3 light = normalize(vec3(-0.5, 0.62, 0.6));
        float camera = 0.44 + 0.56 * max(dot(normal, light), 0.0);
        float sun = ${glsl(SUN_AMBIENT)} + ${glsl(1 - SUN_AMBIENT)} *
          max(dot(normal, czm_sunDirectionEC), 0.0);
        float night = u_lighting < 1.5
          ? ${glsl(NIGHT_SHARE)} * camera
          : ${glsl(SUN_AMBIENT)};
        float lit = u_lighting < 0.5 ? camera : mix(night, sun, u_sunlit);
        material.diffuse *= lit;
      }
    `,
  });

const scratchToEarthFixed = new Matrix3();
const scratchTowardSun = new Cartesian3();

/** The direction to the Sun at a moment, in the Earth-fixed frame, as day-night.ts finds it. */
function towardSunAt(instantMs: number): Vector3 {
  const time = JulianDate.fromDate(new Date(instantMs));
  Transforms.computeIcrfToCentralBodyFixedMatrix(time, scratchToEarthFixed);
  Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(
    time,
    scratchTowardSun,
  );
  Matrix3.multiplyByVector(
    scratchToEarthFixed,
    scratchTowardSun,
    scratchTowardSun,
  );
  return [scratchTowardSun.x, scratchTowardSun.y, scratchTowardSun.z];
}
/** How long before the end of a trajectory its last moment of flight is taken. */
const LAST_FLYING_BEFORE_END_SECONDS = 0.05;
/** How wide a model's dark edge is, in pixels. */
const EDGE_PX = 1;

/** What a model's file is loaded as, for one vehicle. */
const loadKey = (vehicleId: string, file: string) => `${vehicleId} ${file}`;
/**
 * The droneship's deck under a booster that lands on one (droneship-deck.ts),
 * loaded as that booster's.
 */
const DECK_FILE = "droneship.glb";
const deckKey = (vehicleId: string) => loadKey(`${vehicleId} deck`, DECK_FILE);
/** Every file a vehicle is drawn with, its first model's first. */
const filesOf = (first: VehicleModelSpec, shapes?: readonly ModelShape[]) => [
  ...new Set([
    first.file,
    ...(shapes ?? []).map(({ id }) => VEHICLE_MODELS[id].file),
  ]),
];

const scratchRotation = new Matrix3();
const scratchSide = new Cartesian3();

/**
 * Draws models in a scene, as part of `parent`, so that whatever is added
 * to `parent` later, as the markers are, is drawn over them. `siteRoot` is
 * the address of the site's root, ending in a slash, and `edge` the color
 * of a model's dark edge.
 */
export function createVehicleModels(
  scene: Scene,
  parent: PrimitiveCollection,
  siteRoot: string,
  edge: Color,
): VehicleModels {
  const collection = parent.add(new PrimitiveCollection());
  let shown: ShownModel[] = [];
  let only: readonly string[] | undefined;
  let lengthPx: number | undefined;
  let lighting: VehicleLighting = "camera";
  let seconds: number | undefined;
  const sight = new EllipsoidalOccluder(Ellipsoid.WGS84);

  const loading = createModelLoading<Model>({
    load: (file) =>
      Model.fromGltfAsync({
        url: `${siteRoot}models/${file}`,
        show: false,
        // The site picks by where things are on the canvas (marker-pick.ts).
        allowPicking: false,
        shadows: ShadowMode.DISABLED,
        customShader: shading(),
        // Nothing here is lit by its surroundings.
        environmentMapOptions: { enabled: false },
        silhouetteColor: edge,
        silhouetteSize: EDGE_PX,
      }),
    // A model is made ready by the scene, a few frames after it is added,
    // so it is added as it arrives, hidden, whether or not it is ever
    // placed: with 3D models switched off meanwhile, or no position at
    // the moment on show, it would otherwise never be ready, and the
    // frames asked for on its account would never stop.
    onLoaded(key, model) {
      collection.add(model);
      // CesiumJS tells of a failure from inside its drawing of a frame,
      // where a model must not be taken out of the scene: it is let go
      // once that frame is done.
      model.errorEvent.addEventListener((cause: unknown) => {
        queueMicrotask(() => {
          loading.failed(key, cause);
        });
      });
      scene.requestRender();
    },
    ready: (model) => model.ready,
    onFailed(key, cause) {
      // For whoever looks into it: the vehicle keeps its marker while that
      // model is the one to draw.
      console.warn(`The model ${key} could not be loaded.`, cause);
    },
    discard(model) {
      // Taking it out of the scene lets go of it; one that never reached
      // the scene is let go here.
      if (!collection.remove(model) && !model.isDestroyed()) model.destroy();
    },
  });

  // A model is made ready frame by frame once its file has arrived, and
  // nothing else asks for those frames. They stop when every model that
  // was asked for is ready or has failed (vehicle-model-loading.ts).
  const stopReadying = scene.postRender.addEventListener(() => {
    if (loading.settling()) scene.requestRender();
  });

  /** A vehicle's model as loaded: the one it is drawn with now, by default. */
  const loadedOf = (model: ShownModel, file = model.spec.file) =>
    loading.loaded(loadKey(model.vehicleId, file));
  /** Hides a vehicle's models: all of them, or all but one file's. */
  const hide = (model: ShownModel, keep?: string) => {
    if (keep === undefined) model.onCanvas = undefined;
    for (const file of filesOf(model.first, model.shapes)) {
      if (file === keep) continue;
      const loaded = loadedOf(model, file);
      if (loaded?.show === true) loaded.show = false;
    }
  };

  /**
   * Draws the deck under a booster whose trajectory ends on a droneship,
   * from a minute before its landing, to its booster's scale, where its
   * booster's model is placed and ready to draw (droneship-deck.ts); hides
   * it otherwise. It is lit as the vehicles are, by the viewer's choice of
   * light, with the share of the Sun seen at the landing point. It lies on
   * the canvas nowhere the site picks: a click on it picks nothing.
   */
  const placeDeck = (
    model: ShownModel,
    placed: ReturnType<typeof placeModels>,
    towardSun: Vector3 | undefined,
    cameraM: Vector3,
    viewHeightPx: number,
  ) => {
    const positions = model.ownPositions;
    if (positions?.onDroneship !== true) return;
    const circle = circles.get(model.vehicleId);
    const deck = loading.loaded(deckKey(model.vehicleId));
    // No circle without its deck, as where the deck's model was let go
    // after it failed.
    if (deck === undefined) {
      if (circle?.show === true) circle.show = false;
      return;
    }
    const place = placed.find(({ vehicleId }) => vehicleId === model.vehicleId);
    // Only under its booster's model as drawn: never a deck under a marker
    // alone, while the booster's file is still on its way or has failed.
    const booster = loadedOf(model);
    const where =
      place === undefined ||
      booster?.ready !== true ||
      seconds === undefined ||
      !deckShownAt(positions, seconds) ||
      (only !== undefined && !only.includes(model.vehicleId))
        ? undefined
        : deckPlace(positions, place.metersPerPixel);
    // Far out it fades, and is not drawn with the whole Earth in view
    // (deckShare), and its circle with it.
    const share =
      where === undefined
        ? 0
        : deckShare(
            Math.hypot(
              where.deckM[0] - cameraM[0],
              where.deckM[1] - cameraM[1],
              where.deckM[2] - cameraM[2],
            ),
          );
    if (place === undefined || where === undefined || share === 0) {
      if (deck.show) deck.show = false;
      if (circle?.show === true) circle.show = false;
      return;
    }
    showCircle(model, positions, where.landingM, (radiusM) =>
      uncertaintyAlpha(
        (2 * radiusM) / place.metersPerPixel,
        viewHeightPx,
        share,
      ),
    );
    // The deck's file lies flat, its length along glTF's +Z, which
    // CesiumJS makes the model's +X, and its deck's normal along glTF's
    // +Y, the model's +Z (vehicle-models.md, "The format").
    const bow = new Cartesian3(...where.bow);
    const up = new Cartesian3(...where.up);
    const side = Cartesian3.cross(up, bow, scratchSide);
    Matrix3.setColumn(scratchRotation, 0, bow, scratchRotation);
    Matrix3.setColumn(scratchRotation, 1, side, scratchRotation);
    Matrix3.setColumn(scratchRotation, 2, up, scratchRotation);
    const matrix = Matrix4.fromRotationTranslation(
      scratchRotation,
      new Cartesian3(...where.deckM),
    );
    if (!Matrix4.equals(deck.modelMatrix, matrix)) deck.modelMatrix = matrix;
    // To its booster's scale: "A: true proportion".
    if (deck.scale !== place.scale) deck.scale = place.scale;
    // "Light on 3D models", as on its booster, the Sun's share taken where
    // the deck lies.
    deck.customShader.setUniform("u_lighting", LIGHTING_CODE[lighting]);
    deck.customShader.setUniform(
      "u_sunlit",
      towardSun === undefined ? 1 : sunlitShare(where.deckM, towardSun),
    );
    // Faded by its color's alpha, which CesiumJS draws as translucent only
    // while it is under 1, and its dark edge with it. CesiumJS's types
    // promise a color, but a model has none until one is set.
    if (((deck.color as Color | undefined)?.alpha ?? 1) !== share) {
      deck.color = Color.WHITE.withAlpha(share);
      deck.silhouetteColor = edge.withAlpha(edge.alpha * share);
    }
    if (!deck.show) deck.show = true;
  };

  // The circle of a droneship landing's uncertainty, for each booster whose
  // trajectory's end gives one (droneship-deck.ts, UNCERTAINTY_FILL_ALPHA):
  // a ground primitive, which lies on the globe whatever its tiles, made
  // once the heights CesiumJS needs for one have arrived from the site's
  // own copy of its assets.
  const circles = new Map<string, GroundPrimitive>();
  let groundReady: "no" | "asked" | "yes" | "failed" = "no";
  const showCircle = (
    model: ShownModel,
    positions: VehiclePositions,
    landingM: Vector3,
    alphaFor: (radiusM: number) => number,
  ) => {
    const end = positions.trajectory.end;
    const radiusM =
      end?.kind === "droneship" ? end.uncertaintyRadiusM : undefined;
    if (radiusM === undefined) return;
    if (groundReady === "no") {
      groundReady = "asked";
      GroundPrimitive.initializeTerrainHeights().then(
        () => {
          groundReady = "yes";
          scene.requestRender();
        },
        (cause: unknown) => {
          groundReady = "failed";
          console.warn("The droneship's circle cannot be drawn.", cause);
        },
      );
    }
    if (groundReady !== "yes") return;
    const alpha = Math.round(255 * alphaFor(radiusM));
    let circle = circles.get(model.vehicleId);
    if (circle === undefined) {
      circle = collection.add<GroundPrimitive>(
        new GroundPrimitive({
          geometryInstances: new GeometryInstance({
            id: "uncertainty",
            geometry: new CircleGeometry({
              center: new Cartesian3(...landingM),
              radius: radiusM,
              vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
            }),
            attributes: {
              color: ColorGeometryInstanceAttribute.fromColor(
                Color.WHITE.withAlpha(alpha / 255),
              ),
            },
          }),
          appearance: new PerInstanceColorAppearance({
            flat: true,
            translucent: true,
          }),
          asynchronous: false,
          allowPicking: false,
        }),
      );
      circles.set(model.vehicleId, circle);
    }
    if (circle.ready) {
      const attributes = circle.getGeometryInstanceAttributes("uncertainty") as
        { color: Uint8Array } | undefined;
      if (attributes !== undefined && attributes.color[3] !== alpha) {
        attributes.color = ColorGeometryInstanceAttribute.toValue(
          Color.WHITE.withAlpha(alpha / 255),
          attributes.color,
        );
      }
    }
    if (!circle.show) circle.show = true;
  };

  return {
    show(drawing, models) {
      // Every vehicle with a model: those with a trajectory, in the
      // mission's order, then those with none, which are drawn only while
      // they ride on a carrier (positionsToPlace).
      // Another mission's circles go with it.
      for (const circle of circles.values()) collection.remove(circle);
      circles.clear();
      const own = new Map(
        (drawing?.vehicles ?? []).map(
          (positions) => [positions.trajectory.vehicleId, positions] as const,
        ),
      );
      const ids = [
        ...own.keys(),
        ...Object.keys(models).filter((vehicleId) => !own.has(vehicleId)),
      ];
      shown = ids.flatMap((vehicleId): ShownModel[] => {
        const choice = Object.hasOwn(models, vehicleId)
          ? models[vehicleId]
          : undefined;
        if (choice === undefined) return [];
        const spec = VEHICLE_MODELS[choice.id];
        const ownPositions = own.get(vehicleId);
        if (ownPositions === undefined && spec.ridesOn === undefined) {
          return [];
        }
        return [
          {
            vehicleId,
            first: spec,
            shapes: choice.shapes,
            spec,
            ownPositions,
            fairingSeparationSeconds: choice.fairingSeparationSeconds,
            carrierSeparationSeconds: choice.carrierSeparationSeconds,
            tZeroMs: choice.tZeroMs,
            carrier: undefined,
            orientation: undefined,
            form: modelShapeAt(spec, undefined, undefined, 0).form,
            roomM: 0,
            lastFlying: undefined,
            lastFlyingFrom: undefined,
            onCanvas: undefined,
          },
        ];
      });
      for (const model of shown) {
        model.carrier = shown.find(
          (other) => other !== model && other.first.id === model.first.ridesOn,
        );
      }
      loading.show(
        new Map([
          ...shown.flatMap(({ vehicleId, first, shapes }) =>
            filesOf(first, shapes).map(
              (file) => [loadKey(vehicleId, file), file] as const,
            ),
          ),
          // A deck under each booster whose trajectory ends on a droneship.
          ...shown
            .filter(({ ownPositions }) => ownPositions?.onDroneship === true)
            .map(({ vehicleId }) => [deckKey(vehicleId), DECK_FILE] as const),
        ]),
      );
      this.setMissionClockSeconds(seconds);
    },

    setMissionClockSeconds(missionClockSeconds) {
      seconds = missionClockSeconds;
      let moved = false;
      for (const model of shown) {
        const before = model.orientation;
        // Its own positions, or its carrier's while it rides with no
        // position of its own (vehicle-model-placing.ts, positionsToPlace).
        const positions =
          seconds === undefined || !Number.isFinite(seconds)
            ? undefined
            : positionsToPlace(
                model.ownPositions,
                model.carrier?.ownPositions,
                model.carrierSeparationSeconds,
                seconds,
              );
        const formBefore = model.form;
        const specBefore = model.spec;
        if (seconds !== undefined && Number.isFinite(seconds)) {
          const { spec, form } = modelShapeAt(
            model.first,
            model.shapes,
            model.fairingSeparationSeconds,
            seconds,
          );
          model.spec = spec;
          model.form = form;
        }
        if (
          specBefore !== model.spec ||
          formBefore.fairing !== model.form.fairing ||
          formBefore.middleM !== model.form.middleM ||
          formBefore.lengthM !== model.form.lengthM
        ) {
          moved = true;
        }
        // Pointed by its own rules on its own positions, or by its
        // carrier's on the carrier's.
        const by =
          positions === model.ownPositions
            ? model.spec
            : (model.carrier?.first ?? model.spec);
        const now =
          positions === undefined || seconds === undefined
            ? undefined
            : vehicleOrientationAt(
                positions,
                by.orientation,
                seconds,
                by.boosterUnpowered,
                by.flownBy,
                model.tZeroMs,
              );
        model.orientation = now;
        model.roomM =
          now === undefined || positions === undefined
            ? 0
            : roomAt(positions, now.positionM);
        // Past the end of its trajectory, how it pointed at its last moment
        // of flight (ModelToPlace, lastFlying).
        const end = positions?.span.endMissionClockSeconds;
        if (
          positions === undefined ||
          seconds === undefined ||
          end === undefined ||
          seconds < end
        ) {
          model.lastFlying = undefined;
        } else {
          let from = model.lastFlyingFrom;
          if (from?.positions !== positions || from.by !== by) {
            from = {
              positions,
              by,
              orientation: vehicleOrientationAt(
                positions,
                by.orientation,
                end - LAST_FLYING_BEFORE_END_SECONDS,
                by.boosterUnpowered,
                by.flownBy,
                model.tZeroMs,
              ),
            };
            model.lastFlyingFrom = from;
          }
          model.lastFlying = from.orientation;
        }
        const same =
          before === now ||
          (before !== undefined &&
            now !== undefined &&
            before.positionM.every((part, i) => part === now.positionM[i]) &&
            before.nose.every((part, i) => part === now.nose[i]) &&
            before.windward.every((part, i) => part === now.windward[i]));
        if (!same) moved = true;
      }
      return moved;
    },

    setDisplay(display) {
      lengthPx = display.models ? display.modelLengthPx : undefined;
      lighting = display.lighting;
      loading.want(display.models);
      scene.requestRender();
    },

    setOnly(vehicleIds) {
      if (vehicleIds?.join("\n") === only?.join("\n")) return;
      only = vehicleIds;
      scene.requestRender();
    },

    prepareFrame() {
      const { camera, canvas } = scene;
      sight.cameraPosition = camera.positionWC;
      // Where the Sun is at the moment on show, for a light by the Sun.
      const tZeroMs = shown.find(
        (model) => model.tZeroMs !== undefined,
      )?.tZeroMs;
      const towardSun =
        lighting === "camera" ||
        tZeroMs === undefined ||
        seconds === undefined ||
        !Number.isFinite(seconds)
          ? undefined
          : towardSunAt(tZeroMs + seconds * 1000);
      const placed =
        lengthPx === undefined
          ? []
          : placeModels(
              // Every model shown is placed, its file arrived or not, so
              // that a stack is scaled and stacked as it will be drawn
              // from the first frame: Falcon 9 with Dragon is not drawn as
              // a Falcon 9 with a fairing until dragon.glb arrives, nor
              // ever if it does not. Only those whose file has arrived are
              // drawn (below); the rest keep their markers.
              shown,
              {
                positionM: [
                  camera.positionWC.x,
                  camera.positionWC.y,
                  camera.positionWC.z,
                ],
                // CesiumJS's field of view is across the canvas's longer
                // side; this is the angle across its height.
                metersPerPixelAtAMeter:
                  (2 *
                    Math.tan(
                      ((camera.frustum as PerspectiveFrustum).fovy ??
                        Math.PI / 3) / 2,
                    )) /
                  Math.max(canvas.clientHeight, 1),
              },
              lengthPx,
            );
      for (const model of shown) {
        const place = placed.find(
          ({ vehicleId }) => vehicleId === model.vehicleId,
        );
        const loaded = loadedOf(model);
        if (
          place === undefined ||
          loaded === undefined ||
          (only !== undefined && !only.includes(model.vehicleId))
        ) {
          hide(model);
          continue;
        }
        // Only the model it is drawn with now; the others it has wait.
        hide(model, model.spec.file);
        const base = new Cartesian3(...place.baseM);
        const nose = new Cartesian3(...place.nose);
        // CesiumJS turns a glTF model so that its +Y is the model's +Z and
        // its +Z the model's +X: the nose along Z, the windward side along
        // X (vehicle-models.md, at the package's root).
        const windward = new Cartesian3(...place.windward);
        const side = Cartesian3.cross(nose, windward, scratchSide);
        // A model drawn narrower than its file, across its long axis only
        // (VehicleModelSpec, drawnWidthShare).
        const across = place.spec.drawnWidthShare ?? 1;
        Cartesian3.multiplyByScalar(windward, across, windward);
        Cartesian3.multiplyByScalar(side, across, side);
        Matrix3.setColumn(scratchRotation, 0, windward, scratchRotation);
        Matrix3.setColumn(scratchRotation, 1, side, scratchRotation);
        Matrix3.setColumn(scratchRotation, 2, nose, scratchRotation);
        const matrix = Matrix4.fromRotationTranslation(scratchRotation, base);
        if (!Matrix4.equals(loaded.modelMatrix, matrix)) {
          loaded.modelMatrix = matrix;
        }
        if (loaded.scale !== place.scale) loaded.scale = place.scale;
        // Its light: how much of the Sun the vehicle sees past Earth, from
        // its own published position (or its carrier's, while it rides).
        loaded.customShader.setUniform("u_lighting", LIGHTING_CODE[lighting]);
        loaded.customShader.setUniform(
          "u_sunlit",
          towardSun === undefined
            ? 1
            : sunlitShare(
                model.orientation?.positionM ?? place.positionM,
                towardSun,
              ),
        );
        // Its dark edge, unless it would draw another model dark
        // (PlacedModel, outlined).
        const edgePx = place.outlined ? EDGE_PX : 0;
        if (loaded.silhouetteSize !== edgePx) loaded.silhouetteSize = edgePx;
        // Only the fairing goes at its separation: the node that holds
        // it is hidden, and the rest of the model stays as it was.
        const { fairing } = place.spec;
        if (fairing !== undefined && loaded.ready) {
          // CesiumJS's types promise a node, but it gives none for a name
          // the file does not have.
          const node = loaded.getNode(fairing.node) as ModelNode | undefined;
          if (node !== undefined && node.show !== place.form.fairing) {
            node.show = place.form.fairing;
          }
        }
        if (!loaded.show) loaded.show = true;

        // Where it lies on the canvas; nowhere while its position is
        // behind Earth, where its marker is not shown either, or until
        // CesiumJS has made it ready to draw.
        const tip = Cartesian3.add(
          base,
          Cartesian3.multiplyByScalar(
            nose,
            place.form.drawnLengthM * place.scale,
            new Cartesian3(),
          ),
          new Cartesian3(),
        );
        const inSight =
          loaded.ready &&
          sight.isPointVisible(new Cartesian3(...place.positionM));
        const from = inSight
          ? SceneTransforms.worldToWindowCoordinates(
              scene,
              base,
              new Cartesian2(),
            )
          : undefined;
        const to = inSight
          ? SceneTransforms.worldToWindowCoordinates(
              scene,
              tip,
              new Cartesian2(),
            )
          : undefined;
        model.onCanvas =
          from !== undefined && to !== undefined
            ? {
                from: { x: from.x, y: from.y },
                to: { x: to.x, y: to.y },
                radiusPx:
                  (place.form.radiusM * place.scale * across) /
                  place.metersPerPixel,
              }
            : undefined;
      }
      const cameraM: Vector3 = [
        camera.positionWC.x,
        camera.positionWC.y,
        camera.positionWC.z,
      ];
      for (const model of shown) {
        placeDeck(model, placed, towardSun, cameraM, canvas.clientHeight);
      }
    },

    onShow(vehicleId) {
      return shown.some(
        (model) =>
          model.vehicleId === vehicleId && model.onCanvas !== undefined,
      );
    },

    onCanvas(vehicleId) {
      return shown.find((model) => model.vehicleId === vehicleId)?.onCanvas;
    },

    destroy() {
      stopReadying();
      shown = [];
      loading.clear();
      if (!scene.isDestroyed() && !parent.isDestroyed()) {
        parent.remove(collection);
      }
    },
  };
}
