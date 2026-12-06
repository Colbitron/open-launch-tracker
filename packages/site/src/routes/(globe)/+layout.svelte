<!--
  The page: the globe, with the interface around it.

  On a wide screen the globe fills the viewport and the interface floats over
  its edges: the site name at the start of the first row, the page's own
  content in a panel at the end, the standing notice along the last row;
  Earth is put in the middle of the part they leave free. On
  a narrow screen, or a zoomed one, the globe takes the first part of the
  page and the panel and the notice follow below it.

  Two places are kept for a mission, and a page with none leaves them as
  they were:
  - "panel" is where a page's content is rendered, and so where a mission's
    text view goes;
  - "player", the row above the notice, holds the replay controls. The
    component showing a mission hands them over through the PlayerArea
    (src/lib/player-area.svelte.ts); with none handed over the row is absent.

  Where the panel scrolls, its content is not cut off sharp at an edge of
  the interface: it fades into the surface over the last line before the
  panel's end on a wide screen, and before the replay controls on a narrow
  one, so that what is read last is a whole row and the rest is seen to
  carry on.

  With the replay controls present the narrow layout changes, so that
  someone watching a launch on a phone has a globe large enough to turn and
  still sees the vehicles' numbers: the globe stays put behind the page,
  from the top of the screen to the replay controls, the controls stay
  along the bottom, and the page's content lies over the globe's lower part
  as a sheet, which at rest shows the text view as far as the second
  vehicle's row. The sheet is the page itself: scrolling the page slides it
  up over the globe, so a finger, the keyboard and a screen reader move it
  with no code of ours (src/lib/sheet.ts has where it rests). A screen too
  short for that, such as a small window zoomed far in, lets the globe, the
  text view and the controls all scroll, in that order; and where the 3D
  view cannot be shown there is no sheet, and the text view is the page.
