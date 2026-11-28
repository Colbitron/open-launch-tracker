/**
 * The fetch jobs for SpaceX's website files, one per file. The planner
 * (spacexSchedule.ts) schedules them; the maintainer can also run one by hand:
 *
 *   pnpm exec convex run spacex:fetchCountdown '{}'
 *
 * Each makes at most one request, and none while fetching is off or the
 * source is stopped, saying so in its result. An answer that is not a
 * success never reaches a reader, and a redirect is never followed. A try
 * is recorded before anything it gave is stored, so a failure to store is
 * recorded and alerted rather than lost (spacexRecords.ts).
 */
import { v } from "convex/values";
import type { ReadResult } from "../src/read-result";
import {
  readCountdown,
  readMissionDetail,
  readMissionList,
  readVehicleTracker,
  spaceXFileNames,
  type CountdownEntry,
  type MissionDetail,
  type MissionListEntry,
  type SpaceXFile,
  type VehicleTracker,
} from "../src/spacex";
import { readSpaceXFetchSettings } from "../src/spacex/fetch-settings";
import {
  linkDifference,
  requestLimits,
  spaceXAddress,
} from "../src/spacex/requests";
import {
  canonical,
  cadenceInputsOf,
  chunks,
  keyMissionListEntries,
  needsReading,
  packBatches,
  planTrajectoryWrite,
  splitMissionDetail,
  storeDecision,
  TRACKER_SAMPLES_PER_CHUNK,
  type StoreDecision,
} from "../src/spacex/storing";
import {
  classifyStatus,
  describeOutcome,
  jobGate,
  outcomeOfRead,
  shapeChangedOutcome,
  toWellFormed,
  type TryOutcome,
} from "../src/source-state";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { fetchAnswer, sha256Hex } from "./fetchAnswer";

/** What a job reports. */
type JobResult =
  | { fetched: false; reason: string }
  | { fetched: true; outcome: TryOutcome["kind"]; summary: string };

type Request =
  | { file: Exclude<SpaceXFile, "missionDetail"> }
  | { file: "missionDetail"; link: string };

/** Who the store step writes for: the try, and when its answer came. */
interface StoreContext {
  ctx: ActionCtx;
  triedAt: number;
  at: number;
}

/** What a store step reports. */
interface StoreResult {
  superseded: boolean;
  changed: boolean;
}

/**
 * Fetches one file, records the try, then stores what it gave with
 * `store`. `read` is the file's reader.
 */
