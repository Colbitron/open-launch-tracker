<!--
  Below the home page's first screen: what is flying now and the latest
  replays. Beside a chart of the latest reviewed replay, the Active
  missions, each with its mission clock, then the latest Ended missions,
  each with its rocket, launch site and T-zero. Each mission's name links
  to its page; no link claims how that page opens, live or in replay,
  which turns on the viewer's own place left there and on its files.
  "All missions" leads to the Missions page.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import { resolve } from "$app/paths";
  import type { Formatters } from "#lib/format.js";
  import AltitudeChart from "#lib/home/AltitudeChart.svelte";
  import type { HomeMissions } from "#lib/home/home-missions.js";
  import MissionStateMark from "#lib/home/MissionStateMark.svelte";
  import type { AltitudeLine } from "#lib/home/read-home.js";
  import { getTranslator } from "#lib/i18n.js";
  import { missionQuery } from "#lib/mission-address.js";
  import { MISSIONS_PAGE } from "#lib/site/site-pages.js";

  interface Props {
    home: HomeMissions;
    /** The showcase's lines: undefined while read, null if they cannot be. */
    chart: readonly AltitudeLine[] | null | undefined;
    /** Starts reading the showcase's lines; undefined once started, or with none. */
    readChart: (() => void) | undefined;
    presentMs: number;
    formatters: Formatters;
    /** The link's words for the Missions page, with the count. */
    allMissions: string;
  }

  const { home, chart, readChart, presentMs, formatters, allMissions }: Props =
    $props();

  // The chart's files are read once the section is within a quarter of a
  // screen of the window.
  let section = $state<HTMLElement>();
  $effect(() => {
    const start = readChart;
    if (section === undefined || start === undefined) return;
    const near = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) start();
      },
      { rootMargin: "25% 0px" },
    );
    near.observe(section);
    return () => {
      near.disconnect();
    };
  });

  const t = getTranslator();
  const id = $props.id();

  const href = (mission: MissionListEntry) =>
    resolve(`mission/${missionQuery(mission.missionId)}`);

  const rocketAndSite = (mission: MissionListEntry) =>
    mission.rocket === undefined || mission.launchSite === undefined
      ? undefined
      : t("home.feed.rocketAndSite", {
          rocket: mission.rocket.name,
          site: mission.launchSite.name,
        });
</script>

<section class="feed" aria-labelledby="{id}-heading" bind:this={section}>
  <div class="head">
    <h2 id="{id}-heading">{t("home.feed.heading")}</h2>
    <a href={resolve(MISSIONS_PAGE.path)}>{allMissions}</a>
  </div>
  <div class="columns">
    {#if home.showcase !== undefined}
      {@const showcase = home.showcase}
      <figure class="showcase">
        <h3>
          <a href={href(showcase)}><bdi>{showcase.name}</bdi></a>
          <span class="tag">{t("missions.reviewed")}</span>
        </h3>
        {#if showcase.tZeroMs !== undefined}
          {@const when = formatters.listTime(showcase.tZeroMs, presentMs)}
          <p class="about">
            {t("home.feed.showcaseWhen", {
              local: when.local,
              utc: when.utc,
              where:
                showcase.rocket === undefined ||
                showcase.launchSite === undefined
                  ? ""
                  : t("home.feed.where", {
                      rocket: showcase.rocket.name,
                      site: showcase.launchSite.name,
                    }),
            })}
          </p>
        {/if}
        {#if chart !== undefined && chart !== null}
          <AltitudeChart
            lines={chart}
            missionName={showcase.name}
            {formatters}
          />
        {:else if chart === null}
          <p class="about">{t("home.feed.noChart")}</p>
        {:else}
          <!-- Room for the chart while its files are read. -->
          <div class="chart-room"></div>
        {/if}
        <figcaption>
          {t("home.feed.chartCaption")}
          {t("home.feed.chartPredicted")}
          <a href={href(showcase)}>{t("home.openMission")}</a>
        </figcaption>
      </figure>
    {/if}
    <ul class="list">
      {#each home.active as mission (mission.missionId)}
        <li class="active">
          <a href={href(mission)}><bdi>{mission.name}</bdi></a>
          <span class="end"><MissionStateMark state="Active" /></span>
          {#if mission.tZeroMs !== undefined}
            <span class="sub"
              >{t("home.feed.activeClock", {
                clock: t("clock.fromTZero", {
                  time: formatters.missionClock(
                    (presentMs - mission.tZeroMs) / 1000,
                  ).time,
                }),
              })}</span
            >
          {/if}
        </li>
      {/each}
      {#each home.latestReplays as mission (mission.missionId)}
        {@const where = rocketAndSite(mission)}
        <li>
          <a href={href(mission)}><bdi>{mission.name}</bdi></a>
          {#if mission.tZeroMs !== undefined}
            {@const when = formatters.listTime(mission.tZeroMs, presentMs)}
            <time class="end" datetime={new Date(mission.tZeroMs).toISOString()}
              ><bdi>{when.local}</bdi></time
            >
            <span class="sub"
              >{#if where !== undefined}<bdi>{where}</bdi>{/if}</span
            >
            <bdi class="sub end">{when.utc}</bdi>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
</section>

<style>
  .feed {
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding: 3rem var(--page-gutter);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-block-end: 1.25rem;
  }

  h2 {
    margin: 0;
    font-size: 1.375rem;
    font-weight: 750;
  }

  .columns {
    display: grid;
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    gap: 3rem;
    align-items: start;
  }

  .columns > .list:only-child {
    grid-column: 1 / -1;
  }

  figure {
    margin: 0;
  }

  h3 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 750;
    line-height: 1.2;
  }

  h3 a {
    color: var(--color-text);
  }

  .tag {
    display: inline-block;
    margin-inline-start: 0.5rem;
    padding: 0 0.4rem;
    border: 1px solid var(--color-control-edge);
    border-radius: 0.25rem;
    color: var(--color-text-muted);
    font-family: var(--font-body);
    font-size: 0.75rem;
    font-weight: 400;
    line-height: 1.5;
    vertical-align: 0.15em;
  }

  .about {
    margin-block: 0.3rem 1rem;
    color: var(--color-text-muted);
  }

  .chart-room {
    block-size: 300px;
  }

  figcaption {
    margin-block-start: 0.5rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .list li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.1rem 1rem;
    padding-block: 0.8rem;
    border-block-start: 1px solid var(--color-border);
  }

  .list li:last-child {
    border-block-end: 1px solid var(--color-border);
  }

  .list li.active {
    margin-block-end: 0.5rem;
    padding: 1rem;
    border: 1px solid var(--color-border);
    border-radius: 0.5rem;
    background-color: var(--color-surface);
  }

  .list li > a {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .end {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .sub {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  @media (width < 62rem) {
    .feed {
      padding-block: 2rem;
    }

    .columns {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.5rem;
    }
  }
</style>
