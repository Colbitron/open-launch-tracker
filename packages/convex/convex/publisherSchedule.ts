/**
 * The scheduled publisher: publishes each mission's files by itself, the
 * four hand-written missions of data/missions/ and every Upcoming mission
 * the generation job keeps a record of, by live-mode.md's "Publishing
 * cadence". Nothing publishes by itself unless `PUBLISHER_SCHEDULED` is
 * "on", and the R2 client's settings are all set.
 *
 * - **Inside a live window:** a chain of links, each an action that holds
 *   the publisher's lease and ticks every 5 seconds for up to 7 minutes,
 *   then hands the lease to the next link, which it schedules with
 *   `runAfter`, in one transaction (`endLink`). At each tick each mission
 *   in its window is composed against the present and written if any byte
 *   changed. The mission's inputs are kept in the action between ticks,
 *   the countdown file's newest tries read at each tick, its own state at
 *   each new try, the rest every 5 minutes, or at the tick after its
 *   matched Launch Library 2 launch changed, and the record every 10, so a
 *   tick that finds nothing new reads almost nothing. A link that ends by
 *   an error, or within 30 seconds, hands on no sooner than 10 seconds.
 * - **Outside:** the cron every 30 minutes checks the missions due: a
 *   generated one whose inputs changed, at most every 6 hours while its
 *   window is more than a day away or past, every 2 within the day before
 *   it, at each run within 3 hours of it, and in full every 12 hours; a
 *   hand-written one at the next instant its status can change by time
 *   alone, or every 12 hours. It starts the chain when a window is open,
 *   or schedules it for an opening within the next 30 minutes.
 * - **The fence:** a link starts no request after 7.5 minutes; its lease
 *   ends a minute later, and a link that died is taken over then, by the
 *   check it scheduled for that moment (`resume`). A request with no
 *   answer may still commit later; its content stays among those that
 *   may be in the bucket until it can no longer commit, so the path is
 *   written again at each tick meanwhile, and the chain runs until then
 *   (src/publisher/revisions.ts, `writeEnded`).
 * - **The watch:** a mission in its live window with no publish that
 *   succeeded for a minute raises an urgent `stalled` alert, damped by
 *   window and by day (src/publisher/schedule.ts, `stallStep`), watched by
 *   the link running, by the cron while none runs, and by `resume` for a
 *   link that died.
 *
 *
 *   pnpm exec convex run publisherSchedule:status '{}'
 *   pnpm exec convex run publisherSchedule:tick '{}'
 */
import { v } from "convex/values";
import { purgedCopies, readCloudflareSettings } from "../src/cloudflare";
import {
  fencedUntil,
  missionIdsOfDataFolder,
  writeBegun,
  writeEnded,
  type StoredFile,
} from "../src/publisher";
import { asSightings, readsFrom } from "../src/publisher/countdown-reads";
import {
  chainNeeded,
  checkDue,
  pruned,
  CRON_INTERVAL_MS,
  GENERATED_RECHECK_MS,
  isLive,
  LINK_LEASE_MS,
  LINK_REQUESTS_UNTIL_MS,
  LINK_TICKS_FOR_MS,
  nextOpening,
  READS_REFRESH_MS,
  RECORD_REFRESH_MS,
  REFRESH_MS,
  scheduleSwitch,
  handOver,
  SCHEDULED_PUBLISHER_LINK,
  SHORT_ENDS_ALERTED,
  stallEmail,
  stallStep,
  TICK_MS,
  timingDigest,
  UPCOMING_PAST_T_ZERO_KEPT_MS,
  upcomingTooLong,
} from "../src/publisher/schedule";
import { interpretTiming } from "../src/live-timing";
import {
  missionScheduleValidator,
  type MissionSchedule,
  type ScheduleState,
} from "../src/publisher/schedule-values";
import type { PublisherConditions } from "../src/publisher";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";
import {
  BuildCache,
  finishArgsOf,
  HandBuildCache,
  publishMissionUnder,
  type Began,
  type Hold,
  type MissionPublish,
  type MissionSource,
} from "./publisher";
import {
  CountdownReader,
  recordAndSettings,
  type GeneratedInputs,
  type KeptReads,
  type MissionReads,
} from "./publisherInputs";
import { takeLease } from "./publisherRecords";

type Env = Readonly<Record<string, string | undefined>>;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The lease's mission field for a link, and its alerts' link: it publishes every mission. */
const LINK_LEASE_NAME = SCHEDULED_PUBLISHER_LINK;
/** A one-off check runs this long after its instant, so that the instant has passed at its present. */
const ENDED_CHECK_DELAY_MS = 1_000;
/**
 * How often `checkNow` tries again when a link of the chain holds the
 * lease: each when that lease runs out, 8.5 minutes, so about 85 minutes,
 * longer than any window that opens with a T-zero still to come lasts
 * after it for a Falcon 9.
 */
const CHECK_NOW_RETRIES = 10;

export const EMPTY_SCHEDULE: ScheduleState = {
  missions: [],
  link: null,
  guardedUntil: null,
  stallEmails: {
    day: 0,
    count: 0,
    lastAt: null,
    heldSinceLast: 0,
    windowOpensAt: null,
    windowCount: 0,
  },
  shortEnds: 0,
};

function stateOf(doc: Doc<"publisherSchedule"> | null): ScheduleState {
  if (doc === null) return EMPTY_SCHEDULE;
  const { missions, link, guardedUntil, stallEmails, shortEnds } = doc;
  return { missions, link, guardedUntil, stallEmails, shortEnds };
}

async function scheduleDoc(ctx: QueryCtx) {
  return await ctx.db.query("publisherSchedule").first();
}

/** Writes the schedule's state, creating its document if there is none. */
async function saveState(
  ctx: MutationCtx,
  doc: Doc<"publisherSchedule"> | null,
  state: ScheduleState,
) {
  if (doc === null) await ctx.db.insert("publisherSchedule", state);
  else await ctx.db.patch(doc._id, state);
}

