/**
 * The sources file, `v1/sources.json`: when each source last answered, for
 * the site's status page (README.md, "The sources file"). Nothing here
 * runs unless `SOURCES_FILE_PUBLISHING` is `on`: the fetch jobs' notes
 * (convex/sourcesNotes.ts) return at once, so no write is ever asked for.
 *
 * - `write`, scheduled by a note `GATHER_MS` after it, makes the file from
 *   the records and writes it with the R2 client, which purges every copy
 *   of its address ("The purge" under "Writing published files to R2"),
 *   only when its bytes differ from the last ones R2 took.
 * - `take` and `finish` are the write's two steps in the store: the first
 *   reads the records, and writes nothing; the second records what the
 *   write did. `seedRecords` seeds the records from the fetch jobs' stores,
 *   once, before the first write.
 * - `noteNothingToAsk` is for a job whose gate is in an action, as
 *   Horizons' is.
 * - `status`, for the maintainer: the records and the last write.
 */
import { serializeSourcesFile } from "@open-launch-tracker/flight-model";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { printable } from "../src/alert-email";
import { applyAlerts } from "./alerts";
import {
  type CopyNotPurged,
  publishFile,
  purgeAddress,
} from "./cloudflareTarget";
import { sha256Hex } from "./fetchAnswer";
import { findState as findSpaceXState } from "./spacexRecords";
import { fileState, keepRecord, noteSource, recordOf } from "./sourcesNotes";
import { bucketKey } from "../src/publisher/area";
import {
  failureRetryable,
  HORIZONS_RUNS_READ,
  retryDelayMs,
  SOURCES_FILE_PATH,
  SPACEX_FILE_SOURCES,
  type SourceNote,
  sourcesFileSwitch,
  sourcesStateOf,
  withNote,
  writeWanted,
} from "../src/sources-file/rules";
import { sourceIdValidator } from "../src/sources-file/stored-values";

const READ = new Set(["read", "partlyRead"]);

/**
 * What the fetch jobs' stores already say of each source, for the first
 * write: the SpaceX files' and Launch Library 2's queries' states, CelesTrak's
 * launches and Horizons' last run. Read once on each deployment, when the
 * switch is first on, so that a source that answers rarely is not shown as
 * not read yet until its next answer.
 */
async function seedNotes(ctx: MutationCtx): Promise<SourceNote[]> {
  const notes: SourceNote[] = [];
  for (const file of ["countdown", "missionList", "vehicleTracker"] as const) {
    const state = await findSpaceXState(ctx, file, null);
    if (state === null) continue;
    notes.push({
      source: SPACEX_FILE_SOURCES[file],
      answeredMs: state.storedFetchedAt,
      shapeChanged: state.lastOutcome?.kind === "shapeChanged",
    });
  }
  const details = await ctx.db
    .query("spacexFileStates")
    .withIndex("by_file_and_link", (q) => q.eq("file", "missionDetail"))
    .collect();
  const newestDetail = details.reduce<(typeof details)[number] | null>(
    (newest, state) =>
      newest === null || (state.lastTriedAt ?? 0) > (newest.lastTriedAt ?? 0)
        ? state
        : newest,
    null,
  );
  for (const state of details) {
    notes.push({
      source: "spacex-mission-detail",
      answeredMs: state.storedFetchedAt,
      shapeChanged:
        state === newestDetail && state.lastOutcome?.kind === "shapeChanged",
    });
  }
  const queries = await ctx.db.query("launchLibrary2QueryStates").collect();
  for (const state of queries) {
    notes.push({
      source: "launch-library-2",
      answeredMs: state.storedFetchedAt,
    });
  }
  const launches = await ctx.db.query("celestrakLaunchQueries").collect();
  for (const launch of launches) {
    if (launch.lastOutcome !== null && READ.has(launch.lastOutcome.kind)) {
      notes.push({ source: "celestrak", answeredMs: launch.lastAnsweredAt });
    }
  }
  const horizons = await ctx.db.query("horizonsMissions").collect();
  for (const mission of horizons) {
    const run = mission.lastRun;
    if (run !== null && HORIZONS_RUNS_READ.has(run.result)) {
      notes.push({ source: "jpl-horizons", answeredMs: run.endedAt });
    }
  }
  return notes;
}

