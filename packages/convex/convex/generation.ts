/**
 * The generation job: the records of Upcoming missions, from what the
 * SpaceX and Launch Library 2 jobs store, assembled with the flight-model
 * library as the site's history runner assembles past missions from saved
 * files. A cron job calls `tick` every 5 minutes, which runs the job only
 * when an input changed or a moment came (src/generation/trigger.ts), and
 * only while GENERATION_SCHEDULED is "on"; it can be run by hand too. It
 * publishes nothing.
 *
 *   pnpm exec convex run generation:run '{}'
 *   pnpm exec convex run generation:tick '{}'
 *   pnpm exec convex run generationRecords:generated '{"link": "nrol136"}'
 *   pnpm exec convex run generation:dryRun '{"link": "nrol136"}'
 *
 */
import {
  crossFileInconsistencies,
  FIRST_REVISIONS,
  parseMissionFile,
  parseStatusFile,
  parseTrajectoryFile,
  publishMission,
  starlinkGroupOfLink,
} from "@open-launch-tracker/flight-model";
import type { MeasuredOrbitForRule1 } from "../src/celestrak/measured-orbit";
import { v } from "convex/values";
import {
  decideRun,
  dueTimes,
  generateUpcoming,
  mayBeUpcoming,
  MEASURED_ORBITS_READ_FROM_MS,
  readGenerationScheduled,
  storedResult,
  type GenerationResult,
  type KeptMatch,
  type StoredDetail,
  type StoredLaunch,
  type StoredListEntry,
  type StoredMissionResult,
  type TriggerDecision,
} from "../src/generation";
import type { CountdownEntry, MissionDetail } from "../src/spacex";
import {
  fromGeneratedRecord,
  generationReferences,
} from "../src/publisher/data-folder";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { sha256Hex } from "./fetchAnswer";

const encoder = new TextEncoder();
const sha256OfText = (text: string) => sha256Hex(encoder.encode(text));
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Pages of the mission list read at a time. */
const PAGE = 500;

/** Each link on the stored mission list none of whose entries is listed. */
function unlistedLinks(entries: readonly StoredListEntry[]): string[] {
  const listed = new Set(
    entries.filter(({ listed }) => listed).map(({ link }) => link),
  );
  return [
    ...new Set(
      entries.filter(({ link }) => !listed.has(link)).map(({ link }) => link),
    ),
  ];
}

/** What `run` answers. */
export type RunAnswer =
  | { runId: string; outcome: "noMissionList"; reason: string }
  | {
      runId: string;
      outcome: "ran";
      /** False for a look at another moment (`presentMs` given): nothing was kept. */
      stored: boolean;
      presentMs: number;
      missionList: {
        version: number;
        entries: number;
        readInFull: boolean;
        fetchedAt: number | null;
      };
      countdown: { version: number; fetchedAt: number | null } | null;
      matching: { held: boolean; heldFrom: string | null; matches: number };
      missions: {
        link: string;
        outcome: StoredMissionResult["outcome"];
        timing: {
          source: StoredMissionResult["timing"]["source"];
          tZeroUtc: string | null;
          precision: string | null;
          pastStatedTZero: boolean;
        };
        refusedFor: string[];
        record: { sha256: string } | null;
      }[];
      /** Each mission refused, and why: a refusal raises no alert, so it is said here. */
      refused: GenerationResult["refused"];
      pastTZero: GenerationResult["pastTZero"];
      otherRockets: GenerationResult["otherRockets"];
      matchingNotAlerted: GenerationResult["matchingNotAlerted"];
      /** The alerts stored, and those the daily cap held back; `null` for a look. */
      alertsRaised: number | null;
      alertsHeldByCap: number | null;
      /** The alerts the run found, raised before or not. */
      alertsFound: number;
    };

/** What `dryRun` answers. */
export type DryRunAnswer =
  | { link: string; outcome: "noRecord"; latestOutcome: string | null }
  | {
      link: string;
      outcome: "built" | "refused";
      publishedAtMs: number;
      recordSha256: string;
      dataSha256?: string;
      lifecycleState?: string;
      files?: { path: string; bytes: number; sha256: string }[];
      withoutTrajectory?: readonly string[];
      inconsistencies?: readonly { path: string; message: string }[];
      refusal?: string;
    };

