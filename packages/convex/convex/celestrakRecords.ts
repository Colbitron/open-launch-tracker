/**
 * What the CelesTrak job does in the database before its request and after
 * it (celestrak.ts), by the rules in src/celestrak/orbit-data-job.ts:
 *
 * 1. `beforeFetch` is the gate and the choice: the source's stop, the
 *    deployment's recent requests, and the next launch to ask about. It
 *    records the request before it is made, in the same transaction, so
 *    two runs at once cannot both pass.
 * 2. `recordAnswer` records what the try gave: the raw answer, the element
 *    sets and which GP query gave them, the launch's query's state, any
 *    stop of the source, and alerts; and, for a launch with data, its
 *    measured orbit from its first sets (src/celestrak/measured-orbit.ts).
 *
 * For the maintainer, by hand:
 *
 *   pnpm exec convex run celestrakRecords:due '{}'
 *   pnpm exec convex run celestrakRecords:askAgain '{"designator": "2026-157"}'
 *   pnpm exec convex run celestrakRecords:backfillMeasuredOrbits '{}'
 *
 * For a mission whose own record gives its launch designator, as
 * sl-10-42's does, whose launch is not stored from Launch Library 2,
 * `beforeFetchForMission` is the gate of `celestrak:fetchForMission`, run
 * by hand; `ownMeasuredOrbit` is what the publisher reads to correct a
 * flown mission's second stage's target orbit from it.
 */
import {
  OWN_ORBIT_NODE_TOLERANCE_RAD,
  passAtLaunch,
  starlinkGroupOfLaunchName,
  starshipFlightFacts,
  type SiteCatalog,
  type SpaceXSiteNames,
} from "@open-launch-tracker/flight-model";
import {
  batchLabelOfLaunchName,
  POST_DEPLOYMENT_ASK_FOR_MS,
  POST_DEPLOYMENT_ASK_INTERVAL_MS,
  postDeploymentAsk,
  supplementalFilePath,
  SUPPLEMENTAL_INDEX_PATH,
} from "../src/celestrak/post-deployment";
import { v } from "convex/values";
import { readCelesTrakFetchSettings } from "../src/celestrak/fetch-settings";
import {
  launchWithMeasuredOrbitOf,
  measuredOrbitDocument,
  measuredOrbitDocumentOfRecord,
  spacexLinkOfLaunch,
  starshipMeasuredOrbit,
  type MeasuredOrbitForRule1,
  type StoredMeasuredOrbit,
  type StoredStarshipOrbit,
} from "../src/celestrak/measured-orbit";
import {
  afterAnswer,
  askWindow,
  missionLaunchDue,
  nextLaunchToAsk,
  requestGate,
  type CandidateLaunch,
  type KnownQuery,
  type SkippedLaunch,
} from "../src/celestrak/orbit-data-job";
import {
  ERROR_COUNT_WINDOW_MS,
  GP_QUERY,
  gpQueryPath,
  isLaunchDesignator,
  MAX_LAUNCHES_CONSIDERED,
  queryName,
  queryOrLatest,
} from "../src/celestrak/requests";
import {
  gpQueryValidator,
  officialElementSetValidator,
  starshipOrbitValidator,
} from "../src/celestrak/stored-values";
import {
  handWrittenRecord,
  recordLaunchOf,
  starshipRecordFacts,
  sitesOfDataFolder,
  type OwnMeasuredOrbit,
} from "../src/publisher/data-folder";
import { isStopped, mayFetch } from "../src/source-state";
import { sameValue } from "../src/spacex/storing";
import { tryOutcomeValidator } from "../src/spacex/stored-values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";
import { currentStop } from "./sourceStops";
import { noteSource } from "./sourcesNotes";
import { celesTrakAnswered, shapeOfTry } from "../src/sources-file/rules";

const SOURCE = "celestrak";

async function findQuery(
  ctx: QueryCtx,
  designator: string,
): Promise<Doc<"celestrakLaunchQueries"> | null> {
  return await ctx.db
    .query("celestrakLaunchQueries")
    .withIndex("by_designator", (q) => q.eq("designator", designator))
    .first();
}

/**
 * The stored launches in the window the job asks about, with any older the
 * maintainer has had asked again and not yet answered, and what it knows of
 * each one's query.
 */
async function candidates(
  ctx: QueryCtx,
  nowMs: number,
): Promise<{
  launches: CandidateLaunch[];
  known: Map<string, KnownQuery>;
}> {
  const { fromMs, toMs } = askWindow(nowMs);
  const rows = await ctx.db
    .query("launchLibrary2Launches")
    .withIndex("by_scheduled_t_zero", (q) =>
      q
        .gte("launch.scheduledTZeroMs", fromMs)
        .lte("launch.scheduledTZeroMs", toMs),
    )
    .order("desc")
    .take(MAX_LAUNCHES_CONSIDERED);
  // Launches the maintainer had asked again whose T-zero is before the window.
  const seen = new Set(rows.map(({ launch }) => launch.id));
  const askedAgain = await ctx.db
    .query("celestrakLaunchQueries")
    .withIndex("by_state", (q) => q.eq("state", "asking"))
    .take(MAX_LAUNCHES_CONSIDERED);
  for (const query of askedAgain) {
    if (query.askedAgainAt === undefined || seen.has(query.launchId)) continue;
    const row = await ctx.db
      .query("launchLibrary2Launches")
      .withIndex("by_launch_id", (q) => q.eq("launchId", query.launchId))
      .first();
    if (row === null || row.launch.scheduledTZeroMs >= fromMs) continue;
    seen.add(row.launch.id);
    rows.push(row);
  }
  const launches = rows.map(({ launch }) => ({
    launchId: launch.id,
    name: launch.name,
    scheduledTZeroMs: launch.scheduledTZeroMs,
    launchDesignator: launch.launchDesignator,
    mission: launch.mission,
  }));
  const known = new Map<string, KnownQuery>();
  for (const { launchDesignator } of launches) {
    if (!isLaunchDesignator(launchDesignator) || known.has(launchDesignator)) {
      continue;
    }
    const query = await findQuery(ctx, launchDesignator);
    if (query) known.set(launchDesignator, query);
  }
  return { launches, known };
}

