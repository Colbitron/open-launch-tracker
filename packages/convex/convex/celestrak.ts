/**
 * The CelesTrak job: asks CelesTrak for the first official orbit data (GP
 * data) of each object of one past SpaceX launch (`gp-first.php`), by the
 * launch designator Launch Library 2 gives it, and stores what it gives. A cron job runs it twice a day, at
 * 09:17 and 21:17 UTC (crons.ts), and the maintainer can run it by hand,
 *
 *   pnpm exec convex run celestrak:fetchOrbitData '{}'
 *
 * Either way it makes at most one request a run, none while fetching is off
 * (`CELESTRAK_FETCHING`), the source is stopped, the deployment's recent
 * requests forbid one, or no launch is due, saying so in its result. The
 * rules it keeps, and CelesTrak's that they come from, are in
 * src/celestrak/requests.ts and src/celestrak/orbit-data-job.ts. An answer
 * that is not a 200 never reaches the reader, a redirect is never
 * followed, a 404 ends only that launch's query, and any other answer but a
 * 200 stops the source.
 */
import { v } from "convex/values";
import { readCelesTrakFetchSettings } from "../src/celestrak/fetch-settings";
import { readGpAnswer } from "../src/celestrak/orbit-data-job";
import {
  ACCEPT,
  ACCEPT_ENCODING,
  MAX_ANSWER_BYTES,
  queryName,
  REQUEST_TIMEOUT_MS,
} from "../src/celestrak/requests";
import type { OfficialElementSet } from "../src/celestrak/orbit-data";
import { readCelesTrakOrbitData } from "../src/celestrak/orbit-data";
import { csvRecords } from "../src/celestrak/csv";
import type { StoredStarshipOrbit } from "../src/celestrak/measured-orbit";
import {
  postDeploymentFileFromIndex,
  postDeploymentOrbit,
} from "../src/celestrak/post-deployment";
import type { GpQuery } from "../src/celestrak/requests";
import { sitesOfDataFolder } from "../src/publisher/data-folder";
import {
  classifyStatus,
  describeOutcome,
  toWellFormed,
  type TryOutcome,
} from "../src/source-state";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { fetchAnswer, sha256Hex } from "./fetchAnswer";

/**
 * What a run did. `skipped` names each launch this run recorded as skipped
 * by the skip rule, with why (src/celestrak/skip-rule.ts).
 */
type JobResult = { skipped: string[] } & (
  | { fetched: false; reason: string }
  | {
      fetched: true;
      designator: string;
      outcome: TryOutcome["kind"];
      state: string;
      elementSetsStored: number;
      stopped: boolean;
      summary: string;
    }
);

/** A message from elsewhere, safe and short enough to store. */
function bounded(message: string): string {
  const safe = toWellFormed(message);
  return safe.length > 500 ? `${safe.slice(0, 500)}…` : safe;
}

/** The bytes as UTF-8 text, or `null` if they are not UTF-8. */
function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function runJob(ctx: ActionCtx): Promise<JobResult> {
  // Fetching off means no request and no database access at all.
  const settings = readCelesTrakFetchSettings(process.env);
  if (!settings.enabled) {
    return { fetched: false, reason: settings.reason, skipped: [] };
  }
  const gate = await ctx.runMutation(internal.celestrakRecords.beforeFetch, {});
  if (!gate.go) {
    return { fetched: false, reason: gate.reason, skipped: gate.skipped };
  }
  return await askAndRecord(ctx, settings, gate, gate.skipped);
}

/**
 * The one request a gate let through, and what it gave, recorded
 * (`recordAnswer`): the same for the job's own launch and for a mission's
 * own (`fetchForMission`).
 */
