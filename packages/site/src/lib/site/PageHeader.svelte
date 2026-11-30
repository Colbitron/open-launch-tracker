<!--
  The header of a page with no globe, such as Missions, About or the FAQ: a
  bar across the page with the site's name, which leads to the home page,
  the site's navigation (Missions, About, FAQ and Status, from
  src/lib/site/site-pages.ts), and
  the settings at its end. The skip link comes first, hidden until it has
  the keyboard's focus. A globe page has the site name's box instead
  (SiteHeader.svelte), which floats over the globe.

  The page on show is in the text's color with a bar under it in the link
  color, and is marked aria-current="page", so nothing rests on color
  alone. Each link is as tall as a finger needs.

  The name, the navigation and the settings are one row that wraps, in the
  order of the page, and nothing is moved out of that order: where they do
  not fit on one line, at any width or text size, what follows goes to the
  next line, so the order on screen is the order of the keyboard's focus.
  The navigation's links wrap among themselves only where the navigation
  alone is wider than a line, and it then has that line to itself.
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
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs) 2.25rem;
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    min-block-size: 4rem;
    margin-inline: auto;
    padding: var(--space-xs) var(--page-gutter);
  }

  .site-name {
    color: var(--color-text);
    font-family: var(--font-display);
    font-size: 1.0625rem;
    font-weight: 750;
    text-decoration: none;
  }

  .site-name:hover {
    text-decoration: underline;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.5rem;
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

  /* At the line's end, on whichever line it falls. */
  .settings {
    display: flex;
    margin-inline-start: auto;
  }

  /* The skip link (app.css) is shown above the bar, in the middle, when it
     has the focus. */
  .skip-link:focus {
    inline-size: fit-content;
    margin-inline: auto;
  }

  /* Less room between the items where the window is narrow, so that the
     links and the settings share a line for as long as they can. */
  @media (width < 48rem) {
    .bar {
      column-gap: var(--space-l);
    }

    ul {
      gap: 0 1.25rem;
    }
  }

  @media (width < 40rem) {
    .bar {
      column-gap: var(--space-s);
    }

    ul {
      gap: 0 0.875rem;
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
