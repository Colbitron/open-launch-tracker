/**
 * The Horizons job: refreshes Roman's Tracked positions from NASA/JPL
 * Horizons while its mission is Active (docs/spec/data-sources.md, "JPL
 * Horizons": "Refresh Roman's once a day while the mission is Active."). A
 * cron job runs it once a day at 07:23 UTC (crons.ts), and it makes a
 * request only where `HORIZONS_FETCHING` is `on`. Run by hand:
 *
 *   pnpm exec convex run horizons:refreshTrackedPositions '{}'
 *
 * One run, by the rules in src/horizons/:
 *
 * 1. With fetching off it does nothing, touching nothing, and says so; it
 *    asks nothing either while the mission is not Active, by its record and
 *    the table of mission settings, or the source is stopped.
 * 2. A small first request, one step around now, read for its header: the
 *    revision and "Last tracking data was …".
 * 3. If that header is the solution in use's, and its path runs more than
 *    30 days ahead, the run stops there, recorded as unchanged.
 * 4. Otherwise the three tables, at least 10 s apart, made into the
 *    published states with the code that writes the data folder's file
 *    (`trackedPositionsFromTables`), checked by building the mission's
 *    files with them (`publishMission`), and stored with their digest.
 * 5. Then the Moon: only if its table in use, the data folder's or the
 *    one the job stored, whichever was fetched later, ends less than 14
 *    days after the path in use (`moonWanted`), one more request for the
 *    part of the Moon's table it is missing, to 30 days past that, from
 *    two steps before its end (`moonRequestSpan`); the states fetched
 *    again must match those held (`extendBodyStates`), and the rest are
 *    added to them, made into the Moon's positions as the data folder's
 *    file is, checked the same way, and stored with their digest.
 *
 * Any answer but a table that reads stops the source, with an urgent
 * alert, and keeps the last good positions; a request that gets no answer
 * at all raises an alert for the digest and is tried again at the next run.
 */
import {
  bodyPositionsFromTable,
  extendBodyStates,
  FIRST_REVISIONS,
  lifecycleStateAt,
  PUBLISHED_EPHEMERIS_TOLERANCE_M,
  publishMission,
  trackedPositionsFromTables,
  type BodyPositions,
  type HorizonsState,
  type HorizonsVectorTable,
  type LifecycleOverride,
  type TrackedPositions,
} from "@open-launch-tracker/flight-model";
import { v } from "convex/values";
import { readHorizonsFetchSettings } from "../src/horizons/fetch-settings";
import {
  afterProbe,
  decodeStates,
  encodeStates,
  headerKey,
  moonText,
  moonWanted,
  readAnswer,
  readMoonAnswer,
  solutionInUse,
  trackedText,
  type AnswerRead,
  type Received,
  type SolutionHeader,
  type Stop,
} from "../src/horizons/refresh";
import {
  ACCEPT,
  ACCEPT_ENCODING,
  MAX_ANSWER_BYTES,
  MAX_REQUESTS_PER_RUN,
  MIN_REQUEST_INTERVAL_MS,
  MOON_STEP_MS,
  moonRequestSpan,
  moonSpan,
  moonTablePath,
  probePath,
  REQUEST_TIMEOUT_MS,
  requestName,
  ROMAN,
  tablePaths,
  type RefreshedMission,
  type RequestName,
} from "../src/horizons/requests";
import {
  fromDataFolder,
  moonOfDataFolder,
  trackedSolutionOfDataFolder,
} from "../src/publisher/data-folder";
import { internal } from "./_generated/api";
import { sourcesFileSwitch } from "../src/sources-file/rules";
import { internalAction, type ActionCtx } from "./_generated/server";
import { fetchAnswer, sha256Hex } from "./fetchAnswer";
import { NotSeeded, settingsEntry } from "./publisher";

type RunResult = "unchanged" | "changed" | "stopped" | "noAnswer" | "notStored";

/** What a run did. */
type JobResult =
  | { fetched: false; reason: string }
  | {
      fetched: true;
      result: RunResult;
      requests: number;
      stopped: boolean;
      stored: boolean;
      moonStored: boolean;
      publishAsked: boolean;
      summary: string;
    };

