<!--
  The home page (docs/spec/site.md, "Pages", Home): an informational page
  under the header every page with no globe has, its first screen in
  space. It leads with one mission, its countdown and its facts, with
  Earth beside it (src/lib/home/HomeEarth.svelte); below the first screen,
  on plain navy, what is flying now and the latest replays, and what each
  position label means.

  It is not a globe page: it has no layout of its own, and the 3D view is
  loaded only when "Show the live globe" is pressed. The mission list is
  read in the browser when the page opens and every minute while it is on
  show (src/lib/home/home-feed.ts), with the server's time from each
  answer, which the countdown runs from. The lead's own files are read by
  the mission page's loader. Until the list is read the first screen holds
  Earth alone; a list that cannot be read is said to be so.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import { onMount } from "svelte";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { resolve } from "$app/paths";
  import launchPads from "virtual:launch-pads";
  import { viewerFormatters, type Formatters } from "#lib/format.js";
  import Countdown from "#lib/home/Countdown.svelte";
  import FlyingAndReplays from "#lib/home/FlyingAndReplays.svelte";
  import HomeEarth from "#lib/home/HomeEarth.svelte";
  import { leadDisplay } from "#lib/home/lead-display.js";
  import { problemWords } from "#lib/mission-page/problem-words.js";
  import type { HomeFeed } from "#lib/home/home-feed.js";
  import MissionFacts from "#lib/home/MissionFacts.svelte";
  import PositionKey from "#lib/home/PositionKey.svelte";
  import { getTranslator } from "#lib/i18n.js";
  import { missionQuery } from "#lib/mission-address.js";
  import { publishedAreaRoot } from "#lib/published/area.js";
  import { MISSIONS_PAGE } from "#lib/site/site-pages.js";
  import PageFooter from "#lib/site/PageFooter.svelte";
  import PageHeader from "#lib/site/PageHeader.svelte";

  const t = getTranslator();

  let formatters = $state.raw<Formatters>();
  /** This computer's clock, a second at a time, once the page runs. */
  let nowMs = $state<number>();
  /**
   * What reads the page's data and when (src/lib/home/home-feed.ts), once
   * its code has arrived; `changes` counts what it has told, so that the
   * view is worked out again. The clock's tick only asks it for the view.
   */
  let feed = $state.raw<HomeFeed>();
  let changes = $state(0);

  const view = $derived.by(() => {
    // Read so that each change the feed tells works the view out again.
    if (feed === undefined || nowMs === undefined || changes < 0) {
      return undefined;
    }
    return feed.view(nowMs);
  });
  const read = $derived(view?.list);
  const presentMs = $derived(view?.presentMs ?? nowMs);
  const home = $derived(view?.home);
  const lead = $derived(
    home === undefined || home.lead.kind === "none" ? undefined : home.lead,
  );
  /**
   * What is shown of the lead: from the list, and for an Upcoming lead from
   * its status file as its mission page reads it (lead-display.ts).
   */
  const shown = $derived(
    lead === undefined ? undefined : leadDisplay(lead, view?.lead),
  );
  const leadTZeroMs = $derived(shown?.tZeroMs);
  /**
   * The present the lead is shown at: its mission page loader's, where it
   * holds the lead, as on the mission page; otherwise the list's.
   */
  const leadPresentMs = $derived(
    view?.lead !== undefined && lead?.mission.missionId === view.lead.missionId
      ? view.lead.presentMs
      : presentMs,
  );
  /** The mission page's words for what it tells of the files it holds. */
  const tellMessage = {
    reload: "missionPage.notes.reload",
    "status-gone": "missionPage.notes.statusGone",
    "may-be-out-of-date": "missionPage.notes.mayBeOutOfDate",
    "mission-file-behind": "missionPage.notes.missionFileBehind",
  } as const;
  /** The mission page's words for why a mission's state cannot be shown. */
  const notShownMessage = {
    "vehicle-lost": "missionPage.notShown.vehicleLost",
    "outcome-not-understood": "missionPage.notShown.outcomeNotUnderstood",
  } as const;

  onMount(() => {
    formatters = viewerFormatters();
    nowMs = Date.now();
    const ticking = window.setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    let made: HomeFeed | undefined;
    let left = false;
    const onVisibility = () => {
      made?.setVisible(document.visibilityState === "visible");
    };
    document.addEventListener("visibilitychange", onVisibility);
    // Loaded here, not with the page, so that the page starts without the
    // flight-model library's readers.
    Promise.all([
      import("#lib/home/home-feed.js"),
      import("#lib/home/read-home.js"),
    ]).then(
      ([{ createHomeFeed }, readers]) => {
        if (left) return;
        made = createHomeFeed({
          root: publishedAreaRoot(PUBLISHED_FILES_ADDRESS, location.origin),
          readers,
          now: () => Date.now(),
          onChange: () => {
            changes += 1;
          },
        });
        onVisibility();
        feed = made;
      },
      () => {
        // The code to read the list did not arrive: the page is as it was.
      },
    );
    return () => {
      left = true;
      window.clearInterval(ticking);
      document.removeEventListener("visibilitychange", onVisibility);
      made?.stop();
    };
  });

  const missionHref = (mission: MissionListEntry) =>
    resolve(`mission/${missionQuery(mission.missionId)}`);

  /** The next launch's pad and rocket, for its marker on Earth. */
  const marker = $derived.by(() => {
    if (lead === undefined || presentMs === undefined) return undefined;
    const { mission } = lead;
    // Before liftoff, the rocket's place is its pad: not once the lead's
    // files say it has lifted off, or ended, as its mission page has it.
    if (shown?.showsPad !== true) return undefined;
    const pad = launchPads.find(
      ({ name }) => name === mission.launchSite?.name,
    );
    if (pad === undefined || mission.rocket === undefined) return undefined;
    return {
      latitudeDeg: pad.latitudeDeg,
      longitudeDeg: pad.longitudeDeg,
      label: t("view3d.marker.predicted", { vehicles: [mission.rocket.name] }),
      hasTZero: leadTZeroMs !== undefined,
    };
  });

  const allMissions = $derived(
    home === undefined || formatters === undefined
      ? undefined
      : t("home.allMissions", {
          count: home.total,
          formatted: formatters.count(home.total),
        }),
  );
