// The home page's sky: stars drawn by the page itself, on a canvas the
// size of the first screen's backdrop, at the screen's own pixels
// (HomeEarth.svelte). Drawn, not a picture: a picture is stretched to
// cover the window and its stars blur, where drawn stars are sharp at any
// width and pixel ratio and cost nothing to download.
//
// The stars are fixed: each square of CSS pixels, counted from the
// backdrop's top-left corner, has its own stars, from a seed made of its
// place, so a visit, a reload or a wider window shows the same sky, and a
// larger window has more stars, not larger ones. Nothing moves.
//
// The canvas lies over the page's gradient, so that the stars keep their
// own brightness, and no star is drawn on Earth or behind any words: that
// is what keeps every word's contrast whatever the variant (the
// variants' note, VARIANTS).

/** One way the sky may look; the three differ in density and brightness. */
export interface SkyVariant {
  /** Stars per million CSS pixels of backdrop. */
  readonly starsPerMegapixel: number;
  /** The faintest and the brightest a star is drawn, from 0 to 1. */
  readonly faintest: number;
  readonly brightest: number;
  /**
   * How strongly the faint stars outnumber the bright ones: a star's
   * brightness is the faintest plus the rest times a random number in
   * [0, 1) raised to this power.
   */
  readonly spread: number;
  /** How much of a star's color may lean to blue or to orange, from 0. */
  readonly tint: number;
}

/**
 * The three variants, from subtle to bold, for the maintainer to choose
 * from (SKY_VARIANT). Under the gradient, as the old picture was, a star
 * where the words are could show at most a fifth of its brightness; over
 * it a star shows all of it, and none is behind any words.
 */
export const VARIANTS = {
  subtle: {
    starsPerMegapixel: 320,
    faintest: 0.32,
    brightest: 0.8,
    spread: 2.4,
    tint: 0,
  },
  middle: {
    starsPerMegapixel: 520,
    faintest: 0.4,
    brightest: 0.95,
    spread: 2.2,
    tint: 0.08,
  },
  bold: {
    starsPerMegapixel: 850,
    faintest: 0.45,
    brightest: 1,
    spread: 1.8,
    tint: 0.14,
  },
} as const satisfies Record<string, SkyVariant>;

/** The sky the home page shows: one of VARIANTS, chosen by name. */
export const SKY_VARIANT: keyof typeof VARIANTS = "middle";

/** The side of each square that has its own stars, in CSS pixels. */
const CELL = 128;

/** Brighter than this share of the variant's range, a star has a glow. */
const GLOWING = 0.78;

/** A star, in CSS pixels from the backdrop's top-left corner. */
export interface Star {
  readonly x: number;
  readonly y: number;
  /** From 0 to 1. */
  readonly brightness: number;
  /** The radius it is drawn at, in CSS pixels, glow included. */
  readonly radius: number;
  /** Its color, as 0–255 red, green and blue. */
  readonly color: readonly [number, number, number];
  readonly glows: boolean;
}

/** A rectangle, in CSS pixels from the backdrop's top-left corner. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Earth's disc: its center and diameter, in CSS pixels. */
export interface Disc {
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
}

/**
 * Within this many of Earth's diameters from its center no star is drawn,
 * and from there to CLEAR_OF_EARTH they brighten: Earth's disc ends at
 * 0.5 and its glow at about 0.53.
 */
const NEAR_EARTH = 0.54;
const CLEAR_OF_EARTH = 0.62;

/** Mulberry32: a small, fast, seeded random number generator. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The seed of the square in column `i` and row `j`. */
function cellSeed(i: number, j: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 12)) >>> 0;
}

/** How many stars a square has, around `mean` (Knuth's Poisson draw). */
function countOf(mean: number, next: () => number): number {
  const limit = Math.exp(-mean);
  let count = 0;
  let product = next();
  while (product > limit) {
    count += 1;
    product *= next();
  }
  return count;
}

/**
 * Every star of a backdrop `width` by `height` CSS pixels, before any is
 * left out for Earth or for words.
 */
export function starsFor(
  variant: SkyVariant,
  width: number,
  height: number,
): Star[] {
  const stars: Star[] = [];
  const mean = (variant.starsPerMegapixel * CELL * CELL) / 1_000_000;
  for (let j = 0; j * CELL < height; j += 1) {
    for (let i = 0; i * CELL < width; i += 1) {
      const next = random(cellSeed(i, j));
      const count = countOf(mean, next);
      for (let k = 0; k < count; k += 1) {
        const x = (i + next()) * CELL;
        const y = (j + next()) * CELL;
        const share = next() ** variant.spread;
        const brightness =
          variant.faintest + (variant.brightest - variant.faintest) * share;
        const glows = share > GLOWING;
        // A point of 0.6 to 1.2 CSS pixels, one or two of a laptop's
        // pixels, or a glowing star larger.
        const radius = glows ? 1.6 + next() * 0.8 : 0.3 + next() * 0.3;
        const lean = (next() * 2 - 1) * variant.tint;
        const color: [number, number, number] =
          lean >= 0
            ? [255 - 120 * lean, 255 - 60 * lean, 255]
            : [255, 255 + 40 * lean, 255 + 160 * lean];
        if (x < width && y < height) {
          stars.push({ x, y, brightness, radius, color, glows });
        }
      }
    }
  }
  return stars;
}

