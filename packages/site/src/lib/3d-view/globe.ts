// Makes the CesiumJS viewer by the project's rules. "CesiumJS setup" in
// docs/spec/3d-view.md is the rule book: everything the viewer shows comes
// from our own files, with no Cesium ion token, no default imagery, no
// search box and no built-in widget.
import {
  Color,
  Credit,
  CreditDisplay,
  GeographicTilingScheme,
  ImageryLayer,
  ImageryProvider,
  Ion,
  Request,
  RequestErrorEvent,
  RequestState,
  Resource,
  PostProcessStage,
  UrlTemplateImageryProvider,
  Viewer,
} from "cesium";
import type { ImageryTypes, TileProviderError } from "cesium";
import { holdCameraAgainstRounding } from "#lib/3d-view/camera-rounding.js";
import { cesiumFiles } from "#lib/3d-view/cesium-files.js";
import {
  EARTH_FOLDERS,
  earthDataAddresses,
  earthTileAddress,
  FINEST_LEVEL,
  FINEST_LEVEL_ON_SITE,
} from "#lib/3d-view/earth-tiles.js";
import type { EarthSet } from "#lib/3d-view/earth-tiles.js";
import { createImageryReachable } from "#lib/3d-view/imagery-reachable.js";
import type { ImageryReachable } from "#lib/3d-view/imagery-reachable.js";

declare global {
  // Where CesiumJS looks for its workers and bundled files.
  var CESIUM_BASE_URL: string | undefined;
}

export interface GlobeOptions {
  /** The element the viewer draws in. It sets the viewer's size. */
  container: HTMLElement;
  /** The element the credits of what is on show are written into. */
  creditContainer: HTMLElement;
  /** The address of the site's root, ending in a slash. */
  siteRoot: string;
  /**
   * The root of the data host, where Earth's imagery has levels 4 to 6,
   * ending in a slash (earth-tiles.ts, `imageryDataRoot`); undefined when
   * there is none, and the globe is drawn from levels 0 to 3 alone.
   */
  imageryDataRoot: string | undefined;
  /** The credit for the Earth imagery, as plain text. */
  imageryCredit: string;
  /**
   * Whether the viewer's "Data saver" is on to start with: while it is,
   * nothing is asked of the data host (imagery-reachable.ts).
   */
  dataSaver: boolean;
  /**
   * Whether the canvas is see-through around Earth, with no stars, Sun or
   * Moon of CesiumJS's own, so that the page's own background shows
   * behind Earth and its glow, as on the home page; false if omitted.
   */
  transparent?: boolean | undefined;
  /**
   * Whether what is drawn stays in the canvas after the frame, so that it
   * can be read back as a picture, as the home page's pictures of Earth
   * are made (make-earth-pictures.ts); false if omitted. It costs
   * drawing time, so the site itself never asks for it.
   */
  readableCanvas?: boolean | undefined;
}

/** The color of deep ocean in the imagery, shown until the imagery arrives. */
const OCEAN = Color.fromCssColorString("#020b1f");

/** Interface text arrives as plain text; a credit is read as HTML. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * One black pixel as AVIF, 296 bytes (Pillow 11.3.0, quality 0): the
 * page's test of whether the browser decodes AVIF, made before any tile of
 * levels 4 to 6 is asked for.
 */
const ONE_PIXEL_AVIF =
  "data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAFQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAQAAAAEAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAHW1kYXQSAAoFGAAGBCAyCh/wP///xAAAr7A=";

/** How long the AVIF test may take before it counts as no, in milliseconds. */
const AVIF_TEST_MS = 5000;

let avifAnswer: Promise<boolean> | undefined;

/** Whether the browser decodes AVIF: tested once a page. */
function avifDecodes(): Promise<boolean> {
  avifAnswer ??= new Promise((resolve) => {
    const image = new Image();
    const timer = window.setTimeout(() => {
      resolve(false);
    }, AVIF_TEST_MS);
    const answer = (decodes: boolean) => {
      window.clearTimeout(timer);
      resolve(decodes);
    };
    image.onload = () => {
      answer(image.naturalWidth === 1);
    };
    image.onerror = () => {
      answer(false);
    };
    image.src = ONE_PIXEL_AVIF;
  });
  return avifAnswer;
}

