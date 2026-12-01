<!--
  The Missions page's filters: mission state, rocket, launch site, T-zero's
  range and whether reviewed, each a fieldset under its legend. Each value
  is a checkbox with the number of missions choosing it would show beside
  it (missions-table.ts, `filtersFor`). Within one filter the values chosen
  add up; between filters they narrow. Nothing chosen in a filter is the
  same as everything chosen in it.

  The page shows it twice, beside the table on a wide screen and in the
  "Filter and sort" sheet on a narrow one, never both at once; each copy
  has ids of its own. Every change goes to `onchange` at once, which puts
  it in the address. A date field gives a value at each digit of a year
  typed into it, and an empty one while a part of it is being changed; only
  a whole day the address takes, never a range that ends before it starts,
  or an emptied field, is passed on (missions-view.ts, `withTZeroDay`),
  named as an edit of that end, which the page makes one step of until the
  field is left (`onleave`). What the address did not take does not stay in
  the field: when the field is left, and after any navigation, each date
  field shows the day in the address again.
-->
<script lang="ts">
  import type { Formatters } from "#lib/format.js";
  import { afterNavigate } from "$app/navigation";
  import { getTranslator } from "#lib/i18n.js";
  import type {
    FilterValue,
    Filters,
  } from "#lib/missions-page/missions-table.js";
  import {
    NOT_LISTED,
    withTZeroDay,
    type MissionsView,
  } from "#lib/missions-page/missions-view.js";

  interface Props {
    filters: Filters;
    view: MissionsView;
    fmt: Formatters;
    /**
     * Takes each change; `edit` names the end of T-zero's range a day was
     * typed into, whose later changes the page makes one step of.
     */
    onchange: (view: MissionsView, edit?: "from" | "to") => void;
    /** Says that the date field being edited was left. */
    onleave: () => void;
    /** Whether each value takes a whole row, a finger's height, as in the sheet. */
    roomy?: boolean;
  }

  const {
    filters,
    view,
    fmt,
    onchange,
    onleave,
    roomy = false,
  }: Props = $props();

  const t = getTranslator();
  const id = $props.id();

  const fields: Record<"from" | "to", HTMLInputElement | undefined> = $state({
    from: undefined,
    to: undefined,
  });

  /**
   * Shows the day the address holds in a date field, or none. A part-typed
   * day reads as "" with bad input, the same as an empty field, so it is
   * cleared then too.
   */
  function fromAddress(end: "from" | "to"): void {
    const field = fields[end];
    if (field === undefined) return;
    const day = view[end] ?? "";
    if (field.value !== day || field.validity.badInput) field.value = day;
  }

  afterNavigate(() => {
    fromAddress("from");
    fromAddress("to");
  });

  function typedDay(end: "from" | "to", field: HTMLInputElement): void {
    // Part of the day being changed: the field says "" and is bad input.
    if (field.validity.badInput) return;
    const next = withTZeroDay(view, end, field.value);
    if (next !== undefined) onchange(next, end);
  }

  /** The values chosen with `value` added or taken away. */
  function toggled<Value>(
    chosen: readonly Value[],
    value: Value,
    on: boolean,
  ): Value[] {
    return on
      ? [...chosen.filter((other) => other !== value), value]
      : chosen.filter((other) => other !== value);
  }
</script>

{#snippet checkbox(
  group: string,
  index: number,
  value: FilterValue,
  label: string,
  checked: boolean,
  toggle: (on: boolean) => void,
)}
  {@const inputId = `${id}-${group}-${String(index)}`}
  <div class="value" class:empty={value.count === 0}>
    <input
      id={inputId}
      type="checkbox"
      {checked}
      onchange={(event) => {
        toggle(event.currentTarget.checked);
      }}
    />
    <label for={inputId}>
      <span class="name"><bdi>{label}</bdi></span>
      <span class="count" aria-hidden="true">{fmt.count(value.count)}</span>
      <span class="visually-hidden"
        >{t("missions.filter.count", {
          count: value.count,
          formatted: fmt.count(value.count),
        })}</span
      >
    </label>
  </div>
{/snippet}

