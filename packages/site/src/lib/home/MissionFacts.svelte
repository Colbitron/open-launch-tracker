<!--
  The lead mission's facts, in a band across the page under the first
  screen: its mission state, rocket, launch site and whether it is
  reviewed, from the mission list. An entry written before the list gave
  the last three says "Not listed yet" for each.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import MissionStateMark from "#lib/home/MissionStateMark.svelte";
  import { getTranslator } from "#lib/i18n.js";

  interface Props {
    mission: MissionListEntry;
    /**
     * Its mission state by its files, where they have been read: the
     * first screen's source, so the two never disagree. The list's if
     * omitted.
     */
    state?: MissionListEntry["lifecycleState"] | undefined;
  }

  const { mission, state }: Props = $props();

  const t = getTranslator();
  const id = $props.id();
</script>

<section class="facts" aria-labelledby="{id}-heading">
  <h2 id="{id}-heading" class="visually-hidden">
    {t("home.facts.heading", { mission: mission.name })}
  </h2>
  <dl>
    <div>
      <dt>{t("home.facts.state")}</dt>
      <dd><MissionStateMark state={state ?? mission.lifecycleState} /></dd>
    </div>
    <div>
      <dt>{t("home.facts.rocket")}</dt>
      <dd>
        {#if mission.rocket === undefined}
          <span class="not-listed">{t("missions.notListed")}</span>
        {:else}
          <bdi>{mission.rocket.name}</bdi>
        {/if}
      </dd>
    </div>
    <div>
      <dt>{t("home.facts.launchSite")}</dt>
      <dd>
        {#if mission.launchSite === undefined}
          <span class="not-listed">{t("missions.notListed")}</span>
        {:else}
          <bdi>{mission.launchSite.name}</bdi>
        {/if}
      </dd>
    </div>
    <div>
      <dt>{t("home.facts.record")}</dt>
      <dd>
        {#if mission.reviewed === undefined}
          <span class="not-listed">{t("missions.notListed")}</span>
        {:else}
          {mission.reviewed
            ? t("home.facts.reviewed")
            : t("home.facts.notReviewed")}
        {/if}
      </dd>
    </div>
  </dl>
</section>

<style>
  .facts {
    position: relative;
    border-block: 1px solid var(--color-border);
    background-color: var(--color-surface);
  }

  dl {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    margin: 0 auto;
    padding-inline: var(--page-gutter);
  }

  dl > div {
    padding: 1rem 1.5rem;
    border-inline-start: 1px solid var(--color-border);
  }

  dl > div:first-child {
    padding-inline-start: 0;
    border-inline-start: 0;
  }

  dt {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  dd {
    margin: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .not-listed {
    color: var(--color-text-muted);
    font-weight: 400;
  }

  @media (width < 62rem) {
    dl {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 1rem;
    }

    dl > div,
    dl > div:first-child {
      padding: 0.8rem 0;
      border-inline-start: 0;
      border-block-start: 1px solid var(--color-border);
    }

    dl > div:nth-child(-n + 2) {
      border-block-start: 0;
    }
  }
</style>