/** The deployment's requests in the last two hours, which cover the hourly count too. */
async function recentRequests(ctx: QueryCtx, nowMs: number) {
  return await ctx.db
    .query("celestrakRequests")
    .withIndex("by_requested_at", (q) =>
      q.gt("requestedAt", nowMs - ERROR_COUNT_WINDOW_MS),
    )
    .take(1000);
}

/**
 * Records each launch the skip rule skips, which has no record yet, as
 * `skipped` with the rule's reason, so that it is seen and never asked.
 */
async function recordSkipped(
  ctx: MutationCtx,
  skipped: readonly SkippedLaunch[],
  nowMs: number,
): Promise<void> {
  for (const { launch, skip } of skipped) {
    if (await findQuery(ctx, launch.launchDesignator)) continue;
    await ctx.db.insert("celestrakLaunchQueries", {
      designator: launch.launchDesignator,
      launchId: launch.launchId,
      launchName: launch.name,
      scheduledTZeroMs: launch.scheduledTZeroMs,
      state: "skipped",
      tries: 0,
      lastTriedAt: null,
      lastAnsweredAt: null,
      lastStatus: null,
      lastOutcome: null,
      elementSetCount: 0,
      skip: { ...skip, at: nowMs },
    });
  }
}

/**
 * For the maintainer: what the next run would ask about, or why it would ask
 * about nothing, and each launch in the window it skips as unlikely to
 * have public GP data, with why: those already recorded as skipped, and
 * those the next run will record. It makes no request and changes nothing.
 */
export const due = internalQuery({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const permission = mayFetch(
      readCelesTrakFetchSettings(process.env),
      await currentStop(ctx, SOURCE),
    );
    const gate = requestGate(await recentRequests(ctx, nowMs), nowMs);
    const { launches, known } = await candidates(ctx, nowMs);
    const next = nextLaunchToAsk(launches, known, nowMs);
    const recordedSkips = [];
    for (const [designator, query] of known) {
      if (query.state !== "skipped") continue;
      const row = await findQuery(ctx, designator);
      if (row?.skip === undefined) continue;
      recordedSkips.push({
        designator: row.designator,
        launchName: row.launchName,
        kind: row.skip.kind,
        reason: row.skip.reason,
        recorded: true,
      });
    }
    return {
      fetching: permission.may ? "on" : permission.reason,
      gate: gate.go ? "open" : gate.reason,
      next: next.due
        ? {
            designator: next.launch.launchDesignator,
            launchName: next.launch.name,
            path: gpQueryPath(next.launch.launchDesignator),
          }
        : next.reason,
      skipped: [
        ...next.skipped.map(({ launch, skip }) => ({
          designator: launch.launchDesignator,
          launchName: launch.name,
          kind: skip.kind,
          reason: skip.reason,
          recorded: false,
        })),
        ...recordedSkips,
      ],
    };
  },
});

/**
 * The gate, checked when the job runs: the source is not stopped, the
 * deployment's recent requests allow one (`requestGate`), and a launch is
 * due (`nextLaunchToAsk`). If all hold, the request and the try are
 * recorded here, before the request is made, and count whatever it gives.
 * Every launch the skip rule skips is recorded first, whatever the gate
 * says, since recording one asks nothing of CelesTrak. The job reads the
 * settings itself and calls this only when fetching is on.
 */
export const beforeFetch = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const { launches, known } = await candidates(ctx, nowMs);
    const next = nextLaunchToAsk(launches, known, nowMs);
    await recordSkipped(ctx, next.skipped, nowMs);
    const skipped = next.skipped.map(
      ({ launch, skip }) =>
        `${launch.launchDesignator} (${launch.name}): ${skip.reason}`,
    );
    const permission = mayFetch(
      // The job has already found fetching on; this checks the stop.
      { enabled: true, baseUrl: "", userAgent: "" },
      await currentStop(ctx, SOURCE),
    );
    if (!permission.may) {
      return { go: false as const, reason: permission.reason, skipped };
    }
    const gate = requestGate(await recentRequests(ctx, nowMs), nowMs);
    if (!gate.go) return { go: false as const, reason: gate.reason, skipped };
    if (!next.due) {
      // Nothing to ask is no missed read, for the status page.
      await noteSource(ctx, { source: "celestrak", nothingToAskMs: nowMs });
      return { go: false as const, reason: next.reason, skipped };
    }
    const { launch } = next;
    const designator = launch.launchDesignator;
    await ctx.db.insert("celestrakRequests", {
      requestedAt: nowMs,
      designator,
      error: false,
      status: null,
    });
    const existing = await findQuery(ctx, designator);
    if (existing) {
      await ctx.db.patch(existing._id, {
        tries: existing.tries + 1,
        lastTriedAt: nowMs,
        lastAnsweredAt: null,
        lastStatus: null,
        query: GP_QUERY,
      });
    } else {
      await ctx.db.insert("celestrakLaunchQueries", {
        designator,
        launchId: launch.launchId,
        launchName: launch.name,
        scheduledTZeroMs: launch.scheduledTZeroMs,
        state: "asking",
        tries: 1,
        lastTriedAt: nowMs,
        lastAnsweredAt: null,
        lastStatus: null,
        lastOutcome: null,
        elementSetCount: 0,
        query: GP_QUERY,
      });
    }
    // Rows that no longer count, a few at a time, so the table stays small.
    const old = await ctx.db
      .query("celestrakRequests")
      .withIndex("by_requested_at", (q) =>
        q.lte("requestedAt", nowMs - ERROR_COUNT_WINDOW_MS),
      )
      .take(20);
    for (const row of old) await ctx.db.delete(row._id);
    return {
      go: true as const,
      triedAt: nowMs,
      designator,
      launchName: launch.name,
      query: GP_QUERY,
      path: gpQueryPath(designator, GP_QUERY),
      skipped,
    };
  },
});

/**
 * The gate of `celestrak:fetchForMission`, run by hand: asks once about the
 * launch a mission's own hand-written record names as its own
 * (`flown.launchDesignator`, `recordLaunchOf`), such as sl-10-42's
 * `2026-157`, whose launch the job never finds in Launch Library 2's store.
 * Every rule of the job's own gate holds: the source not stopped, the
 * deployment's recent requests (`requestGate`: one a minute, six an hour,
 * fewer than five errors in two hours), never sooner than 72 hours after
 * the record's T-zero, once and never again once answered, and a try with
 * no answer retried no sooner than two hours later, three times at most
 * (`missionLaunchDue`). The request and the try are recorded here, before
 * the request is made, as `beforeFetch` records them, the launch's query
 * marked with the mission (`missionId`) so that its measured orbit takes
 * the record's link, name, pad and T-zero. Called only when fetching is on.
 */