/** What one mission is to become, as a link or a check found it: only these fields. */
const missionPatchValidator = v.object({
  missionId: v.string(),
  kind: v.union(v.literal("handWritten"), v.literal("generated")),
  window: v.optional(missionScheduleValidator.fields.window),
  nextCheckAt: v.optional(missionScheduleValidator.fields.nextCheckAt),
  lastCheckedAt: v.optional(v.number()),
  lastSuccessAt: v.optional(v.number()),
  stamp: v.optional(missionScheduleValidator.fields.stamp),
  ended: v.optional(v.boolean()),
  lastCompose: v.optional(missionScheduleValidator.fields.lastCompose),
  lastTiming: v.optional(missionScheduleValidator.fields.lastTiming),
  retired: v.optional(missionScheduleValidator.fields.retired),
  /** A notice to raise for the mission, in the digest; not stored. */
  notice: v.optional(v.string()),
});
type MissionPatch = typeof missionPatchValidator.type;

function newMission(
  missionId: string,
  kind: MissionSchedule["kind"],
): MissionSchedule {
  return {
    missionId,
    kind,
    window: null,
    nextCheckAt: null,
    lastCheckedAt: null,
    lastSuccessAt: null,
    stamp: null,
    ended: false,
    lastCompose: null,
    stall: null,
    lastTiming: null,
    retired: null,
  };
}

/** The missions with the patches applied, a mission patched that is not there added. */
function patched(
  missions: readonly MissionSchedule[],
  patches: readonly MissionPatch[],
): MissionSchedule[] {
  const next = [...missions];
  for (const patch of patches) {
    const { missionId, kind } = patch;
    const fields: Partial<MissionPatch> = { ...patch };
    // A notice is raised, not stored.
    delete fields.notice;
    const index = next.findIndex((mission) => mission.missionId === missionId);
    const before = index < 0 ? newMission(missionId, kind) : next[index];
    if (before === undefined) continue;
    const after: MissionSchedule = { ...before, ...fields };
    if (index < 0) next.push(after);
    else next[index] = after;
  }
  return next.toSorted((a, b) => (a.missionId < b.missionId ? -1 : 1));
}

/**
 * The stall watch over every mission: raises the urgent `stalled` alert
 * and its `recovered`, damped (`stallStep`), and returns the state.
 */
async function watchStalls(
  ctx: MutationCtx,
  state: ScheduleState,
  at: number,
): Promise<ScheduleState> {
  let { stallEmails } = state;
  const missions: MissionSchedule[] = [];
  for (const mission of state.missions) {
    const step = stallStep(mission, stallEmails, at);
    stallEmails = step.stallEmails;
    missions.push(step.mission);
    if (step.alert !== null) {
      await applyAlerts(
        ctx,
        { source: "publisher", file: null, link: mission.missionId },
        [
          step.alert.op === "stalled"
            ? {
                op: "raise",
                key: `stalled:${String(at)}`,
                kind: "stalled",
                message: step.alert.message,
              }
            : {
                op: "repeat",
                key: "recovered:stalled",
                kind: "recovered",
                message: step.alert.message,
              },
        ],
        at,
      );
    }
  }
  return { ...state, missions, stallEmails };
}

/** Raises, in the digest, each notice the patches carry. */
async function raiseNotices(
  ctx: MutationCtx,
  patches: readonly MissionPatch[],
  at: number,
) {
  for (const { missionId, notice } of patches) {
    if (notice === undefined) continue;
    await applyAlerts(
      ctx,
      { source: "publisher", file: null, link: missionId },
      [
        {
          op: "raise",
          key: "notRefreshed",
          kind: "statusNotice",
          message: notice,
        },
      ],
      at,
    );
  }
}

/** A short digest of a value, FNV-1a over its JSON, for the inputs stamp kept on each mission. */
function shortDigest(value: unknown): string {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The schedule's state, for the maintainer and for the cron. */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => ({
    switch: scheduleSwitch(process.env),
    ...stateOf(await scheduleDoc(ctx)),
  }),
});

/**
 * The inputs of every generated mission, as one stamp: the countdown
 * file's newest read and its raw answer, Launch Library 2's stored
 * versions and the generation job's newest run. A check of a generated
 * mission outside its live window is due when it changes. Also the newest
 * run's missions, from which new generated missions join the schedule.
 */
export const inputsStamp = internalQuery({
  args: {},
  handler: async (ctx) => {
    const newest = await ctx.db
      .query("spacexCountdownSightings")
      .withIndex("by_tried_at")
      .order("desc")
      .take(3);
    const read = newest.find(({ outcomeKind }) => outcomeKind === "read");
    const queries = await ctx.db.query("launchLibrary2QueryStates").take(10);
    const run = await ctx.db.query("generationRuns").order("desc").first();
    return {
      stamp: shortDigest([
        read?.rawAnswerId ?? null,
        queries
          .map(
            ({ query, storedVersion }) => `${query}:${String(storedVersion)}`,
          )
          .sort(),
        run?._id ?? null,
      ]),
      runId: run?.runId ?? null,
      generated:
        run?.missions
          .filter(({ outcome }) => outcome === "generated")
          .map(({ link }) => link) ?? [],
    };
  },
});

/** Records what a check or a link found of each mission, and runs the stall watch. */
export const record = internalMutation({
  args: {
    at: v.number(),
    missions: v.array(missionPatchValidator),
    /**
     * The link recording, which must still be the one running; `null` for
     * the cron, `checkNow` or a pass that found the lease busy, when the
     * stall watch runs only if no link is running.
     */
    runId: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { at, missions, runId }) => {
    const doc = await scheduleDoc(ctx);
    await raiseNotices(ctx, missions, at);
    let state = stateOf(doc);
    state = {
      ...state,
      missions: pruned(patched(state.missions, missions), at),
    };
    if (runId !== null && state.link?.runId === runId) {
      state = { ...state, link: { ...state.link, heartbeatAt: at } };
    }
    // While another link runs, the last success this sees is up to two
    // minutes old: that link watches its own missions, as with the cron.
    const otherLinkAlive =
      state.link !== null &&
      state.link.runId !== runId &&
      at - state.link.heartbeatAt < 3 * REFRESH_MS;
    if (!otherLinkAlive) state = await watchStalls(ctx, state, at);
    await saveState(ctx, doc, state);
    return state;
  },
});

/**
 * Takes the lease for a link, until `LINK_LEASE_MS` from now, and
 * schedules `resume` for when it runs out, which takes over a link that
 * died and starts the chain again if it is still needed.
 */