-->
<script lang="ts">
  import { provideMissionOnGlobe } from "#lib/3d-view/mission-on-globe.svelte.js";
  import type { MissionOnGlobe } from "#lib/3d-view/mission-on-globe.svelte.js";
  import ThreeDView from "#lib/3d-view/ThreeDView.svelte";
  import { getDataSaverChoice } from "#lib/data-saver-choice.svelte.js";
  import { getNightImageryChoice } from "#lib/night-imagery-choice.svelte.js";
  import { getVehicleDisplayChoice } from "#lib/vehicle-display-choice.svelte.js";
  import { providePlayerArea } from "#lib/player-area.svelte.js";
  import SiteHeader from "#lib/site/SiteHeader.svelte";
  import StandingLine from "#lib/site/StandingLine.svelte";
  import { sheetCovers, sheetIsUp, sheetPlaces } from "#lib/sheet.js";
  import type { SheetPlaces } from "#lib/sheet.js";
  import { provideSheet } from "#lib/sheet.svelte.js";
  import { MediaQuery } from "svelte/reactivity";
  import type { LayoutProps } from "./$types";

  const { children }: LayoutProps = $props();

  // A page below sets the mission the globe shows, and the mission-clock
  // time it shows it at.
  const onGlobe = provideMissionOnGlobe();
  // The page reads the camera through the mission on the globe, from the
  // view the layout mounts.
  let threeDView = $state<{
    cameraView: MissionOnGlobe["cameraView"];
    cameraMovedByHand: MissionOnGlobe["cameraMovedByHand"];
    focus: MissionOnGlobe["focusView"];
  }>();
  onGlobe.cameraView = () => threeDView?.cameraView();
  onGlobe.cameraMovedByHand = () => threeDView?.cameraMovedByHand() ?? false;
  onGlobe.focusView = () => threeDView?.focus();

  // The viewer's choices for the whole site, which the root layout
  // provides: the 3D view takes whether the night side shows the night
  // imagery, whether the data saver is on and how vehicles are drawn.
  const nightImagery = getNightImageryChoice();
  const dataSaver = getDataSaverChoice();
  const vehicleDisplay = getVehicleDisplayChoice();

  // The component showing a mission hands its replay controls over here.
  const playerArea = providePlayerArea();

  // How tall the replay controls are, for the document to keep whatever
  // takes the keyboard's focus clear of them while they stay along the
  // bottom of a narrow screen (the styles below use it).
  let playerBlockSize = $state(0);
  $effect(() => {
    if (playerArea.content === undefined) return;
    const root = document.documentElement;
    root.style.setProperty(
      "--player-block-size",
      `${String(playerBlockSize)}px`,
    );
    return () => {
      root.style.removeProperty("--player-block-size");
    };
  });

  // The sheet: where the layout keeps the globe in place behind the page,
  // which is where the styles below do, with replay controls and a 3D view
  // that can be shown. The text view reads whether it is one.
  const sheet = provideSheet();
  const roomForSheet = new MediaQuery("(width < 80rem) and (height >= 40rem)");
  const sheetApplies = $derived(
    roomForSheet.current &&
      playerArea.content !== undefined &&
      !onGlobe.viewUnavailable,
  );
  $effect(() => {
    sheet.active = sheetApplies;
  });

  // Where the sheet rests and where "up" is, measured as the replay
  // controls' height is: from the top of the page's content to the end of
  // the second vehicle's row, and to the first rows of the list of events,
  // both of which the text view names, and again whenever the content, the
  // canvas or the controls change size.
  /** How much of the list of events the sheet shows when up, in rem: about two rows. */
  const UP_SHOWS_OF_LIST_REM = 9;
  let globe = $state<HTMLElement>();
  let main = $state<HTMLElement>();
  let places = $state.raw<SheetPlaces>();
  $effect(() => {
    const controls = playerBlockSize;
    const { restEnd, upShows } = sheet;
    if (!sheetApplies || globe === undefined || main === undefined) {
      places = undefined;
      return;
    }
    const canvas = globe;
    const content = main;
    const measure = () => {
      const top = content.getBoundingClientRect().top;
      const end = (restEnd ?? content).getBoundingClientRect().bottom;
      const list = upShows?.getBoundingClientRect();
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      const next = sheetPlaces({
        toRestEnd: end - top,
        toUpEnd:
          list === undefined
            ? undefined
            : Math.min(list.bottom, list.top + UP_SHOWS_OF_LIST_REM * rem) -
              top,
        room: canvas.offsetHeight,
        controls,
        // The room the content keeps at its end for the fade.
        fade: Number.parseFloat(getComputedStyle(content).paddingBlockEnd) || 0,
      });
      if (
        next.restHeight !== places?.restHeight ||
        next.upCovers !== places.upCovers
      ) {
        places = next;
      }
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(canvas);
    sizes.observe(content);
    if (restEnd !== undefined) sizes.observe(restEnd);
    if (upShows !== undefined) sizes.observe(upShows);
    measure();
    return () => {
      sizes.disconnect();
    };
  });

  // How far the page is scrolled, which is how far the sheet has risen, as
  // of when it last came to rest: a moment after the last scroll. The 3D
  // view is told how much of its canvas the sheet covers only then, never
  // while the sheet moves, so that Earth is fitted once to where the sheet
  // stops and not at every step of the way there. A page held still under
  // a finger has not come to rest: a slow drag that stopped part-way had
  // Earth fitted again under the finger, and once more when it went on.
  const SCROLL_RESTS_MS = 150;
  let scrollAtRest = $state(0);
  $effect(() => {
    if (!sheetApplies) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fingerDown = false;
    const rest = () => {
      clearTimeout(timer);
      scrollAtRest = window.scrollY;
    };
    const restSoon = () => {
      clearTimeout(timer);
      if (!fingerDown) timer = setTimeout(rest, SCROLL_RESTS_MS);
    };
    const onTouch = (event: TouchEvent) => {
      fingerDown = event.touches.length > 0;
      restSoon();
    };
    const passive = { passive: true } as const;
    rest();
    window.addEventListener("scroll", restSoon, passive);
    window.addEventListener("touchstart", onTouch, passive);
    window.addEventListener("touchend", onTouch, passive);
    window.addEventListener("touchcancel", onTouch, passive);
    // "More" and "Less", in the text view: the page scrolls at once to
    // where the sheet is up, or back to where it rests. Nothing is
    // animated, so reduced motion needs no case of its own.
    sheet.putWith((up) => {
      window.scrollTo({
        top: up ? (places?.upScroll ?? 0) : 0,
        behavior: "instant",
      });
      rest();
    });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", restSoon);
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchend", onTouch);
      window.removeEventListener("touchcancel", onTouch);
      sheet.putWith(undefined);
    };
  });
  $effect(() => {
    sheet.up = places !== undefined && sheetIsUp(places, scrollAtRest);
    sheet.canGoUp = places !== undefined && places.upScroll > 0;
    // Told anew each time the page comes to rest, or the sheet's places
    // change: what in the text view reaches under the controls has moved.
    sheet.controlsEdge =
      places === undefined
        ? undefined
        : { fromTop: window.innerHeight - playerBlockSize };
  });
  // How much of the canvas's block end the sheet covers, for the 3D view.
  const covered = $derived(
    places === undefined ? undefined : sheetCovers(places, scrollAtRest),
  );
  // How much of the canvas's block start the site name's box covers, as of
  // when the page last came to rest, for the 3D view to fit Earth below it:
  // with the sheet the box scrolls away with the room over the globe, so
  // it covers nothing once the page has scrolled past it, as it has when
  // the sheet is up. The box's margin above it and a small gap below it
  // count, and its border; the skip link, shown in the same box only while
  // it has the focus, does not, so that Earth is not moved for it.
  let siteNameBlockSize = $state(0);
  const coveredByName = $derived(
    places === undefined
      ? undefined
      : `max(0px, calc(var(--space-s) + 2px + ${String(siteNameBlockSize)}px + var(--space-xs) - ${String(scrollAtRest)}px))`,
  );

  // On a wide screen the replay controls and the notice below them lie
  // over the canvas's block end: how much of it they cover, from the
  // controls' own edge to the page's end, measured, so that it holds
  // however many rows the controls or the notice take. The 3D view puts
  // the whole Earth in the middle of what is left beside the panel and
  // above the controls.
  const wideScreen = new MediaQuery("(width >= 80rem)");
  let page = $state<HTMLElement>();
  let player = $state<HTMLElement>();
  let notice = $state<HTMLElement>();
  let coveredByControls = $state<number>();
  $effect(() => {
    if (!wideScreen.current || !page || !player || !notice) {
      coveredByControls = undefined;
      return;
    }
    const whole = page;
    const controls = player;
    const measure = () => {
      coveredByControls =
        whole.getBoundingClientRect().bottom -
        controls.getBoundingClientRect().top;
    };
    // The notice's height moves the controls without resizing them.
    const sizes = new ResizeObserver(measure);
    sizes.observe(whole);
    sizes.observe(controls);
    sizes.observe(notice);
    measure();
    return () => {
      sizes.disconnect();
    };
  });
  const coveredBlockEnd = $derived(covered ?? coveredByControls);