export const beforeFetchForMission = internalMutation({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => {
    const nowMs = Date.now();
    const mission = recordLaunchOf(missionId);
    if (mission === null) {
      return {
        go: false as const,
        reason: `data/missions/ has no record of "${missionId}" that gives its launch designator (flown.launchDesignator); a launch stored from Launch Library 2 is asked by the job itself, or again with celestrakRecords:askAgain.`,
      };
    }
    const { designator } = mission;
    const permission = mayFetch(
      { enabled: true, baseUrl: "", userAgent: "" },
      await currentStop(ctx, SOURCE),
    );
    if (!permission.may)
      return { go: false as const, reason: permission.reason };
    const gate = requestGate(await recentRequests(ctx, nowMs), nowMs);
    if (!gate.go) return { go: false as const, reason: gate.reason };
    const existing = await findQuery(ctx, designator);
    // A launch the job asked from Launch Library 2's store, or for another
    // mission, is the job's, or that mission's, to ask again.
    if (existing !== null && existing.missionId !== missionId) {
      return {
        go: false as const,
        reason: `Launch ${designator} was asked about ${existing.missionId === undefined ? "by the job, from Launch Library 2's store; celestrakRecords:askAgain has it asked again" : `for ${existing.missionId}, not ${missionId}`}.`,
      };
    }
    const due = missionLaunchDue(existing ?? undefined, mission.tZeroMs, nowMs);
    if (!due.due) return { go: false as const, reason: due.reason };
    await ctx.db.insert("celestrakRequests", {
      requestedAt: nowMs,
      designator,
      error: false,
      status: null,
    });
    if (existing) {
      await ctx.db.patch(existing._id, {
        tries: existing.tries + 1,
        lastTriedAt: nowMs,
        lastAnsweredAt: null,
        lastStatus: null,
        query: GP_QUERY,
        missionId,
      });
    } else {
      await ctx.db.insert("celestrakLaunchQueries", {
        designator,
        launchId: mission.launchId,
        launchName: mission.title,
        scheduledTZeroMs: mission.tZeroMs,
        state: "asking",
        tries: 1,
        lastTriedAt: nowMs,
        lastAnsweredAt: null,
        lastStatus: null,
        lastOutcome: null,
        elementSetCount: 0,
        query: GP_QUERY,
        missionId,
      });
    }
    return {
      go: true as const,
      triedAt: nowMs,
      designator,
      query: GP_QUERY,
      path: gpQueryPath(designator, GP_QUERY),
    };
  },
});

/**
 * What the publisher reads to correct a flown mission's second stage's
 * target orbit from its own payloads' measured orbit: the measured orbit
 * document of the launch the mission's own record names (`designator`),
 * by index, for a hand-written record that gives one; or, for a generated
 * record, which names none, the one document of a launch from the
 * mission's pad within a day of its T-zero whose link is the mission's,
 * by index (`by_pad_site_and_t_zero`), none where there are several.
 * `null` for none. About 0.54 KB a
 * document read.
 */
export const ownMeasuredOrbit = internalQuery({
  args: {
    missionId: v.string(),
    designator: v.union(v.string(), v.null()),
    padSiteId: v.string(),
    tZeroMs: v.number(),
  },
  handler: async (
    ctx,
    { missionId, designator, padSiteId, tZeroMs },
  ): Promise<OwnMeasuredOrbit | null> => {
    const DAY_MS = 86_400_000;
    const rows =
      designator === null
        ? (
            await ctx.db
              .query("celestrakMeasuredOrbits")
              .withIndex("by_pad_site_and_t_zero", (q) =>
                q
                  .eq("padSiteId", padSiteId)
                  .gte("tZeroMs", tZeroMs - DAY_MS)
                  .lte("tZeroMs", tZeroMs + DAY_MS),
              )
              .take(10)
          ).filter((row) => row.spacexLink === missionId)
        : await ctx.db
            .query("celestrakMeasuredOrbits")
            .withIndex("by_designator", (q) => q.eq("designator", designator))
            .take(2);
    const [row, ...others] = rows;
    // Every document is over first sets (`query` is always `first`).
    if (row === undefined || others.length > 0) return null;
    return {
      designator: row.designator,
      spacexLink: row.spacexLink,
      padSiteId: row.padSiteId,
      measured: row.measured,
    };
  },
});

/** At most this many stored launches are read to find a Starship flown in the last 48 hours: a day has a few. */
const MAX_RECENT_LAUNCHES_READ = 20;

/** How far a record's T-zero may be from its Launch Library 2 launch's: 10 minutes. */
const T_ZERO_AGREES_WITHIN_MS = 600_000;

/**
 * What the publisher reads to lay a flying generated Starship's own
 * post-deployment orbit in: the one document with a Starship's facts the
 * in-flight upgrade kept for the mission, from its pad within a day of its
 * T-zero, by index, over SpaceX's figures (`supplemental`) or, once
 * official first sets have replaced them, over those (`first`); `null` for
 * none or several. About 0.7 KB a document read.
 */
export const ownPostDeploymentOrbit = internalQuery({
  args: { missionId: v.string(), padSiteId: v.string(), tZeroMs: v.number() },
  handler: async (ctx, { missionId, padSiteId, tZeroMs }) => {
    const DAY_MS = 86_400_000;
    const rows = (
      await ctx.db
        .query("celestrakStarshipOrbits")
        .withIndex("by_pad_site_and_t_zero", (q) =>
          q
            .eq("padSiteId", padSiteId)
            .gte("tZeroMs", tZeroMs - DAY_MS)
            .lte("tZeroMs", tZeroMs + DAY_MS),
        )
        .take(10)
    ).filter((row) => row.spacexLink === missionId);
    const [row, ...others] = rows;
    if (row === undefined || others.length > 0) return null;
    const flight = starshipOrbitOf(row);
    const merged = starshipMeasuredOrbit(flight, await officialOf(ctx, flight));
    return {
      designator: merged.designator,
      query: merged.query,
      spacexLink: merged.spacexLink,
      padSiteId: merged.padSiteId,
      measured: merged.measured,
      ...(merged.supplementalFile === undefined
        ? {}
        : { supplementalFile: merged.supplementalFile }),
      starship: { returnSite: row.starship.returnSite },
    };
  },
});

