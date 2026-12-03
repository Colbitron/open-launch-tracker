<!--
  Earth on the home page's first screen (docs/spec/site.md, "Pages", Home;
  docs/spec/3d-view.md, "The home page's globe"), in two parts that the
  hero places:

  - the backdrop, behind the hero's words and the page's header: the sky,
    stars the page draws itself (starfield.ts), and Earth on it, with a
    gradient of the page's navy over both, centered on Earth, clear over
    Earth and its edge and darkening from just short of the words to the
    window's far side, and at its foot a fade into the plain navy of the
    rest of the page. It is decoration, and
    hidden from assistive technology. On a wide screen Earth is beside the
    words, at the inline end; on a narrow one it is larger, centered, and
    rises at the foot of the first screen, under the words.
  - under Earth, what is said about it: the button that shows the live
    globe, a caption and the imagery's credit.

  Earth is first a prepared picture, the one for how Earth is lit this
  hour (earth-view.ts), with a marker on the next launch's site where the
  launch site is a known pad on the near side. "Show the live globe"
  loads CesiumJS and puts the 3D view in the picture's place, at the same
  size and from the same camera (src/lib/3d-view/home-globe.ts), and
  "Back to the picture" takes it away again. Where WebGL is unavailable
  the button says so when pressed and goes, and the picture stays: nothing
  asks for WebGL before the button is pressed, so the page alone never
  starts the graphics processor's work.