export const startLink = internalMutation({
  args: {
    runId: v.string(),
    at: v.number(),
    /** A link of the chain, which `resume` takes over if it dies; not a pass. */
    chain: v.boolean(),
  },
  handler: async (ctx, { runId, at, chain }) => {
    const took = await takeLease(ctx, {
      runId,
      missionId: LINK_LEASE_NAME,
      at,
      expiresAt: at + LINK_LEASE_MS,
      holder: "schedule",
    });
    const doc = await scheduleDoc(ctx);
    let state = stateOf(doc);
    if (!took.took) return { took: false as const, heldBy: took.heldBy, state };
    state = { ...state, link: { runId, startedAt: at, heartbeatAt: at } };
    await saveState(ctx, doc, state);
    if (chain) {
      await ctx.scheduler.runAt(
        at + LINK_LEASE_MS + 1_000,
        internal.publisherSchedule.resume,
        { after: runId },
      );
    }
    return { took: true as const, state };
  },
});

/**
 * Ends a link: records what it found, gives up the lease and, when the
 * chain is still needed and the switch on, schedules the next link at
 * once, in this one transaction, so that no other publish comes between.
 */
export const endLink = internalMutation({
  args: {
    runId: v.string(),
    at: v.number(),
    missions: v.array(missionPatchValidator),
    next: v.boolean(),
    /** How long the next link waits (`handOver`), and whether this was a short end. */
    delayMs: v.number(),
    short: v.boolean(),
    /** A pass, not a link of the chain: its ends are not counted. */
    chain: v.boolean(),
    /** The error a link ended by, if any. */
    error: v.union(v.string(), v.null()),
  },
  handler: async (
    ctx,
    { runId, at, missions, next, delayMs, short, chain: isLink, error },
  ) => {
    const doc = await scheduleDoc(ctx);
    await raiseNotices(ctx, missions, at);
    let state = stateOf(doc);
    if (isLink || short) {
      const shortEnds = short ? state.shortEnds + 1 : 0;
      if (shortEnds === SHORT_ENDS_ALERTED) {
        await applyAlerts(
          ctx,
          { source: "publisher", file: null, link: LINK_LEASE_NAME },
          [
            {
              op: "raise",
              key: `shortEnds:${String(at)}`,
              kind: "notWritten",
              message: `The scheduled publisher's links ended ${String(shortEnds)} times in a row ${error === null ? "within 30 seconds of starting" : "by an error"}; each hands on to the next no sooner than 10 seconds later. The last: ${error ?? "no error, a short link"}.`,
            },
          ],
          at,
        );
      }
      state = { ...state, shortEnds };
    }
    state = {
      ...state,
      missions: pruned(patched(state.missions, missions), at),
    };
    state = await watchStalls(ctx, state, at);
    const lease = await ctx.db.query("publisherLease").first();
    const holds = lease !== null && lease.runId === runId;
    if (holds) await ctx.db.delete(lease._id);
    if (state.link?.runId === runId) state = { ...state, link: null };
    const chain =
      holds && next && scheduleSwitch(process.env).on && chainNeeded(state, at);
    await saveState(ctx, doc, state);
    if (chain) {
      await ctx.scheduler.runAfter(
        delayMs,
        internal.publisherSchedule.link,
        {},
      );
    }
    return { chained: chain, delayMs };
  },
});

/** A generated mission's inputs as a link keeps them between ticks. */
interface KeptGenerated {
  generated: GeneratedInputs["generated"];
  settings: GeneratedInputs["settings"];
  recordAt: number;
  reads: MissionReads;
  readsAt: number;
  /** Its countdown reads, kept compact; `null` for a mission with no entry stored, whose newest read is read instead. */
  kept: KeptReads | null;
  sightings: GeneratedInputs["sightings"];
  cache: BuildCache;
}

/** One mission as a link keeps it between ticks. */
interface Kept {
  missionId: string;
  generated: KeptGenerated | null;
  began: Began | null;
  conditions: PublisherConditions | null;
  /** `listWrites` when `began` was read. */
  listSeen: number;
  /** A hand-written mission's files, built once until its status can change. */
  handCache: HandBuildCache;
}

/** What a pass over missions publishes with. */
interface Pass {
  env: Env;
  hold: Hold;
  reader: CountdownReader;
  kept: Map<string, Kept>;
  /** Counts the mission-list writes, so that a mission's stored state is read again after another's. */
  listWrites: number;
  /** Every patch, by mission, to record. */
  patches: Map<string, MissionPatch>;
  /** The inputs stamp to record on each generated mission checked, if known. */
  stamp: string | null;
  /** The generation job's newest run, for the cheap check. */
  runId: string | null;
  /** A record the cheap check read and found changed, for the full check to use. */
  prefetched: Map<string, Awaited<ReturnType<typeof recordAndSettings>>>;
  /** The matched launches this tick's probe found changed since the link's copy of each was read. */
  launchesChanged: ReadonlySet<string>;
}

type Row = Awaited<ReturnType<CountdownReader["rowsFrom"]>>[number];

/** What `inputsStamp` returns. */
interface InputsStamp {
  stamp: string;
  /** The generation job's newest run. */
  runId: string | null;
  generated: string[];
}

/** What `startLink` returns. */
type StartedLink =
  | { took: true; state: ScheduleState }
  | {
      took: false;
      state: ScheduleState;
      heldBy: {
        missionId: string;
        expiresAt: number;
        holder: "hand" | "schedule";
        startedAt: number;
      };
    };

/** Runs `record`, typed. */
async function recordState(
  ctx: ActionCtx,
  args: { at: number; missions: MissionPatch[]; runId: string | null },
): Promise<ScheduleState> {
  return await ctx.runMutation(internal.publisherSchedule.record, args);
}

/**
 * A generated mission's inputs, from what the link keeps: its record and
 * settings every 10 minutes (`RECORD_REFRESH_MS`), the stores' reads every
 * 5 (`READS_REFRESH_MS`) and at the tick after its matched launch changed
 * (`launchesChanged`), the countdown file's own at each new try, and its
 * countdown reads with each new try folded in. `null` when the generation
 * job keeps no record.
 */
