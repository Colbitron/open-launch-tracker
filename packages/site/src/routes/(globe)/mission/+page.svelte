<!--
  The mission page: one page for every mission. It takes the mission's
  identity from its address (src/lib/mission-address.ts), loads that
  mission's published files (src/lib/mission-page/), and shows the mission
  on the globe with the replay controls and the text view, through
  `ShowMission`.

  The page is prerendered once and is the same file for every mission: its
  first HTML names no mission, and says so. A viewer without JavaScript is
  told that the page needs it. Everything else happens in the browser.

  What a viewer sees, each in words from the message file:
  - while the files are read: that the mission is loading;
  - a mission that could not be loaded: what the problem is and what can
    be done (MissionProblem.svelte);
  - a mission whose files carry something that cannot be shown yet: that,
    plainly, and the facts that are safe to show (StateNotShown.svelte);
  - otherwise the mission, with the notes the files call for above it
    (MissionNotes.svelte);
  - and after either of the last two, while the mission is in its live
    window, the state of its sources (SourceStates.svelte).

  Once a visitor has allowed analytics, the page says that the mission was
  opened, by its id, once for each mission it opens
  (src/lib/analytics/analytics.ts).

  A newer trajectory file or mission file is held back while the viewer
  watches, behind the update notice (UpdateNotice.svelte,
  docs/spec/site.md, "Mission updates"): over the globe, or first in the
  panel where there is no 3D view. The page runs its countdown and says
  each of its changes once.

  A status that a screen reader hears says each of these as it happens,
  and when a load ends, well or badly, the keyboard's focus goes to the
  page's content, as the skip link would take it, unless the viewer has
  put it somewhere else meanwhile.