/**
 * How much of a star at (x, y) is drawn, from 0 to 1, given Earth: none
 * on Earth or its glow, then rising to all of it.
 */
export function clearOfEarth(x: number, y: number, earth?: Disc): number {
  if (earth === undefined || earth.diameter <= 0) return 1;
  const r = Math.hypot(x - earth.x, y - earth.y) / earth.diameter;
  if (r <= NEAR_EARTH) return 0;
  if (r >= CLEAR_OF_EARTH) return 1;
  const t = (r - NEAR_EARTH) / (CLEAR_OF_EARTH - NEAR_EARTH);
  return t * t * (3 - 2 * t);
}

/** Whether a star of `radius` at (x, y) comes within `margin` of a box. */
function touches(
  x: number,
  y: number,
  radius: number,
  margin: number,
  box: Box,
): boolean {
  const reach = radius + margin;
  return (
    x + reach > box.left &&
    x - reach < box.right &&
    y + reach > box.top &&
    y - reach < box.bottom
  );
}

/** How far, in CSS pixels, a star keeps from the box of any words. */
export const CLEAR_OF_WORDS = 3;

/**
 * The stars drawn: those not on Earth and not within CLEAR_OF_WORDS of
 * any of `words`, each with how much of it is drawn.
 */
export function starsShown(
  stars: readonly Star[],
  earth: Disc | undefined,
  words: readonly Box[],
): { star: Star; share: number }[] {
  const shown: { star: Star; share: number }[] = [];
  for (const star of stars) {
    const share = clearOfEarth(star.x, star.y, earth);
    if (share <= 0) continue;
    if (
      words.some((box) =>
        touches(star.x, star.y, star.radius, CLEAR_OF_WORDS, box),
      )
    ) {
      continue;
    }
    shown.push({ star, share });
  }
  return shown;
}

/** A star's color at `alpha`, as CSS. */
function paint(
  color: readonly [number, number, number],
  alpha: number,
): string {
  const [r, g, b] = color.map((part) => String(Math.round(part)));
  return `rgb(${String(r)} ${String(g)} ${String(b)} / ${String(alpha)})`;
}

/**
 * Draws the stars on a canvas whose backing store is `scaleX` and
 * `scaleY` device pixels to the CSS pixel. A point lands on whole device
 * pixels, one or two across, so it stays sharp; a glowing star is a small
 * disc that fades out.
 */
export function drawStars(
  context: CanvasRenderingContext2D,
  shown: readonly { star: Star; share: number }[],
  scaleX: number,
  scaleY: number,
): void {
  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  for (const { star, share } of shown) {
    const alpha = star.brightness * share;
    const x = star.x * scaleX;
    const y = star.y * scaleY;
    if (star.glows) {
      const reach = star.radius * scaleX;
      const glow = context.createRadialGradient(x, y, 0, x, y, reach);
      glow.addColorStop(0, paint(star.color, alpha));
      glow.addColorStop(0.22, paint(star.color, alpha * 0.85));
      glow.addColorStop(0.45, paint(star.color, alpha * 0.22));
      glow.addColorStop(1, paint(star.color, 0));
      context.fillStyle = glow;
      context.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    } else {
      const side = Math.max(1, Math.round(star.radius * 2 * scaleX));
      context.fillStyle = paint(star.color, alpha);
      context.fillRect(
        Math.floor(x - side / 2),
        Math.floor(y - side / 2),
        side,
        side,
      );
    }
  }
}

/** What, besides text, the stars keep clear of: controls and marks. */
const MARKS = "button, .button, svg, input, select";

/**
 * The boxes, in CSS pixels from the backdrop's top-left corner, of every
 * line of text and every control or mark over the backdrop `within`,
 * rounded out to whole pixels. Text for screen readers alone is left out.
 */