/** A stored Starship orbit's fields, without Convex's own. */
function starshipOrbitOf(
  row: Doc<"celestrakStarshipOrbits">,
): StoredStarshipOrbit {
  return {
    designator: row.designator,
    launchId: row.launchId,
    tZeroMs: row.tZeroMs,
    spacexLink: row.spacexLink,
    name: row.name,
    padSiteId: row.padSiteId,
    supplementalFile: row.supplementalFile,
    measured: row.measured,
    starship: row.starship,
  };
}

/**
 * The job's measured orbit from a flight's official first sets, if it has
 * one: found by the flight's pad and T-zero (within 10 minutes) and taken
 * only where its Launch Library 2 launch is the flight's, rule 1 can use
 * it, and its plane passes over the pad at T-zero as the figures' must, so
 * that a good orbit is not given up for one the publisher would refuse.
 * Never by a designator: the figures' own may be provisional, and another
 * launch's.
 */
async function officialOf(
  ctx: QueryCtx,
  flight: StoredStarshipOrbit,
): Promise<StoredMeasuredOrbit | null> {
  const rows = await ctx.db
    .query("celestrakMeasuredOrbits")
    .withIndex("by_pad_site_and_t_zero", (q) =>
      q
        .eq("padSiteId", flight.padSiteId)
        .gte("tZeroMs", flight.tZeroMs - T_ZERO_AGREES_WITHIN_MS)
        .lte("tZeroMs", flight.tZeroMs + T_ZERO_AGREES_WITHIN_MS),
    )
    .take(10);
  const row = rows.find(
    ({ launchId, measured, notUsable }) =>
      launchId === flight.launchId && measured !== null && notUsable === null,
  );
  if (row?.measured == null) return null;
  const official: StoredMeasuredOrbit = {
    designator: row.designator,
    launchId: row.launchId,
    query: row.query,
    tZeroMs: row.tZeroMs,
    spacexLink: row.spacexLink,
    name: row.name,
    padSiteId: row.padSiteId,
    measured: row.measured,
    notUsable: row.notUsable,
  };
  const measured = launchWithMeasuredOrbitOf(official)?.measured;
  const pad = sitesOfDataFolder().sites.get(flight.padSiteId);
  if (measured === undefined || pad === undefined) return null;
  const pass = passAtLaunch(measured, { pad, tZeroMs: flight.tZeroMs });
  return pass.kind !== "unknown" && pass.offRad <= OWN_ORBIT_NODE_TOLERANCE_RAD
    ? official
    : null;
}

/**
 * Launch Library 2's statuses of a launch that did not reach its planned
 * orbit, by id: a failure (4) and a partial failure (7), whose name no
 * saved answer shows. Its orbit is no prediction of the next flight's. A
 * lost booster or ship is no such status: the orbit was still reached.
 */
const FAILED_LAUNCH_STATUS_IDS: ReadonlySet<number> = new Set([4, 7]);

/**
 * Rule 1's Starship flights for the generation job: each Starship orbit
 * kept from SpaceX's figures from the pads given since a moment, by index,
 * with the official first sets' orbit in place of the figures where the
 * job has measured one (`starshipMeasuredOrbit`); none of a flight whose
 * launch Launch Library 2 reports failed, or no longer has.
 */
export const starshipOrbitsFrom = internalQuery({
  args: { padSiteIds: v.array(v.string()), fromMs: v.number() },
  handler: async (ctx, { padSiteIds, fromMs }) => {
    const documents: MeasuredOrbitForRule1[] = [];
    for (const padSiteId of [...new Set(padSiteIds)].slice(0, 20)) {
      const rows = await ctx.db
        .query("celestrakStarshipOrbits")
        .withIndex("by_pad_site_and_t_zero", (q) =>
          q.eq("padSiteId", padSiteId).gte("tZeroMs", fromMs),
        )
        .order("desc")
        .take(20);
      for (const row of rows) {
        const launch = await ctx.db
          .query("launchLibrary2Launches")
          .withIndex("by_launch_id", (q) => q.eq("launchId", row.launchId))
          .first();
        if (
          launch === null ||
          FAILED_LAUNCH_STATUS_IDS.has(launch.launch.status.id)
        ) {
          continue;
        }
        const flight = starshipOrbitOf(row);
        documents.push(
          starshipMeasuredOrbit(flight, await officialOf(ctx, flight)),
        );
      }
    }
    return documents;
  },
});

/** At most this many element sets of one launch are read to measure its orbit: a launch has tens. */
const MAX_SETS_READ = 500;

/**
 * Makes the launch's measured orbit document from what is stored
 * (`measuredOrbitDocument`), or, for a launch asked for a mission's own
 * record (`missionId`), from that record and the sets alone
 * (`measuredOrbitDocumentOfRecord`): its Launch Library 2 launch, the mission list's
 * entries with the link that launch names, and its element sets marked
 * `first`, never its latest. Writes it only where it is new or changed, and
 * says whether it did. Reads about 2 KB besides the launch's sets.
 */
