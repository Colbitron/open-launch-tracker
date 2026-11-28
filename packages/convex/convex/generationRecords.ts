/**
 * What a run of the generation job reads besides SpaceX's stored files
 * (convex/spacexData.ts), and what it keeps, in one transaction at its
 * end: each Upcoming mission's result, the run, and its alerts. See "The
 * generation job" in the package README.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import {
  runSummaryFields,
  storedMissionResultValidator,
  type StoredMissionResult,
} from "../src/generation/stored-values";
import { alertKeyOf, applyAlerts, type AlertSubject } from "./alerts";
import { sha256Hex } from "./fetchAnswer";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "./_generated/server";

/** At most this many kept rows are read and stamped in one run; the job has considered a handful. */
const MAX_KEPT_ROWS = 1000;

/**
 * At most this many of the stamps a run expects are left out of what it
 * reads, so that it reads at most one index range more than this: 2,000,
 * the project's choice, under Convex's 4,096 reads a transaction ("Too
 * many reads in a single function execution (limit: 4096)", as the local
 * backend refuses more), leaving the rest for the run's writes and
 * alerts. The stored mission list held 743 links on 2026-11-17. Past the
 * bound, the rows of the links left over are read, which costs bytes and
 * changes nothing else.
 */
export const MAX_EXPECTED_STAMPS = 2_000;

/** Why a kept row is not considered when no listed entry has its link. */
export const NOT_LISTED_NOTE =
  "No listed entry of SpaceX's stored mission list has this link now: SpaceX no longer lists the mission, or lists it under another link";

const encoder = new TextEncoder();

/**
 * A stamped row's `stampKey`: the SHA-256 of its link, reason and note, so
 * that one index range can leave out every row a run would stamp as it is.
 */
export const stampKeyOf = async (link: string, reason: string, note: string) =>
  await sha256Hex(encoder.encode(JSON.stringify([link, reason, note])));

/**
 * How long a run's document is kept: 30 days, the project's choice, not the
 * spec's. Older ones are deleted by later runs.
 */
export const RUN_KEPT_MS = 30 * 86_400_000;
/**
 * At most this many expired run documents are deleted by one run, so that
 * a run's cost stays bounded: 20, the project's choice. At a steady
 * cadence each run expires about one document, the run's 30 days before
 * it, whatever the cadence is. The bound matters only for a backlog, such
 * as after a stretch of runs faster than the cadence that follows, which it
 * clears by up to 19 documents a run.
 */
export const MAX_RUNS_DELETED = 20;

/** The generation job's alerts about the job as a whole: an event wording, a launch match. */
const SUBJECT: AlertSubject = { source: "generation", file: null, link: null };

/** Its alerts about one mission, refused or no longer listed, each mission with a daily cap of its own. */
const missionSubject = (link: string): AlertSubject => ({
  source: "generation",
  file: null,
  link,
});

/** At most this many characters of a mission alert's message are kept. */
const MAX_ALERT_MESSAGE = 1_000;

/**
 * What makes a refusal the same refusal: the codes of its refusing
 * reports, each once, sorted; `null` for a result that is not refused.
 * Their messages are left out, so a refusal whose wording varies from run
 * to run is still one condition.
 */
function refusalCodes(result: {
  outcome: string;
  reports: readonly { code: string; severity: string }[];
}): string[] | null {
  if (result.outcome !== "refused") return null;
  return [
    ...new Set(
      result.reports
        .filter(({ severity }) => severity === "refused")
        .map(({ code }) => code),
    ),
  ].sort();
}

const cutMessage = (text: string) =>
  text.length > MAX_ALERT_MESSAGE
    ? `${text.slice(0, MAX_ALERT_MESSAGE - 3)}...`
    : text;

