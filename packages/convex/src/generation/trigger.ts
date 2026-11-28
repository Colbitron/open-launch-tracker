/**
 * When the scheduled tick runs the generation job (`generation:tick`, every
 * 5 minutes): only when an input it reads has been stored again with new
 * content, or a moment its result depends on has come, with a gap between
 * runs and a floor under them. Pure; convex/generation.ts and
 * convex/generationSchedule.ts read and keep what it needs. See "On a
 * schedule: the trigger" under "The generation job" in the package README.
 */
import { LIFTOFF_READ_DELAY_MS } from "../live-timing";
import type { GenerationResult, StoredLaunch } from "./upcoming";

const HOUR = 3_600_000;

/** Must be exactly "on" for the tick to run the job. */
export const GENERATION_SCHEDULED = "GENERATION_SCHEDULED";

/** Whether the tick may run the job, from the deployment's settings; off unless "on". */
export function readGenerationScheduled(
  env: Readonly<Record<string, string | undefined>>,
): { on: true } | { on: false; reason: string } {
  return env[GENERATION_SCHEDULED] === "on"
    ? { on: true }
    : {
        on: false,
        reason: `The scheduled generation job is off: the environment variable ${GENERATION_SCHEDULED} is not "on", so the tick reads nothing and runs nothing.`,
      };
}

/**
 * At least this long between two runs started for a changed input: 2 hours,
 * the project's choice. A run reads the whole mission list, about 0.4 MB,
 * so an input that changed at every tick would otherwise make 288 runs a
 * day; at 2 hours that is at most 12 a day, about 0.3 GB a month with the
 * ticks, inside the free plan's 1 GB beside the other jobs. A partly read
 * mission list is stored again at every fetch, an hour apart, and so is the
 * worst case the gap is sized for. The moments below are not held by it.
 */
export const MIN_RUN_GAP_MS = 2 * HOUR;

/**
 * A run at least this often whatever the inputs: 6 hours, the project's
 * choice. It catches what no stored version shows: a push that changed the
 * generator's code, the job's own alerts a day's cap held back, and runs
 * older than 30 days to delete.
 */
export const FLOOR_MS = 6 * HOUR;

/**
 * The stored versions of what a run reads, as a tick sees them. A version
 * is `null` for an input not completely stored; the countdown file's is
 * that of `spacexData:countdown`, the details' those of
 * `spacexData:missionDetail`, so that a run and a tick see the same.
 */
export interface SeenInputs {
  missionList: number | null;
  countdown: number | null;
  /** The details of the last run's candidates, in the order of their links. */
  details: { link: string; version: number | null }[];
  launchLibrary2: { upcoming: number | null; previous: number | null };
  /** The SHA-256 of the data folder's files the generator reads. */
  dataSha256: string;
  /**
   * When the CelesTrak job last wrote a measured orbit document (its
   * newest `madeAt`), `null` for none: a new one may give an Upcoming
   * mission a similar launch (rule 1). Absent, as on a document kept before
   * it was added, reads as `null`.
   */
  measuredOrbits?: number | null;
}

/** What the tick keeps between runs (`generationTrigger`). */
export interface TriggerState {
  /** When the latest run was started by a tick. */
  lastStartedAt: number;
  /** When that run, or the one before, finished; older than `lastStartedAt` while one runs, or after one failed. */
  lastFinishedAt: number | null;
  /** The inputs the last finished run read; `null` before any. */
  seen: SeenInputs | null;
  /** Moments after which the last run's result may differ by the clock alone: T-zeros, and the `net` of each launch not alerted while it is to come. */
  clockDue: number[];
  /** T-zeros from the countdown file plus `LIFTOFF_READ_DELAY_MS`: once the file is fetched at or after one, a mission may have lifted off. */
  liftoffDue: number[];
}

/** What a tick sees now. */
export interface TickView {
  nowMs: number;
  /** Whether the mission list is completely stored: a run reads nothing else first. */
  missionListComplete: boolean;
  /** When the stored countdown file was last fetched (`storedFetchedAt`). */
  countdownFetchedAt: number | null;
  seen: SeenInputs;
}

export type TriggerReason =
  | "firstRun"
  | "tZeroCame"
  | "liftoffRead"
  | "inputsChanged"
  | "floor"
  | "afterUnfinishedRun";

export type TriggerDecision =
  | { run: true; reason: TriggerReason; changed: string[] }
  | {
      run: false;
      reason: "missionListIncomplete" | "unchanged" | "waitingForGap";
      changed: string[];
      /** For `waitingForGap`: the first moment a run may start. */
      notBefore?: number;
    };