const encoder = new TextEncoder();
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The bytes as UTF-8 text, or `null` if they are not UTF-8. */
function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Whether the mission is Active now, by its record and its settings entry, or why not. */
async function activeNow(
  ctx: ActionCtx,
  missionId: string,
  nowMs: number,
): Promise<
  | { active: true; lifecycleOverride: LifecycleOverride | undefined }
  | { active: false; reason: string }
> {
  let settings: Awaited<ReturnType<typeof settingsEntry>>;
  try {
    settings = await settingsEntry(ctx, missionId);
  } catch (error) {
    if (error instanceof NotSeeded) {
      return { active: false, reason: error.message };
    }
    throw error;
  }
  const read = fromDataFolder(missionId);
  if (read === null) {
    return {
      active: false,
      reason: `data/missions/ has no record of ${missionId}.`,
    };
  }
  const state = lifecycleStateAt(
    read.input.plan,
    nowMs,
    settings.lifecycleOverride,
  );
  return state === "Active"
    ? { active: true, lifecycleOverride: settings.lifecycleOverride }
    : {
        active: false,
        reason: `${missionId} is ${state}, and Horizons is asked only while it is Active.`,
      };
}

async function runJob(ctx: ActionCtx): Promise<JobResult> {
  // Fetching off means no request and no database access at all.
  const settings = readHorizonsFetchSettings(process.env);
  if (!settings.enabled) return { fetched: false, reason: settings.reason };
  const mission = ROMAN;
  const { missionId } = mission;
  const active = await activeNow(ctx, missionId, Date.now());
  if (!active.active) {
    // Nothing to ask is no missed read, for the status page; one call a
    // day, and only while the sources file is switched on.
    if (sourcesFileSwitch(process.env).on) {
      await ctx.runMutation(internal.sourcesFile.noteNothingToAsk, {
        source: "jpl-horizons",
      });
    }
    return { fetched: false, reason: active.reason };
  }
  const dataFile = trackedSolutionOfDataFolder(missionId);
  if (dataFile === null) {
    return {
      fetched: false,
      reason: `data/tracked-positions/ has no file of ${missionId}'s measured positions to refresh.`,
    };
  }
  const gate = await ctx.runMutation(internal.horizonsRecords.beforeRun, {
    missionId,
  });
  if (!gate.go) return { fetched: false, reason: gate.reason };
  const { runId } = gate;
  const answered: {
    requestedAt: number;
    answeredAt: number;
    status: number | null;
    error: boolean;
  }[] = [];
  let lastAnsweredAt = 0;
  const fetched: { request: RequestName; at: number }[] = [];
  /** Set once `finishRun` is called, whose failure is handled by itself. */
  const finishing = { started: false };
  /** The run, once it holds the lease. */
  const held = async (): Promise<JobResult> => {
    /** One request, through the gate, read; or why it was not made. */
    const askWith = async <Read extends { kind: string }>(
      name: RequestName,
      path: string,
      readWith: (received: Received, answeredAt: number) => Read,
    ): Promise<Read | { kind: "gate"; reason: string }> => {
      if (answered.length >= MAX_REQUESTS_PER_RUN) {
        throw new Error(
          `A run makes at most ${String(MAX_REQUESTS_PER_RUN)} requests.`,
        );
      }
      const wait = lastAnsweredAt + MIN_REQUEST_INTERVAL_MS - Date.now();
      if (wait > 0) await sleep(wait);
      let pass = await ctx.runMutation(internal.horizonsRecords.beforeRequest, {
        missionId,
        runId,
        request: name,
        answered,
      });
      // Spacing from another run's last request: wait once, then ask again.
      if (!pass.go && pass.waitUntil !== undefined) {
        await sleep(Math.max(0, pass.waitUntil - Date.now()));
        pass = await ctx.runMutation(internal.horizonsRecords.beforeRequest, {
          missionId,
          runId,
          request: name,
          answered,
        });
      }
      if (!pass.go) return { kind: "gate", reason: pass.reason };
      const answer = await fetchAnswer(`${settings.baseUrl}${path}`, {
        userAgent: settings.userAgent,
        timeoutMs: REQUEST_TIMEOUT_MS,
        maxBytes: MAX_ANSWER_BYTES,
        accept: ACCEPT,
        acceptEncoding: ACCEPT_ENCODING,
      });
      lastAnsweredAt = Date.now();
      const received: Received =
        answer.kind === "body"
          ? { kind: "body", status: answer.status, text: utf8(answer.bytes) }
          : answer;
      const status =
        answer.kind === "body" || answer.kind === "status"
          ? answer.status
          : null;
      // Recorded before the answer is read, so that a reader that throws
      // still leaves the request answered, with when, for the spacing.
      const entry = {
        requestedAt: pass.requestedAt,
        answeredAt: lastAnsweredAt,
        status: answer.kind === "tooLarge" ? 200 : status,
        error: false,
      };
      answered.push(entry);
      const read = readWith(received, lastAnsweredAt);
      entry.error = read.kind === "stop";
      if (read.kind === "read")
        fetched.push({ request: name, at: lastAnsweredAt });
      return read;
    };
    /** One request about the payload, read as `readAnswer` reads it. */
    const ask = (name: RequestName, path: string) =>
      askWith(name, path, (received, answeredAt) =>
        readAnswer(mission, name, received, answeredAt),
      );

    const finish = async (
      result: RunResult,
      summary: string,
      extra: {
        stop?: Stop;
        digest?: { kind: "failing" | "unusable"; message: string };
        store?: Awaited<ReturnType<typeof storeOf>> | undefined;
        moon?: Awaited<ReturnType<typeof moonStoreOf>> | undefined;
      } = {},
    ): Promise<JobResult> => {
      let recorded: {
        stopped: boolean;
        stored: boolean;
        moonStored: boolean;
        publishAsked: boolean;
      };
      finishing.started = true;
      try {
        recorded = await ctx.runMutation(internal.horizonsRecords.finishRun, {
          missionId,
          runId,
          result,
          summary,
          answered,
          // Only what the record takes: the payload's positions made in
          // the run are for the Moon's check, not for storing.
          ...(extra.stop === undefined ? {} : { stop: extra.stop }),
          ...(extra.digest === undefined ? {} : { digest: extra.digest }),
          ...(extra.store === undefined
            ? {}
            : {
                store: {
                  stored: extra.store.stored,
                  states: extra.store.states,
                },
              }),
          ...(extra.moon === undefined ? {} : { moon: extra.moon }),
        });
      } catch (error) {
        await ctx.runMutation(internal.horizonsRecords.recordFailure, {
          missionId,
          reason: messageOf(error).slice(0, 300),
        });
        throw error;
      }
      return {
        fetched: true,
        result,
        requests: answered.length,
        ...recorded,
        summary,
      };
    };

    /**
     * A request that did not give a table: the run ends, as `readAnswer`
     * says, keeping what it made before: the payload's positions, where
     * only the Moon's table failed.
     */
    const notRead = (
      read:
        | Exclude<AnswerRead, { kind: "read" }>
        | { kind: "gate"; reason: string },
      store: Awaited<ReturnType<typeof storeOf>> | undefined,
    ) =>
      read.kind === "stop"
        ? finish("stopped", read.stop.message, { stop: read.stop, store })
        : read.kind === "noAnswer"
          ? finish("noAnswer", read.message, {
              digest: { kind: "failing", message: read.message },
              store,
            })
          : finish("notStored", `Nothing more was asked: ${read.reason}`, {
              store,
            });

    // The first request, for its header.
    const nowMs = Date.now();
    const probe = await ask("probe", probePath(mission, nowMs));
    if (probe.kind !== "read") return await notRead(probe, undefined);
    const inUse = solutionInUse(
      {
        headerKey: headerKey(dataFile.header),
        endMs: dataFile.endMs,
        fetchedAtMs: dataFile.fetchedAtMs,
      },
      gate.stored === null
        ? null
        : { ...gate.stored, headerKey: headerKey(gate.stored) },
    );
    const decision = afterProbe(inUse.solution, probe.header, nowMs);

    /** The path in use after the payload's part of the run, and what it stored. */
    let made: Awaited<ReturnType<typeof storeOf>> | undefined;
    let result: RunResult = "unchanged";
    let summary = decision.why;
    if (decision.fetch) {
      // The tables, each with the first request's header.
      const tables: HorizonsVectorTable[] = [];
      for (const { name, path } of tablePaths(mission, nowMs)) {
        const read = await ask(name, path);
        if (read.kind !== "read") return await notRead(read, undefined);
        if (headerKey(read.header) !== headerKey(probe.header)) {
          const message = `Horizons' ${name} table has another header than the first request's, so the solution changed during the run; nothing was stored, and the next run asks again.`;
          return await finish("notStored", message, {
            digest: { kind: "unusable", message },
          });
        }
        tables.push(read.table);
      }

      // The published states, and the mission's files built with them.
      try {
        made = await storeOf({
          mission,
          tables,
          header: probe.header,
          fromFile: dataFile.positions,
          lifecycleOverride: active.lifecycleOverride,
          fetched,
          requestCount: answered.length,
        });
      } catch (error) {
        const stop: Stop = {
          kind: "stoppedOnAnswer",
          message: `Horizons' tables of target ${mission.targetId} (${missionId}) read, but do not make positions the publisher can publish: ${messageOf(error).slice(0, 400)} The last good positions are kept, and fetching from Horizons has stopped until the maintainer clears the stop.`,
        };
        return await finish("stopped", stop.message, { stop });
      }
      result = "changed";
      summary = `${decision.why} Stored ${String(made.stored.stateCount)} states to ${new Date(made.stored.endMs).toISOString()}, last measured ${new Date(made.stored.lastMeasurementMs).toISOString().slice(0, 10)}.`;
    }

    // The Moon, to 14 days past the path in use now.
    const pathEndMs = made?.stored.endMs ?? inUse.solution.endMs;
    const moonFile = moonOfDataFolder(missionId);
    if (moonFile === null) {
      return await finish(result, summary, { store: made });
    }
    const moonInUse =
      gate.moon !== null && gate.moon.fetchedAtMs > moonFile.fetchedAtMs
        ? gate.moon
        : moonFile;
    const wanted = moonWanted(pathEndMs, moonInUse.endMs);
    if (!wanted.wanted) {
      return await finish(
        result,
        `${summary} The Moon's positions in use run to ${new Date(moonInUse.endMs).toISOString()}, far enough.`,
        { store: made },
      );
    }
    // What a failure of the Moon's part leaves of the payload's: its new
    // positions, where this run stored them, are kept, since the Moon in
    // use still covers the path for some days and the failure is told.
    const payloadKept =
      made === undefined
        ? ""
        : ` ${missionId}'s new positions, fetched earlier in this run, were stored.`;
    const moonFailed = (
      read:
        | Exclude<AnswerRead, { kind: "read" }>
        | { kind: "gate"; reason: string },
    ) => {
      if (read.kind === "stop") {
        const stop = {
          ...read.stop,
          message: `${read.stop.message}${payloadKept}`,
        };
        return finish("stopped", stop.message, { stop, store: made });
      }
      if (read.kind === "noAnswer") {
        const message = `${read.message}${payloadKept}`;
        return finish("noAnswer", message, {
          digest: { kind: "failing", message },
          store: made,
        });
      }
      return finish(
        result,
        `${summary} The Moon's table was not asked for: ${read.reason} The next run asks again.`,
        { store: made },
      );
    };
    const tZeroMs = moonFile.positions.orientationAtTZero.instantMs;
    const span = moonSpan(tZeroMs, wanted.untilMs);
    // Only what the table in use is missing, from shortly before its end,
    // where it can be carried on; otherwise the whole span.
    const held =
      moonInUse === moonFile
        ? moonFile.positions.states
        : await storedMoonStates(ctx, missionId, moonFile.fetchedAtMs);
    const first = held?.[0];
    const last = held?.at(-1);
    const asked =
      first === undefined || last === undefined
        ? { ...span, extends: false }
        : moonRequestSpan(span, {
            firstStateMs: first.instantMs,
            endMs: last.instantMs,
          });
    const moonRead = await askWith(
      "moon",
      moonTablePath(asked),
      (received, at) =>
        readMoonAnswer(mission, received, at, {
          startMs: asked.startMs,
          stopMs: asked.stopMs,
          stepMs: MOON_STEP_MS,
        }),
    );
    if (moonRead.kind !== "read") return await moonFailed(moonRead);
    let table = moonRead.table;
    if (asked.extends && held !== undefined) {
      const joined = extendBodyStates(held, table.states);
      if ("problem" in joined) {
        const stop: Stop = {
          kind: "stoppedOnAnswer",
          message: `${requestName(mission, "moon")}: ${joined.problem}. The Moon's last good positions are kept, and fetching from Horizons has stopped until the maintainer clears the stop; the command that writes data/body-positions/ fetches the whole table again with --force (data/README.md).${payloadKept}`,
        };
        return await finish("stopped", stop.message, { stop, store: made });
      }
      table = { ...table, states: joined.states };
    }
    let moon: Awaited<ReturnType<typeof moonStoreOf>>;
    try {
      moon = await moonStoreOf({
        mission,
        table,
        fromFile: moonFile.positions,
        // The payload's positions the publisher will build with: those
        // stored in this run, else the solution in use.
        tracked:
          made?.positions ??
          (await trackedInUse(ctx, inUse, dataFile.positions)),
        lifecycleOverride: active.lifecycleOverride,
        fetchedAtMs: lastAnsweredAt,
      });
    } catch (error) {
      const stop: Stop = {
        kind: "stoppedOnAnswer",
        message: `Horizons' table of the Moon over ${missionId} read, but does not make positions the publisher can publish: ${messageOf(error).slice(0, 400)} The Moon's last good positions are kept, and fetching from Horizons has stopped until the maintainer clears the stop.${payloadKept}`,
      };
      return await finish("stopped", stop.message, { stop, store: made });
    }
    return await finish(
      result,
      `${summary} Stored the Moon's positions, ${String(moon.stored.stateCount)} states to ${new Date(moon.stored.endMs).toISOString()}.`,
      { store: made, moon },
    );
  };

  try {
    return await held();
  } catch (error) {
    // Anything that throws after the lease is taken and before the run is
    // recorded: the run is recorded as failed, with an alert, and the
    // lease given back.
    if (!finishing.started) {
      const reason = messageOf(error).slice(0, 300);
      try {
        await ctx.runMutation(internal.horizonsRecords.failRun, {
          missionId,
          runId,
          answered,
          reason,
        });
      } catch {
        // The run cannot be recorded at all: the source stops, as when
        // `finishRun` fails, and the fault thrown on is the run's own.
        await ctx.runMutation(internal.horizonsRecords.recordFailure, {
          missionId,
          reason,
        });
      }
    }
    throw error;
  }
}

