<!--
  The Missions page (docs/spec/site.md, "Pages"): every mission the site
  shows, listed, searchable by name, filterable and sortable
  (src/lib/missions-page/MissionsBrowser.svelte), under the header and
  above the footer that the text pages have. Like them it is plain navy
  and shows no globe, so no CesiumJS file is requested for it. Unlike them
  it runs the width of the page, since its table needs the room.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import MissionsBrowser from "#lib/missions-page/MissionsBrowser.svelte";
  import PageFooter from "#lib/site/PageFooter.svelte";
  import PageHeader from "#lib/site/PageHeader.svelte";

  const t = getTranslator();
</script>

<svelte:head>
  <title>{t("missions.title")}</title>
  <meta name="description" content={t("missions.description")} />
</svelte:head>

<div class="page">
  <PageHeader />

  <main id="main" tabindex="-1">
    <h1>{t("missions.heading")}</h1>
    <noscript><p class="no-script">{t("missions.noScript")}</p></noscript>
    <MissionsBrowser />
  </main>

  <PageFooter />
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    min-block-size: 100svh;
  }

  main {
    flex: 1;
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding: var(--space-xl) var(--page-gutter) 4rem;
  }

  /* The focus ring would outline the whole page when the skip link moves
     focus here. */
  main:focus {
    outline: none;
  }

  h1 {
    margin: 0;
    font-size: var(--text-title);
    font-weight: 800;
    line-height: 1.1;
    letter-spacing: -0.012em;
  }

  .no-script {
    margin-block: var(--space-s) 0;
    font-size: var(--text-read);
  }

  @media (width < 40rem) {
    main {
      padding-block-start: var(--space-l);
    }
  }
</style>
