<!--
  The header of a page with no globe, such as About or the FAQ: a bar across
  the page with the site's name, which leads to the home page, the site's
  navigation (About, FAQ and Status, from src/lib/site/site-pages.ts), and
  the settings at its end. The skip link comes first, hidden until it has
  the keyboard's focus. A globe page has the site name's box instead
  (SiteHeader.svelte), which floats over the globe.

  The page on show is in the text's color with a bar under it in the link
  color, and is marked aria-current="page", so nothing rests on color
  alone. Below 40rem the navigation takes a row of its own under the name
  and the settings, each link as tall as a finger needs.
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getTranslator } from "#lib/i18n.js";
  import Settings from "#lib/Settings.svelte";
  import { HEADER_PAGES } from "#lib/site/site-pages.js";

  const t = getTranslator();
</script>

<header>
  <a class="skip-link" href="#main">{t("layout.skipToContent")}</a>
  <div class="bar">
    <a class="site-name" href={resolve("/(globe)")}>{t("site.name")}</a>
    <nav aria-label={t("site.navigation")}>
      <ul>
        {#each HEADER_PAGES as sitePage (sitePage.path)}
          <li>
            <!-- While a page is prerendered resolve() gives an address
                 relative to it, so the page on show is told by its own
                 address. -->
            <a
              href={resolve(sitePage.path)}
              aria-current={page.url.pathname === `/${sitePage.path}`
                ? "page"
                : undefined}>{t(sitePage.name)}</a
            >
          </li>
        {/each}
      </ul>
    </nav>
    <!-- No 3D view is shown here, so the settings offer only what belongs
         to the whole site. -->
    <div class="settings">
      <Settings viewOffered={false} alone />
    </div>
  </div>
</header>

<style>
  header {
    border-block-end: 1px solid var(--color-border);
  }

  .bar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas: "name nav settings";
    align-items: center;
    column-gap: 2.25rem;
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    min-block-size: 4rem;
    margin-inline: auto;
    padding-inline: var(--page-gutter);
  }

  .site-name {
    grid-area: name;
    color: var(--color-text);
    font-family: var(--font-display);
    font-size: 1.0625rem;
    font-weight: 750;
    text-decoration: none;
  }

  .site-name:hover {
    text-decoration: underline;
  }

  nav {
    grid-area: nav;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* Each link is 44 CSS pixels tall, the bar under the page on show at its
     foot. */
  nav a {
    display: flex;
    align-items: center;
    min-block-size: var(--control-size);
    color: var(--color-text-muted);
    text-decoration: none;
  }

  nav a:hover {
    color: var(--color-text);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }

  nav a[aria-current="page"] {
    color: var(--color-text);
    box-shadow: inset 0 -0.125rem 0 var(--color-link);
  }

  .settings {
    grid-area: settings;
    display: flex;
  }

  /* Hidden until it receives keyboard focus, then shown above the bar, in
     the page's flow, so that it covers nothing. */
  .skip-link {
    display: block;
    inline-size: fit-content;
    margin-inline: auto;
    padding: var(--space-xs) var(--space-s);
  }

  .skip-link:not(:focus) {
    position: absolute;
    clip-path: inset(50%);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    white-space: nowrap;
  }

  /* Narrow: the name and the settings on the first row, the navigation on
     a row of its own under them. */
  @media (width < 40rem) {
    .bar {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        "name settings"
        "nav nav";
      min-block-size: 0;
      padding-block: var(--space-s) 0;
    }

    ul {
      gap: 0 1.5rem;
    }
  }

  /* Windows high contrast drops a box-shadow, so the bar under the page on
     show is a border there, which takes the system's colors. */
  @media (forced-colors: active) {
    nav a[aria-current="page"] {
      box-shadow: none;
      border-block-end: 0.125rem solid Highlight;
    }
  }
</style>
