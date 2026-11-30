<!--
  What every page of the site shares, whichever kind it is: the styles, the
  translator, and the viewer's choices for the whole site, each kept in
  their browser, which the settings in the site name's box show.

  Below it are two kinds of page, each with a layout of its own:
  - the globe pages, the home page and the mission page, in (globe): the
    globe, with the interface around it, and the site name's box over it
    (src/lib/site/SiteHeader.svelte);
  - the text pages, such as About and the FAQ, in (text): the text alone,
    with no globe, so that no CesiumJS file is requested for them, under a
    header across the page (src/lib/site/PageHeader.svelte).
  Both have the same standing line in their footer
  (src/lib/site/StandingLine.svelte).

  It also preloads the heading typeface (src/lib/fonts/README.md), which
  every page shows in its first screen.

  In a build with analytics, it also holds the question about them
  (src/lib/analytics/AnalyticsQuestion.svelte), and once a visitor has
  allowed them, says each move within the site as a page view.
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
  import type { LayoutProps } from "./$types";

  const { data, children }: LayoutProps = $props();

  provideTranslator(() => data.language);

  // The viewer's choices for the whole site: the settings show them on
  // every page, the text view the units too, and the 3D view takes whether
  // the night side shows the night imagery, whether the data saver is on
  // and how vehicles are drawn.
  provideUnitsPreference();
  provideNightImageryChoice();
  provideDataSaverChoice();
  provideVehicleDisplayChoice();

  // The visitor's answer about analytics, which the question and the
  // privacy page's switch both give. Nothing of PostHog's is loaded until
  // it is "on".
  provideAnalyticsChoice(siteAnalytics, analyticsOffered);

  // Each move within the site, once analytics are on: the page on which they
  // start sends its own page view (src/lib/analytics/analytics.ts).
  afterNavigate((navigation) => {
    if (navigation.type !== "enter") siteAnalytics.pageView();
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
