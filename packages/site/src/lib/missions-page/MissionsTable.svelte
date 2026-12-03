<!--
  The Missions page's table: one row a mission, its name the row's header
  and the link to its page, then its mission state, T-zero in the viewer's
  time and in UTC, its rocket and its launch site. The rows are in two
  groups, each a tbody under a header row: Upcoming and Active, then Ended.

  Mission, T-zero, Rocket and Launch site are sorted by their headings,
  each a button; the column sorted by carries aria-sort, and pressing it
  again turns the order round. Mission state is not sorted by, since the
  groups already put the states in order.

  On a narrow screen there is no room for five columns: the column
  headings are kept for assistive technology alone, as plain words with no
  button, so that nothing out of sight takes the keyboard's focus, and each
  row is a card, the name and state on its first line, T-zero under them,
  then the rocket and launch site. The sheet's "Sort by" stands in for the
  headings' buttons there.
-->
<script lang="ts">
  import type { MissionListEntry } from "@open-launch-tracker/flight-model";
  import { resolve } from "$app/paths";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import { missionQuery } from "#lib/mission-address.js";
  import {
    launchSiteOf,
    rocketOf,
    type MissionsShown,
  } from "#lib/missions-page/missions-table.js";
  import {
    NOT_LISTED,
    type MissionsView,
    type SortColumn,
  } from "#lib/missions-page/missions-view.js";

  interface Props {
    shown: MissionsShown;
    view: MissionsView;
    fmt: Formatters;
    /** The present, to give a T-zero's year when it is not this year. */
    presentMs: number;
    /** Whether the narrow layout is on show, its headings out of sight. */
    narrow: boolean;
    onsort: (column: SortColumn) => void;
  }

  const { shown, view, fmt, presentMs, narrow, onsort }: Props = $props();

  const t = getTranslator();

  /**
   * How tall the headings are, in CSS pixels: what a row's link keeps
   * clear of, below the page's header, when it takes the focus.
   */
  let headingsSize = $state(0);

  /**
   * How the reader last moved the focus: by the keyboard, from a key's
   * press until a pointer's, or by a pointer, from a pointer's press until
   * a key's; and whether a pointer's button is down. Kept here rather than
   * read from :focus-visible, which a browser set to show every focus ring
   * (Firefox's browser.display.show_focus_rings) matches for a pointer too.
   */
  let lastInput: "keyboard" | "pointer" | undefined;
  let pointerDown = false;

  $effect(() => {
    const onKey = () => {
      lastInput = "keyboard";
    };
    const onPointerDown = () => {
      lastInput = "pointer";
      pointerDown = true;
    };
    const onPointerUp = () => {
      pointerDown = false;
    };
    const options = { capture: true, passive: true };
    window.addEventListener("keydown", onKey, options);
    window.addEventListener("pointerdown", onPointerDown, options);
    window.addEventListener("pointerup", onPointerUp, options);
    window.addEventListener("pointercancel", onPointerUp, options);
    return () => {
      window.removeEventListener("keydown", onKey, options);
      window.removeEventListener("pointerdown", onPointerDown, options);
      window.removeEventListener("pointerup", onPointerUp, options);
      window.removeEventListener("pointercancel", onPointerUp, options);
    };
  });

  /**
   * Keeps a link that takes the focus clear of the headings where the
   * browser has not: Firefox, scrolling up near the page's end, left a
   * row's link under them in spite of its scroll margin. Looked at once
   * the browser has scrolled, the frame after the focus moves. Only for
   * the keyboard's focus: a link pressed with a pointer is never moved,
   * which would take it from under the pointer before the press ends, so
   * that the press missed it.
   */
  function keepClearOfHeadings(event: FocusEvent) {
    const link = event.target;
    if (narrow || !(link instanceof HTMLAnchorElement)) return;
    if (lastInput !== "keyboard" || pointerDown) return;
    // A heading's cell, which is what stays in view, not the row group.
    const headings = link.closest("table")?.querySelector("thead th");
    if (headings === null || headings === undefined) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== link || pointerDown) return;
      // The room the scroll margin keeps above the link besides the
      // headings: its focus ring and a little more.
      const room =
        parseFloat(getComputedStyle(link).scrollMarginBlockStart) -
        headingsSize;
      const top = link.getClientRects()[0]?.top;
      if (top === undefined) return;
      const short = headings.getBoundingClientRect().bottom + room - top;
      if (short > 0.5) window.scrollBy({ top: -short, behavior: "instant" });
    });
  }

  const COLUMNS = [
    { column: "mission", heading: "missions.columns.mission" },
    { column: undefined, heading: "missions.columns.state" },
    { column: "t-zero", heading: "missions.columns.tZero" },
    { column: "rocket", heading: "missions.columns.rocket" },
    { column: "launch-site", heading: "missions.columns.launchSite" },
  ] as const;