/** One page of every stored Launch Library 2 launch. */
export const launches = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db
      .query("launchLibrary2Launches")
      .withIndex("by_launch_id")
      .paginate(paginationOpts);
    return {
      launches: page.page.map(({ launchId, changedAt, launch }) => ({
        launchId,
        changedAt,
        launch,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** The matches of the latest run whose mission list read in full, or `null` before there was one. */
export const heldMatches = internalQuery({
  args: {},
  handler: async (ctx) => {
    const run = await ctx.db
      .query("generationRuns")
      .withIndex("by_list_read_in_full_and_finished_at", (q) =>
        q.eq("listReadInFull", true),
      )
      .order("desc")
      .first();
    return run === null
      ? null
      : { runId: run.runId, matches: run.matching.matches };
  },
});

type MissionRow = Doc<"generatedMissions">;
type RunRow = Doc<"generationRuns">;

/** Whether two stored values are the same, whatever the order of their keys. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (a === null || b === null || Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]),
    )
  );
}

/**
 * Whether a run's result for a mission is what its row holds already,
 * leaving out what changes at every run: the run, when, its present, and
 * when the sources were last fetched (`inputs.fetchedAt`), which the run's
 * own document keeps.
 */
function sameResult(row: MissionRow, mission: StoredMissionResult): boolean {
  const lasting = ({
    outcome,
    timing,
    reports,
    reportsLeftOut,
    inputs,
  }: Pick<
    StoredMissionResult,
    "outcome" | "timing" | "reports" | "reportsLeftOut" | "inputs"
  >) => ({
    outcome,
    timing,
    reports,
    reportsLeftOut,
    inputs: { ...inputs, fetchedAt: null },
  });
  return (
    row.notConsidered === null &&
    sameValue(lasting(row.latest), lasting(mission)) &&
    (mission.record === null || mission.record.sha256 === row.record?.sha256)
  );
}

/**
 * A kept row as every run up to `run` left it. A run writes a row only
 * when its result for the mission changed, so the row holds the first run
 * of each stretch of runs that gave one result:
 * - while `notConsidered` is `null`, every run since `latest.runId`
 *   considered the mission and got the same result, so `run`, the newest,
 *   is the latest run that considered it, and, where the record was made by
 *   `latest.runId`, the run that last made it;
 * - while `notConsidered` is set, every run since it did not consider the
 *   mission, for the same reason, so `run` is the latest that did not.
 * `latest` and `record` are brought up to the end of their stretch when a
 * run first stamps `notConsidered`, so they need nothing then.
 */
function asOfRun(row: MissionRow, run: RunRow | null): MissionRow {
  if (run === null) return row;
  if (row.notConsidered !== null) {
    return run.finishedAt < row.notConsidered.at
      ? row
      : {
          ...row,
          notConsidered: {
            ...row.notConsidered,
            runId: run.runId,
            at: run.finishedAt,
            presentMs: run.presentMs,
          },
        };
  }
  if (run.runId === row.latest.runId || run.finishedAt < row.latest.at) {
    return row;
  }
  const fetchedAt = {
    missionList: run.missionList.fetchedAt,
    countdown: run.countdown?.fetchedAt ?? null,
  };
  return {
    ...row,
    latest: {
      ...row.latest,
      runId: run.runId,
      at: run.finishedAt,
      presentMs: run.presentMs,
      inputs: { ...row.latest.inputs, fetchedAt },
    },
    record:
      row.record?.runId === row.latest.runId
        ? {
            ...row.record,
            runId: run.runId,
            lastMadeAt: run.finishedAt,
            inputs: { ...row.record.inputs, fetchedAt },
          }
        : row.record,
  };
}

/** The newest run kept, which every query of a kept row answers as of. */
const newestRun = async (ctx: QueryCtx) =>
  await ctx.db.query("generationRuns").order("desc").first();

/**
 * Keeps one run: each mission's latest result, and its record where one
 * was generated, replacing the one kept only when its text changed; the
 * run; and the alerts. The job's own, an event wording or a launch match,
 * are each raised only if no alert with its key was ever raised, so that
 * each condition is raised once. Alerts about a mission are raised when
 * its state changes, under its own subject: `missionRefused` when it
 * becomes refused or its refusing reports' codes change, and
 * `missionNotListed` when a mission the run before considered, with a
 * record kept, is no longer listed; one the daily cap holds back is not
 * offered again. A mission's row is
 * written only when its result differs from what the row holds
 * (`sameResult`), and a row the run did not consider only when why
 * changed, so that a run on unchanged inputs writes only its own document.
 * It reads only the kept rows it can change: every row whose `stampKey`
 * is not the one this run would stamp it with, so not the rows of
 * missions long past whose stamp stays as it is.
 * It also deletes the oldest runs older than `RUN_KEPT_MS`, at most
 * `MAX_RUNS_DELETED`, keeping the newest whose mission list read in full.
 */
export const store = internalMutation({
  args: {
    run: v.object(runSummaryFields),
    missions: v.array(storedMissionResultValidator),
    /** Every listed link the run did not generate, and why; a kept row whose link is not here is `notListed`. */
    notConsidered: v.array(
      v.object({
        link: v.string(),
        reason: v.union(
          v.literal("liftedOff"),
          v.literal("statusNotUpcoming"),
          v.literal("otherRocket"),
        ),
        note: v.string(),
      }),
    ),
    /**
     * Every link on SpaceX's stored mission list with no listed entry, so
     * that a kept row of one, stamped `notListed` already, is not read.
     * Left out, those rows are read, and stamped as they would be anyway.
     */
    unlisted: v.optional(v.array(v.string())),
    alerts: v.array(
      v.object({
        kind: v.union(
          v.literal("unmappedWording"),
          v.literal("matchNeedsAPerson"),
        ),
        key: v.string(),
        message: v.string(),
      }),
    ),
  },
  handler: async (ctx, { run, missions, notConsidered, unlisted, alerts }) => {
    const at = Date.now();
    const generated = new Set(missions.map(({ link }) => link));
    const why = new Map(notConsidered.map((entry) => [entry.link, entry]));
    /** Why a kept row this run did not generate is not considered. */
    const stampOf = (link: string) => {
      const found = why.get(link);
      return {
        reason: found?.reason ?? ("notListed" as const),
        note: found?.note ?? NOT_LISTED_NOTE,
      };
    };
    // The key of each stamp this run would leave as it is: every link on
    // the list it did not generate. A row holding one of them is not read,
    // since this run would neither write it nor alert of it.
    const expected = new Set<string>();
    for (const link of new Set([...why.keys(), ...(unlisted ?? [])])) {
      if (generated.has(link)) continue;
      const { reason, note } = stampOf(link);
      expected.add(await stampKeyOf(link, reason, note));
    }
    const bounds = [...expected].sort().slice(0, MAX_EXPECTED_STAMPS);
    // Every other row, read once for both steps below, by the ranges
    // between the keys left out: the rows of the missions it generated, of
    // those it considered last (no key), and of those whose stamp changes.
    const read: MissionRow[] = [];
    for (let i = 0; i <= bounds.length; i++) {
      if (read.length >= MAX_KEPT_ROWS) break;
      const above = bounds[i - 1];
      const below = bounds[i];
      read.push(
        ...(await ctx.db
          .query("generatedMissions")
          .withIndex("by_stamp_key", (q) => {
            const from = above === undefined ? q : q.gt("stampKey", above);
            return below === undefined ? from : from.lt("stampKey", below);
          })
          .take(MAX_KEPT_ROWS - read.length)),
      );
    }
    // In the order of their links, as every kept row was read before.
    const kept = read.sort((a, b) =>
      a.link === b.link
        ? a._creationTime - b._creationTime
        : a.link < b.link
          ? -1
          : 1,
    );
    const keptByLink = new Map(kept.map((row) => [row.link, row]));
    const rowOf = async (link: string) =>
      keptByLink.get(link) ??
      (kept.length < MAX_KEPT_ROWS
        ? null
        : await ctx.db
            .query("generatedMissions")
            .withIndex("by_link", (q) => q.eq("link", link))
            .first());
    // The run before this one, read only when a row is written.
    let previous: RunRow | null | undefined;
    const previousRun = async () =>
      previous === undefined ? (previous = await newestRun(ctx)) : previous;
    // Each mission's alerts, raised once the rows are written.
    const missionAlerts: {
      link: string;
      kind: "missionRefused" | "missionNotListed";
      key: string;
      message: string;
    }[] = [];

    for (const mission of missions) {
      const existing = await rowOf(mission.link);
      if (existing !== null && sameResult(existing, mission)) continue;
      const latest = {
        runId: run.runId,
        at,
        presentMs: run.presentMs,
        outcome: mission.outcome,
        timing: mission.timing,
        reports: mission.reports,
        reportsLeftOut: mission.reportsLeftOut,
        inputs: mission.inputs,
      };
      const before =
        existing === null
          ? null
          : asOfRun(existing, await previousRun()).record;
      const record =
        mission.record === null
          ? before
          : before?.sha256 === mission.record.sha256
            ? {
                ...before,
                runId: run.runId,
                lastMadeAt: at,
                timing: mission.timing,
                inputs: mission.inputs,
              }
            : {
                text: mission.record.text,
                sha256: mission.record.sha256,
                runId: run.runId,
                firstMadeAt: at,
                lastMadeAt: at,
                timing: mission.timing,
                inputs: mission.inputs,
              };
      // A refusal alerts when it is new: the row held another outcome, or
      // other refusing codes. An identical one is no change (`sameResult`
      // returns before this, or only a message differs).
      const codes = refusalCodes(mission);
      const codesBefore =
        existing === null ? null : refusalCodes(existing.latest);
      if (codes !== null && codes.join("\n") !== codesBefore?.join("\n")) {
        const reasons = mission.reports
          .filter(({ severity }) => severity === "refused")
          .map(({ code, message }) => `${code}: ${message}`)
          .join(" ");
        missionAlerts.push({
          link: mission.link,
          kind: "missionRefused",
          key: `missionRefused:${codes.join(",")}`,
          message: cutMessage(
            `The generation job refused SpaceX's mission ${JSON.stringify(mission.link)} (${codes.join(", ")}). ${record === null ? "It has no record kept." : "The record it last made is kept."} ${reasons}`,
          ),
        });
      }
      if (existing === null) {
        await ctx.db.insert("generatedMissions", {
          link: mission.link,
          latest,
          record,
          notConsidered: null,
          firstSeenAt: at,
        });
      } else {
        await ctx.db.patch(existing._id, {
          latest,
          record,
          notConsidered: null,
          stampKey: undefined,
        });
      }
    }

    // Every kept row this run did not generate is stamped with why, so its
    // `latest`, an earlier run's, is never read as this run's; stamped
    // again only when why changes.
    for (const row of kept) {
      if (generated.has(row.link)) continue;
      const { reason, note } = stampOf(row.link);
      const stampKey = await stampKeyOf(row.link, reason, note);
      if (
        row.notConsidered?.reason === reason &&
        row.notConsidered.note === note
      ) {
        // A row stamped before `stampKey` was added gets its key, once.
        if (row.stampKey !== stampKey)
          await ctx.db.patch(row._id, { stampKey });
        continue;
      }
      // The first stamp ends the stretch of runs that considered it:
      // `latest` and `record` are brought up to the last of them.
      const ended =
        row.notConsidered === null ? asOfRun(row, await previousRun()) : row;
      // Dropping out of the list alerts only for a mission the run before
      // considered and has a record of; one already out, as lifted off,
      // or one nothing was made of, raises nothing.
      if (
        reason === "notListed" &&
        row.notConsidered === null &&
        ended.record !== null
      ) {
        missionAlerts.push({
          link: row.link,
          kind: "missionNotListed",
          key: "missionNotListed",
          message: cutMessage(
            `SpaceX's stored mission list has no listed entry with the link ${JSON.stringify(row.link)} now: SpaceX no longer lists the mission, or lists it under another link. The generation job no longer considers it, and the record it last made is kept.`,
          ),
        });
      }
      await ctx.db.patch(row._id, {
        latest: ended.latest,
        record: ended.record,
        notConsidered: {
          runId: run.runId,
          at,
          presentMs: run.presentMs,
          reason,
          note,
        },
        stampKey,
      });
    }

    const fresh = [];
    for (const alert of alerts) {
      const raisedBefore = await ctx.db
        .query("alerts")
        .withIndex("by_alert_key", (q) =>
          q.eq("alertKey", alertKeyOf(SUBJECT, alert.key)),
        )
        .first();
      if (raisedBefore === null) fresh.push({ op: "raise" as const, ...alert });
    }
    let alertsRaised = await applyAlerts(ctx, SUBJECT, fresh, at);
    for (const { link, ...alert } of missionAlerts) {
      alertsRaised += await applyAlerts(
        ctx,
        missionSubject(link),
        [{ op: "raise", ...alert }],
        at,
      );
    }
    const alertsHeldByCap = fresh.length + missionAlerts.length - alertsRaised;

    await ctx.db.insert("generationRuns", {
      ...run,
      finishedAt: at,
      missions: missions.map(({ link, outcome }) => ({ link, outcome })),
      alertsRaised,
      alertsHeldByCap,
    });

    // Retention: the oldest expired runs, up to the bound, read only to be
    // deleted. Those whose list read only partly are never needed again.
    // The newest whose list read in full is the one `heldMatches` holds
    // the matches of, so those are deleted only by a run whose list read
    // in full, whose own document, just inserted, is then the newest.
    const expired = (readInFull: boolean, limit: number) =>
      ctx.db
        .query("generationRuns")
        .withIndex("by_list_read_in_full_and_finished_at", (q) =>
          q.eq("listReadInFull", readInFull).lt("finishedAt", at - RUN_KEPT_MS),
        )
        .take(limit);
    const partly = await expired(false, MAX_RUNS_DELETED);
    const inFull =
      run.listReadInFull && partly.length < MAX_RUNS_DELETED
        ? await expired(true, MAX_RUNS_DELETED - partly.length)
        : [];
    for (const { _id } of [...partly, ...inFull]) await ctx.db.delete(_id);
    return { alertsRaised, alertsHeldByCap };
  },
});

/** What the job keeps for one mission, or for every mission it has considered, the record text left out unless `withRecord`. */
export const generated = internalQuery({
  args: { link: v.optional(v.string()), withRecord: v.optional(v.boolean()) },
  handler: async (ctx, { link, withRecord }) => {
    const docs =
      link === undefined
        ? await ctx.db
            .query("generatedMissions")
            .withIndex("by_link")
            .take(1000)
        : await ctx.db
            .query("generatedMissions")
            .withIndex("by_link", (q) => q.eq("link", link))
            .take(1);
    const newest = await newestRun(ctx);
    return docs.map((doc) => {
      const {
        link: missionLink,
        latest,
        record,
        notConsidered,
        firstSeenAt,
      } = asOfRun(doc, newest);
      if (record === null || withRecord === true) {
        return {
          link: missionLink,
          firstSeenAt,
          latest,
          notConsidered,
          record,
        };
      }
      const { text, ...rest } = record;
      return {
        link: missionLink,
        firstSeenAt,
        latest,
        notConsidered,
        record: { ...rest, characters: text.length },
      };
    });
  },
});

/**
 * The record the job last generated for a mission, as text, with its
 * SHA-256 and the latest outcome, or `null` when it has none. The
 * publisher reads it (by hand and on a schedule, `publisherInputs`), and
 * so do `generation:dryRun` and the status composer. Answered as of the newest run
 * (`asOfRun`), as `generated` is.
 */
export const record = internalQuery({
  args: { link: v.string() },
  handler: async (ctx, { link }) => {
    const doc = await ctx.db
      .query("generatedMissions")
      .withIndex("by_link", (q) => q.eq("link", link))
      .first();
    if (doc === null) return null;
    const {
      latest,
      record: kept,
      notConsidered,
    } = asOfRun(doc, await newestRun(ctx));
    return {
      /** The latest run that considered the mission, and what it got. */
      latest: {
        runId: latest.runId,
        at: latest.at,
        presentMs: latest.presentMs,
        outcome: latest.outcome,
        timing: latest.timing,
        /** What it was made from: each input's identity and digest, the match, and when the sources were last fetched. */
        inputs: latest.inputs,
      },
      /** Set when a later run did not consider it, with why; `null` when the latest run did. */
      notConsidered,
      record:
        kept === null
          ? null
          : {
              text: kept.text,
              sha256: kept.sha256,
              /** The run that last made this text, and when the text was first and last made. */
              runId: kept.runId,
              firstMadeAt: kept.firstMadeAt,
              lastMadeAt: kept.lastMadeAt,
              timing: kept.timing,
              inputs: kept.inputs,
            },
    };
  },
});

/** The latest runs, newest first. */
export const runs = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) =>
    await ctx.db
      .query("generationRuns")
      .order("desc")
      .take(Math.min(Math.max(Math.trunc(limit ?? 5), 1), 100)),
});