async function keepMeasuredOrbit(
  ctx: MutationCtx,
  query: Doc<"celestrakLaunchQueries">,
  nowMs: number,
  siteNames: SpaceXSiteNames,
): Promise<{ document: StoredMeasuredOrbit; written: boolean }> {
  const sets = await ctx.db
    .query("celestrakElementSets")
    .withIndex("by_launch_designator", (q) =>
      q.eq("launchDesignator", query.designator),
    )
    .take(MAX_SETS_READ);
  const firstSets = sets
    .filter((set) => queryOrLatest(set.query) === "first")
    .map(({ elementSet }) => elementSet);
  // Asked for a mission's own record: its link, name, pad and T-zero are
  // the record's, as pushed, and nothing of Launch Library 2's store is read.
  const mission =
    query.missionId === undefined ? null : recordLaunchOf(query.missionId);
  if (
    query.missionId !== undefined &&
    mission !== null &&
    mission.designator === query.designator
  ) {
    return await keepDocument(
      ctx,
      measuredOrbitDocumentOfRecord({
        designator: query.designator,
        launchId: query.launchId,
        mission: { missionId: query.missionId, ...mission },
        firstSets,
      }),
      nowMs,
    );
  }
  const row = await ctx.db
    .query("launchLibrary2Launches")
    .withIndex("by_launch_id", (q) => q.eq("launchId", query.launchId))
    .first();
  const launch = row?.launch ?? null;
  const found = launch === null ? null : spacexLinkOfLaunch(launch);
  const listEntries =
    found === null || !("link" in found)
      ? []
      : (
          await ctx.db
            .query("spacexMissionList")
            .withIndex("by_link_and_occurrence", (q) =>
              q.eq("link", found.link),
            )
            .take(3)
        ).map(({ entry }) => entry);
  const document = measuredOrbitDocument({
    designator: query.designator,
    launchId: query.launchId,
    queriedTZeroMs: query.scheduledTZeroMs,
    launch,
    listEntries,
    firstSets,
    siteNames,
  });
  return await keepDocument(ctx, document, nowMs);
}

/** Writes a launch's measured orbit document where it is new or changed, and says whether it did. */
async function keepDocument(
  ctx: MutationCtx,
  document: StoredMeasuredOrbit,
  nowMs: number,
): Promise<{ document: StoredMeasuredOrbit; written: boolean }> {
  const existing = await ctx.db
    .query("celestrakMeasuredOrbits")
    .withIndex("by_designator", (q) => q.eq("designator", document.designator))
    .first();
  if (existing === null) {
    await ctx.db.insert("celestrakMeasuredOrbits", {
      ...document,
      madeAt: nowMs,
    });
    return { document, written: true };
  }
  const kept = Object.fromEntries(
    Object.keys(document).map((key) => [
      key,
      (existing as Record<string, unknown>)[key],
    ]),
  );
  // Whatever the order of its fields, as read back (`sameValue`).
  if (sameValue(kept, document)) {
    return { document, written: false };
  }
  await ctx.db.patch(existing._id, { ...document, madeAt: nowMs });
  return { document, written: true };
}

/** Stops the source with its urgent alert, unless a stop is in place already. */
async function stopSource(
  ctx: MutationCtx,
  stop: {
    kind: "blocked" | "rateLimited" | "stoppedOnAnswer";
    message: string;
  },
  triedAt: number,
  at: number,
): Promise<boolean> {
  if (isStopped(await currentStop(ctx, SOURCE))) return false;
  await ctx.db.insert("sourceStops", {
    source: SOURCE,
    stoppedAt: at,
    reason: stop.message,
    clearedAt: null,
  });
  await applyAlerts(
    ctx,
    { source: SOURCE, file: null, link: null },
    [
      {
        op: "raise",
        key: `stop:${String(triedAt)}`,
        kind: stop.kind,
        message: stop.message,
      },
    ],
    at,
  );
  return true;
}

/**
 * Records what a try gave (`afterAnswer`): the raw answer of a 200 in file
 * storage, the element sets read, each marked with the GP query that gave
 * it, the launch's query's state, the request's status for the count of
 * errors, and any stop and alert. Returns whether it stopped the source
 * and the launch's query's state.
 *
 * An element set already stored, the same object at the same epoch, is not
 * stored twice, and nothing stored is ever deleted: a launch's first sets,
 * asked after its latest ones, are kept beside them, and a latest set that
 * a first answer gives again, the object's only one, is marked `first`.
 */
export const recordAnswer = internalMutation({
  args: {
    designator: v.string(),
    /** The GP query asked, as `beforeFetch` gave it. */
    query: gpQueryValidator,
    triedAt: v.number(),
    answeredAt: v.number(),
    /** The HTTP status, or `null` for no answer. */
    status: v.union(v.number(), v.null()),
    outcome: tryOutcomeValidator,
    /** A 200's body as received, or `null` if it was too large to read. */
    raw: v.union(
      v.object({
        sha256: v.union(v.string(), v.null()),
        bytes: v.number(),
        body: v.union(v.bytes(), v.null()),
      }),
      v.null(),
    ),
    elementSets: v.array(officialElementSetValidator),
  },
  handler: async (ctx, args) => {
    const { designator, triedAt, answeredAt, status, outcome } = args;
    const query = await findQuery(ctx, designator);
    if (query === null) {
      throw new Error(`No query of launch ${designator} is recorded.`);
    }
    const effects = afterAnswer(
      outcome,
      status,
      designator,
      Math.max(query.tries - 1, 0),
    );
    const request = await ctx.db
      .query("celestrakRequests")
      .withIndex("by_requested_at", (q) => q.eq("requestedAt", triedAt))
      .first();
    if (request) {
      await ctx.db.patch(request._id, { error: effects.error, status });
    }
    if (args.raw !== null && status !== null) {
      const storageId =
        args.raw.body === null
          ? null
          : await ctx.storage.store(
              new Blob([args.raw.body], { type: "text/csv" }),
            );
      await ctx.db.insert("celestrakRawAnswers", {
        designator,
        path: gpQueryPath(designator, args.query),
        requestedAt: triedAt,
        answeredAt,
        status,
        sha256: args.raw.sha256,
        bytes: args.raw.bytes,
        storageId,
      });
    }
    let stored = 0;
    for (const elementSet of args.elementSets) {
      const same = await ctx.db
        .query("celestrakElementSets")
        .withIndex("by_catalog_number_and_epoch", (q) =>
          q
            .eq("elementSet.catalogNumber", elementSet.catalogNumber)
            .eq("elementSet.epochMs", elementSet.epochMs),
        )
        .first();
      if (same) {
        if (args.query === "first" && queryOrLatest(same.query) !== "first") {
          await ctx.db.patch(same._id, { query: "first" });
        }
        continue;
      }
      await ctx.db.insert("celestrakElementSets", {
        launchDesignator: designator,
        query: args.query,
        elementSet,
        requestedAt: triedAt,
        answeredAt,
      });
      stored += 1;
    }
    const stopped =
      effects.stop === null
        ? false
        : await stopSource(ctx, effects.stop, triedAt, answeredAt);
    if (effects.digest !== null) {
      await applyAlerts(
        ctx,
        { source: SOURCE, file: null, link: designator },
        [
          {
            op: "raise",
            key: `${effects.digest.key}:${String(triedAt)}`,
            kind: effects.digest.kind,
            message: effects.digest.message,
          },
        ],
        answeredAt,
      );
    }
    // A try that is not the launch's newest leaves its state alone: the
    // newer one says where it stands.
    let measuredOrbit: string | null = null;
    if (query.lastTriedAt === triedAt) {
      await ctx.db.patch(query._id, {
        state: effects.state,
        lastAnsweredAt: answeredAt,
        lastStatus: status,
        lastOutcome: outcome,
        elementSetCount: query.elementSetCount + stored,
      });
      if (effects.state === "haveData") {
        const { document } = await keepMeasuredOrbit(
          ctx,
          query,
          answeredAt,
          sitesOfDataFolder().siteNames,
        );
        measuredOrbit = document.notUsable ?? "kept, usable by rule 1";
      }
    }
    await noteSource(ctx, {
      source: "celestrak",
      ...(celesTrakAnswered(outcome.kind) ? { answeredMs: answeredAt } : {}),
      shapeChanged: shapeOfTry(outcome.kind),
    });
    return { stopped, state: effects.state, stored, measuredOrbit };
  },
});