async function refreshGenerated(
  ctx: ActionCtx,
  pass: Pass,
  missionId: string,
  before: KeptGenerated | null,
  rows: readonly Row[],
  now: number,
): Promise<KeptGenerated | null> {
  let record =
    before !== null && now - before.recordAt < RECORD_REFRESH_MS
      ? {
          generated: before.generated,
          settings: before.settings,
          recordAt: before.recordAt,
        }
      : {
          ...(pass.prefetched.get(missionId) ??
            (await recordAndSettings(ctx, missionId))),
          recordAt: now,
        };
  pass.prefetched.delete(missionId);
  if (record.generated?.record == null) return null;
  const launchId = record.generated.latest.inputs.launch?.launchId ?? null;
  const readsDue =
    before === null ||
    now - before.readsAt >= READS_REFRESH_MS ||
    before.reads.launchId !== launchId ||
    (launchId !== null && pass.launchesChanged.has(launchId));
  let reads: MissionReads;
  if (readsDue) {
    reads = await ctx.runQuery(internal.publisherInputs.missionReads, {
      link: missionId,
      launchId,
    });
  } else if (rows.length > 0) {
    // A new try: only the countdown file's part changes with it.
    const countdown = await ctx.runQuery(
      internal.publisherInputs.countdownReads,
      { correlationId: before.reads.correlationId },
    );
    reads = {
      ...before.reads,
      countdown: countdown.countdown,
      countdownFirstSeenAt: countdown.countdownFirstSeenAt,
      sources: {
        ...before.reads.sources,
        "spacex-countdown": countdown.storedFetchedAt,
      },
    };
  } else {
    reads = before.reads;
  }
  const readsAt = readsDue ? now : before.readsAt;
  let kept = before?.kept ?? null;
  let sightings = before?.sightings ?? [];
  const bound =
    reads.countdownFirstSeenAt === null || reads.correlationId === null
      ? null
      : {
          correlationId: reads.correlationId,
          firstSeenAt: reads.countdownFirstSeenAt,
        };
  if (bound === null) {
    kept = null;
    if (readsDue || rows.length > 0) {
      sightings = await pass.reader.sightingsFor(reads);
    }
  } else {
    if (
      kept?.correlationId !== bound.correlationId ||
      kept.fromTriedAt !== readsFrom(bound.firstSeenAt)
    ) {
      kept = await pass.reader.keptReadsFor(missionId, reads, false);
    } else if (rows.length > 0) {
      kept = await pass.reader.fold(kept, rows);
    }
    sightings = kept === null ? [] : asSightings(kept.reads);
  }
  record = { ...record };
  return {
    generated: record.generated,
    settings: record.settings,
    recordAt: record.recordAt,
    reads,
    readsAt,
    kept,
    sightings,
    cache: before?.cache ?? new BuildCache(),
  };
}

/**
 * Outside its live window, a generated mission whose inputs changed but
 * whose record did not, the generation job having made no run since its
 * last full publish, or only runs that left its record and its match as
 * they were, is checked from the timing's inputs alone: its
 * stores' reads and its kept countdown reads, through the interpreter. When
 * the timing is what it was, nothing beyond the sources' times can differ
 * (`differsBeyondSources`), so nothing is built, composed or written, and
 * true is returned. Not when its full check is due (`nextCheckAt`), which
 * catches a push of the library.
 */
async function cheapCheck(
  ctx: ActionCtx,
  pass: Pass,
  mission: MissionSchedule,
  now: number,
): Promise<boolean> {
  const last = mission.lastTiming;
  if (
    last === null ||
    pass.runId === null ||
    mission.nextCheckAt === null ||
    mission.nextCheckAt <= now
  ) {
    return false;
  }
  // A run since: the record is read, and a record the run left as it was
  // is as good as no run.
  let runId = last.runId;
  if (runId !== pass.runId) {
    const read = await recordAndSettings(ctx, mission.missionId);
    const sha256 = read.generated?.record?.sha256 ?? null;
    if (
      sha256 === null ||
      sha256 !== last.recordSha256 ||
      (read.generated?.latest.inputs.launch?.launchId ?? null) !== last.launchId
    ) {
      pass.prefetched.set(mission.missionId, read);
      return false;
    }
    runId = pass.runId;
  }
  const reads: MissionReads = await ctx.runQuery(
    internal.publisherInputs.missionReads,
    { link: mission.missionId, launchId: last.launchId },
  );
  const kept = await pass.reader.keptReadsFor(mission.missionId, reads, true);
  const sightings =
    kept === null
      ? await pass.reader.sightingsFor(reads)
      : asSightings(kept.reads);
  const timing = interpretTiming({
    presentMs: now,
    countdown: { stored: reads.countdown, sightings },
    launchLibrary2: reads.launch,
  });
  if (timingDigest(timing) !== last.digest) return false;
  pass.patches.set(mission.missionId, {
    missionId: mission.missionId,
    kind: "generated",
    lastCheckedAt: now,
    lastTiming: { ...last, runId },
    ...(pass.stamp === null ? {} : { stamp: pass.stamp }),
  });
  return true;
}

const signatureOf = (condition: {
  kind: string;
  key?: string;
  signature?: string;
  message: string;
}) =>
  `${condition.key ?? condition.kind}|${condition.signature ?? condition.message}`;

/**
 * Publishes one mission in a link or a pass: its inputs refreshed as
 * `refreshGenerated` says, its stored state reused while nothing has
 * written it, and its alerts raised only when what it found differs from
 * what is open, or after a write.
 */
