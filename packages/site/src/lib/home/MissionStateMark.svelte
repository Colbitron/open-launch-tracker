<!--
  A mission state with its mark, as the Missions page's table draws it: a
  ring for Upcoming, a disc for Active, a dash for Ended, so that the state
  never rests on color alone. The mark is beside the word, so assistive
  technology passes over it.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import { getTranslator } from "#lib/i18n.js";

  interface Props {
    state: MissionListEntry["lifecycleState"];
  }

  const { state }: Props = $props();

  const t = getTranslator();
</script>

<span class="state state-{state}">
  <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    {#if state === "Upcoming"}
      <circle cx="5" cy="5" r="3.25" />
    {:else if state === "Active"}
      <circle cx="5" cy="5" r="4" />
    {:else}
      <path d="M1.5 5h7" />
    {/if}
  </svg>
  {t(`lifecycle.${state}`)}
</span>

<style>
  .state {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    white-space: nowrap;
  }

  svg {
    inline-size: 0.625em;
    block-size: 0.625em;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5;
  }

  .state-Active svg {
    fill: currentcolor;
  }
</style>