</script>

{#snippet listed(name: string)}
  {#if name === NOT_LISTED}
    <span class="not-listed">{t("missions.notListed")}</span>
  {:else}
    <bdi>{name}</bdi>
  {/if}
{/snippet}

{#snippet row(mission: MissionListEntry)}
  <tr>
    <th scope="row" class="mission">
      <a href={resolve(`mission/${missionQuery(mission.missionId)}`)}
        ><bdi>{mission.name}</bdi></a
      >
      {#if mission.reviewed === true}
        <span class="tag">{t("missions.reviewed")}</span>
      {:else if mission.reviewed === undefined}
        <!-- An entry that does not say whether the mission is reviewed:
             not left looking like one that is not. -->
        <span class="tag unlisted">{t("missions.reviewNotListed")}</span>
      {/if}
    </th>
    <td class="state">
      <span class="state-{mission.lifecycleState}">
        <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">
          {#if mission.lifecycleState === "Upcoming"}
            <circle cx="5" cy="5" r="3.25" />
          {:else if mission.lifecycleState === "Active"}
            <circle cx="5" cy="5" r="4" />
          {:else}
            <path d="M1.5 5h7" />
          {/if}
        </svg>
        {t(`lifecycle.${mission.lifecycleState}`)}
      </span>
    </td>
    <td class="t-zero">
      {#if mission.tZeroMs === undefined}
        <span class="not-listed">{t("missions.tZeroNotYetKnown")}</span>
      {:else}
        {@const when = fmt.listTime(mission.tZeroMs, presentMs)}
        <time datetime={new Date(mission.tZeroMs).toISOString()}
          ><bdi>{when.local}</bdi></time
        >
        <bdi class="utc">{when.utc}</bdi>
      {/if}
    </td>
    <td class="rocket">{@render listed(rocketOf(mission))}</td>
    <td class="site">{@render listed(launchSiteOf(mission))}</td>
  </tr>
{/snippet}

<table style:--headings-size="{headingsSize}px" onfocusin={keepClearOfHeadings}>
  <caption class="visually-hidden">
    {t("missions.caption", {
      order: t(`missions.sort.${view.sort}.${view.order}`),
    })}
  </caption>
  <thead bind:offsetHeight={headingsSize}>
    <tr>
      {#each COLUMNS as { column, heading } (heading)}
        {#if column === undefined || narrow}
          <th
            scope="col"
            class="col-{column ?? 'state'}"
            aria-sort={column !== undefined && view.sort === column
              ? view.order
              : undefined}><span class="heading">{t(heading)}</span></th
          >
        {:else}
          {@const sorted = view.sort === column}
          <th
            scope="col"
            class="col-{column}"
            aria-sort={sorted ? view.order : undefined}
          >
            <button
              type="button"
              class="heading"
              onclick={() => {
                onsort(column);
              }}
            >
              {t(heading)}
              {#if sorted}
                <svg
                  class="arrow"
                  class:up={view.order === "ascending"}
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M2 4.5l4 4 4-4" />
                </svg>
              {/if}
            </button>
          </th>
        {/if}
      {/each}
    </tr>
  </thead>
  {#each shown.groups as group (group.kind)}
    <tbody>
      <tr class="group">
        <th scope="rowgroup" colspan="5">
          <span class="group-name">{t(`missions.groups.${group.kind}`)}</span>
          <span class="group-count"
            >{t("missions.count", {
              count: group.missions.length,
              formatted: fmt.count(group.missions.length),
            })}</span
          >
        </th>
      </tr>
      {#each group.missions as mission (mission.missionId)}
        {@render row(mission)}
      {/each}
    </tbody>
  {/each}
</table>

<style>
  table {
    inline-size: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }

  th {
    font-weight: inherit;
    text-align: start;
  }

  /* The headings stay in view as the rows scroll, under the page's header
     where it stays (PageHeader.svelte). */
  thead th {
    position: sticky;
    z-index: 1;
    inset-block-start: var(--page-header-stuck-size, 0px);
    padding: 0;
    border-block-end: 1px solid var(--color-control-edge);
    background-color: var(--color-space);
    color: var(--color-text-muted);
    font-size: var(--text-s);
    white-space: nowrap;
  }

  .heading {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--control-size);
    margin: 0;
    padding-block: 0;
    padding-inline: 0 var(--space-s);
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  button.heading {
    cursor: pointer;
  }

  button.heading:hover {
    color: var(--color-text);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  button.heading:focus-visible {
    outline-offset: -0.125rem;
  }

  th[aria-sort] .heading {
    color: var(--color-text);
    font-weight: 650;
  }

  .arrow {
    flex: none;
    inline-size: 0.6875rem;
    block-size: 0.6875rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
  }

  .arrow.up {
    rotate: 180deg;
  }

  /* A group's header row: its name in the heading typeface, the number of
     its missions at the row's end. */
  .group th {
    padding-block: 1.25rem 0.375rem;
    padding-inline: 0 var(--space-s);
    border-block-end: 1px solid var(--color-control-edge);
  }

  .group-name {
    font-family: var(--font-display);
    font-size: 1.0625rem;
    font-weight: 700;
  }

  .group-count {
    float: inline-end;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  tbody th,
  td {
    padding-block: 0.75rem;
    padding-inline: 0 var(--space-s);
    border-block-end: 1px solid var(--color-border);
    vertical-align: baseline;
  }

  /* A link that takes the focus is scrolled clear of the headings, which
     stay in view under the page's header, with its focus ring (app.css,
     0.125rem wide and as far out) and a little room: the browser keeps it
     clear of the header itself (PageHeader.svelte). */
  tbody a {
    scroll-margin-block-start: calc(
      var(--headings-size, 0px) + 0.25rem + var(--space-xs)
    );
  }

  .mission a {
    font-weight: 600;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
    overflow-wrap: anywhere;
  }

  .mission a:hover {
    text-decoration-thickness: 2px;
  }

  .tag {
    display: inline-block;
    margin-inline-start: var(--space-xs);
    padding: 0 0.375rem;
    border: 1px solid var(--color-control-edge);
    border-radius: 0.25rem;
    color: var(--color-text-muted);
    font-size: 0.75rem;
    line-height: 1.5;
    vertical-align: 0.1em;
    white-space: nowrap;
  }

  .state span {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    white-space: nowrap;
  }

  .state svg {
    inline-size: 0.625em;
    block-size: 0.625em;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5;
  }

  .state-Active svg {
    fill: currentcolor;
    stroke: none;
  }

  .t-zero time {
    display: block;
    white-space: nowrap;
  }

  .utc {
    display: block;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    white-space: nowrap;
  }

  .not-listed {
    color: var(--color-text-muted);
  }

  /* Whether reviewed, where the list does not say: quieter than
     "Reviewed", and dashed, so it is not read as one. */
  .tag.unlisted {
    border-style: dashed;
  }

  .col-state {
    inline-size: 1%;
  }

  /* Where the page is wide enough, a rocket's or a site's name keeps to
     one line, and only the mission's name wraps. */
  @media (width >= 80rem) {
    .rocket,
    .site {
      white-space: nowrap;
    }
  }

  /* Narrow: each row a card, its cells placed on a grid. The column
     headings stay for assistive technology. */
  @media (width < 62rem) {
    thead {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }

    tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0.125rem var(--space-s);
      padding-block: 0.75rem;
      border-block-end: 1px solid var(--color-border);
    }

    tbody th,
    td {
      padding: 0;
      border: 0;
    }

    tr.group {
      display: block;
      padding-block: 1.25rem 0.375rem;
      border-block-end-color: var(--color-control-edge);
    }

    .group th {
      display: block;
      padding: 0;
      border: 0;
    }

    .mission {
      grid-column: 1;
      grid-row: 1;
    }

    .state {
      grid-column: 2;
      grid-row: 1;
      color: var(--color-text-muted);
      font-size: var(--text-s);
    }

    .t-zero {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 var(--space-xs);
    }

    /* At a large text size a time with its year is wider than a phone:
       it wraps rather than push the page sideways. */
    .t-zero time,
    .utc {
      white-space: normal;
    }

    .rocket,
    .site {
      color: var(--color-text-muted);
      font-size: var(--text-s);
    }

    .site {
      text-align: end;
    }
  }
</style>
