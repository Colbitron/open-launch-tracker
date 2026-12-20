// Draws the Moon for a mission whose files place it (the trajectory file's
// `bodies`), as every mission's do: a sphere of the Moon's mean radius at
// its published position, turned as the Moon turns, with NASA's map of it,
// lit by the Sun, and the Moon's orbit, a faint line it moves along.
// CesiumJS's own Moon stays hidden (globe.ts): it is placed by a series that
// is up to 1,210 km off during Artemis I, and its map is too coarse to keep
// (docs/spec/3d-view.md, "View centers").
//
// Where it is. The Moon's position is the flight-model library's sample of
// its published path, in the inertial frame of the mission's T-zero, turned
// into the Earth-fixed frame the globe is drawn in by Earth's turn since
// T-zero, as every vehicle's is, so that the Moon and Orion agree.
//
// How it is turned. No source in the published files gives the Moon's
// orientation, so it is CesiumJS's: the IAU's model of the Moon's rotation as
// CesiumJS 1.147 gives it (`IauOrientationAxes`, the axes its own
// `Scene/Moon.js` turns its Moon by), at the moment on show as a calendar
// date. Not `Transforms.computeIcrfToMoonFixedMatrix`: in 1.147 it builds the
// rotation from a heading, pitch and roll that keep no face toward Earth, and
// the point beneath Earth wanders the whole Moon over a month. The IAU axes
// keep it within 6.3° of longitude and 6.8° of latitude of the near side's
// middle over Artemis I, and within 0.06° of the optical libration worked out
// apart from them. Its three axes are given in the ICRF; the trajectory file
// gives the inertial frame's axes in the ICRF too (`inertialAxesInIcrf`), so
// each Moon axis is turned into the inertial frame by its part along each of
// them, and then into the Earth-fixed frame as the position is. The map's
// longitude 0 is its middle, which the patches put on the Moon's prime
// meridian, the meridian that faces Earth.
//
// The patches. The sphere is drawn as patches (moon-tiles.ts), each a
// `Primitive` of our own mesh with our own shaders, chosen before each frame
// from where the camera is: two halves where nothing finer than the 4K map
// is wanted, and smaller patches where a tile would be. While no set of
// tiles can be shown, which is so until their loader comes
// (`tilesReachable`), no tile is ever wanted and the Moon is the two halves:
// smaller patches drawn with the 4K map alone would only cost draw commands,
// 132 to 193 of them near the Moon. Their points all
// lie on one grid 0.9375° apart, so that neighbors share their edges' points
// exactly and no crack opens between them. Its facets lie under the true
// sphere by up to 58 m at a cell's edge and 116 m across its diagonal, where
// the 128-slice ellipsoid drawn before lay up to 540 m and 1,070 m under it.
// Each patch's texture coordinates are its own, so no
// triangle spans the 180th meridian and mipmapping finds no jump there.
// Longitude 0 is on the mesh's own x axis, so the Moon's axes are the
// model matrix's columns as they are.
//
// The pictures. Every patch is drawn with the 4K map today: no tile is
// loaded yet. Which picture a patch takes, and where the patch lies within
// it, are its appearance's uniforms (`appearance.uniforms`), which
// `Primitive` reads by name each frame and which own nothing: a `Material`
// destroys a texture it is handed when it is given another and when it is
// destroyed itself, so one texture could not serve several patches through
// materials. This layer makes and destroys every texture itself. The field
// is not in CesiumJS's public types; cesium-appearance-uniforms.test.ts, at
// the package's root, reads the installed CesiumJS's `Primitive` and fails
// if it stops reading it so.
//
// The map. The 4K map would sparkle on a disc under about 1,300 pixels
// across, so it is a texture of our own, with its mipmaps built and sampled
// through them. For a mission that offers the Moon as a view center the
// image is fetched and decoded as soon as the mission is drawn, before its
// center can be chosen, so that switching to the Moon does not wait on an
// 8-megapixel decode. Every other mission sees the Moon from Earth's side
// of its orbit, a disc some 7 to 15 CSS pixels across, and is drawn with a
// map 256 pixels wide cut from the same one (static/imagery/
// moon-svs-4720-256/), never the 4K. Until the map is ready the Moon is
// drawn a plain gray. On a device whose WebGL takes no texture 4,096
// pixels wide, the 4K map is drawn from a copy half the size.
//
// The orbit. The Moon's path over a sidereal month about the moment on
// show (frame-center.ts, `moonOrbitLine`), in the inertial frame, drawn
// as one faint line given Earth's turn since T-zero as its model matrix,
// so that it lies still among the stars and the Moon moves along it in
// every view, the Earth-fixed ones among them. It is a `Primitive`, which
// takes a new model matrix as it is, where a `PolylineCollection` would
// write its vertices again; its points are sampled and its geometry made
// again only when an end of the month moves to another hour.
//
// The light. The globe is lit by a lamp opposite the Sun (day-night.ts), so
// the Moon takes CesiumJS's Sun direction itself, `czm_sunDirectionEC`,
// which follows CesiumJS's clock, put at the moment on show: its sunlit
// side is the map's own brightness, and its night side a sixth of it, so
// that its shape is still seen against the dark.
//
// It also tells the mission layer where the Moon is, so that a marker
// behind it is hidden and said to be out of view, as one behind Earth is
// (`sphere`), and it puts the Moon's credit on the globe while the Moon is
// drawn, beside the Earth's (docs/spec/site.md, "Credits").
import {
  Appearance,
  ArcType,
  BoundingSphere,
  Cartesian3,
  Cartesian4,
  Color,
  ComponentDatatype,
  Credit,
  CullFace,
  Geometry,
  GeometryAttribute,
  GeometryAttributes,
  GeometryInstance,
  IauOrientationAxes,
  JulianDate,
  Matrix3,
  Matrix4,
  Material,
  PerspectiveFrustum,
  PolylineGeometry,
  PolylineMaterialAppearance,
  Primitive,
  PrimitiveCollection,
  PrimitiveType,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
} from "cesium";
import type { Scene, Viewer } from "cesium";
import {
  earthFixedFromInertial,
  MOON_MEAN_RADIUS_M,
  sampleBody,
} from "@open-launch-tracker/flight-model";
import type { BodyPath, Vector3 } from "@open-launch-tracker/flight-model";
import {
  earthFixedFrameAt,
  moonOrbitHours,
  moonOrbitLine,
} from "#lib/3d-view/frame-center.js";
import { createMoonTilePictures } from "#lib/3d-view/moon-tile-pictures.js";
import type { Holder } from "#lib/3d-view/moon-tile-pictures.js";
import {
  chooseMoonPatches,
  MOON_TILES,
  moonPatchMesh,
  moonTileKey,
  mostMoonTiles,
  placeInPicture,
} from "#lib/3d-view/moon-tiles.js";
import type { MoonPatch } from "#lib/3d-view/moon-tiles.js";

