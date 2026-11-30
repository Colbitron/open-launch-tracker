<!--
  A text page: About, the FAQ, and the site's other pages of text. It shows
  no globe. The page is the document itself and scrolls as one, so the
  browser's find, reader view and printing work and a link to a part of
  it lands there: the page's header across the top, the text on the page's
  own navy, and the footer under it. The 3D view is not mounted and no
  CesiumJS file is requested, on a first visit or after coming from a
  globe page; the place left brings a mission back as it was when the
  visitor returns to it.

  The way to the missions is the header's "Missions", at every width, so
  the text starts with the page's title. The text keeps to the reading
  measure at the start of the page's width, under the site's name.

  The styles of what a page puts in its text (its title, lede, running
  text, sections and links) are in text-page.css, for every text page.
-->
<script lang="ts">
  import "./text-page.css";
  import PageFooter from "#lib/site/PageFooter.svelte";
  import PageHeader from "#lib/site/PageHeader.svelte";
  import type { LayoutProps } from "./$types";

  const { children }: LayoutProps = $props();
</script>

<div class="text-page">
  <PageHeader />

  <main id="main" tabindex="-1">
    <!-- What a list beside the text, such as the FAQ's questions, is
         placed against. -->
    <div class="text">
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

  @media (min-width: 80rem) {
    main {
      padding-block-start: var(--space-xl);
    }
  }
</style>