async function publishOne(
  ctx: ActionCtx,
  pass: Pass,
  mission: MissionSchedule,
  rows: readonly Row[],
  now: number,
): Promise<MissionPublish | null> {
  const live = isLive(mission, now);
  const keep: Kept = pass.kept.get(mission.missionId) ?? {
    missionId: mission.missionId,
    generated: null,
    began: null,
    conditions: null,
    listSeen: -1,
    handCache: new HandBuildCache(),
  };
  let source: MissionSource;
  // A retired mission is published again only once the generation job has
  // made it a new record, as for a later T-zero; until then its check reads
  // the record alone.
  if (mission.retired !== null && keep.generated === null) {
    const read = await recordAndSettings(ctx, mission.missionId);
    if (
      (read.generated?.record?.sha256 ?? null) === mission.retired.recordSha256
    ) {
      pass.patches.set(mission.missionId, {
        missionId: mission.missionId,
        kind: mission.kind,
        lastCheckedAt: now,
      });
      return null;
    }
    pass.prefetched.set(mission.missionId, read);
  }
  if (
    mission.kind === "generated" &&
    mission.retired === null &&
    !live &&
    keep.generated === null &&
    (await cheapCheck(ctx, pass, mission, now))
  ) {
    return null;
  }
  if (mission.kind === "generated") {
    const generated = await refreshGenerated(
      ctx,
      pass,
      mission.missionId,
      keep.generated,
      rows,
      now,
    );
    if (generated === null) {
      pass.patches.set(mission.missionId, {
        missionId: mission.missionId,
        kind: "generated",
        lastCheckedAt: now,
        nextCheckAt: now + GENERATED_RECHECK_MS,
        ...(pass.stamp === null ? {} : { stamp: pass.stamp }),
      });
      return null;
    }
    keep.generated = generated;
    source = {
      kind: "generated",
      inputs: {
        generated: generated.generated,
        reads: generated.reads,
        sightings: generated.sightings,
        settings: generated.settings,
      },
      live,
      cache: generated.cache,
    };
  } else {
    source = { kind: "handWritten", cache: keep.handCache };
  }

  if (keep.began === null || keep.listSeen !== pass.listWrites) {
    const began = await ctx.runMutation(
      internal.publisherRecords.beginMission,
      {
        runId: pass.hold.runId,
        missionId: mission.missionId,
      },
    );
    keep.began = began;
    keep.conditions = began.conditions;
    keep.listSeen = pass.listWrites;
  }
  const began: Began = keep.began;
  const published = await publishMissionUnder(
    ctx,
    pass.env,
    pass.hold,
    mission.missionId,
    began,
    source,
    now,
  );
  const { report } = published;
  const wrote =
    report.files.some(
      ({ action }) => action !== "unchanged" && action !== "notReached",
    ) || began.owedPurges.length > 0;
  const listWritten = report.files.some(
    ({ kind, action }) => kind === "missionList" && action !== "unchanged",
  );
  if (listWritten) pass.listWrites += 1;
  const foundNow = new Set(report.found.map(signatureOf));
  const openNow = new Set(
    (keep.conditions?.open ?? []).map(
      (condition) =>
        `${condition.key ?? condition.kind}|${condition.signature}`,
    ),
  );
  const changed =
    foundNow.size !== openNow.size ||
    [...foundNow].some((signature) => !openNow.has(signature));
  // The mission list written or found unchanged, in the bucket as built
  // from the entry `listEntries` stored and marked pending: finished, so
  // that `listPending` is cleared and the next check can skip the list. A
  // list skipped was not pending.
  const listLanded =
    published.listInBucket &&
    report.files.some(({ kind }) => kind === "missionList");
  // Alerts raised or closed only when what was found differs from what is
  // open, or a clean publish can close what is open; finished for the list
  // alone, what was found is what is open, and nothing is raised or closed.
  if (
    changed ||
    (wrote && openNow.size > 0) ||
    report.outcome === "failed" ||
    report.outcome === "refused" ||
    listLanded
  ) {
    const finished = await ctx.runMutation(
      internal.publisherRecords.finishMission,
      finishArgsOf(published, now),
    );
    keep.conditions = finished.conditions;
  }
  // After a write, the link's copy of the store is brought up to date as
  // the mutations brought the store, where only the status file and the
  // mission list were written, each taken at its first try, purged;
  // otherwise it is read again. A list found unchanged moved neither copy
  // of the list, but the store now holds what the confirmed list gives the
  // mission (`recordListed`), its entry no longer pending and its status
  // file's settings change: read again, once, at the next tick, by marking
  // the list seen as never, so that the copy itself, which the fence reads
  // (`fenced`), is kept until then.
  const kept = wrote ? afterCleanWrites(began, published) : began;
  const listUnchanged = listLanded && !listWritten;
  keep.began = report.outcome === "failed" ? null : kept;
  if (kept !== null && listWritten) keep.listSeen = pass.listWrites;
  if (listUnchanged) keep.listSeen = -1;
  pass.kept.set(mission.missionId, keep);

  const success =
    report.outcome === "published" || report.outcome === "unchanged";
  const composed = report.composed;
  // A generated mission composed Active is checked once more at the
  // instant the rule makes it Ended, by a one-off scheduled here when that
  // instant is first given, so that Ended is published then even with no
  // live window open and no input changed. The chain's own tick publishes
  // it first where a window is still open; the one-off then finds it
  // Ended, or the lease busy.
  if (
    mission.kind === "generated" &&
    published.nextCheckAt !== null &&
    published.nextCheckAt !== mission.nextCheckAt
  ) {
    await ctx.scheduler.runAt(
      published.nextCheckAt + ENDED_CHECK_DELAY_MS,
      internal.publisherSchedule.checkNow,
      { missionId: mission.missionId, ifNotEnded: true },
    );
  }
  const notRecognized = composed?.account.interpreter.notRecognized ?? null;
  pass.patches.set(mission.missionId, {
    missionId: mission.missionId,
    kind: mission.kind,
    lastCheckedAt: now,
    ...(success ? { lastSuccessAt: Date.now() } : {}),
    ...(published.window === null ? {} : { window: published.window }),
    nextCheckAt: published.nextCheckAt ?? now + GENERATED_RECHECK_MS,
    ...(mission.kind === "generated" && pass.stamp !== null
      ? { stamp: pass.stamp }
      : {}),
    ...(mission.kind === "generated" && published.confirmedLifecycle === "Ended"
      ? { ended: true }
      : {}),
    ...(published.window !== null &&
    upcomingTooLong(
      { ...mission, window: published.window },
      published.confirmedLifecycle,
      now,
    )
      ? {
          retired: {
            recordSha256:
              source.kind === "generated"
                ? (source.inputs.generated?.record?.sha256 ?? null)
                : null,
          },
          ...(mission.retired === null
            ? {
                notice: `${mission.missionId}: still Upcoming more than ${String(UPCOMING_PAST_T_ZERO_KEPT_MS / 86_400_000)} days after its T-zero, ${new Date(published.window.opensAt + 3_600_000).toISOString()}, so the scheduled publisher no longer refreshes it, the project's choice while the question of when a mission timed from the countdown file goes Active is open; its files in the bucket stand. It is refreshed again when the generation job makes it a new record, as with a later T-zero. Publish it by hand to refresh it now: pnpm exec convex run publisher:publishNow '{"missionId": ${JSON.stringify(mission.missionId)}}'`,
              }
            : {}),
        }
      : mission.kind === "generated"
        ? { retired: null }
        : {}),
    ...(mission.kind === "generated"
      ? {
          lastTiming:
            success &&
            composed?.outcome === "composed" &&
            source.kind === "generated"
              ? {
                  launchId:
                    source.inputs.generated?.latest.inputs.launch?.launchId ??
                    null,
                  runId: pass.runId,
                  recordSha256: source.inputs.generated?.record?.sha256 ?? null,
                  digest: timingDigest(composed.account.interpreter),
                }
              : null,
        }
      : {}),
    ...(composed === null
      ? {}
      : {
          lastCompose: {
            at: now,
            outcome: composed.outcome,
            code: composed.outcome === "refused" ? composed.code : null,
            toAlert: [
              ...new Set(composed.account.toAlert.map(({ kind }) => kind)),
            ],
            notRecognized:
              notRecognized === null
                ? null
                : `${notRecognized.source}: ${notRecognized.reason}`,
          },
        }),
  });
  return published;
}