/**
 * The fallback when a try could not be recorded at all: the source stops,
 * so that a person looks before anything more is asked.
 */
export const recordFailure = internalMutation({
  args: {
    designator: v.string(),
    triedAt: v.number(),
    at: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, { designator, triedAt, at, reason }) => {
    const stopped = await stopSource(
      ctx,
      {
        kind: "stoppedOnAnswer",
        message: `${queryName(designator)}: the try could not be recorded (${reason}), so fetching from CelesTrak has stopped until the maintainer clears the stop.`,
      },
      triedAt,
      at,
    );
    return { stopped };
  },
});

/**
 * For the maintainer: has a launch asked about before asked about again, as if
 * never asked, such as one answered "No GP data found" whose objects have
 * since been cataloged, one skipped by the skip rule in error, or one
 * whose sets were asked with `gp.php`, to have its first sets. It is asked
 * once more by the next run due, with `gp-first.php`, even if its T-zero
 * is by then more than 30 days ago (never sooner than 72 hours after it).
 * Its stored element sets are kept, and the rule is not applied to it again.
 */
export const askAgain = internalMutation({
  args: { designator: v.string() },
  handler: async (ctx, { designator }) => {
    const query = await findQuery(ctx, designator);
    if (query === null) {
      return {
        changed: false,
        reason: `Launch ${designator} has not been asked about.`,
      };
    }
    await ctx.db.patch(query._id, {
      state: "asking",
      tries: 0,
      skip: undefined,
      askedAgainAt: Date.now(),
    });
    return { changed: true, wasState: query.state };
  },
});

/**
 * For the maintainer, once on each deployment after the push of the measured
 * orbits, and again to repair a document left
 * `notUsable` by a mission-list entry or Launch Library 2 link stored
 * later: makes the measured orbit document of every launch whose query has
 * data, from the rows already stored, as `recordAnswer` makes one for each
 * launch it answers, writing only those new or changed. Run again with
 * nothing changed, it writes nothing. It makes no request. Returns, for each launch, what it holds,
 * whether it was written, how many days its sets' epoch lies after its
 * T-zero, and the pass at launch (`passAtLaunch`): `unknown` with
 * `epoch-out-of-range` for an epoch more than 30 days after T-zero, which
 * rule 1 then passes over.
 *
 *   pnpm exec convex run celestrakRecords:backfillMeasuredOrbits '{}'
 */
export const backfillMeasuredOrbits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const { sites, siteNames } = sitesOfDataFolder();
    const queries = await ctx.db
      .query("celestrakLaunchQueries")
      .withIndex("by_state", (q) => q.eq("state", "haveData"))
      .take(200);
    const launches = [];
    for (const query of queries) {
      const { document, written } = await keepMeasuredOrbit(
        ctx,
        query,
        nowMs,
        siteNames,
      );
      launches.push({ ...summaryOf(document, sites), written });
    }
    return { launches };
  },
});

/** A measured orbit document as a person reads it, with its pass at launch. */
function summaryOf(document: StoredMeasuredOrbit, sites: SiteCatalog) {
  const { measured } = document;
  const usable = launchWithMeasuredOrbitOf(document);
  const pad =
    document.padSiteId === null ? undefined : sites.get(document.padSiteId);
  const pass =
    usable === undefined || pad === undefined
      ? null
      : passAtLaunch(usable.measured, { pad, tZeroMs: usable.tZeroMs });
  const DEG = 180 / Math.PI;
  return {
    designator: document.designator,
    name: document.name,
    spacexLink: document.spacexLink,
    padSiteId: document.padSiteId,
    tZeroUtc: new Date(document.tZeroMs).toISOString(),
    notUsable: document.notUsable,
    measured:
      measured === null
        ? null
        : {
            perigeeKm: Math.round(measured.perigeeAltitudeM) / 1000,
            apogeeKm: Math.round(measured.apogeeAltitudeM) / 1000,
            inclinationDeg:
              Math.round(measured.inclinationRad * DEG * 100) / 100,
            elementSetCount: measured.elementSetCount,
            epochUtc: new Date(measured.epochMs).toISOString(),
            epochMinusTZeroDays:
              Math.round(
                ((measured.epochMs - document.tZeroMs) / 86_400_000) * 100,
              ) / 100,
          },
    pass:
      pass === null
        ? null
        : pass.kind === "known"
          ? {
              kind: pass.kind,
              direction: pass.direction,
              offDeg: Math.round(pass.offRad * DEG * 10) / 10,
            }
          : {
              kind: pass.kind,
              reason: pass.reason,
              ...(pass.offRad === undefined
                ? {}
                : { offDeg: Math.round(pass.offRad * DEG * 10) / 10 }),
            },
  };
}

/**
 * For the generation job: the measured orbit documents of launches from
 * each pad given, whose T-zero is at or after `fromMs`, by index, the
 * newest 100 a pad at most. Rule 1 then chooses among them
 * (`similarLaunchFor`).
 */
