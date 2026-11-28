<!--
  The key: what the marks on the globe and the timeline mean, in the words
  the text view uses. It names the position labels the mission's
  trajectories carry, the outer ring of an approximate position, what a
  line that fades out on the globe means, where the mission has one, in a
  preview the bracketed mark the globe then gives a position, and the
  cross and the diamond of an event not flown as planned, where the mission
  has one.

  It is in the page twice and shown once: beside the replay controls on a
  wide screen, where they lie under the globe, its items in a row; and at
  the end of the text view below that width, one under another. Whoever
  renders it gives it its heading.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import type { EventToShow } from "#lib/mission/mission-to-show.js";
  import PositionMark from "#lib/mission/PositionMark.svelte";
  import type { LabelsInUse } from "#lib/mission/text-view.js";

  interface Props {
    /** Which position labels the mission's trajectories carry. */
    labels: LabelsInUse;
    /** Whether the mission is viewed in preview. */
    preview: boolean;
    events: readonly EventToShow[];
    /** Whether its items stand in a row, wrapped, from the end; one under another if not. */
    inARow: boolean;
  }

  const { labels, preview, events, inARow }: Props = $props();

  const t = getTranslator();
  // The key is in the page twice, so each needs its own gradient.
  const id = $props.id();

  const anyNotFlown = $derived(
    events.some((event) => event.flownState === "not-flown"),
  );
  const anyFlownDifferently = $derived(
    events.some((event) => event.flownState === "flown-differently"),
  );
</script>

<ul class:in-a-row={inARow}>
  {#if labels.predicted}
    <li>
      <PositionMark kind="Predicted" approximate={false} />
      {t("player.key.predicted")}
    </li>
  {/if}
  {#if labels.tracked}
    <li>
      <PositionMark kind="Tracked" approximate={false} />
      {t("player.key.tracked")}
    </li>
  {/if}
  {#if labels.approximate}
    <li>
      <PositionMark
        kind={labels.predicted ? "Predicted" : "Tracked"}
        approximate={true}
      />
      {t("player.key.approximate")}
    </li>
  {/if}
  {#if labels.fadingLines}
    <!-- On the globe a trajectory's line fades out at each end of the part
         drawn: only a trajectory's own start and end are cut off. The
         gradient is measured in the drawing's own units: measured by the
         line's box, which has no height, it would not be drawn at all. -->
    <li>
      <svg class="fading" viewBox="0 0 32 16" aria-hidden="true">
        <defs>
          <linearGradient
            id="{id}-fade"
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2="32"
            y1="0"
            y2="0"
          >
            <stop offset="0.25" stop-opacity="1" />
            <stop offset="1" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path d="M1 8h30" stroke="url(#{id}-fade)" />
      </svg>
      {t("player.key.fadingLine")}
    </li>
  {/if}
  {#if preview}
    <!-- The globe's mark for a position in preview, which it carries only
         then, beside the live position's. -->
    <li>
      <PositionMark
        kind={labels.predicted ? "Predicted" : "Tracked"}
        approximate={false}
        preview={true}
      />
      {t("player.key.preview")}
    </li>
  {/if}
  {#if anyNotFlown}
    <li>
      <svg class="cross" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 3l10 10M13 3L3 13" />
      </svg>
      {t("player.key.notFlown")}
    </li>
  {/if}
  {#if anyFlownDifferently}
    <li>
      <svg class="cross" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 2l6 6-6 6-6-6z" />
      </svg>
      {t("player.key.flownDifferently")}
    </li>
  {/if}
</ul>

<style>
  ul {
    display: grid;
    gap: 0.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ul.in-a-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0 var(--space-m);
  }

  li {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  /* A line going from full strength to nothing, as a trajectory's does on
     the globe. The gradient's stops take the text's color, and the
     system's where the viewer's own colors replace the page's. */
  .fading {
    flex: none;
    inline-size: 2rem;
    block-size: 1rem;
    fill: none;
    stroke-width: 2.5;
    stroke-linecap: round;
  }

  .fading stop {
    stop-color: var(--color-text);
  }

  @media (forced-colors: active) {
    .fading stop {
      stop-color: CanvasText;
    }
  }

  .cross {
    flex: none;
    inline-size: 1rem;
    block-size: 1rem;
    margin-inline: 0.1875rem;
    fill: none;
    stroke: var(--color-text);
    stroke-width: 2;
    stroke-linecap: round;
  }
</style>