function wordsOver(within: DOMRect): Box[] {
  const boxes: Box[] = [];
  const add = (rect: DOMRect) => {
    if (rect.width < 2 || rect.height < 2) return;
    if (
      rect.right <= within.left ||
      rect.left >= within.right ||
      rect.bottom <= within.top ||
      rect.top >= within.bottom
    ) {
      return;
    }
    boxes.push({
      left: Math.floor(rect.left - within.left),
      top: Math.floor(rect.top - within.top),
      right: Math.ceil(rect.right - within.left),
      bottom: Math.ceil(rect.bottom - within.top),
    });
  };
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.trim() === "") continue;
    // Text for screen readers alone is clipped to a pixel, but its boxes
    // are not.
    if (node.parentElement?.closest(".visually-hidden")) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) add(rect);
  }
  for (const element of document.body.querySelectorAll(MARKS)) {
    add(element.getBoundingClientRect());
  }
  return boxes;
}

/**
 * Draws the sky on `canvas`, which covers `backdrop`, around `earth`, the
 * box of Earth's disc, and draws it again whenever the backdrop's size,
 * the screen's pixel ratio or the words over it change: a word that
 * moves never has a star behind it. Returns what stops it.
 */
export function showSky(
  canvas: HTMLCanvasElement,
  backdrop: HTMLElement,
  earth: HTMLElement,
  variant: SkyVariant = VARIANTS[SKY_VARIANT],
): () => void {
  const context = canvas.getContext("2d");
  if (context === null) return () => undefined;
  // The canvas's size in device pixels, where the browser tells it.
  let device: { width: number; height: number } | undefined;
  let stars: Star[] = [];
  let starsFrom = "";
  let drawnFrom = "";
  let frame = 0;

  const draw = () => {
    frame = 0;
    const within = backdrop.getBoundingClientRect();
    const { width, height } = within;
    if (width <= 0 || height <= 0) return;
    const ratio = window.devicePixelRatio || 1;
    // The browser's own count of device pixels, where it agrees with the
    // pixel ratio: an emulated ratio, as in a browser's device mode, is
    // missing from it.
    const told = device;
    const exact =
      told !== undefined &&
      Math.abs(told.width - width * ratio) <= 1 &&
      Math.abs(told.height - height * ratio) <= 1;
    const pixelsWide = exact ? told.width : Math.round(width * ratio);
    const pixelsHigh = exact ? told.height : Math.round(height * ratio);
    const disc = earth.getBoundingClientRect();
    const at: Disc = {
      x: disc.left + disc.width / 2 - within.left,
      y: disc.top + disc.height / 2 - within.top,
      diameter: disc.width,
    };
    const words = wordsOver(within);
    // Nothing is drawn again unless something it depends on changed, as
    // the countdown's figures change every second in the same boxes.
    const from = JSON.stringify([
      pixelsWide,
      pixelsHigh,
      width,
      height,
      at,
      words,
    ]);
    if (from === drawnFrom) return;
    drawnFrom = from;
    const size = [Math.ceil(width), Math.ceil(height)].join(" ");
    if (size !== starsFrom) {
      stars = starsFor(variant, width, height);
      starsFrom = size;
    }
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    drawStars(
      context,
      starsShown(stars, at, words),
      pixelsWide / width,
      pixelsHigh / height,
    );
  };
  const soon = () => {
    if (frame === 0) frame = requestAnimationFrame(draw);
  };

  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      // Missing in Safari, whatever its type says.
      const pixels =
        "devicePixelContentBoxSize" in entry
          ? entry.devicePixelContentBoxSize[0]
          : undefined;
      if (entry.target === canvas && pixels !== undefined) {
        device = { width: pixels.inlineSize, height: pixels.blockSize };
      }
    }
    soon();
  });
  try {
    sizes.observe(canvas, { box: "device-pixel-content-box" });
  } catch {
    // Safari tells no device pixels: the pixel ratio stands in.
    sizes.observe(canvas);
  }
  sizes.observe(backdrop);
  sizes.observe(earth);

  const changes = new MutationObserver(soon);
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "style", "open"],
  });

  // A move to a screen of another pixel ratio, which Safari's observer
  // misses.
  let ratio: MediaQueryList | undefined;
  const watchRatio = () => {
    ratio?.removeEventListener("change", onRatio);
    ratio = matchMedia(`(resolution: ${String(window.devicePixelRatio)}dppx)`);
    ratio.addEventListener("change", onRatio);
  };
  const onRatio = () => {
    watchRatio();
    soon();
  };
  watchRatio();

  // Words move as the site's typeface arrives, and at the end of a
  // transition: for a viewer who asks for reduced motion, every property
  // has a transition of 0.01 ms (app.css), so a new window's font size
  // arrives a frame after the window's new size.
  document.fonts.addEventListener("loadingdone", soon);
  document.addEventListener("transitionend", soon);
  document.addEventListener("animationend", soon);
  soon();

  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    changes.disconnect();
    ratio?.removeEventListener("change", onRatio);
    document.fonts.removeEventListener("loadingdone", soon);
    document.removeEventListener("transitionend", soon);
    document.removeEventListener("animationend", soon);
  };
}
