/**
 * The state of each source a status file names, such as "SpaceX timing:
 * OK, updated 4 sec ago" (docs/spec/live-mode.md, "Source state"): how
 * long ago the source last answered, against the page's present, and
 * whether that is as often as the source is read, a read late, or longer.
 *
 * The mission page shows it while the mission is in its live window, from
 * the status file; the status page shows every source, from the sources
 * file (`judgeSourcesFile`). Nothing here reads a clock:
 * the present is passed in, and on the mission page it is the server's
 * time (server-time.ts), never the viewer's clock.
 *
 * **The thresholds are the project's choice,** not the spec's. Each source is judged against the cadence its fetch job reads it
 * at (packages/convex/README.md, "Cadence" under the SpaceX fetch jobs and
 * under the Launch Library 2 fetch job; docs/spec/data-sources.md), and an
 * allowance for the planner's own step: OK until one read is missed (one
 * cadence and the allowance), late until two are (two cadences and the
 * allowance), and not answering after that. For the two timing sources the
 * point at which a source is not answering is the countdown interpreter's
 * "too old" inside a live window (live-mode.md, "Detection rules, version
 * 1"): 3 minutes for SpaceX's countdown file and 65 for Launch Library 2,
 * so that the line says "not answering" when that source has stopped being
 * a timing source for that reason.
 *
 * Which cadence applies. Inside a live window the fetch jobs read fast, by
 * their own windows, which open an hour before the T-zero they read, as the
 * page's does. After a scrub of the current attempt SpaceX's fetch jobs no
 * longer hold one open for it, since the countdown file then gives no
 * T-zero or a later one, so SpaceX's files whose fast cadence follows the
 * countdown file's T-zero are judged on their slow cadence alone, as the
 * countdown interpreter judges a countdown file with no T-zero (21
 * minutes). Launch Library 2 is not: its job reads fast for as long as
 * Launch Library 2 still lists the scrubbed T-zero, and the interpreter
 * measures it from that T-zero's window, so the worse of its fast and slow
 * states still stands; where Launch Library 2 has moved its time away, the
 * line is then harsher than the interpreter, never milder. Launch
 * Library 2's fast reads end 3 hours after T-zero, where its job's window
 * closes (packages/convex/src/launch-library-2/cadence.ts,
 * `isInsideLiveWindow`), however long the page's window runs; from then
 * it is judged on its slow cadence.
 *
 * From the window's opening, as the countdown interpreter does. A source
 * read slowly before the window cannot have answered at the fast cadence
 * yet when it opens: a countdown file read 9 minutes before the opening
 * is current until 3 minutes after it, by the interpreter's deadline,
 * `max(read, opening) + 3 min` (packages/convex/src/live-timing/
 * countdown-rules.ts, `countdownReadDeadline`; launch-library-2-rules.ts
 * likewise, with 65 minutes). So on the fast cadence a source is judged
 * from the later of its answer and the window's opening, and on the slow
 * cadence from its answer too, and the worse of the two stands, as the
 * interpreter takes the earlier of its two deadlines. The words still give
 * the real age: "SpaceX timing: OK, updated 9 min 0 sec ago".
 *
 * A known limit: one T-zero for every source. The interpreter times each
 * source from that source's own T-zero (`countdownReadDeadline` from the
 * countdown entry's, `assessLaunchLibrary2` from Launch Library 2's
 * `net`); the status file carries one T-zero, the timing source's, and
 * the window here opens an hour before it for every source. Where the
 * other source gives the timing and the two T-zeros differ, the line can
 * say OK for a source the interpreter already takes as too old: SpaceX
 * timing up to 2 minutes OK and 1 late, when Launch Library 2's time is
 * more than about a minute later than SpaceX's; Launch Library 2 OK for
 * the first 35 minutes of the window and late until 65, when its own time
 * is more than 30 minutes earlier than the status file's, which can be
 * hours past the interpreter's "too old". A source whose own T-zero is
 * later than the status file's by more than its fast "not answering" span
 * can be called not answering while the interpreter takes it as current.
 * Any rule from one T-zero shows a false state somewhere; closing it needs
 * each source's own T-zero in the status file, a change of the published
 * format not yet decided (packages/site/README.md, "The state of
 * the sources", "A known limit"). The status page judges every source on
 * its cadence between live windows, so it does not meet it.
 */
import type {
  LifecycleState,
  SourceId,
  SourceRecord,
} from "@open-launch-tracker/flight-model";