/**
 * The solution to store: the published states chosen from every table's
 * states as the data folder's file chooses them, with the file's mission,
 * payload and Earth orientation at T-zero; checked by building the
 * mission's files with them, as the publisher would, which throws what the
 * library refuses. Returns what `finishRun` stores.
 */
async function storeOf({
  mission,
  tables,
  header,
  fromFile,
  lifecycleOverride,
  fetched,
  requestCount,
}: {
  mission: RefreshedMission;
  tables: readonly HorizonsVectorTable[];
  header: SolutionHeader;
  fromFile: TrackedPositions;
  lifecycleOverride: LifecycleOverride | undefined;
  fetched: readonly { request: RequestName; at: number }[];
  requestCount: number;
}) {
  const nowMs = Date.now();
  const tracked = trackedPositionsFromTables(tables, {
    missionId: fromFile.missionId,
    vehicleId: fromFile.vehicleId,
    orientationAtTZero: fromFile.orientationAtTZero,
    tZeroMs: fromFile.orientationAtTZero.instantMs,
    toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
  });
  const { lastMeasurementMs } = tracked;
  const first = tracked.states[0];
  const last = tracked.states.at(-1);
  if (
    lastMeasurementMs === undefined ||
    first === undefined ||
    last === undefined
  ) {
    throw new Error("The tables give no last measurement or no state.");
  }
  const text = trackedText(lastMeasurementMs, tracked.states);
  const read = fromDataFolder(mission.missionId, {
    text,
    positions: () => tracked,
  });
  if (read === null)
    throw new Error(`data/missions/ has no record of ${mission.missionId}.`);
  publishMission(
    {
      ...read.input,
      ...(lifecycleOverride === undefined ? {} : { lifecycleOverride }),
    },
    { publishedAtMs: nowMs, revisions: FIRST_REVISIONS },
  );
  return {
    positions: tracked,
    stored: {
      digest: await sha256Hex(encoder.encode(text)),
      ...header,
      lastMeasurementMs,
      firstStateMs: first.instantMs,
      endMs: last.instantMs,
      stateCount: tracked.states.length,
      fetched: [...fetched],
      fetchedAtMs: Math.max(...fetched.map(({ at }) => at)),
      requestCount,
      storedAt: nowMs,
      statesId: null,
    },
    states: encodeStates(tracked.states),
  };
}