/**
 * Seeds the records from the stores: a seed's answer is kept where it is
 * later than the record's, and its shape only for a source not yet noted,
 * whose newer notes say how it stands.
 */
async function seed(ctx: MutationCtx): Promise<void> {
  for (const note of await seedNotes(ctx)) {
    const doc = await recordOf(ctx, note.source);
    const { record, changed } = withNote(
      doc ?? undefined,
      doc ? { source: note.source, answeredMs: note.answeredMs ?? null } : note,
    );
    if (changed) await keepRecord(ctx, doc, record);
  }
}

/**
 * Once on each deployment, before the first write: the records seeded
 * from the fetch jobs' stores (`seedNotes`).
 */
export const seedRecords = internalMutation({
  args: {},
  handler: async (ctx) => {
    const state = await fileState(ctx);
    if (state === null || state.seeded) return;
    await seed(ctx);
    await ctx.db.patch(state._id, { seeded: true });
  },
});

/**
 * A write's first step, which writes nothing: the records to write and
 * what was last written. No lease is taken, as two writes overlap only if
 * one is asked for within the second a write takes (README.md, "Known
 * limits" under "The sources file").
 */
export const take = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await fileState(ctx);
    if (state === null) {
      return { go: false as const, reason: "Nothing has been noted yet." };
    }
    const records = (await ctx.db.query("sourceRecords").collect()).map(
      ({ source, lastAnsweredMs, lastNothingToAskMs, shapeChanged }) => ({
        source,
        ...(lastAnsweredMs === undefined ? {} : { lastAnsweredMs }),
        ...(lastNothingToAskMs === undefined ? {} : { lastNothingToAskMs }),
        ...(shapeChanged === undefined ? {} : { shapeChanged }),
      }),
    );
    return {
      go: true as const,
      seeded: state.seeded,
      records,
      writtenSha256: state.writtenSha256,
      purgeOwed: state.purgeOwed,
    };
  },
});

/** The maintainer's alerts of the sources file, in the publisher's name. */
const ALERT_SUBJECT = {
  source: "publisher",
  file: null,
  link: SOURCES_FILE_PATH,
} as const;

const failureValidator = v.object({
  /** The publisher's alert kind: the file not written, or its purge not taken. */
  kind: v.union(v.literal("notWritten"), v.literal("notPurged")),
  /** Whether trying again may help (`failureRetryable`). */
  retryable: v.boolean(),
  message: v.string(),
});

/**
 * A write's second step: what it did. A failure is tried again after
 * `retryDelayMs`, four times at most in a row, unless a note has asked for
 * the next write meanwhile; once it is not, the maintainer is alerted, in the
 * hourly digest, once for the run of failures, and the write that next
 * succeeds closes it with a `recovered`.
 */
export const finish = internalMutation({
  args: {
    outcome: v.string(),
    /** The first 16 digits of the SHA-256 of the content R2 took; `null` where it took none. */
    writtenSha256: v.union(v.string(), v.null()),
    /** Whether its purge is owed; absent where the write does not know, as after a throw. */
    purgeOwed: v.optional(v.boolean()),
    /** What went wrong, or `null` for a write that did what it had to. */
    failure: v.union(failureValidator, v.null()),
  },
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    const state = await fileState(ctx);
    if (state === null) return;
    const kept = {
      ...(args.writtenSha256 === null
        ? {}
        : { writtenSha256: args.writtenSha256, writtenAt: nowMs }),
      purgeOwed: args.purgeOwed ?? state.purgeOwed,
      lastOutcome: args.outcome,
      lastOutcomeAt: nowMs,
    };
    const { failure } = args;
    if (failure === null) {
      if (state.alerted) {
        await applyAlerts(
          ctx,
          ALERT_SUBJECT,
          [
            {
              op: "raise",
              key: `recovered:${String(nowMs)}`,
              kind: "recovered",
              message: `${bucketKey(SOURCES_FILE_PATH)} is written again (${args.outcome}).`,
            },
          ],
          nowMs,
        );
      }
      await ctx.db.patch(state._id, {
        ...kept,
        failuresInARow: 0,
        alerted: false,
      });
      return;
    }
    const failuresInARow = state.failuresInARow + 1;
    const delayMs = retryDelayMs(failuresInARow, failure.retryable);
    // Unless a note has asked for the next write meanwhile.
    const retry = delayMs !== null && writeWanted(state.writeDueAt, nowMs);
    if (retry) {
      await ctx.scheduler.runAfter(delayMs, internal.sourcesFile.write, {});
    }
    const alert = delayMs === null && !state.alerted;
    if (alert) {
      await applyAlerts(
        ctx,
        ALERT_SUBJECT,
        [
          {
            op: "raise",
            key: `${failure.kind}:${String(nowMs)}`,
            kind: failure.kind,
            // Short: the digest cuts a message at 600 characters, and a
            // purge's failure names each copy, up to six; what was done
            // and the commands are the digest's own lines.
            message: `${bucketKey(SOURCES_FILE_PATH)} ${failure.kind === "notPurged" ? "was written, but not every cached copy was cleared" : "was not written"}: ${failure.message} ${failure.retryable ? `Failed ${String(failuresInARow)} times in a row; no longer tried again by itself.` : "Not tried again: the same request would get the same answer."}`,
          },
        ],
        nowMs,
      );
    }
    await ctx.db.patch(state._id, {
      ...kept,
      failuresInARow,
      alerted: state.alerted || alert,
      ...(retry ? { writeDueAt: nowMs + delayMs } : {}),
    });
  },
});

