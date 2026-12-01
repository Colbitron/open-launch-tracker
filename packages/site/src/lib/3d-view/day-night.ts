// Day and night on the globe.
//
// - The globe is lit for where the Sun is at the moment on show.
//   CesiumJS takes the Sun's direction from its own clock, which nothing
//   else here uses, so that clock is put at the moment on show whenever
//   the moment has moved 15 s or more from where it was last put, and
//   never runs by itself.
// - The night side stays dark at every camera distance. By default
//   CesiumJS lights the whole globe once the camera is nearer than about
//   10,000 km from Earth's center, and fades the night side toward black
//   as the camera goes far away.
// - The night side shows NASA's Black Marble, the Earth at night, as an
//   imagery layer over the day imagery. Its tiles are asked for after the
//   page is up, never before, and it fades in once those for the view have
//   arrived, or appears at once for a viewer who asks for reduced motion.
//   Until then, and while the viewer has the night imagery switched off,
//   the night side is the day imagery, dimmed.
// - Day turns to night through twilight, where a person on the ground
//   sees dusk and dawn: nothing dims and no city light shows where the Sun
//   is above the horizon, the ground's daylight goes slowly, over the
//   whole of twilight, and the city lights come up late in it, where the
//   ground is already dark. "Through twilight", below, says how, and why
//   the globe's lamp is opposite the Sun.
import {
  Cartesian3,
  Color,
  DirectionalLight,
  ImageryLayer,
  JulianDate,
  Matrix3,
  Simon1994PlanetaryPositions,
  SingleTileImageryProvider,
  Transforms,
  type Viewer,
} from "cesium";
import { EARTH_FOLDERS } from "#lib/3d-view/earth-tiles.js";
import type { EarthSet } from "#lib/3d-view/earth-tiles.js";
import type { EarthImagery } from "#lib/3d-view/globe.js";
import { reducedMotion } from "#lib/reduced-motion.js";

// Through twilight.
//
// CesiumJS's globe shader (GlobeFS.glsl) knows one number about its light:
// `lit`, the sine of the light's height above the horizon, held at 0 where
// the light is below it. From `lit` it makes the only two things it offers
// for day and night:
//
// - the shade, `clamp(lit * 5.0 + 0.3, 0.0, 1.0)`, which every color on
//   the globe is multiplied by: 0.3 where the light is down, 1 once it is
//   8 degrees up;
// - each imagery layer's opacity, which runs from its `nightAlpha` where
//   the light is down to its `dayAlpha` once `lit * 5.0` reaches 1, with
//   the light 11.5 degrees up.
//
// Both ramps are on the lit side only, and neither constant is a setting.
// Lit from the Sun, the globe therefore dimmed, and showed the night
// imagery, where the Sun was still up: the city lights were at their full
// strength with the Sun 8 degrees above them, and stronger than that below
// it, because the night imagery's brightness undid a shade of 0.3 that the
// shader had not yet reached.
//
// So the globe's light is not the Sun. It is a lamp at the point opposite
// the Sun. To the shader the Sun's side is then all "night", the far side
// is "day", and its ramps run where the Sun is between the horizon and
// 11.5 degrees below it: through civil twilight, which ends at 6 degrees,
// and nearly all of nautical twilight, which ends at 12. Write `dusk` for
// how far through that a place is: 0 where the Sun is up, 1 where it is
// 11.5 degrees down or more. It follows the sine of the Sun's angle, so it
// is 0.26 at 3 degrees, 0.52 at 6 and 0.78 at 9. The width of 11.5 degrees
// is CesiumJS's `5.0` and cannot be changed by a setting.
//
// With the lamp the shader's shade is 0.3 by day and rises to 1 at night,
// the wrong way round, and a layer's opacity can only run straight with
// dusk, from one value where the Sun is up to another at night. The layers
// put the shade right, and between them shape two curves set apart from
// each other: the ground's daylight, which goes slowly over
// the whole of twilight, and the night imagery, which comes in late. From
// the bottom:
//
// 1. The day imagery, for the night side: the dimmed ground there is
//    without the night imagery. Opacity 1.
// 2. With the night imagery on show, the night imagery. Opacity dusk,
//    times the fade.
// 3. Five covers, one black pixel each. Opacity 1 - dusk. Each lets
//    through dusk of what is beneath it, so together they hold the night
//    side's layers back until late in twilight.
// 4. The day imagery again, for the day side. Opacity 1 - dusk.
// 5. Two veils, one black pixel each. Opacity 0.7 times dusk. They take
//    the day side's ground down as fast as the shade rises just after
//    sunset, where one layer cannot thin out fast enough, and it would
//    brighten by two fifths.
//
// At night the veils let through 0.3 of 0.3, so everything under them is
// drawn that much brighter: the night imagery at 1 / 0.09 of what NASA
// published, and the night side's day imagery at 0.3 / 0.09. The day
// side's day imagery is at 1 / 0.3, which undoes the shade of 0.3. Day and
// deep night are therefore drawn as they would be with no layer but one.
//
// `LAYERS`, below, is this list as data. `lightByTheSun` puts it on the
// globe and `throughTwilight` blends it, so the curves the test checks are
// those of the layers drawn.
//
// `throughTwilight` is the two curves. Before the atmosphere's haze is
// added, the ground's daylight is at nine tenths with the Sun 3 degrees
// down, a little over half at 6, three tenths at 8 and a tenth at 10. The
// night imagery is at a twenty-fifth at 6 degrees, a quarter at 8, two
// thirds at 10, 99 parts in 100 at 11.5 and all there from 11.54. With no
// night imagery the ground goes the same way as far as 6 degrees and is at
// its night level, three tenths, from 9. The ground is drawn up to a
// twenty-fifth brighter than by day through the first 2 degrees, which no
// picture shows.
//
// day-night.test.ts holds the curves to these figures, and
// fails if an upgrade of CesiumJS changes any line of the shader that this
// leans on.
//
// The atmosphere is told to take its light from the Sun, not from the
// lamp. Nothing else on the globe is lit: a model added later would be lit
// from the lamp, the wrong side, unless it is given its own light.

