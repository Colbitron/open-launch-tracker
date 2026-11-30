<!--
  The overview: the whole timeline drawn small, at the room's length, with
  a box around the part of it that is in view. It stands directly under a
  timeline that scrolls (Timeline.svelte), and only there: a timeline that
  fits its room shows the whole of itself already.

  It takes the place of a scrollbar, which a phone and a Mac do not keep on
  screen, and says what a scrollbar does not: where in the mission the part
  in view is. So it is the timeline again, by the same rules: the marks of
  timeline-marks.ts at this length, crosses and diamonds included; the line
  unbroken up to the live moment and dotted after it; the part behind the
  moment on show in the link color; the thumb, filled or hollow in a preview;
  and the live mark's pointer. The mission-clock times the replay controls
  write under it are those of its two ends, which are the mission's.

  A pointer scrolls the timeline with it: a press outside the box brings
  that place into view, in the middle of the box, and a drag moves the box,
  from wherever it was pressed. That is the viewer's scroll, so it stops
  the timeline following where it takes the thumb out of view or into a
  margin, as a swipe on the timeline does. It takes the pointer over 24
  CSS pixels of height, its own 20 and 2 on each side.

  It is for the eye and the pointer only. It is no Tab stop and is hidden
  from assistive technology: what it shows, the slider and the list of
  events say, and what it does, the slider's keys and "Resume following" do.
  Nothing in it is told by color alone: the part in view is an outlined
  box, and the rest keeps the timeline's shapes.
-->
<script lang="ts">
  import type { EventToShow } from "#lib/mission/mission-to-show.js";
  import type { MissionClockSpan } from "#lib/replay/clock.js";
  import type { ReplayPlayer } from "#lib/replay/player.svelte.js";
  import { readsRightToLeft } from "#lib/replay/timeline-following.svelte.js";
  import type { PartInView } from "#lib/replay/timeline-following.svelte.js";
  import { timelineMarks } from "#lib/replay/timeline-marks.js";
  import { overviewBox, startForBox } from "#lib/replay/timeline-pointer.js";
  import type { TimelineScale } from "#lib/replay/timeline-scale.js";
  import { on } from "svelte/events";

  interface Props {
    player: ReplayPlayer;
    /** The stretch of the mission clock the timeline shows. */
    span: MissionClockSpan;
    events: readonly EventToShow[];
    /** How places along the timeline map to mission-clock times. */
    scale: TimelineScale;
    /** The part of the timeline in view, and the way to scroll it. */
    inView: PartInView;
  }

  const { player, span, events, scale, inView }: Props = $props();

  // The overview's line is as long as the room.
  const marks = $derived(timelineMarks(events, span, scale, inView.roomPx));
  const place = $derived(
    player.missionSeconds === undefined
      ? undefined
      : scale.placeOf(player.missionSeconds),
  );
  const livePlace = $derived(
    player.liveSeconds === undefined
      ? undefined
      : scale.placeOf(player.liveSeconds),
  );
  /** How far along the timeline has happened: all of it, with no live moment. */
  const happened = $derived(livePlace ?? 1);
  const preview = $derived(player.viewing === "preview");

  const box = $derived(
    overviewBox(inView.start, inView.lengthPx, inView.roomPx),
  );

  /** The overview's line, which the pointer is measured along. */
  let line = $state<HTMLElement>();
  /**
   * Set while a pointer is down on the overview: how far from the box's
   * start it has hold of the box, and whether the page runs right to left,
   * read when it was pressed.
   */
  let grab:
    { pointerId: number; fromStart: number; rightToLeft: boolean } | undefined;

  /** Where a pointer is along the line, in CSS pixels from its start. */
  function alongAt(clientX: number, rightToLeft: boolean): number {
    if (line === undefined) return 0;
    const bounds = line.getBoundingClientRect();
    return rightToLeft ? bounds.right - clientX : clientX - bounds.left;
  }

  function scrollUnder(clientX: number) {
    if (grab === undefined) return;
    inView.scrollTo(
      startForBox(
        alongAt(clientX, grab.rightToLeft) - grab.fromStart,
        inView.lengthPx,
        inView.roomPx,
      ),
      grab.rightToLeft,
    );
  }

  function press(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (grab !== undefined || !event.isPrimary || event.button !== 0) return;
    if (line === undefined) return;
    // The pointer's moves come here wherever it goes, until it is let go.
    // Taken first: a pointer the browser will not let the page have, as
    // one already gone, holds nothing.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    const rightToLeft = readsRightToLeft(line);
    const at = alongAt(event.clientX, rightToLeft);
    // The box is drawn as far past each end of the part in view as the
    // timeline reaches past its line: half the width of its thumb.
    const reach = (event.currentTarget.clientWidth - line.clientWidth) / 2;
    const onBox = at >= box.start - reach && at <= box.start + box.size + reach;
    // On the box, the pointer takes hold of it where it is. Anywhere else
    // the place pressed is brought into view, in the middle of the box.
    grab = {
      pointerId: event.pointerId,
      fromStart: onBox ? at - box.start : box.size / 2,
      rightToLeft,
    };
    inView.hold(true);
    if (!onBox) scrollUnder(event.clientX);
  }

  function move(event: PointerEvent) {
    if (grab?.pointerId === event.pointerId) scrollUnder(event.clientX);
  }

  function letGo() {
    if (grab === undefined) return;
    grab = undefined;
    inView.hold(false);
  }

  $effect(() => letGo);

  /** The overview's element. */
  let overview = $state<HTMLElement>();
  // The press takes the keyboard's focus from nothing, and selects nothing.
  // This listener is put on the element itself, where the others are the
  // page's: a browser gives a finger's touch to the nearest thing it finds
  // listening for a press, and with none here gave a touch on the overview
  // to the scale's list under it.
  $effect(() => {
    if (overview === undefined) return;
    return on(overview, "mousedown", (event) => {
      event.preventDefault();
    });
  });