</script>

<div
  class="page"
  bind:this={page}
  class:sheet={sheetApplies}
  style:--sheet-rest={places === undefined
    ? undefined
    : `${String(places.restHeight)}px`}
>
  <!-- The site name has a place of its own in the grid, which with the
       sheet is the room over the globe: the name scrolls away with it. -->
  <div class="site">
    <SiteHeader
      viewOffered={!onGlobe.viewUnavailable}
      bind:nameBlockSize={siteNameBlockSize}
    />
  </div>

  <!-- Mounted here once, and so kept as the pages change. It comes before
       the main content, so the skip link passes over it. -->
  <div
    class="globe"
    bind:this={globe}
    style:--view3d-covered-block-end={coveredBlockEnd === undefined
      ? undefined
      : `${String(coveredBlockEnd)}px`}
    style:--view3d-covered-block-start={coveredByName}
  >
    <ThreeDView
      trajectories={onGlobe.trajectories}
      vehicleNames={onGlobe.vehicleNames}
      missionClockSeconds={onGlobe.missionClockSeconds}
      liveClockSeconds={onGlobe.liveClockSeconds}
      previewShows={onGlobe.previewShows}
      momentOnShowMs={onGlobe.momentOnShowMs}
      nightImagery={nightImagery.on}
      dataSaver={dataSaver.on}
      vehicleModels={onGlobe.vehicleModels}
      vehicleDisplay={vehicleDisplay.display}
      losses={onGlobe.losses}
      viewCenter={onGlobe.viewCenter}
      frameCenter={onGlobe.frameCenter}
      tZeroMs={onGlobe.tZeroMs}
      missionKey={onGlobe.missionKey}
      onUnavailable={(unavailable: boolean) => {
        onGlobe.viewUnavailable = unavailable;
      }}
      onPick={(vehicleIds: readonly string[]) => {
        onGlobe.onVehiclesPicked?.(vehicleIds);
      }}
      cameraToRestore={onGlobe.cameraToRestore}
      onCameraRestored={() => {
        onGlobe.cameraToRestore = undefined;
      }}
      onCameraMoved={() => {
        onGlobe.onCameraMoved?.();
      }}
      onOutOfView={(vehicleIds: readonly string[]) => {
        onGlobe.vehiclesOutOfView = vehicleIds;
      }}
      notice={onGlobe.notice}
      bind:this={threeDView}
    />
  </div>

  <main id="main" class="surface" tabindex="-1" bind:this={main}>
    {@render children()}
  </main>

  <!-- After the page's content, which is where the controls come when
       reading, and where they sit on screen in every layout. -->
  {#if playerArea.content}
    <div
      class="player surface"
      bind:this={player}
      bind:clientHeight={playerBlockSize}
    >
      {@render playerArea.content()}
    </div>
  {/if}

  <footer class="surface" bind:this={notice}>
    <StandingLine />
  </footer>
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    /* The globe keeps most of the viewport however much text follows it. */
    grid-template-rows: minmax(60svh, 1fr) auto auto auto;
    grid-template-areas:
      "globe"
      "player"
      "panel"
      "footer";
    min-block-size: 100svh;
  }

  .globe {
    grid-area: globe;
  }

  .surface {
    background-color: var(--color-surface);
  }

  /* Over the globe's first corner. Only the name's box, with the settings'
     button in it, takes the pointer: around it the pointer reaches the
     globe. */
  .site {
    grid-area: globe;
    z-index: 1;
    align-self: start;
    justify-self: start;
    pointer-events: none;
  }

  main {
    grid-area: panel;
    padding: var(--space-m) var(--space-m) var(--space-s);
    border-block-start: 1px solid var(--color-border);
  }

  /* The focus ring would outline the whole panel when the skip link moves
     focus here. */
  main:focus {
    outline: none;
  }

  footer {
    grid-area: footer;
    padding: 0 var(--space-m) var(--space-m);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .player {
    grid-area: player;
    /* The edge the fade above the controls is placed from. */
    position: relative;
    padding: 0.25rem var(--space-s) var(--space-xs);
    border-block-start: 1px solid var(--color-border);
  }

  /* A mission on show, below the width of the wide layout. The row for the
     replay controls comes after the panel. Where there is no sheet (below),
     the globe is given a share of the screen that leaves room under it. */
  @media (width < 80rem) {
    .page:has(> .player) {
      grid-template-rows:
        minmax(10rem, calc(40svh - var(--fade)))
        auto auto auto;
      grid-template-areas:
        "globe"
        "panel"
        "player"
        "footer";
      align-content: start;
    }

    /* Room at the panel's end for the fade above the controls, so that
       the last of the content clears it when the page is scrolled to its
       end. */
    .page:has(> .player) main {
      padding-block-end: var(--fade);
    }

    /* The text view passes under the controls as the page scrolls. Over
       the last line before them it fades into the surface, so no row is
       cut through at their edge. */
    .player::before {
      content: "";
      position: absolute;
      inset-inline: 0;
      inset-block-end: 100%;
      block-size: var(--fade);
      background-image: linear-gradient(
        to bottom,
        transparent,
        var(--color-surface) 85%
      );
      pointer-events: none;
    }
  }

  /* The replay controls stay along the bottom of the screen while there is
     room for them and something else. They are about 8.5rem tall, and less
     from 40rem wide, where they need one row fewer; so they stay on a
     screen 30rem tall, or 24rem tall and that wide, such as a laptop's
     window zoomed to 200%, and take no more than about a third of it. The
     document keeps whatever takes the keyboard's focus clear of them.

     They are fixed to the screen's end, not sticky in the page's flow: a
     sticky element is always within the room the document keeps clear at
     its end, so the browser scrolled the page to bring a control there
     into view whenever one took the focus, from a tap as from the
     keyboard, and with the sheet that slid the sheet over the globe. A
     fixed one is never scrolled to. The page keeps their height at its
     end instead of a row in its grid, so the notice comes above them at
     the page's end, clear of the fade. */
  @media (width < 80rem) and (height >= 30rem),
    (40rem <= width < 80rem) and (height >= 24rem) {
    .player {
      position: fixed;
      inset-inline: 0;
      inset-block-end: 0;
      z-index: 3;
    }

    .page:has(> .player) {
      box-sizing: border-box;
      padding-block-end: var(--player-block-size, 0px);
    }

    .page:has(> .player) footer {
      padding-block-end: var(--fade);
    }

    :global(html:has(.page > .player)) {
      scroll-padding-block-end: var(--player-block-size, 0px);
    }
  }

  /* The sheet: on a screen tall enough, the globe stays put behind the
     page, from the top of the screen to the replay controls, and the page's
     content lies over its lower part. The first row of the page is empty
     room over the globe, as tall as the sheet at rest leaves (--sheet-rest
     is measured, above), so the content starts where the sheet rests and
     scrolling the page slides it up. The class is set where this media
     query holds, the replay controls are present and the 3D view can be
     shown.

     A finger on the globe turns the globe and never scrolls the page: the
     canvas takes no part in the browser's own gestures (CesiumJS sets
     touch-action: none on it), and the room over it holds nothing but the
     site name. A finger on the sheet scrolls the page. */
  @media (width < 80rem) and (height >= 40rem) {
    .page.sheet {
      --sheet-top: calc(
        100svh - var(--player-block-size, 0px) - var(--sheet-rest, 11.5rem)
      );
      grid-template-rows: var(--sheet-top) auto auto auto;
      /* How far the page is scrolled is how far the sheet has risen, and
         whether it is up (src/lib/sheet.ts), so the browser must not
         scroll the page itself to keep what is on screen in place when
         the layout changes: its scroll anchoring moved the sheet down,
         28 to 50 CSS pixels, when the window's height went from 640 to
         580 and back, through the layout with no sheet. The list of
         events scrolls within itself and has its own (TextView.svelte). */
      overflow-anchor: none;
    }

    /* As tall as the smallest the screen gets, so that a phone's browser
       bars coming and going do not resize the canvas. The sheet covers the
       canvas's block end, by as much as the layout measures once the sheet
       has come to rest (--view3d-covered-block-end, set above), and so much
       of it that the canvas's middle may lie under the sheet: the 3D view
       puts the whole Earth in the middle of the part left free, as it does
       on a wide screen. */
    .page.sheet .globe {
      position: fixed;
      inset-block-start: 0;
      inset-inline: 0;
      block-size: calc(100svh - var(--player-block-size, 0px));
      --view3d-earth-in: free-part;
    }

    /* The site name is over the globe's first corner at rest, and scrolls
       away with the room over the globe, which is its place, as the sheet
       rises: up, it is gone, and leaves the little the globe then has to
       Earth. Earth is fitted below it while it is there
       (--view3d-covered-block-start, set above). */

    /* Over the globe, under the replay controls. Its first corners are
       rounded and a short bar is drawn at its top, which say that it
       moves; the bar is no control. When the skip link or a page brings
       the content into view, it comes to where the sheet rests, not to the
       top of the screen. */
    .page.sheet main {
      position: relative;
      z-index: 1;
      padding-block-start: 0;
      border-start-start-radius: 0.875rem;
      border-start-end-radius: 0.875rem;
      scroll-margin-block-start: var(--sheet-top);
    }

    .page.sheet main::before {
      content: "";
      display: block;
      inline-size: 2.25rem;
      block-size: 0.25rem;
      margin: 0.375rem auto 0;
      border-radius: 0.125rem;
      background-color: var(--color-control-edge);
    }

    .page.sheet footer {
      position: relative;
      z-index: 1;
    }
  }

  /* Where the 3D view cannot be shown, its place holds only a message, and
     the text view is all there is to look at: the place is as tall as the
     message needs under the site name, and scrolls away with the page. */
  @media (width < 80rem) {
    .page:has(> .player):has(:global([data-view3d-unavailable])) {
      grid-template-rows: 12rem auto auto auto;
    }

    .page:has(> .player) .globe:has(:global([data-view3d-unavailable])) {
      position: static;
    }

    :global(html:has(.page > .player):has([data-view3d-unavailable])) {
      scroll-padding-block-start: 0;
    }
  }

  /* Wide enough for the panel to sit beside Earth's disc. The width is in
     rem, so zooming to 200% brings the narrow layout back. */
  @media (min-width: 80rem) {
    .page {
      grid-template-columns: auto minmax(0, 1fr) 20rem;
      grid-template-rows: auto minmax(0, 1fr) auto auto;
      grid-template-areas:
        "header . panel"
        ". . panel"
        "player player player"
        "footer footer footer";
      gap: var(--space-m);
      box-sizing: border-box;
      block-size: 100svh;
      padding: var(--space-m);
      /* Only the surfaces take the pointer; between them it reaches the
         globe. */
      pointer-events: none;
    }

    /* The panel and the page's padding take the last 21rem of the width,
       which is what the 3D view is told is covered: the length holds while
       the panel is 20rem wide and the page's padding is 1rem, so change it
       with either. The replay controls and the notice take the last rows
       of the page, and how much is measured (--view3d-covered-block-end,
       set above). The 3D view puts the whole Earth in the middle of what
       is left, beside the panel and above the controls, as it puts it in
       the middle of what the sheet leaves on a narrow screen; its disc
       spans 76% of that part's shorter side, so it touches
       neither, nor the site name's box in the first corner, until the
       camera is first moved. */
    .globe {
      position: fixed;
      inset: 0;
      pointer-events: auto;
      --view3d-covered-inline-end: calc(20rem + var(--space-m));
      --view3d-earth-in: free-part;
    }

    .surface {
      z-index: 1;
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      pointer-events: auto;
    }

    .player {
      padding: var(--space-xs) var(--space-m) var(--space-s);
    }

    .site {
      grid-area: header;
    }

    /* The panel scrolls within itself, and nothing in it reaches outside
       it: it is the containing block of what it holds, so that text kept
       for assistive technology only (.visually-hidden), which is placed
       out of the flow, is clipped with the rest. Placed against the page
       instead, such text at the end of a long text view made the whole
       document scrollable, and scrolling it slid the interface off the
       globe. */
    main {
      position: relative;
      align-self: start;
      max-block-size: 100%;
      box-sizing: border-box;
      overflow-y: auto;
      padding: var(--space-m) var(--space-m) 0;
      /* A control the keyboard brings into view at the panel's end is kept
         clear of the fade there. */
      scroll-padding-block-end: var(--fade);
    }

    /* Its end is a fade that stays at the end of what is in view, over the
       last line, and at the end of the content is the panel's own padding,
       so nothing is ever cut through at the panel's edge and nothing stays
       covered. */
    main::after {
      content: "";
      position: sticky;
      inset-block-end: 0;
      display: block;
      block-size: var(--fade);
      background-image: linear-gradient(
        to bottom,
        transparent,
        var(--color-surface) 85%
      );
      pointer-events: none;
    }

    /* Beside the credits, which the 3D view keeps at the end of the same
       row and whose width it publishes (--credits-inline-size): two
       credits, Earth's and the Moon's, are wider than the 20rem once left
       them, which clipped the second. 20rem only until the view first
       measures its credits. */
    footer {
      justify-self: start;
      max-inline-size: calc(
        100% - var(--credits-inline-size, 20rem) - var(--space-s)
      );
      box-sizing: border-box;
      padding: var(--space-xs) var(--space-s);
    }
  }
</style>
