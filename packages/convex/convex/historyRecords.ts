/**
 * History records: the history runner's records of past missions, made on
 * the machine that runs the generator, imported into Convex by hand and published by hand,
 * each once, as Ended (README.md, "History records").
 *
 *   pnpm --filter @open-launch-tracker/convex import-history -- <the runner's output folder>
 *   pnpm exec convex run historyRecords:publish '{"batch": 20}'
 *   pnpm exec convex run historyRecords:status '{}'
 *
 * Nothing scheduled reads either table or calls any function here: no
 * cron, no scheduled function and no pass of the scheduled publisher
 * (publisherSchedule.ts), which finds its missions from the data folder
 * and the generation job's newest run alone. A history mission is
 * published by `publish` here, or by `publisher:publishNow`, which takes a
 * mission from the data folder first, then from the generation job, and
 * from this table last.
 */
import { v } from "convex/values";
import { readCloudflareSettings } from "../src/cloudflare";
import { missionIdsOfDataFolder } from "../src/publisher";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import { sha256Hex } from "./fetchAnswer";
import { publishNowWith, type PublishReport } from "./publisher";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The largest record text imported, in UTF-8 bytes: well under Convex's
 * 1 MiB for a document, and about 7 times the largest the runner wrote
 * on 2026-11-21, 74 KB.
 */
export const MAX_RECORD_BYTES = 512 * 1024;

/**
 * No batch starts while the scheduled publisher runs a link, or within
 * this long before a live window it knows of opens, nor until the window
 * closes: each publish holds the publisher's lease, which the links need.
 */
export const WINDOW_MARGIN_MS = 30 * 60_000;

/** The most missions one `publish` publishes. */
export const MAX_BATCH = 50;

/**
 * No mission's publish starts this long after `publish` began, so that a
 * publish begun just before, which sends no request after 5 minutes
 * (`PUBLISH_REQUESTS_UNTIL_MS`), ends inside an action's 10 minutes.
 */
export const START_BEFORE_MS = 4 * 60_000;

const encoder = new TextEncoder();

async function historyMission(
  ctx: QueryCtx,
  missionId: string,
): Promise<Doc<"historyMissions"> | null> {
  return await ctx.db
    .query("historyMissions")
    .withIndex("by_mission", (q) => q.eq("missionId", missionId))
    .first();
}

/** Whether the generation job keeps a record of the mission, which publishes it by its own path. */
async function generationKeeps(
  ctx: QueryCtx,
  missionId: string,
): Promise<boolean> {
  const row = await ctx.db
    .query("generatedMissions")
    .withIndex("by_link", (q) => q.eq("link", missionId))
    .first();
  return row !== null && row.record !== null;
}

