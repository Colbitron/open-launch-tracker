<!--
  What a screen reader is told of the sources' states: a change of a
  source's state, OK to late or late to OK, said once, in a status of its
  own, in the words of that source's line, once it has stood for a little
  more than one read of the status file (`STATE_STANDS_MS`), so that a
  state the next file takes back is not said at all. A source new to the
  list, or gone from it, is no change, and nothing is said as the seconds
  run.

  The mission page's lines (SourceStates.svelte) and the status page's
  use it, and it is the only thing on either that speaks of them.
-->
<script lang="ts">
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import type { SourceJudged } from "#lib/source-state.js";
  import {
    NOTHING_HEARD,
    sourceLine,
    sourcesChanged,
  } from "#lib/source-state-words.js";

  interface Props {
    /** The sources judged now. */
    judged: readonly SourceJudged[];
    /** The present they were judged at, or undefined while it is not known. */
    presentMs: number | undefined;
    /** The viewer's formatters, or undefined before the page has mounted. */
    formatters: Formatters | undefined;
  }

  const { judged, presentMs, formatters }: Props = $props();

  const t = getTranslator();

  let said = $state("");
  let heard = NOTHING_HEARD;
  $effect(() => {
    const now = judged;
    const words = formatters;
    if (words === undefined || presentMs === undefined) return;
    const after = sourcesChanged(heard, now, presentMs);
    heard = after.heard;
    if (after.changed.length > 0) {
      said = after.changed
        .map((source) => sourceLine(t, words, source))
        .join(" ");
    }
  });
</script>

<p class="visually-hidden" role="status">{said}</p>