/**
 * The payload's positions in use where the run stored none: the job's
 * stored solution where it is the one in use, with the file's mission,
 * payload and Earth orientation, as the publisher builds it; otherwise
 * the data folder's file's.
 */
async function trackedInUse(
  ctx: ActionCtx,
  inUse:
    | { from: "dataFile" }
    | {
        from: "stored";
        solution: { digest: string; lastMeasurementMs: number };
      },
  fromFile: TrackedPositions,
): Promise<TrackedPositions> {
  if (inUse.from === "dataFile") return fromFile;
  const { digest, lastMeasurementMs } = inUse.solution;
  const bytes = await ctx.runQuery(internal.horizonsRecords.storedStates, {
    missionId: fromFile.missionId,
    digest,
  });
  if (bytes === null) {
    throw new Error(
      `the stored states of ${fromFile.missionId}, digest ${digest}, are missing`,
    );
  }
  return {
    missionId: fromFile.missionId,
    vehicleId: fromFile.vehicleId,
    orientationAtTZero: fromFile.orientationAtTZero,
    lastMeasurementMs,
    states: decodeStates(bytes),
  };
}

/**
 * The Moon's states the job stored, where they are the ones in use, fetched
 * after the data folder's file; undefined where their states are missing,
 * and the whole table is then asked for again.
 */
