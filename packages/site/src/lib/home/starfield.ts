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
// The canvas lies under the page's gradient, which dims the stars the
// farther they are from Earth. No star is drawn on Earth or behind any
// words, which is what keeps every word's contrast; nor where it would
// pass behind the page header's words while the header's navy is still
// fading in as the page scrolls (headerKeepOut). The maintainer chose
// this sky, the densest and brightest of three tried, and the gradient
// over it, on 2026-12-02.

/** How the sky looks. */
export const SKY = {
  /** Stars per million CSS pixels of backdrop. */
  starsPerMegapixel: 850,
  /** The faintest and the brightest a star is drawn, from 0 to 1. */
  faintest: 0.45,
  brightest: 1,
  /**
   * How strongly the faint stars outnumber the bright ones: a star's
   * brightness is the faintest plus the rest times a random number in
   * [0, 1) raised to this power.
   */
  spread: 1.8,
  /** How much of a star's color may lean to blue or to orange, from 0. */
  tint: 0.14,
} as const;

/** The side of each square that has its own stars, in CSS pixels. */
const CELL = 128;

/** Brighter than this share of the sky's range, a star has a glow. */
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
export function starsFor(width: number, height: number): Star[] {
  const stars: Star[] = [];
  const mean = (SKY.starsPerMegapixel * CELL * CELL) / 1_000_000;
  for (let j = 0; j * CELL < height; j += 1) {
    for (let i = 0; i * CELL < width; i += 1) {
      const next = random(cellSeed(i, j));
      const count = countOf(mean, next);
      for (let k = 0; k < count; k += 1) {
        const x = (i + next()) * CELL;
        const y = (j + next()) * CELL;
        const share = next() ** SKY.spread;
        const brightness =
          SKY.faintest + (SKY.brightest - SKY.faintest) * share;
        const glows = share > GLOWING;
        // A point of 0.6 to 1.2 CSS pixels, one or two of a laptop's
        // pixels, or a glowing star larger.
        const radius = glows ? 1.6 + next() * 0.8 : 0.3 + next() * 0.3;
        const lean = (next() * 2 - 1) * SKY.tint;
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

/**
 * The device pixels a star is drawn on, on a canvas of `scaleX` and
 * `scaleY` device pixels to the CSS pixel, as whole pixels: a point
 * snapped to them, at least one across, or the square a glow is drawn in,
 * rounded out, since a fractional edge still tints the pixel it cuts.
 */
export function footprint(star: Star, scaleX: number, scaleY: number): Box {
  const x = star.x * scaleX;
  const y = star.y * scaleY;
  if (star.glows) {
    const reach = star.radius * scaleX;
    return {
      left: Math.floor(x - reach),
      top: Math.floor(y - reach),
      right: Math.ceil(x + reach),
      bottom: Math.ceil(y + reach),
    };
  }
  const side = Math.max(1, Math.round(star.radius * 2 * scaleX));
  const left = Math.floor(x - side / 2);
  const top = Math.floor(y - side / 2);
  return { left, top, right: left + side, bottom: top + side };
}

/** How far, in CSS pixels, a star's pixels keep from the box of any words. */
export const CLEAR_OF_WORDS = 3;

/**
 * Whether a star drawn on `pixels` (device pixels, `scaleX` and `scaleY`
 * to the CSS pixel) comes within CLEAR_OF_WORDS of `box` (CSS pixels).
 */
function nearWords(
  pixels: Box,
  scaleX: number,
  scaleY: number,
  box: Box,
): boolean {
  return (
    pixels.right / scaleX + CLEAR_OF_WORDS > box.left &&
    pixels.left / scaleX - CLEAR_OF_WORDS < box.right &&
    pixels.bottom / scaleY + CLEAR_OF_WORDS > box.top &&
    pixels.top / scaleY - CLEAR_OF_WORDS < box.bottom
  );
}

/** A star to draw: which of the stars it is, and how much of it is drawn. */
export interface Shown {
  readonly index: number;
  readonly star: Star;
  readonly share: number;
}

/**
 * The stars drawn on a canvas of `scaleX` and `scaleY` device pixels to
 * the CSS pixel: those not on Earth, and whose pixels, as snapped, keep
 * CLEAR_OF_WORDS from every one of `words`.
 */
export function starsShown(
  stars: readonly Star[],
  earth: Disc | undefined,
  words: readonly Box[],
  scaleX: number,
  scaleY: number,
): Shown[] {
  const shown: Shown[] = [];
  for (const [index, star] of stars.entries()) {
    const share = clearOfEarth(star.x, star.y, earth);
    if (share <= 0) continue;
    const pixels = footprint(star, scaleX, scaleY);
    if (words.some((box) => nearWords(pixels, scaleX, scaleY, box))) continue;
    shown.push({ index, star, share });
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
  shown: readonly Shown[],
  scaleX: number,
  scaleY: number,
): void {
  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  for (const { star, share } of shown) {
    const alpha = star.brightness * share;
    if (star.glows) {
      const x = star.x * scaleX;
      const y = star.y * scaleY;
      const reach = star.radius * scaleX;
      const glow = context.createRadialGradient(x, y, 0, x, y, reach);
      glow.addColorStop(0, paint(star.color, alpha));
      glow.addColorStop(0.22, paint(star.color, alpha * 0.85));
      glow.addColorStop(0.45, paint(star.color, alpha * 0.22));
      glow.addColorStop(1, paint(star.color, 0));
      const { left, top, right, bottom } = footprint(star, scaleX, scaleY);
      context.fillStyle = glow;
      context.fillRect(left, top, right - left, bottom - top);
    } else {
      const { left, top, right, bottom } = footprint(star, scaleX, scaleY);
      context.fillStyle = paint(star.color, alpha);
      context.fillRect(left, top, right - left, bottom - top);
    }
  }
}

/** What, besides text, the stars keep clear of: controls and marks. */
const MARKS = "button, .button, svg, input, select";

/**
 * The small controls whose focus outline the stars keep clear of, the
 * skip link among them. Not `<main>`, which the skip link focuses, nor any
 * other container, nor the live globe's canvas, inside Earth's own clear
 * space: their boxes would empty the sky.
 */
const CONTROLS = "a[href], button, input, select, textarea, summary";

/**
 * Text clipped to a pixel, for screen readers alone: what is visually
 * hidden, and the skip link until it has the keyboard's focus (app.css).
 * Its boxes are not clipped with it, so they are left out.
 */
const UNSEEN = ".visually-hidden, .skip-link:not(:focus)";

/**
 * Where the page header's words would pass over the sky while its navy
 * fades in, so no star is drawn there: under each word, as wide as the
 * word, from the backdrop's top down to the header's foot, at the page's
 * top, and on by the length of the fade (--header-fade, app.css), the
 * scroll by which the header is wholly navy. The backdrop scrolls with the
 * page and the header stays, so each star in that band would slide behind
 * a word while the header is not yet navy enough to hide it. In CSS pixels
 * from the backdrop's top-left corner, as the backdrop is at the page's
 * top. None where the header does not fade, or does not stay.
 */
function headerKeepOut(within: DOMRect): Box[] {
  const header = document.querySelector("header.page-header");
  if (!(header instanceof HTMLElement)) return [];
  const style = getComputedStyle(header);
  const fade = Number.parseFloat(style.getPropertyValue("--header-fade"));
  if (!(fade > 0) || style.position !== "sticky") return [];
  // The header stays at the window's top, where it also is at the page's
  // top, so its words' boxes are the same either way; the backdrop is
  // where it would be at the page's top.
  const backdropTop = within.top + window.scrollY;
  const foot = header.getBoundingClientRect().bottom - backdropTop + fade;
  const boxes: Box[] = [];
  const range = document.createRange();
  for (const word of header.querySelectorAll(".bar a")) {
    range.selectNodeContents(word);
    for (const rect of range.getClientRects()) {
      if (rect.width < 2) continue;
      boxes.push({
        left: Math.floor(rect.left - within.left),
        top: 0,
        right: Math.ceil(rect.right - within.left),
        bottom: Math.ceil(foot),
      });
    }
  }
  return boxes;
}

/**
 * The boxes, in CSS pixels from the backdrop's top-left corner, of every
 * line of text and every control or mark over the backdrop `within`,
 * rounded out to whole pixels, but for text no one sees (UNSEEN).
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
    if (node.parentElement?.closest(UNSEEN)) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) add(rect);
  }
  for (const element of document.body.querySelectorAll(MARKS)) {
    add(element.getBoundingClientRect());
  }
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.matches(CONTROLS)) {
    const style = getComputedStyle(focused);
    const ring =
      style.outlineStyle === "none"
        ? 0
        : Number.parseFloat(style.outlineWidth) +
          Math.max(0, Number.parseFloat(style.outlineOffset) || 0);
    const rect = focused.getBoundingClientRect();
    add(
      new DOMRect(
        rect.left - ring,
        rect.top - ring,
        rect.width + 2 * ring,
        rect.height + 2 * ring,
      ),
    );
  }
  return boxes;
}

/**
 * Draws the sky on `canvas`, which covers `backdrop`, around `earth`, the
 * box of Earth's disc. It looks again whenever the backdrop's or Earth's
 * size, the screen's pixel ratio, the page's content or attributes, the
 * typeface, the keyboard's focus, or a transition or animation changes,
 * and draws again when what it would draw has changed: a word that moves
 * never has a star behind it. Returns what stops it.
 */
export function showSky(
  canvas: HTMLCanvasElement,
  backdrop: HTMLElement,
  earth: HTMLElement,
): () => void {
  const context = canvas.getContext("2d");
  if (context === null) return () => undefined;
  // The canvas's size in device pixels, where the browser tells it.
  let device: { width: number; height: number } | undefined;
  let stars: Star[] = [];
  let starsFrom = "";
  let drawnFrom = "";
  // Whether the canvas holds what was last drawn: not once its backing
  // store is sized, which clears it even to the same size, nor once its
  // context is lost.
  let painted = false;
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
    const size = [Math.ceil(width), Math.ceil(height)].join(" ");
    if (size !== starsFrom) {
      stars = starsFor(width, height);
      starsFrom = size;
    }
    const scaleX = pixelsWide / width;
    const scaleY = pixelsHigh / height;
    const shown = starsShown(
      stars,
      at,
      [...wordsOver(within), ...headerKeepOut(within)],
      scaleX,
      scaleY,
    );
    // Nothing is drawn again unless what would be drawn changed: not as
    // the countdown's figures change every second, nor as the launch
    // site's marker follows a turning globe, inside Earth's own clear
    // space, which would clear and fill the whole canvas every frame.
    const from = JSON.stringify([
      pixelsWide,
      pixelsHigh,
      width,
      height,
      at,
      shown.map(({ index }) => index),
    ]);
    if (painted && from === drawnFrom) return;
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    // This sizing is followed by the drawing below: its own records say
    // nothing new.
    sized.takeRecords();
    drawStars(context, shown, scaleX, scaleY);
    drawnFrom = from;
    painted = true;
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

  // A backing store sized by anyone, even to the size it had, is cleared.
  const sized = new MutationObserver(() => {
    painted = false;
    soon();
  });
  sized.observe(canvas, {
    attributes: true,
    attributeFilter: ["width", "height"],
  });
  const lost = () => {
    painted = false;
  };
  const restored = () => {
    painted = false;
    soon();
  };
  canvas.addEventListener("contextlost", lost);
  canvas.addEventListener("contextrestored", restored);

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
  // The skip link is shown when it has the keyboard's focus, by a style
  // that changes nothing the observers see.
  document.addEventListener("focusin", soon);
  document.addEventListener("focusout", soon);
  soon();

  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    changes.disconnect();
    sized.disconnect();
    canvas.removeEventListener("contextlost", lost);
    canvas.removeEventListener("contextrestored", restored);
    ratio?.removeEventListener("change", onRatio);
    document.fonts.removeEventListener("loadingdone", soon);
    document.removeEventListener("transitionend", soon);
    document.removeEventListener("animationend", soon);
    document.removeEventListener("focusin", soon);
    document.removeEventListener("focusout", soon);
  };
}