</script>

<svelte:head>
  <title>{t("site.name")}</title>
  <meta name="description" content={t("home.description")} />
</svelte:head>

<div class="page">
  <PageHeader />

  <main id="main" tabindex="-1">
    <section class="hero" aria-labelledby="lead-heading">
      <div class="words">
        {#if read === "unreadable"}
          <h1 id="lead-heading">{t("home.heading")}</h1>
          <p class="fine">{t("home.unreadable")}</p>
        {:else if read === "none" || (home !== undefined && lead === undefined)}
          <h1 id="lead-heading">{t("home.heading")}</h1>
          <p class="fine">{t("home.none")}</p>
        {:else if lead !== undefined && shown !== undefined && formatters !== undefined && presentMs !== undefined}
          {@const { mission } = lead}
          {@const kind = shown.kind}
          {@const fmt = formatters}
          <p class="lead">
            {shown.lifecycle !== undefined
              ? t(`lifecycle.${shown.lifecycle}`)
              : t(`home.lead.${kind}`)}
          </p>
          <h1 id="lead-heading"><bdi>{mission.name}</bdi></h1>
          {#if shown.note === "loading"}
            <!-- As the mission page says it while it loads: no clock. -->
            <p class="fine">{t("missionPage.loading")}</p>
          {:else if shown.problem !== undefined}
            <!-- The lead's files could not be loaded: as its mission page
                 says it, and no clock. -->
            {@const words = problemWords(shown.problem)}
            <!-- Its heading and its body apart, as the mission page sets
                 them. -->
            <p class="fine"><strong>{t(words.heading)}</strong></p>
            <p class="fine">{t(words.body)}</p>
            {#if shown.recovery?.kind === "try-again"}
              <p class="fine">{t("missionPage.triesAgain")}</p>
            {/if}
          {:else if shown.note === "not-shown"}
            <!-- As the mission page says it: no clock, and why. -->
            <p class="fine">
              <strong>{t("missionPage.notShown.intro")}</strong>
              {#each shown.notYetShown as reason (reason)}
                {t(notShownMessage[reason])}
              {:else}
                {t("missionPage.notShown.noTZero")}
              {/each}
            </p>
          {:else if kind === "ended"}
            <!-- A replay: its T-zero, below, and no clock. -->
          {:else if leadTZeroMs === undefined}
            <p class="untimed">{t("home.tZeroNotAnnounced")}</p>
          {:else}
            <Countdown
              tZeroMs={leadTZeroMs}
              heldAtSeconds={shown.heldAtSeconds}
              presentMs={leadPresentMs ?? presentMs}
              formatters={fmt}
            />
          {/if}
          {#if shown.note === "hold"}
            <p class="fine">
              <strong>{t("home.inHold")}</strong>
              {t("countdown.holdMeans")}
            </p>
          {:else if shown.note === "scrub"}
            <p class="fine">{t("home.scrubbed")}</p>
          {/if}
          {#if shown.tell !== undefined}
            <!-- As the mission page tells it of the files it holds. -->
            <p class="fine">{t(tellMessage[shown.tell])}</p>
          {/if}
          {@const shownTZeroMs = leadTZeroMs}
          {#if shownTZeroMs !== undefined}
            {@const when = fmt.listTime(shownTZeroMs, presentMs)}
            <p class="when">
              <span
                >{t("home.tZeroLabel")}
                <time datetime={new Date(shownTZeroMs).toISOString()}
                  ><bdi>{when.local}</bdi></time
                ></span
              >
              <bdi class="utc">{when.utc}</bdi>
            </p>
          {/if}
          {#if shown.lifecycle !== undefined || shown.note === "loading"}
            <!-- Its state by its files, or still loading: no hint. -->
          {:else if kind === "next" && leadTZeroMs !== undefined}
            <p class="fine">{t("home.liveOpens")}</p>
          {/if}
          <div class="actions">
            {#if shown.recovery?.kind === "try-again"}
              {@const { trying } = shown.recovery}
              <!-- As the mission page's: it keeps its place and the focus
                   while the answer is awaited. -->
              <button
                type="button"
                class="button main"
                aria-disabled={trying}
                onclick={() => {
                  if (!trying) feed?.retryLead();
                }}>{t("missionPage.tryAgain")}</button
              >
            {:else if shown.recovery?.kind === "reload"}
              <button
                type="button"
                class="button main"
                onclick={() => {
                  location.reload();
                }}>{t("missionPage.reload")}</button
              >
            {/if}
            <a
              class={shown.recovery === undefined ? "button main" : "button"}
              href={missionHref(mission)}>{t(shown.linkMessage)}</a
            >
            {#if allMissions !== undefined}
              <a class="button" href={resolve(MISSIONS_PAGE.path)}
                >{allMissions}</a
              >
            {/if}
          </div>
          {#if shown.recovery?.kind === "try-again" && (shown.recovery.trying || shown.recovery.tried)}
            <!-- How the try went, as the mission page says it. -->
            <p class="fine went" role="status">
              {shown.recovery.trying
                ? t("missionPage.trying")
                : t("missionPage.sameProblem")}
            </p>
          {/if}
        {:else}
          <!-- Until the list is read: the page's heading for assistive
               technology, and room kept for the words. -->
          <h1 id="lead-heading" class="visually-hidden">
            {t("home.heading")}
          </h1>
          <noscript><p class="fine">{t("home.noScript")}</p></noscript>
        {/if}
      </div>
      <HomeEarth {presentMs} {marker} />
    </section>

    {#if lead !== undefined && formatters !== undefined}
      <MissionFacts mission={lead.mission} state={shown?.lifecycle} />
    {/if}

    {#if home !== undefined && formatters !== undefined && presentMs !== undefined && allMissions !== undefined}
      <FlyingAndReplays
        {home}
        chart={view?.chart}
        readChart={() => feed?.wantChart()}
        {presentMs}
        {formatters}
        {allMissions}
      />
    {/if}

    <PositionKey />
  </main>

  <PageFooter />
</div>

<style>
  /* Earth's backdrop reaches up behind the header and out past the
     window's edge: the page clips it, so that nothing scrolls sideways. */
  .page {
    display: flex;
    flex-direction: column;
    min-block-size: 100svh;
    overflow: clip;
  }

  /* On a wide screen the header lies over the sky, which shows through it
     while the page is at its top, and takes the page's navy as the page
     scrolls (PageHeader.svelte), over the stars, Earth and the words. Its
     edge is there either way, unseen at the top, so nothing moves. Where
     the browser can tie an animation to the page's scroll, the navy fades
     in with the scroll itself, over its first 3rem: the room above the
     hero's words, so the header is wholly navy before any of them can
     reach it. That is the reader's own scroll, not motion, so it stays
     under reduced motion too; and it is right before the page's script
     runs, and without it. Elsewhere the header's class at-top says it,
     with a fade of 0.2 s, which reduced motion makes at once (app.css),
     from the first measure on, so that the page does not fade as it
     opens. Without JavaScript the header keeps its navy. */
  @media (width >= 62rem) {
    /* How far the fade runs, and the room above the hero's words. */
    .page {
      --header-fade: 3rem;
    }

    .page > :global(header.at-top) {
      background-color: transparent;
      border-block-end-color: transparent;
    }

    @supports not (animation-timeline: scroll()) {
      .page > :global(header.measured) {
        transition:
          background-color 0.2s ease-out,
          border-block-end-color 0.2s ease-out;
      }
    }

    @supports (animation-timeline: scroll()) {
      .page > :global(header) {
        animation: header-over-sky linear both;
        animation-timeline: scroll(root block);
        animation-range: 0 var(--header-fade);
      }
    }
  }

  @keyframes header-over-sky {
    from {
      border-block-end-color: transparent;
      background-color: transparent;
    }

    to {
      border-block-end-color: var(--color-border);
      background-color: var(--color-space);
    }
  }

  main {
    flex: 1;
  }

  main:focus {
    outline: none;
  }

  .hero {
    position: relative;
    box-sizing: border-box;
    min-block-size: 47rem;
    /* The room above the words is the header's fade (above), so the
       header is wholly navy before they can reach it. */
    padding-block: var(--header-fade) 2rem;
  }

  /* The words keep at least 0.68 of Earth's diameter from its center,
     clear of Earth and just past the gradient's near stop (.veil in
     HomeEarth.svelte): on a narrower window they wrap sooner rather than
     come nearer. The hero is
     the measure: 50% plus 24rem is Earth's center, 32rem its diameter. */
  .words {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding-inline: var(--page-gutter);
  }

  .words > :global(*) {
    max-inline-size: min(
      35rem,
      calc(
        50vw + 24rem - 32rem * 0.68 -
          max(
            var(--page-gutter),
            50vw - var(--page-width) / 2 + var(--page-gutter)
          )
      )
    );
  }

  /* On a wide screen the words' box spans the page, over Earth, while
     what is in it keeps clear of Earth (above): the box lets a pointer
     through to the live globe, so that all of Earth can be turned, and
     what is in it takes the pointer as before. */
  @media (width >= 62rem) {
    .words {
      pointer-events: none;
    }

    .words > :global(*) {
      pointer-events: auto;
    }
  }

  .lead {
    margin: 0;
    color: var(--color-text-muted);
  }

  h1 {
    margin-block: 0.4rem 0;
    font-size: clamp(1.9rem, 1.1rem + 2.4vw, 3rem);
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.012em;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }

  .when {
    display: grid;
    justify-items: start;
    gap: 0.1rem;
    margin-block: 1.25rem 0;
  }

  .utc,
  .fine {
    color: var(--color-text-muted);
  }

  .fine strong {
    color: var(--color-text);
    font-weight: 600;
  }

  /* In the countdown's place, as large as its words would be. */
  .untimed {
    margin-block: 1.25rem 0;
    color: var(--color-text-muted);
    font-family: var(--font-display);
    font-size: clamp(1.5rem, 1.2rem + 1vw, 2rem);
    font-weight: 600;
    line-height: 1.15;
  }

  .fine {
    margin-block: 0.6rem 0;
    font-size: var(--text-m);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-block-start: 1.5rem;
  }

  .actions .button {
    padding-inline: 1.15rem;
    font-size: 1rem;
    font-weight: 600;
    text-decoration: none;
  }

  /* A narrow screen: the words, then Earth's top at the foot of the first
     screen (HomeEarth.svelte), at least 3rem below the words. The header
     is on its own navy, with the sky starting under it. */
  @media (width < 62rem) {
    .hero {
      display: flex;
      flex-direction: column;
      gap: 3rem;
      min-block-size: max(34rem, 100svh - 4.5rem);
      padding-block: 1.5rem 0;
    }

    .words > :global(*) {
      max-inline-size: none;
    }
  }
</style>
