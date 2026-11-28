/**
 * What the SpaceX jobs read before a request and record after it. A try is
 * recorded in two steps, so that storing what an answer gave can never undo
 * the record of the try, and a store that fails or never finishes is never
 * taken for one that completed (src/attempts.ts):
 *
 * 1. `recordAttempt` records the try: its outcome, alerts, back-off and any
 *    stop, the raw answer (written to file storage in the same transaction
 *    as the row that points to it, so no file is left that nothing points
 *    to) and, for the countdown file, the sighting. Content to store is
 *    left pending.
 * 2. The store steps write the records, split so that every write is
 *    within Convex's limits. Each first checks that its store is still the
 *    pending one, and stops if a newer answer with content has replaced
 *    it. `finishStore` then completes the store, or records its failure.
 *
 * Records written in several steps (the mission list and the vehicle
 * tracker) are marked as in progress until their store completes; the
 * queries in spacexData.ts return only completely stored records.
 */
import { v, type Infer } from "convex/values";
import {
  recordAttempt as recordAttemptState,
  finishStore as finishStoreState,
  storeStillWanted,
  type AttemptState,
} from "../src/attempts";
import { spaceXFileNames, type SpaceXFile } from "../src/spacex";
import { isLiveWindowClamped } from "../src/spacex/cadence";
import {
  countdownEntryValidator,
  currentTrackerSampleValidator,
  missionDetailHeadValidator,
  missionListEntryValidator,
  spaceXFileValidator,
  timelineChunkValidator,
  trackerAnswerHeaderValidator,
  trackerSampleValidator,
  tryOutcomeValidator,
} from "../src/spacex/stored-values";
import {
  entryWrites,
  hasWrites,
  nextTrackerHeader,
  rawBudgetDecision,
  rawRetention,
  sameValue,
} from "../src/spacex/storing";
import {
  afterTryBackoff,
  describeOutcome,
  laterNotBefore,
  FAILURES_BEFORE_ALERT,
  isRefusal,
  isSoftBlock,
  isStopped,
  NO_ALERT_STATE,
} from "../src/source-state";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";
import { countSoftBlock, currentStop, markPlannerDue } from "./sourceStops";
import { noteSourceAfterTry } from "./sourcesNotes";
import { shapeOfTry, SPACEX_FILE_SOURCES } from "../src/sources-file/rules";

const nullableString = v.union(v.string(), v.null());

/** How each file, and each mission's detail, is named in alerts. */
export function subjectOf(file: SpaceXFile, link: string | null): string {
  return link === null
    ? spaceXFileNames[file]
    : `${spaceXFileNames[file]} for ${JSON.stringify(link)}`;
}

export async function findState(
  ctx: QueryCtx,
  file: SpaceXFile,
  link: string | null,
): Promise<Doc<"spacexFileStates"> | null> {
  return await ctx.db
    .query("spacexFileStates")
    .withIndex("by_file_and_link", (q) => q.eq("file", file).eq("link", link))
    .first();
}

export async function stateFor(
  ctx: MutationCtx,
  file: SpaceXFile,
  link: string | null,
): Promise<Doc<"spacexFileStates">> {
  const existing = await findState(ctx, file, link);
  if (existing) return existing;
  const id = await ctx.db.insert("spacexFileStates", {
    file,
    link,
    lastScheduledAt: null,
    lastTriedAt: null,
    contentTriedAt: null,
    lastOutcome: null,
    lastGoodAt: null,
    storedFetchedAt: null,
    storedChangedAt: null,
    storedVersion: null,
    storedSha256: null,
    pendingStore: null,
    batchInProgress: null,
    lastStaleAt: null,
    lastReadTriedAt: null,
    lastAnswerSha256: null,
    consecutiveBadTries: 0,
    notBefore: null,
    alertState: NO_ALERT_STATE,
    lastPlannedEventSeconds: null,
    vehicleTrackerEnabled: null,
    finalReadsScheduledFor: [],
  });
  const created = await ctx.db.get(id);
  if (!created) throw new Error("A file state just inserted is missing.");
  return created;
}