/**
 * The shade CesiumJS gives the globe where its light is down (GlobeFS.glsl,
 * `diffuseIntensity`): by day, with the lamp opposite the Sun.
 */
const SHADE_BY_DAY = 0.3;

/**
 * How bright the day imagery is left on the night side: what CesiumJS's
 * own shade made of it when the Sun lit the globe.
 */
const DIMMED = 0.3;

/**
 * How many covers lie over the night side's layers. Each one more brings
 * the night imagery in later: with four it is at a thirteenth when civil
 * twilight ends, with five at a twenty-fifth, with six at a fiftieth. Five
 * was picked from pictures of the three.
 */
const COVERS = 5;

/** How many veils lie over everything, and the opacity of each at night. */
const VEILS = 2;
const VEIL = 0.7;

/** What the veils together let through at night. */
const THROUGH_VEILS = (1 - VEIL) ** VEILS;

/**
 * The night imagery is drawn with the pixel values NASA published. (Lit
 * from the Sun it needed 1 / 0.3 for the same picture; under the veils it
 * needs 1 / 0.09.)
 */
const AS_PUBLISHED = 1;

/**
 * Under 1, the layer's gamma darkens the dark land and sea more than the
 * bright city lights. This level, with the night imagery as published,
 * was chosen from pictures.
 */
const GAMMA = 0.85;

/**
 * A layer that comes in through twilight: opacity `dusk`. In CesiumJS's
 * terms the lamp's "day" is the real night.
 */
const THROUGH_TWILIGHT = { dayAlpha: 1, nightAlpha: 0 };

/** A layer that goes out through twilight: opacity 1 - `dusk`. */
const UNTIL_NIGHT = { dayAlpha: 0, nightAlpha: 1 };

/** One layer on the globe, in CesiumJS's own settings for it. */
interface Layer {
  /**
   * What it shows: the day imagery the viewer was made with, another copy
   * of the day imagery, the night imagery, or one black pixel.
   */
  picture:
    "the viewer's day imagery" | "day imagery" | "night imagery" | "black";
  dayAlpha: number;
  nightAlpha: number;
  alpha: number;
  brightness: number;
  gamma: number;
}