/**
 * How a tile of the data host failed (imagery-reachable.ts): a 404, a
 * picture that would not decode, or some other way. CesiumJS fetches a
 * tile and decodes it as an ImageBitmap where the browser can
 * (Resource.js, `createImage`): an answer other than 2xx comes as a
 * RequestErrorEvent with its status, no answer at all as one with none,
 * and a failed decode as the decoder's own error. Where it uses an image
 * element instead, every failure is the element's error event, and counts
 * as a failed decode. A 404 or a failed decode says the set can't be
 * shown; any other failure counts toward a pause (`BACK_OFF`). Either way
 * that tile stays at the level beneath it, and CesiumJS does not ask for
 * it again.
 */
function whyFailed(error: unknown): "404" | "decode" | "failed" {
  if (error instanceof RequestErrorEvent) {
    return error.statusCode === 404 ? "404" : "failed";
  }
  return "decode";
}

/** A tile that is not asked for: nothing holds it that may be asked. */
class NotAskedFor extends Error {}

/**
 * One set of Earth's imagery, levels 0 to 6, each tile asked for where
 * earth-tiles.ts says, and a tile of the data host only while its set is
 * reachable (imagery-reachable.ts).
 *
 * A tile that is not asked for, or that fails, is drawn from the finest
 * level beneath it that the layer has, as CesiumJS does for any tile that
 * fails: `ImageryLayer._requestImagery` marks the tile FAILED and does not
 * ask again unless the provider's error event says to retry, and
 * `TileImagery.processStateMachine` then draws its nearest ancestor that
 * is ready, loading the nearest that is not. So with levels 4 to 6 out of
 * reach, a tile of level 6 is refused here at once, then its parents at 5
 * and 4, and level 3 is drawn, as the globe was before those levels: no
 * hole, and no request. The same holds while the viewer's data saver is
 * on, and while a set is paused after failing again and again: a tile
 * refused then stays at the level beneath it until the view moves on to
 * another, or the layer is made again (day-night.ts does so when the data
 * saver is switched off). While the AVIF test has not settled, a tile of
 * the data host is neither asked for nor refused: CesiumJS takes
 * `undefined` as "too many requests now" and asks again on a later frame,
 * drawing what it has meanwhile, and the globe draws a frame when the
 * answer comes.
 */
class EarthTiles extends UrlTemplateImageryProvider {
  readonly #set: EarthSet;
  readonly #roots: { site: string; data: string | undefined };
  readonly #reachable: ImageryReachable;

  constructor(
    set: EarthSet,
    roots: { site: string; data: string | undefined },
    reachable: ImageryReachable,
  ) {
    super({
      // The site's levels, as before; tiles are asked for by requestImage,
      // below, and not through this.
      url: `${roots.site}imagery/${EARTH_FOLDERS[set].site}/{z}/{x}/{y}.jpg`,
      tilingScheme: new GeographicTilingScheme(),
      tileWidth: 512,
      tileHeight: 512,
      maximumLevel: FINEST_LEVEL,
    });
    this.#set = set;
    this.#roots = roots;
    this.#reachable = reachable;
    // With no one listening, CesiumJS writes every failed tile to the
    // console. A tile of levels 4 to 6 not asked for, or failed, is
    // expected and drawn from beneath; one of the site's own levels is
    // still written as before.
    this.errorEvent.addEventListener((error: TileProviderError) => {
      if (error.level <= FINEST_LEVEL_ON_SITE) console.log(error.message);
    });
  }