/** The part of a file's state that recording and storing change. */
export function attemptStateOf(state: Doc<"spacexFileStates">): AttemptState {
  return {
    lastTriedAt: state.lastTriedAt,
    contentTriedAt: state.contentTriedAt,
    lastOutcome: state.lastOutcome,
    lastGoodAt: state.lastGoodAt,
    storedFetchedAt: state.storedFetchedAt,
    storedVersion: state.storedVersion,
    storedSha256: state.storedSha256,
    lastAnswerSha256: state.lastAnswerSha256,
    pendingStore: state.pendingStore,
    batchInProgress: state.batchInProgress,
    lastStaleAt: state.lastStaleAt,
    consecutiveBadTries: state.consecutiveBadTries,
    notBefore: state.notBefore,
    alertState: state.alertState,
  };
}

/**
 * What a job needs before its request: whether the source is stopped, the
 * file's not-before time, the stored content's hash, and, for a read in the
 * last three seconds, whether it is still wanted.
 */
export const beforeFetch = internalQuery({
  args: {
    file: spaceXFileValidator,
    link: nullableString,
    finalRead: v.union(
      v.object({ correlationId: v.string(), tZeroMs: v.number() }),
      v.null(),
    ),
  },
  handler: async (ctx, { file, link, finalRead }) => {
    const stop = await currentStop(ctx, "spacex");
    const state = await findState(ctx, file, link);
    let finalReadWanted = true;
    if (finalRead !== null) {
      // Wanted only while the mission still has that T-zero, with no hold,
      // and the file is not failing.
      const entry = await ctx.db
        .query("spacexCountdown")
        .withIndex("by_correlation_id", (q) =>
          q.eq("correlationId", finalRead.correlationId),
        )
        .first();
      finalReadWanted =
        entry !== null &&
        entry.listed &&
        entry.entry.tZeroMs === finalRead.tZeroMs &&
        entry.entry.tZeroPaused !== true &&
        (state?.consecutiveBadTries ?? 0) < FAILURES_BEFORE_ALERT;
    }
    return {
      stop,
      notBefore: state?.notBefore ?? null,
      storedSha256: state?.storedSha256 ?? null,
      previousSha256: state?.lastAnswerSha256 ?? null,
      finalReadWanted,
    };
  },
});

const attemptValidator = v.object({
  file: spaceXFileValidator,
  link: nullableString,
  triedAt: v.number(),
  answeredAt: v.number(),
  finalReadFor: v.union(v.number(), v.null()),
  /** Set on the second attempt to record a try, after the first failed. */
  recordFailure: nullableString,
  answer: v.union(
    /** No successful answer, one too large to read, or a link refused before any request. */
    v.object({ kind: v.literal("failed"), outcome: tryOutcomeValidator }),
    /** A successful answer. */
    v.object({
      kind: v.literal("answered"),
      sha256: v.string(),
      bytes: v.number(),
      /** The body, when it differs from the previous answer's; kept in file storage. */
      body: v.union(v.bytes(), v.null()),
      /** What reading it gave; `{ kind: "read" }` for content the job did not read again. */
      outcome: tryOutcomeValidator,
      /** Whether the job read it and holds what to store. */
      haveValue: v.boolean(),
    }),
  ),
});
type Attempt = Infer<typeof attemptValidator>;
type Answered = Extract<Attempt["answer"], { kind: "answered" }>;

/** The start of the newest request of any SpaceX file that read. */
async function newestReadAt(ctx: QueryCtx): Promise<number | null> {
  const newest = await ctx.db
    .query("spacexFileStates")
    .withIndex("by_last_read_tried_at")
    .order("desc")
    .first();
  return newest?.lastReadTriedAt ?? null;
}