-->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { resolve } from "$app/paths";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { loadStyles } from "#lib/3d-view/cesium-files.js";
  import { imageryDataRoot } from "#lib/3d-view/earth-tiles.js";
  import type { HomeGlobe } from "#lib/3d-view/home-globe.js";
  import { webglAvailable } from "#lib/3d-view/webgl-available.js";
  import { getDataSaverChoice } from "#lib/data-saver-choice.svelte.js";
  import { placeInPicture, pictureFor } from "#lib/home/earth-view.js";
  import { showSky } from "#lib/home/starfield.js";
  import { getTranslator } from "#lib/i18n.js";
  import PositionMark from "#lib/mission/PositionMark.svelte";
  import { getNightImageryChoice } from "#lib/night-imagery-choice.svelte.js";

  interface Props {
    /**
     * The present, in milliseconds since the Unix epoch, which picks the
     * picture; undefined until the page runs in the browser, and no
     * picture until then, as a page prerendered at another hour would
     * show the wrong one.
     */
    presentMs: number | undefined;
    /**
     * Where the next launch lifts off, the words beside its marker, and
     * whether it has a T-zero, for the caption to say what the marker is;
     * undefined for no marker.
     */
    marker?:
      | {
          readonly latitudeDeg: number;
          readonly longitudeDeg: number;
          readonly label: string;
          readonly hasTZero: boolean;
        }
      | undefined;
  }

  const { presentMs, marker }: Props = $props();

  const t = getTranslator();
  const id = $props.id();
  const nightImagery = getNightImageryChoice();
  const dataSaver = getDataSaverChoice();

  /**
   * The folder of the set of pictures: a new set goes in a new folder
   * (make-earth-pictures.ts), since each picture is kept a year.
   */
  const PICTURES = "imagery/earth-pictures-2/1200/";

  const siteRoot = resolve("/");
  const picture = $derived(
    presentMs === undefined
      ? undefined
      : `${siteRoot}${PICTURES}${pictureFor(presentMs).name}`,
  );

  /**
   * The picture that did not arrive, if one did not: then the sky shows
   * without Earth until the hour's picture changes, and nothing is said
   * of a picture or a marker.
   */
  let failedPicture = $state<string>();
  const pictureShown = $derived(
    picture !== undefined && picture !== failedPicture,
  );
  type Shown = "picture" | "loading" | "live" | "failed" | "noWebgl";
  let shown = $state<Shown>("picture");

  let liveBox = $state<HTMLElement>();
  let creditBox = $state<HTMLElement>();
  let caption = $state<HTMLElement>();
  let globe = $state.raw<HomeGlobe>();
  /** Counts the frames drawn with Earth turned, so the marker follows. */
  let turns = $state(0);
  let stopFollowing: (() => void) | undefined;

  // Where the marker is: on the picture, from the pad's latitude and
  // longitude, or on the live globe as it is turned now; worked out again
  // whenever the marker changes, as when another launch comes to lead.
  const markerAt = $derived.by(() => {
    if (marker === undefined) return undefined;
    // Read so that each turn works it out again.
    if (shown === "live" && globe !== undefined && turns >= 0) {
      return globe.whereIs(marker.latitudeDeg, marker.longitudeDeg);
    }
    return pictureShown
      ? placeInPicture(marker.latitudeDeg, marker.longitudeDeg)
      : undefined;
  });

  function letGo() {
    stopFollowing?.();
    stopFollowing = undefined;
    globe?.destroy();
    globe = undefined;
  }

  async function showLive() {
    if (liveBox === undefined || creditBox === undefined) return;
    if (!webglAvailable()) {
      shown = "noWebgl";
      // The button goes; the keyboard's focus goes to what says why.
      await tick();
      caption?.focus();
      return;
    }
    shown = "loading";
    attempt += 1;
    const thisAttempt = attempt;
    const box = liveBox;
    const credits = creditBox;
    // Every answer of this load, success or failure, counts only while it
    // is the latest press: one stopped, or overtaken by a newer press,
    // changes nothing and destroys nothing of the newer one's.
    const current = () => !left && attempt === thisAttempt;
    const failThis = (cause: unknown) => {
      if (current()) fail(cause);
    };
    try {
      const [{ createHomeGlobe }] = await Promise.all([
        import("#lib/3d-view/home-globe.js"),
        loadStyles(siteRoot),
      ]);
      // The page was left, or loading stopped, while CesiumJS loaded.
      if (!current()) return;
      const made = createHomeGlobe({
        container: box,
        creditContainer: credits,
        siteRoot,
        imageryDataRoot: imageryDataRoot(
          PUBLISHED_FILES_ADDRESS,
          location.origin,
        ),
        imageryCredit: t("view3d.imageryCredit"),
        dataSaver: dataSaver.on,
        nightImagery: nightImagery.on,
        turnable: true,
        canvasLabel: t("home.earth.canvasLabel"),
        keysHintId: `${id}-keys`,
        onFailure: failThis,
      });
      globe = made;
      await made.ready;
      if (!current()) return;
      stopFollowing = made.onTurned(() => {
        turns += 1;
      });
      made.setInTabOrder(true);
      shown = "live";
    } catch (cause) {
      failThis(cause);
    }
  }

  function fail(cause: unknown) {
    console.warn("The live globe could not be shown.", cause);
    letGo();
    shown = "failed";
  }

  /**
   * Counts presses that start or stop the live globe, so that what a load
   * that was stopped or overtaken gets back makes nothing and undoes
   * nothing.
   */
  let attempt = 0;

  function backToPicture() {
    attempt += 1;
    letGo();
    shown = "picture";
  }

  // The viewer's choices, set in a mission page's settings and read from
  // the browser once the layout has mounted, given to the globe whenever
  // it is live.
  $effect(() => {
    const on = nightImagery.on;
    if (shown === "live") globe?.setNightImagery(on);
  });
  $effect(() => {
    const on = dataSaver.on;
    if (shown === "live") globe?.setDataSaver(on);
  });

  // Whether the marker is where it can be seen: on a narrow screen Earth
  // is cut by the foot of the first screen, and the pad may lie below it.
  // The caption speaks of the marker only then.
  let backdrop = $state<HTMLElement>();
  let earthBox = $state<HTMLElement>();
  let sky = $state<HTMLCanvasElement>();
  let markerElement = $state<HTMLElement>();
  let markerSeen = $state(false);
  $effect(() => {
    const place = markerAt;
    const clip = backdrop;
    const mark = markerElement;
    if (place === undefined || clip === undefined || mark === undefined) {
      markerSeen = false;
      return;
    }
    const look = () => {
      const within = clip.getBoundingClientRect();
      const at = mark.getBoundingClientRect();
      // Clear of the fade at the backdrop's foot.
      const fade =
        Number.parseFloat(getComputedStyle(clip).getPropertyValue("--fade")) *
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      markerSeen =
        at.bottom <= within.bottom - (fade || 0) && at.top >= within.top;
    };
    const sizes = new ResizeObserver(look);
    sizes.observe(clip);
    look();
    return () => {
      sizes.disconnect();
    };
  });

  // The stars, drawn at the screen's own pixels, and again as the window,
  // the screen or the words over them change.
  $effect(() => {
    if (sky === undefined || backdrop === undefined) return;
    if (earthBox === undefined) return;
    return showSky(sky, backdrop, earthBox);
  });

  let left = false;
  onDestroy(() => {
    left = true;
    letGo();
  });
</script>

<!-- What is said about Earth comes first in the page's order, before the
     live globe's canvas, so that the keyboard reaches the button first. -->