<div class="filters" class:roomy>
  <fieldset>
    <legend>{t("missions.filter.states")}</legend>
    {#each filters.states as value, index (value.value)}
      {@render checkbox(
        "state",
        index,
        value,
        t(`lifecycle.${value.value}`),
        view.states.includes(value.value),
        (on) => {
          onchange({
            ...view,
            states: toggled(view.states, value.value, on),
          });
        },
      )}
    {/each}
  </fieldset>

  <fieldset>
    <legend>{t("missions.filter.rockets")}</legend>
    {#each filters.rockets as value, index (value.value)}
      {@render checkbox(
        "rocket",
        index,
        value,
        value.value === NOT_LISTED ? t("missions.notListed") : value.value,
        view.rockets.includes(value.value),
        (on) => {
          onchange({
            ...view,
            rockets: toggled(view.rockets, value.value, on),
          });
        },
      )}
    {/each}
  </fieldset>

  <fieldset>
    <legend>{t("missions.filter.launchSites")}</legend>
    {#each filters.launchSites as value, index (value.value)}
      {@render checkbox(
        "site",
        index,
        value,
        value.value === NOT_LISTED ? t("missions.notListed") : value.value,
        view.launchSites.includes(value.value),
        (on) => {
          onchange({
            ...view,
            launchSites: toggled(view.launchSites, value.value, on),
          });
        },
      )}
    {/each}
  </fieldset>

  <fieldset>
    <legend>{t("missions.filter.tZero")}</legend>
    <div class="days">
      <div>
        <label class="day" for="{id}-from">{t("missions.filter.from")}</label>
        <input
          id="{id}-from"
          bind:this={fields.from}
          type="date"
          value={view.from ?? ""}
          max={view.to}
          onchange={(event) => {
            typedDay("from", event.currentTarget);
          }}
          onblur={() => {
            fromAddress("from");
            onleave();
          }}
        />
      </div>
      <div>
        <label class="day" for="{id}-to">{t("missions.filter.to")}</label>
        <input
          id="{id}-to"
          bind:this={fields.to}
          type="date"
          value={view.to ?? ""}
          min={view.from}
          onchange={(event) => {
            typedDay("to", event.currentTarget);
          }}
          onblur={() => {
            fromAddress("to");
            onleave();
          }}
        />
      </div>
    </div>
  </fieldset>

  <fieldset>
    <legend>{t("missions.filter.reviewed")}</legend>
    {#each filters.reviewed as value, index (value.value)}
      {@render checkbox(
        "reviewed",
        index,
        value,
        t(`missions.filter.reviewedValue.${value.value}`),
        view.reviewed.includes(value.value),
        (on) => {
          onchange({
            ...view,
            reviewed: toggled(view.reviewed, value.value, on),
          });
        },
      )}
    {/each}
  </fieldset>
</div>

<style>
  .filters {
    display: grid;
    gap: var(--space-l);
  }

  fieldset {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-block-end: 0.375rem;
    padding: 0;
    font-weight: 650;
  }

  /* A value: its box, its name, and its count at the row's end. The label
     takes the whole row, so the pointer or a finger can press anywhere on
     it. */
  .value {
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }

  /* A box in the controls' colors, filled with the link color and ticked
     in the darkest navy when chosen (10.7:1). Under forced colors the
     browser's own box returns, in the system's colors. */
  .value input {
    flex: none;
    display: grid;
    place-content: center;
    inline-size: 1.125rem;
    block-size: 1.125rem;
    margin: 0;
    border: 1.5px solid var(--color-control-edge);
    border-radius: 0.2rem;
    background-color: var(--color-control);
    appearance: none;
    cursor: pointer;
  }

  .value input::before {
    content: "";
    inline-size: 0.625rem;
    block-size: 0.625rem;
    clip-path: polygon(14% 44%, 0 60%, 40% 100%, 100% 22%, 86% 8%, 40% 70%);
    background-color: var(--color-on-accent);
    scale: 0;
  }

  .value input:checked {
    border-color: var(--color-link);
    background-color: var(--color-link);
  }

  .value input:checked::before {
    scale: 1;
  }

  @media (forced-colors: active) {
    .value input {
      appearance: auto;
    }

    .value input::before {
      content: none;
    }
  }

  .value label {
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: var(--space-s);
    min-inline-size: 0;
    min-block-size: 2.125rem;
    padding-block: 0.3rem;
    box-sizing: border-box;
    cursor: pointer;
  }

  .name {
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .count {
    flex: none;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-variant-numeric: tabular-nums;
  }

  /* A value that would show nothing now is quieter, and can still be
     chosen or cleared. */
  .empty .name {
    color: var(--color-text-muted);
  }

  .days {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    gap: var(--space-xs);
  }

  .day {
    display: block;
    margin-block-end: 0.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  input[type="date"] {
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--control-size);
    margin: 0;
    padding-inline: var(--space-xs);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-m);
  }

  /* In the sheet each value is a row a finger's height, with a hairline
     under it. */
  .roomy {
    gap: var(--space-m);
  }

  .roomy .value {
    border-block-end: 1px solid var(--color-border);
  }

  .roomy .value label {
    min-block-size: var(--control-size);
    align-items: center;
  }
</style>