/** A file state's `lastReadTriedAt` after a try that started at `triedAt`. */
function lastReadAfter(
  state: Doc<"spacexFileStates">,
  outcome: { kind: string },
  triedAt: number,
): number | null {
  const previous = state.lastReadTriedAt ?? null;
  if (outcome.kind !== "read" && outcome.kind !== "partlyRead") return previous;
  return previous === null ? triedAt : Math.max(previous, triedAt);
}

/**
 * The fallback when a try could not be recorded at all: records, from its
 * outcome alone, what the source's stop rules need. A block or a
 * rate-limit answer stops the source and alerts. A soft block counts
 * towards the source's soft blocks in a row, and the third stops it; a
 * successful read is noted on its file's state, which resets that count.
 * Anything else records nothing.
 */
export const recordRefusal = internalMutation({
  args: {
    file: spaceXFileValidator,
    link: nullableString,
    /** When the request was started, which orders soft blocks. */
    triedAt: v.number(),
    at: v.number(),
    outcome: tryOutcomeValidator,
  },
  handler: async (ctx, { file, link, triedAt, at, outcome }) => {
    if (outcome.kind === "read" || outcome.kind === "partlyRead") {
      const state = await stateFor(ctx, file, link);
      await ctx.db.patch(state._id, {
        lastReadTriedAt: lastReadAfter(state, outcome, triedAt),
      });
      return { stopped: false };
    }
    const softBlocked = await countSoftBlock(
      ctx,
      "spacex",
      { file, link, name: subjectOf(file, link) },
      outcome,
      triedAt,
      at,
      () => newestReadAt(ctx),
    );
    if (!isRefusal(outcome) && !isSoftBlock(outcome)) {
      return { stopped: false };
    }
    // The file's own state, from the outcome alone: tried, one more bad
    // try, and any not-before time its Retry-After asks for.
    const state = await stateFor(ctx, file, link);
    const backoff = afterTryBackoff(state.consecutiveBadTries, outcome, at);
    await ctx.db.patch(state._id, {
      lastTriedAt: Math.max(state.lastTriedAt ?? at, at),
      consecutiveBadTries: backoff.badTries,
      notBefore: laterNotBefore(state.notBefore, backoff.notBefore, outcome),
    });
    if (!isRefusal(outcome)) return { stopped: softBlocked };
    if (isStopped(await currentStop(ctx, "spacex"))) return { stopped: false };
    const message = `${subjectOf(file, link)}: ${describeOutcome(outcome)}. Fetching from this source has stopped until the maintainer clears the stop. The try itself could not be recorded.`;
    await ctx.db.insert("sourceStops", {
      source: "spacex",
      stoppedAt: at,
      reason: message,
      clearedAt: null,
    });
    await applyAlerts(
      ctx,
      { file, link },
      [
        {
          op: "raise",
          key: `refusal:${outcome.kind}`,
          kind: outcome.kind === "blocked" ? "blocked" : "rateLimited",
          message,
        },
      ],
      at,
    );
    return { stopped: true };
  },
});