async function storedMoonStates(
  ctx: ActionCtx,
  missionId: string,
  fileFetchedAtMs: number,
): Promise<HorizonsState[] | undefined> {
  const stored = await ctx.runQuery(internal.horizonsRecords.storedMoonInUse, {
    missionId,
    fileFetchedAtMs,
  });
  return stored?.states == null ? undefined : decodeStates(stored.states);
}

/**
 * The Moon's positions to store: every state of the table, as the data
 * folder's file holds them, with the file's mission and Earth orientation
 * at T-zero; checked by building the mission's files with them, and with
 * the payload's positions the publisher will use with them, as it would,
 * which throws what the library refuses.
 */
async function moonStoreOf({
  mission,
  table,
  fromFile,
  tracked,
  lifecycleOverride,
  fetchedAtMs,
}: {
  mission: RefreshedMission;
  table: HorizonsVectorTable;
  fromFile: BodyPositions;
  tracked: TrackedPositions;
  lifecycleOverride: LifecycleOverride | undefined;
  fetchedAtMs: number;
}) {
  const nowMs = Date.now();
  const positions = bodyPositionsFromTable(table, {
    missionId: fromFile.missionId,
    bodyId: fromFile.bodyId,
    orientationAtTZero: fromFile.orientationAtTZero,
    tZeroMs: fromFile.orientationAtTZero.instantMs,
  });
  const text = moonText(positions.states);
  const read = fromDataFolder(
    mission.missionId,
    { text: "", positions: () => tracked },
    { text, positions: () => positions },
  );
  if (read === null)
    throw new Error(`data/missions/ has no record of ${mission.missionId}.`);
  publishMission(
    {
      ...read.input,
      ...(lifecycleOverride === undefined ? {} : { lifecycleOverride }),
    },
    { publishedAtMs: nowMs, revisions: FIRST_REVISIONS },
  );
  const first = positions.states[0];
  const last = positions.states.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("The Moon's table gives no state.");
  }
  return {
    stored: {
      digest: await sha256Hex(encoder.encode(text)),
      firstStateMs: first.instantMs,
      endMs: last.instantMs,
      stateCount: positions.states.length,
      fetchedAtMs,
      storedAt: nowMs,
      statesId: null,
    },
    states: encodeStates(positions.states),
  };
}

export const refreshTrackedPositions = internalAction({
  args: {},
  returns: v.union(
    v.object({ fetched: v.literal(false), reason: v.string() }),
    v.object({
      fetched: v.literal(true),
      result: v.string(),
      requests: v.number(),
      stopped: v.boolean(),
      stored: v.boolean(),
      moonStored: v.boolean(),
      publishAsked: v.boolean(),
      summary: v.string(),
    }),
  ),
  handler: (ctx): Promise<JobResult> => runJob(ctx),
});