/**
 * The link's copy of the stored state after a publish that wrote only the
 * status file and the mission list, each at its first try with every
 * request answered and purged, and owed nothing: each brought up to date
 * by the same rules `beginWrite` and `recordWrite` apply. `null`, to read
 * the store again, after any other write.
 */
function afterCleanWrites(
  began: Began,
  published: MissionPublish,
): Began | null {
  const { report, landed } = published;
  if (
    began.owedPurges.length > 0 ||
    landed.length === 0 ||
    report.files.some(
      ({ action }) => action !== "written" && action !== "unchanged",
    ) ||
    landed.some(
      (write) =>
        (write.kind !== "statusFile" && write.kind !== "missionList") ||
        !write.purged ||
        !write.answeredAll,
    )
  ) {
    return null;
  }
  const stored = { ...began.stored };
  for (const write of landed) {
    const field = write.kind === "statusFile" ? "statusFile" : "missionList";
    const before = stored[field];
    if (before === null) return null;
    const begun = writeBegun(before, write.content, write.begunAt);
    if (!begun.ok) return null;
    const during: StoredFile = {
      ...before,
      latest: begun.latest,
      maybe: begun.maybe,
    };
    stored[field] = {
      ...during,
      ...writeEnded(during, "written", write.at, true),
      purgeOwed: false,
    };
  }
  return { ...began, stored, listEntry: published.listEntry };
}

/** Every mission the schedule publishes: the hand-written, and the generated it knows or that the newest run generated. */
function missionSet(
  state: ScheduleState,
  generated: readonly string[],
): MissionSchedule[] {
  const handWritten = missionIdsOfDataFolder();
  const missions = state.missions.filter(
    (mission) =>
      mission.kind === "handWritten" ||
      !handWritten.includes(mission.missionId),
  );
  const patches: MissionPatch[] = [
    ...handWritten
      .filter((id) => !missions.some(({ missionId }) => missionId === id))
      .map((missionId) => ({ missionId, kind: "handWritten" as const })),
    ...generated
      .filter(
        (id) =>
          !handWritten.includes(id) &&
          !missions.some(({ missionId }) => missionId === id),
      )
      .map((missionId) => ({ missionId, kind: "generated" as const })),
  ];
  return patched(missions, patches);
}

/**
 * For the tick's probe, the matched launch of each mission the tick
 * publishes whose inputs the link keeps, with when the link's copy of it
 * was last changed: one each, the oldest copy where two missions share
 * one, and `null`, any stored document, where a copy had none.
 */
function keptLaunches(
  kept: ReadonlyMap<string, Kept>,
  missions: readonly MissionSchedule[],
): { launchId: string; changedAt: number | null }[] {
  const byId = new Map<string, number | null>();
  for (const { missionId } of missions) {
    const reads = kept.get(missionId)?.generated?.reads;
    if (reads?.launchId == null) continue;
    const { launchId, launchChangedAt } = reads;
    const before = byId.get(launchId);
    byId.set(
      launchId,
      before === undefined
        ? launchChangedAt
        : before === null || launchChangedAt === null
          ? null
          : Math.min(before, launchChangedAt),
    );
  }
  return [...byId].map(([launchId, changedAt]) => ({ launchId, changedAt }));
}

/** A mission whose stored files have a path still fenced. */
function fenced(keep: Kept | undefined, at: number): boolean {
  const stored = keep?.began?.stored;
  if (stored === undefined) return true;
  return [stored.missionFile, stored.statusFile, stored.missionList].some(
    (file) => file !== null && fencedUntil(file, at) !== null,
  );
}

/**
 * One link of the chain, or one pass over the missions named in `only`:
 * takes the lease, publishes the missions due and every mission in its
 * live window, then, as a link, ticks every 5 seconds for up to 7
 * minutes, and hands the lease to the next link.
 */
/** What a link or a pass did. */
export interface LinkResult {
  outcome: string;
  ticks: number;
  published: number;
  /** When busy because a link of the chain holds the lease: when that lease runs out. */
  busyUntil?: number;
}