/** Step 1: records a try. Returns whether the job should store what it read. */
export const recordAttempt = internalMutation({
  args: { attempt: attemptValidator },
  handler: async (ctx, { attempt }) => {
    const { file, link, triedAt, answeredAt, answer } = attempt;
    const state = await stateFor(ctx, file, link);
    const effects = recordAttemptState(attemptStateOf(state), {
      triedAt,
      answeredAt,
      outcome: answer.outcome,
      content:
        answer.kind === "answered"
          ? { sha256: answer.sha256, haveValue: answer.haveValue }
          : null,
      recordFailure: attempt.recordFailure,
      subject: subjectOf(file, link),
      sourceStopped: isStopped(await currentStop(ctx, "spacex")),
    });
    const rawAnswerId =
      answer.kind === "answered"
        ? await recordRawAnswer(ctx, attempt, answer)
        : null;
    if (file === "countdown") {
      await ctx.db.insert("spacexCountdownSightings", {
        triedAt,
        answeredAt,
        rawAnswerId,
        outcomeKind: answer.outcome.kind,
        finalReadFor: attempt.finalReadFor,
        stale: effects.stale,
      });
    }
    if (effects.stop) {
      await ctx.db.insert("sourceStops", {
        source: "spacex",
        stoppedAt: answeredAt,
        reason: effects.stop.reason,
        clearedAt: null,
      });
    }
    await applyAlerts(ctx, { file, link }, effects.alerts, answeredAt);
    // A read notes its request time on its own file's state, in the patch
    // that records the try anyway, which is all a read does to the
    // source's soft-block count.
    await ctx.db.patch(state._id, {
      ...effects.state,
      lastReadTriedAt: lastReadAfter(state, answer.outcome, triedAt),
    });
    // Soft blocks are counted across the source's files, by request time,
    // whether or not this answer is stale for its own file.
    await countSoftBlock(
      ctx,
      "spacex",
      { file, link, name: subjectOf(file, link) },
      answer.outcome,
      triedAt,
      answeredAt,
      () => newestReadAt(ctx),
    );
    await markPlannerDue(ctx);
    await noteSourceAfterTry(
      ctx,
      SPACEX_FILE_SOURCES[file],
      state,
      effects.state,
      {
        shapeChanged: effects.stale
          ? undefined
          : shapeOfTry(answer.outcome.kind),
      },
    );
    return {
      stale: effects.stale,
      store: effects.store,
      outcomeKind: effects.state.lastOutcome?.kind ?? answer.outcome.kind,
    };
  },
});

async function recordRawAnswer(
  ctx: MutationCtx,
  { file, link, answeredAt }: Attempt,
  answer: Answered,
): Promise<Id<"spacexRawAnswers"> | null> {
  const existing = await ctx.db
    .query("spacexRawAnswers")
    .withIndex("by_file_link_and_sha256", (q) =>
      q.eq("file", file).eq("link", link).eq("sha256", answer.sha256),
    )
    .first();
  if (existing) {
    await ctx.db.patch(existing._id, {
      lastSeenAt: answeredAt,
      timesSeen: existing.timesSeen + 1,
    });
    return existing._id;
  }
  if (answer.body === null) return null;

  const budget = (await ctx.db
    .query("spacexRawBudgets")
    .withIndex("by_file", (q) => q.eq("file", file))
    .first()) ?? {
    _id: await ctx.db.insert("spacexRawBudgets", {
      file,
      keptBytes: 0,
      approachingAlerted: false,
      reachedAlerted: false,
    }),
    keptBytes: 0,
    approachingAlerted: false,
    reachedAlerted: false,
  };
  const decision = rawBudgetDecision(file, budget.keptBytes, answer.bytes, {
    approaching: budget.approachingAlerted,
    reached: budget.reachedAlerted,
  });
  if (decision.alert) {
    await applyAlerts(
      ctx,
      { file, link: null },
      [
        {
          op: "raise",
          key: `rawBudget:${decision.alert}`,
          kind: "rawBudget",
          message:
            decision.alert === "reached"
              ? `${spaceXFileNames[file]}: its raw budget is reached, so new raw answers are no longer kept; records are still read and stored, and nothing kept is deleted.`
              : `${spaceXFileNames[file]}: its raw answers have used 80% of their budget.`,
        },
      ],
      answeredAt,
    );
  }

  let storageId: Id<"_storage"> | null = null;
  let keptBytes = budget.keptBytes;
  if (decision.keep) {
    if (rawRetention[file] === "latestOnly") {
      const older = await ctx.db
        .query("spacexRawAnswers")
        .withIndex("by_file_link_and_sha256", (q) =>
          q.eq("file", file).eq("link", link),
        )
        .collect();
      for (const raw of older) {
        if (raw.storageId !== null) await ctx.storage.delete(raw.storageId);
        await ctx.db.delete(raw._id);
      }
      keptBytes = 0;
    }
    storageId = await ctx.storage.store(
      new Blob([answer.body], { type: "application/json" }),
    );
    keptBytes += answer.bytes;
  }
  await ctx.db.patch(budget._id, {
    keptBytes,
    approachingAlerted:
      budget.approachingAlerted || decision.alert === "approaching",
    reachedAlerted: budget.reachedAlerted || decision.alert === "reached",
  });
  return await ctx.db.insert("spacexRawAnswers", {
    file,
    link,
    sha256: answer.sha256,
    storageId,
    bytes: answer.bytes,
    outcomeKind: answer.outcome.kind,
    firstSeenAt: answeredAt,
    lastSeenAt: answeredAt,
    timesSeen: 1,
  });
}