type ListPage =
  | { complete: false }
  | {
      complete: true;
      version: number | null;
      readInFull: boolean;
      fetchedAt: number | null;
      entries: StoredListEntry[];
      isDone: boolean;
      continueCursor: string;
    };
type CountdownAnswer =
  | { complete: false }
  | {
      complete: true;
      version: number | null;
      fetchedAt: number | null;
      entries: CountdownEntry[];
    };
type DetailAnswer =
  | { complete: false }
  | {
      complete: true;
      version: number | null;
      changedAt: number;
      detail: MissionDetail;
    };

/** What a run read that the trigger keeps, and the moments it leaves due; `null` when it generated nothing. */
type ForTrigger = {
  seen: {
    missionList: number;
    countdown: number | null;
    details: { link: string; version: number | null }[];
  };
  clockDue: number[];
  liftoffDue: number[];
} | null;

/**
 * Generates every Upcoming mission once, from the stores as they are, and
 * keeps each result (`generatedMissions`) and the run (`generationRuns`),
 * stamping each kept mission it did not consider with why. Given
 * `presentMs`, it is a look at another moment: Upcoming is judged against
 * that present, and nothing is kept, no alert raised and no row stamped,
 * so that no mission's latest result is that of a moment other than the
 * clock's. Returns what each mission got; writes to no source and to the
 * publisher's store not at all.
 */
export const run = internalAction({
  args: { presentMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<RunAnswer> =>
    (await generate(ctx, args.presentMs)).answer,
});

/** What `tick` answers. */
export type TickAnswer =
  | { ran: false; reason: string }
  | {
      ran: false;
      decision: Extract<TriggerDecision, { run: false }>["reason"];
      changed: string[];
      notBefore: string | null;
    }
  | {
      ran: true;
      decision: Extract<TriggerDecision, { run: true }>["reason"];
      changed: string[];
      run:
        | { runId: string; outcome: "noMissionList"; reason: string }
        | {
            runId: string;
            outcome: "ran";
            missions: number;
            refused: string[];
            alertsRaised: number | null;
            alertsHeldByCap: number | null;
          };
    };

/** The SHA-256 of the data folder's files the generator reads, and which missions are hand-written. */
async function dataFolderSha256(): Promise<string> {
  const references = generationReferences();
  const byKey = (a: [string, string], b: [string, string]) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  return await sha256OfText(
    JSON.stringify({
      texts: Object.entries(references.texts).sort(byKey),
      overlays: [...references.overlayTexts].sort(byKey),
      handWritten: [...references.handWritten].sort(),
    }),
  );
}

/**
 * The generation job on a schedule: a cron job calls this every 5
 * minutes. While GENERATION_SCHEDULED is not "on" it reads nothing and
 * runs nothing. Otherwise it reads a few small documents
 * (`generationSchedule:view`) and runs the job, as `run` does, only when
 * `decideRun` says so: an input stored again with new content, after a gap
 * of 2 hours since the last run; a T-zero or another moment come; a
 * countdown file fetched late enough after a T-zero to show a liftoff; or
 * 6 hours with no run. A tick that runs nothing writes nothing.
 */
export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<TickAnswer> => {
    const scheduled = readGenerationScheduled(process.env);
    if (!scheduled.on) return { ran: false, reason: scheduled.reason };
    const nowMs = Date.now();
    const looked: {
      state: Parameters<typeof decideRun>[0];
      missionListComplete: boolean;
      countdownFetchedAt: number | null;
      seen: Omit<Parameters<typeof decideRun>[1]["seen"], "dataSha256">;
    } = await ctx.runQuery(internal.generationSchedule.view, {});
    const dataSha256 = await dataFolderSha256();
    const decision = decideRun(looked.state, {
      nowMs,
      missionListComplete: looked.missionListComplete,
      countdownFetchedAt: looked.countdownFetchedAt,
      seen: { ...looked.seen, dataSha256 },
    });
    if (!decision.run) {
      return {
        ran: false,
        decision: decision.reason,
        changed: decision.changed,
        notBefore:
          decision.notBefore === undefined
            ? null
            : new Date(decision.notBefore).toISOString(),
      };
    }
    await ctx.runMutation(internal.generationSchedule.begin, {
      startedAt: nowMs,
      reason: decision.reason,
      changed: decision.changed,
    });
    const { answer, forTrigger } = await generate(ctx, undefined);
    if (answer.outcome === "noMissionList" || forTrigger === null) {
      // Not kept as finished, so the next run waits for the gap.
      return {
        ran: true,
        decision: decision.reason,
        changed: decision.changed,
        run: {
          runId: answer.runId,
          outcome: "noMissionList",
          reason:
            answer.outcome === "noMissionList"
              ? answer.reason
              : "The run generated nothing.",
        },
      };
    }
    await ctx.runMutation(internal.generationSchedule.finish, {
      startedAt: nowMs,
      runId: answer.runId,
      seen: {
        ...forTrigger.seen,
        launchLibrary2: looked.seen.launchLibrary2,
        dataSha256,
        measuredOrbits: looked.seen.measuredOrbits ?? null,
      },
      clockDue: forTrigger.clockDue,
      liftoffDue: forTrigger.liftoffDue,
    });
    return {
      ran: true,
      decision: decision.reason,
      changed: decision.changed,
      run: {
        runId: answer.runId,
        outcome: "ran",
        missions: answer.missions.length,
        refused: answer.refused.map(({ link }) => link),
        alertsRaised: answer.alertsRaised,
        alertsHeldByCap: answer.alertsHeldByCap,
      },
    };
  },
});