/** 1. The day imagery, for the night side. */
const NIGHT_SIDE: Layer = {
  picture: "the viewer's day imagery",
  dayAlpha: 1,
  nightAlpha: 1,
  alpha: 1,
  brightness: DIMMED / THROUGH_VEILS,
  gamma: 1,
};

/** 2. The night imagery, at the end of its fade. */
const NIGHT: Layer = {
  picture: "night imagery",
  ...THROUGH_TWILIGHT,
  alpha: 1,
  brightness: AS_PUBLISHED / THROUGH_VEILS,
  gamma: GAMMA,
};

/** 3. A cover. */
const COVER: Layer = {
  picture: "black",
  ...UNTIL_NIGHT,
  alpha: 1,
  brightness: 1,
  gamma: 1,
};

/** 4. The day imagery, for the day side, undoing the shade there. */
const DAY_SIDE: Layer = {
  picture: "day imagery",
  ...UNTIL_NIGHT,
  alpha: 1,
  brightness: 1 / SHADE_BY_DAY,
  gamma: 1,
};

/** 5. A veil. */
const A_VEIL: Layer = {
  picture: "black",
  ...THROUGH_TWILIGHT,
  alpha: VEIL,
  brightness: 1,
  gamma: 1,
};

/**
 * The layers of "Through twilight", above, from the bottom: what
 * `lightByTheSun` puts on the globe and what `throughTwilight` blends.
 */
const LAYERS: readonly Layer[] = [
  NIGHT_SIDE,
  NIGHT,
  ...Array<Layer>(COVERS).fill(COVER),
  DAY_SIDE,
  ...Array<Layer>(VEILS).fill(A_VEIL),
];

/**
 * What the layers draw at one value of `dusk`, as CesiumJS's shader
 * blends them: each over those beneath it at its opacity, and the whole
 * multiplied by the shade. `shows` is the value of each layer's picture.
 * The first layer is opaque, so the globe's own color beneath it is left
 * out; a layer's gamma shapes its picture, not its opacity, and is left
 * out too.
 */
function drawn(
  layers: readonly Layer[],
  dusk: number,
  shows: (layer: Layer) => number,
): number {
  let color = 0;
  for (const layer of layers) {
    // GlobeFS.glsl: `mix(textureDayAlpha, textureNightAlpha, nightBlend)`,
    // with `nightBlend` 1 - dusk under the lamp.
    const opacity =
      layer.alpha * (layer.dayAlpha * dusk + layer.nightAlpha * (1 - dusk));
    color = color * (1 - opacity) + layer.brightness * shows(layer) * opacity;
  }
  return color * Math.min(dusk + SHADE_BY_DAY, 1);
}

/**
 * How much of the ground's daylight, and of the night imagery, is drawn
 * where the Sun is some degrees below the horizon (above it, if negative),
 * each as a part of what is drawn by day and at deep night, before the
 * atmosphere's haze is added: the layers of "Through twilight", above,
 * blended as CesiumJS's shader blends them.
 */
export function throughTwilight(degreesDown: number): {
  /** The day imagery, with the night imagery on show. */
  ground: number;
  /** The day imagery, with no night imagery. */
  groundAlone: number;
  /** The night imagery. */
  nightImagery: number;
} {
  const dusk = Math.min(
    Math.max(Math.sin((degreesDown * Math.PI) / 180) * 5, 0),
    1,
  );
  const dayImagery = (layer: Layer) =>
    layer.picture === "the viewer's day imagery" ||
    layer.picture === "day imagery"
      ? 1
      : 0;
  return {
    ground: drawn(LAYERS, dusk, dayImagery),
    groundAlone: drawn(
      LAYERS.filter((layer) => layer !== NIGHT),
      dusk,
      dayImagery,
    ),
    nightImagery: drawn(LAYERS, dusk, (layer) => (layer === NIGHT ? 1 : 0)),
  };
}

/** One black pixel, as a PNG. */
const BLACK_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgYGAAAAAEAAHI6uv5AAAAAElFTkSuQmCC";