/**
 * The file's state if the store begun by the try at `triedAt` is still the
 * pending one, or `null` if a newer answer replaced it and it must stop.
 */
async function pendingFor(
  ctx: MutationCtx,
  file: SpaceXFile,
  link: string | null,
  triedAt: number,
): Promise<Doc<"spacexFileStates"> | null> {
  const state = await findState(ctx, file, link);
  return state !== null && storeStillWanted(state, triedAt) ? state : null;
}

/** Marks records written in several steps as in progress, from the first step. */
async function beginBatches(
  ctx: MutationCtx,
  state: Doc<"spacexFileStates">,
  triedAt: number,
): Promise<void> {
  if (state.batchInProgress !== triedAt) {
    await ctx.db.patch(state._id, { batchInProgress: triedAt });
  }
}

const SUPERSEDED = { superseded: true, changed: false } as const;

/** Step 3: completes the store begun by a try, or records that it failed. */
export const finishStore = internalMutation({
  args: {
    file: spaceXFileValidator,
    link: nullableString,
    triedAt: v.number(),
    at: v.number(),
    outcome: tryOutcomeValidator,
    result: v.union(
      v.object({ stored: v.literal(true), changed: v.boolean() }),
      v.object({ stored: v.literal(false), reason: v.string() }),
    ),
  },
  handler: async (ctx, { file, link, triedAt, at, outcome, result }) => {
    const state = await findState(ctx, file, link);
    if (
      state === null ||
      (outcome.kind !== "read" && outcome.kind !== "partlyRead")
    ) {
      return SUPERSEDED;
    }
    const finished = finishStoreState(attemptStateOf(state), {
      triedAt,
      at,
      outcome,
      result: result.stored ? { stored: true } : result,
      subject: subjectOf(file, link),
    });
    if (!finished) return SUPERSEDED;
    await applyAlerts(ctx, { file, link }, finished.alerts, at);
    await ctx.db.patch(state._id, {
      ...finished.state,
      ...(result.stored
        ? {
            batchInProgress: null,
            ...(result.changed ? { storedChangedAt: at } : {}),
          }
        : {}),
    });
    await noteSourceAfterTry(
      ctx,
      SPACEX_FILE_SOURCES[file],
      state,
      finished.state,
      {
        shapeChanged: result.stored ? false : undefined,
      },
    );
    return { superseded: false, changed: result.stored && result.changed };
  },
});