async function runLink(
  ctx: ActionCtx,
  env: Env,
  only: readonly string[] | null,
  /** The inputs stamp, where the caller has read it already. */
  given: InputsStamp | null = null,
): Promise<LinkResult> {
  const switched = scheduleSwitch(env);
  if (!switched.on) return { outcome: switched.reason, ticks: 0, published: 0 };
  const settings = readCloudflareSettings(env);
  if (!settings.enabled) {
    return { outcome: settings.reason, ticks: 0, published: 0 };
  }
  const runId = crypto.randomUUID();
  const startedAt = Date.now();
  const started: StartedLink = await ctx.runMutation(
    internal.publisherSchedule.startLink,
    { runId, at: startedAt, chain: only === null },
  );
  if (!started.took) {
    if (only !== null) {
      // Left due for the next link or cron run.
      await recordState(ctx, {
        at: startedAt,
        missions: started.state.missions
          .filter((mission) => only.includes(mission.missionId))
          .map((mission) => ({
            missionId: mission.missionId,
            kind: mission.kind,
            nextCheckAt: null,
          })),
        runId: null,
      });
    }
    return {
      outcome: `busy: ${started.heldBy.holder === "schedule" ? "another link runs" : `a publish of ${started.heldBy.missionId} run by hand`}, until ${new Date(started.heldBy.expiresAt).toISOString()} at the latest`,
      ticks: 0,
      published: 0,
      ...(started.heldBy.holder === "schedule"
        ? { busyUntil: started.heldBy.expiresAt }
        : {}),
    };
  }
  const stamp: InputsStamp =
    given ?? (await ctx.runQuery(internal.publisherSchedule.inputsStamp, {}));
  const pass: Pass = {
    env,
    hold: {
      runId,
      requestsUntil: startedAt + LINK_REQUESTS_UNTIL_MS,
      requestsPerPurge: purgedCopies(settings.settings).length,
    },
    reader: new CountdownReader(ctx),
    kept: new Map(),
    listWrites: 0,
    patches: new Map(),
    stamp: stamp.stamp,
    runId: stamp.runId,
    prefetched: new Map(),
    launchesChanged: new Set(),
  };
  let state: ScheduleState = {
    ...started.state,
    missions: missionSet(started.state, stamp.generated),
  };
  let ticks = 0;
  let published = 0;
  let lastRecord = startedAt;
  let newestTriedAt = startedAt;
  let stopped = false;
  let threw: string | null = null;
  // Ended because no window was open and nothing guarded, as a link
  // scheduled for an opening that T-zero has since moved from: no fault.
  let noWindow = false;
  try {
    for (let first = true; ; first = false) {
      const tickAt = Date.now();
      if (tickAt - startedAt > LINK_TICKS_FOR_MS) break;
      const guarded =
        state.guardedUntil !== null && state.guardedUntil > tickAt;
      const missions = state.missions.filter((mission) => {
        if (only !== null) return first && only.includes(mission.missionId);
        if (isLive(mission, tickAt)) return true;
        if (first) {
          return (
            guarded ||
            checkDue(
              mission,
              tickAt,
              mission.kind === "generated" ? stamp.stamp : null,
              stamp.generated.includes(mission.missionId),
            )
          );
        }
        return guarded && fenced(pass.kept.get(mission.missionId), tickAt);
      });
      // At each tick, one small read: the switch, the countdown file's
      // new tries, and whether the matched launch of a mission this tick
      // publishes changed since the link's copy of it was read.
      const probe: { on: boolean; rows: Row[]; launchesChanged: string[] } =
        await ctx.runQuery(internal.publisherInputs.tickProbe, {
          afterTriedAt: newestTriedAt,
          launches: keptLaunches(pass.kept, missions),
        });
      pass.launchesChanged = new Set(probe.launchesChanged);
      if (!probe.on) {
        stopped = true;
        break;
      }
      const rows = first ? [] : probe.rows;
      newestTriedAt = Math.max(
        newestTriedAt,
        ...probe.rows.map((row) => row.triedAt),
      );
      for (const mission of missions) {
        if ((await publishOne(ctx, pass, mission, rows, tickAt)) !== null) {
          published += 1;
        }
      }
      ticks += 1;
      if (only !== null) break;
      if (Date.now() - lastRecord >= REFRESH_MS) {
        state = await recordState(ctx, {
          at: Date.now(),
          missions: [...pass.patches.values()],
          runId,
        });
        pass.patches.clear();
        lastRecord = Date.now();
      } else {
        state = {
          ...state,
          missions: patched(state.missions, [...pass.patches.values()]),
        };
      }
      const now = Date.now();
      if (!chainNeeded(state, now)) {
        noWindow = true;
        break;
      }
      await sleep(Math.max(0, tickAt + TICK_MS - now));
    }
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    if (threw === null) {
      for (const keep of pass.kept.values()) {
        if (keep.generated?.kept != null) {
          await pass.reader.store(keep.missionId, keep.generated.kept);
        }
      }
    }
    // A link that ended by an error, or lasted under 30 seconds, hands on
    // no sooner than 10 seconds later, so that one failing at once cannot
    // loop (`handOver`).
    const handing = handOver({
      threw: threw !== null,
      lastedMs: Date.now() - startedAt,
      chain: only === null && !noWindow,
    });
    await ctx.runMutation(internal.publisherSchedule.endLink, {
      runId,
      at: Date.now(),
      missions: [...pass.patches.values()],
      // A pass hands on to the chain too, when a window it published has
      // opened.
      next: !stopped,
      delayMs: handing.delayMs,
      short: handing.short,
      chain: only === null,
      error: threw,
    });
  }
  return { outcome: stopped ? "switched off" : "ran", ticks, published };
}

/**
 * A link that died, found by `resume` when its lease has run out: it is
 * cleared, and, while a mission is in its live window, an urgent `stalled`
 * alert is raised, damped with the stall watch's (`stallEmail`), as
 * nothing was published from its death until now, up to the lease's 8.5
 * minutes, which the replacement link's first success would otherwise hide
 * from the stall watch.
 */
export const linkDied = internalMutation({
  args: { runId: v.string(), at: v.number() },
  handler: async (ctx, { runId, at }) => {
    const doc = await scheduleDoc(ctx);
    let state = stateOf(doc);
    if (state.link?.runId !== runId) return { chainNeeded: false };
    const { heartbeatAt } = state.link;
    state = { ...state, link: null };
    const live = state.missions.filter((mission) => isLive(mission, at));
    const [first] = live;
    if (first !== undefined) {
      const email = stallEmail(
        state.stallEmails,
        first.window?.opensAt ?? null,
        at,
      );
      state = { ...state, stallEmails: email.stallEmails };
      if (email.allowed) {
        await applyAlerts(
          ctx,
          { source: "publisher", file: null, link: first.missionId },
          [
            {
              op: "raise",
              key: `stalled:${String(at)}`,
              kind: "stalled",
              message: `A link of the scheduled publisher died, last heard from at ${new Date(heartbeatAt).toISOString()}, while ${live.map(({ missionId }) => missionId).join(", ")} ${live.length === 1 ? "was" : "were"} in ${live.length === 1 ? "its" : "their"} live window: nothing was published until its lease ran out, now, and a viewer saw a status file up to about 8.5 minutes old. The chain starts again now.${email.held === 0 ? "" : ` ${String(email.held)} stalls since the last stall email were not emailed, by the damping.`}`,
            },
          ],
          at,
        );
      }
    }
    await saveState(ctx, doc, state);
    return { chainNeeded: chainNeeded(state, at) };
  },
});

