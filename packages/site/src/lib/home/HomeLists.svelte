<!--
  The home page's lists of Upcoming, Active and Ended missions
  (docs/spec/site.md, "Pages"), in that order, each a section under its
  heading, from the published mission list.

  Each mission is one row: its name, which is the link to its page, over
  its T-zero in the viewer's time and in UTC, to the minute. The Ended
  missions are in months of the viewer's own calendar, the newest first,
  each a heading that is a button to open and close it: the two newest
  are open to begin with. A field finds an Ended mission by name; while it
  holds text, the months give way to plain headings over every match.
  Which months were opened or closed, the text in the field and how far
  the lists were scrolled are kept for the history entry, so the back
  button from a mission comes back to the row that was pressed.

  The list is read in the browser, once, when the page opens. Until it is
  read nothing is shown, and nothing while no list is published; a list
  that is there and cannot be read is said to be so.

  A mission's link is the mission page's address for its identity
  (src/lib/mission-address.ts). The page finds the mission file from that
  identity (src/lib/published/area.ts), not from the list.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import { onMount, tick } from "svelte";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { snapshot } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { viewerFormatters, type Formatters } from "#lib/format.js";
  import { endedShown, missionLists } from "#lib/home/mission-lists.js";
  import {
    getTranslator,
    isolated,
    withoutDirectionControls,
  } from "#lib/i18n.js";
  import { missionQuery } from "#lib/mission-address.js";
  import { publishedAreaRoot } from "#lib/published/area.js";

  const t = getTranslator();
  const id = $props.id();

  let missions = $state.raw<readonly MissionListEntry[]>();
  let unreadable = $state(false);
  let formatters = $state.raw<Formatters>();
  let presentMs = $state(0);

  // What the viewer has done: the text in the find field, and each month
  // they opened (true) or closed (false). Others are as they began.
  let findText = $state("");
  let monthsSet = $state<Record<string, boolean>>({});
  let findField = $state<HTMLInputElement>();

  /** How many of the newest months are open until the viewer says otherwise. */
  const OPEN_TO_BEGIN = 2;

  onMount(() => {
    formatters = viewerFormatters();
    presentMs = Date.now();
    const givenUp = new AbortController();
    const root = publishedAreaRoot(PUBLISHED_FILES_ADDRESS, location.origin);
    // Loaded here, not with the page, so that the page starts without the
    // flight-model library's readers.
    import("#lib/home/read-mission-list.js")
      .then(({ readMissionList }) => readMissionList(root, givenUp.signal))
      .then(
        (read) => {
          if (read === "unreadable") unreadable = true;
          else if (read !== "none") missions = read;
          if (missions === undefined) scrollToRestore = undefined;
        },
        () => {
          // Given up, because the viewer has left the page, or the code
          // to read the list did not arrive: the page is as it was.
        },
      );
    return () => {
      givenUp.abort();
    };
  });

  // Kept for the history entry, and given back on coming back to it. How
  // far the lists were scrolled is given back once they are drawn, which
  // is after the list has been read again: before that the page is too
  // short to be scrolled so far. On a wide screen it is the panel that
  // scrolls (the layout's main), on a narrow one the page; SvelteKit's own
  // restoring of the page's scroll comes before the lists are drawn.
  interface Kept {
    readonly findText: string;
    readonly monthsSet: Record<string, boolean>;
    readonly panelScroll: number;
    readonly pageScroll: number;
  }
  let scrollToRestore = $state.raw<{ panel: number; page: number }>();
  /** Whether a value read back from the tab's storage is as it was written. */
  function isKept(value: unknown): value is Kept {
    if (typeof value !== "object" || value === null) return false;
    const kept = value as Partial<Record<keyof Kept, unknown>>;
    return (
      typeof kept.findText === "string" &&
      typeof kept.monthsSet === "object" &&
      kept.monthsSet !== null &&
      Object.values(kept.monthsSet).every((set) => typeof set === "boolean") &&
      Number.isFinite(kept.panelScroll) &&
      Number.isFinite(kept.pageScroll)
    );
  }
  // What this keeps, the find field's text among it, is in SvelteKit's
  // session storage, and the privacy page says so (`privacy.kept.framework`);
  // the key test cannot see it, so a change here is a change there too.
  snapshot<unknown>({
    id: "home-lists",
    capture: (): Kept => ({
      findText,
      monthsSet: { ...monthsSet },
      panelScroll: document.getElementById("main")?.scrollTop ?? 0,
      pageScroll: window.scrollY,
    }),
    restore: (kept) => {
      if (!isKept(kept)) return;
      findText = kept.findText;
      monthsSet = { ...kept.monthsSet };
      scrollToRestore = { panel: kept.panelScroll, page: kept.pageScroll };
    },
  });
  $effect(() => {
    const scroll = scrollToRestore;
    if (scroll === undefined || missions === undefined) return;
    scrollToRestore = undefined;
    void tick().then(() => {
      const panel = document.getElementById("main");
      if (panel !== null) panel.scrollTop = scroll.panel;
      window.scrollTo({ top: scroll.page, behavior: "instant" });
    });
  });

  const lists = $derived(
    missions === undefined ? undefined : missionLists(missions),
  );
  const ended = $derived(
    lists === undefined || formatters === undefined
      ? undefined
      : endedShown(lists.ended, findText, formatters.monthName),
  );
  const shownFindText = $derived(
    isolated(withoutDirectionControls(findText.trim())),
  );

  function missionCount(fmt: Formatters, count: number): string {
    return t("home.missionCount", { count, formatted: fmt.count(count) });
  }