/** Step 2 for the countdown file: at most 1,000 small entries, one mutation. */
export const storeCountdown = internalMutation({
  args: {
    triedAt: v.number(),
    at: v.number(),
    entries: v.array(countdownEntryValidator),
    markMissingUnlisted: v.boolean(),
  },
  handler: async (ctx, { triedAt, at, entries, markMissingUnlisted }) => {
    const state = await pendingFor(ctx, "countdown", null, triedAt);
    if (!state) return SUPERSEDED;
    // In progress until finishStore confirms it, so the rows are never
    // read with an older version.
    await beginBatches(ctx, state, triedAt);
    const docs = new Map(
      (await ctx.db.query("spacexCountdown").collect()).map((doc) => [
        doc.correlationId,
        doc,
      ]),
    );
    const writes = entryWrites(
      [...docs.values()].map((doc) => ({
        key: doc.correlationId,
        value: doc.entry,
        listed: doc.listed,
      })),
      entries.map((entry) => ({ key: entry.correlationId, value: entry })),
      markMissingUnlisted,
    );
    for (const { key, value } of [...writes.insert, ...writes.update]) {
      const doc = docs.get(key);
      const fields = { entry: value, listed: true, changedAt: at };
      if (doc) await ctx.db.patch(doc._id, fields);
      else {
        await ctx.db.insert("spacexCountdown", {
          correlationId: key,
          firstSeenAt: at,
          ...fields,
        });
      }
    }
    for (const key of writes.unlist) {
      const doc = docs.get(key);
      if (doc) await ctx.db.patch(doc._id, { listed: false, changedAt: at });
    }
    return { superseded: false, changed: hasWrites(writes) };
  },
});

/**
 * Step 2 for one mission's detail: a head document and its timelines in
 * chunks of 100 entries, in one mutation. An answer is at most 1 MiB, so
 * this writes at most about 1 MiB.
 */
export const storeMissionDetail = internalMutation({
  args: {
    link: v.string(),
    triedAt: v.number(),
    at: v.number(),
    valueSha256: v.string(),
    head: missionDetailHeadValidator,
    timelineChunks: v.array(timelineChunkValidator),
    cadence: v.object({
      lastPlannedEventSeconds: v.union(v.number(), v.null()),
      vehicleTrackerEnabled: v.union(v.boolean(), v.null()),
    }),
  },
  handler: async (ctx, args) => {
    const { link, at } = args;
    const state = await pendingFor(ctx, "missionDetail", link, args.triedAt);
    if (!state) return SUPERSEDED;
    await beginBatches(ctx, state, args.triedAt);
    const seconds = args.cadence.lastPlannedEventSeconds;
    if (
      isLiveWindowClamped(seconds) &&
      seconds !== state.lastPlannedEventSeconds
    ) {
      await applyAlerts(
        ctx,
        { file: "missionDetail", link },
        [
          {
            op: "raise",
            key: `liveWindowClamped:${String(seconds)}`,
            kind: "liveWindowClamped",
            message: `${subjectOf("missionDetail", link)}: its post-launch timeline reaches ${String(seconds)} s after T-zero, past the 48 hours the cadence follows, so its live window is taken to close 48 hours after T-zero.`,
          },
        ],
        at,
      );
    }
    await ctx.db.patch(state._id, args.cadence);
    const existing = await ctx.db
      .query("spacexMissionDetails")
      .withIndex("by_link", (q) => q.eq("link", link))
      .first();
    if (existing?.valueSha256 === args.valueSha256) {
      return { superseded: false, changed: false };
    }
    const oldChunks = await ctx.db
      .query("spacexMissionDetailTimelines")
      .withIndex("by_link", (q) => q.eq("link", link))
      .collect();
    for (const chunk of oldChunks) await ctx.db.delete(chunk._id);
    for (const chunk of args.timelineChunks) {
      await ctx.db.insert("spacexMissionDetailTimelines", { link, ...chunk });
    }
    if (existing) {
      await ctx.db.patch(existing._id, {
        head: args.head,
        valueSha256: args.valueSha256,
        changedAt: at,
      });
    } else {
      await ctx.db.insert("spacexMissionDetails", {
        link,
        head: args.head,
        valueSha256: args.valueSha256,
        firstSeenAt: at,
        changedAt: at,
      });
    }
    return { superseded: false, changed: true };
  },
});

/**
 * Step 2 for the mission list, one batch: up to 1,000 entries and 4 MiB.
 * Each entry is one document, stamped with the try that listed it.
 */