  override requestImage(
    x: number,
    y: number,
    level: number,
    request?: Request,
  ): Promise<ImageryTypes> | undefined {
    const address = earthTileAddress(this.#set, level, x, y, this.#roots);
    if (address === undefined) return Promise.reject(new NotAskedFor());
    const reachable = this.#reachable;
    const set = address.folder;
    if (address.host === "data") {
      if (reachable.pending(set)) return undefined;
      if (!reachable.reachable(set)) {
        return Promise.reject(new NotAskedFor());
      }
    }
    const resource = new Resource(
      request === undefined
        ? { url: address.url }
        : { url: address.url, request },
    );
    // A compressed texture comes only from a KTX2 address, never one of
    // these.
    const image = ImageryProvider.loadImage(this, resource) as
      Promise<ImageryTypes> | undefined;
    if (image === undefined || address.host === "site") return image;
    const ended = reachable.asked(set);
    return image.then(
      (picture) => {
        ended("arrived");
        return picture;
      },
      (error: unknown) => {
        // A request CesiumJS cancelled, as no longer wanted, says nothing
        // of the set.
        ended(
          request?.state === RequestState.CANCELLED
            ? "cancelled"
            : whyFailed(error),
        );
        throw error;
      },
    );
  }
}

/** Earth's imagery on one viewer. */
export interface EarthImagery {
  /** Whether each set of the data host may be asked for. */
  reachable: ImageryReachable;
  /**
   * A provider of one set's tiles, for an imagery layer. Each layer of the
   * same set has its own, and they share the set's reachability.
   */
  tiles: (set: EarthSet) => ImageryProvider;
}

/** A viewer, and the Earth imagery it draws. */
export interface Globe {
  viewer: Viewer;
  earthImagery: EarthImagery;
}

/**
 * Points CesiumJS at the site's own files and away from Cesium ion. These
 * are settings of CesiumJS as a whole, which must be made before a viewer
 * exists, so createGlobeViewer makes them every time, first.
 */
function useOwnFilesOnly(siteRoot: string): void {
  globalThis.CESIUM_BASE_URL = cesiumFiles(siteRoot);
  // CesiumJS ships a token for Cesium ion, its makers' paid service. Nothing
  // here uses the service, so the token is taken away. That alone would not
  // keep a mistake from calling it: IonResource, and every other ion client
  // in CesiumJS 1.147, still sends its request, token or none, to
  // Ion.defaultServer (https://api.cesium.com/) unless told otherwise. So the
  // server is pointed at an address on the site itself where nothing is
  // served: a stray ion request then fails there, and never reaches Cesium.
  Ion.defaultAccessToken = "";
  Ion.defaultServer = new URL(
    `${siteRoot}cesium-ion-is-not-used/`,
    document.baseURI,
  ).href;
  // The first credit CesiumJS shows is the Cesium ion logo, which is only
  // due when their data is used. It is swapped for an empty one before the
  // viewer exists, so the logo is never loaded.
  CreditDisplay.cesiumCredit = new Credit("");
}

/**
 * The sky's glow beyond Earth's disc, on a see-through canvas. CesiumJS
 * draws its sky atmosphere opaque, as if over black space: on a canvas
 * with nothing behind it, its outer fade is a ring of near-black pixels
 * of full opacity around Earth, a black line over whatever the page has
 * beneath. Light over black is the same light let through in proportion
 * to its brightness: where Earth was not drawn, each pixel's opacity
 * becomes its brightest channel. Its color, already that light's over
 * black, is then the premultiplied color the canvas takes, so over black
 * it looks just as before, and over anything else the glow fades into
 * it. Earth's own pixels are left as they are.
 *
 * Where Earth was drawn is read from the depth Earth's own tiles left, so
 * the edge is Earth's drawn silhouette, pixel for pixel. That needs three
 * things, all set with the stage (createGlobeViewer):
 *
 * - the globe's depth kept to the end of the frame, since CesiumJS
 *   otherwise clears it after the globe and puts an ellipsoid of its own
 *   in its place, whose edge is not Earth's;
 * - one sample a pixel, no multisampling: with it, a pixel at Earth's
 *   edge blends the colors of several samples, Earth's and the glow's,
 *   but keeps one depth, so the stage would judge the whole pixel by one
 *   sample, leaving some dark and opaque beyond Earth and others thinner
 *   than Earth covers them. The glow softens Earth's edge instead;
 * - one frustum, since with more the depth left is the nearest frustum's
 *   alone. With more than one, which the home globe's fixed camera and
 *   logarithmic depth never need, the stage leaves every pixel as it is:
 *   the glow's dark edge comes back, and Earth stays whole.
 */
const GLOW_INTO_TRANSPARENCY = `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform float oneFrustum;
in vec2 v_textureCoordinates;
// Where nothing was drawn, the depth reads back as just under 1; Earth's
// own pixels, its limb included, read well under 0.99.
const float FAR = 0.9999;
void main(void)
{
  vec4 color = texture(colorTexture, v_textureCoordinates);
  if (oneFrustum < 0.5 ||
      czm_readDepth(depthTexture, v_textureCoordinates) < FAR) {
    out_FragColor = color;
    return;
  }
  vec3 light = clamp(color.rgb, 0.0, 1.0);
  float glow = max(max(light.r, light.g), light.b);
  out_FragColor = vec4(light, min(color.a, glow));
}
`;

/**
 * Creates a viewer that shows Earth with our own imagery and none of
 * CesiumJS's widgets, after pointing CesiumJS at our own files and away
 * from Cesium ion. Throws if CesiumJS cannot start, for instance when WebGL
 * is unavailable.
 */
export function createGlobeViewer(options: GlobeOptions): Globe {
  useOwnFilesOnly(options.siteRoot);
  const viewer = new Viewer(options.container, {
    // The day imagery is added below, once the viewer's WebGL is known.
    baseLayer: false,
    // The two widgets whose defaults call Cesium ion.
    baseLayerPicker: false,
    geocoder: false,
    // The project builds its own controls: the built-in ones are
    // English-only and do not mirror right to left.
    animation: false,
    timeline: false,
    homeButton: false,
    sceneModePicker: false,
    projectionPicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    vrButton: false,
    infoBox: false,
    selectionIndicator: false,
    // The view is always a globe, never a flat map.
    scene3DOnly: true,
    // Draw a frame only when something changed, to spare batteries. A frame
    // is drawn whenever the camera or CesiumJS's clock moves; anything else
    // that changes what is on show must call scene.requestRender().
    requestRenderMode: true,
    // Failures are reported through onFailure, in the interface's own
    // words, not in CesiumJS's English-only panel.
    showRenderLoopErrors: false,
    creditContainer: options.creditContainer,
    // See-through: no sky box, and one sample a pixel (GLOW_INTO_TRANSPARENCY).
    ...(options.transparent === true
      ? { skyBox: false as const, msaaSamples: 1 }
      : {}),
    contextOptions: {
      webgl: {
        alpha: options.transparent === true,
        preserveDrawingBuffer: options.readableCanvas === true,
      },
    },
  });
  // A camera that nobody moves is drawn once, not again at every frame
  // (camera-rounding.ts).
  holdCameraAgainstRounding(viewer.scene);

  // The Earth imagery's credit names NASA Earth Observatory, which is true
  // of the day and night imagery alike (day-night.ts), so the one line
  // stands for both. It is the globe's own, shown for as long as the globe
  // is, not a credit of the tiles on show: CesiumJS puts a standing credit
  // before every credit of what is drawn, so the Moon's, added later
  // (moon-layer.ts), would otherwise come first, and the Earth's line would
  // move along whenever the Moon came into view.
  viewer.creditDisplay.addStaticCredit(
    new Credit(escapeHtml(options.imageryCredit), true),
  );

  // Whether the data host's sets may be asked for is known for the page's
  // whole life with this viewer; a viewer made again, after its WebGL
  // context was lost, asks afresh. When the answer changes a frame is
  // drawn, so that tiles waiting on it are asked for or drawn from beneath.
  // The scene's context is not in CesiumJS's public types; its `webgl2`
  // is (Renderer/Context.js), as moon-layer.ts reads the context too.
  const { context } = viewer.scene as unknown as {
    context: { webgl2: boolean };
  };
  const reachable = createImageryReachable({
    webgl2: context.webgl2,
    avifDecodes: avifDecodes(),
    addresses: earthDataAddresses(options.imageryDataRoot),
    // Earth's tiles are 512 px a side, which CesiumJS mipmaps under WebGL
    // 1 too (Scene/ImageryLayer.js, `_finalizeReprojectTexture`).
    needWebgl2: [],
    dataSaver: options.dataSaver,
  });
  reachable.onChange(() => {
    if (!viewer.isDestroyed()) viewer.scene.requestRender();
  });
  const roots = { site: options.siteRoot, data: options.imageryDataRoot };
  const earthImagery: EarthImagery = {
    reachable,
    tiles: (set) => new EarthTiles(set, roots, reachable),
  };
  // NASA's Blue Marble, the Earth by day, the bottom layer. Its credit is
  // the globe's own, below.
  viewer.imageryLayers.add(new ImageryLayer(earthImagery.tiles("day")), 0);

  const { scene } = viewer;
  scene.globe.baseColor = OCEAN;
  // The Moon bundled with CesiumJS is too coarse to keep. The Moon is drawn
  // from its JPL Horizons position when views centered on it arrive.
  if (scene.moon) scene.moon.show = false;
  if (options.transparent === true) {
    scene.backgroundColor = Color.TRANSPARENT;
    if (scene.sun) scene.sun.show = false;
    // Earth's depth kept to the end of the frame, for the stage below:
    // nothing else is drawn on this globe for its depth to hide.
    scene.globe.depthTestAgainstTerrain = true;
    // How many frustums the frame has is not in CesiumJS's public types;
    // its getter is (Scene/Scene.js, numberOfFrustums).
    const frustums = scene as unknown as { numberOfFrustums: number };
    scene.postProcessStages.add(
      new PostProcessStage({
        name: "glow-into-transparency",
        fragmentShader: GLOW_INTO_TRANSPARENCY,
        // Read as each frame is drawn, after its frustums are made.
        uniforms: {
          oneFrustum: () => (frustums.numberOfFrustums === 1 ? 1 : 0),
        },
      }),
    );
  }
  return { viewer, earthImagery };
}
