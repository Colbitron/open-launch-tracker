<!--
  The home page's countdown to T-zero, or after it the mission clock: "T−"
  on its own, then days, hours, minutes and seconds, each figure over its
  word. To assistive technology it is one phrase, such as "T-zero in 3
  days, 16 hours and 10 minutes.", which leaves out the seconds and so
  changes at most once a minute; the figures themselves are hidden from
  it, so that it never hears "T, 3, days, 16, hours" or a number changing
  every second. In a hold the figures stand at the held value.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import { missionClockParts } from "#lib/mission-clock-parts.js";
  import type { Formatters } from "#lib/format.js";

  interface Props {
    tZeroMs: number;
    /** The present, in milliseconds since the Unix epoch. */
    presentMs: number;
    /**
     * Where the countdown is held, in seconds on the mission clock, while
     * the status file reports a hold; the figures then stand still there.
     */
    heldAtSeconds?: number | undefined;
    formatters: Formatters;
  }

  const { tZeroMs, presentMs, heldAtSeconds, formatters }: Props = $props();

  const t = getTranslator();

  const parts = $derived(
    missionClockParts(heldAtSeconds ?? (presentMs - tZeroMs) / 1000),
  );
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const figures = $derived([
    { value: String(parts.days), unit: "days", count: parts.days },
    { value: twoDigits(parts.hours), unit: "hours", count: parts.hours },
    { value: twoDigits(parts.minutes), unit: "minutes", count: parts.minutes },
    { value: twoDigits(parts.seconds), unit: "seconds", count: parts.seconds },
  ] as const);

  // The spoken phrase, in whole minutes, so that it changes once a minute.
  const said = $derived.by(() => {
    const { beforeTZero, days, hours, minutes } = parts;
    const spoken: string[] = [];
    if (days > 0) {
      spoken.push(
        t("home.countdown.partDays", {
          count: days,
          formatted: formatters.count(days),
        }),
      );
    }
    if (hours > 0) {
      spoken.push(
        t("home.countdown.partHours", {
          count: hours,
          formatted: formatters.count(hours),
        }),
      );
    }
    if (minutes > 0) {
      spoken.push(
        t("home.countdown.partMinutes", {
          count: minutes,
          formatted: formatters.count(minutes),
        }),
      );
    }
    if (heldAtSeconds !== undefined) {
      return spoken.length === 0
        ? t("home.countdown.saysHeldSoon")
        : t("home.countdown.saysHeld", { parts: spoken });
    }
    if (spoken.length === 0) {
      return beforeTZero
        ? t("home.countdown.saysBeforeSoon")
        : t("home.countdown.saysAfterSoon");
    }
    return beforeTZero
      ? t("home.countdown.saysBefore", { parts: spoken })
      : t("home.countdown.saysAfter", { parts: spoken });
  });
</script>

<p class="visually-hidden">{said}</p>
<div class="count" aria-hidden="true">
  <span class="sign"
    >{parts.beforeTZero
      ? t("home.countdown.before")
      : t("home.countdown.after")}</span
  >
  {#each figures as figure (figure.unit)}
    <span class="part">
      <span class="figure">{figure.value}</span>
      <span class="unit"
        >{t(`home.countdown.${figure.unit}`, { count: figure.count })}</span
      >
    </span>
  {/each}
</div>

<style>
  /* The figures keep their width as they change, and the row stays on one
     line on a phone 320 CSS pixels wide. In right-to-left text the row
     still reads T−, days, hours, minutes, seconds from the start. */
  .count {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0 clamp(0.6rem, 0.4rem + 1vw, 1.1rem);
    margin-block-start: 1.25rem;
    font-variant-numeric: tabular-nums;
  }

  .sign,
  .figure {
    font-family: var(--font-display);
    font-size: clamp(2.2rem, 1.5rem + 2.2vw, 3.4rem);
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.01em;
  }

  /* T− in the muted color, so that the figures read as the figures. Its
     foot is level with theirs, above the words under them. */
  .sign {
    padding-block-end: calc(var(--text-s) * 1.5 + 0.3rem);
    color: var(--color-text-muted);
  }

  .part {
    display: grid;
    justify-items: start;
  }

  .unit {
    margin-block-start: 0.3rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }
</style>