export const storeMissionListBatch = internalMutation({
  args: {
    triedAt: v.number(),
    at: v.number(),
    entries: v.array(
      v.object({
        link: v.string(),
        occurrence: v.number(),
        entry: missionListEntryValidator,
      }),
    ),
  },
  handler: async (ctx, { triedAt, at, entries }) => {
    const state = await pendingFor(ctx, "missionList", null, triedAt);
    if (!state) return SUPERSEDED;
    await beginBatches(ctx, state, triedAt);
    let changed = false;
    for (const { link, occurrence, entry } of entries) {
      const doc = await ctx.db
        .query("spacexMissionList")
        .withIndex("by_link_and_occurrence", (q) =>
          q.eq("link", link).eq("occurrence", occurrence),
        )
        .first();
      if (!doc) {
        await ctx.db.insert("spacexMissionList", {
          link,
          occurrence,
          correlationId: entry.correlationId,
          entry,
          listed: true,
          lastListedIn: triedAt,
          firstSeenAt: at,
          changedAt: at,
        });
        changed = true;
      } else if (!doc.listed || !sameValue(doc.entry, entry)) {
        await ctx.db.patch(doc._id, {
          correlationId: entry.correlationId,
          entry,
          listed: true,
          lastListedIn: triedAt,
          changedAt: at,
        });
        changed = true;
      } else {
        await ctx.db.patch(doc._id, { lastListedIn: triedAt });
      }
    }
    return { superseded: false, changed };
  },
});

/**
 * After a mission list that read in full: unlists up to 1,000 listed
 * entries the answer did not have. The job calls it until none are left.
 */
export const unlistMissingMissions = internalMutation({
  args: { triedAt: v.number(), at: v.number() },
  handler: async (ctx, { triedAt, at }) => {
    const state = await pendingFor(ctx, "missionList", null, triedAt);
    if (!state) return { ...SUPERSEDED, more: false };
    await beginBatches(ctx, state, triedAt);
    const missing = await ctx.db
      .query("spacexMissionList")
      .withIndex("by_listed_and_last_listed_in", (q) =>
        q.eq("listed", true).lt("lastListedIn", triedAt),
      )
      .take(1000);
    for (const doc of missing) {
      await ctx.db.patch(doc._id, { listed: false, changedAt: at });
    }
    return {
      superseded: false,
      changed: missing.length > 0,
      more: missing.length === 1000,
    };
  },
});

/** What is stored of each vehicle's trajectory, so the job writes only what changed. */
export const storedTrajectories = internalQuery({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query("spacexTrackerVehicles").collect()).map((doc) => ({
      key: doc.key,
      length: doc.trajectoryLength,
      sha256: doc.trajectorySha256,
      lastInstantMs: doc.trajectoryLastInstantMs,
      generation: doc.generation,
      nextChunkIndex: doc.nextChunkIndex,
    })),
});

/** Step 2 for the tracker, one batch of trajectory chunks of up to 1,000 samples. */
export const storeTrackerChunks = internalMutation({
  args: {
    triedAt: v.number(),
    chunks: v.array(
      v.object({
        key: v.string(),
        generation: v.number(),
        chunkIndex: v.number(),
        samples: v.array(trackerSampleValidator),
      }),
    ),
  },
  handler: async (ctx, { triedAt, chunks }) => {
    const state = await pendingFor(ctx, "vehicleTracker", null, triedAt);
    if (!state) return SUPERSEDED;
    await beginBatches(ctx, state, triedAt);
    for (const chunk of chunks) {
      // A chunk left at this index by an append that never finished is
      // replaced, not duplicated.
      const leftOver = await ctx.db
        .query("spacexTrackerSampleChunks")
        .withIndex("by_key_generation_and_chunk", (q) =>
          q
            .eq("key", chunk.key)
            .eq("generation", chunk.generation)
            .eq("chunkIndex", chunk.chunkIndex),
        )
        .first();
      if (leftOver) await ctx.db.delete(leftOver._id);
      await ctx.db.insert("spacexTrackerSampleChunks", chunk);
    }
    return { superseded: false, changed: chunks.length > 0 };
  },
});