/** A black layer over everything beneath it. */
function black(options: ImageryLayer.ConstructorOptions): ImageryLayer {
  return new ImageryLayer(
    new SingleTileImageryProvider({
      url: BLACK_PIXEL,
      tileWidth: 1,
      tileHeight: 1,
    }),
    options,
  );
}

/** How long the night imagery takes to fade in, in milliseconds. */
const FADE_MS = 1500;

/** How long to wait for tiles before going on without them, in milliseconds. */
const LONGEST_WAIT_MS = 20_000;

/** How often the Sun is placed again while it follows the present. */
const PRESENT_EVERY_MS = 60_000;

/**
 * How far the moment on show may move from where the Sun was last placed
 * before it is placed again, in milliseconds. The Sun moves a quarter of a
 * degree a minute, so in 15 s the day-night line moves a sixteenth of a
 * degree, too little to see. A running clock changes the moment on show
 * every frame, and each placement draws a frame: placing the Sun at each
 * would draw at the display's rate with nothing else moving.
 */
const SUN_STEP_MS = 15_000;

export interface DayNight {
  /**
   * Places the Sun for a moment, in milliseconds since the Unix epoch: the
   * moment on show of a mission, live, in replay or in preview. With
   * undefined, as on a page with no mission, the Sun is where it is at the
   * present, and keeps up with it.
   */
  setMomentOnShow: (momentMs: number | undefined) => void;
  /**
   * Shows the night imagery on the night side, or takes it away: the
   * viewer's choice. Its tiles are never asked for while it is off.
   */
  setNightImagery: (wanted: boolean) => void;
  /**
   * Resolves once the night side looks as it will stay: the night imagery
   * all the way in, or at once while the viewer has it switched off. The
   * home page waits for it before it puts the live globe where its picture
   * of Earth, which has the lights, was.
   */
  nightSettled: Promise<void>;
  destroy: () => void;
}

export interface DayNightOptions {
  /** Whether the viewer has the night imagery switched on, to start with. */
  nightImagery: boolean;
}

/**
 * Lights a viewer's globe for where the Sun is, at the present until told
 * a moment, and shows the Earth at night on its night side. The viewer's
 * first imagery layer must be the day imagery; `earthImagery` gives the
 * tiles of the other layers of imagery. The day and night sets are each
 * reachable or not on their own (globe.ts): a set out of reach is drawn
 * from its levels 0 to 3, the other as sharp as it is, and as every set
 * is in the same tiling, a coarser tile lies exactly where the finer ones
 * would.
 */
