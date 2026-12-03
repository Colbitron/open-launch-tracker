<!--
  What every page of the site shares, whichever kind it is: the styles, the
  translator, and the viewer's choices for the whole site, each kept in
  their browser, which the settings in the site name's box show.

  Below it are four kinds of page:
  - the globe page, the mission page, in (globe): the globe, with the
    interface around it, and the site name's box over it
    (src/lib/site/SiteHeader.svelte);
  - the home page, +page.svelte here, which has the text pages' header and
    footer around its first screen in space, and loads the 3D view only
    when asked (src/lib/home/HomeEarth.svelte);
  - the text pages, such as About and the FAQ, in (text): the text alone,
    with no globe, so that no CesiumJS file is requested for them, under a
    header across the page (src/lib/site/PageHeader.svelte);
  - the Missions page, in missions/, which has the text pages' header and
    footer around a table of every mission, and no globe either.
  All have the same standing line in their footer
  (src/lib/site/StandingLine.svelte).

  It also preloads the heading typeface (src/lib/fonts/README.md), which
  every page shows in its first screen.

  In a build with analytics, it also holds the question about them
  (src/lib/analytics/AnalyticsQuestion.svelte), and once a visitor has
  allowed them, says each move to another page within the site as a page
  view. A move that stays on the Missions page, which only changes the
  view the address holds, such as a filter or the order, is not one.
-->
<script lang="ts">
  import "../app.css";
  import archivoHeadings from "#lib/fonts/archivo-headings.woff2";
  import { afterNavigate } from "$app/navigation";
  import { provideAnalyticsChoice } from "#lib/analytics/analytics-choice.svelte.js";
  import AnalyticsQuestion from "#lib/analytics/AnalyticsQuestion.svelte";
  import {
    analyticsOffered,
    siteAnalytics,
  } from "#lib/analytics/site-analytics.js";
  import { provideTranslator } from "#lib/i18n.js";
  import { provideDataSaverChoice } from "#lib/data-saver-choice.svelte.js";
  import { provideNightImageryChoice } from "#lib/night-imagery-choice.svelte.js";
  import { provideVehicleDisplayChoice } from "#lib/vehicle-display-choice.svelte.js";
  import { provideUnitsPreference } from "#lib/units.svelte.js";
  import { MISSIONS_PAGE } from "#lib/site/site-pages.js";
  import type { LayoutProps } from "./$types";

  const { data, children }: LayoutProps = $props();

  provideTranslator(() => data.language);

  // The viewer's choices for the whole site: the settings on a mission's
  // page show them, the text view the units too, the home page's chart
  // follows the units, and the 3D view takes whether the night side shows
  // the night imagery, whether the data saver is on and how vehicles are
  // drawn.
  provideUnitsPreference();
  provideNightImageryChoice();
  provideDataSaverChoice();
  provideVehicleDisplayChoice();

  // The visitor's answer about analytics, which the question and the
  // privacy page's switch both give. Nothing of PostHog's is loaded until
  // it is "on".
  provideAnalyticsChoice(siteAnalytics, analyticsOffered);

  // Each move to another page within the site, once analytics are on: the
  // page on which they start sends its own page view
  // (src/lib/analytics/analytics.ts). The Missions page keeps its view in
  // its address and moves to each change of it (src/routes/missions/), so
  // that back and forward go between views; those moves stay on one page.
  afterNavigate((navigation) => {
    if (navigation.type === "enter") return;
    const missionsPage = `/${MISSIONS_PAGE.path}`;
    if (
      navigation.from?.url.pathname === missionsPage &&
      navigation.to?.url.pathname === missionsPage
    ) {
      return;
    }
    siteAnalytics.pageView();
  });
</script>

<svelte:head>
  <!-- The font is fetched as CORS, as every font is, so its preload must
       be too, or the browser fetches it twice. -->
  <link
    rel="preload"
    href={archivoHeadings}
    as="font"
    type="font/woff2"
    crossorigin="anonymous"
  />
</svelte:head>

{@render children()}

{#if analyticsOffered}
  <AnalyticsQuestion />
{/if}