async function runJob<T>(
  ctx: ActionCtx,
  request: Request,
  finalRead: { correlationId: string; tZeroMs: number } | null,
  read: (input: unknown) => ReadResult<T>,
  store: (
    to: StoreContext,
    value: T,
    decision: StoreDecision<T>,
  ) => Promise<StoreResult>,
): Promise<JobResult> {
  const settings = readSpaceXFetchSettings(process.env);
  if (!settings.enabled) return { fetched: false, reason: settings.reason };
  const { file } = request;
  const link = request.file === "missionDetail" ? request.link : null;
  const before = await ctx.runQuery(internal.spacexRecords.beforeFetch, {
    file,
    link,
    finalRead,
  });
  const gate = jobGate(
    settings,
    before.stop,
    finalRead === null ? null : { wanted: before.finalReadWanted },
    before.notBefore,
    Date.now(),
  );
  if (!gate.go) return { fetched: false, reason: gate.reason };

  const triedAt = Date.now();
  const attempt = {
    file,
    link,
    triedAt,
    finalReadFor: finalRead?.tZeroMs ?? null,
  };
  const name = spaceXFileNames[file];

  // A link that would name another path on the host is a shape difference,
  // found before any request.
  const refused = link === null ? null : linkDifference(link);
  if (refused) {
    const outcome = shapeChangedOutcome([refused]);
    await record(ctx, {
      ...attempt,
      answeredAt: triedAt,
      answer: { kind: "failed", outcome },
    });
    return { fetched: false, reason: describeOutcome(outcome) };
  }

  const answer = await fetchAnswer(spaceXAddress(gate.baseUrl, request), {
    userAgent: gate.userAgent,
    ...requestLimits[file],
  });
  const answeredAt = Date.now();

  let outcome: TryOutcome;
  let decision: StoreDecision<T> | null = null;
  if (answer.kind === "status") {
    const classified = classifyStatus(answer.status, answer, answeredAt);
    outcome =
      classified === "success"
        ? { kind: "otherStatus", status: answer.status }
        : classified;
  } else if (answer.kind === "tooLarge") {
    outcome = {
      kind: "unusable",
      cause: "tooLarge",
      reason: `${name}: the answer is larger than ${String(answer.maxBytes)} bytes, so it was not read.`,
    };
  } else if (answer.kind === "networkFailure") {
    outcome = { kind: "networkFailure", reason: bounded(answer.reason) };
  } else {
    const sha256 = await sha256Hex(answer.bytes);
    const unchanged = !needsReading(before.storedSha256, sha256);
    if (unchanged) {
      outcome = { kind: "read" };
    } else {
      const parsed = parseJson(answer.bytes);
      if (parsed.ok) {
        const result = read(parsed.value);
        outcome = outcomeOfRead(result);
        decision = storeDecision(result);
      } else {
        outcome = {
          kind: "unusable",
          cause: parsed.cause,
          reason: `${name}: ${parsed.reason}`,
        };
      }
    }
    const recorded = await record(ctx, {
      ...attempt,
      answeredAt,
      answer: {
        kind: "answered",
        sha256,
        bytes: answer.bytes.byteLength,
        body: sha256 === before.previousSha256 ? null : answer.bytes.buffer,
        outcome,
        haveValue: decision?.value != null,
      },
    });
    const summary = describeOutcome(outcome);
    if (recorded.stale && !recorded.store) {
      return {
        fetched: true,
        outcome: outcome.kind,
        summary: `${summary}. A newer answer had already been recorded, so this one stored nothing.`,
      };
    }
    if (recorded.store && decision === null) {
      // Taken for unchanged from what was stored before the request, but
      // what is stored now differs: read it, to store it.
      const parsed = parseJson(answer.bytes);
      decision = parsed.ok ? storeDecision(read(parsed.value)) : null;
    }
    if (
      recorded.store &&
      (outcome.kind === "read" || outcome.kind === "partlyRead")
    ) {
      const to = { ctx, triedAt, at: answeredAt };
      let result:
        { stored: true; changed: boolean } | { stored: false; reason: string };
      try {
        if (decision?.value == null) {
          throw new Error("the content no longer reads, so it was not stored.");
        }
        const stored = await store(to, decision.value, decision);
        if (stored.superseded) {
          return {
            fetched: true,
            outcome: outcome.kind,
            summary: `${summary}. A newer answer was recorded while this one was being stored, so storing stopped.`,
          };
        }
        result = { stored: true, changed: stored.changed };
      } catch (error) {
        result = { stored: false, reason: bounded(errorMessage(error)) };
      }
      await ctx.runMutation(internal.spacexRecords.finishStore, {
        file,
        link,
        triedAt,
        at: answeredAt,
        outcome,
        result,
      });
      if (!result.stored) {
        return {
          fetched: true,
          outcome: "notStored",
          summary: `${summary}. Storing it failed: ${result.reason}`,
        };
      }
    }
    // With nothing stored by this job, its result is what the state
    // recorded, such as notStored when recording its body failed.
    const recordedKind = recorded.store ? outcome.kind : recorded.outcomeKind;
    return {
      fetched: true,
      outcome: recordedKind,
      summary:
        recordedKind === outcome.kind
          ? summary
          : `${summary}. Recorded as ${recordedKind}: its content was not stored.`,
    };
  }

  await record(ctx, {
    ...attempt,
    answeredAt,
    answer: { kind: "failed", outcome },
  });
  return {
    fetched: true,
    outcome: outcome.kind,
    summary: describeOutcome(outcome),
  };
}

/**
 * Records a try. If recording it fails, as storing its raw body might, it
 * is recorded again without the body. The original outcome still counts,
 * a block or a rate-limit answer still stops the source, the content is
 * not stored this time, and the maintainer is alerted that it was not.
 */