/** Why a record is refused, or `null` for none: what the import checks of its text alone. */
function refusalOfText(missionId: string, text: string): string | null {
  const bytes = encoder.encode(text).length;
  if (bytes > MAX_RECORD_BYTES) {
    return `the record is ${String(bytes)} bytes, more than the ${String(MAX_RECORD_BYTES)} a history record may be`;
  }
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch (error) {
    return `the record is not JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    return "the record is not a JSON object";
  }
  const { generated, mission } = record as {
    generated?: { fromHistory?: unknown };
    mission?: { spacexLink?: unknown; id?: unknown };
  };
  if (generated?.fromHistory !== true) {
    return 'the record carries no generator\'s history marker ("generated": { "fromHistory": true, … }), so it is not the history runner\'s';
  }
  const identity = mission?.spacexLink ?? mission?.id;
  if (identity !== missionId) {
    return `the record is of mission ${JSON.stringify(identity ?? null)} (mission.spacexLink, or mission.id), not of ${missionId}, after which its file is named`;
  }
  return null;
}

const recordValidator = v.object({
  missionId: v.string(),
  /** The file within the runner's output folder, such as `missions/crew11.json`. */
  file: v.string(),
  text: v.string(),
});

/**
 * Imports history records: each is stored where it is new, replaces its
 * mission's record where its text changed, and changes nothing where its
 * text is the one stored. Refused, and nothing stored: a record that is
 * not the runner's (no `generated.fromHistory: true`), is not of the
 * mission its file is named after, is larger than `MAX_RECORD_BYTES`, or
 * is of a mission data/missions/ has a hand-written record of, or one the
 * generation job keeps a record of, as those are published by their own
 * paths. A changed record makes its mission due again, unless the text
 * is the one last published. Run by the import command
 * (scripts/import-history.ts), a few records at a time.
 */
export const importRecords = internalMutation({
  args: {
    records: v.array(recordValidator),
    /** The SHA-256 of the run's `report.json`. */
    reportSha256: v.string(),
  },
  handler: async (ctx, { records, reportSha256 }) => {
    const handWritten = missionIdsOfDataFolder();
    const importedAt = Date.now();
    const results: {
      missionId: string;
      file: string;
      outcome: "imported" | "replaced" | "unchanged" | "refused";
      reason: string | null;
      sha256: string;
    }[] = [];
    const seen = new Set<string>();
    for (const { missionId, file, text } of records) {
      const sha256 = await sha256Hex(encoder.encode(text));
      const refuse = (reason: string) => {
        results.push({ missionId, file, outcome: "refused", reason, sha256 });
      };
      if (seen.has(missionId)) {
        refuse(`${missionId} is given twice in one import`);
        continue;
      }
      seen.add(missionId);
      const refusal = refusalOfText(missionId, text);
      if (refusal !== null) {
        refuse(refusal);
        continue;
      }
      if (handWritten.includes(missionId)) {
        refuse(
          `data/missions/ has a hand-written record of ${missionId}, which publishes it`,
        );
        continue;
      }
      if (await generationKeeps(ctx, missionId)) {
        refuse(
          `the generation job keeps a record of ${missionId}, which publishes it`,
        );
        continue;
      }
      const state = await historyMission(ctx, missionId);
      if (state?.sha256 === sha256) {
        results.push({
          missionId,
          file,
          outcome: "unchanged",
          reason: null,
          sha256,
        });
        continue;
      }
      const row = { missionId, text, sha256, importedAt, file, reportSha256 };
      const stored = await ctx.db
        .query("historyRecords")
        .withIndex("by_mission", (q) => q.eq("missionId", missionId))
        .first();
      if (stored === null) await ctx.db.insert("historyRecords", row);
      else await ctx.db.replace(stored._id, row);
      const due =
        state?.published?.sha256 === sha256 ? "published" : ("due" as const);
      if (state === null) {
        await ctx.db.insert("historyMissions", {
          missionId,
          sha256,
          state: due,
          published: null,
          lastTry: null,
        });
      } else {
        await ctx.db.patch(state._id, { sha256, state: due });
      }
      results.push({
        missionId,
        file,
        outcome: stored === null ? "imported" : "replaced",
        reason: null,
        sha256,
      });
    }
    return { results };
  },
});

/**
 * The mission's history record, and whether the generation job keeps a
 * record of it now; `null` if the table holds none.
 */
export const record = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => {
    const row = await ctx.db
      .query("historyRecords")
      .withIndex("by_mission", (q) => q.eq("missionId", missionId))
      .first();
    if (row === null) return null;
    return {
      sha256: row.sha256,
      text: row.text,
      generationKeeps: await generationKeeps(ctx, missionId),
    };
  },
});

type Counts = Record<Doc<"historyMissions">["state"], number>;

const countsOf = (rows: readonly Doc<"historyMissions">[]): Counts => {
  const counts: Counts = { due: 0, published: 0, refused: 0 };
  for (const { state } of rows) counts[state] += 1;
  return counts;
};

/**
 * The missions a publish takes next, at most `limit`, in order of id: the
 * due, and with `retryRefused` the refused too; and how many are in each
 * state. Reads every document of `historyMissions`, about 240 bytes each,
 * and no record's text.
 */
export const due = internalQuery({
  args: { limit: v.number(), retryRefused: v.boolean() },
  handler: async (ctx, { limit, retryRefused }) => {
    const rows = await ctx.db.query("historyMissions").collect();
    const missions = rows
      .filter(
        ({ state }) => state === "due" || (retryRefused && state === "refused"),
      )
      .map(({ missionId, state }) => ({ missionId, state }))
      .toSorted((a, b) => (a.missionId < b.missionId ? -1 : 1))
      .slice(0, limit);
    return { missions, counts: countsOf(rows) };
  },
});

/**
 * Records a publish of a history mission on its document, once the
 * publish has begun: a publish that ended published or unchanged makes it
 * published, and one refused makes it refused, each only while the record
 * stored is the one published; anything else leaves it due.
 */
export const recordPublish = internalMutation({
  args: {
    missionId: v.string(),
    sha256: v.string(),
    outcome: v.string(),
    reason: v.union(v.string(), v.null()),
    at: v.number(),
  },
  handler: async (ctx, { missionId, sha256, outcome, reason, at }) => {
    const doc = await historyMission(ctx, missionId);
    if (doc === null) return;
    const lastTry = { sha256, at, outcome, reason };
    const current = doc.sha256 === sha256;
    if (outcome === "published" || outcome === "unchanged") {
      await ctx.db.patch(doc._id, {
        published: { sha256, at, outcome },
        lastTry,
        state: current ? "published" : "due",
      });
    } else if (outcome === "refused") {
      await ctx.db.patch(doc._id, {
        lastTry,
        state: current ? "refused" : "due",
      });
    } else {
      await ctx.db.patch(doc._id, { lastTry });
    }
  },
});

/** Every history mission's state, without any record's text, and the counts. */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("historyMissions").collect();
    return {
      counts: countsOf(rows),
      missions: rows
        .map(({ missionId, sha256, state, published, lastTry }) => ({
          missionId,
          sha256,
          state,
          published,
          lastTry,
        }))
        .toSorted((a, b) => (a.missionId < b.missionId ? -1 : 1)),
    };
  },
});

/** What one mission's publish in a batch did. */
export interface HistoryPublish {
  missionId: string;
  outcome: PublishReport["outcome"];
  reason: string | null;
  lifecycleState: string | null;
  revisions: PublishReport["revisions"];
  /** The kinds of file written: trajectoryFile, missionFile, statusFile, missionList. */
  written: string[];
  requests: PublishReport["requests"];
}

export interface HistoryBatch {
  /**
   * `done` when every mission taken was tried; `off` when the R2
   * client's settings are missing, so nothing was tried; `busy` when
   * another publish held the lease, which stopped the batch, or when a
   * live window is open or opens within `WINDOW_MARGIN_MS`, or the
   * scheduled publisher runs a link, so nothing was tried; `timeUp` when
   * the batch ran out of time before its last.
   */
  outcome: "done" | "off" | "busy" | "timeUp";
  reason: string | null;
  missions: HistoryPublish[];
  /** How many history missions are in each state after the batch. */
  remaining: Counts;
}

const compact = (report: PublishReport): HistoryPublish => ({
  missionId: report.missionId,
  outcome: report.outcome,
  reason: report.reason,
  lifecycleState: report.lifecycleState,
  revisions: report.revisions,
  written: report.files
    .filter(({ action }) => action === "written")
    .map(({ kind }) => kind),
  requests: report.requests,
});

/** The state a mission's publish leaves its document in, from the state it was in. */
function stateAfter(
  before: Doc<"historyMissions">["state"],
  outcome: PublishReport["outcome"],
): Doc<"historyMissions">["state"] {
  if (outcome === "published" || outcome === "unchanged") return "published";
  if (outcome === "refused") return "refused";
  return before;
}

/** Publishes up to `batch` history missions, one at a time; see `publish`. */
export async function publishHistory(
  ctx: ActionCtx,
  env: Env,
  batch: number,
  retryRefused: boolean,
): Promise<HistoryBatch> {
  if (!Number.isInteger(batch) || batch < 1 || batch > MAX_BATCH) {
    throw new Error(
      `batch must be a whole number from 1 to ${String(MAX_BATCH)}, not ${String(batch)}`,
    );
  }
  const startedAt = Date.now();
  const taken = await ctx.runQuery(internal.historyRecords.due, {
    limit: batch,
    retryRefused,
  });
  const remaining = { ...taken.counts };
  const settings = readCloudflareSettings(env);
  if (!settings.enabled) {
    return { outcome: "off", reason: settings.reason, missions: [], remaining };
  }
  if (taken.missions.length > 0) {
    const schedule = await ctx.runQuery(internal.publisherSchedule.status, {});
    const live = schedule.missions.find(
      ({ window }) =>
        window !== null &&
        window.opensAt - WINDOW_MARGIN_MS <= startedAt &&
        startedAt < window.closesAt,
    );
    if (schedule.link !== null || live !== undefined) {
      return {
        outcome: "busy",
        reason:
          live === undefined
            ? "the scheduled publisher is running a link, which needs the publisher's lease; run the batch again once no live window is open"
            : `${live.missionId}'s live window ${live.window !== null && live.window.opensAt > startedAt ? `opens at ${new Date(live.window.opensAt).toISOString()}` : "is open"}, until ${new Date(live.window?.closesAt ?? 0).toISOString()}, and the scheduled publisher's links need the publisher's lease; run the batch again after it`,
        missions: [],
        remaining,
      };
    }
  }
  const missions: HistoryPublish[] = [];
  const handWritten = missionIdsOfDataFolder();
  const moved = (
    before: Doc<"historyMissions">["state"],
    outcome: PublishReport["outcome"],
  ) => {
    remaining[before] -= 1;
    remaining[stateAfter(before, outcome)] += 1;
  };
  for (const { missionId, state } of taken.missions) {
    if (Date.now() - startedAt >= START_BEFORE_MS) {
      return {
        outcome: "timeUp",
        reason: `no publish starts ${String(START_BEFORE_MS / 60_000)} minutes or more after the batch began; run it again for the rest`,
        missions,
        remaining,
      };
    }
    // Published by their own paths: refused here, and recorded so.
    const found = handWritten.includes(missionId)
      ? null
      : await ctx.runQuery(internal.historyRecords.record, { missionId });
    const ownPath = handWritten.includes(missionId)
      ? `data/missions/ has a hand-written record of ${missionId}, which publishes it, so its history record is not published`
      : found?.generationKeeps === true
        ? `the generation job keeps a record of ${missionId}, which publishes it, so its history record is not published`
        : found === null
          ? `the table of history records holds no record of ${missionId}`
          : null;
    if (ownPath !== null || found === null) {
      const reason = ownPath ?? "";
      if (found !== null) {
        await ctx.runMutation(internal.historyRecords.recordPublish, {
          missionId,
          sha256: found.sha256,
          outcome: "refused",
          reason,
          at: Date.now(),
        });
        moved(state, "refused");
      }
      missions.push({
        missionId,
        outcome: found === null ? "noRecord" : "refused",
        reason,
        lifecycleState: null,
        revisions: null,
        written: [],
        requests: { writes: 0, purges: 0 },
      });
      continue;
    }
    const report = await publishNowWith(ctx, env, missionId, undefined, {
      kind: "history",
      record: { sha256: found.sha256, text: found.text },
    });
    missions.push(compact(report));
    if (report.outcome === "busy" || report.outcome === "off") {
      return {
        outcome: report.outcome,
        reason: report.reason,
        missions,
        remaining,
      };
    }
    moved(state, report.outcome);
  }
  return { outcome: "done", reason: null, missions, remaining };
}

/**
 * Publishes up to `batch` history missions (at most `MAX_BATCH`), in
 * order of id, one at a time, each under the publisher's lease as
 * `publisher:publishNow` publishes one: those due, never published or
 * whose record changed since; with `retryRefused`, those refused too.
 * Each mission's report says what became of it, and `remaining` how many
 * are left in each state. Run by hand only, again until none is due.
 */
export const publish = internalAction({
  args: { batch: v.number(), retryRefused: v.optional(v.boolean()) },
  handler: async (ctx, { batch, retryRefused }): Promise<HistoryBatch> =>
    await publishHistory(ctx, process.env, batch, retryRefused === true),
});