/** How a source stands: answering as often as it is read, a read late, or longer. */
export type SourceState = "ok" | "late" | "not-answering";

/** How often a source is read, in milliseconds. */
export interface SourceCadence {
  /** Inside a live window. */
  readonly liveMs: number;
  /** Outside one, and for SpaceX's files after a scrub of the current attempt. */
  readonly otherwiseMs: number;
  /** How late a read may come before it counts as missed. */
  readonly allowanceMs: number;
  /**
   * Read only while the mission is Active: before liftoff the source is
   * not read at all, so it has no state to judge.
   */
  readonly onlyWhileActive?: true;
  /**
   * How long after T-zero the fetch job's own live window, and so its fast
   * cadence, lasts, where that is shorter than the page's window.
   */
  readonly fastUntilAfterTZeroMs?: number;
  /**
   * The fetch job's live window follows the T-zero SpaceX's countdown file
   * gives, so it reads slowly after a scrub of the current attempt.
   */
  readonly fastFollowsCountdown?: true;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Each source's cadence, as its fetch job reads it. The project's reading
 * of those jobs, with an allowance of a minute, the SpaceX planner's step,
 * and of five minutes for Launch Library 2, the countdown interpreter's
 * "the planner's five minutes", which CelesTrak's and Horizons' jobs,
 * each run by a cron job at a fixed time, share.
 */
export const SOURCE_CADENCES: Readonly<Record<SourceId, SourceCadence>> = {
  // Every minute from an hour before T-zero, every 10 minutes otherwise.
  "spacex-countdown": {
    liveMs: MINUTE_MS,
    otherwiseMs: 10 * MINUTE_MS,
    allowanceMs: MINUTE_MS,
    fastFollowsCountdown: true,
  },
  // Hourly, inside a live window too.
  "spacex-mission-list": {
    liveMs: HOUR_MS,
    otherwiseMs: HOUR_MS,
    allowanceMs: MINUTE_MS,
  },
  // Every 5 minutes inside the mission's live window, hourly otherwise.
  "spacex-mission-detail": {
    liveMs: 5 * MINUTE_MS,
    otherwiseMs: HOUR_MS,
    allowanceMs: MINUTE_MS,
    fastFollowsCountdown: true,
  },
  // Every minute while the mission is Active in its live window.
  "spacex-vehicle-tracker": {
    liveMs: MINUTE_MS,
    otherwiseMs: MINUTE_MS,
    allowanceMs: MINUTE_MS,
    onlyWhileActive: true,
    fastFollowsCountdown: true,
  },
  // Each query every 30 minutes inside a live window, 12 hours otherwise;
  // its job's window closes 3 hours after T-zero, since a stored launch is
  // not matched to a mission and so has no last planned event.
  "launch-library-2": {
    liveMs: 30 * MINUTE_MS,
    otherwiseMs: 12 * HOUR_MS,
    allowanceMs: 5 * MINUTE_MS,
    fastUntilAfterTZeroMs: 3 * HOUR_MS,
  },
  // Its job runs twice a day, at 09:17 and 21:17 UTC (packages/convex,
  // crons.ts), and asks once for each launch that has come due, so it is
  // judged from the later of its last answer and the last run that found
  // nothing to ask (`judgeSourcesFile`).
  celestrak: {
    liveMs: 12 * HOUR_MS,
    otherwiseMs: 12 * HOUR_MS,
    allowanceMs: 5 * MINUTE_MS,
  },
  // Its job runs once a day, at 07:23 UTC, while Roman is Active
  // (packages/convex, crons.ts), and is judged as CelesTrak is.
  "jpl-horizons": {
    liveMs: 24 * HOUR_MS,
    otherwiseMs: 24 * HOUR_MS,
    allowanceMs: 5 * MINUTE_MS,
  },
};

/**
 * The sources in the order they are shown: the order of the table above,
 * which is the library's (`SOURCE_IDS`). Taken from the table, so that this
 * module needs nothing of the library at run time, and the development aid
 * can use it from the dev server's own configuration.
 */
const SOURCE_ORDER = Object.keys(SOURCE_CADENCES) as readonly SourceId[];

/** The state of a source last answered `ageMs` ago, read every `cadenceMs`. */
export function sourceState(
  ageMs: number,
  cadenceMs: number,
  allowanceMs: number,
): SourceState {
  if (ageMs < cadenceMs + allowanceMs) return "ok";
  if (ageMs < 2 * cadenceMs + allowanceMs) return "late";
  return "not-answering";
}

/** One source, judged. */
export interface SourceJudged {
  readonly source: SourceId;
  readonly state: SourceState;
  /**
   * How long ago it last answered, in milliseconds, and never less than
   * none: a present a little behind the server's time can come before an
   * answer the status file already holds.
   */
  readonly ageMs: number;
}

/** The live window the fetch jobs read fast in. */
export interface FastWindow {
  /** Its opening, an hour before T-zero. */
  readonly opensMs: number;
  /** T-zero, from which a job's own window closing is reckoned. */
  readonly tZeroMs: number;
  /**
   * The current attempt is scrubbed: SpaceX's fetch jobs read slowly
   * (`fastFollowsCountdown`).
   */
  readonly scrubbed: boolean;
}

/** What the cadence depends on besides the source. */
export interface SourceContext {
  readonly lifecycleState: LifecycleState;
  /**
   * The live window the fetch jobs read fast in; undefined where the
   * status file has no T-zero.
   */
  readonly fastWindow: FastWindow | undefined;
}

/** The present, as a page knows it from the status file's responses. */
export interface SourcesPresent {
  /** The present shown, which ages are counted from. */
  readonly presentMs: number;
  /**
   * The latest the present can be, with a leeway for the clocks of the
   * machines between (server-time.ts, `latestServerPresentMs`): an answer
   * later than this cannot have happened yet.
   */
  readonly latestMs: number;
}

const STATES_IN_ORDER: readonly SourceState[] = ["ok", "late", "not-answering"];

const worse = (a: SourceState, b: SourceState): SourceState =>
  STATES_IN_ORDER.indexOf(a) >= STATES_IN_ORDER.indexOf(b) ? a : b;

/**
 * The state of a source last answered at `answeredMs`, at `presentMs`:
 * on its slow cadence from the answer, and, while its job reads it fast,
 * the worse of that and its fast cadence from the later of the answer and
 * the window's opening.
 */
function stateAt(
  cadence: SourceCadence,
  answeredMs: number,
  presentMs: number,
  window: FastWindow | undefined,
): SourceState {
  const slow = sourceState(
    presentMs - answeredMs,
    cadence.otherwiseMs,
    cadence.allowanceMs,
  );
  if (
    window === undefined ||
    (cadence.fastFollowsCountdown === true && window.scrubbed) ||
    (cadence.fastUntilAfterTZeroMs !== undefined &&
      presentMs >= window.tZeroMs + cadence.fastUntilAfterTZeroMs)
  ) {
    return slow;
  }
  return worse(
    slow,
    sourceState(
      presentMs - Math.max(answeredMs, window.opensMs),
      cadence.liveMs,
      cadence.allowanceMs,
    ),
  );
}

/**
 * Every source a status file names that can be judged, in the library's
 * order of sources, at `presentMs`. A source the library does not know
 * never reaches here, since its reader ignores it; and only the sources of
 * the table above are looked up, so nothing else would be shown either. A
 * source read only while the mission is Active is left out before that.
 *
 * A source whose answer is later than the latest the present can be is
 * left out too: such an answer has not happened, so only a wrong writer
 * or a bug gives one (the status composer drops them), and counted as no
 * time ago it would read "OK, updated 0 sec ago" for ever. The bound is
 * the one a report from the future is judged by, the upper bound of the
 * server's time with `REPORT_LEEWAY_MS`, a second: the present shown tends
 * to the lower bound, which behind a cache that keeps the origin's `Date`
 * lies seconds behind, so an answer just published can lie after it and
 * must still be shown. An answer between the two is counted as no time
 * ago.
 */
export function judgeSources(
  lastAnsweredMs: Readonly<Partial<Record<SourceId, number>>>,
  { presentMs, latestMs }: SourcesPresent,
  { lifecycleState, fastWindow }: SourceContext,
): SourceJudged[] {
  const judged: SourceJudged[] = [];
  for (const source of SOURCE_ORDER) {
    const answeredMs = lastAnsweredMs[source];
    if (
      answeredMs === undefined ||
      !Number.isFinite(answeredMs) ||
      answeredMs > latestMs
    ) {
      continue;
    }
    const cadence = SOURCE_CADENCES[source];
    if (cadence.onlyWhileActive === true && lifecycleState !== "Active") {
      continue;
    }
    judged.push({
      source,
      state: stateAt(cadence, answeredMs, presentMs, fastWindow),
      ageMs: Math.max(0, presentMs - answeredMs),
    });
  }
  return judged;
}

/**
 * How late the status page can learn of an answer, in milliseconds,
 * besides the cadence and allowance it is judged by: the 5 minutes the
 * publisher gathers notes before writing the sources file (packages/convex,
 * `GATHER_MS` in src/sources-file/rules.ts), the page's own read every
 * minute, and the file's half minute in a cache (`SOURCES_FILE_MAX_AGE_S`).
 * Six and a half minutes, kept beside those as this table is beside the
 * fetch jobs' cadences.
 */
export const STATUS_PAGE_LAG_MS = 5 * MINUTE_MS + MINUTE_MS + 30_000;

/** One line of the status page. */
export type StatusPageLine =
  /** A source judged, in the mission page's words. */
  | { readonly kind: "state"; readonly judged: SourceJudged }
  /** A source whose newest answer changed shape: its last good data is shown. */
  | { readonly kind: "shape-changed"; readonly source: SourceId }
  /** A source with no answer recorded on this deployment. */
  | { readonly kind: "not-read-yet"; readonly source: SourceId }
  /**
   * The vehicle tracker, read only while a mission is Active, when it is
   * not answering now: between launches, the usual case.
   */
  | { readonly kind: "read-only-while-active"; readonly source: SourceId };

/**
 * Every source the sources file can name, in the library's order, for the
 * status page at `presentMs` (packages/site/README.md, "The status page").
 *
 * Each is judged on its cadence between live windows, as the fetch jobs
 * read it, with {@link STATUS_PAGE_LAG_MS} added to its allowance: inside
 * a live window the jobs read faster, and the mission page judges that,
 * every 5 seconds from the status file. A source whose job asks only when
 * something is due, CelesTrak's and Horizons', is judged from the later of
 * its last answer and the last run that found nothing to ask; its age is
 * still its last answer's, as the mission page gives the real age at a
 * window's opening. The vehicle tracker, read every minute only while a
 * mission is Active, is shown judged only while it is OK, and otherwise
 * as read only then. A time later than the latest the present can be has
 * not happened, and is not counted, as on the mission page.
 */
export function judgeSourcesFile(
  sources: Readonly<Partial<Record<SourceId, SourceRecord>>>,
  { presentMs, latestMs }: SourcesPresent,
): StatusPageLine[] {
  const happened = (ms: number | undefined) =>
    ms !== undefined && Number.isFinite(ms) && ms <= latestMs ? ms : undefined;
  return SOURCE_ORDER.map((source): StatusPageLine => {
    const record = sources[source];
    if (record?.shapeChanged === true) return { kind: "shape-changed", source };
    const answeredMs = happened(record?.lastAnsweredMs);
    const tracker = SOURCE_CADENCES[source].onlyWhileActive === true;
    if (answeredMs === undefined) {
      return tracker
        ? { kind: "read-only-while-active", source }
        : { kind: "not-read-yet", source };
    }
    const cadence = SOURCE_CADENCES[source];
    const fromMs = Math.max(
      answeredMs,
      happened(record?.lastNothingToAskMs) ?? answeredMs,
    );
    const state = sourceState(
      presentMs - fromMs,
      cadence.otherwiseMs,
      cadence.allowanceMs + STATUS_PAGE_LAG_MS,
    );
    if (tracker && state !== "ok") {
      return { kind: "read-only-while-active", source };
    }
    return {
      kind: "state",
      judged: { source, state, ageMs: Math.max(0, presentMs - answeredMs) },
    };
  });
}

/** How the status page sums the lines up. */
export interface StatusPageSummary {
  /** Lines that say how a source stands: judged, or changed in shape. */
  readonly count: number;
  /** Of those, the late, the not answering and the changed in shape. */
  readonly pressing: number;
  /** Whether any of those is a changed shape. */
  readonly shapeChanged: boolean;
}

export function summaryOf(lines: readonly StatusPageLine[]): StatusPageSummary {
  let count = 0;
  let pressing = 0;
  let shapeChanged = false;
  for (const line of lines) {
    if (line.kind === "shape-changed") {
      count += 1;
      pressing += 1;
      shapeChanged = true;
    } else if (line.kind === "state") {
      count += 1;
      if (line.judged.state !== "ok") pressing += 1;
    }
  }
  return { count, pressing, shapeChanged };
}