export function lightByTheSun(
  viewer: Viewer,
  earthImagery: EarthImagery,
  options: DayNightOptions,
): DayNight {
  const { scene, clock } = viewer;
  const { globe } = scene;
  let destroyed = false;
  let presentTimer: number | undefined;
  let wanted = options.nightImagery;
  let pageUp = false;
  /** The night imagery on show. */
  let night: ImageryLayer | undefined;
  /** Whether the night imagery on show has come all the way in. */
  let revealed = false;
  let nightHasSettled: () => void = () => undefined;
  const nightSettled = new Promise<void>((resolve) => {
    nightHasSettled = resolve;
  });
  /** The layers of the day imagery: the viewer's own, and the day side's. */
  const dayLayers: ImageryLayer[] = [viewer.imageryLayers.get(0)];

  globe.enableLighting = true;
  // The camera is never nearer Earth's center than Earth's own radius, so
  // the shading is at full strength wherever the camera is.
  globe.lightingFadeOutDistance = 0;
  globe.lightingFadeInDistance = 1;
  // CesiumJS swaps the night side for the dark of its atmosphere as the
  // camera goes from `nightFadeOutDistance` to `nightFadeInDistance`, which
  // would take the night imagery away with the whole Earth in view. The far
  // end is put beyond any camera; the near end stays, as it also says where
  // the atmosphere is computed for each pixel.
  globe.nightFadeInDistance = 1e12;

  // The lamp opposite the Sun ("Through twilight", above). It is aimed as
  // each frame is drawn, for that frame's time, with the functions
  // CesiumJS places the Sun with, so the lamp and the sunlit atmosphere
  // never disagree. Frames are drawn only on a change.
  const lamp = new DirectionalLight({ direction: Cartesian3.UNIT_X });
  const toEarthFixed = new Matrix3();
  const towardSun = new Cartesian3();
  const stopAiming = scene.preRender.addEventListener(
    (_scene: unknown, time: JulianDate) => {
      Transforms.computeIcrfToCentralBodyFixedMatrix(time, toEarthFixed);
      Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(
        time,
        towardSun,
      );
      Matrix3.multiplyByVector(toEarthFixed, towardSun, towardSun);
      // A light's direction is the way its light travels: from the point
      // opposite the Sun, toward the Sun.
      Cartesian3.normalize(towardSun, lamp.direction);
    },
  );
  scene.light = lamp;
  globe.dynamicAtmosphereLightingFromSun = true;

  // The layers of `LAYERS`, from the bottom. The first is the viewer's
  // own, and the globe's own color beneath it is dimmed with it. The night
  // imagery goes in at its place in the list when it comes.
  for (const layer of LAYERS) {
    const settings = {
      dayAlpha: layer.dayAlpha,
      nightAlpha: layer.nightAlpha,
      alpha: layer.alpha,
      brightness: layer.brightness,
      gamma: layer.gamma,
    };
    if (layer.picture === "the viewer's day imagery") {
      const own = viewer.imageryLayers.get(0);
      own.dayAlpha = layer.dayAlpha;
      own.nightAlpha = layer.nightAlpha;
      own.alpha = layer.alpha;
      own.brightness = layer.brightness;
      own.gamma = layer.gamma;
      globe.baseColor = Color.multiplyByScalar(
        globe.baseColor,
        layer.brightness,
        new Color(),
      ).withAlpha(1);
    } else if (layer.picture === "day imagery") {
      // It carries no credit: the first layer is the same imagery, and has
      // one.
      const daySide = new ImageryLayer(earthImagery.tiles("day"), settings);
      viewer.imageryLayers.add(daySide);
      dayLayers.push(daySide);
    } else if (layer.picture === "black") {
      viewer.imageryLayers.add(black(settings));
    }
    // The night imagery is put in its place by `addNight`, below.
  }

  const sunAt = new JulianDate();
  /** Where the Sun was last placed; undefined until it is, or after a reset. */
  let placedMs: number | undefined;
  /**
   * Places the Sun for a moment, unless it was placed for one less than
   * `SUN_STEP_MS` away. With `always`, places it whatever the distance.
   */
  const placeSun = (momentMs: number, always = false) => {
    if (
      !always &&
      placedMs !== undefined &&
      Math.abs(momentMs - placedMs) < SUN_STEP_MS
    ) {
      return;
    }
    placedMs = momentMs;
    // The clock never runs (`shouldAnimate` is false), so the Sun is where
    // this puts it and nowhere else. A change of the clock's time draws a
    // frame even in requestRenderMode; the request costs nothing more.
    clock.currentTime = JulianDate.fromDate(new Date(momentMs), sunAt);
    scene.requestRender();
  };

  // Whether the globe has ever had tiles to wait for: before its first
  // frame it has none, and says that all its tiles are loaded.
  let tilesAsked = false;
  const stopWatchingTiles = globe.tileLoadProgressEvent.addEventListener(
    (waiting: number) => {
      if (waiting > 0) tilesAsked = true;
    },
  );

  /**
   * Runs `then` once `ready` has held for half a second, looking ten times
   * a second: between two levels of tiles the globe has, for a moment,
   * nothing to wait for. Never runs it if `still` stops holding.
   */
  const once = (
    ready: () => boolean,
    still: () => boolean,
    then: () => void,
  ) => {
    let held = 0;
    const look = () => {
      if (destroyed || !still()) return;
      held = ready() ? held + 1 : 0;
      if (held >= 5) {
        then();
        return;
      }
      // `tilesLoaded` is only brought up to date by a frame.
      scene.requestRender();
      window.setTimeout(look, 100);
    };
    look();
  };

  /**
   * Brings the night imagery from transparent to opaque: eased over a
   * second and a half, so that the lights neither jump in nor snap to
   * their end, or at once for a viewer who asks for reduced motion.
   */
  const reveal = (shown: ImageryLayer) => {
    const startedMs = performance.now();
    const step = () => {
      if (destroyed || shown !== night) return;
      const part = reducedMotion().matches
        ? 1
        : Math.min((performance.now() - startedMs) / FADE_MS, 1);
      shown.alpha = NIGHT.alpha * part * part * (3 - 2 * part);
      scene.requestRender();
      if (part < 1) window.requestAnimationFrame(step);
      else {
        revealed = true;
        nightHasSettled();
      }
    };
    step();
  };

  const addNight = () => {
    // Over the night side's day imagery and under the covers, coming in
    // through twilight. It starts fully transparent, which CesiumJS does
    // not draw but does fetch tiles for. The night imagery carries no
    // credit: the day imagery's names NASA Earth Observatory, whose
    // picture this is too.
    const shown = new ImageryLayer(earthImagery.tiles("night"), {
      dayAlpha: NIGHT.dayAlpha,
      nightAlpha: NIGHT.nightAlpha,
      alpha: 0,
      brightness: NIGHT.brightness,
      gamma: NIGHT.gamma,
    });
    viewer.imageryLayers.add(shown, LAYERS.indexOf(NIGHT));
    night = shown;
    revealed = false;
    scene.requestRender();
    // A frame must pass before the globe knows it has tiles to wait for.
    const remove = scene.postRender.addEventListener(() => {
      remove();
      const addedMs = performance.now();
      once(
        () =>
          globe.tilesLoaded || performance.now() - addedMs > LONGEST_WAIT_MS,
        () => shown === night,
        () => {
          reveal(shown);
        },
      );
    });
  };

  const removeNight = () => {
    if (night === undefined) return;
    const shown = night;
    night = undefined;
    if (viewer.isDestroyed()) return;
    const twin = twins?.get(shown);
    if (twin !== undefined) {
      twins?.delete(shown);
      viewer.imageryLayers.remove(twin);
    }
    viewer.imageryLayers.remove(shown);
    scene.requestRender();
  };

  // Sharper again when the data saver is switched off. While it was on,
  // CesiumJS was refused every tile of levels 4 to 6 it wanted, and marked
  // each failed, never to be asked for again by that layer (globe.ts,
  // EarthTiles). So each layer of Earth's imagery is made again: a twin
  // with the same settings, fully transparent, which CesiumJS fetches
  // tiles for and does not draw, goes in just above it; once the view's
  // tiles are in, or after 20 s whatever is still loading, each twin takes
  // its layer's opacity and the layer is taken away, in one frame, so
  // nothing on show goes missing or is drawn twice. Levels 0 to 3 come
  // again from the browser's cache. Night imagery that has not yet come
  // all the way in is taken away and comes in again after. Switching the
  // saver on stops new requests at once (imagery-reachable.ts), keeps the
  // tiles drawn, and calls off any making again still under way, whose
  // twins would have been refused the sharp tiles.
  /** Each layer being made again, and its twin; undefined when none is. */
  let twins: Map<ImageryLayer, ImageryLayer> | undefined;

  const stopRenewing = () => {
    if (twins === undefined) return;
    const made = [...twins.values()];
    twins = undefined;
    if (viewer.isDestroyed()) return;
    for (const twin of made) viewer.imageryLayers.remove(twin);
    scene.requestRender();
  };

  const renew = () => {
    stopRenewing();
    if (night !== undefined && !revealed) removeNight();
    const renewing = new Map<ImageryLayer, ImageryLayer>();
    const layers: [ImageryLayer, EarthSet][] = dayLayers.map((layer) => [
      layer,
      "day",
    ]);
    if (night !== undefined) layers.push([night, "night"]);
    for (const [layer, set] of layers) {
      const twin = new ImageryLayer(earthImagery.tiles(set), {
        dayAlpha: layer.dayAlpha,
        nightAlpha: layer.nightAlpha,
        alpha: 0,
        brightness: layer.brightness,
        gamma: layer.gamma,
      });
      viewer.imageryLayers.add(twin, viewer.imageryLayers.indexOf(layer) + 1);
      renewing.set(layer, twin);
    }
    twins = renewing;
    scene.requestRender();
    const swap = () => {
      twins = undefined;
      for (const [layer, twin] of renewing) {
        twin.alpha = layer.alpha;
        const day = dayLayers.indexOf(layer);
        if (day >= 0) dayLayers[day] = twin;
        if (layer === night) night = twin;
        viewer.imageryLayers.remove(layer);
      }
      scene.requestRender();
      settle();
    };
    // A frame must pass before the globe knows it has tiles to wait for.
    const remove = scene.postRender.addEventListener(() => {
      remove();
      const addedMs = performance.now();
      once(
        () =>
          globe.tilesLoaded || performance.now() - addedMs > LONGEST_WAIT_MS,
        () => twins === renewing,
        swap,
      );
    });
  };

  let dataSaver = earthImagery.reachable.dataSaver;
  const stopWatchingSaver = earthImagery.reachable.onChange(() => {
    const now = earthImagery.reachable.dataSaver;
    if (now === dataSaver || destroyed) return;
    dataSaver = now;
    if (now) {
      stopRenewing();
      settle();
      return;
    }
    // Nothing to gain where no sharper set can be asked for, now or once
    // the AVIF test answers: no data host, no AVIF, or both sets stopped
    // or paused.
    const { reachable } = earthImagery;
    const sharper = Object.values(EARTH_FOLDERS).some(
      ({ data }) => reachable.reachable(data) || reachable.pending(data),
    );
    if (sharper) renew();
  });

  // The night imagery waits until the page is up: the document and
  // everything it names loaded, the day imagery's tiles for the first view
  // in, and the browser idle; or, whatever is still loading, until 20 s
  // after the globe was made. Nothing is waited for while the viewer has
  // the night imagery switched off.
  const startedMs = performance.now();
  let waiting = false;
  const waitForPageUp = () => {
    waiting = true;
    once(
      () =>
        performance.now() - startedMs > LONGEST_WAIT_MS ||
        (document.readyState === "complete" && tilesAsked && globe.tilesLoaded),
      () => {
        if (!wanted) waiting = false;
        return wanted;
      },
      () => {
        const whenIdle =
          // Safari has no requestIdleCallback.
          typeof window.requestIdleCallback === "function"
            ? (then: () => void) =>
                window.requestIdleCallback(then, { timeout: 2000 })
            : (then: () => void) => window.setTimeout(then, 200);
        whenIdle(() => {
          waiting = false;
          pageUp = true;
          settle();
        });
      },
    );
  };

  /** Makes what is on the globe agree with the viewer's choice. */
  const settle = () => {
    if (destroyed) return;
    if (wanted && !pageUp && !waiting) waitForPageUp();
    // Not while the layers are being made again: it would go in among
    // them. It is added once they are.
    if (wanted && pageUp && night === undefined && twins === undefined) {
      addNight();
    }
    if (!wanted) {
      removeNight();
      nightHasSettled();
    }
  };
  settle();

  const setMomentOnShow = (momentMs: number | undefined) => {
    window.clearInterval(presentTimer);
    presentTimer = undefined;
    if (momentMs !== undefined) {
      placeSun(momentMs);
      return;
    }
    // The day-night line moves a quarter of a degree a minute. Following
    // the present starts afresh, wherever the Sun was.
    placeSun(Date.now(), true);
    presentTimer = window.setInterval(() => {
      placeSun(Date.now(), true);
    }, PRESENT_EVERY_MS);
  };
  setMomentOnShow(undefined);

  return {
    setMomentOnShow,
    nightSettled,
    setNightImagery(nowWanted) {
      wanted = nowWanted;
      settle();
    },
    destroy() {
      destroyed = true;
      nightHasSettled();
      window.clearInterval(presentTimer);
      stopWatchingTiles();
      stopAiming();
      stopWatchingSaver();
      stopRenewing();
      removeNight();
    },
  };
}