async function record(
  ctx: ActionCtx,
  attempt: {
    file: SpaceXFile;
    link: string | null;
    triedAt: number;
    answeredAt: number;
    finalReadFor: number | null;
    answer:
      | { kind: "failed"; outcome: TryOutcome }
      | {
          kind: "answered";
          sha256: string;
          bytes: number;
          body: ArrayBuffer | null;
          outcome: TryOutcome;
          haveValue: boolean;
        };
  },
): Promise<{
  stale: boolean;
  store: boolean;
  outcomeKind: TryOutcome["kind"];
}> {
  try {
    return await ctx.runMutation(internal.spacexRecords.recordAttempt, {
      attempt: { ...attempt, recordFailure: null },
    });
  } catch (error) {
    const recordFailure = `recording the try with its raw answer failed: ${bounded(errorMessage(error))}`;
    try {
      return await ctx.runMutation(internal.spacexRecords.recordAttempt, {
        attempt: {
          ...attempt,
          recordFailure,
          answer:
            attempt.answer.kind === "answered"
              ? { ...attempt.answer, body: null, haveValue: false }
              : attempt.answer,
        },
      });
    } catch (secondError) {
      // Not even the try could be recorded: a block or a rate-limit answer
      // still stops the source, and a soft block or a read still counts
      // towards its soft blocks in a row, from the outcome alone, before
      // the job fails.
      await ctx.runMutation(internal.spacexRecords.recordRefusal, {
        file: attempt.file,
        link: attempt.link,
        triedAt: attempt.triedAt,
        at: attempt.answeredAt,
        outcome: attempt.answer.outcome,
      });
      throw secondError;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A message from elsewhere, safe and short enough to store. */
function bounded(message: string): string {
  const safe = toWellFormed(message);
  return safe.length > 500 ? `${safe.slice(0, 500)}…` : safe;
}

function parseJson(
  bytes: Uint8Array<ArrayBuffer>,
):
  | { ok: true; value: unknown }
  | { ok: false; cause: "notUtf8" | "html" | "notJson"; reason: string } {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      cause: "notUtf8",
      reason: "the answer is not UTF-8 text.",
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    // Markup where JSON should be, such as a challenge or error page sent
    // with status 200: a soft block (isSoftBlock).
    if (/^\uFEFF?\s*</.test(text)) {
      return {
        ok: false,
        cause: "html",
        reason: `the answer is an HTML page, not JSON (${String(bytes.byteLength)} bytes).`,
      };
    }
    return {
      ok: false,
      cause: "notJson",
      reason: `the answer is not JSON (${String(bytes.byteLength)} bytes).`,
    };
  }
}

/** SHA-256 of a value however its fields are ordered. */
async function valueSha256(value: unknown): Promise<string> {
  return await sha256Hex(new TextEncoder().encode(canonical(value)));
}

const jobResult = v.union(
  v.object({ fetched: v.literal(false), reason: v.string() }),
  v.object({
    fetched: v.literal(true),
    outcome: v.string(),
    summary: v.string(),
  }),
);

export const fetchMissionList = internalAction({
  args: {},
  returns: jobResult,
  handler: (ctx): Promise<JobResult> =>
    runJob(
      ctx,
      { file: "missionList" },
      null,
      readMissionList,
      storeMissionList,
    ),
});

/**
 * One document per mission, written in batches of at most 1,000 entries
 * and 4 MiB, then the missions the answer lacks unlisted.
 */
async function storeMissionList(
  { ctx, triedAt, at }: StoreContext,
  entries: MissionListEntry[],
  decision: StoreDecision<MissionListEntry[]>,
): Promise<StoreResult> {
  let changed = false;
  for (const batch of packBatches(keyMissionListEntries(entries))) {
    const result = await ctx.runMutation(
      internal.spacexRecords.storeMissionListBatch,
      { triedAt, at, entries: batch },
    );
    if (result.superseded) return result;
    changed ||= result.changed;
  }
  if (decision.markMissingUnlisted) {
    for (;;) {
      const result = await ctx.runMutation(
        internal.spacexRecords.unlistMissingMissions,
        { triedAt, at },
      );
      if (result.superseded) return result;
      changed ||= result.changed;
      if (!result.more) break;
    }
  }
  return { superseded: false, changed };
}

export const fetchMissionDetail = internalAction({
  args: {
    /** The mission's `link`, exactly as the mission list gives it. */
    link: v.string(),
  },
  returns: jobResult,
  handler: (ctx, { link }): Promise<JobResult> =>
    runJob(
      ctx,
      { file: "missionDetail", link },
      null,
      readMissionDetail,
      async ({ ctx: actionCtx, triedAt, at }, detail: MissionDetail) => {
        const { head, timelineChunks } = splitMissionDetail(detail);
        return await actionCtx.runMutation(
          internal.spacexRecords.storeMissionDetail,
          {
            link,
            triedAt,
            at,
            valueSha256: await valueSha256(detail),
            head,
            timelineChunks,
            cadence: cadenceInputsOf(detail),
          },
        );
      },
    ),
});

export const fetchCountdown = internalAction({
  args: {
    /** For a read in the last three seconds, the mission and T-zero it is for. */
    finalRead: v.optional(
      v.union(
        v.object({ correlationId: v.string(), tZeroMs: v.number() }),
        v.null(),
      ),
    ),
  },
  returns: jobResult,
  handler: (ctx, { finalRead }): Promise<JobResult> =>
    runJob(
      ctx,
      { file: "countdown" },
      finalRead ?? null,
      readCountdown,
      async (
        { ctx: actionCtx, triedAt, at },
        entries: CountdownEntry[],
        decision,
      ) =>
        await actionCtx.runMutation(internal.spacexRecords.storeCountdown, {
          triedAt,
          at,
          entries,
          markMissingUnlisted: decision.markMissingUnlisted,
        }),
    ),
});

export const fetchVehicleTracker = internalAction({
  args: {},
  returns: jobResult,
  handler: (ctx): Promise<JobResult> =>
    runJob(
      ctx,
      { file: "vehicleTracker" },
      null,
      readVehicleTracker,
      storeVehicleTracker,
    ),
});

/**
 * The vehicle tracker: each vehicle's current sample, stored apart from its
 * trajectory; a trajectory written only when it changed, and then only its
 * new samples when the stored ones are its unchanged start
 * (`planTrajectoryWrite`); chunks of 1,000 samples written in batches of at
 * most 4 MiB; then the tracker's state and vehicles.
 */
async function storeVehicleTracker(
  { ctx, triedAt, at }: StoreContext,
  tracker: VehicleTracker,
  decision: StoreDecision<VehicleTracker>,
): Promise<StoreResult> {
  const vehicles = tracker.state === "on" ? tracker.vehicles : [];
  const stored = new Map(
    (await ctx.runQuery(internal.spacexRecords.storedTrajectories, {})).map(
      (trajectory) => [trajectory.key, trajectory],
    ),
  );
  const finished = [];
  const chunkItems = [];
  for (const vehicle of vehicles) {
    const samples = vehicle.trajectory.map((sample) => ({
      ...sample,
      positionMeters: [...sample.positionMeters],
    }));
    const before = stored.get(vehicle.key) ?? null;
    const sha256 = await valueSha256(samples);
    const grew = before !== null && samples.length > before.length;
    const plan = planTrajectoryWrite(
      before,
      {
        length: samples.length,
        sha256,
        prefixSha256: grew
          ? await valueSha256(samples.slice(0, before.length))
          : null,
        firstNewInstantMs: grew
          ? (samples[before.length]?.instantMs ?? null)
          : null,
      },
      triedAt,
    );
    const current = {
      ...vehicle.current,
      positionMeters: [...vehicle.current.positionMeters],
    };
    if (plan.mode === "unchanged") {
      finished.push({ key: vehicle.key, current, trajectory: null });
      continue;
    }
    const fromSample = plan.mode === "append" ? plan.fromSample : 0;
    const firstChunkIndex = plan.mode === "append" ? plan.firstChunkIndex : 0;
    const newChunks = chunks(
      samples.slice(fromSample),
      TRACKER_SAMPLES_PER_CHUNK,
    );
    for (const [offset, part] of newChunks.entries()) {
      chunkItems.push({
        key: vehicle.key,
        generation: plan.generation,
        chunkIndex: firstChunkIndex + offset,
        samples: part,
      });
    }
    finished.push({
      key: vehicle.key,
      current,
      trajectory: {
        length: samples.length,
        sha256,
        lastInstantMs: samples.at(-1)?.instantMs ?? null,
        generation: plan.generation,
        nextChunkIndex: firstChunkIndex + newChunks.length,
      },
    });
  }
  let changed = false;
  for (const batch of packBatches(chunkItems)) {
    const result = await ctx.runMutation(
      internal.spacexRecords.storeTrackerChunks,
      { triedAt, chunks: batch },
    );
    if (result.superseded) return result;
    changed ||= result.changed;
  }
  const result = await ctx.runMutation(internal.spacexRecords.finishTracker, {
    triedAt,
    at,
    header:
      tracker.state === "off"
        ? { state: "off" }
        : {
            state: "on",
            generatedAtMs: tracker.generatedAtMs,
            coordinateFrame: tracker.coordinateFrame,
            samplePeriodSeconds: tracker.samplePeriodSeconds,
          },
    vehicles: finished,
    markMissingUnlisted: decision.markMissingUnlisted,
  });
  return { superseded: result.superseded, changed: changed || result.changed };
}
