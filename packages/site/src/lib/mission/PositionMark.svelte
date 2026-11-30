<!--
  The mark that says how a position is known, in the shapes the 3D view
  draws beside a vehicle (src/lib/3d-view/marker-images.ts): a ring for
  Predicted, a filled disc for Tracked, and a second, outer ring around
  either when the position is approximate. A position in preview, where
  the plan puts a vehicle at a moment that has not happened, has the same
  shapes in the text's color, between four corner brackets. It is always
  beside the same thing in words, so assistive technology passes over it.
-->
<script lang="ts">
  interface Props {
    kind: "Predicted" | "Tracked";
    approximate: boolean;
    /** Whether the position is one in preview; false if omitted. */
    preview?: boolean;
  }

  const { kind, approximate, preview = false }: Props = $props();
</script>

<svg class:preview viewBox="-14 -14 28 28" aria-hidden="true" focusable="false">
  {#if preview}
    <path
      class="brackets"
      d="M-12.5-7.5v-5h5M7.5-12.5h5v5M12.5 7.5v5h-5M-7.5 12.5h-5v-5"
    />
  {/if}
  {#if approximate}<circle class="outer" r="11" />{/if}
  <circle class="disc" r="6" />
  {#if kind === "Predicted"}<circle class="hole" r="3" />{/if}
</svg>

<style>
  svg {
    flex: none;
    inline-size: 1.375rem;
    block-size: 1.375rem;
    vertical-align: middle;
  }

  /* In the marker color, as the globe draws a marker, and not the link
     color, so that the mark is never taken for a link. */
  .outer {
    fill: none;
    stroke: var(--color-marker);
    stroke-width: 1.5;
  }

  .disc {
    fill: var(--color-marker);
  }

  .hole {
    fill: var(--color-surface);
  }

  .brackets {
    fill: none;
    stroke: var(--color-text);
    stroke-width: 1.5;
  }

  .preview .outer {
    stroke: var(--color-text);
  }

  .preview .disc {
    fill: var(--color-text);
  }

  /* Where the viewer's own colors replace the page's, the shapes keep
     their meaning in the text's color. */
  @media (forced-colors: active) {
    .outer,
    .brackets {
      stroke: CanvasText;
    }

    .disc {
      fill: CanvasText;
    }

    .hole {
      fill: Canvas;
    }
  }
</style>
