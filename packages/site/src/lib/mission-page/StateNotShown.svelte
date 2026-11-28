<!--
  A mission whose current state the page cannot show yet: its status file
  carries an outcome this build cannot interpret or a loss of a vehicle
  whose trajectory runs on past it, neither of which `ShowMission` can
  express, and leaving one out would mislead (mission-from-files.ts). The page says so plainly, says which it is, and
  shows only the facts that stay true whatever the mission's state: its
  name, its lifecycle state, its launch site, its vehicles and, once it
  has lifted off, T-zero.

  No mission clock, no position, no trajectory on the globe and no event
  is shown, because those are what such an outcome changes.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { instantWords, viewerFormatters } from "#lib/format.js";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import type {
    NotYetShown,
    SafeFacts,
  } from "#lib/mission-page/mission-from-files.js";

  interface Props {
    facts: SafeFacts;
    /** What the status file carries that cannot be shown yet. */
    notYetShown: readonly NotYetShown[];
  }

  const { facts, notYetShown }: Props = $props();

  const t = getTranslator();
  const id = $props.id();

  const reasonMessage = {
    "vehicle-lost": "missionPage.notShown.vehicleLost",
    "outcome-not-understood": "missionPage.notShown.outcomeNotUnderstood",
  } as const;

  // Formatting is for the viewer's locale, which only the browser knows.
  let formatters = $state.raw<Formatters>();
  onMount(() => {
    formatters = viewerFormatters();
  });
</script>

<header class="head">
  <h1><bdi>{facts.name}</bdi></h1>
  <dl class="state">
    <div>
      <dt>{t("textView.state")}</dt>
      <dd>{t(`lifecycle.${facts.lifecycle}`)}</dd>
    </div>
  </dl>
</header>

<div class="cannot">
  <p class="plainly">{t("missionPage.notShown.intro")}</p>
  {#each notYetShown as reason (reason)}
    <p>{t(reasonMessage[reason])}</p>
  {:else}
    <p>{t("missionPage.notShown.noTZero")}</p>
  {/each}
  <p>{t("missionPage.notShown.leftOut")}</p>
</div>

<dl class="facts">
  <div>
    <dt>{t("missionPage.notShown.launchSite")}</dt>
    <dd><bdi>{facts.launchSiteName}</bdi></dd>
  </div>
  {#if facts.liftoff !== undefined}
    {@const words =
      formatters === undefined
        ? undefined
        : instantWords(formatters, facts.liftoff.ms, facts.liftoff.precision)}
    <div>
      <dt>{t("textView.tZero")}</dt>
      <dd><bdi>{words?.local}</bdi></dd>
      <dd><bdi>{words?.utc}</bdi></dd>
    </div>
  {/if}
</dl>
{#if facts.liftoff?.precision === "minute"}
  <p class="note">{t("textView.tZeroToTheMinute")}</p>
{/if}

<section aria-labelledby="{id}-vehicles">
  <h2 id="{id}-vehicles">{t("textView.vehicles")}</h2>
  <ul>
    {#each facts.vehicles as vehicle, index (index)}
      <li>
        <span class="name"><bdi>{vehicle.name}</bdi></span>
        <span class="kind"
          >{t(`missionPage.notShown.kind.${vehicle.kind}`)}</span
        >
      </li>
    {/each}
  </ul>
</section>

{#if !facts.reviewed}
  <p class="note">{t("textView.notReviewed")}</p>
{/if}

<style>
  h1,
  h2,
  p,
  dl,
  dd,
  ul {
    margin: 0;
  }

  h1 {
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  h2 {
    font-size: var(--text-m);
    font-weight: 600;
  }

  dt,
  .kind {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .state {
    margin-block-start: 0.125rem;
    font-size: var(--text-s);
    line-height: 1.3;
  }

  .state div {
    display: flex;
    gap: 0.375rem;
  }

  /* What the page cannot do, set apart and said first. */
  .cannot {
    display: grid;
    gap: var(--space-xs);
    max-inline-size: var(--measure);
    margin-block-start: var(--space-s);
    padding: var(--space-s);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    font-size: var(--text-m);
    line-height: 1.4;
  }

  .plainly {
    font-weight: 600;
  }

  .facts {
    display: grid;
    gap: var(--space-xs);
    margin-block-start: var(--space-s);
    font-size: var(--text-m);
    font-variant-numeric: tabular-nums;
  }

  section {
    margin-block-start: var(--space-s);
    padding-block-start: var(--space-s);
    border-block-start: 1px solid var(--color-border);
  }

  ul {
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 var(--space-s);
    margin-block-start: var(--space-xs);
    font-size: var(--text-m);
  }

  .note {
    margin-block-start: var(--space-s);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }
</style>