export const measuredOrbitsFrom = internalQuery({
  args: { padSiteIds: v.array(v.string()), fromMs: v.number() },
  handler: async (ctx, { padSiteIds, fromMs }) => {
    const documents: StoredMeasuredOrbit[] = [];
    for (const padSiteId of [...new Set(padSiteIds)].slice(0, 20)) {
      const rows = await ctx.db
        .query("celestrakMeasuredOrbits")
        .withIndex("by_pad_site_and_t_zero", (q) =>
          q.eq("padSiteId", padSiteId).gte("tZeroMs", fromMs),
        )
        .order("desc")
        .take(100);
      for (const row of rows) {
        documents.push({
          designator: row.designator,
          launchId: row.launchId,
          query: row.query,
          tZeroMs: row.tZeroMs,
          spacexLink: row.spacexLink,
          name: row.name,
          padSiteId: row.padSiteId,
          measured: row.measured,
          notUsable: row.notUsable,
        });
      }
    }
    return documents;
  },
});

/** The record a mission's in-flight ask reads: its hand-written one, or the generation job's kept text. */
async function starshipRecordOf(
  ctx: QueryCtx,
  missionId: string,
): Promise<{ record: unknown; handWritten: boolean } | null> {
  const handWritten = handWrittenRecord(missionId);
  if (handWritten !== undefined) {
    return { record: handWritten, handWritten: true };
  }
  const text = (
    await ctx.db
      .query("generatedMissions")
      .withIndex("by_link", (q) => q.eq("link", missionId))
      .first()
  )?.record?.text;
  if (text === undefined) return null;
  try {
    return { record: JSON.parse(text) as unknown, handWritten: false };
  } catch {
    return null;
  }
}

/**
 * The gate of `celestrak:fetchPostDeployment`: of the Starship launches
 * Launch Library 2's store gives a T-zero in the last 48 hours, Active or
 * Ended, each named for a Starlink batch, with a launch designator and the
 * one SpaceX mission it is, the first whose ask is due
 * (`postDeploymentAsk`), with every rule of the job's own gate: the source
 * not stopped and the deployment's recent requests (`requestGate`). The
 * launch is the flight's identity: its Launch Library 2 id and designator
 * are kept with the figures, never the number the figures themselves
 * carry, which may be a provisional one. The mission's record, hand-written
 * or the generation job's, is read with the library's reader, and only
 * after the launch says Starship and the ask's own state says it may be
 * due. The request is recorded here, before it is made. Called only when
 * fetching is on.
 */
export const beforePostDeploymentAsk = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const permission = mayFetch(
      { enabled: true, baseUrl: "", userAgent: "" },
      await currentStop(ctx, SOURCE),
    );
    if (!permission.may) {
      return { go: false as const, reason: permission.reason };
    }
    const launches = await ctx.db
      .query("launchLibrary2Launches")
      .withIndex("by_scheduled_t_zero", (q) =>
        q
          .gte(
            "launch.scheduledTZeroMs",
            nowMs - POST_DEPLOYMENT_ASK_FOR_MS - T_ZERO_AGREES_WITHIN_MS,
          )
          .lte("launch.scheduledTZeroMs", nowMs),
      )
      .order("desc")
      .take(MAX_RECENT_LAUNCHES_READ);
    const reasons: string[] = [];
    for (const { launchId, launch } of launches) {
      if (!/\bStarship\b/u.test(launch.rocketName ?? "")) continue;
      const name = launch.mission?.name ?? launch.name;
      const batchLabel = batchLabelOfLaunchName(name);
      const starlinkGroup = starlinkGroupOfLaunchName(name);
      if (batchLabel === undefined || starlinkGroup === undefined) {
        reasons.push(
          `${launch.name}: Launch Library 2's mission name gives no Starlink batch`,
        );
        continue;
      }
      if (!isLaunchDesignator(launch.launchDesignator)) {
        reasons.push(
          `${launch.name}: Launch Library 2 gives no launch designator yet`,
        );
        continue;
      }
      const linked = spacexLinkOfLaunch(launch);
      if (!("link" in linked)) {
        reasons.push(`${launch.name}: ${linked.problem}`);
        continue;
      }
      const missionId = linked.link;
      const ask = await ctx.db
        .query("celestrakPostDeploymentAsks")
        .withIndex("by_mission", (q) => q.eq("missionId", missionId))
        .first();
      // What the ask alone settles, before the record is read.
      if (ask?.found === true) {
        reasons.push(`${missionId}: figures already found`);
        continue;
      }
      if (ask?.fileMissing === true) {
        reasons.push(`${missionId}: its file was answered with a 404`);
        continue;
      }
      if (
        ask !== null &&
        ask.pendingFile === null &&
        nowMs < ask.lastAskedAt + POST_DEPLOYMENT_ASK_INTERVAL_MS
      ) {
        reasons.push(`${missionId}: asked less than 2 hours 10 minutes ago`);
        continue;
      }
      const kept = await starshipRecordOf(ctx, missionId);
      if (kept === null) {
        reasons.push(`${missionId}: no record of it is kept`);
        continue;
      }
      const facts = starshipRecordFacts(kept.record);
      if ("refused" in facts) {
        reasons.push(`${missionId}: its record is refused: ${facts.refused}`);
        continue;
      }
      if (facts.rocket !== "Starship") continue;
      if (
        Math.abs(facts.tZeroMs - launch.scheduledTZeroMs) >
        T_ZERO_AGREES_WITHIN_MS
      ) {
        reasons.push(
          `${missionId}: its record's T-zero is more than 10 minutes from Launch Library 2's`,
        );
        continue;
      }
      const atEvent = (event: string) => {
        const found = facts.events.find(({ name: named }) => named === event);
        return found === undefined
          ? undefined
          : facts.tZeroMs + found.missionClockSeconds * 1000;
      };
      const deploymentStartMs = atEvent("deployment-start");
      const deploymentEndMs = atEvent("deployment-end");
      if (deploymentStartMs === undefined || deploymentEndMs === undefined) {
        reasons.push(
          `${missionId}: its record has no deployment-start and deployment-end`,
        );
        continue;
      }
      const next = postDeploymentAsk(
        {
          tZeroMs: facts.tZeroMs,
          deploymentEndMs,
          lastAskedAt: ask?.lastAskedAt ?? null,
          found: ask?.found ?? false,
          pendingFile: ask?.pendingFile ?? null,
        },
        nowMs,
      );
      if (next.ask === "nothing") {
        reasons.push(`${missionId}: ${next.reason}`);
        continue;
      }
      const gate = requestGate(await recentRequests(ctx, nowMs), nowMs);
      if (!gate.go) return { go: false as const, reason: gate.reason };
      const requestLabel = `supplemental:${batchLabel}`;
      await ctx.db.insert("celestrakRequests", {
        requestedAt: nowMs,
        designator: requestLabel,
        error: false,
        status: null,
      });
      if (ask === null) {
        await ctx.db.insert("celestrakPostDeploymentAsks", {
          missionId,
          asks: 1,
          lastAskedAt: nowMs,
          pendingFile: null,
          found: false,
          lastOutcome: "asking",
        });
      } else {
        await ctx.db.patch(ask._id, {
          asks: ask.asks + 1,
          lastAskedAt: nowMs,
          lastOutcome: "asking",
        });
      }
      const returnSite =
        (
          await ctx.db
            .query("spacexMissionList")
            .withIndex("by_link_and_occurrence", (q) => q.eq("link", missionId))
            .first()
        )?.entry.returnSite ?? null;
      const flight = starshipFlightFacts(facts, starlinkGroup, returnSite);
      return {
        go: true as const,
        triedAt: nowMs,
        requestLabel,
        missionId,
        title: facts.title,
        launchId,
        launchDesignator: launch.launchDesignator,
        padSiteId: facts.padSiteId,
        tZeroMs: facts.tZeroMs,
        deploymentStartMs,
        deploymentEndMs,
        batchLabel,
        ask: next.ask,
        path:
          next.ask === "index"
            ? SUPPLEMENTAL_INDEX_PATH
            : supplementalFilePath(next.file),
        file: next.ask === "file" ? next.file : null,
        starship: {
          starlinkGroup: flight.starlinkGroup,
          returnSite: flight.returnSite,
          eventsAfterLiftoff: [...flight.eventsAfterLiftoff],
          ...(flight.deorbitBurnStartSeconds === undefined
            ? {}
            : { deorbitBurnStartSeconds: flight.deorbitBurnStartSeconds }),
        },
      };
    }
    return {
      go: false as const,
      reason:
        reasons.length === 0
          ? "No Starship launched in the last 48 hours."
          : reasons.join("; "),
    };
  },
});