async function askAndRecord(
  ctx: ActionCtx,
  settings: Extract<
    ReturnType<typeof readCelesTrakFetchSettings>,
    { enabled: true }
  >,
  {
    triedAt,
    designator,
    query,
    path,
  }: { triedAt: number; designator: string; query: GpQuery; path: string },
  skipped: string[],
): Promise<JobResult> {
  const name = queryName(designator);

  const answer = await fetchAnswer(`${settings.baseUrl}${path}`, {
    userAgent: settings.userAgent,
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxBytes: MAX_ANSWER_BYTES,
    accept: ACCEPT,
    acceptEncoding: ACCEPT_ENCODING,
  });
  const answeredAt = Date.now();

  let outcome: TryOutcome;
  let status: number | null = null;
  let raw: {
    sha256: string | null;
    bytes: number;
    body: ArrayBuffer | null;
  } | null = null;
  let elementSets: OfficialElementSet[] = [];
  if (answer.kind === "status") {
    status = answer.status;
    const classified = classifyStatus(answer.status, answer, answeredAt);
    outcome =
      classified === "success"
        ? { kind: "otherStatus", status: answer.status }
        : classified;
  } else if (answer.kind === "tooLarge") {
    status = 200;
    raw = { sha256: null, bytes: answer.maxBytes, body: null };
    outcome = {
      kind: "unusable",
      cause: "tooLarge",
      reason: `${name}: the answer is larger than ${String(answer.maxBytes)} bytes, so it was not read.`,
    };
  } else if (answer.kind === "networkFailure") {
    outcome = { kind: "networkFailure", reason: bounded(answer.reason) };
  } else if (answer.status !== 200) {
    // A success other than 200 is still not the 200 CelesTrak's policy
    // names: it is not read, and it stops the source.
    status = answer.status;
    outcome = { kind: "otherStatus", status: answer.status };
  } else {
    status = 200;
    const read = readGpAnswer(
      utf8(answer.bytes),
      answer.bytes.byteLength,
      designator,
    );
    outcome = read.outcome;
    elementSets = read.elementSets;
    raw = {
      sha256: await sha256Hex(answer.bytes),
      bytes: answer.bytes.byteLength,
      body: answer.bytes.buffer,
    };
  }

  let recorded: { stopped: boolean; state: string; stored: number };
  try {
    recorded = await ctx.runMutation(internal.celestrakRecords.recordAnswer, {
      designator,
      query,
      triedAt,
      answeredAt,
      status,
      outcome,
      raw,
      elementSets,
    });
  } catch (error) {
    const reason = bounded(
      error instanceof Error ? error.message : String(error),
    );
    await ctx.runMutation(internal.celestrakRecords.recordFailure, {
      designator,
      triedAt,
      at: answeredAt,
      reason,
    });
    throw error;
  }
  return {
    fetched: true,
    designator,
    outcome: outcome.kind,
    state: recorded.state,
    elementSetsStored: recorded.stored,
    stopped: recorded.stopped,
    summary: `${name}: ${describeOutcome(outcome)}`,
    skipped,
  };
}

const jobResult = v.union(
  v.object({
    fetched: v.literal(false),
    reason: v.string(),
    skipped: v.array(v.string()),
  }),
  v.object({
    fetched: v.literal(true),
    designator: v.string(),
    outcome: v.string(),
    state: v.string(),
    elementSetsStored: v.number(),
    stopped: v.boolean(),
    summary: v.string(),
    skipped: v.array(v.string()),
  }),
);

/**
 * For the maintainer, by hand only, never scheduled: asks CelesTrak once for the
 * first element sets of the launch a mission's own hand-written record
 * names as its own (`flown.launchDesignator`), such as sl-10-42's
 * `2026-157`, which the job never finds among the launches it stores from
 * Launch Library 2, and stores the answer as the job stores any, with the
 * launch's measured orbit document, linked to the mission by its own link
 * and pad from its record. Every rule of the job's holds
 * (`celestrakRecords:beforeFetchForMission`); with fetching off it makes no
 * request and touches nothing.
 *
 *   pnpm exec convex run celestrak:fetchForMission '{"missionId": "sl-10-42"}'
 */
export const fetchForMission = internalAction({
  args: { missionId: v.string() },
  returns: jobResult,
  handler: async (ctx, { missionId }): Promise<JobResult> => {
    const settings = readCelesTrakFetchSettings(process.env);
    if (!settings.enabled) {
      return { fetched: false, reason: settings.reason, skipped: [] };
    }
    const gate = await ctx.runMutation(
      internal.celestrakRecords.beforeFetchForMission,
      { missionId },
    );
    if (!gate.go) return { fetched: false, reason: gate.reason, skipped: [] };
    return await askAndRecord(ctx, settings, gate, []);
  },
});

export const fetchOrbitData = internalAction({
  args: {},
  returns: jobResult,
  handler: (ctx): Promise<JobResult> => runJob(ctx),
});

/** What an in-flight ask did. */
type PostDeploymentResult =
  | { fetched: false; reason: string }
  | {
      fetched: true;
      missionId: string;
      asked: string;
      summary: string;
      stopped: boolean;
    };

/**
 * The in-flight upgrade (cron every 15 minutes, crons.ts): for a Starship
 * past its planned deployment and less than 48 hours after T-zero, Active
 * or Ended, asks CelesTrak's supplemental index page, which answers 200 and
 * links each set, for the batch's post-deployment file, and at a later run
 * that file, so that no missing file is asked for and answered with a 404.
 * At most one request a run, none while fetching is off
 * (`CELESTRAK_FETCHING`), the source is stopped or the deployment's recent
 * requests forbid one (`celestrakRecords:beforePostDeploymentAsk`); the
 * index at most every 2 hours 10 minutes for a mission, never once figures
 * are found. Sets kept are checked as this mission's: named for its batch,
 * with epochs between T-zero and now (`postDeploymentOrbit`); they are kept
 * under the flight's Launch Library 2 launch and designator, not the number
 * they carry. A 404 of the file ends the asks for this mission alone; any
 * other answer but a 200 stops the source. A generated mission's publisher lays them in at its next publish;
 * a hand-written one keeps its record, and its figures serve the next
 * flight's match.
 */
