<!--
  What the footer holds on every page: the notice that the project is not
  affiliated with the organizations whose missions it shows, then a row of
  links to the text pages. The footer's box is each layout's own; this is
  what goes inside it.

  The notice and the links share a line where both fit, and the links take
  a line of their own where they do not. Under 80rem the footer is in the
  page's flow at its end, the links always on a row of their own under the
  notice, each as tall as a finger needs. From 80rem each link is 24 CSS
  pixels tall, what WCAG 2.2 AA asks of a target, and the little that is
  more than a line of the notice is taken back out of the row, so that the
  footer's box beside the globe is no taller for the links than for the
  notice alone.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import SitePageLinks from "#lib/site/SitePageLinks.svelte";

  const t = getTranslator();
</script>

<div class="standing">
  <p>{t("site.notAffiliated")}</p>
  <nav class="site-links" aria-label={t("site.aboutThisSite")}>
    <SitePageLinks />
  </nav>
</div>

<style>
  .standing {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--space-m);
  }

  p {
    max-inline-size: var(--measure);
    margin: 0;
  }

  nav {
    flex-basis: 100%;
  }

  nav :global(ul) {
    display: flex;
    flex-wrap: wrap;
    /* Each link's own padding makes the rest of the room between two. */
    gap: 0 var(--space-xs);
    margin: 0.25rem 0 0;
    /* The first link's text lines up with the notice's. */
    margin-inline: -0.375rem;
    padding: 0;
    list-style: none;
  }

  nav :global(a) {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--control-size);
    padding-inline: 0.375rem;
  }

  /* The focus ring is drawn inside the link, so that it never lies on the
     globe or past the footer's edge. */
  nav :global(a:focus-visible) {
    outline-offset: -0.5rem;
  }

  @media (min-width: 80rem) {
    p {
      max-inline-size: none;
      text-wrap: balance;
    }

    nav {
      flex-basis: auto;
    }

    nav :global(ul) {
      gap: 0 0.25rem;
      margin-block-start: 0;
    }

    nav :global(a) {
      min-block-size: 1.5rem;
      margin-block: calc((1lh - 1.5rem) / 2);
    }

    nav :global(a:focus-visible) {
      outline-offset: -0.125rem;
    }
  }
</style>