<div class="earth-ui">
  {#if shown !== "noWebgl"}
    <button
      type="button"
      class="button"
      onclick={() => {
        if (shown === "live" || shown === "loading") backToPicture();
        else void showLive();
      }}
    >
      {shown === "live"
        ? t("home.earth.back")
        : shown === "loading"
          ? t("home.earth.stop")
          : t("home.earth.show")}
    </button>
  {/if}
  <p class="caption" role="status" tabindex="-1" bind:this={caption}>
    {#if shown === "live"}
      {t("home.earth.live")}
    {:else if shown === "loading"}
      {t("home.earth.loadingCaption")}
    {:else}
      {#if shown === "failed"}{t("home.earth.failed")}{/if}
      {#if shown === "noWebgl"}{t("home.earth.noWebgl")}{/if}
      {#if pictureShown}
        <strong>{t("home.earth.picture")}</strong>
        {#if marker !== undefined && markerSeen}
          {marker.hasTZero
            ? t("home.earth.marker")
            : t("home.earth.markerNoTZero")}
        {/if}
      {/if}
    {/if}
  </p>
  <p class="visually-hidden" id="{id}-keys">{t("home.earth.keys")}</p>
  <!-- The imagery's credit: the page's own while the picture is on show,
       CesiumJS's while the globe is live. -->
  <p class="credit" hidden={shown === "live"}>{t("view3d.imageryCredit")}</p>
  <div
    class="credit cesium"
    hidden={shown !== "live"}
    bind:this={creditBox}
  ></div>
</div>

<!-- Decoration, but for the live globe's canvas, which names itself once
     it is live (home-globe.ts). -->
<div class="backdrop" bind:this={backdrop}>
  <!-- Under the gradient (.veil), which dims the stars the farther they
       are from Earth; none is drawn on Earth or behind any words. -->
  <canvas class="sky" aria-hidden="true" bind:this={sky}></canvas>
  <div class="earth" bind:this={earthBox}>
    <div class="box">
      {#if picture !== undefined && pictureShown}
        <img
          class="picture"
          class:gone={shown === "live"}
          src={picture}
          alt=""
          decoding="async"
          fetchpriority="high"
          onerror={() => {
            failedPicture = picture;
          }}
        />
      {/if}
      <div
        class="live"
        class:shown={shown === "live"}
        bind:this={liveBox}
      ></div>
      {#if marker !== undefined && markerAt !== undefined}
        <!-- A place in a picture of Earth, which is never mirrored: its
             left and top are the picture's own. -->
        <div
          class="marker"
          bind:this={markerElement}
          aria-hidden="true"
          style:left="{markerAt.across * 100}%"
          style:top="{markerAt.down * 100}%"
        >
          <PositionMark kind="Predicted" approximate={false} />
          <span class="label"><bdi>{marker.label}</bdi></span>
        </div>
      {/if}
    </div>
    <div class="veil"></div>
    <!-- The keyboard's focus on the live globe, drawn over the gradient. -->
    <div class="focus-ring" aria-hidden="true"></div>
  </div>
  <div class="fade"></div>
</div>

<style>
  /*
   * Where Earth is, as three lengths: its disc's diameter, and its center
   * across from the inline start of the page and down from the top of the
   * hero. The picture, the live globe, the gradient and what is said under
   * Earth all follow them. On a wide screen Earth is tied to the middle of
   * the page, not to its edge, so it stays beside the words as the window
   * grows.
   */
  .backdrop,
  .earth-ui {
    --earth-d: 32rem;
    --earth-x: calc(50% + 24rem);
    --earth-y: 20rem;
    /* How far the backdrop reaches up behind the header. */
    --reach: 12rem;
    --fade: 8rem;
  }

  .backdrop {
    position: absolute;
    z-index: 0;
    inset-inline: 0;
    inset-block: calc(-1 * var(--reach)) 0;
    overflow: clip;
    background-color: var(--color-space);
    pointer-events: none;
  }

  /* The stars: drawn by starfield.ts at the screen's own pixels, one
     canvas pixel to each of the screen's. */
  .sky {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
  }

  /* Decoration, which neither paper nor a viewer's own colors want. */
  @media print, (forced-colors: active) {
    .sky {
      display: none;
    }
  }

  .earth {
    position: absolute;
    inline-size: var(--earth-d);
    block-size: var(--earth-d);
    inset-inline-start: calc(var(--earth-x) - var(--earth-d) / 2);
    inset-block-start: calc(var(--reach) + var(--earth-y) - var(--earth-d) / 2);
  }

  /* The picture's square, and the live globe's: a quarter wider than the
     disc (earth-view.ts, BOX_OVER_DISC), for the atmosphere's glow. */
  .box {
    position: absolute;
    inset: calc(var(--earth-d) * -0.125);
  }

  .picture,
  .live {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    transition: opacity 0.4s;
  }

  .picture.gone {
    opacity: 0;
  }

  /* Until it is live, the globe is drawn unseen, so that it takes the
     picture's place only once all its imagery is in. */
  .live {
    opacity: 0;
  }

  .live.shown {
    opacity: 1;
    pointer-events: auto;
  }

  .live :global(:is(.cesium-viewer, .cesium-widget, canvas)) {
    inline-size: 100%;
    block-size: 100%;
  }

  .live :global(.cesium-viewer-bottom) {
    display: none;
  }

  /* A ring round Earth while the live globe has the keyboard's focus,
     over the gradient, where it is dark: the canvas's own outline would be
     under the gradient and beyond the window's edge. */
  .focus-ring {
    position: absolute;
    inset: -0.5rem;
    border-radius: 50%;
    pointer-events: none;
  }

  .earth:has(:global(.live canvas:focus-visible)) .focus-ring {
    outline: 0.1875rem solid var(--color-focus);
  }

  .live :global(canvas:focus-visible) {
    outline: none;
  }

  /* In the picture's own directions, whatever the text's: the ring on the
     place, the words to its right. */
  .marker {
    position: absolute;
    direction: ltr;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    translate: -0.6875rem -50%;
    white-space: nowrap;
  }

  .marker .label {
    padding: 0.05rem 0.375rem;
    border-radius: 0.25rem;
    background-color: rgb(14 21 36 / 0.9);
    color: var(--color-text);
    font-size: 0.75rem;
  }

  /* The page's navy laid over the stars (the canvas, .sky) and Earth's
     square, by distance from Earth's center in Earth diameters: none to
     0.51, Earth and its thin blue edge; 20% at 0.57; 35% at 0.62, just
     short of the words, which keep at least 0.68 (the page's .words); and
     on to 90% at 2.4, past the far side of a wide window, so that the
     stars dim the farther they are from Earth. The maintainer set these
     stops on 2026-12-02. No star is drawn behind words, so every word is
     on plain navy whatever the gradient; their contrast was measured over
     the picture and the live globe. */
  .veil {
    position: absolute;
    inset: -200vmax;
    background-image: radial-gradient(
      circle at center,
      rgb(6 10 19 / 0) calc(var(--earth-d) * 0.51),
      rgb(6 10 19 / 0.2) calc(var(--earth-d) * 0.57),
      rgb(6 10 19 / 0.35) calc(var(--earth-d) * 0.62),
      rgb(6 10 19 / 0.9) calc(var(--earth-d) * 2.4)
    );
  }

  /* Into the plain navy of the rest of the page. */
  .fade {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    block-size: var(--fade);
    background-image: linear-gradient(
      to bottom,
      rgb(6 10 19 / 0),
      var(--color-space)
    );
  }

  .earth-ui {
    position: absolute;
    z-index: 2;
    inline-size: 22rem;
    inset-inline-start: calc(var(--earth-x) - 11rem);
    inset-block-start: calc(var(--earth-y) + var(--earth-d) / 2 + 1.25rem);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    text-align: center;
  }

  .earth-ui .button {
    background-color: rgb(14 21 36 / 0.92);
  }

  .caption {
    margin: 0;
    padding: 0.35rem 0.75rem;
    border-radius: 0.25rem;
    background-color: rgb(14 21 36 / 0.92);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .caption strong {
    color: var(--color-text);
    font-weight: 500;
  }

  .credit {
    margin: 0;
    padding: 0.1rem 0.5rem;
    border-radius: 0.25rem;
    background-color: rgb(14 21 36 / 0.88);
    color: var(--color-text-muted);
    font-size: 0.75rem;
  }

  .credit[hidden] {
    display: none;
  }

  /* CesiumJS's credit display, as one line of text like the page's own. */
  .cesium :global(:is(.cesium-widget-credits, .cesium-credit-textContainer)) {
    display: inline;
    position: static;
    padding: 0;
    color: inherit;
    font: inherit;
    text-shadow: none;
  }

  .cesium :global(a) {
    color: var(--color-link);
  }

  /*
   * A narrow screen: the words come first, and a larger Earth, centered,
   * rises at the foot of the first screen, cut by it. What is said about
   * Earth sits on Earth's top, in the hero's own flow (the hero gives it
   * its place), each line on its own surface.
   */
  @media (width < 62rem) {
    .backdrop,
    .earth-ui {
      --earth-d: 40rem;
      --fade: 5rem;
      /* How much of Earth's top shows above the hero's foot. */
      --horizon: 12rem;
    }

    .earth {
      inset-inline-start: calc(50% - var(--earth-d) / 2);
      inset-block: auto calc(var(--horizon) - var(--earth-d));
    }

    .earth-ui {
      position: relative;
      inline-size: auto;
      max-inline-size: 22rem;
      block-size: var(--horizon);
      box-sizing: border-box;
      inset: auto;
      margin-block-start: auto;
      margin-inline: auto;
      padding-block-start: 2.25rem;
    }
  }
</style>