const encoder = new TextEncoder();

type Failure = Infer<typeof failureValidator>;

/** What a purge's copies not taken say: retryable only if none was refused outright. */
function purgeFailure(notTaken: readonly CopyNotPurged[]): Failure {
  const why = notTaken
    .map(
      ({ origin, failure }) =>
        `${origin ?? "the copy with no Origin"}: ${failure.kind === "status" ? `HTTP ${String(failure.status)}` : failure.reason}`,
    )
    .join("; ");
  return {
    kind: "notPurged",
    retryable: notTaken.every(({ failure }) => failureRetryable(failure)),
    message: `Cloudflare did not take the purge of ${String(notTaken.length)} of its copies (${why}).`,
  };
}

/**
 * One write of the sources file, scheduled by a note, or by a write that
 * must be tried again. Returns what it did.
 */
export const write = internalAction({
  args: {},
  handler: async (ctx): Promise<{ outcome: string; summary: string }> => {
    try {
      return await writeOnce(ctx);
    } catch (error) {
      // A fault that threw, in the store or in this code, rather than a
      // failure the write returns: recorded as one, so that it counts, is
      // tried again as a failure that may pass and is alerted once it is
      // not; then thrown on, so it shows in the deployment's logs. If even
      // that cannot be recorded, the next note's write tries again, once.
      try {
        await ctx.runMutation(internal.sourcesFile.finish, {
          outcome: "failed",
          writtenSha256: null,
          failure: {
            kind: "notWritten",
            retryable: true,
            message: `The write failed: ${printable(String(error), 200)}`,
          },
        });
      } catch {
        // Nothing more can be recorded.
      }
      throw error;
    }
  },
});