/** One link of the chain; see the module's comment. */
export const link = internalAction({
  args: {},
  handler: async (ctx): Promise<LinkResult> =>
    await runLink(ctx, process.env, null),
});

/**
 * After a link's lease runs out: when its link died, the chain is
 * started again if it is still needed; otherwise nothing.
 */
export const resume = internalAction({
  args: { after: v.string() },
  handler: async (
    ctx,
    { after },
  ): Promise<{ resumed: boolean } & Partial<LinkResult>> => {
    const state: ScheduleState & { switch: { on: boolean } } =
      await ctx.runQuery(internal.publisherSchedule.status, {});
    if (!state.switch.on) return { resumed: false };
    // A link that ended cleared itself; one still named here died.
    if (state.link?.runId !== after) return { resumed: false };
    const died = await ctx.runMutation(internal.publisherSchedule.linkDied, {
      runId: after,
      at: Date.now(),
    });
    if (!died.chainNeeded) return { resumed: false };
    return { resumed: true, ...(await runLink(ctx, process.env, null)) };
  },
});

/**
 * The cron's run, every 30 minutes: unless a link is running, the stall
 * watch, then the chain started when a mission is in its live window, or
 * scheduled for the next window to open before the next run, and a pass
 * over the missions due a check outside their windows.
 */
export const tick = internalAction({
  args: {},
  handler: async (
    ctx,
  ): Promise<{
    outcome: string;
    opening?: number | null;
    due?: string[];
    pass?: LinkResult;
  }> => {
    const switched = scheduleSwitch(process.env);
    if (!switched.on) return { outcome: switched.reason };
    const settings = readCloudflareSettings(process.env);
    if (!settings.enabled) return { outcome: settings.reason };
    const now = Date.now();
    let state: ScheduleState = await ctx.runQuery(
      internal.publisherSchedule.status,
      {},
    );
    // A link running watches its own stalls, from what it has just done;
    // the cron's view of its last success is up to two minutes old, so the
    // cron watches only while none runs.
    const linkAlive =
      state.link !== null && now - state.link.heartbeatAt < 3 * REFRESH_MS;
    if (linkAlive) return { outcome: "a link is running" };
    // The stall watch writes only when it has something to change.
    if (
      state.missions.some(
        (mission) =>
          stallStep(mission, state.stallEmails, now).mission !== mission,
      )
    ) {
      state = await recordState(ctx, { at: now, missions: [], runId: null });
    }
    if (chainNeeded(state, now)) {
      await ctx.scheduler.runAfter(0, internal.publisherSchedule.link, {});
      return { outcome: "chain started" };
    }
    const opening = nextOpening(state, now, CRON_INTERVAL_MS);
    if (opening !== null) {
      await ctx.scheduler.runAt(opening, internal.publisherSchedule.link, {});
    }
    // The missions due, in one pass of a link that does not tick.
    const stamp: InputsStamp = await ctx.runQuery(
      internal.publisherSchedule.inputsStamp,
      {},
    );
    const missions = missionSet(state, stamp.generated);
    const due = missions
      .filter(
        (mission) =>
          !isLive(mission, now) &&
          checkDue(
            mission,
            now,
            mission.kind === "generated" ? stamp.stamp : null,
            stamp.generated.includes(mission.missionId),
          ),
      )
      .map((mission) => mission.missionId);
    if (due.length === 0) {
      return { outcome: "nothing due", opening };
    }
    const pass = await runLink(ctx, process.env, due, stamp);
    return { outcome: "checked", due, opening, pass };
  },
});

/**
 * Checks one mission now: scheduled by `missionSettings:change` while the
 * schedule is on, after a change of its settings; by the Launch Library 2
 * store when the launch matched to a generated mission in the schedule
 * changes status (`launchLibrary2Records:storeLaunches`); and by a publish
 * that composed a generated mission Active, for the instant the rule makes
 * it Ended (`ifNotEnded`). Busy, it leaves the mission due, for the next
 * link or cron run, and, where a link of the chain holds the lease, tries
 * again when that lease runs out, at most `CHECK_NOW_RETRIES` times, as
 * the chain may close its window before it reads the change.
 */
export const checkNow = internalAction({
  args: {
    missionId: v.string(),
    ifNotEnded: v.optional(v.boolean()),
    retry: v.optional(v.number()),
    /** A changed report on its launch: an Ended mission is tried again too. */
    reported: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { missionId, ifNotEnded, retry, reported },
  ): Promise<LinkResult> => {
    const kind = missionIdsOfDataFolder().includes(missionId)
      ? ("handWritten" as const)
      : ("generated" as const);
    if (ifNotEnded === true || retry !== undefined) {
      const state: ScheduleState = await ctx.runQuery(
        internal.publisherSchedule.status,
        {},
      );
      const mission = state.missions.find(
        (each) => each.missionId === missionId,
      );
      if (mission === undefined || (mission.ended && reported !== true)) {
        return { outcome: "ended or not scheduled", ticks: 0, published: 0 };
      }
    }
    await recordState(ctx, {
      at: Date.now(),
      missions: [{ missionId, kind, nextCheckAt: null }],
      runId: null,
    });
    const result = await runLink(ctx, process.env, [missionId]);
    const tries = retry ?? 0;
    if (result.busyUntil !== undefined && tries < CHECK_NOW_RETRIES) {
      await ctx.scheduler.runAt(
        result.busyUntil + ENDED_CHECK_DELAY_MS,
        internal.publisherSchedule.checkNow,
        {
          missionId,
          retry: tries + 1,
          ...(reported === undefined ? {} : { reported }),
        },
      );
    }
    return result;
  },
});
