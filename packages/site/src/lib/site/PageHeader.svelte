<!--
  The header of a page with no globe, such as Missions, About or the FAQ: a
  bar across the page with the site's name, which leads to the home page,
  and the site's navigation (Missions, About, FAQ and Status, from
  src/lib/site/site-pages.ts). The skip link comes first, hidden until it
  has the keyboard's focus. A globe page has the site name's box instead
  (SiteHeader.svelte), which floats over the globe and holds the settings.
  This header has none: the units, the one choice they would offer here,
  change what a mission's page shows, and the home page's chart, which
  follows the choice made there (docs/spec/site.md, "Units and times").

  The page on show is in the text's color with a bar under it in the link
  color, and is marked aria-current="page", so nothing rests on color
  alone. Each link is as tall as a finger needs.

  The name and the navigation are one row that wraps, in the order of the
  page, and nothing is moved out of that order: where they do not fit on
  one line, at any width or text size, what follows goes to the next line,
  so the order on screen is the order of the keyboard's focus.
  The navigation's links wrap among themselves only where the navigation
  alone is wider than a line, and it then has that line to itself.

  The header stays at the top of the window while the page scrolls under
  it, on the page's navy, so that it stays readable over whatever passes
  beneath. Where it would take more than a quarter of the window's height,
  as on a short phone at a large text size where it wraps onto several
  lines, it scrolls away with the page instead. How much of the window it
  covers while it stays is told to the rest of the page as
  --page-header-stuck-size on the root element (0px where it scrolls
  away), so that the browser scrolls a link's target, the skip link's
  main and the keyboard's focus clear of it, and what else stays in view
  as the page scrolls, such as a table's headings, stays under it. Without
  JavaScript it stays, and the browser keeps clear of one line of it.

  It has the class at-top while the page is scrolled to its top, with
  nothing under it, for a page that shows its backdrop through it there,
  as the home page shows its sky. It is a class, so that the home page's
  stars, which are drawn again when a class changes, are kept clear of
  its words where they are then (src/lib/home/starfield.ts). Nothing about
  it is animated.
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getTranslator } from "#lib/i18n.js";
  import { HEADER_PAGES } from "#lib/site/site-pages.js";

  /**
   * The largest share of the window's height the header may cover and
   * still stay at its top.
   */
  const MOST_OF_WINDOW = 0.25;

  const t = getTranslator();

  /** The header's own height, and the window's, in CSS pixels, as measured. */
  let blockSize = $state<readonly ResizeObserverSize[]>();
  let windowSize = $state<readonly ResizeObserverSize[]>();
  /**
   * Whether the header stays at the top of the window, which it does until
   * both are measured. The window is measured at its smallest, with a
   * phone browser's bars shown, so that the bars coming and going as the
   * page scrolls never change it.
   */
  const stays = $derived.by(() => {
    const header = blockSize?.[0]?.blockSize;
    const smallestWindow = windowSize?.[0]?.blockSize;
    if (header === undefined || smallestWindow === undefined) return true;
    if (smallestWindow === 0) return true;
    return header <= smallestWindow * MOST_OF_WINDOW;
  });
  /** Whether the page is at its top, with nothing scrolled under the header. */
  let atTop = $state(true);

  $effect(() => {
    const root = document.documentElement;
    const header = blockSize?.[0]?.blockSize;
    if (header === undefined) return;
    root.style.setProperty(
      "--page-header-stuck-size",
      `${String(stays ? header : 0)}px`,
    );
    return () => {
      root.style.removeProperty("--page-header-stuck-size");
    };
  });

  $effect(() => {
    const onScroll = () => {
      atTop = window.scrollY <= 0;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  });
</script>

<header
  class="page-header"
  class:scrolls-away={!stays}
  class:at-top={atTop}
  bind:borderBoxSize={blockSize}
>
  <a class="skip-link" href="#main">{t("layout.skipToContent")}</a>
  <div class="bar">
    <a class="site-name" href={resolve("/")}>{t("site.name")}</a>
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
  </div>
  <!-- As tall as the window at its smallest, unseen: what the header's
       height is held against. -->
  <div
    class="window-size"
    aria-hidden="true"
    bind:borderBoxSize={windowSize}
  ></div>
</header>

<style>
  /* Over everything the page scrolls under it: the home page's words and
     Earth's controls, and a table's headings that stay in view. */
  header {
    position: sticky;
    z-index: 3;
    inset-block-start: 0;
    border-block-end: 1px solid var(--color-border);
    background-color: var(--color-space);
  }

  header.scrolls-away {
    position: relative;
  }

  /* Until the header is measured, and without JavaScript, the page keeps
     clear of one line of it, 4rem and its edge: the script's measure, set
     on the element itself, takes the place of this one. */
  :global(:root:has(header.page-header)) {
    --page-header-stuck-size: calc(4rem + 1px);
  }

  /* The browser keeps a link's target, and the keyboard's focus, clear of
     the header: but not while the focus is in the header itself, which
     the browser would otherwise scroll the page up to bring clear of
     itself, a step at each link. */
  :global(
    :root:has(header.page-header):not(:has(header.page-header:focus-within))
  ) {
    scroll-padding-block-start: var(--page-header-stuck-size);
  }

  .window-size {
    position: fixed;
    inset-block-start: 0;
    inset-inline-start: 0;
    inline-size: 0;
    block-size: 100svh;
    visibility: hidden;
    pointer-events: none;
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

  /* The skip link (app.css) is shown above the bar, in the middle, when it
     has the focus. */
  .skip-link:focus {
    inline-size: fit-content;
    margin-inline: auto;
  }

  /* Less room between the items where the window is narrow, so that the
     name and the links share a line for as long as they can. */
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