export const fetchPostDeployment = internalAction({
  args: {},
  handler: async (ctx): Promise<PostDeploymentResult> => {
    const settings = readCelesTrakFetchSettings(process.env);
    if (!settings.enabled) return { fetched: false, reason: settings.reason };
    const gate = await ctx.runMutation(
      internal.celestrakRecords.beforePostDeploymentAsk,
      {},
    );
    if (!gate.go) return { fetched: false, reason: gate.reason };
    const answer = await fetchAnswer(`${settings.baseUrl}${gate.path}`, {
      userAgent: settings.userAgent,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxBytes: MAX_ANSWER_BYTES,
      accept: gate.ask === "index" ? "text/html" : ACCEPT,
      acceptEncoding: ACCEPT_ENCODING,
    });
    const answeredAt = Date.now();
    let outcome: TryOutcome;
    let status: number | null = null;
    let pendingFile: string | null = null;
    let document: StoredStarshipOrbit | null = null;
    let note: string;
    if (answer.kind === "status") {
      status = answer.status;
      const classified = classifyStatus(answer.status, answer, answeredAt);
      outcome =
        classified === "success"
          ? { kind: "otherStatus", status: answer.status }
          : classified;
      note = describeOutcome(outcome);
    } else if (answer.kind === "tooLarge") {
      status = 200;
      outcome = {
        kind: "unusable",
        cause: "tooLarge",
        reason: `${gate.path}: the answer is larger than ${String(answer.maxBytes)} bytes, so it was not read.`,
      };
      note = outcome.reason;
    } else if (answer.kind === "networkFailure") {
      outcome = { kind: "networkFailure", reason: bounded(answer.reason) };
      note = outcome.reason;
    } else if (answer.status !== 200) {
      status = answer.status;
      outcome = { kind: "otherStatus", status: answer.status };
      note = describeOutcome(outcome);
    } else {
      status = 200;
      outcome = { kind: "read" };
      const text = utf8(answer.bytes) ?? "";
      if (gate.ask === "index") {
        const found = postDeploymentFileFromIndex(text, gate.batchLabel);
        pendingFile = "file" in found ? found.file : null;
        note = "file" in found ? `the index names ${found.file}` : found.none;
      } else {
        const csv = csvRecords(text);
        const read = csv.ok
          ? readCelesTrakOrbitData(csv.records, "supplementalOrbitData")
          : null;
        const sets =
          read !== null &&
          (read.outcome === "read" || read.outcome === "partlyRead")
            ? read.value
            : [];
        const pad = sitesOfDataFolder().sites.get(gate.padSiteId);
        const orbit =
          pad === undefined
            ? { none: `data/sites.json has no pad ${gate.padSiteId}` }
            : postDeploymentOrbit(sets, {
                batchLabel: gate.batchLabel,
                pad,
                tZeroMs: gate.tZeroMs,
                deploymentStartMs: gate.deploymentStartMs,
                deploymentEndMs: gate.deploymentEndMs,
                nowMs: answeredAt,
              });
        if ("measured" in orbit) {
          const { measured } = orbit;
          // The flight is Launch Library 2's launch: the sets' own designator
          // may be a provisional one that names another launch.
          document = {
            designator: gate.launchDesignator,
            launchId: gate.launchId,
            tZeroMs: gate.tZeroMs,
            spacexLink: gate.missionId,
            name: gate.title,
            padSiteId: gate.padSiteId,
            supplementalFile: gate.file ?? "",
            measured: {
              launchDesignator: gate.launchDesignator,
              perigeeAltitudeM: measured.orbit.perigeeAltitudeM,
              apogeeAltitudeM: measured.orbit.apogeeAltitudeM,
              inclinationRad: measured.orbit.inclinationRad,
              ascendingNodeRightAscensionRad:
                measured.ascendingNodeRightAscensionRad,
              epochMs: measured.epochMs,
              elementSetCount: measured.elementSetCount,
            },
            starship: gate.starship,
          };
          note = `post-deployment figures found in ${gate.file ?? ""}`;
        } else {
          // The file is dropped: the next ask, 2 hours 10 minutes after
          // this one, reads the index again.
          pendingFile = null;
          note = orbit.none;
        }
      }
    }
    const recorded = await ctx.runMutation(
      internal.celestrakRecords.recordPostDeploymentAnswer,
      {
        requestLabel: gate.requestLabel,
        ask: gate.ask,
        missionId: gate.missionId,
        triedAt: gate.triedAt,
        answeredAt,
        status,
        outcome,
        pendingFile,
        document,
        note: bounded(note),
      },
    );
    return {
      fetched: true,
      missionId: gate.missionId,
      asked: gate.path,
      summary: bounded(note),
      stopped: recorded.stopped,
    };
  },
});
