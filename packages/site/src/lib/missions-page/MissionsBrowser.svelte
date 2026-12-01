<!--
  The Missions page's list (docs/spec/site.md, "Pages"): every mission in
  the published mission list, in a table that can be searched by name,
  filtered and sorted. On a wide screen the filters are a column beside the
  table; on a narrow one they are in a sheet, "Filter and sort", opened by
  a button above the table, a modal dialog with the order in it too.

  The view, its filters, order and the name searched for, is kept in the
  page's address (missions-view.ts), so a view is a link to share, and back
  and forward go between views: each change of a filter or of the order is
  a step in the browser's history. The name searched for is written there
  a moment after typing stops, the first change as a step of its own, the
  rest in its place, so going back leaves the search rather than taking
  it back a letter at a time; a day being typed into a date field likewise
  replaces its own step until the field is left. Any navigation cancels a
  name not yet written, so nothing is ever written into a step reached by
  back or forward. Each change is a navigation within the page, which the
  site does not count as a page view (src/routes/+layout.svelte).

  The navigations keep the scroll and the focus where they are, so the
  page itself remembers how far each view was scrolled and gives it back
  on going back or forward to it.

  The number of missions shown is announced from the view in the address,
  so it is said once a search settles, not at each letter; the table
  follows each letter.

  The list is read in the browser when the page opens, as the home page
  reads it (src/lib/home/read-mission-list.ts): one file, never a mission's
  own. Until it is read nothing is shown below the title. Coming back to
  the page within the site shows the list read last at once, so the browser
  can scroll back to the row that was left, and reads it again behind it.
