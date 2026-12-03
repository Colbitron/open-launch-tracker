<!--
  The Missions page's list (docs/spec/site.md, "Pages"): every mission in
  the published mission list, in a table that can be searched by name,
  filtered and sorted. On a wide screen the filters are a column beside the
  table; on a narrow one they are in a sheet, "Filter and sort", opened by
  a button above the table, a modal dialog with the order in it too.

  The view, its filters, order and the name searched for, is kept in the
  page's address (missions-view.ts), so a view is a link to share, and back
  and forward go between views: each change of a filter or of the order is
  a step in the browser's history, a navigation within the page that the
  site does not count as a page view (src/routes/+layout.svelte).

  Everything shown is drawn from the address but the name being typed,
  which leads it by a moment so the table follows each letter. That name
  is written a moment after typing stops; a day typed into a date field is
  written once it is a whole day. Each edit's first write is a step of its
  own, and the next writes of the same edit take its place, so going back
  leaves an edit whole rather than a letter or a digit at a time. An edit
  only takes the place of the step this page itself wrote last, and any
  navigation the page did not make, back, forward, a link or a link to a
  part of the page, drops a name not yet written and ends the edit, so
  nothing is ever written into a step the visitor went to.

  The page's navigations leave the scroll and the focus alone, so the page
  keeps each step's place itself: noted in memory at every scroll, by a
  name the step carries in its `history.state`, and written into that
  state as scrolling stops, as the step is left and as the page is put
  away, so it outlives a reload. On coming back to a step, by back, forward
  or a reload, the page scrolls there once that step's view is drawn, the
  list included. SvelteKit's own record cannot serve: it is taken as a step
  is left, when a search typed there has already shortened the list, and
  given back before the list is drawn. While a name is being typed the
  step keeps its place from before the typing.

  The number of missions shown is announced from the view in the address,
  so it is said once a search settles, not at each letter.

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
   * What the page keeps in a step's `history.state`, beside SvelteKit's own
   * record, which it leaves as it was: the step's name, and how far it was
   * scrolled when that was last written there.
   */
  const STEP_IN_STATE = "missionsPageStep";
  const SCROLL_IN_STATE = "missionsPageScroll";
  /**
   * Where the browser does not say when scrolling stops: how long after the
   * last scroll the step's scroll is written into it.
   */
  const KEEP_AFTER_MS = 150;

  /**
   * How far each step was last scrolled, by its name, kept on every scroll
   * while the site is open in this tab: back and forward leave a step
   * before the page hears of it, so its latest place must already be here.
   */
  const positions: Record<string, number> = {};
  let stepsNamed = 0;

  function stateOnShow(): Record<string, unknown> {
    const state: unknown = history.state;
    return typeof state === "object" && state !== null
      ? (state as Record<string, unknown>)
      : {};
  }

  /** Adds to the `history.state` of the step on show. */
  function addToState(added: Record<string, unknown>): void {
    try {
      history.replaceState({ ...stateOnShow(), ...added }, "");
    } catch {
      // Too many changes for the browser: the step keeps what it had.
    }
  }

  /** The name of the step on show, which it is given if it has none. */
  function stepOnShow(): string {
    const named = stateOnShow()[STEP_IN_STATE];
    if (typeof named === "string") return named;
    const name = `${String(Date.now())}-${String((stepsNamed += 1))}`;
    addToState({ [STEP_IN_STATE]: name });
    return name;
  }

  /** How far the step on show was scrolled when that was written into it. */
  function writtenScroll(): number | undefined {
    const top = stateOnShow()[SCROLL_IN_STATE];
    return typeof top === "number" && Number.isFinite(top) ? top : undefined;
  }
</script>