</script>

{#snippet row(fmt: Formatters, mission: MissionListEntry, withYear: boolean)}
  {@const describedBy = `${id}-when-${mission.missionId}`}
  <li class="row">
    <a
      href={resolve(`mission/${missionQuery(mission.missionId)}`)}
      aria-describedby={describedBy}><bdi>{mission.name}</bdi></a
    >
    <p class="when" id={describedBy}>
      {#if mission.tZeroMs === undefined}
        {t("home.tZeroNotYetKnown")}
      {:else}
        {@const when = fmt.listTime(
          mission.tZeroMs,
          withYear ? presentMs : undefined,
        )}
        <span class="visually-hidden">{t("home.tZeroLabel")} </span>
        <time datetime={new Date(mission.tZeroMs).toISOString()}
          ><bdi>{when.local}</bdi></time
        >
        <bdi class="utc">{when.utc}</bdi>
      {/if}
    </p>
  </li>
{/snippet}

{#snippet plainList(
  fmt: Formatters,
  missionsOf: readonly MissionListEntry[],
  none: string,
)}
  {#if missionsOf.length > 0}
    <ul>
      {#each missionsOf as mission (mission.missionId)}
        {@render row(fmt, mission, true)}
      {/each}
    </ul>
  {:else}
    <p class="none">{none}</p>
  {/if}
{/snippet}

{#if lists !== undefined && ended !== undefined && formatters !== undefined}
  {@const fmt = formatters}
  <div class="lists">
    <section aria-labelledby="{id}-upcoming">
      <h2 id="{id}-upcoming">{t("lifecycle.Upcoming")}</h2>
      {@render plainList(fmt, lists.upcoming, t("home.noUpcoming"))}
    </section>

    <section aria-labelledby="{id}-active">
      <h2 id="{id}-active">{t("lifecycle.Active")}</h2>
      {@render plainList(fmt, lists.active, t("home.noActive"))}
    </section>

    <section aria-labelledby="{id}-ended">
      <div class="head">
        <h2 id="{id}-ended">{t("lifecycle.Ended")}</h2>
        {#if ended.kind === "months"}
          <p class="count">{missionCount(fmt, ended.total)}</p>
        {:else if ended.kind === "found"}
          <p class="count">
            {t("home.endedFound", {
              shown: fmt.count(ended.found),
              total: fmt.count(ended.total),
            })}
          </p>
        {/if}
      </div>
      {#if ended.kind === "none"}
        <p class="none">{t("home.noEnded")}</p>
      {:else}
        <p class="note">{t("home.notReviewed")}</p>
        <div class="find">
          <label for="{id}-find">{t("home.find")}</label>
          <div class="field">
            <svg class="glass" viewBox="0 0 20 20" aria-hidden="true">
              <path
                d="M8.5 3a5.5 5.5 0 0 1 4.4 8.8l3.6 3.6-1.1 1.1-3.6-3.6A5.5 5.5 0 1 1 8.5 3zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"
              />
            </svg>
            <input
              id="{id}-find"
              type="search"
              autocomplete="off"
              spellcheck="false"
              enterkeyhint="search"
              bind:value={findText}
              bind:this={findField}
              onkeydown={(event) => {
                // Only some browsers empty a search field on Escape.
                if (event.key === "Escape" && findText !== "") {
                  event.preventDefault();
                  findText = "";
                }
              }}
            />
            {#if findText !== ""}
              <button
                type="button"
                class="clear"
                aria-label={t("home.findClear")}
                onclick={() => {
                  findText = "";
                  findField?.focus();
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
        <p class="visually-hidden" role="status">
          {#if ended.kind === "found"}
            {ended.found === 0
              ? t("home.endedNoneFound", { text: shownFindText })
              : t("home.endedFoundStatus", {
                  count: ended.found,
                  shown: fmt.count(ended.found),
                  total: fmt.count(ended.total),
                })}
          {/if}
        </p>

        {#if ended.kind === "found"}
          {#if ended.found === 0}
            <p class="none">
              {t("home.endedNoneFound", { text: shownFindText })}
            </p>
          {:else}
            {#each ended.months as month (month.name)}
              <div>
                <h3 class="month plain"><bdi>{month.name}</bdi></h3>
                <ul>
                  {#each month.missions as mission (mission.missionId)}
                    {@render row(fmt, mission, false)}
                  {/each}
                </ul>
              </div>
            {/each}
          {/if}
        {:else}
          {#each ended.months as month, index (month.name)}
            {@const open = monthsSet[month.name] ?? index < OPEN_TO_BEGIN}
            {@const listId = `${id}-month-${String(index)}`}
            <!-- The month's own box, so that its heading stays at the top
                 only while its rows pass under it. -->
            <div>
              <h3 class="month" class:open>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={listId}
                  onclick={() => {
                    monthsSet[month.name] = !open;
                  }}
                >
                  <span class="chevron" aria-hidden="true"></span>
                  <span class="name"><bdi>{month.name}</bdi></span>
                  <span class="count"
                    >{missionCount(fmt, month.missions.length)}</span
                  >
                </button>
              </h3>
              <ul id={listId} hidden={!open}>
                {#each month.missions as mission (mission.missionId)}
                  {@render row(fmt, mission, false)}
                {/each}
              </ul>
            </div>
          {/each}
        {/if}
      {/if}
    </section>
  </div>
{:else if unreadable}
  <p class="unreadable">{t("home.missionsUnreadable")}</p>
{/if}

<style>
  .lists {
    display: flex;
    flex-direction: column;
    gap: var(--space-m);
    /* No wider than a row reads well: T-zero's two times stay near each
       other where the page is wider than a phone's. */
    max-inline-size: 26rem;
    margin-block-start: var(--space-m);
  }

  section,
  .unreadable {
    padding-block-start: var(--space-s);
    border-block-start: 1px solid var(--color-border);
  }

  .unreadable {
    max-inline-size: var(--measure);
    margin-block: var(--space-s) 0;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 var(--space-s);
  }

  h2 {
    margin: 0;
    font-size: var(--text-m);
    font-weight: 600;
  }

  p {
    margin: 0;
  }

  .count,
  .none,
  .note,
  .when,
  .unreadable,
  label {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .count {
    font-variant-numeric: tabular-nums;
  }

  .none {
    margin-block-start: var(--space-xs);
  }

  .note {
    margin-block-start: 0.25rem;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  h2 + ul {
    margin-block-start: 0.25rem;
  }

  /* A row: the name, which is the link, over T-zero. The link's own box is
     stretched over the row, so the whole row takes the pointer or a finger,
     and the row reaches half a rem past the text on each side, so that what
     marks it under the pointer or with the focus does not crowd the words.
     The cost is that the times cannot be selected with the pointer. */
  .row {
    position: relative;
    margin-inline: calc(-1 * var(--space-xs));
    padding: 0.375rem var(--space-xs);
    border-radius: var(--radius);
  }

  .row:hover {
    background-color: var(--color-control);
  }

  /* When the keyboard brings a name into view, the whole row comes: clear
     of an open month's heading, which stays at the top, and with T-zero,
     which is under the name. */
  .row a {
    scroll-margin-block: 3.5rem 2rem;
    font-size: var(--text-m);
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .row:hover a {
    text-decoration: underline;
  }

  .row a::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
  }

  .row a:focus-visible {
    outline: none;
  }

  .row a:focus-visible::after {
    outline: 0.125rem solid var(--color-focus);
    outline-offset: -0.125rem;
  }

  /* The two times are half a rem apart at least: the widest pair the
     lists have shown, such as "Aug 18, 10:01 PM MDT" and "Aug 19, 4:01 AM
     UTC", is then one line in the wide screen's panel, where the 0.75rem
     between them wrapped it by a pixel. */
  .when {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 var(--space-xs);
    font-variant-numeric: tabular-nums;
  }

  /* The find field: a control, as tall as a finger needs. */
  .find {
    margin-block: var(--space-s) var(--space-xs);
  }

  label {
    display: block;
    margin-block-end: 0.25rem;
  }

  .field {
    position: relative;
  }

  input {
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
    font-size: var(--text-m);
    appearance: none;
  }

  /* The field has a button of its own to clear it, the same in every
     browser. */
  input::-webkit-search-cancel-button {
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
  .glass {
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

  /* A month: a heading that is a button, which opens and closes its
     missions. While it is open it stays at the top of what scrolls, so the
     rows passing under it are always under their month. */
  .month {
    margin: 0;
    margin-inline: calc(-1 * var(--space-xs));
    font-size: var(--text-s);
    font-weight: 600;
    background-color: var(--color-surface);
  }

  .month.open {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
  }

  /* On a wide screen the panel scrolls, and what stays at its top is placed
     from inside its padding (the layout's var(--space-m)): the heading goes
     up by as much, to the panel's own edge, so that no row shows above it.
     The width is the layout's (src/routes/(globe)/+layout.svelte); keep them
     together. */
  @media (min-width: 80rem) {
    .month.open {
      inset-block-start: calc(-1 * var(--space-m));
    }
  }

  /* The rows pass under an open month's heading, and fade into the surface
     just below it, so that none is cut through at its edge. */
  .month.open::after {
    content: "";
    position: absolute;
    inset-inline: 0;
    inset-block-start: 100%;
    block-size: var(--space-xs);
    background-image: linear-gradient(
      to bottom,
      var(--color-surface),
      transparent
    );
    pointer-events: none;
  }

  .month button {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--control-size);
    margin: 0;
    padding: 0 var(--space-xs);
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--color-text);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .month button:hover {
    background-color: var(--color-control);
  }

  .month button:focus-visible {
    outline-offset: -0.125rem;
  }

  .month .name {
    flex: 1;
  }

  .month .count {
    font-weight: 400;
  }

  /* Not a button, while a name is being looked for: only as tall as its
     words, and not kept at the top. */
  .month.plain {
    padding: var(--space-s) var(--space-xs) 0.125rem;
    color: var(--color-text-muted);
  }

  /* Points along the line when closed, and down when open. Nothing is
     animated, so reduced motion needs no case of its own. */
  .chevron {
    flex: none;
    box-sizing: border-box;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    margin-inline: 0.125rem 0.25rem;
    border-block-end: 0.125rem solid var(--color-text-muted);
    border-inline-end: 0.125rem solid var(--color-text-muted);
    rotate: -45deg;
  }

  :global([dir="rtl"]) .chevron {
    rotate: 45deg;
  }

  .month button[aria-expanded="true"] .chevron {
    rotate: 45deg;
    translate: 0 -0.125rem;
  }

  :global([dir="rtl"]) .month button[aria-expanded="true"] .chevron {
    rotate: -45deg;
  }
</style>
