<!--
  The notice that a vehicle is out of view: a short line over the globe,
  naming each vehicle that has a position and cannot be seen, behind Earth
  or outside the window, with a button that makes the first of them the
  view center. out-of-view.ts says which vehicles it names and when; the
  component showing the mission says in which order, and hands it to the
  3D view, which shows it at the end of the part of the canvas the
  interface leaves free.

  It is there only while Earth or the Moon is the view center: not with a
  vehicle as the center, nor with the Sun-Earth L2 point, where nothing hides
  anything (ShownMission.svelte, and the glossary's Out of view). The camera never moves by itself: the
  button is the viewer's own choice, made the way a vehicle's row makes
  it, and it carries the row's words. Where any vehicle it names is
  drawn about the L2 point, a second button, "Center on L2", makes L2 the
  center instead. With the Moon as the view center it is there too, as
  with Earth, and a vehicle behind the Moon is out of view
  (ShownMission.svelte); with Earth as the center, where any vehicle it
  names is drawn about the Moon, a second button, "Center on the Moon",
  makes the Moon the center, as L2's does.

  It does not take the keyboard's focus. When a vehicle comes to be named,
  the mission's log says so once, politely, which is the page's to do. Its
  buttons are the next Tab stops after the 3D view. When the notice goes
  while one of them has the focus, as when it is pressed, or the vehicle
  comes back into view, the focus goes to the 3D view, which the component
  showing the mission sees to before it takes the notice away (`onButton`,
  which hands over the notice itself), so that it is not dropped with it. Nothing about it moves or
  fades, with or without the preference for reduced motion.
-->
<script lang="ts">
  import { getTranslator, isolated } from "#lib/i18n.js";

  interface Props {
    /**
     * The names of the vehicles out of view, at least one; the button
     * makes the first the view center.
     */
    vehicles: readonly string[];
    /** The viewer asked for the first vehicle to be the view center. */
    onCenter: () => void;
    /**
     * The viewer asked for the Sun-Earth L2 point to be the view center;
     * offered only where this is given.
     */
    onCenterL2?: (() => void) | undefined;
    /**
     * The viewer asked for the Moon to be the view center; offered only
     * where this is given.
     */
    onCenterMoon?: (() => void) | undefined;
    /** Hands over the notice, whose buttons may have the focus, and undefined as it goes. */
    onButton: (notice: HTMLElement | undefined) => void;
  }

  const { vehicles, onCenter, onCenterL2, onCenterMoon, onButton }: Props =
    $props();

  const t = getTranslator();

  const centerName = $derived(
    t("textView.centerViewOn", { vehicle: isolated(vehicles[0] ?? "") }),
  );

  let notice = $state<HTMLElement>();
  $effect(() => {
    onButton(notice);
    return () => {
      onButton(undefined);
    };
  });
</script>

<div
  class="notice"
  role="note"
  aria-label={t("outOfView.name")}
  bind:this={notice}
>
  <p>
    {t("outOfView.words", {
      count: vehicles.length,
      vehicles: vehicles.map(isolated),
    })}
  </p>
  <!-- Named in full always; with one vehicle the words beside it say which,
       so it shows the row's short words. -->
  <button
    type="button"
    class="button"
    aria-label={centerName}
    onclick={onCenter}
  >
    {vehicles.length > 1 ? centerName : t("textView.centerView")}
  </button>
  {#if onCenterL2 !== undefined}
    <button
      type="button"
      class="button"
      aria-label={t("textView.centerViewOnL2")}
      onclick={onCenterL2}
    >
      {t("textView.centerOnL2")}
    </button>
  {/if}
  {#if onCenterMoon !== undefined}
    <button
      type="button"
      class="button"
      aria-label={t("textView.centerViewOnMoon")}
      onclick={onCenterMoon}
    >
      {t("textView.centerOnMoon")}
    </button>
  {/if}
</div>

<style>
  /* A surface of its own, as all text over the globe has: the look of the
     timeline's hint, the other note that lies over the globe. The words
     wrap before the button does, and the button goes under them only
     where both cannot share a line, as with several long names on a phone. */
  .notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.25rem var(--space-s);
    box-sizing: border-box;
    max-inline-size: min(100%, 30rem);
    padding: 0.25rem;
    padding-inline-start: var(--space-s);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-s);
    line-height: 1.35;
    box-shadow: 0 0.25rem 1rem rgb(0 0 0 / 0.5);
  }

  /* Where the button goes under the words, the words keep the line's
     start and the button its end. */
  p {
    flex: 1 1 auto;
    min-inline-size: 0;
    margin: 0;
  }

  /* Lower than a button of the replay controls, so that the notice takes
     little of the globe: 36 CSS pixels tall, above the 24 that WCAG 2.2 AA
     asks and the 32 of a row's own button on a phone. Its width is the
     site's for every button, never narrower than 44. */
  .button {
    flex: none;
    max-inline-size: 100%;
    min-block-size: 2.25rem;
    font-size: var(--text-s);
  }

  /* The viewer's own colors: the notice keeps its edge. */
  @media (forced-colors: active) {
    .notice {
      border-color: CanvasText;
      background-color: Canvas;
      color: CanvasText;
      box-shadow: none;
    }
  }
</style>