/**
 * Records what an in-flight ask gave: the request's status for the count
 * of errors; a 404 of the file ends the asks for this mission alone, and
 * the digest says so; any other answer but a 200 stops the source, as for
 * the job's own asks (`afterAnswer`), a 404 of the index included, which is
 * no launch's; a 200 of the index keeps the file it names, to be
 * read at the next run; a 200 of the file whose sets are this mission's
 * (`postDeploymentOrbit`, checked by the action) keeps them as the
 * mission's measured orbit document, `supplemental`, with the Starship's
 * facts, for the publisher and for rule 1 of the next flight.
 */
export const recordPostDeploymentAnswer = internalMutation({
  args: {
    requestLabel: v.string(),
    ask: v.union(v.literal("index"), v.literal("file")),
    missionId: v.string(),
    triedAt: v.number(),
    answeredAt: v.number(),
    status: v.union(v.number(), v.null()),
    outcome: tryOutcomeValidator,
    /** For a 200: the file the index named, or none. */
    pendingFile: v.union(v.string(), v.null()),
    /** For a 200 of the file: the document to keep, or none. */
    document: v.union(starshipOrbitValidator, v.null()),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    const { requestLabel, triedAt, answeredAt, status, outcome } = args;
    const ok = status === 200 && outcome.kind === "read";
    const noFile = args.ask === "file" && status === 404;
    // The index is one page for every launch: a 404 of it is a wrong
    // address, not a launch with no data.
    const effects =
      ok || noFile
        ? null
        : afterAnswer(
            status === 404 ? { kind: "otherStatus", status } : outcome,
            status,
            requestLabel,
            0,
          );
    const request = await ctx.db
      .query("celestrakRequests")
      .withIndex("by_requested_at", (q) => q.eq("requestedAt", triedAt))
      .first();
    if (request) {
      await ctx.db.patch(request._id, {
        error: status !== null && status !== 200,
        status,
      });
    }
    const stopped =
      effects?.stop === null || effects === null
        ? false
        : await stopSource(ctx, effects.stop, triedAt, answeredAt);
    const ask = await ctx.db
      .query("celestrakPostDeploymentAsks")
      .withIndex("by_mission", (q) => q.eq("missionId", args.missionId))
      .first();
    if (args.document !== null) {
      const { document } = args;
      const existing = await ctx.db
        .query("celestrakStarshipOrbits")
        .withIndex("by_launch_id", (q) => q.eq("launchId", document.launchId))
        .first();
      if (existing === null) {
        await ctx.db.insert("celestrakStarshipOrbits", {
          ...document,
          madeAt: answeredAt,
        });
      } else {
        await ctx.db.patch(existing._id, { ...document, madeAt: answeredAt });
      }
    }
    if (ask !== null) {
      await ctx.db.patch(ask._id, {
        // None after a failure too: the index is asked again at the usual
        // interval, never the file at every run.
        pendingFile: args.pendingFile,
        found: ask.found || args.document !== null,
        ...(noFile ? { fileMissing: true } : {}),
        lastOutcome: args.note,
      });
    }
    if (noFile) {
      await applyAlerts(
        ctx,
        { source: SOURCE, file: null, link: args.missionId },
        [
          {
            op: "raise",
            key: `noData:${String(triedAt)}`,
            kind: "noData",
            message: `${args.missionId}: CelesTrak's index names a file of SpaceX's figures (${requestLabel}) that it answered with HTTP 404. The mission is not asked about again and keeps the trajectory it has; other launches still are.`,
          },
        ],
        answeredAt,
      );
    }
    await noteSource(ctx, {
      source: "celestrak",
      ...(celesTrakAnswered(outcome.kind) ? { answeredMs: answeredAt } : {}),
    });
    return { stopped };
  },
});