/** One run of the job, for `run` and `tick`; see `run`. */
async function generate(
  ctx: ActionCtx,
  presentMsGiven: number | undefined,
): Promise<{ answer: RunAnswer; forTrigger: ForTrigger }> {
  const startedAt = Date.now();
  const presentMs = presentMsGiven ?? startedAt;
  const look = presentMsGiven !== undefined;
  const runId = crypto.randomUUID();

  // The whole mission list, from one store: a page from another version
  // means a store finished in between, and the reading starts again.
  let list: {
    version: number;
    readInFull: boolean;
    fetchedAt: number | null;
    entries: StoredListEntry[];
  } | null = null;
  for (let attempt = 0; attempt < 3 && list === null; attempt++) {
    const entries: StoredListEntry[] = [];
    let cursor: string | null = null;
    let version: number | null = null;
    for (;;) {
      const page: ListPage = await ctx.runQuery(
        internal.spacexData.wholeMissionList,
        { paginationOpts: { numItems: PAGE, cursor } },
      );
      if (!page.complete || page.version === null) {
        return {
          answer: {
            runId,
            outcome: "noMissionList" as const,
            reason:
              "SpaceX's mission list is not completely stored (never stored, or a store is under way or stopped part-way), so nothing is generated and nothing is kept.",
          },
          forTrigger: null,
        };
      }
      if (version !== null && page.version !== version) break;
      version = page.version;
      entries.push(...page.entries);
      if (page.isDone) {
        list = {
          version,
          readInFull: page.readInFull,
          fetchedAt: page.fetchedAt,
          entries,
        };
        break;
      }
      cursor = page.continueCursor;
    }
  }
  if (list === null) {
    return {
      answer: {
        runId,
        outcome: "noMissionList" as const,
        reason:
          "SpaceX's mission list was stored again three times while it was being read; run the job again.",
      },
      forTrigger: null,
    };
  }

  const countdown: CountdownAnswer = await ctx.runQuery(
    internal.spacexData.countdown,
    {},
  );
  const launches: StoredLaunch[] = [];
  for (let cursor: string | null = null; ;) {
    const page: {
      launches: StoredLaunch[];
      isDone: boolean;
      continueCursor: string;
    } = await ctx.runQuery(internal.generationRecords.launches, {
      paginationOpts: { numItems: PAGE, cursor },
    });
    launches.push(...page.launches);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  const details = new Map<string, StoredDetail>();
  const candidates = new Set(
    list.entries
      .filter(({ listed, entry }) => listed && mayBeUpcoming(entry))
      .map(({ link }) => link),
  );
  for (const link of candidates) {
    const stored: DetailAnswer = await ctx.runQuery(
      internal.spacexData.missionDetail,
      { link },
    );
    if (stored.complete && stored.version !== null) {
      details.set(link, {
        version: stored.version,
        changedAt: stored.changedAt,
        detail: stored.detail,
      });
    }
  }
  const heldMatches: { runId: string; matches: KeptMatch[] } | null =
    await ctx.runQuery(internal.generationRecords.heldMatches, {});

  const references = generationReferences();
  // Rule 1's measured orbits: only for the pads of candidates whose links
  // name a Starlink group, and only since a little over 90 days ago, by
  // index; none is read while no such mission is a candidate.
  const starlinkPads = [
    ...new Set(
      list.entries.flatMap(({ link, listed, entry }) => {
        if (!listed || !mayBeUpcoming(entry)) return [];
        if (starlinkGroupOfLink(link) === undefined) return [];
        const padSiteId = references.siteNames.siteIds.get(
          entry.launchSite ?? "",
        );
        return padSiteId === undefined ? [] : [padSiteId];
      }),
    ),
  ].sort();
  // And for Starship candidates, the earlier Starship flights' orbits kept
  // by the in-flight upgrade, from their pads.
  const starshipPads = [
    ...new Set(
      list.entries.flatMap(({ listed, entry }) => {
        if (!listed || !mayBeUpcoming(entry) || entry.vehicle !== "Starship") {
          return [];
        }
        const padSiteId = references.siteNames.siteIds.get(
          entry.launchSite ?? "",
        );
        return padSiteId === undefined ? [] : [padSiteId];
      }),
    ),
  ].sort();
  const measuredOrbits: MeasuredOrbitForRule1[] = [
    ...(starlinkPads.length === 0
      ? []
      : await ctx.runQuery(internal.celestrakRecords.measuredOrbitsFrom, {
          padSiteIds: starlinkPads,
          fromMs: presentMs - MEASURED_ORBITS_READ_FROM_MS,
        })),
    ...(starshipPads.length === 0
      ? []
      : await ctx.runQuery(internal.celestrakRecords.starshipOrbitsFrom, {
          padSiteIds: starshipPads,
          fromMs: presentMs - MEASURED_ORBITS_READ_FROM_MS,
        })),
  ];
  const countdownRead =
    countdown.complete && countdown.version !== null
      ? {
          version: countdown.version,
          fetchedAt: countdown.fetchedAt,
          entries: countdown.entries,
        }
      : null;
  const countdownSummary =
    countdownRead === null
      ? null
      : {
          version: countdownRead.version,
          fetchedAt: countdownRead.fetchedAt,
        };
  const result = await generateUpcoming(
    {
      presentMs,
      missionList: list,
      countdown: countdownRead,
      launches,
      details,
      heldMatches,
      measuredOrbits,
    },
    references,
    sha256OfText,
  );
  const missions = await Promise.all(
    result.missions.map((mission) =>
      storedResult(mission, result, references.texts, sha256OfText),
    ),
  );
  const cut = (text: string) =>
    text.length > 1_000 ? `${text.slice(0, 997)}...` : text;
  const stored: { alertsRaised: number; alertsHeldByCap: number } | null = look
    ? null
    : await ctx.runMutation(internal.generationRecords.store, {
        run: {
          runId,
          startedAt,
          presentMs,
          missionList: {
            version: list.version,
            entries: list.entries.length,
            fetchedAt: list.fetchedAt,
          },
          listReadInFull: list.readInFull,
          countdown: countdownSummary,
          launches: launches.length,
          matching: result.matching,
          pastTZero: result.pastTZero,
          otherRockets: result.otherRockets,
          refused: result.refused.map(({ link, reasons }) => ({
            link,
            reasons: reasons.map(({ code, message }) => ({
              code,
              message: cut(message),
            })),
          })),
          matchingNotAlerted: result.matchingNotAlerted,
        },
        missions,
        notConsidered: result.notConsidered.flatMap(({ link, reason, note }) =>
          reason === "notListed" ? [] : [{ link, reason, note }],
        ),
        unlisted: unlistedLinks(list.entries),
        alerts: result.alerts,
      });
  const answer: RunAnswer = {
    runId,
    outcome: "ran" as const,
    stored: !look,
    presentMs,
    missionList: {
      version: list.version,
      entries: list.entries.length,
      readInFull: list.readInFull,
      fetchedAt: list.fetchedAt,
    },
    countdown: countdownSummary,
    matching: {
      held: result.matching.held,
      heldFrom: result.matching.heldFrom,
      matches: result.matching.matches.length,
    },
    missions: missions.map(({ link, outcome, timing, reports, record }) => ({
      link,
      outcome,
      timing: {
        source: timing.source,
        tZeroUtc: timing.tZeroUtc,
        precision: timing.precision,
        pastStatedTZero: timing.pastStatedTZero,
      },
      refusedFor: reports
        .filter(({ severity }) => severity === "refused")
        .map(({ code }) => code),
      record: record === null ? null : { sha256: record.sha256 },
    })),
    refused: result.refused,
    pastTZero: result.pastTZero,
    otherRockets: result.otherRockets,
    matchingNotAlerted: result.matchingNotAlerted,
    alertsRaised: stored?.alertsRaised ?? null,
    alertsHeldByCap: stored?.alertsHeldByCap ?? null,
    alertsFound: result.alerts.length,
  };
  const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    answer,
    forTrigger: look
      ? null
      : {
          seen: {
            missionList: list.version,
            countdown: countdownRead?.version ?? null,
            details: [...candidates].sort(byCodeUnits).map((link) => ({
              link,
              version: details.get(link)?.version ?? null,
            })),
          },
          ...dueTimes(
            result,
            launches,
            presentMs,
            countdownRead?.fetchedAt ?? null,
          ),
        },
  };
}