/** The Moon a mission's files place, as the layer draws it. */
export interface MoonOnShow {
  /** The Moon's published path (`MissionTrajectories.bodies`). */
  readonly path: BodyPath;
  /** The inertial frame's axes in the ICRF, as the trajectory file gives them. */
  readonly inertialAxesInIcrf: readonly [Vector3, Vector3, Vector3];
  /** The mission's T-zero, in milliseconds since the Unix epoch. */
  readonly tZeroMs: number;
  /**
   * Which map it is drawn with: the 4K map for a mission that offers the
   * Moon as a view center, a small one for every other.
   */
  readonly map: "4k" | "small";
}

export interface MoonLayer {
  /** Draws a mission's Moon; undefined draws none. */
  show: (moon: MoonOnShow | undefined) => void;
  setMissionClockSeconds: (missionClockSeconds: number | undefined) => void;
  /**
   * Where the Moon is drawn at the moment on show, in the Earth-fixed
   * frame, with its radius; undefined where it is not drawn.
   */
  sphere: () =>
    { readonly centerM: Vector3; readonly radiusM: number } | undefined;
  /** Whether the Moon's map has been made ready to draw. */
  mapReady: () => boolean;
  destroy: () => void;
}

/** The share of the Moon's brightness its night side keeps. */
const NIGHT_SHARE = 1 / 6;
/** Until the map is ready: the map's mean gray, about. */
const PLAIN_MOON = Color.fromCssColorString("#8f8a84");
/** A tile's texture with its mipmaps, in bytes: its file's pixels, by four. */
const TILE_TEXTURE_BYTES =
  ((MOON_TILES.tilePx + 2 * MOON_TILES.borderPx) ** 2 * 4 * 4) / 3;
