<!--
  The state of the mission's sources, while the mission is in its live
  window (docs/spec/live-mode.md, "Source state"): one line for each source
  the status file names, such as "SpaceX timing: OK, updated 4 sec ago"
  (source-state.ts judges it, source-state-words.ts words it).

  How long ago is counted from the page's present, the server's time, and
  never from the viewer's clock: until a response has given the server's
  time nothing is shown. It is counted again four times a second, so the
  seconds run as the present does, and a new status file changes it at
  once.

  The lines are no live region, so a screen reader is not told each second
  that passes. A change of a source's state, OK to late or late to OK, is
  said once, in a status of its own, in the words of that source's line,
  once it has stood for a little more than one read of the status file,
  so that a state the next file takes back is not said at all
  (SourceStatesAnnouncer.svelte, which the status page uses too).

  It stands after the mission, apart from the notes above its name and the
  countdown's notice under it, so on a phone it makes the sheet no taller
  at rest: it is a scroll away, at the end of the sheet.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { viewerFormatters } from "#lib/format.js";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import type { SourcesToJudge } from "#lib/mission-page/mission-notes.js";
  import SourceStatesAnnouncer from "#lib/mission-page/SourceStatesAnnouncer.svelte";
  import { judgeSources } from "#lib/source-state.js";
  import type { SourcesPresent } from "#lib/source-state.js";
  import { sourceLine } from "#lib/source-state-words.js";

  interface Props {
    sources: SourcesToJudge;
    /** The server's time, or undefined while no response has given it. */
    serverPresent: () => SourcesPresent | undefined;
  }

  const { sources, serverPresent }: Props = $props();

  const t = getTranslator();
  const id = $props.id();

  /** How often the lines are counted again, in milliseconds. */
  const COUNT_EVERY_MS = 250;

  // Formatting is for the viewer's locale, which only the browser knows.
  let formatters = $state.raw<Formatters>();
  let present = $state.raw<SourcesPresent | undefined>();
  onMount(() => {
    formatters = viewerFormatters();
    present = serverPresent();
    const timer = setInterval(() => {
      present = serverPresent();
    }, COUNT_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  });

  const judged = $derived(
    present === undefined
      ? []
      : judgeSources(sources.lastAnsweredMs, present, sources.context),
  );
</script>

{#if formatters !== undefined && judged.length > 0}
  <section class="sources" aria-labelledby="{id}-heading">
    <h2 id="{id}-heading">{t("sourceState.heading")}</h2>
    <ul>
      {#each judged as source (source.source)}
        <li class:pressing={source.state !== "ok"}>
          {sourceLine(t, formatters, source)}
        </li>
      {/each}
    </ul>
  </section>
{/if}
<SourceStatesAnnouncer {judged} presentMs={present?.presentMs} {formatters} />

<style>
  .sources {
    margin-block-start: var(--space-s);
    padding-block-start: var(--space-s);
    border-block-start: 1px solid var(--color-border);
  }

  h2 {
    margin: 0;
    font-size: var(--text-m);
    font-weight: 600;
  }

  ul {
    margin: var(--space-xs) 0 0;
    padding: 0;
    list-style: none;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    line-height: 1.4;
  }

  /* A line that wraps hangs from its source's name, so that where each
     source starts is plain on a narrow screen. */
  li {
    padding-inline-start: 1em;
    text-indent: -1em;
  }

  li + li {
    margin-block-start: 0.25rem;
  }

  /* A source that is late or not answering is in the text's own color;
     its words say which, so nothing rests on the color. */
  .pressing {
    color: var(--color-text);
  }
</style>
