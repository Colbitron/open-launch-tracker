<!--
  A text page: About, the FAQ, and the site's other pages of text. It shows
  no globe. The page is the document itself and scrolls as one, so the
  browser's find, reader view and printing work and a link to a part of
  it lands there: the site name's box where it is on a globe page, one
  surface for the text where the globe was, and the footer under it. The
  3D view is not mounted and no CesiumJS file is requested, on a first
  visit or after coming from a globe page; the place left brings a mission
  back as it was when the visitor returns to it.

  The way back to the missions, "Missions", is first on the surface, above
  the page's title, at every width. From 80rem, the width at which a globe
  page puts its panel beside Earth, the text pages are listed beside the
  text, under the site name's box, the page on show marked; below that the
  list is absent and the footer's row is the way between them.

  The styles of what a page puts on the surface (its title, lede, running
  text, sections and links) are in text-page.css, for every text page.
-->
<script lang="ts">
  import "./text-page.css";
  import { resolve } from "$app/paths";
  import { getTranslator } from "#lib/i18n.js";
  import SiteHeader from "#lib/site/SiteHeader.svelte";
  import SitePageLinks from "#lib/site/SitePageLinks.svelte";
  import StandingLine from "#lib/site/StandingLine.svelte";
  import type { LayoutProps } from "./$types";

  const { children }: LayoutProps = $props();

  const t = getTranslator();
</script>

<div class="text-page">
  <!-- The site name's box, and from 80rem the list of pages under it,
       which stay in the window's first corner while the text scrolls. -->
  <div class="site">
    <!-- No 3D view is shown here, so the settings offer only what belongs
         to the whole site, as where the 3D view cannot be shown. -->
    <SiteHeader viewOffered={false} />
    <nav class="pages surface site-links" aria-label={t("textPage.pages")}>
      <SitePageLinks />
    </nav>
  </div>

  <main id="main" class="surface" tabindex="-1">
    <p class="back">
      <a href={resolve("/(globe)")}>
        <!-- A chevron that points to the start, whichever side that is. -->
        <svg viewBox="0 0 8 12" aria-hidden="true" focusable="false">
          <path d="M6.5 1 1.5 6l5 5" />
        </svg>
        {t("textPage.back")}
      </a>
    </p>
    {@render children()}
  </main>

  <footer class="surface">
    <StandingLine />
  </footer>
</div>

<style>
  .text-page {
    min-block-size: 100svh;
  }

  .surface {
    background-color: var(--color-surface);
  }

  /* The site name's box is as wide as its contents, as on a globe page, at
     every width; without this it fills the row below 80rem. */
  .site {
    inline-size: fit-content;
  }

  /* The list of pages is shown from 80rem only, and below that is absent
     for assistive technology too: the footer's row carries the same links. */
  .pages {
    display: none;
  }

  main {
    padding: var(--space-m) var(--space-m) var(--space-xl);
    border-block-start: 1px solid var(--color-border);
  }

  /* The focus ring would outline the whole surface when the skip link
     moves focus here. */
  main:focus {
    outline: none;
  }

  /* The way back: a link 44 CSS pixels tall for a finger, the extra taken
     back out of the flow so that the title sits as close below its words
     as the lede sits below the title. */
  .back {
    margin-block: 0 var(--space-s);
    font-size: var(--text-m);
    line-height: 1.5;
  }

  .back a {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-block-size: var(--control-size);
    margin-block: calc((1lh - var(--control-size)) / 2);
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }

  .back a:hover {
    text-decoration-thickness: 2px;
  }

  .back svg {
    flex: none;
    inline-size: 0.5rem;
    block-size: 0.75rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The document's direction, not :dir(), which the build's CSS minifier
     rewrites into a list of languages (README, "Translation"). */
  :global([dir="rtl"]) .back svg {
    scale: -1 1;
  }

  footer {
    padding: var(--space-m);
    border-block-start: 1px solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* Everything on the surface and in the footer keeps to the reading
     measure, in the middle where the surface is wider. */
  main > :global(*),
  footer > :global(*) {
    max-inline-size: var(--measure-read);
    margin-inline: auto;
  }

  @media (min-width: 80rem) {
    .text-page {
      display: grid;
      /* The text's surface is in the middle of the window; what is left is
         shared by the two sides. */
      grid-template-columns: minmax(0, 1fr) minmax(0, 42rem) minmax(0, 1fr);
      grid-template-rows: auto auto 1fr;
      grid-template-areas:
        "site main ."
        "site footer ."
        "site . .";
      gap: var(--space-m) var(--space-l);
      box-sizing: border-box;
      padding: var(--space-m);
    }

    .surface {
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
    }

    .site {
      grid-area: site;
      position: sticky;
      inset-block-start: var(--space-m);
      align-self: start;
      justify-self: start;
      display: grid;
      gap: var(--space-m);
    }

    .pages {
      display: block;
      padding: var(--space-xs);
      font-size: var(--text-m);
    }

    .pages :global(ul) {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .pages :global(a) {
      display: flex;
      align-items: center;
      min-block-size: 2.25rem;
      padding-inline: var(--space-s);
      border-radius: 0.25rem;
    }

    .pages :global(a:focus-visible) {
      outline-offset: -0.125rem;
    }

    /* The page on show also has a fill and a bar at its start, in the
       accent. */
    .pages :global(a[aria-current="page"]) {
      box-shadow: inset 0.1875rem 0 0 var(--color-link);
      background-color: var(--color-control);
    }

    :global([dir="rtl"]) .pages :global(a[aria-current="page"]) {
      box-shadow: inset -0.1875rem 0 0 var(--color-link);
    }

    main {
      grid-area: main;
      /* The measure, 37rem, is what the padding leaves of 42rem. */
      padding: var(--space-l) var(--space-xl) 3.5rem;
      /* What a list beside the text, such as the FAQ's questions, is
         placed against. */
      position: relative;
    }

    footer {
      grid-area: footer;
      padding: var(--space-s) var(--space-xl);
    }
  }

  /* Windows high contrast drops a box-shadow, so the bar of the page on
     show is a border there, which takes the system's colors. */
  @media (forced-colors: active) {
    .pages :global(a[aria-current="page"]) {
      box-shadow: none;
      border-inline-start: 0.1875rem solid Highlight;
    }
  }
</style>
