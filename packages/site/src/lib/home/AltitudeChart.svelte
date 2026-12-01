<!--
  A chart of altitude against the mission clock over the first eleven
  minutes of a replay, one line for each booster, upper stage and ship
  (read-home.ts), each line ending where its vehicle was reported lost,
  with a cross there. Lines are told apart by their dashes and named at
  their ends, never by color alone. To assistive technology the chart is
  one picture with words: what each line reaches, and any loss.
-->
<script lang="ts">
  import type { Formatters } from "#lib/format.js";
  import { CHART_SECONDS } from "#lib/home/chart-span.js";
  import type { AltitudeLine } from "#lib/home/read-home.js";
  import { getTranslator } from "#lib/i18n.js";
  import { getUnitsPreference } from "#lib/units.svelte.js";

  interface Props {
    lines: readonly AltitudeLine[];
    missionName: string;
    formatters: Formatters;
  }

  const { lines, missionName, formatters }: Props = $props();

  const t = getTranslator();
  const units = getUnitsPreference();

  // The drawing's own units are CSS pixels: the box is as wide as the
  // chart's place, so its words stay their own size on a phone, 300 tall,
  // the plot inside it.
  let width = $state(760);
  const LEFT = 46;
  const right = $derived(width - 12);
  const TOP = 20;
  const BOTTOM = 266;
  const DASHES = ["", "7 5", "2 4", "10 4 2 4"];

  const metersPerUnit = $derived(units.units === "metric" ? 1000 : 1609.344);
  const unitName = $derived(
    units.units === "metric"
      ? t("home.feed.unitMetric")
      : t("home.feed.unitImperial"),
  );
  const highestM = $derived(
    Math.max(...lines.flatMap(({ points }) => points.map(([, m]) => m))),
  );
  /** The step between the altitude axis's lines, in the viewer's unit. */
  const step = $derived.by(() => {
    const top = highestM / metersPerUnit;
    return (
      [10, 25, 50, 100, 200, 500, 1000].find((each) => top / each <= 5) ?? 2000
    );
  });
  const topUnits = $derived(
    Math.max(step, Math.ceil(highestM / metersPerUnit / step) * step),
  );
  const x = (seconds: number) =>
    LEFT + (seconds / CHART_SECONDS) * (right - LEFT);
  const y = (meters: number) =>
    BOTTOM - (meters / metersPerUnit / topUnits) * (BOTTOM - TOP);
  const altitudeTicks = $derived(
    Array.from({ length: topUnits / step + 1 }, (_, index) => index * step),
  );
  // A mark every two minutes, or every four where the chart is narrow.
  const clockTicks = $derived(
    Array.from({ length: 6 }, (_, index) => index * 120).filter(
      (seconds) => width >= 560 || seconds % 240 === 0,
    ),
  );

  const clock = (seconds: number) =>
    t("clock.fromTZero", { time: formatters.missionClock(seconds).time });

  const said = $derived.by(() => {
    const each = lines.map((line) => {
      const reaches = formatters.distance(
        Math.max(...line.points.map(([, m]) => m)),
        units.units,
      );
      return line.lostAt === undefined
        ? t("home.feed.lineClimbs", { vehicle: line.name, altitude: reaches })
        : t("home.feed.lineLost", {
            vehicle: line.name,
            altitude: reaches,
            clock: clock(line.lostAt[0]),
          });
    });
    return t("home.feed.chartSays", {
      vehicles: lines.map(({ name }) => name),
      mission: missionName,
      lines: each.join(" "),
    });
  });
</script>

<div class="chart" bind:clientWidth={width}>
  <svg viewBox="0 0 {width} 300" role="img" aria-label={said}>
    <text class="unit" x={LEFT - 8} y={TOP - 8} text-anchor="end"
      >{unitName}</text
    >
    {#each altitudeTicks as tick (tick)}
      <line
        class="grid"
        x1={LEFT}
        x2={right}
        y1={y(tick * metersPerUnit)}
        y2={y(tick * metersPerUnit)}
      />
      <text
        class="tick"
        x={LEFT - 8}
        y={y(tick * metersPerUnit) + 4}
        text-anchor="end">{formatters.count(tick)}</text
      >
    {/each}
    {#each clockTicks as seconds (seconds)}
      <text class="tick" x={x(seconds)} y={BOTTOM + 22} text-anchor="middle"
        >{clock(seconds)}</text
      >
    {/each}
    {#each lines as line, index (line.vehicleId)}
      {@const end = line.points.at(-1)}
      <polyline
        class="line"
        stroke-dasharray={DASHES[index % DASHES.length]}
        points={line.points
          .map(([s, m]) => `${String(x(s))},${String(y(m))}`)
          .join(" ")}
      />
      {#if line.lostAt !== undefined}
        {@const [s, m] = line.lostAt}
        <path class="cross" d="M{x(s) - 5} {y(m) - 5}l10 10m0 -10l-10 10" />
        <!-- After the cross, on one line, or where the chart is narrow on
             two, the time under the words. -->
        {#if right - x(s) > 190}
          <text class="note" x={x(s) + 9} y={y(m) - 8}
            >{t("home.feed.lost", { clock: clock(s) })}</text
          >
        {:else}
          <text class="note" x={x(s) + 9} y={y(m) - 22}
            ><tspan
              >{t("outcome.reported", {
                outcome: t("outcome.name.lost"),
              })}</tspan
            ><tspan x={x(s) + 9} dy="14">{clock(s)}</tspan></text
          >
        {/if}
      {/if}
      {#if end !== undefined && line.lostAt === undefined}
        <text
          class="name"
          x={Math.min(x(end[0]), right)}
          y={y(end[1]) - 10}
          text-anchor="end">{line.name}</text
        >
      {:else if end !== undefined}
        {@const top = line.points.reduce((a, b) => (b[1] > a[1] ? b : a))}
        <!-- Beside its highest point, after it, clear of the lines that
             go on climbing. -->
        <text class="name" x={x(top[0]) + 12} y={y(top[1]) - 12}
          >{line.name}</text
        >
      {/if}
    {/each}
  </svg>
</div>

<style>
  svg {
    display: block;
    inline-size: 100%;
    block-size: auto;
    overflow: visible;
    /* The axes run from T-zero rightward, whatever the text's direction. */
    direction: ltr;
  }

  .grid {
    stroke: var(--color-border);
  }

  .tick,
  .unit {
    fill: var(--color-text-muted);
    font-size: 12px;
  }

  .line {
    fill: none;
    stroke: var(--color-text);
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .cross {
    fill: none;
    stroke: var(--color-text);
    stroke-width: 1.75;
  }

  .note {
    fill: var(--color-text);
    font-size: 12px;
  }

  .name {
    fill: var(--color-text);
    font-size: 13px;
    font-weight: 600;
  }

  /* A line that passes under words never cuts through them. */
  .name,
  .note {
    paint-order: stroke;
    stroke: var(--color-space);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
</style>