/** The patches kept made while not drawn, so that turning back is cheap. */
const MOST_PATCHES_KEPT = 400;

/** A patch's vertex shader: its points in the Moon's axes, by the model matrix. */
const PATCH_VERTEX_SHADER = `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec3 normal;
in vec2 st;
in float batchId;
out vec3 v_normalEC;
out vec2 v_st;
void main() {
  vec4 p = czm_computePosition();
  v_normalEC = czm_normal * normal;
  v_st = st;
  gl_Position = czm_modelViewProjectionRelativeToEye * p;
}
`;

/**
 * A patch's fragment shader: its picture, lit by the Sun, with the night
 * side a share of it; or, until the map is ready, a plain color lit the
 * same way. `u_place` is where the patch lies within its picture.
 */
const PATCH_FRAGMENT_SHADER = `
in vec3 v_normalEC;
in vec2 v_st;
uniform sampler2D u_picture;
uniform vec4 u_place;
uniform float u_usePicture;
uniform vec4 u_plain;
uniform float u_night;
void main() {
  vec3 surface = u_usePicture > 0.5
    ? texture(u_picture, v_st * u_place.xy + u_place.zw).rgb
    : u_plain.rgb;
  float lit = max(dot(normalize(v_normalEC), czm_sunDirectionEC), 0.0);
  out_FragColor = vec4(surface * (u_night + (1.0 - u_night) * lit), 1.0);
}
`;

/**
 * CesiumJS's texture and sampler, its IAU axes of the Moon, and the
 * uniforms `Primitive` reads from an appearance are in 1.147 but left out
 * of its public types; they are declared here as far as this module uses
 * them, and imported by name, so that the bundle keeps only what is used.
 * The scene's context, which a texture needs, is read the same way below.
 */
declare module "cesium" {
  class Texture {
    constructor(options: {
      context: unknown;
      source: HTMLImageElement | HTMLCanvasElement;
      sampler: Sampler;
    });
    generateMipmap(): void;
    destroy(): void;
  }
  class Sampler {
    constructor(options: {
      minificationFilter: TextureMinificationFilter;
      magnificationFilter: TextureMagnificationFilter;
    });
    readonly minificationFilter: TextureMinificationFilter;
  }
  class IauOrientationAxes {
    evaluate(date: JulianDate, result: Matrix3): Matrix3;
  }
  interface Appearance {
    /** Read by `Primitive`, by name, each frame. */
    uniforms?: Record<string, unknown>;
  }
}

/** The texture of the map, with its mipmaps, from a decoded image. */
function mapTexture(
  scene: Scene,
  image: HTMLImageElement | HTMLCanvasElement,
): Texture {
  const { context } = scene as unknown as { context: unknown };
  const texture = new Texture({
    context,
    source: image,
    sampler: new Sampler({
      minificationFilter: TextureMinificationFilter.LINEAR_MIPMAP_LINEAR,
      magnificationFilter: TextureMagnificationFilter.LINEAR,
    }),
  });
  texture.generateMipmap();
  return texture;
}

/** The largest texture the scene's WebGL takes, in pixels. */
function largestTexturePx(scene: Scene): number {
  const { context } = scene as unknown as {
    context: { _gl?: WebGLRenderingContext | WebGL2RenderingContext };
  };
  const size: unknown = context._gl?.getParameter(
    WebGLRenderingContext.MAX_TEXTURE_SIZE,
  );
  return typeof size === "number" ? size : 4096;
}

