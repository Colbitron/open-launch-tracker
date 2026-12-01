<!--
  A text page: About, the FAQ, and the site's other pages of text. It shows
  no globe. The page is the document itself and scrolls as one, so the
  browser's find, reader view and printing work and a link to a part of
  it lands there: the page's header across the top, the text on the page's
  own navy, and the footer under it. The 3D view is not mounted and no
  CesiumJS file is requested, on a first visit or after coming from a
  globe page; the place left brings a mission back as it was when the
  visitor returns to it.

  The way back to the missions, "Missions", is first in the text, above
  the page's title, at every width. The text keeps to the reading measure
  at the start of the page's width, under the site's name.

  The styles of what a page puts in its text (its title, lede, running
  text, sections and links) are in text-page.css, for every text page.
-->
<script lang="ts">
  import "./text-page.css";
  import { resolve } from "$app/paths";
  import { getTranslator } from "#lib/i18n.js";
  import PageFooter from "#lib/site/PageFooter.svelte";
  import PageHeader from "#lib/site/PageHeader.svelte";
  import type { LayoutProps } from "./$types";

  const { children }: LayoutProps = $props();

  const t = getTranslator();
</script>

<div class="text-page">
  <PageHeader />

  <main id="main" tabindex="-1">
    <!-- What a list beside the text, such as the FAQ's questions, is
         placed against. -->
    <div class="text">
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
    </div>
  </main>

  <PageFooter />
</div>

<style>
  .text-page {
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
    padding: var(--space-l) var(--page-gutter) 3.5rem;
  }

  /* The focus ring would outline the whole text when the skip link moves
     focus here. */
  main:focus {
    outline: none;
  }

  /* A word longer than the line, such as an address shown in full, breaks
     rather than push the page sideways on a narrow screen or at a large
     text size. */
  .text {
    position: relative;
    max-inline-size: var(--measure-read);
    overflow-wrap: break-word;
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

  @media (min-width: 80rem) {
    main {
      padding-block-start: var(--space-xl);
    }
  }
</style>