</script>

<!-- For the eye and the pointer: see above. -->
<div
  class="overview"
  aria-hidden="true"
  bind:this={overview}
  onpointerdown={press}
  onpointermove={move}
  onpointerup={letGo}
  onpointercancel={letGo}
  onlostpointercapture={letGo}
>
  <div class="line-box" bind:this={line}>
    {#if place !== undefined}
      <div class="line" style:inline-size="{happened * 100}%"></div>
      {#if happened < 1}
        <div class="beyond" style:inset-inline-start="{happened * 100}%"></div>
      {/if}
      <div
        class="flown"
        style:inline-size="{Math.min(place, happened) * 100}%"
      ></div>
      {#if place > happened}
        <div
          class="beyond looked"
          style:inset-inline-start="{happened * 100}%"
          style:inset-inline-end="{(1 - place) * 100}%"
        ></div>
      {/if}
      {#each marks as mark (mark.seconds)}
        <span
          class="mark"
          class:run={mark.endPlace > mark.place}
          style:inset-inline-start="{mark.place * 100}%"
          style:inline-size="{(mark.endPlace - mark.place) * 100}%"
        >
          {#if mark.state === "not-flown"}
            <svg class="shape" viewBox="0 0 16 16">
              <path class="casing" d="M3 3l10 10M13 3L3 13" />
              <path d="M3 3l10 10M13 3L3 13" />
            </svg>
          {:else if mark.state === "flown-differently"}
            <svg class="shape" viewBox="0 0 16 16">
              <path class="casing" d="M8 2.5l5.5 5.5-5.5 5.5L2.5 8z" />
              <path d="M8 2.5l5.5 5.5-5.5 5.5L2.5 8z" />
            </svg>
          {/if}
        </span>
      {/each}
      <span
        class="thumb"
        class:preview
        style:inset-inline-start="{place * 100}%"
      ></span>
      {#if livePlace !== undefined}
        <span class="live" style:inset-inline-start="{livePlace * 100}%"></span>
      {/if}
    {:else}
      <div class="line whole"></div>
    {/if}
    <!-- The part in view. -->
    <span
      class="box"
      style:inset-inline-start="calc({(box.start / inView.roomPx) * 100}% -
      var(--thumb) / 2)"
      style:inline-size="calc({(box.size / inView.roomPx) * 100}% +
      var(--thumb))"
    ></span>
  </div>
</div>

<style>
  .overview {
    /* As the timeline's: its line starts and ends this far inside it. */
    --thumb: 1rem;
    position: relative;
    block-size: 1.25rem;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
    /* A sideways drag moves the box; an up-and-down one still scrolls the
       page. */
    touch-action: pan-y;
  }

  /* It takes the pointer a little above and below what is drawn: 24 CSS
     pixels in all. */
  .overview::before {
    content: "";
    position: absolute;
    inset: -0.125rem 0;
  }

  .line-box {
    position: absolute;
    inset-block: 0;
    inset-inline: calc(var(--thumb) / 2);
    pointer-events: none;
  }

  .line,
  .beyond,
  .flown {
    position: absolute;
    inset-block-start: calc(50% - 0.0625rem);
    inset-inline-start: 0;
    block-size: 0.125rem;
    border-radius: 0.0625rem;
  }

  .line {
    background-color: var(--color-control-edge);
  }

  .line.whole {
    inline-size: 100%;
  }

  /* After the live moment, which has not happened: dotted. */
  .beyond {
    inset-inline-end: 0;
    box-sizing: border-box;
    border-block-start: 0.125rem dotted var(--color-control-edge);
    border-radius: 0;
  }

  .beyond.looked {
    border-block-start-color: var(--color-link);
    background-color: var(--color-surface);
  }

  .flown {
    background-color: var(--color-link);
  }

  /* A mark and the thumb are boxes of no width at their place, with what
     is drawn centered on them, as on the timeline. */
  .mark,
  .thumb,
  .live {
    position: absolute;
    inset-block: 0;
    display: grid;
    place-content: center;
    inline-size: 0;
  }

  .mark:not(:has(.shape))::before {
    content: "";
    grid-area: 1 / 1;
    inline-size: 0.0625rem;
    block-size: 0.5rem;
    background-color: var(--color-text);
  }

  .mark.run::before {
    grid-area: auto;
    position: absolute;
    inset-block-start: calc(50% - 0.25rem);
    inset-inline: -0.03125rem;
    inline-size: auto;
  }

  .mark:has(.shape) {
    z-index: 1;
  }

  .shape {
    grid-area: 1 / 1;
    inline-size: 0.5625rem;
    block-size: 0.5625rem;
    fill: none;
    stroke: var(--color-text);
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .shape .casing {
    stroke: var(--color-surface);
    stroke-width: 5;
  }

  .thumb::before {
    content: "";
    box-sizing: border-box;
    inline-size: 0.3125rem;
    block-size: 0.75rem;
    border-radius: 0.15625rem;
    background-color: var(--color-text);
    box-shadow: 0 0 0 0.09375rem var(--color-surface);
  }

  /* Hollow in a preview, as on the timeline. */
  .thumb.preview::before {
    inline-size: 0.4375rem;
    border: 0.09375rem solid var(--color-text);
    background-color: var(--color-surface);
  }

  /* The live moment: the pointer alone, from the top down to the line. */
  .live {
    align-content: start;
    padding-block-start: 0.0625rem;
  }

  .live::before {
    content: "";
    inline-size: 0;
    block-size: 0;
    border-inline: 0.25rem solid transparent;
    border-block-start: 0.3125rem solid var(--color-link);
  }

  /* The part in view: an outline, in the text's color. */
  .box {
    position: absolute;
    inset-block: 0.0625rem;
    box-sizing: border-box;
    border: 0.09375rem solid var(--color-text);
    border-radius: 0.3125rem;
  }

  /* The viewer's own colors replace the page's, as on the timeline. */
  @media (forced-colors: active) {
    .line,
    .flown,
    .mark::before,
    .shape,
    .thumb::before,
    .live::before {
      forced-color-adjust: none;
    }

    .line {
      background-color: GrayText;
    }

    .beyond {
      border-block-start-color: GrayText;
    }

    .beyond.looked {
      border-block-start-color: Highlight;
      background-color: Canvas;
    }

    .flown {
      background-color: Highlight;
    }

    .mark:not(:has(.shape))::before {
      background-color: CanvasText;
    }

    .shape {
      stroke: CanvasText;
    }

    .shape .casing {
      stroke: Canvas;
    }

    .thumb::before {
      background-color: CanvasText;
      box-shadow: 0 0 0 0.09375rem Canvas;
    }

    .thumb.preview::before {
      border-color: CanvasText;
      background-color: Canvas;
    }

    .live::before {
      border-block-start-color: Highlight;
    }

    .box {
      border-color: CanvasText;
    }
  }
</style>