/**
 * Builds a generated record's published files as the publisher would, at
 * the first revisions and the instant `publishedAtMs` (the clock's unless
 * given), and writes nothing: no mutation, no request, no store. Returns
 * each file's path, size and SHA-256, the SHA-256 of the data its
 * trajectories are built from as the publisher would record it
 * (`dataSha256`), and any refusal: the library's readers or
 * `publishMission`, or files that do not agree. With no settings entry: a
 * generated mission has none, and before T-zero none would change it.
 */
export const dryRun = internalAction({
  args: { link: v.string(), publishedAtMs: v.optional(v.number()) },
  handler: async (ctx, { link, publishedAtMs }): Promise<DryRunAnswer> => {
    const at = publishedAtMs ?? Date.now();
    const kept: {
      latest: { outcome: string };
      record: { text: string; sha256: string } | null;
    } | null = await ctx.runQuery(internal.generationRecords.record, { link });
    if (kept?.record == null) {
      return {
        link,
        outcome: "noRecord" as const,
        latestOutcome: kept?.latest.outcome ?? null,
      };
    }
    const { record } = kept;
    try {
      const read = fromGeneratedRecord(link, JSON.parse(record.text));
      const published = publishMission(read.input, {
        publishedAtMs: at,
        revisions: FIRST_REVISIONS,
      });
      // In the library's order: the trajectory file, the mission file, the status file.
      const [trajectory, mission, status] = published.files;
      const found = crossFileInconsistencies({
        mission: parseMissionFile(mission.text),
        status: parseStatusFile(status.text),
        trajectories: parseTrajectoryFile(trajectory.text),
        presentMs: at,
      });
      return {
        link,
        outcome: found.length === 0 ? ("built" as const) : ("refused" as const),
        publishedAtMs: at,
        recordSha256: record.sha256,
        dataSha256: await sha256OfText(read.data),
        lifecycleState: published.status.lifecycleState,
        files: await Promise.all(
          published.files.map(async ({ path, text }) => ({
            path,
            bytes: encoder.encode(text).byteLength,
            sha256: await sha256OfText(text),
          })),
        ),
        withoutTrajectory: published.withoutTrajectory,
        inconsistencies: found,
      };
    } catch (error) {
      return {
        link,
        outcome: "refused" as const,
        publishedAtMs: at,
        recordSha256: record.sha256,
        refusal: messageOf(error),
      };
    }
  },
});
