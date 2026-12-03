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
  lines, it scrolls away with the page instead. Its height is that of its
  bar and edge: the skip link, which shows only while it has the focus,
  changes neither. How much of the window it covers while it stays is told
  to the rest of the page as --page-header-stuck-size on the root element
  (0px where it scrolls away), so that the browser scrolls a link's
  target and the keyboard's focus clear of it, and what else stays in
  view as the page scrolls, such as a table's headings, stays under it.
  Until it is measured, and without JavaScript, it stays where the window
  is wide enough for its bar to be one line, and the page keeps clear of
  that line; where the window is narrower, and the bar may wrap onto any
  number of lines, it scrolls away with the page until it is measured.
  Once it is measured, a fragment's target the browser left under it is
  brought clear, unless the reader has scrolled since
  (fragment-target.ts). The skip link, pressed plainly, moves the focus to
  the main content and brings it under the header itself.

  It has the class at-top while the page is scrolled to its top, with
  nothing under it, for a page that shows its backdrop through it there,
  as the home page shows its sky, and fades its navy in as the page
  scrolls (src/routes/+page.svelte). It is a class, so that the home
  page's stars, which are drawn again when a class changes, are kept
  clear of its words where they are then (src/lib/home/starfield.ts). The
  header itself never moves, and here its look changes at once.
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getTranslator } from "#lib/i18n.js";
  import {
    bringsTargetClear,
    browserLanding,
    fragmentId,
    isUnderHeader,
  } from "#lib/site/fragment-target.js";
  import { HEADER_PAGES } from "#lib/site/site-pages.js";

  /**
   * The largest share of the window's height the header may cover and
   * still stay at its top.
   */
  const MOST_OF_WINDOW = 0.25;

  const t = getTranslator();

  let header = $state<HTMLElement>();
  /** The bar's height, and the window's, in CSS pixels, as measured. */
  let barSize = $state<readonly ResizeObserverSize[]>();
  let windowSize = $state<readonly ResizeObserverSize[]>();
  /**
   * How tall the header is, in CSS pixels: its bar and its edge. The skip
   * link is left out: it shows only while it has the keyboard's focus, and
   * showing it must not change whether the header stays, nor what the page
   * keeps clear of.
   */
  const blockSize = $derived.by(() => {
    const bar = barSize?.[0]?.blockSize;
    if (bar === undefined || header === undefined) return undefined;
    return bar + parseFloat(getComputedStyle(header).borderBlockEndWidth);
  });
  /**
   * Whether the header stays at the top of the window, which it does until
   * both are measured. The window is measured at its smallest, with a
   * phone browser's bars shown, so that the bars coming and going as the
   * page scrolls never change it.
   */
  const stays = $derived.by(() => {
    const smallestWindow = windowSize?.[0]?.blockSize;
    if (blockSize === undefined || smallestWindow === undefined) return true;
    if (smallestWindow === 0) return true;
    return blockSize <= smallestWindow * MOST_OF_WINDOW;
  });
  /**
   * Whether the page is at its top, with nothing scrolled under the header:
   * false until the page runs, so that without JavaScript the header keeps
   * its navy as the page scrolls.
   */
  let atTop = $state(false);
  /** Whether what is left under the header has been checked. */
  let firstMeasureChecked = false;
  /**
   * Whether the reader has scrolled, or pressed a key, pointer or finger,
   * since the header mounted: where they are is then their own choice.
   */
  let readerActed = false;
  /**
   * The fragment's target, and where the browser scrolled the page to show
   * it, taken as the header mounts, while what the page keeps clear of is
   * still what the browser scrolled by.
   */
  let fragment: ReturnType<typeof fragmentTarget>;

  /** The target of the address's fragment, and where the browser landed. */
  function fragmentTarget() {
    const id = fragmentId(location.hash);
    if (id === undefined) return undefined;
    const target = document.getElementById(id);
    if (target === null) return undefined;
    const root = document.documentElement;
    const padding = parseFloat(getComputedStyle(root).scrollPaddingBlockStart);
    const margin = parseFloat(getComputedStyle(target).scrollMarginBlockStart);
    const keptClear = (Number.isNaN(padding) ? 0 : padding) + margin;
    const start = target.getBoundingClientRect().top + window.scrollY;
    const maxScroll = root.scrollHeight - root.clientHeight;
    return { target, landing: browserLanding(start, keptClear, maxScroll) };
  }

  /**
   * Once the header is first measured and stays: brings what it was left
   * covering clear of it. The browser kept clear of a guess at its height,
   * or of nothing, until then. The fragment's target, unless the reader
   * has scrolled or pressed anything since the page loaded, scrolled before
   * the scripts ran being told by the page not being where the browser
   * landed; and what has the keyboard's focus, such as a link the reader
   * reached by Tab before the scripts ran, so that it never lies hidden.
   */
  function bringClearOnce(covered: number) {
    // A header that scrolls away with the page covers nothing.
    if (covered === 0) {
      fragment = undefined;
      return;
    }
    const landed =
      fragment !== undefined &&
      Math.abs(window.scrollY - fragment.landing) <= 2;
    const target = fragment?.target;
    if (
      target !== undefined &&
      bringsTargetClear(
        target.getBoundingClientRect(),
        covered,
        readerActed || !landed,
      )
    ) {
      target.scrollIntoView();
    }
    fragment = undefined;
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      header?.contains(focused) !== true
    ) {
      const place = focused.getBoundingClientRect();
      // Not a whole region, such as main after the skip link, which no
      // scroll could show whole.
      const fits = place.height < window.innerHeight - covered;
      if (fits && isUnderHeader(place, covered)) {
        // Clear by its focus ring too (app.css) and a little more.
        const room = 8;
        window.scrollBy({
          top: Math.floor(place.top - covered - room),
          behavior: "instant",
        });
      }
    }
  }

  /**
   * Moves the focus to the page's main content and brings it to the top,
   * under the header. The skip link is in the header's flow while it has
   * the focus, so the browser, left to itself, would scroll to the content
   * with the link still shown, and the link then going would leave the
   * start of the content under the header by the link's height. Only a
   * plain press: one with a modifier key, which asks the browser for a new
   * tab or window, is the browser's. The address is left as it is.
   */
  function skipToContent(event: MouseEvent) {
    const plain =
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey;
    const main = document.getElementById("main");
    if (!plain || main === null) return;
    event.preventDefault();
    main.focus({ preventScroll: true });
    main.scrollIntoView();
  }

  $effect(() => {
    fragment = fragmentTarget();
    const acted = () => {
      readerActed = true;
    };
    const kinds = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    for (const kind of kinds) {
      window.addEventListener(kind, acted, { capture: true, passive: true });
    }
    return () => {
      for (const kind of kinds) {
        window.removeEventListener(kind, acted, { capture: true });
      }
    };
  });

  $effect(() => {
    const root = document.documentElement;
    if (blockSize === undefined) return;
    const covered = stays ? blockSize : 0;
    root.style.setProperty("--page-header-stuck-size", `${String(covered)}px`);
    if (!firstMeasureChecked) {
      firstMeasureChecked = true;
      bringClearOnce(covered);
    }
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
  class:measured={blockSize !== undefined}
  class:scrolls-away={!stays}
  class:at-top={atTop}
  bind:this={header}
>
  <a class="skip-link" href="#main" onclick={skipToContent}
    >{t("layout.skipToContent")}</a
  >
  <div class="bar" bind:borderBoxSize={barSize}>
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

  /* The browser keeps a link's target and the keyboard's focus clear of
     the header. Until the header is measured, and without JavaScript, it
     keeps clear of its bar on one line, 4rem and its edge: the script's
     measure, set on the element itself, takes the place of this one. */
  :global(:root:has(header.page-header)) {
    --page-header-stuck-size: calc(4rem + 1px);
    scroll-padding-block-start: var(--page-header-stuck-size);
  }

  /* Below 30rem the bar wraps, onto two lines or, with large text in a
     narrow window, more: no guess covers it, so until the header is
     measured, and without JavaScript, it scrolls away with the page and
     covers nothing. */
  @media (width < 30rem) {
    header:not(.measured) {
      position: relative;
    }

    :global(:root:has(header.page-header:not(.measured))) {
      --page-header-stuck-size: 0px;
    }
  }

  /* What has the focus in the header is taken, for scrolling it into
     view, to be just under the header, where the browser's padding ends,
     and so already in view. Otherwise Chrome scrolls the page to bring it
     clear of the padding, which the header itself lies in: a step up the
     page at each of its links. */
  header a {
    scroll-margin-block: calc(-1 * var(--page-header-stuck-size))
      var(--page-header-stuck-size);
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