-->
<script lang="ts" module>
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";

  /** The list read last, kept while the site is open in this tab. */
  let lastRead: readonly MissionListEntry[] | undefined;

  /**
   * How far each step of the page's history was scrolled, for going back
   * and forward to it, kept while the site is open in this tab: the
   * navigations within the page leave the scroll alone, so SvelteKit does
   * not give it back itself. A step the page made is known by the name it
   * gave it (`page.state.missionsStep`); any other, such as the one the
   * visitor arrived on, by its address.
   */
  const scrolled: Record<string, number> = {};
  /** How many steps the page has made, to name each one. */
  let steps = 0;
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { browser } from "$app/env";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { afterNavigate, beforeNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { viewerFormatters } from "#lib/format.js";
  import {
    getTranslator,
    isolated,
    withoutDirectionControls,
  } from "#lib/i18n.js";
  import MissionFilters from "#lib/missions-page/MissionFilters.svelte";
  import MissionsTable from "#lib/missions-page/MissionsTable.svelte";
  import {
    countShown,
    filtersFor,
    missionsShown,
  } from "#lib/missions-page/missions-table.js";
  import {
    cappedSearch,
    DEFAULT_VIEW,
    MAX_SEARCH_LENGTH,
    firstOrder,
    isFiltered,
    localDayStartMs,
    queryForView,
    tZeroRange,
    viewFromQuery,
    withoutFilters,
    type MissionsView,
    type SortColumn,
    type SortOrder,
  } from "#lib/missions-page/missions-view.js";
  import { publishedAreaRoot } from "#lib/published/area.js";

  const t = getTranslator();
  const id = $props.id();

  // Formatted in the browser alone: the page is prerendered, and the list
  // is drawn only once it has been read there.
  const fmt = browser ? viewerFormatters() : undefined;
  const compareNames = browser
    ? new Intl.Collator(undefined, { numeric: true }).compare
    : undefined;
  const presentMs = browser ? Date.now() : 0;

  let missions = $state.raw<readonly MissionListEntry[] | undefined>(lastRead);
  let unreadable = $state(false);
  let noneListed = $state(false);

  onMount(() => {
    const givenUp = new AbortController();
    const root = publishedAreaRoot(PUBLISHED_FILES_ADDRESS, location.origin);
    // Loaded here, not with the page, so that the page starts without the
    // flight-model library's readers.
    import("#lib/home/read-mission-list.js")
      .then(({ readMissionList }) => readMissionList(root, givenUp.signal))
      .then(
        (read) => {
          if (read === "none") noneListed = true;
          else if (read === "unreadable") unreadable = missions === undefined;
          else missions = lastRead = read;
        },
        () => {
          // Given up, because the viewer has left the page, or the code
          // to read the list did not arrive: the page is as it was.
        },
      );
    return () => {
      givenUp.abort();
      clearTimeout(searchTimer);
    };
  });

  // The view in the address. A prerendered page has no query, so it is
  // read in the browser alone.
  const addressed = $derived(
    browser ? viewFromQuery(page.url.searchParams) : DEFAULT_VIEW,
  );

  // The name in the search field leads the address by a moment, so the
  // table follows each letter as it is typed.
  let searchText = $state(untrack(() => addressed.search));
  /** The name last put in the address, or read from it. */
  let searchInAddress = untrack(() => addressed.search);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let searchField = $state<HTMLInputElement>();
  /** How long after the last letter typed the name goes in the address. */
  const SEARCH_SETTLES_MS = 400;

  /** The name of the step on show, whose address is `href`. */
  function stepKey(href: string): string {
    return page.state.missionsStep ?? `address:${href}`;
  }

  beforeNavigate((navigation) => {
    // A name not yet in the address is dropped by any navigation, so that
    // it is never written into the step that navigation reaches.
    clearTimeout(searchTimer);
    if (navigation.from !== null) {
      scrolled[stepKey(navigation.from.url.href)] = window.scrollY;
    }
  });

  afterNavigate((navigation) => {
    if (navigation.type === "goto" || navigation.type === "enter") return;
    // Back, forward, or a link to the page: the name is the address's.
    const search = viewFromQuery(page.url.searchParams).search;
    searchInAddress = search;
    searchText = search;
    if (navigation.type !== "popstate") return;
    const top = scrolled[stepKey(page.url.href)];
    if (top !== undefined) window.scrollTo({ top, behavior: "instant" });
  });

  const view = $derived<MissionsView>({ ...addressed, search: searchText });

  /** Puts a view in the address, as a step in the history unless `replace`. */
  async function show(next: MissionsView, replace = false): Promise<void> {
    clearTimeout(searchTimer);
    searchInAddress = cappedSearch(next.search);
    const query = queryForView(
      next,
      new URLSearchParams(location.search),
    ).toString();
    const search = query === "" ? "" : (`?${query}` as const);
    if (search === location.search) return;
    // Not reset: the scroll and the focus stay where they are.
    await goto(resolve(`missions/${search}`), {
      replace,
      reset: false,
      state: { missionsStep: `${String(Date.now())}-${String((steps += 1))}` },
    });
  }

  /**
   * Puts the name typed in the address now, if it is not there yet: a
   * step of its own when the address held no name, in its place when it
   * held one.
   */
  async function showSearch(): Promise<void> {
    if (searchText === searchInAddress) return;
    await show(view, searchInAddress.trim() !== "");
  }

  function typed(): void {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void showSearch();
    }, SEARCH_SETTLES_MS);
  }

  function sortBy(column: SortColumn): void {
    const order: SortOrder =
      view.sort === column
        ? view.order === "ascending"
          ? "descending"
          : "ascending"
        : firstOrder(column);
    void show({ ...view, sort: column, order });
  }

  function clearFilters(): void {
    searchText = "";
    void show(withoutFilters(view));
  }

  const range = $derived(tZeroRange(view, localDayStartMs));
  /** How many missions the view in the address shows: the number announced. */
  const settledCount = $derived(
    missions === undefined
      ? 0
      : countShown(missions, addressed, tZeroRange(addressed, localDayStartMs)),
  );
  const settledFiltered = $derived(isFiltered(addressed));
  const shown = $derived(
    missions === undefined || compareNames === undefined
      ? undefined
      : missionsShown(missions, view, range, compareNames),
  );
  const filters = $derived(
    missions === undefined || compareNames === undefined
      ? undefined
      : filtersFor(missions, view, range, compareNames),
  );
  /** How many missions are in each state, in the whole list. */
  const inState = $derived.by(() => {
    const counts = { Upcoming: 0, Active: 0, Ended: 0 };
    for (const { lifecycleState } of missions ?? [])
      counts[lifecycleState] += 1;
    return counts;
  });
  const anyNotListed = $derived(
    shown?.groups.some((group) =>
      group.missions.some(({ rocket }) => rocket === undefined),
    ) ?? false,
  );
  const filtered = $derived(isFiltered(view));

  // The link to the view: whether it was copied, said until the view
  // changes.
  let copyAttempt = $state<{
    readonly href: string;
    readonly outcome: "copied" | "notCopied";
  }>();
  const copied = $derived(
    copyAttempt?.href === page.url.href ? copyAttempt.outcome : undefined,
  );

  async function copyLink(): Promise<void> {
    await showSearch();
    try {
      await navigator.clipboard.writeText(location.href);
      copyAttempt = { href: page.url.href, outcome: "copied" };
    } catch {
      copyAttempt = { href: page.url.href, outcome: "notCopied" };
    }
  }

  // The sheet, on a narrow screen. Widening the window past the narrow
  // layout closes it, as the filters are then beside the table.
  let sheet = $state<HTMLDialogElement>();
  /** Whether the narrow layout is on show, with the table's headings hidden. */
  let narrow = $state(false);
  onMount(() => {
    const wide = matchMedia("(width >= 62rem)");
    narrow = !wide.matches;
    const close = () => {
      narrow = !wide.matches;
      if (wide.matches) sheet?.close();
    };
    wide.addEventListener("change", close);
    return () => {
      wide.removeEventListener("change", close);
    };
  });

  const sortChoices = [
    ["t-zero", "descending"],
    ["t-zero", "ascending"],
    ["mission", "ascending"],
    ["mission", "descending"],
    ["rocket", "ascending"],
    ["rocket", "descending"],
    ["launch-site", "ascending"],
    ["launch-site", "descending"],
  ] as const;