/** Which inputs differ, by name: `missionList`, `countdown`, `detail:<link>`, `launchLibrary2:<query>`, `dataFolder`, `measuredOrbits`. */
export function changedInputs(
  before: SeenInputs | null,
  now: SeenInputs,
): string[] {
  if (before === null) return ["everything"];
  const changed: string[] = [];
  if (before.missionList !== now.missionList) changed.push("missionList");
  if (before.countdown !== now.countdown) changed.push("countdown");
  const detailsBefore = new Map(
    before.details.map(({ link, version }) => [link, version]),
  );
  for (const { link, version } of now.details) {
    if ((detailsBefore.get(link) ?? null) !== version) {
      changed.push(`detail:${link}`);
    }
  }
  for (const query of ["upcoming", "previous"] as const) {
    if (before.launchLibrary2[query] !== now.launchLibrary2[query]) {
      changed.push(`launchLibrary2:${query}`);
    }
  }
  if (before.dataSha256 !== now.dataSha256) changed.push("dataFolder");
  if ((before.measuredOrbits ?? null) !== (now.measuredOrbits ?? null)) {
    changed.push("measuredOrbits");
  }
  return changed;
}

/**
 * Whether this tick runs the job, and why. In order: nothing while the
 * mission list is not completely stored (the run would stop at once); a
 * first run; after a run that started and never finished, nothing until
 * the gap has passed, so that a run that fails cannot repeat at every tick;
 * a moment come (a T-zero, a `net`), or a countdown file fetched at or
 * after a T-zero plus the liftoff delay, at once, since each can start one
 * run only; a changed input, once the gap since the last run has passed;
 * the floor.
 */
export function decideRun(
  state: TriggerState | null,
  view: TickView,
): TriggerDecision {
  const changed = changedInputs(state?.seen ?? null, view.seen);
  if (!view.missionListComplete) {
    return { run: false, reason: "missionListIncomplete", changed };
  }
  if (state === null) return { run: true, reason: "firstRun", changed };
  const sinceStart = view.nowMs - state.lastStartedAt;
  const gapOver = sinceStart >= MIN_RUN_GAP_MS;
  const notBefore = state.lastStartedAt + MIN_RUN_GAP_MS;
  if (
    state.lastFinishedAt === null ||
    state.lastFinishedAt < state.lastStartedAt
  ) {
    return gapOver
      ? { run: true, reason: "afterUnfinishedRun", changed }
      : { run: false, reason: "waitingForGap", changed, notBefore };
  }
  if (state.clockDue.some((at) => at <= view.nowMs)) {
    return { run: true, reason: "tZeroCame", changed };
  }
  const fetchedAt = view.countdownFetchedAt;
  if (fetchedAt !== null && state.liftoffDue.some((at) => at <= fetchedAt)) {
    return { run: true, reason: "liftoffRead", changed };
  }
  if (changed.length > 0) {
    return gapOver
      ? { run: true, reason: "inputsChanged", changed }
      : { run: false, reason: "waitingForGap", changed, notBefore };
  }
  if (sinceStart >= FLOOR_MS) return { run: true, reason: "floor", changed };
  return { run: false, reason: "unchanged", changed };
}

/**
 * The moments after a run at `presentMs` at which its result may change
 * with no input stored again: each Upcoming mission's T-zero still to come,
 * which makes it past its stated T-zero (`liftoffState`), and the `net` of
 * each launch not alerted while its `net` is to come (`routineUnlisted`);
 * and, for each T-zero from the countdown file, that T-zero plus
 * `LIFTOFF_READ_DELAY_MS` while the file was last fetched before it, since
 * a liftoff is taken only from a file fetched that late. A paused T-zero
 * is kept too: it can start one run that finds it paused, and is then
 * dropped, since the file has been fetched past it.
 */
export function dueTimes(
  result: Pick<GenerationResult, "missions" | "matchingNotAlerted">,
  launches: readonly StoredLaunch[],
  presentMs: number,
  countdownFetchedAt: number | null,
): { clockDue: number[]; liftoffDue: number[] } {
  const clockDue = new Set<number>();
  const liftoffDue = new Set<number>();
  for (const { timing } of result.missions) {
    if (timing.tZeroUtc === null) continue;
    const tZeroMs = Date.parse(timing.tZeroUtc);
    if (Number.isNaN(tZeroMs)) continue;
    if (tZeroMs > presentMs) clockDue.add(tZeroMs);
    const readAt = tZeroMs + LIFTOFF_READ_DELAY_MS;
    if (
      timing.source === "countdown" &&
      (countdownFetchedAt === null || readAt > countdownFetchedAt)
    ) {
      liftoffDue.add(readAt);
    }
  }
  const netOf = new Map(
    launches.map(({ launchId, launch }) => [launchId, launch.scheduledTZeroMs]),
  );
  for (const { launchId } of result.matchingNotAlerted) {
    const net = netOf.get(launchId);
    if (net !== undefined && net > presentMs) clockDue.add(net);
  }
  const sorted = (set: Set<number>) => [...set].sort((a, b) => a - b);
  return { clockDue: sorted(clockDue), liftoffDue: sorted(liftoffDue) };
}