-->
<script lang="ts">
  import PageHead from "#lib/site/PageHead.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getAnalyticsChoice } from "#lib/analytics/analytics-choice.svelte.js";
  import { siteAnalytics } from "#lib/analytics/site-analytics.js";
  import { getTranslator } from "#lib/i18n.js";
  import { missionIdFromAddress } from "#lib/mission-address.js";
  import { getMissionOnGlobe } from "#lib/3d-view/mission-on-globe.svelte.js";
  import { createMissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
  import { createUpdateNoticeDriver } from "#lib/mission-page/update-notice.svelte.js";
  import UpdateNotice from "#lib/mission/UpdateNotice.svelte";
  import MissionNotes from "#lib/mission-page/MissionNotes.svelte";
  import MissionProblem from "#lib/mission-page/MissionProblem.svelte";
  import { problemWords } from "#lib/mission-page/problem-words.js";
  import SourceStates from "#lib/mission-page/SourceStates.svelte";
  import StateNotShown from "#lib/mission-page/StateNotShown.svelte";
  import ShowMission from "#lib/mission/ShowMission.svelte";
  import { publishedAreaRoot } from "#lib/published/area.js";

  const t = getTranslator();

  const loader = createMissionLoader(
    () => publishedAreaRoot(PUBLISHED_FILES_ADDRESS, location.origin),
    { holdUpdates: true },
  );
  const state = $derived(loader.state);

  // The mission the address names, read in the browser only: a prerendered
  // page has no query. Going back or forward to another mission's address
  // changes `page.url`, and opens that mission; opening the one already
  // open does nothing.
  $effect(() => {
    const missionId = missionIdFromAddress(page.url);
    untrack(() => {
      loader.open(missionId);
    });
  });
  onMount(() => () => {
    loader.close();
  });

  // The update notice: over the globe while the mission is on show
  // there, and otherwise first in the panel.
  const onGlobe = getMissionOnGlobe();
  const inView = $derived(
    state.phase === "loaded" &&
      state.view.show === "mission" &&
      !onGlobe.viewUnavailable,
  );
  const notice = createUpdateNoticeDriver(t, loader, () => inView);
  onMount(() => notice.start());

  // "mission opened", once a mission is loaded and analytics are on: so on
  // a first visit, once the visitor allows them over the mission.
  const analyticsChoice = getAnalyticsChoice();
  let openedSent: string | undefined;
  $effect(() => {
    if (state.phase !== "loaded" || analyticsChoice.answer !== "on") return;
    const missionId = missionIdFromAddress(page.url);
    if (missionId === undefined || missionId === openedSent) return;
    openedSent = missionId;
    siteAnalytics.send("mission opened", { mission_id: missionId });
  });

  const missionName = $derived(
    state.phase !== "loaded"
      ? undefined
      : state.view.show === "mission"
        ? state.view.mission.name
        : state.view.facts.name,
  );

  const title = $derived(
    missionName !== undefined
      ? t("missionPage.titleOf", { name: missionName })
      : state.phase === "failed"
        ? t("missionPage.titleOf", {
            name: t(problemWords(state.problem).heading),
          })
        : state.phase === "no-mission"
          ? t("missionPage.titleOf", {
              name: t(problemWords({ kind: "no-mission" }).heading),
            })
          : t("missionPage.title"),
  );

  // What a screen reader hears as the page's state changes; the update
  // notice's lines too, where no mission's log says them.
  const heardOfPage = $derived.by(() => {
    switch (state.phase) {
      case "waiting":
        return "";
      case "loading":
        return t("missionPage.loading");
      case "no-mission":
        return t(problemWords({ kind: "no-mission" }).heading);
      case "failed":
        return state.trying
          ? t("missionPage.trying")
          : state.tried
            ? t("missionPage.sameProblem")
            : t(problemWords(state.problem).heading);
      case "loaded":
        return state.view.show === "mission"
          ? t("missionPage.loaded", { name: state.view.mission.name })
          : t("missionPage.notShown.announce", {
              name: state.view.facts.name,
            });
    }
  });

  const heard = $derived(
    notice.news !== undefined &&
      state.phase === "loaded" &&
      state.view.show !== "mission"
      ? notice.news.text
      : heardOfPage,
  );

  // When a load ends, the keyboard's focus goes to the page's content, as
  // the skip link would take it, so that what has appeared is what is read
  // and reached next. It is left alone if the viewer has put it somewhere
  // outside the content meanwhile, such as on the site's name.
  $effect(() => {
    if (loader.settled === 0) return;
    void tick().then(() => {
      const main = document.getElementById("main");
      const focused = document.activeElement;
      if (main === null) return;
      if (
        focused === null ||
        focused === document.body ||
        main.contains(focused)
      ) {
        main.focus({ preventScroll: true });
      }
    });
  });
</script>

<PageHead {title} description={t("missionPage.description")} />

<!-- Always present, so that each change is read out when it is made. -->
<p class="visually-hidden" role="status">{heard}</p>

{#snippet updateNotice(inPanel: boolean)}
  <UpdateNotice
    notice={loader.update.notice}
    words={notice.words}
    secondsLeft={notice.secondsLeft}
    {inPanel}
    onNotNow={() => {
      loader.notNow();
    }}
    onShowNow={() => {
      loader.showNow();
    }}
    onHeld={notice.held}
    onFocusGone={() => {
      if (inView) onGlobe.focusView();
      else document.getElementById("main")?.focus({ preventScroll: true });
    }}
  />
{/snippet}

{#snippet updateOverGlobe()}
  {@render updateNotice(false)}
{/snippet}

{#if state.phase === "loaded"}
  {#if notice.shown && !inView}
    {@render updateNotice(true)}
  {/if}
  <MissionNotes
    notes={state.notes}
    tell={state.tell === "mission-file-behind" &&
    loader.update.notice.state === "failed"
      ? undefined
      : state.tell}
    withClock={state.view.show === "mission"}
  />
  {#if state.view.show === "mission"}
    <ShowMission
      mission={state.view.mission}
      timeSource={() => loader.presentMs()}
      updateNotice={notice.shown && inView ? updateOverGlobe : undefined}
      news={notice.news}
      onPlayer={notice.takePlayer}
    />
  {:else}
    <StateNotShown
      facts={state.view.facts}
      notYetShown={state.view.notYetShown}
    />
  {/if}
  {#if state.notes.sources !== undefined}
    <SourceStates
      sources={state.notes.sources}
      serverPresent={() => loader.serverPresent()}
    />
  {/if}
{:else if state.phase === "failed"}
  <MissionProblem
    problem={state.problem}
    trying={state.trying}
    tried={state.tried}
    onTryAgain={() => {
      loader.retry();
    }}
  />
{:else if state.phase === "no-mission"}
  <MissionProblem problem={{ kind: "no-mission" }} />
{:else}
  <h1>{t("missionPage.heading")}</h1>
  {#if state.phase === "loading"}
    <p class="loading">{t("missionPage.loading")}</p>
  {:else}
    <!-- The prerendered page: all that a browser without JavaScript shows. -->
    <noscript
      ><p class="loading">{t("missionPage.needsJavaScript")}</p></noscript
    >
  {/if}
{/if}

<p class="home"><a href={resolve("/")}>{t("missionPage.home")}</a></p>

<style>
  h1 {
    max-inline-size: var(--measure);
    margin: 0;
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
  }

  .loading {
    max-inline-size: var(--measure);
    margin-block: var(--space-xs) 0;
    font-size: var(--text-m);
  }

  .home {
    margin-block: var(--space-s) 0;
    padding-block-start: var(--space-s);
    border-block-start: 1px solid var(--color-border);
    font-size: var(--text-s);
  }
</style>
