<!--
  The state of every source, on the status page (docs/spec/site.md,
  "Pages"; docs/spec/live-mode.md, "Source state"), from the sources file
  the publisher writes (docs/published-files.md, "The sources file"): a
  sentence that sums up, one line for each source in the mission page's
  own words, and when the file was read.

  The file is read when the page opens, and again a minute after each read
  (`POLL_INTERVAL_MS.otherwise`, the mission page's outside a live
  window), backing off while reads fail as the mission page does, and not
  at all while the page is hidden or the browser is offline. The ages are
  counted from the server's time, never the viewer's clock, again four
  times a second; until a read has given the server's time nothing is
  shown. Neither the sentence nor the lines are a live region: the
  mission page's announcer (SourceStatesAnnouncer.svelte) is the one
  thing that speaks, once for each change of a source's state.

  What it shows besides: that the state is not published yet, while the
  data host has no file; that it cannot be shown, with "Try again", while
  the first read fails; that what is shown may be out of date, above the
  lines and their state when last read, once two reads in a row have
  failed after a good one; and that the page must be reloaded, for a file
  newer than this build.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import type { SourcesState } from "@open-launch-tracker/flight-model";
  import { viewerFormatters } from "#lib/format.js";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import {
    POLL_INTERVAL_MS,
    waitBeforeReadingMs,
  } from "#lib/mission-page/live-window.js";
  import {
    latestServerPresentMs,
    presentShownMs,
    serverClockAfter,
  } from "#lib/mission-page/server-time.js";
  import type { ServerClock } from "#lib/mission-page/server-time.js";
  import SourceStatesAnnouncer from "#lib/mission-page/SourceStatesAnnouncer.svelte";
  import { publishedAreaRoot } from "#lib/published/area.js";
  import { judgeSourcesFile, summaryOf } from "#lib/source-state.js";
  import type { SourcesPresent } from "#lib/source-state.js";
  import { statusPageLine } from "#lib/source-state-words.js";
  import { ReadWhenSeen } from "#lib/status-page/read-when-seen.js";

  const t = getTranslator();

  /** How often the lines are counted again, in milliseconds. */
  const COUNT_EVERY_MS = 250;
  /** Reads in a row that fail after a good one before the page says so. */
  const FAILURES_BEFORE_STALE = 2;

  type Phase =
    "reading" | "shown" | "not-published" | "unreadable" | "newer-version";

  let phase = $state<Phase>("reading");
  let file = $state.raw<SourcesState>();
  let formatters = $state.raw<Formatters>();
  let clock = $state.raw<ServerClock>();
  /** The present when the file was last read, for its state when last read. */
  let readPresent = $state.raw<SourcesPresent>();
  /** This computer's clock when the file was last read. */
  let readAtMs = $state<number>();
  let failuresSinceGood = $state(0);
  let nowMs = $state(0);
  /** What "Try again" does, once the page has mounted. */
  const controls: { readNow: () => void } = {
    readNow: () => undefined,
  };

  const stale = $derived(
    file !== undefined && failuresSinceGood >= FAILURES_BEFORE_STALE,
  );
  const present = $derived.by((): SourcesPresent | undefined => {
    if (clock === undefined) return undefined;
    const latestMs = latestServerPresentMs(clock, nowMs);
    return latestMs === undefined
      ? undefined
      : { presentMs: presentShownMs(clock, nowMs), latestMs };
  });
  // Out of date, the lines stand as they were when last read, rather than
  // age on into states the sources may not be in.
  const judgedAt = $derived(stale ? readPresent : present);
  const lines = $derived(
    file === undefined || judgedAt === undefined
      ? []
      : judgeSourcesFile(file.sources, judgedAt),
  );
  const summary = $derived(summaryOf(lines));
  const judged = $derived(
    lines.flatMap((line) => (line.kind === "state" ? [line.judged] : [])),
  );

  const summaryWords = $derived.by(() => {
    const { count, pressing, shapeChanged } = summary;
    if (count === 0) return t("status.summary.none");
    const when = stale ? "WhenRead" : "";
    if (pressing === 0) return t(`status.summary.allOk${when}`, { count });
    const kind = shapeChanged ? "changed" : "pressing";
    return t(`status.summary.${kind}${when}`, {
      count: pressing,
      total: count,
    });
  });

  onMount(() => {
    formatters = viewerFormatters();
    nowMs = Date.now();
    const counting = setInterval(() => {
      nowMs = Date.now();
    }, COUNT_EVERY_MS);
    const root = publishedAreaRoot(PUBLISHED_FILES_ADDRESS, location.origin);
    let badInARow = 0;
    let next: ReturnType<typeof setTimeout> | undefined;
    let reading: AbortController | undefined;
    let stopped = false;
    // A read that falls due while hidden or offline, as the first one of
    // a page opened in a background tab, waits for the page to be seen
    // again, or the connection to come back.
    const reads = new ReadWhenSeen(() => !document.hidden && navigator.onLine);

    const schedule = () => {
      clearTimeout(next);
      if (stopped) return;
      next = setTimeout(
        () => {
          read();
        },
        waitBeforeReadingMs(
          POLL_INTERVAL_MS.otherwise,
          badInARow,
          Math.random(),
        ),
      );
    };

    const read = () => {
      if (stopped || !reads.wanted()) return;
      clearTimeout(next);
      reading?.abort();
      const given = new AbortController();
      reading = given;
      const askedAtMs = Date.now();
      import("#lib/status-page/read-sources-file.js")
        .then(({ readSourcesFile }) => readSourcesFile(root, given.signal))
        .then(
          (result) => {
            const answeredAtMs = Date.now();
            if (result.outcome === "read") {
              badInARow = 0;
              failuresSinceGood = 0;
              file = result.value;
              readAtMs = answeredAtMs;
              if (result.serverTime !== undefined) {
                clock = serverClockAfter(clock, {
                  ...result.serverTime,
                  askedAtMs,
                  answeredAtMs,
                });
              }
              const latestMs = latestServerPresentMs(clock, answeredAtMs);
              readPresent =
                latestMs === undefined
                  ? undefined
                  : {
                      presentMs: presentShownMs(clock, answeredAtMs),
                      latestMs,
                    };
              phase = "shown";
            } else if (result.outcome === "newer-version") {
              phase = "newer-version";
              stopped = true;
              return;
            } else {
              badInARow += 1;
              if (file === undefined) {
                phase =
                  result.outcome === "not-found"
                    ? "not-published"
                    : "unreadable";
              } else {
                failuresSinceGood += 1;
              }
            }
            schedule();
          },
          () => {
            // Given up, for a newer read, or because the page has gone; or
            // the code to read the file did not arrive, which the next
            // read tries again.
            if (reading === given && !stopped) {
              badInARow += 1;
              if (file === undefined) phase = "unreadable";
              schedule();
            }
          },
        );
    };
    controls.readNow = () => {
      badInARow = 0;
      read();
    };

    const returned = () => {
      if (!stopped && reads.resumed()) read();
    };
    document.addEventListener("visibilitychange", returned);
    window.addEventListener("online", returned);
    read();
    return () => {
      stopped = true;
      clearInterval(counting);
      clearTimeout(next);
      reading?.abort();
      document.removeEventListener("visibilitychange", returned);
      window.removeEventListener("online", returned);
    };
  });