/**
 * Last step for the tracker: its state; each vehicle's current sample,
 * written whenever it changed; each changed trajectory pointed at its
 * chunks; missing vehicles unlisted; and up to 20 chunks of earlier
 * generations deleted (any left are deleted by the next answers).
 */
export const finishTracker = internalMutation({
  args: {
    triedAt: v.number(),
    at: v.number(),
    header: trackerAnswerHeaderValidator,
    vehicles: v.array(
      v.object({
        key: v.string(),
        current: currentTrackerSampleValidator,
        trajectory: v.union(
          v.null(),
          v.object({
            length: v.number(),
            sha256: v.string(),
            lastInstantMs: v.union(v.number(), v.null()),
            generation: v.number(),
            nextChunkIndex: v.number(),
          }),
        ),
      }),
    ),
    markMissingUnlisted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { triedAt, at } = args;
    const state = await pendingFor(ctx, "vehicleTracker", null, triedAt);
    if (!state) return SUPERSEDED;
    await beginBatches(ctx, state, triedAt);
    let changed = false;
    const stored = await ctx.db.query("spacexVehicleTracker").first();
    const header = nextTrackerHeader(stored?.header ?? null, args.header);
    if (!stored) {
      await ctx.db.insert("spacexVehicleTracker", {
        header,
        firstSeenAt: at,
        changedAt: at,
      });
      changed = true;
    } else if (!sameValue(stored.header, header)) {
      await ctx.db.patch(stored._id, { header, changedAt: at });
      changed = true;
    }
    const docs = new Map(
      (await ctx.db.query("spacexTrackerVehicles").collect()).map((doc) => [
        doc.key,
        doc,
      ]),
    );
    for (const vehicle of args.vehicles) {
      const doc = docs.get(vehicle.key);
      const trajectory = vehicle.trajectory
        ? {
            trajectoryLength: vehicle.trajectory.length,
            trajectorySha256: vehicle.trajectory.sha256,
            trajectoryLastInstantMs: vehicle.trajectory.lastInstantMs,
            generation: vehicle.trajectory.generation,
            nextChunkIndex: vehicle.trajectory.nextChunkIndex,
          }
        : null;
      if (!doc) {
        if (!trajectory) continue;
        await ctx.db.insert("spacexTrackerVehicles", {
          key: vehicle.key,
          current: vehicle.current,
          ...trajectory,
          listed: true,
          firstSeenAt: at,
          changedAt: at,
        });
        changed = true;
      } else if (
        trajectory ||
        !doc.listed ||
        !sameValue(doc.current, vehicle.current)
      ) {
        await ctx.db.patch(doc._id, {
          current: vehicle.current,
          ...(trajectory ?? {}),
          listed: true,
          changedAt: at,
        });
        changed = true;
      }
    }
    if (args.markMissingUnlisted) {
      const inAnswer = new Set(args.vehicles.map((vehicle) => vehicle.key));
      for (const doc of docs.values()) {
        if (doc.listed && !inAnswer.has(doc.key)) {
          await ctx.db.patch(doc._id, { listed: false, changedAt: at });
          changed = true;
        }
      }
    }
    // Chunks of earlier generations, including a store that stopped
    // part-way, read through the index and at most 20 (about 4 MB) a time.
    let left = 20;
    for (const doc of await ctx.db.query("spacexTrackerVehicles").collect()) {
      if (left === 0) break;
      const old = await ctx.db
        .query("spacexTrackerSampleChunks")
        .withIndex("by_key_generation_and_chunk", (q) =>
          q.eq("key", doc.key).lt("generation", doc.generation),
        )
        .take(left);
      for (const chunk of old) await ctx.db.delete(chunk._id);
      left -= old.length;
    }
    return { superseded: false, changed };
  },
});