/** One write, as `write` runs it. */
async function writeOnce(
  ctx: ActionCtx,
): Promise<{ outcome: string; summary: string }> {
  const on = sourcesFileSwitch(process.env);
  if (!on.on) return { outcome: "off", summary: on.reason };
  let taken = await ctx.runQuery(internal.sourcesFile.take, {});
  if (!taken.go) return { outcome: "nothing", summary: taken.reason };
  if (!taken.seeded) {
    await ctx.runMutation(internal.sourcesFile.seedRecords, {});
    taken = await ctx.runQuery(internal.sourcesFile.take, {});
    if (!taken.go) return { outcome: "nothing", summary: taken.reason };
  }
  const key = bucketKey(SOURCES_FILE_PATH);
  const done = async (result: {
    outcome: string;
    summary: string;
    writtenSha256?: string;
    purgeOwed?: boolean;
    failure?: Failure;
  }) => {
    await ctx.runMutation(internal.sourcesFile.finish, {
      outcome: result.outcome,
      writtenSha256: result.writtenSha256 ?? null,
      purgeOwed: result.purgeOwed ?? taken.purgeOwed,
      failure: result.failure ?? null,
    });
    return { outcome: result.outcome, summary: result.summary };
  };
  const notWritten = (outcome: string, message: string, retryable: boolean) =>
    done({
      outcome,
      summary: message,
      failure: { kind: "notWritten", retryable, message },
    });
  let text: string;
  try {
    text = serializeSourcesFile(sourcesStateOf(taken.records));
  } catch (error) {
    return await notWritten(
      "refused",
      `The records do not make a sources file: ${String(error)}`,
      false,
    );
  }
  // The first 16 digits are enough to tell a change, and keep the state,
  // which every note reads, small.
  const sha256 = (await sha256Hex(encoder.encode(text))).slice(0, 16);
  if (taken.writtenSha256 === sha256) {
    if (!taken.purgeOwed) {
      return await done({
        outcome: "unchanged",
        summary: "The file's bytes are the ones R2 last took.",
      });
    }
    const purge = await purgeAddress(process.env, key);
    if (purge.kind === "purged") {
      return await done({
        outcome: "purged",
        summary: "The owed purge was taken.",
        purgeOwed: false,
      });
    }
    if (purge.kind === "notPurged") {
      const failure = purgeFailure(purge.notTaken);
      return await done({
        outcome: "notPurged",
        summary: failure.message,
        failure,
      });
    }
    return await notWritten(purge.kind, purge.reason, false);
  }
  const put = await publishFile(process.env, {
    key,
    kind: "sourcesFile",
    text,
  });
  switch (put.kind) {
    case "written":
      return await done({
        outcome: "written",
        summary: `Written, ${String(text.length)} bytes, and every copy purged.`,
        writtenSha256: sha256,
        purgeOwed: false,
      });
    case "writtenNotPurged": {
      const failure = purgeFailure(put.notTaken);
      return await done({
        outcome: "writtenNotPurged",
        summary: failure.message,
        writtenSha256: sha256,
        purgeOwed: true,
        failure,
      });
    }
    case "writeUnconfirmed":
      return await notWritten(
        "writeUnconfirmed",
        `R2 gave no answer: ${put.reason}`,
        true,
      );
    case "notWritten":
      return await notWritten(
        "notWritten",
        `R2 answered ${String(put.failure.status)}${put.failure.errorCode === null ? "" : ` (${put.failure.errorCode})`}.`,
        // A server error or a timeout may still have written it.
        failureRetryable(put.failure),
      );
    case "alreadyThere":
      return await notWritten(
        "notWritten",
        "R2 refused the write as if it were create-only.",
        false,
      );
    case "off":
    case "refused":
      return await notWritten(put.kind, put.reason, false);
  }
}

/** For a job whose gate is in an action: it ran and found nothing to ask. */
export const noteNothingToAsk = internalMutation({
  args: { source: sourceIdValidator },
  handler: async (ctx, { source }) => {
    await noteSource(ctx, { source, nothingToAskMs: Date.now() });
  },
});

/** For the maintainer: whether it is on, each source's record, and the last write. */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const on = sourcesFileSwitch(process.env);
    const state = await fileState(ctx);
    const iso = (ms: number | null | undefined) =>
      ms === undefined || ms === null ? null : new Date(ms).toISOString();
    return {
      on: on.on,
      ...(on.on ? {} : { reason: on.reason }),
      key: bucketKey(SOURCES_FILE_PATH),
      records: (await ctx.db.query("sourceRecords").collect()).map(
        (record) => ({
          source: record.source,
          lastAnswered: iso(record.lastAnsweredMs),
          lastNothingToAsk: iso(record.lastNothingToAskMs),
          shapeChanged: record.shapeChanged === true,
        }),
      ),
      seeded: state?.seeded ?? false,
      writeDueAt: iso(state?.writeDueAt),
      written: state?.writtenSha256
        ? { sha256: state.writtenSha256, at: iso(state.writtenAt) }
        : null,
      purgeOwed: state?.purgeOwed ?? false,
      failuresInARow: state?.failuresInARow ?? 0,
      alerted: state?.alerted ?? false,
      lastWrite: state?.lastOutcome
        ? { outcome: state.lastOutcome, at: iso(state.lastOutcomeAt) }
        : null,
    };
  },
});