</script>

{#if phase === "not-published"}
  <div class="boxed"><p>{t("status.notPublished")}</p></div>
{:else if phase === "unreadable"}
  <div class="boxed">
    <p>{t("status.unreadable")}</p>
    <div class="actions">
      <button
        class="button main"
        type="button"
        onclick={() => {
          controls.readNow();
        }}>{t("missionPage.tryAgain")}</button
      >
    </div>
  </div>
{:else if phase === "newer-version"}
  <div class="boxed">
    <p>{t("status.newerVersion")}</p>
    <div class="actions">
      <button
        class="button main"
        type="button"
        onclick={() => {
          location.reload();
        }}>{t("missionPage.reload")}</button
      >
    </div>
  </div>
{:else if formatters !== undefined && lines.length > 0}
  <p class="lede">{summaryWords}</p>
  {#if stale}
    <p class="boxed">{t("status.stale")}</p>
  {/if}
  <h2 class="visually-hidden">{t("sourceState.heading")}</h2>
  <ul class="sources">
    {#each lines as line (line.kind === "state" ? line.judged.source : line.source)}
      <li
        class:pressing={line.kind === "shape-changed" ||
          (line.kind === "state" && line.judged.state !== "ok")}
      >
        {statusPageLine(t, formatters, line)}
      </li>
    {/each}
  </ul>
  {#if readAtMs !== undefined}
    <p class="as-of">
      {t("status.asOf", {
        age: formatters.timeSpan(Math.max(0, nowMs - readAtMs) / 1000),
      })}
    </p>
  {/if}
{/if}
<SourceStatesAnnouncer {judged} presentMs={judgedAt?.presentMs} {formatters} />

<style>
  /* One line for each source, hanging from a spine that is lit where a
     source is late, not answering or answering in another form; the
     words say which, so nothing rests on the color or the spine. */
  .sources {
    margin: var(--space-l) 0 0;
    padding: 0;
    list-style: none;
    color: var(--color-text-muted);
    font-size: var(--text-read);
    font-variant-numeric: tabular-nums;
  }

  .sources li {
    margin: 0;
    padding: 0.4375rem 0 0.4375rem var(--space-m);
    border-inline-start: 0.1875rem solid var(--color-border);
  }

  .sources .pressing {
    border-inline-start-color: var(--color-text);
    color: var(--color-text);
  }

  .as-of {
    margin-block-start: var(--space-s);
    color: var(--color-text-muted);
    font-size: var(--text-m);
    font-variant-numeric: tabular-nums;
  }

  /* Something that went wrong, or a control: a control's edge. */
  .boxed {
    box-sizing: border-box;
    margin-block-start: var(--space-m);
    padding: var(--space-m);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
  }

  .boxed > p {
    margin: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs) var(--space-s);
    margin-block-start: var(--space-s);
  }

  @media (forced-colors: active) {
    .sources .pressing {
      border-inline-start-color: CanvasText;
    }
  }
</style>