<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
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
    ownedAfter,
    queryForView,
    replacesStep,
    tZeroRange,
    viewFromQuery,
    withoutFilters,
    type Edit,
    type MissionsView,
    type OwnWrite,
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

  /**
   * A name typed but not yet in the address, and the address of the step it
   * was typed on.
   */
  let typing = $state<{ readonly text: string; readonly on: string }>();
  const searchText = $derived(typing?.text ?? addressed.search);
  const view = $derived<MissionsView>({ ...addressed, search: searchText });

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let searchField = $state<HTMLInputElement>();
  /** How long after the last letter typed the name goes in the address. */
  const SEARCH_SETTLES_MS = 400;

  /** The step this page wrote last, by its address, and the edit it was. */
  let lastWrite: OwnWrite | undefined;
  /** Whether a navigation under way is one this page made. */
  let ownNavigation = false;

  /** Ends an edit, so that its next write is a step of its own. */
  function endEdit(): void {
    lastWrite = undefined;
  }

  /** Drops what is typed but not written, and ends any edit. */
  function forget(): void {
    clearTimeout(searchTimer);
    typing = undefined;
    lastWrite = undefined;
    scrollHeld = false;
  }

  /** The step on show, by its name. */
  let step: string | undefined;
  /** Whether the step's scroll is held at where it was when typing began. */
  let scrollHeld = false;
  /** Whether the step on show is to be scrolled to its kept place once drawn. */
  let scrollToKept = false;
  let keepTimer: ReturnType<typeof setTimeout> | undefined;

  /** Notes how far the step on show is scrolled, unless that is held. */
  function noteScroll(): void {
    if (step !== undefined && !scrollHeld) {
      positions[step] = Math.round(window.scrollY);
    }
  }

  /** Writes the step's latest place into the step itself, to outlive a reload. */
  function keepScroll(): void {
    clearTimeout(keepTimer);
    if (step === undefined) return;
    const top = positions[step];
    if (top !== undefined) addToState({ [SCROLL_IN_STATE]: top });
  }

  beforeNavigate((navigation) => {
    if (!ownNavigation) forget();
    // Back and forward have already moved to the other step by now; the
    // one left has its latest place among the positions.
    if (navigation.type !== "popstate") keepScroll();
    scrollHeld = false;
  });

  afterNavigate((navigation) => {
    step = stepOnShow();
    if (navigation.type === "popstate" || navigation.type === "enter") {
      scrollToKept = true;
      goToKeptScroll();
    } else {
      noteScroll();
    }
  });

  /** Scrolls to the step's kept place, once the list is drawn. */
  function goToKeptScroll(): void {
    if (!scrollToKept || shown === undefined || step === undefined) return;
    scrollToKept = false;
    const top = positions[step] ?? writtenScroll();
    if (top === undefined) return;
    void tick().then(() => {
      window.scrollTo({ top, behavior: "instant" });
    });
  }

  // After a reload the list arrives after the step is entered.
  $effect(() => {
    if (shown !== undefined) untrack(goToKeptScroll);
  });

  onMount(() => {
    // Back and forward between parts of one step, such as after the skip
    // link, are no navigation to SvelteKit; they move away all the same.
    const moved = () => {
      forget();
      step = stepOnShow();
    };
    // The place is noted at every scroll, which costs nothing, and written
    // into the step when scrolling stops, as it is left and as the page is
    // put away: never at every scroll, which browsers limit.
    const stops = "onscrollend" in window;
    const scrolled = () => {
      noteScroll();
      if (!stops) {
        clearTimeout(keepTimer);
        keepTimer = setTimeout(keepScroll, KEEP_AFTER_MS);
      }
    };
    const settled = () => {
      if (!scrollHeld) keepScroll();
    };
    window.addEventListener("popstate", moved);
    window.addEventListener("hashchange", moved);
    window.addEventListener("scroll", scrolled, { passive: true });
    if (stops) window.addEventListener("scrollend", settled);
    window.addEventListener("pagehide", keepScroll);
    return () => {
      window.removeEventListener("popstate", moved);
      window.removeEventListener("hashchange", moved);
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("scrollend", settled);
      window.removeEventListener("pagehide", keepScroll);
      clearTimeout(keepTimer);
    };
  });

  /**
   * Puts a view in the address: a step of its own, or, for a later write of
   * the edit that wrote the step on show, in that step's place.
   */
  async function show(next: MissionsView, edit?: Edit): Promise<void> {
    clearTimeout(searchTimer);
    const replace = replacesStep(lastWrite, edit, location.href);
    const query = queryForView(
      next,
      new URLSearchParams(location.search),
    ).toString();
    const search = query === "" ? "" : (`?${query}` as const);
    const written = cappedSearch(next.search);
    const wrote = search !== location.search;
    if (wrote) {
      ownNavigation = true;
      try {
        // Not reset: the scroll and the focus stay where they are.
        await goto(resolve(`missions/${search}`), { replace, reset: false });
      } finally {
        ownNavigation = false;
      }
      // The new step starts with a kept scroll of its own.
      keepScroll();
    }
    lastWrite = ownedAfter(lastWrite, edit, wrote, location.href);
    // A name typed on while the address changed stays, now on this step.
    if (typing !== undefined) {
      typing =
        typing.text === written
          ? undefined
          : { text: typing.text, on: location.href };
    }
    // An edit that ended, written or not, lets the step's scroll be noted
    // again.
    if (typing === undefined && scrollHeld) {
      scrollHeld = false;
      noteScroll();
    }
  }

  /** The name typed, written now if it is still on the step it was typed on. */
  function writeSearch(): Promise<void> {
    clearTimeout(searchTimer);
    if (typing === undefined) return Promise.resolve();
    if (typing.on !== location.href) {
      typing = undefined;
      scrollHeld = false;
      return Promise.resolve();
    }
    return show(view, "search");
  }

  function typed(text: string): void {
    if (typing === undefined && !scrollHeld) {
      // The list shortens as the name is typed; the step keeps its place.
      noteScroll();
      keepScroll();
      scrollHeld = true;
    }
    typing = { text: cappedSearch(text), on: typing?.on ?? location.href };
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void writeSearch();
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
    typing = undefined;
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
    await writeSearch();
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
        onchange={(next: MissionsView, edit?: "from" | "to") => {
          void show(next, edit);
        }}
        onleave={endEdit}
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
              value={searchText}
              bind:this={searchField}
              oninput={(event) => {
                const field = event.currentTarget;
                typed(field.value);
                // A name pasted in may be longer than the field takes.
                if (field.value !== searchText) field.value = searchText;
              }}
              onkeydown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void writeSearch();
                }
                // Only some browsers empty a search field on Escape.
                if (event.key === "Escape" && searchText !== "") {
                  event.preventDefault();
                  typed("");
                  void writeSearch();
                }
              }}
            />
            {#if searchText !== ""}
              <button
                type="button"
                class="clear"
                aria-label={t("missions.searchClear")}
                onclick={() => {
                  typed("");
                  void writeSearch();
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
        onchange={(next: MissionsView, edit?: "from" | "to") => {
          void show(next, edit);
        }}
        onleave={endEdit}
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

  /* The filters stay in view beside the table as it scrolls, under the
     page's header where it stays (PageHeader.svelte), and scroll within
     themselves where they are taller than the window leaves them. */
  .side {
    position: sticky;
    inset-block-start: calc(
      var(--page-header-stuck-size, 0px) + var(--space-m)
    );
    max-block-size: calc(
      100svh - var(--page-header-stuck-size, 0px) - 2 * var(--space-m)
    );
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