/** A copy of an image at half its size, for a WebGL that takes no larger. */
function halved(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(image.naturalWidth / 2));
  canvas.height = Math.max(1, Math.floor(image.naturalHeight / 2));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * The Moon's axes at a moment, in the inertial frame of T-zero: CesiumJS's
 * IAU axes, given in the ICRF, each turned by its part along the inertial
 * frame's axes in the ICRF.
 */
export function moonAxesInInertial(
  icrfToMoonFixed: Matrix3,
  inertialAxesInIcrf: readonly [Vector3, Vector3, Vector3],
): [Vector3, Vector3, Vector3] {
  // Each row of the ICRF-to-Moon matrix is one of the Moon's axes in the
  // ICRF.
  const element = (row: number, column: number) =>
    icrfToMoonFixed[Matrix3.getElementIndex(column, row)] ?? 0;
  const axis = (index: number): Vector3 => [
    element(index, 0),
    element(index, 1),
    element(index, 2),
  ];
  const inInertial = (v: Vector3): Vector3 => {
    const along = (u: Vector3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    return [
      along(inertialAxesInIcrf[0]),
      along(inertialAxesInIcrf[1]),
      along(inertialAxesInIcrf[2]),
    ];
  };
  return [inInertial(axis(0)), inInertial(axis(1)), inInertial(axis(2))];
}

/** The uniforms of a patch's appearance, as its fragment shader names them. */
interface PatchUniforms {
  u_picture: Texture;
  u_place: Cartesian4;
  u_usePicture: number;
  u_plain: Color;
  u_night: number;
}

/**
 * Whether a set of the Moon's tiles can be shown: not yet, as nothing loads
 * them. The tiles' loader replaces this with its own answer: WebGL 2, the
 * set's address given, AVIF decoding, and no tile answered 404 so far.
 * Until then no tile is wanted and the Moon is drawn as its two halves.
 */
function tilesReachable(): boolean {
  return false;
}

/** A patch made, and when it was last chosen. */
interface Made {
  patch: MoonPatch;
  readonly primitive: Primitive;
  readonly uniforms: PatchUniforms;
  holder: Holder<Texture> | undefined;
  lastChosen: number;
}

/** A patch's geometry, from its mesh. */
function patchGeometry(patch: MoonPatch): Geometry {
  const mesh = moonPatchMesh(patch, MOON_MEAN_RADIUS_M);
  const attributes = new GeometryAttributes();
  attributes.position = new GeometryAttribute({
    componentDatatype: ComponentDatatype.DOUBLE,
    componentsPerAttribute: 3,
    values: mesh.positions,
  });
  attributes.normal = new GeometryAttribute({
    componentDatatype: ComponentDatatype.FLOAT,
    componentsPerAttribute: 3,
    values: mesh.normals,
  });
  attributes.st = new GeometryAttribute({
    componentDatatype: ComponentDatatype.FLOAT,
    componentsPerAttribute: 2,
    values: mesh.st,
  });
  return new Geometry({
    attributes,
    indices: mesh.indices,
    primitiveType: PrimitiveType.TRIANGLES,
    boundingSphere: BoundingSphere.fromVertices(Array.from(mesh.positions)),
  });
}

/** How wide the Moon's orbit line is drawn, in CSS pixels. */
const ORBIT_LINE_WIDTH_PX = 1.5;
/** How opaque the Moon's orbit line is: faint beside a trajectory's. */
const ORBIT_LINE_ALPHA = 0.45;

/**
 * Draws a mission's Moon in a viewer's scene, its orbit line in a color,
 * as a CSS color value.
 */
export function createMoonLayer(
  viewer: Viewer,
  siteRoot: string,
  credit: string,
  orbitColor: string,
): MoonLayer {
  const { scene } = viewer;
  const { context } = scene as unknown as {
    context: { defaultTexture: Texture };
  };
  // Every patch is in this one collection, so that the Moon keeps its place
  // in the scene's order, before the frame centers' and the mission's.
  const patches = scene.primitives.add(
    new PrimitiveCollection({ show: false }),
  );
  const moonCredit = new Credit(
    credit
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;"),
    true,
  );
  let creditShown = false;
  // Translucent, so drawn after the patches and Earth, which hide the
  // part of it behind them.
  const orbit = scene.primitives.add(new PrimitiveCollection({ show: false }));
  const orbitAppearance = new PolylineMaterialAppearance({
    material: Material.fromType(Material.ColorType, {
      color: Color.fromCssColorString(orbitColor).withAlpha(ORBIT_LINE_ALPHA),
    }),
    translucent: true,
  });
  const orbitMatrix = new Matrix4();
  let orbitLine: Primitive | undefined;
  /** The hours the orbit line as drawn runs between, and the path it is of. */
  let orbitDrawn:
    { path: BodyPath; firstHour: number; lastHour: number } | undefined;
  const makeOrbitLine = (positionsM: readonly Vector3[]) =>
    new Primitive({
      geometryInstances: new GeometryInstance({
        geometry: new PolylineGeometry({
          positions: positionsM.map(([x, y, z]) => new Cartesian3(x, y, z)),
          // CesiumJS draws a polyline half a pixel wider than its
          // geometry's width (trajectory-line-material.ts,
          // `LINE_GEOMETRY_WIDTH_PX`).
          width: ORBIT_LINE_WIDTH_PX - 0.5,
          arcType: ArcType.NONE,
          vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT,
        }),
      }),
      appearance: orbitAppearance,
      modelMatrix: orbitMatrix,
      // Made in the frame that first draws it, so the line is never
      // missing for a frame when it is made again.
      asynchronous: false,
      allowPicking: false,
    });

  let shown: MoonOnShow | undefined;
  let seconds: number | undefined;
  let placed: { centerM: Vector3; radiusM: number } | undefined;
  let map: Texture | undefined;
  let fetching: string | undefined;
  let destroyed = false;
  /** The Moon's axes and center in the Earth-fixed frame: every patch's. */
  const matrix = new Matrix4();
  /** Its inverse, from the Earth-fixed frame into the Moon's axes. */
  const toMoon = new Matrix4();
  const date = new JulianDate();
  const icrfToMoon = new Matrix3();
  const moonAxes = new IauOrientationAxes();
  const cameraInMoon = new Cartesian3();
  const lookInMoon = new Cartesian3();

  // The tiles' pictures. Nothing puts one here yet, so each patch is drawn
  // with the 4K map; a tile's picture is a texture of 572 pixels with its
  // mipmaps, which needs WebGL 2. The cap allows a quarter more than the
  // most tiles wanted at once, so that turning back finds them still here.
  const pictures = createMoonTilePictures<Texture>({
    mostBytes: () =>
      mostMoonTiles(scene.drawingBufferWidth, scene.drawingBufferHeight) *
      1.25 *
      TILE_TEXTURE_BYTES,
    destroy: (texture) => {
      texture.destroy();
    },
  });

  const made = new Map<string, Made>();
  let onShow: Made[] = [];
  let choices = 0;
  let lastChoice: string | undefined;

  /** Gives a patch its picture: a tile's, or the 4K map. */
  const dress = (entry: Made) => {
    entry.holder = pictures.holderOf(entry.patch);
    const { uniforms } = entry;
    uniforms.u_picture = entry.holder?.picture ?? map ?? context.defaultTexture;
    uniforms.u_usePicture =
      entry.holder !== undefined || map !== undefined ? 1 : 0;
    const [scaleS, scaleT, offsetS, offsetT] = placeInPicture(
      entry.patch,
      entry.holder?.tile,
    );
    Cartesian4.fromElements(scaleS, scaleT, offsetS, offsetT, uniforms.u_place);
  };

  const make = (patch: MoonPatch): Made => {
    const uniforms: PatchUniforms = {
      u_picture: context.defaultTexture,
      u_place: new Cartesian4(),
      u_usePicture: 0,
      u_plain: PLAIN_MOON,
      u_night: NIGHT_SHARE,
    };
    const appearance = new Appearance({
      translucent: false,
      closed: true,
      vertexShaderSource: PATCH_VERTEX_SHADER,
      fragmentShaderSource: PATCH_FRAGMENT_SHADER,
      // As CesiumJS gives an opaque, closed appearance: back faces culled.
      renderState: {
        depthTest: { enabled: true },
        cull: { enabled: true, face: CullFace.BACK },
      },
    });
    appearance.uniforms = uniforms as unknown as Record<string, unknown>;
    const primitive = patches.add(
      new Primitive({
        asynchronous: false,
        allowPicking: false,
        compressVertices: false,
        show: false,
        geometryInstances: new GeometryInstance({
          geometry: patchGeometry(patch),
        }),
        appearance,
      }),
    );
    // The one matrix, not a copy, so that moving the Moon moves every patch.
    primitive.modelMatrix = matrix;
    return { patch, primitive, uniforms, holder: undefined, lastChosen: 0 };
  };

  /** Chooses the patches for where the camera is, before each frame. */
  const choose = () => {
    if (placed === undefined) return;
    const { camera } = scene;
    const fovRad =
      camera.frustum instanceof PerspectiveFrustum
        ? (camera.frustum.fov ?? Math.PI / 3)
        : Math.PI / 3;
    const at = Matrix4.multiplyByPoint(toMoon, camera.positionWC, cameraInMoon);
    const look = Matrix4.multiplyByPointAsVector(
      toMoon,
      camera.directionWC,
      lookInMoon,
    );
    const widthPx = scene.drawingBufferWidth;
    const heightPx = scene.drawingBufferHeight;
    const choice = [
      at.x,
      at.y,
      at.z,
      look.x,
      look.y,
      look.z,
      widthPx,
      heightPx,
      fovRad,
    ].join();
    if (choice === lastChoice) return;
    lastChoice = choice;
    const chosen = chooseMoonPatches(
      {
        positionM: [at.x, at.y, at.z],
        direction: [look.x, look.y, look.z],
        widthPx,
        heightPx,
        fovRad,
      },
      MOON_MEAN_RADIUS_M,
      tilesReachable() ? mostMoonTiles(widthPx, heightPx) : 0,
    );
    choices += 1;
    for (const entry of onShow) entry.primitive.show = false;
    onShow = chosen.map((patch) => {
      const key = moonTileKey(patch);
      const entry = made.get(key) ?? make(patch);
      made.set(key, entry);
      entry.patch = patch;
      entry.lastChosen = choices;
      dress(entry);
      entry.primitive.show = true;
      return entry;
    });
    pictures.drawn(
      onShow.flatMap(({ holder }) => (holder === undefined ? [] : [holder])),
    );
    if (made.size > MOST_PATCHES_KEPT) {
      const idle = [...made.entries()]
        .filter(([, entry]) => entry.lastChosen < choices)
        .sort(([, a], [, b]) => a.lastChosen - b.lastChosen)
        .slice(0, made.size - MOST_PATCHES_KEPT);
      for (const [key, entry] of idle) {
        made.delete(key);
        patches.remove(entry.primitive);
      }
    }
  };
  const stopChoosing = scene.preRender.addEventListener(choose);

  const mapUrls = {
    "4k": `${siteRoot}imagery/moon-svs-4720/lroc-color-4k.jpg`,
    small: `${siteRoot}imagery/moon-svs-4720-256/lroc-color-256.jpg`,
  } as const;
  /** The map asked for last: the one drawn, once it is ready. */
  const fetchMap = (which: MoonOnShow["map"]) => {
    const mapUrl = mapUrls[which];
    if (fetching === mapUrl) return;
    fetching = mapUrl;
    const image = new Image();
    image.decoding = "async";
    image.src = mapUrl;
    image
      .decode()
      .then(() => {
        if (destroyed || scene.isDestroyed() || fetching !== mapUrl) return;
        const source =
          largestTexturePx(scene) >= image.naturalWidth ? image : halved(image);
        const was = map;
        map = mapTexture(scene, source);
        for (const entry of made.values()) dress(entry);
        was?.destroy();
        scene.requestRender();
      })
      .catch((cause: unknown) => {
        // For whoever looks into it: the Moon stays a plain gray.
        console.warn("The Moon's map could not be loaded.", cause);
      });
  };

  const setCredit = (wanted: boolean) => {
    if (wanted === creditShown) return;
    creditShown = wanted;
    if (wanted) viewer.creditDisplay.addStaticCredit(moonCredit);
    else viewer.creditDisplay.removeStaticCredit(moonCredit);
  };

  const update = () => {
    placed = undefined;
    const state =
      shown === undefined || seconds === undefined
        ? undefined
        : sampleBody(shown.path, seconds);
    if (shown === undefined || seconds === undefined || state === undefined) {
      if (patches.show || orbit.show) {
        patches.show = false;
        orbit.show = false;
        scene.requestRender();
      }
      setCredit(false);
      return;
    }
    // The orbit line: its points again only when either end moves to
    // another hour, which the two do at different moments.
    const hours = moonOrbitHours(shown.path, seconds);
    if (
      orbitDrawn?.path !== shown.path ||
      orbitDrawn.firstHour !== hours.firstHour ||
      orbitDrawn.lastHour !== hours.lastHour
    ) {
      orbitDrawn = { path: shown.path, ...hours };
      orbit.removeAll();
      const positionsM = moonOrbitLine(shown.path, hours);
      orbitLine =
        positionsM.length >= 2
          ? orbit.add(makeOrbitLine(positionsM))
          : undefined;
    }
    const turned = earthFixedFrameAt(
      {
        originM: [0, 0, 0],
        axes: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      },
      seconds,
    );
    const [ox, oy, oz] = turned.axes;
    Matrix4.clone(
      new Matrix4(
        ...[ox[0], oy[0], oz[0], 0],
        ...[ox[1], oy[1], oz[1], 0],
        ...[ox[2], oy[2], oz[2], 0],
        ...[0, 0, 0, 1],
      ),
      orbitMatrix,
    );
    if (orbitLine !== undefined) orbitLine.modelMatrix = orbitMatrix;
    orbit.show = orbitLine !== undefined;
    const centerM = earthFixedFromInertial(state, seconds).positionM;
    moonAxes.evaluate(
      JulianDate.fromDate(new Date(shown.tZeroMs + seconds * 1000), date),
      icrfToMoon,
    );
    const axes = moonAxesInInertial(icrfToMoon, shown.inertialAxesInIcrf).map(
      (axis) =>
        earthFixedFromInertial(
          { positionM: axis, velocityMPerS: [0, 0, 0] },
          seconds ?? 0,
        ).positionM,
    );
    const [x, y, z] = axes as [Vector3, Vector3, Vector3];
    // Row by row; each column is where one of the Moon's own axes points,
    // and the patches' x axis passes through longitude 0.
    Matrix4.clone(
      new Matrix4(
        ...[x[0], y[0], z[0], centerM[0]],
        ...[x[1], y[1], z[1], centerM[1]],
        ...[x[2], y[2], z[2], centerM[2]],
        ...[0, 0, 0, 1],
      ),
      matrix,
    );
    Matrix4.inverseTransformation(matrix, toMoon);
    patches.show = true;
    placed = { centerM, radiusM: MOON_MEAN_RADIUS_M };
    setCredit(true);
    scene.requestRender();
  };

  return {
    show(moon) {
      if (moon === shown) return;
      shown = moon;
      if (moon !== undefined) fetchMap(moon.map);
      update();
    },
    setMissionClockSeconds(missionClockSeconds) {
      if (missionClockSeconds === seconds) return;
      seconds = missionClockSeconds;
      update();
    },
    sphere: () => placed,
    mapReady: () => map !== undefined,
    destroy() {
      shown = undefined;
      destroyed = true;
      stopChoosing();
      if (!viewer.isDestroyed()) {
        setCredit(false);
        scene.primitives.remove(patches);
        scene.primitives.remove(orbit);
        pictures.clear();
        map?.destroy();
      }
      map = undefined;
    },
  };
}