</script>

{#if missions !== undefined && shown !== undefined && filters !== undefined && fmt !== undefined}
  <p class="summary">
    {t("missions.summary", {
      upcoming: fmt.count(inState.Upcoming),
      active: fmt.count(inState.Active),
      ended: fmt.count(inState.Ended),
    })}
  </p>

  <div class="layout">
    <section class="side" aria-labelledby="{id}-filters">
      <h2 id="{id}-filters" class="visually-hidden">
        {t("missions.filters")}
      </h2>
      <MissionFilters
        {filters}
        {view}
        {fmt}
        onchange={(next: MissionsView, replace?: boolean) => {
          void show(next, replace);
        }}
      />
    </section>

    <div class="list">
      <div class="tools">
        <div class="search">
          <label for="{id}-search">{t("missions.search")}</label>
          <div class="field">
            <svg class="glass" viewBox="0 0 20 20" aria-hidden="true">
              <path
                d="M8.5 3a5.5 5.5 0 0 1 4.4 8.8l3.6 3.6-1.1 1.1-3.6-3.6A5.5 5.5 0 1 1 8.5 3zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"
              />
            </svg>
            <input
              id="{id}-search"
              type="search"
              autocomplete="off"
              spellcheck="false"
              enterkeyhint="search"
              maxlength={MAX_SEARCH_LENGTH}
              bind:value={searchText}
              bind:this={searchField}
              oninput={() => {
                // A name pasted in may be longer than the field takes.
                const capped = cappedSearch(searchText);
                if (capped !== searchText) searchText = capped;
                typed();
              }}
              onkeydown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void showSearch();
                }
                // Only some browsers empty a search field on Escape.
                if (event.key === "Escape" && searchText !== "") {
                  event.preventDefault();
                  searchText = "";
                  void show(view, true);
                }
              }}
            />
            {#if searchText !== ""}
              <button
                type="button"
                class="clear"
                aria-label={t("missions.searchClear")}
                onclick={() => {
                  searchText = "";
                  void show(view, true);
                  searchField?.focus();
                }}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    d="M5.3 4.2 10 8.9l4.7-4.7 1.1 1.1L11.1 10l4.7 4.7-1.1 1.1L10 11.1l-4.7 4.7-1.1-1.1L8.9 10 4.2 5.3z"
                  />
                </svg>
              </button>
            {/if}
          </div>
        </div>
        <button
          type="button"
          class="button open-sheet"
          aria-haspopup="dialog"
          onclick={() => sheet?.showModal()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M1.5 3h13M4 8h8M6.5 13h3" />
          </svg>
          {t("missions.filterAndSort")}
        </button>
      </div>

      <div class="result">
        <p class="found" role="status">
          {settledFiltered
            ? t("missions.found", {
                count: shown.total,
                shown: fmt.count(settledCount),
                total: fmt.count(shown.total),
              })
            : t("missions.count", {
                count: shown.total,
                formatted: fmt.count(shown.total),
              })}
        </p>
        {#if filtered}
          <button
            type="button"
            class="link-button"
            onclick={() => {
              clearFilters();
              searchField?.focus();
            }}>{t("missions.clearFilters")}</button
          >
        {/if}
        <button type="button" class="link-button" onclick={copyLink}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M6.5 9.5a3 3 0 0 0 4.2 0l2.5-2.5a3 3 0 0 0-4.2-4.2l-1 1M9.5 6.5a3 3 0 0 0-4.2 0L2.8 9a3 3 0 0 0 4.2 4.2l1-1"
            />
          </svg>
          {t("missions.copyLink")}
        </button>
        <p class="copied" role="status">
          {#if copied !== undefined}{t(`missions.${copied}`)}{/if}
        </p>
      </div>

      {#if shown.found === 0}
        <div class="none-found">
          <p>
            {searchText.trim() === ""
              ? t("missions.noneFound")
              : t("missions.noneFoundNamed", {
                  text: isolated(withoutDirectionControls(searchText.trim())),
                })}
          </p>
          <button
            type="button"
            class="button"
            onclick={() => {
              clearFilters();
              searchField?.focus();
            }}>{t("missions.clearFilters")}</button
          >
        </div>
      {:else}
        <MissionsTable
          {shown}
          {view}
          {fmt}
          {presentMs}
          {narrow}
          onsort={sortBy}
        />
        {#if anyNotListed}
          <p class="note">{t("missions.notListedNote")}</p>
        {/if}
      {/if}
    </div>
  </div>

  <dialog bind:this={sheet} class="sheet" aria-labelledby="{id}-sheet">
    <div class="sheet-head">
      <h2 id="{id}-sheet">{t("missions.filterAndSort")}</h2>
      <button
        type="button"
        class="button"
        aria-label={t("missions.close")}
        onclick={() => sheet?.close()}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M5.3 4.2 10 8.9l4.7-4.7 1.1 1.1L11.1 10l4.7 4.7-1.1 1.1L10 11.1l-4.7 4.7-1.1-1.1L8.9 10 4.2 5.3z"
          />
        </svg>
      </button>
    </div>
    <div class="sheet-body">
      <label class="sort-label" for="{id}-sort">{t("missions.sortBy")}</label>
      <select
        id="{id}-sort"
        value="{view.sort}:{view.order}"
        onchange={(event) => {
          const [sort, order] = event.currentTarget.value.split(":");
          const choice = sortChoices.find(
            ([column, way]) => column === sort && way === order,
          );
          if (choice !== undefined) {
            void show({ ...view, sort: choice[0], order: choice[1] });
          }
        }}
      >
        {#each sortChoices as [column, order] (`${column}:${order}`)}
          <option value="{column}:{order}"
            >{t(`missions.sort.${column}.${order}`)}</option
          >
        {/each}
      </select>
      <MissionFilters
        {filters}
        {view}
        {fmt}
        onchange={(next: MissionsView, replace?: boolean) => {
          void show(next, replace);
        }}
        roomy
      />
    </div>
    <div class="sheet-actions">
      <button
        type="button"
        class="button"
        aria-disabled={!filtered}
        onclick={() => {
          if (filtered) clearFilters();
        }}>{t("missions.clearFilters")}</button
      >
      <button type="button" class="button main" onclick={() => sheet?.close()}
        >{t("missions.show", {
          count: shown.found,
          formatted: fmt.count(shown.found),
        })}</button
      >
    </div>
  </dialog>
{:else if unreadable}
  <p class="summary">{t("missions.unreadable")}</p>
{:else if noneListed}
  <p class="summary">{t("missions.none")}</p>
{/if}

<style>
  .summary {
    margin: 0.25rem 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-lede);
    line-height: 1.4;
  }

  .layout {
    display: grid;
    grid-template-columns: 16rem minmax(0, 1fr);
    gap: 3rem;
    align-items: start;
    margin-block-start: var(--space-xl);
  }

  /* The filters stay in view beside the table as it scrolls, and scroll
     within themselves where they are taller than the window. */
  .side {
    position: sticky;
    inset-block-start: var(--space-m);
    max-block-size: calc(100svh - 2 * var(--space-m));
    overflow-y: auto;
    overscroll-behavior: contain;
    /* Room for a focused box's ring inside the scrolling edge. */
    padding-inline: 0.25rem;
    margin-inline: -0.25rem;
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--space-s);
  }

  .search {
    flex: 1 1 14rem;
  }

  .search label {
    display: block;
    margin-block-end: 0.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .field {
    position: relative;
  }

  input[type="search"] {
    box-sizing: border-box;
    inline-size: 100%;
    block-size: var(--control-size);
    margin: 0;
    padding-block: 0;
    padding-inline: 2.5rem var(--control-size);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
    appearance: none;
  }

  input[type="search"]::-webkit-search-cancel-button {
    appearance: none;
  }

  .clear {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    inline-size: var(--control-size);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
  }

  .clear:hover {
    color: var(--color-text);
  }

  .clear:focus-visible {
    outline-offset: -0.25rem;
  }

  .clear svg,
  .glass,
  .sheet-head svg {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    fill: currentcolor;
  }

  .glass {
    position: absolute;
    inset-block-start: calc(50% - 0.625rem);
    inset-inline-start: var(--space-s);
    color: var(--color-text-muted);
    pointer-events: none;
  }

  :global([dir="rtl"]) .glass {
    scale: -1 1;
  }

  .open-sheet {
    display: none;
  }

  .open-sheet svg,
  .link-button svg {
    inline-size: 1rem;
    block-size: 1rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.7;
    stroke-linecap: round;
  }

  .result {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--space-l);
    margin-block: var(--space-m) var(--space-xs);
  }

  .found {
    margin: 0;
    margin-inline-end: auto;
    font-weight: 650;
  }

  .copied {
    flex-basis: 100%;
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    text-align: end;
  }

  .copied:empty {
    display: none;
  }

  /* A button that reads as a link: an action on the view, not a step. */
  .link-button {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-block-size: var(--control-size);
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-link);
    font: inherit;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }

  .link-button:hover {
    text-decoration-thickness: 2px;
  }

  .none-found {
    padding-block: var(--space-xl);
    border-block-start: 1px solid var(--color-control-edge);
  }

  .none-found p {
    margin: 0 0 var(--space-m);
    font-size: var(--text-read);
  }

  .note {
    max-inline-size: var(--measure);
    margin: var(--space-m) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* The sheet: a modal dialog rising from the window's foot, its filters
     scrolling between its heading and its two buttons. */
  .sheet {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 100%;
    max-block-size: 90svh;
    margin: auto 0 0;
    padding: 0;
    border: 0;
    border-block-start: 1px solid var(--color-control-edge);
    border-start-start-radius: 0.75rem;
    border-start-end-radius: 0.75rem;
    background-color: var(--color-surface);
    color: var(--color-text);
  }

  .sheet[open] {
    display: flex;
    flex-direction: column;
  }

  .sheet::backdrop {
    background-color: rgb(0 0 0 / 0.6);
  }

  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-s);
    padding: var(--space-m) var(--page-gutter) var(--space-xs);
  }

  .sheet-head h2 {
    margin: 0;
    font-size: 1.375rem;
    font-weight: 750;
  }

  .sheet-body {
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    padding: var(--space-xs) var(--page-gutter) var(--space-l);
  }

  .sort-label {
    display: block;
    margin-block-end: 0.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  select {
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--control-size);
    margin: 0 0 var(--space-l);
    padding-inline: var(--space-s);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
  }

  .sheet-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-s);
    padding: var(--space-s) var(--page-gutter) var(--space-m);
    border-block-start: 1px solid var(--color-border);
  }

  /* Between the narrow layout and a desktop's width the filters' column
     gives the table some of its room. */
  @media (62rem <= width < 80rem) {
    .layout {
      grid-template-columns: 14rem minmax(0, 1fr);
      gap: var(--space-xl);
    }
  }

  @media (width < 62rem) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
      margin-block-start: var(--space-l);
    }

    .side {
      display: none;
    }

    .open-sheet {
      display: inline-flex;
    }
  }
</style>
