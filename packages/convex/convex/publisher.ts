/**
 * The publisher.
 *
 *   pnpm exec convex run publisher:publishNow '{"missionId": "roman"}'
 *   pnpm exec convex run publisher:dryRun '{"missionId": "roman"}'
 *   pnpm exec convex run publisher:published '{"missionId": "roman"}'
 *   pnpm exec convex run publisher:dueForRemoval '{}'
 *
 * A publish makes a mission's files with the flight-model library's
 * `publishMission`, and writes those that changed to R2, in the library's
 * order, the trajectory file, then the mission file, then the status
 * file, and then the mission list, each through the R2 client
 * (cloudflareTarget.ts), which purges its address: every copy Cloudflare
 * keeps of it, the one for requests with no `Origin` and the one for each
 * site in `SITE_ORIGINS`. It numbers revisions from what the store says
 * was published before, and from nothing else (src/publisher/revisions.ts),
 * and records every step as it goes (publisherRecords.ts), so that a
 * publish that stops between any two steps is repaired by the next.
 *
 * A mission is published from its hand-written record in the data
 * folder, which takes precedence, or else from the record the generation
 * job keeps of it (generationRecords:record), whose status file the status
 * composer gives (src/status-composer/), and whose trajectory file and
 * mission file the library builds from the record once for each record
 * and revisions; or else from its history record, imported by hand
 * (historyRecords.ts), built as a hand-written record is.
 *
 * `publishNow` publishes one mission now, by hand. The scheduled
 * publisher (publisherSchedule.ts) publishes with the same
 * `publishMissionUnder`, under its own lease.
 *
 * `dryRun` makes a mission's files several times and writes nothing.
 *
 * The maintainer's settings entry of a mission, to keep it Active or to end
 * it, is read from the table of mission settings (missionSettings.ts) at
 * each publish, so a change of it reaches the files at the next publish.
 */
import { v } from "convex/values";
import {
  crossFileInconsistencies,
  FIRST_REVISIONS,
  readLaunchDesignator,
  liveWindowEndMissionClockSeconds,
  MISSION_LIST_PATH,
  missionListEntry,
  parseMissionFile,
  parseStatusFile,
  parseTrajectoryFile,
  publishMission,
  readSettings,
  serializeMissionList,
  type FileInconsistency,
  type LifecycleOverride,
  type MissionListEntry,
  type PublishedMission,
  type Revisions,
} from "@open-launch-tracker/flight-model";
import {
  isLoopbackOrigin,
  purgedCopies,
  readCloudflareSettings,
  type PublishedFileKind,
} from "../src/cloudflare";
import { interpretTiming } from "../src/live-timing";
import {
  bucketKey,
  decideRevisions,
  fencedUntil,
  fromDataFolder,
  LATE_COMMIT_MS,
  lifecycleOverrideOf,
  listedSha256,
  mayHaveCommitted,
  missionIdsOfDataFolder,
  possiblyInBucket,
  PUBLISH_REQUESTS_UNTIL_MS,
  PURGE_RETRY_SPACING_MS,
  PURGE_TRIES,
  revisionsToTry,
  sameListEntry,
  SETTINGS_FILE,
  startingPoint,
  statusToResend,
  vehicleDigests,
  WRITE_RETRY_SPACING_MS,
  WRITE_TRIES,
  writeDecision,
  type FileContent,
  type FromDataFolder,
  type PublisherCondition,
  type StatusNames,
  type StoredFile,
  type VehicleDigest,
} from "../src/publisher";
import { composerConditions } from "../src/publisher/composer-alerts";
import {
  launchReportOf,
  withLaunchReport,
} from "../src/publisher/launch-report";
import {
  fromGeneratedRecord,
  handWrittenRecord,
  moonOfDataFolder,
  trackedSolutionOfDataFolder,
  withOwnMeasuredOrbit,
  withOwnPostDeploymentOrbit,
  type BodyInstead,
  type OrbitCorrectionOutcome,
  type TrackedInstead,
} from "../src/publisher/data-folder";
import { FIRST_ASK_AFTER_T_ZERO_MS } from "../src/celestrak/requests";
import {
  decodeStates,
  headerKey,
  moonText,
  solutionInUse,
  trackedText,
} from "../src/horizons/refresh";
import { refreshedMission } from "../src/horizons/requests";
import {
  differsBeyondSources,
  handWrittenNextCheck,
  liveWindow,
  reportedTimeStarts,
} from "../src/publisher/schedule";
import type { LiveWindow } from "../src/publisher/schedule-values";
import {
  composeStatus,
  type ComposerAnswer,
  type GeneratedRecordAnswer,
} from "../src/status-composer";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalQuery,
  type ActionCtx,
} from "./_generated/server";
import { withoutSettingValues } from "./cloudflareProbe";
import {
  publishFile,
  purgeAddress,
  type CopyNotPurged,
  type PublishOutcome,
  type RequestFailure,
} from "./cloudflareTarget";
import { sha256Hex } from "./fetchAnswer";
import {
  CountdownReader,
  generatedInputs,
  type GeneratedInputs,
} from "./publisherInputs";

type Env = Readonly<Record<string, string | undefined>>;

const encoder = new TextEncoder();
const sha256OfText = (text: string) => sha256Hex(encoder.encode(text));
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The maintainer's settings entry a publish uses, and the change it is. */
interface SettingsUsed {
  /** The mission's latest change in the table, or `null` if it has none. */
  changeId: Id<"missionSettingsChanges"> | null;
  lifecycleOverride: LifecycleOverride | undefined;
}

/** A mission the table of mission settings was never seeded with. */
export class NotSeeded extends Error {}

/**
 * The one place a publish asks for the maintainer's settings entry of a
 * mission: to keep it Active, or to end it. It is the mission's latest
 * change in the table of mission settings; a mission with none is left to
 * the lifecycle rule alone, as one with no entry in the settings file is,
 * and so is one whose latest change is a clear. Throws `NotSeeded` for a
 * mission the table has never had a change for while data/settings.json,
 * as pushed with the functions, has an entry for it: the table was not
 * seeded, and publishing would drop its seeded entry.
 */
export async function settingsEntry(
  ctx: ActionCtx,
  missionId: string,
): Promise<SettingsUsed> {
  const latest = await ctx.runQuery(internal.missionSettings.current, {
    missionId,
  });
  if (latest !== null) {
    return {
      changeId: latest.changeId,
      lifecycleOverride: lifecycleOverrideOf(latest.lifecycle),
    };
  }
  if (readSettings(SETTINGS_FILE).has(missionId)) {
    throw new NotSeeded(
      `The table of mission settings has never had an entry for ${missionId}, but data/settings.json, as pushed with the functions, has one, so ${missionId} is not published without it: seed the table first, with missionSettings:seedFromFile`,
    );
  }
  return { changeId: null, lifecycleOverride: undefined };
}

/**
 * The Horizons job's Tracked positions of a hand-written mission, where
 * they are the solution in use (`solutionInUse`): stored by the job, and
 * fetched after the data folder's file was. For a mission the job does not
 * refresh it reads nothing; for one it does, the mission's one small
 * document (`horizonsRecords:storedSolution`), and the states only when
 * the stored solution is used, about 19 KB for Roman. `undefined` means the
 * data folder's file. Throws for stored states that are missing or do not
 * have their digest.
 */
async function horizonsPositions(
  ctx: ActionCtx,
  missionId: string,
): Promise<TrackedInstead | undefined> {
  if (refreshedMission(missionId) === undefined) return undefined;
  const dataFile = trackedSolutionOfDataFolder(missionId);
  if (dataFile === null) return undefined;
  const stored = await ctx.runQuery(internal.horizonsRecords.storedSolution, {
    missionId,
  });
  const inUse = solutionInUse(
    {
      headerKey: headerKey(dataFile.header),
      endMs: dataFile.endMs,
      fetchedAtMs: dataFile.fetchedAtMs,
    },
    stored === null ? null : { ...stored, headerKey: headerKey(stored) },
  );
  if (inUse.from === "dataFile") return undefined;
  const { digest, lastMeasurementMs } = inUse.solution;
  const bytes = await ctx.runQuery(internal.horizonsRecords.storedStates, {
    missionId,
    digest,
  });
  if (bytes === null) {
    throw new Error(
      `the Horizons job's stored states of ${missionId}, digest ${digest}, are missing`,
    );
  }
  const states = decodeStates(bytes);
  const text = trackedText(lastMeasurementMs, states);
  if ((await sha256OfText(text)) !== digest) {
    throw new Error(
      `the Horizons job's stored states of ${missionId} do not have their digest, ${digest}`,
    );
  }
  return {
    text,
    positions: ({ missionId: id, vehicleId, orientationAtTZero }) => ({
      missionId: id,
      vehicleId,
      orientationAtTZero,
      lastMeasurementMs,
      states,
    }),
  };
}

/**
 * The Horizons job's positions of the Moon over a mission it refreshes,
 * where they were fetched after the data folder's file of them, read in
 * one query (`horizonsRecords:storedMoonInUse`) with their states, which
 * it reads only then. `undefined`
 * means the data folder's file. Throws for stored states that are missing
 * or do not have their digest.
 */
async function horizonsMoon(
  ctx: ActionCtx,
  missionId: string,
): Promise<BodyInstead | undefined> {
  if (refreshedMission(missionId) === undefined) return undefined;
  const file = moonOfDataFolder(missionId);
  if (file === null) return undefined;
  const stored = await ctx.runQuery(internal.horizonsRecords.storedMoonInUse, {
    missionId,
    fileFetchedAtMs: file.fetchedAtMs,
  });
  if (stored === null) return undefined;
  const bytes = stored.states;
  if (bytes === null) {
    throw new Error(
      `the Horizons job's stored states of the Moon over ${missionId}, digest ${stored.digest}, are missing`,
    );
  }
  const states = decodeStates(bytes);
  const text = moonText(states);
  if ((await sha256OfText(text)) !== stored.digest) {
    throw new Error(
      `the Horizons job's stored states of the Moon over ${missionId} do not have their digest, ${stored.digest}`,
    );
  }
  return {
    text,
    positions: ({ missionId: id, bodyId, orientationAtTZero }) => ({
      missionId: id,
      bodyId,
      orientationAtTZero,
      states,
    }),
  };
}

/** What the data folder gives the library, with the maintainer's settings entry. */
function withSettings(
  read: FromDataFolder,
  lifecycleOverride: LifecycleOverride | undefined,
): FromDataFolder {
  return lifecycleOverride === undefined
    ? read
    : { ...read, input: { ...read.input, lifecycleOverride } };
}

/**
 * The mission's read, with its second stage's target orbit corrected from
 * its own payloads' measured orbit where the CelesTrak job keeps one
 * (`celestrakRecords:ownMeasuredOrbit`, `withOwnMeasuredOrbit`), and what
 * became of it in the report. A hand-written record opts in by giving its
 * launch designator (`designator`), as sl-10-42's does and Starship Flight
 * 15's does not; one that gives none reads nothing here. A generated record
 * is looked up by its link, pad and T-zero (`designator` `null`). Nothing
 * is read sooner than 72 hours after T-zero, before which the job asks
 * nothing (`FIRST_ASK_AFTER_T_ZERO_MS`), so a mission in its live window
 * costs no read.
 */
async function withOwnOrbit(
  ctx: ActionCtx,
  missionId: string,
  read: FromDataFolder,
  record: unknown,
  designator: string | null,
  publishedAtMs: number,
  report: PublishReport,
): Promise<FromDataFolder> {
  const { plan } = read.input;
  if (publishedAtMs < plan.tZeroMs + FIRST_ASK_AFTER_T_ZERO_MS) return read;
  const own = await ctx.runQuery(internal.celestrakRecords.ownMeasuredOrbit, {
    missionId,
    designator,
    padSiteId: plan.launchSite.id,
    tZeroMs: plan.tZeroMs,
  });
  if (own === null) return read;
  const corrected = withOwnMeasuredOrbit(
    missionId,
    read,
    record,
    own,
    publishedAtMs,
  );
  report.orbitCorrection = corrected.outcome;
  return corrected.read;
}

/** The places a test can stop a publish at, as if its action had died there. */
const FILE_KINDS: readonly PublishedFileKind[] = [
  "trajectoryFile",
  "missionFile",
  "statusFile",
  "missionList",
];
export const STOP_POINTS: readonly string[] = [
  "begun",
  ...FILE_KINDS.flatMap((kind) => [
    `${kind}:writeBegun`,
    `${kind}:sent`,
    `${kind}:recorded`,
    // Between storing the mission's entry and beginning the list's write.
    ...(kind === "missionList" ? ["missionList:entriesStored"] : []),
  ]),
  "beforeFinish",
];

/** What became of one file in a publish. */
export interface FileReport {
  path: string;
  kind: PublishedFileKind;
  revision: number | null;
  sha256: string;
  bytes: number;
  action:
    | "written"
    | "unchanged"
    | "notWritten"
    | "unconfirmed"
    | "refused"
    | "notReached";
  /** For a file written: whether Cloudflare took the purge of its address. */
  purged: boolean | null;
}

export interface PublishReport {
  missionId: string;
  /** Where the mission's record comes from: data/missions/, the generation job, or the history records imported by hand. */
  record: "handWritten" | "generated" | "history" | null;
  /** This publish's id, as the lease and every record it made name it; `null` if it never took the lease. */
  runId: string | null;
  outcome:
    | "published"
    | "unchanged"
    | "off"
    | "noRecord"
    | "busy"
    | "refused"
    | "notWritten"
    | "stopped"
    | "failed";
  reason: string | null;
  /** The instant of publishing, which decides the lifecycle state. */
  publishedAtMs: number | null;
  lifecycleState: string | null;
  revisions: Revisions | null;
  files: FileReport[];
  /**
   * Requests made: PUTs to R2, and purge requests sent to Cloudflare, one
   * for each copy of each address purged (`purgedCopies`).
   */
  requests: { writes: number; purges: number };
  /** What the publish found wrong, as its alerts say it. */
  found: PublisherCondition[];
  /** Vehicles published only to their separation, and rocket vehicles with no trajectory. */
  unfinished: string[];
  withoutTrajectory: string[];
  /**
   * Until when a request of this publish that got no answer, or a server
   * error, may still commit at R2 (the fence, `LATE_COMMIT_MS`): until
   * then each publish of the mission writes that path again. `null` when
   * every request got an answer.
   */
  guardedUntil: number | null;
  /** A generated mission's: the composer's answer, refusal or status, with its account. */
  composed: ComposerAnswer | null;
  /**
   * Where the mission's own payloads' measured orbit was found, at a
   * publish at least 72 hours after T-zero: whether its second stage's
   * target orbit was corrected from it, and why not where it was not
   * (`withOwnMeasuredOrbit`). `null` where none was looked for or found.
   */
  orbitCorrection: OrbitCorrectionOutcome | null;
}

class Stopped extends Error {
  constructor(readonly at: string) {
    super(`stopped at ${at}`);
  }
}
class Refused extends Error {}

/** A file to write, as built. */
interface FileToWrite {
  path: string;
  kind: PublishedFileKind;
  missionId: string | null;
  text: string;
  content: FileContent;
  vehicleDigests: VehicleDigest[] | null;
  /** A trajectory file's: the SHA-256 of the data it was built from. */
  dataSha256?: string;
  stored: StoredFile | null;
}

/** How a publish is held: the lease's run id, and until when it may send requests. */
export interface Hold {
  runId: string;
  /** No request starts at or after this instant, so the lease outlives every one. */
  requestsUntil: number;
  stopAfter?: string;
  /** The requests one purge of an address sends: one for each copy. */
  requestsPerPurge: number;
}

/** A write R2 took, as `beginWrite` and `recordWrite` recorded it. */
export interface LandedWrite {
  path: string;
  kind: PublishedFileKind;
  content: FileContent;
  begunAt: number;
  at: number;
  purged: boolean;
  answeredAll: boolean;
}

/** One publish of one mission, from its beginning to its end. */
class Publish {
  readonly found: PublisherCondition[] = [];
  readonly files: FileReport[] = [];
  readonly requests = { writes: 0, purges: 0 };
  /** Until when a request that got no answer may still commit, if any did. */
  guardedUntil: number | null = null;
  /** Each write R2 took, with what was recorded of it, for a link to keep its copy of the store. */
  readonly landed: LandedWrite[] = [];

  constructor(
    private readonly ctx: ActionCtx,
    private readonly env: Env,
    private readonly hold: Hold,
    readonly missionId: string,
  ) {}

  get runId(): string {
    return this.hold.runId;
  }

  stopIf(point: string): void {
    if (this.hold.stopAfter === point) throw new Stopped(point);
  }

  /** Records the refusal, and returns it to be thrown. */
  refusal(message: string, extra: Partial<PublisherCondition> = {}): Refused {
    this.found.push({ kind: "publishRefused", message, ...extra });
    return new Refused(message);
  }

  /** No request is sent past `requestsUntil`, so the lease outlives it. */
  private mayStillRequest(): boolean {
    return Date.now() < this.hold.requestsUntil;
  }

  private failureText(failure: RequestFailure): string {
    return failure.kind === "status"
      ? `status ${String(failure.status)}${failure.errorCode === null ? "" : `, code ${String(failure.errorCode)}`}`
      : failure.reason;
  }

  /**
   * Purges every copy of the address of `path` until Cloudflare takes
   * them all, `tries` times at most, each try a whole purge of every copy
   * however many the try before had taken, and says whether it did.
   * `triedBefore` counts the purge `publishFile` already made, so that the
   * alert gives the number of purges in all.
   */
  async purge(path: string, tries: number, triedBefore = 0): Promise<boolean> {
    const outOfTime = () => {
      this.found.push({
        kind: "notPurged",
        message: `The purge of ${bucketKey(path)} was not asked for: the publish had run out of its time for requests. The file is written; the next publish of the mission purges it.`,
      });
      return false;
    };
    for (let attempt = 1; attempt <= tries; attempt++) {
      if (attempt > 1) await sleep(PURGE_RETRY_SPACING_MS);
      // Checked after the pause, so no request starts past the limit.
      if (!this.mayStillRequest()) return outOfTime();
      const outcome = withoutSettingValues(
        await purgeAddress(this.env, bucketKey(path)),
        this.env,
      );
      if (outcome.kind === "purged" || outcome.kind === "notPurged") {
        this.requests.purges += this.hold.requestsPerPurge;
      }
      if (outcome.kind === "purged") return true;
      if (attempt === tries) {
        this.found.push({
          kind: "notPurged",
          message: `Cloudflare did not take the purge of ${bucketKey(path)} after ${String(triedBefore + tries)} tries: ${outcome.kind === "notPurged" ? `at the last, ${this.copiesText(outcome.notTaken)}` : outcome.reason}. The file is written; the next publish of the mission purges every copy again.`,
        });
      }
    }
    return false;
  }

  /** Each copy a purge was not taken for, with why, as an alert names them. */
  private copiesText(notTaken: readonly CopyNotPurged[]): string {
    return notTaken
      .map(
        ({ origin, failure }) =>
          `the cached copy ${origin === null ? "with no Origin" : `for Origin ${origin}`} failed with ${this.failureText(failure)}`,
      )
      .join("; ");
  }

  /** Retries the purges an earlier publish could not make. */
  async owedPurges(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      const purged = await this.purge(path, 1);
      await this.ctx.runMutation(internal.publisherRecords.recordPurge, {
        runId: this.runId,
        path,
        purged,
      });
    }
  }

  /**
   * Writes one file, unless it is unchanged; says what became of it, and
   * whether it is now in the bucket as built.
   */
  async write(file: FileToWrite): Promise<boolean> {
    const report: FileReport = {
      path: file.path,
      kind: file.kind,
      revision: file.content.revision,
      sha256: file.content.sha256,
      bytes: file.content.bytes,
      action: "notReached",
      purged: null,
    };
    this.files.push(report);
    const decision = writeDecision(file.stored, file.kind, file.content.sha256);
    if (decision.kind === "unchanged") {
      report.action = "unchanged";
      // A mission list confirmed with these very bytes: the state it
      // gives each mission whose document does not record it is recorded
      // now, and its `listedSha256` on a list confirmed before it was kept.
      const { listedSha256: listedDigest, listedChanges = [] } = file.content;
      if (
        file.kind === "missionList" &&
        listedDigest !== undefined &&
        (listedChanges.length > 0 ||
          file.stored?.confirmed?.listedSha256 === undefined)
      ) {
        await this.ctx.runMutation(internal.publisherRecords.recordListed, {
          runId: this.runId,
          sha256: file.content.sha256,
          listedSha256: listedDigest,
          listedChanges,
        });
      }
      return true;
    }
    if (decision.kind === "refused") {
      report.action = "refused";
      throw this.refusal(`${this.missionId}: ${decision.reason}`);
    }
    const begunAt = Date.now();
    const begun = await this.ctx.runMutation(
      internal.publisherRecords.beginWrite,
      {
        runId: this.runId,
        path: file.path,
        kind: file.kind,
        missionId: file.missionId,
        content: file.content,
        vehicleDigests: file.vehicleDigests,
        ...(file.dataSha256 === undefined
          ? {}
          : { dataSha256: file.dataSha256 }),
        at: begunAt,
      },
    );
    const began = { ...begun, at: begunAt };
    if (!began.begun) {
      report.action = "refused";
      throw this.refusal(`${this.missionId}: ${began.reason}`);
    }
    this.stopIf(`${file.kind}:writeBegun`);

    const key = bucketKey(file.path);
    const createOnly = file.kind === "trajectoryFile";
    let earlierAttempt = began.earlierAttempt;
    let requests = 0;
    // Whether any request of this write got no answer, so that its bytes
    // may have landed whatever the later tries gave, and may still commit.
    let noAnswer = false;
    let outcome: PublishOutcome = {
      kind: "off",
      reason: `no request for ${key} was sent: the publish had run out of its time for requests`,
    };
    while (requests < WRITE_TRIES && this.mayStillRequest()) {
      if (requests > 0) {
        await sleep(WRITE_RETRY_SPACING_MS);
        // Checked again after the pause, so no request starts past the
        // limit.
        if (!this.mayStillRequest()) break;
      }
      outcome = withoutSettingValues(
        await publishFile(this.env, {
          key,
          kind: file.kind,
          text: file.text,
          ...(createOnly ? { createOnly } : {}),
        }),
        this.env,
      );
      requests++;
      this.requests.writes++;
      if (outcome.kind === "written" || outcome.kind === "writtenNotPurged") {
        this.requests.purges += this.hold.requestsPerPurge;
      }
      // No answer, or a server error, which is no proof that R2 did not
      // commit the bytes (`mayHaveCommitted`): retried, as R2 asks.
      const perhapsCommitted =
        outcome.kind === "writeUnconfirmed" ||
        (outcome.kind === "notWritten" &&
          mayHaveCommitted(outcome.failure.status));
      if (!perhapsCommitted) break;
      noAnswer = true;
      earlierAttempt = true;
    }
    this.stopIf(`${file.kind}:sent`);

    let result: "written" | "notWritten" | "unconfirmed" = "notWritten";
    let purged = false;
    switch (outcome.kind) {
      case "written":
        result = "written";
        purged = true;
        break;
      case "writtenNotPurged":
        result = "written";
        purged = await this.purge(file.path, PURGE_TRIES - 1, 1);
        break;
      case "alreadyThere":
        // A create-only write of these bytes may have landed before, as
        // after a write that got no answer: R2 has them, as the key, a
        // digest of the content, shows. Otherwise the object at the key is
        // none of this publisher's, and nothing is written over it, and
        // the write is recorded as not written, so that no later publish
        // takes this refusal for a request of its own that may have landed.
        if (earlierAttempt) {
          result = "written";
          purged = await this.purge(file.path, PURGE_TRIES);
        } else {
          this.found.push({
            kind: "notWritten",
            message: `${key} already holds an object this publisher never sent there, so nothing is written over it and the mission's files after it are not written.`,
          });
        }
        break;
      case "notWritten":
        this.found.push({
          kind: "notWritten",
          message: noAnswer
            ? `R2 did not confirm ${key} after ${String(requests)} tries, the last answered ${this.failureText(outcome.failure)}: it may or may not be written. The mission's files after it are not written; the next publish writes it again.`
            : `R2 did not take ${key}: ${this.failureText(outcome.failure)}. The mission's files after it are not written.`,
        });
        break;
      case "writeUnconfirmed":
        this.found.push({
          kind: "notWritten",
          message: `No answer from R2 for ${key} after ${String(requests)} tries (${outcome.reason}): it may or may not be written. The mission's files after it are not written; the next publish writes it again.`,
        });
        break;
      case "off":
      case "refused":
        this.found.push({
          kind: "notWritten",
          message: `${key} was not written: ${outcome.reason}`,
        });
        break;
    }
    // Not taken, but a request got no answer: the bytes may have landed.
    if (result !== "written" && noAnswer) result = "unconfirmed";
    const at = Date.now();
    await this.ctx.runMutation(internal.publisherRecords.recordWrite, {
      runId: this.runId,
      path: file.path,
      result,
      purged,
      answeredAll: !noAnswer,
      at,
    });
    if (noAnswer && !createOnly) {
      this.guardedUntil = Math.max(this.guardedUntil ?? 0, at + LATE_COMMIT_MS);
    }
    if (result === "written") {
      this.landed.push({
        path: file.path,
        kind: file.kind,
        content: file.content,
        begunAt: began.at,
        at,
        purged,
        answeredAll: !noAnswer,
      });
    }
    report.action = result === "written" ? "written" : result;
    report.purged = result === "written" ? purged : null;
    this.stopIf(`${file.kind}:recorded`);
    return result === "written";
  }
}

async function fileContent(
  text: string,
  revision: number | null,
  status: FileContent["status"],
): Promise<FileContent> {
  return {
    sha256: await sha256OfText(text),
    bytes: encoder.encode(text).byteLength,
    revision,
    status,
  };
}

const sameRevisions = (a: Revisions, b: Revisions) =>
  a.missionFile === b.missionFile &&
  a.trajectoryFile === b.trajectoryFile &&
  JSON.stringify(a.upgraded) === JSON.stringify(b.upgraded);

/** The mission list's order, as the library's `assembleMissionList` gives it. */
const byMissionId = (a: MissionListEntry, b: MissionListEntry) =>
  a.missionId < b.missionId ? -1 : a.missionId > b.missionId ? 1 : 0;

/** Every disagreement between the files, with each status file that may be in the bucket too. */
function inconsistencies(
  built: PublishedMission,
  previousStatusTexts: readonly string[],
  presentMs: number,
): FileInconsistency[] {
  const mission = parseMissionFile(built.files[1].text);
  const status = parseStatusFile(built.files[2].text);
  const trajectories = parseTrajectoryFile(built.files[0].text);
  const found = [
    ...crossFileInconsistencies({ mission, status, trajectories, presentMs }),
    ...previousStatusTexts.flatMap((text) =>
      crossFileInconsistencies({
        mission,
        status,
        trajectories,
        previousStatus: parseStatusFile(text),
        presentMs,
      }),
    ),
  ];
  const seen = new Set<string>();
  return found.filter(({ path, message }) => {
    const key = `${path} ${message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What a publish of one mission begins from, as `begin` and `beginMission` return it. */
export interface Began {
  stored: {
    missionFile: StoredFile | null;
    statusFile: StoredFile | null;
    trajectoryFiles: StoredFile[];
    missionList: StoredFile | null;
  };
  owedPurges: string[];
  /** The mission's entry in the mission list as stored; `null` for none. */
  listEntry?: MissionListEntry | null;
  /**
   * The lifecycle state the mission list R2 last confirmed gives the
   * mission, when the publish began (`confirmedListing`); `null` or absent
   * for no entry, or where the store does not know.
   */
  listedState?: MissionListEntry["lifecycleState"] | null;
  /**
   * The SHA-256 of the confirmed mission list `listedState` was read
   * against; `null` for none.
   */
  listedIn?: string | null;
}

/**
 * The files of a generated mission are built from its record once for
 * each record and revisions, and kept here between the ticks of a link of
 * the chain, so that only the status file is made at each tick.
 */
export class BuildCache {
  private plain: {
    sha256: string;
    json: unknown;
    read: FromDataFolder;
  } | null = null;
  private read: { key: string; read: FromDataFolder } | null = null;
  private builtFor: FromDataFolder | null = null;
  private readonly built = new Map<string, PublishedMission>();
  /** How many times the library built the mission's files, for the tests and the report. */
  builds = 0;

  /**
   * The record read, and, where `correct` is given, corrected from the
   * mission's own measured orbit, once for each record and correction
   * (`correct.key`, the correction's data). The record as read is kept
   * apart, so that reading it for its plan does not drop the builds.
   */
  readOf(
    missionId: string,
    record: { sha256: string; text: string },
    correct?: {
      key: string;
      apply: (read: FromDataFolder, json: unknown) => FromDataFolder;
    },
  ) {
    if (this.plain?.sha256 !== record.sha256) {
      const json: unknown = JSON.parse(record.text);
      this.plain = {
        sha256: record.sha256,
        json,
        read: fromGeneratedRecord(missionId, json),
      };
    }
    if (correct === undefined) return this.plain.read;
    const key = `${record.sha256}|${correct.key}`;
    if (this.read?.key !== key) {
      this.read = {
        key,
        read: correct.apply(this.plain.read, this.plain.json),
      };
    }
    return this.read.read;
  }

  build(read: FromDataFolder, revisions: Revisions, presentMs: number) {
    // Built for one read at a time: another record, or the record
    // corrected, drops the builds kept.
    if (this.builtFor !== read) {
      this.builtFor = read;
      this.built.clear();
    }
    const key = JSON.stringify(revisions);
    let built = this.built.get(key);
    if (built === undefined) {
      // The mission file and trajectory file depend on neither the
      // instant nor a settings entry; only their status is the instant's,
      // and the composer gives that.
      built = publishMission(read.input, {
        publishedAtMs: presentMs,
        revisions,
      });
      this.builds += 1;
      this.built.set(key, built);
    }
    return built;
  }
}

/**
 * A hand-written mission's files, kept by a link between ticks: built
 * from the same data and settings entry, they are the same bytes until the
 * next instant its status file can change by time alone
 * (`handWrittenNextCheck`), so that a mission in its live window is not
 * built at every tick, 1.4 to 2.1 seconds for Flight 15.
 */
export class HandBuildCache {
  private key: string | null = null;
  private validUntil = 0;
  private readonly built = new Map<string, PublishedMission>();
  /** How many times the library built the mission's files. */
  builds = 0;
  /**
   * The Launch Library 2 launch matched to the mission, `null` for none,
   * once looked up: the match is on a large document, so it is not read at
   * every tick.
   */
  matchedLaunch: { launchId: string | null } | undefined;

  use(key: string, atMs: number, until: () => number): void {
    if (this.key === key && atMs < this.validUntil) return;
    this.key = key;
    this.validUntil = until();
    this.built.clear();
  }

  get(revisions: Revisions): PublishedMission | undefined {
    return this.built.get(JSON.stringify(revisions));
  }

  set(revisions: Revisions, built: PublishedMission): void {
    this.builds += 1;
    this.built.set(JSON.stringify(revisions), built);
  }
}

/** A history record as the table of history records holds it (historyRecords.ts). */
export interface HistoryRecord {
  sha256: string;
  text: string;
}

/** Where a publish takes the mission's record from. */
export type MissionSource =
  | { kind: "handWritten"; cache?: HandBuildCache }
  | { kind: "history"; record: HistoryRecord }
  | {
      kind: "generated";
      inputs: GeneratedInputs;
      /** Whether the mission is in its live window, where every change is written. */
      live: boolean;
      cache: BuildCache;
    };

/** What one publish of one mission did, for its caller to finish. */
export interface MissionPublish {
  report: PublishReport;
  /** Every file of the mission in the bucket as built, purged. */
  clean: boolean;
  builtTrajectory?: BuiltTrajectory;
  /** The mission's live window by the T-zero of what was built; `null` for none known. */
  window: LiveWindow | null;
  /** The lifecycle state of the status file now confirmed in the bucket, if any. */
  confirmedLifecycle: string | null;
  /**
   * The mission's entry in the mission list, once the list in the bucket
   * is known to give it; `null` while a list built with it may not have
   * landed.
   */
  listEntry: MissionListEntry | null;
  /** Whether the mission list in the bucket is as built from the mission's stored entry. */
  listInBucket: boolean;
  /**
   * When the mission is next due a check outside its live window: a
   * hand-written mission's next instant of change, or the instant a
   * generated Active mission becomes Ended; `null` where not known.
   */
  nextCheckAt: number | null;
  /** Each write R2 took in this publish. */
  landed: LandedWrite[];
  /** Whether this publish only sent again a status file whose write was unsettled. */
  resent: boolean;
}

/** The trajectory file a publish built, for `finish` to record what it was built from. */
export interface BuiltTrajectory {
  path: string;
  dataSha256: string;
  vehicleDigests: VehicleDigest[];
}

/** The files built, before they are written, and what they were built from. */
interface Built {
  built: PublishedMission;
  dataSha256: string;
  digests: VehicleDigest[];
  revisions: Revisions;
  settingsChange: Id<"missionSettingsChanges"> | null;
  window: LiveWindow;
  /** When it is next due a check outside its live window (`MissionPublish.nextCheckAt`). */
  nextCheckAt: number | null;
}

/**
 * The files built under the revisions what may be in the bucket gives
 * (`revisionsToTry`), and built again where those must rise
 * (`decideRevisions`); the two trajectory files must be the same text, or
 * nothing is published.
 */
async function builtUnderRevisions(
  run: Publish,
  start: ReturnType<typeof startingPoint>,
  input: FromDataFolder["input"],
  dataSha256: string,
  build: (revisions: Revisions) => PublishedMission,
): Promise<{
  built: PublishedMission;
  digests: VehicleDigest[];
  revisions: Revisions;
}> {
  const tried = revisionsToTry(start);
  const first = build(tried);
  const digests = await vehicleDigests(
    first.files[0].text,
    sha256OfText,
    input,
  );
  const decided = decideRevisions(start, {
    missionFileSha256: await sha256OfText(first.files[1].text),
    trajectoryFilePath: first.files[0].path,
    vehicleDigests: digests,
    dataSha256,
  });
  const built = sameRevisions(decided.revisions, tried)
    ? first
    : build(decided.revisions);
  if (built.files[0].text !== first.files[0].text) {
    throw run.refusal(
      `Two builds of ${run.missionId} in one publish gave different trajectory files, so neither is published`,
    );
  }
  return { built, digests, revisions: decided.revisions };
}

/** A hand-written mission's files, from its record in the data folder and its settings entry. */
async function buildHandWritten(
  ctx: ActionCtx,
  run: Publish,
  start: ReturnType<typeof startingPoint>,
  publishedAtMs: number,
  cache: HandBuildCache | undefined,
  report: PublishReport,
): Promise<Built> {
  const { missionId } = run;
  let settingsUsed: SettingsUsed;
  try {
    settingsUsed = await settingsEntry(ctx, missionId);
  } catch (error) {
    throw run.refusal(
      error instanceof NotSeeded
        ? error.message
        : `The settings of ${missionId} cannot be read: ${messageOf(error)}`,
    );
  }
  let trackedInstead: TrackedInstead | undefined;
  try {
    trackedInstead = await horizonsPositions(ctx, missionId);
  } catch (error) {
    throw run.refusal(
      `The Tracked positions of ${missionId} the Horizons job stored cannot be read: ${messageOf(error)}`,
    );
  }
  let bodyInstead: BodyInstead | undefined;
  try {
    bodyInstead = await horizonsMoon(ctx, missionId);
  } catch (error) {
    throw run.refusal(
      `The Moon's positions over ${missionId} the Horizons job stored cannot be read: ${messageOf(error)}`,
    );
  }
  let fromRecord: FromDataFolder | null;
  try {
    fromRecord = fromDataFolder(missionId, trackedInstead, bodyInstead);
  } catch (error) {
    throw run.refusal(
      `The data folder's record of ${missionId} cannot be read: ${messageOf(error)}`,
    );
  }
  if (fromRecord === null)
    throw run.refusal(`data/missions/ has no record of ${missionId}`);
  const record = handWrittenRecord(missionId);
  let designator: string | undefined;
  try {
    designator = readLaunchDesignator(record)?.designator;
  } catch (error) {
    throw run.refusal(
      `The data folder's record of ${missionId} cannot be read: ${messageOf(error)}`,
    );
  }
  if (designator !== undefined) {
    fromRecord = await withOwnOrbit(
      ctx,
      missionId,
      fromRecord,
      record,
      designator,
      publishedAtMs,
      report,
    );
  }
  // Launch Library 2's report on how its vehicles ended, by the match the
  // generation job made for it (launchReports.ts).
  try {
    const matched = cache?.matchedLaunch ?? {
      launchId: await ctx.runQuery(internal.launchReports.matchedLaunch, {
        missionId,
      }),
    };
    if (cache !== undefined) cache.matchedLaunch = matched;
    if (matched.launchId !== null) {
      fromRecord = withLaunchReport(
        fromRecord,
        (await ctx.runQuery(internal.launchReports.launchReport, {
          launchId: matched.launchId,
        })) ?? undefined,
      );
    }
  } catch (error) {
    throw run.refusal(
      `Launch Library 2's launch matched to ${missionId} cannot be read: ${messageOf(error)}`,
    );
  }
  const read = withSettings(fromRecord, settingsUsed.lifecycleOverride);
  const { input } = read;
  const dataSha256 = await sha256OfText(read.data);
  const reportedTimes = reportedTimeStarts(input.display);
  cache?.use(
    JSON.stringify([
      dataSha256,
      settingsUsed.changeId,
      settingsUsed.lifecycleOverride ?? null,
    ]),
    publishedAtMs,
    () =>
      handWrittenNextCheck(
        input.plan,
        settingsUsed.lifecycleOverride,
        publishedAtMs,
        reportedTimes,
      ),
  );
  const build = (revisions: Revisions): PublishedMission => {
    try {
      const kept = cache?.get(revisions);
      if (kept !== undefined) return kept;
      const built = publishMission(input, { publishedAtMs, revisions });
      cache?.set(revisions, built);
      return built;
    } catch (error) {
      throw run.refusal(
        `The flight-model library refused to publish ${missionId}: ${messageOf(error)}`,
      );
    }
  };
  const { built, digests, revisions } = await builtUnderRevisions(
    run,
    start,
    input,
    dataSha256,
    build,
  );
  return {
    built,
    dataSha256,
    digests,
    revisions,
    settingsChange: settingsUsed.changeId,
    window: liveWindow(
      input.plan.tZeroMs,
      liveWindowEndMissionClockSeconds(input.plan),
    ),
    nextCheckAt: handWrittenNextCheck(
      input.plan,
      settingsUsed.lifecycleOverride,
      publishedAtMs,
      reportedTimes,
    ),
  };
}

/**
 * A history mission's files, from the record the history runner wrote,
 * as the table of history records holds it, composed as a hand-written
 * mission's are: the library's lifecycle rule from the record's own
 * T-zero, with the mission's settings entry where the table of mission
 * settings has one, and with its second stage's target orbit corrected
 * from its own payloads' measured orbit where the CelesTrak job keeps one,
 * looked up by its link, pad and T-zero as a generated mission's is. The
 * status composer is not asked. A history mission is published to stay
 * as it is, Ended, since nothing publishes it again by itself, so a build
 * that is not Ended at the instant of publishing is refused.
 */
async function buildHistory(
  ctx: ActionCtx,
  run: Publish,
  start: ReturnType<typeof startingPoint>,
  publishedAtMs: number,
  record: HistoryRecord,
  report: PublishReport,
): Promise<Built> {
  const { missionId } = run;
  let settingsUsed: SettingsUsed;
  try {
    settingsUsed = await settingsEntry(ctx, missionId);
  } catch (error) {
    throw run.refusal(
      error instanceof NotSeeded
        ? error.message
        : `The settings of ${missionId} cannot be read: ${messageOf(error)}`,
    );
  }
  const refusedRecord = (error: unknown) =>
    run.refusal(
      `The flight-model library refused the history record of ${missionId}: ${messageOf(error)}`,
      {
        signature: `${missionId}: the library refuses its history record ${record.sha256}`,
      },
    );
  let json: unknown;
  let fromRecord: FromDataFolder;
  try {
    json = JSON.parse(record.text);
    fromRecord = fromGeneratedRecord(missionId, json);
  } catch (error) {
    throw refusedRecord(error);
  }
  fromRecord = await withOwnOrbit(
    ctx,
    missionId,
    fromRecord,
    json,
    null,
    publishedAtMs,
    report,
  );
  const read = withSettings(fromRecord, settingsUsed.lifecycleOverride);
  const { input } = read;
  const dataSha256 = await sha256OfText(read.data);
  const { built, digests, revisions } = await builtUnderRevisions(
    run,
    start,
    input,
    dataSha256,
    (tried) => {
      try {
        return publishMission(input, { publishedAtMs, revisions: tried });
      } catch (error) {
        throw refusedRecord(error);
      }
    },
  );
  if (built.status.lifecycleState !== "Ended") {
    throw run.refusal(
      `${missionId} is ${built.status.lifecycleState} at ${new Date(publishedAtMs).toISOString()}, not Ended, so its history record is not published: nothing would publish it again as it changes. Publish it once it is Ended`,
    );
  }
  return {
    built,
    dataSha256,
    digests,
    revisions,
    settingsChange: settingsUsed.changeId,
    window: liveWindow(
      input.plan.tZeroMs,
      liveWindowEndMissionClockSeconds(input.plan),
    ),
    nextCheckAt: null,
  };
}

/**
 * A generated mission's files: its trajectory file and mission file built
 * by the library from the record the generation job keeps, once for each
 * record and revisions (`BuildCache`), and its status file the status
 * composer's, composed against every status file that may be in the
 * bucket. A refusal of the composer refuses the publish: the files in the
 * bucket stand.
 *
 * Outside its live window, and for a mission whose confirmed status file
 * says Ended, a status file that differs from the confirmed one only in
 * when its sources last answered is not written: the confirmed one stands
 * (`differsBeyondSources`).
 */
async function buildGenerated(
  ctx: ActionCtx,
  run: Publish,
  start: ReturnType<typeof startingPoint>,
  presentMs: number,
  source: Extract<MissionSource, { kind: "generated" }>,
  stored: Began["stored"],
  report: PublishReport,
): Promise<Built> {
  const { missionId } = run;
  const { generated, reads, sightings, settings } = source.inputs;
  const record = generated?.record ?? null;
  if (generated === null || record === null) {
    throw run.refusal(
      `The generation job keeps no record of ${missionId}, so it cannot be published`,
    );
  }
  let read: FromDataFolder;
  let first: PublishedMission;
  const tried = revisionsToTry(start);
  // The mission's own measured orbit, looked for by its link, pad and
  // T-zero, only from 72 hours after T-zero.
  let correct:
    | {
        key: string;
        apply: (read: FromDataFolder, json: unknown) => FromDataFolder;
      }
    | undefined;
  try {
    const plain = source.cache.readOf(missionId, record);
    const { plan } = plain.input;
    // A generated Starship's own orbit after deployment, SpaceX's figures
    // via CelesTrak once the in-flight upgrade has kept them, or the
    // official first sets that later replace them, laid in at publish time
    // over whatever was laid in before launch. The correction below is for
    // a second stage, which a Starship has not.
    if (plan.rocket === "Starship" && presentMs >= plan.tZeroMs) {
      const own = await ctx.runQuery(
        internal.celestrakRecords.ownPostDeploymentOrbit,
        { missionId, padSiteId: plan.launchSite.id, tZeroMs: plan.tZeroMs },
      );
      if (own !== null) {
        correct = {
          key: JSON.stringify(own),
          apply: (uncorrected, json) => {
            const laid = withOwnPostDeploymentOrbit(
              missionId,
              uncorrected,
              json,
              own,
              presentMs,
            );
            report.orbitCorrection = laid.outcome;
            return laid.read;
          },
        };
      }
    }
    if (
      correct === undefined &&
      plan.rocket !== "Starship" &&
      presentMs >= plan.tZeroMs + FIRST_ASK_AFTER_T_ZERO_MS
    ) {
      const own = await ctx.runQuery(
        internal.celestrakRecords.ownMeasuredOrbit,
        {
          missionId,
          designator: null,
          padSiteId: plan.launchSite.id,
          tZeroMs: plan.tZeroMs,
        },
      );
      if (own !== null) {
        correct = {
          key: JSON.stringify(own),
          apply: (uncorrected, json) => {
            const corrected = withOwnMeasuredOrbit(
              missionId,
              uncorrected,
              json,
              own,
              presentMs,
            );
            report.orbitCorrection = corrected.outcome;
            return corrected.read;
          },
        };
      }
    }
  } catch (error) {
    throw run.refusal(
      `The flight-model library refused the generated record of ${missionId}: ${messageOf(error)}`,
      {
        signature: `${missionId}: the library refuses its generated record ${record.sha256}`,
      },
    );
  }
  // Launch Library 2's report on how its vehicles ended, from the matched
  // launch, laid on after any correction of its orbit.
  const launchReport = launchReportOf(reads.launch?.launch);
  if (launchReport !== undefined) {
    const orbit = correct;
    correct = {
      key: JSON.stringify([orbit?.key ?? null, launchReport]),
      apply: (uncorrected, json) =>
        withLaunchReport(
          orbit === undefined ? uncorrected : orbit.apply(uncorrected, json),
          launchReport,
        ),
    };
  }
  try {
    read = source.cache.readOf(missionId, record, correct);
    first = source.cache.build(read, tried, presentMs);
  } catch (error) {
    throw run.refusal(
      `The flight-model library refused the generated record of ${missionId}: ${messageOf(error)}`,
      {
        signature: `${missionId}: the library refuses its generated record ${record.sha256}`,
      },
    );
  }
  const dataSha256 = await sha256OfText(read.data);
  const digests = await vehicleDigests(
    first.files[0].text,
    sha256OfText,
    read.input,
  );
  const decided = decideRevisions(start, {
    missionFileSha256: await sha256OfText(first.files[1].text),
    trajectoryFilePath: first.files[0].path,
    vehicleDigests: digests,
    dataSha256,
  });
  let built: PublishedMission;
  try {
    built = sameRevisions(decided.revisions, tried)
      ? first
      : source.cache.build(read, decided.revisions, presentMs);
  } catch (error) {
    throw run.refusal(
      `The flight-model library refused the generated record of ${missionId}: ${messageOf(error)}`,
    );
  }
  if (built.files[0].text !== first.files[0].text) {
    throw run.refusal(
      `Two builds of ${missionId} in one publish gave different trajectory files, so neither is published`,
    );
  }

  const timing = interpretTiming({
    presentMs,
    countdown: { stored: reads.countdown, sightings },
    launchLibrary2: reads.launch,
  });
  const previous = start.previousStatusTexts;
  const answers = (previous.length === 0 ? [null] : previous).map(
    (previousText) =>
      composeStatus({
        missionId,
        presentMs,
        generated: generated satisfies GeneratedRecordAnswer,
        timing,
        sourcesLastAnsweredMs: reads.sources,
        settings,
        previousText,
        revisions: decided.revisions,
        built: { read, mission: built },
      }),
  );
  const answer =
    answers.find(({ outcome }) => outcome === "refused") ?? answers[0];
  if (answer === undefined) throw new Error("no status was composed");
  report.composed = answer;
  const conditions = composerConditions(missionId, answer, source.live, {
    lastReadAtMs: reads.launch?.lastReadAtMs ?? null,
    presentMs,
  });
  if (answer.outcome === "refused") {
    const [refusal, ...notices] = conditions;
    run.found.push(...notices);
    throw run.refusal(refusal?.message ?? answer.message, refusal ?? {});
  }
  run.found.push(...conditions);

  let text = answer.text;
  const confirmed = stored.statusFile?.confirmed?.status?.text ?? null;
  if (
    confirmed !== null &&
    (!source.live || parseStatusFile(confirmed).lifecycleState === "Ended") &&
    !differsBeyondSources(confirmed, answer.text)
  ) {
    text = confirmed;
  }
  const status = parseStatusFile(text);
  return {
    built: {
      ...built,
      status,
      files: [
        built.files[0],
        built.files[1],
        { path: built.files[2].path, text },
      ],
    },
    dataSha256,
    digests,
    revisions: decided.revisions,
    settingsChange:
      settings?.changeId === undefined || settings.changeId === null
        ? null
        : (settings.changeId as Id<"missionSettingsChanges">),
    window: liveWindow(
      status.tZeroMs ?? read.input.plan.tZeroMs,
      built.liveWindowEndMissionClockSeconds,
    ),
    // An Active mission is checked again when the rule makes it Ended,
    // whether or not its window is still open then.
    nextCheckAt:
      answer.endsAtMs !== null && answer.endsAtMs > presentMs
        ? answer.endsAtMs
        : null,
  };
}

/**
 * The lifecycle state the confirmed mission list gives the mission:
 * `listedState`, while the list confirmed is the one it was read against
 * (`listedIn`). A link of the scheduled publisher keeps what `beginMission`
 * returned from tick to tick, and after a list write of this mission's own
 * that landed it moves the confirmed list (`afterCleanWrites`) and leaves
 * `listedState` as it was; that list was built with the mission's stored
 * entry, `listEntry`, which the publish returns only when the entry was
 * stored and the list landed. `null` for no entry, or not known.
 */
function listedStateOf(
  began: Began,
  list: StoredFile | null,
): MissionListEntry["lifecycleState"] | null {
  if ((list?.confirmed?.sha256 ?? null) === (began.listedIn ?? null)) {
    return began.listedState ?? null;
  }
  return began.listEntry?.lifecycleState ?? null;
}

/** Whether a mission list stored has R2's latest content, with what it lists, and nothing else that may be there, nothing owed. */
function listSettled(list: StoredFile | null, atMs: number): boolean {
  // A list confirmed before what it lists was recorded is written, and
  // so recorded, as `missionSettings` reads it.
  if (list?.confirmed == null || list.purgeOwed) return false;
  const { listed, listedSha256: listedDigest } = list.confirmed;
  if (listed === undefined && listedDigest === undefined) return false;
  // The latest write begun is the confirmed one: not one R2 refused, nor
  // one never answered.
  if (list.latest.sha256 !== list.confirmed.sha256) return false;
  const sha = list.confirmed.sha256;
  return (
    fencedUntil(list, atMs) === null &&
    possiblyInBucket(list).every((content) => content.sha256 === sha)
  );
}

/**
 * Whether the status file confirmed in the bucket records the settings
 * change a publish built it from, so that no publish need record it
 * (`listEntries`). A status file this publish wrote records it already;
 * one it found unchanged may have been built from another change, or
 * stored before changes were recorded.
 */
function settingsChangeRecorded(
  statusFile: StoredFile | null,
  settingsChange: Id<"missionSettingsChanges"> | null,
): boolean {
  return statusFile?.confirmed?.status?.settingsChange === settingsChange;
}

const sameEntry = (
  a: MissionListEntry | null | undefined,
  b: MissionListEntry,
) => a != null && sameListEntry(a, b);

/**
 * Publishes one mission's files under a lease its caller holds: retries
 * the purges owed, builds the files from `source`, checks them, writes
 * those that changed in the library's order, and then the mission list.
 * It does not finish: the caller raises the alerts with `finish` or
 * `finishMission`, from what this returns. Throws `Stopped` only for a
 * test's `stopAfter`.
 */
export async function publishMissionUnder(
  ctx: ActionCtx,
  env: Env,
  hold: Hold,
  missionId: string,
  began: Began,
  source: MissionSource,
  presentMs = Date.now(),
): Promise<MissionPublish> {
  const report: PublishReport = {
    ...emptyReport(missionId),
    record: source.kind,
    runId: hold.runId,
  };
  const run = new Publish(ctx, env, hold, missionId);
  const done = (outcome: PublishReport["outcome"], reason: string | null) => ({
    ...report,
    outcome,
    reason,
    files: run.files,
    requests: run.requests,
    found: run.found,
    guardedUntil: run.guardedUntil,
  });
  let clean = false;
  let builtTrajectory: BuiltTrajectory | undefined;
  let window: LiveWindow | null = null;
  let nextCheckAt: number | null = null;
  let listEntry: MissionListEntry | null = began.listEntry ?? null;
  let listInBucket = false;
  let statusInBucket = false;
  let resent = false;
  let statusLifecycle: string | null = null;
  let result: PublishReport;
  try {
    run.stopIf("begun");
    await run.owedPurges(began.owedPurges);

    // The files, built from the record with the revisions what may be in
    // the bucket gives, and built again if those must rise.
    const publishedAtMs = presentMs;
    report.publishedAtMs = publishedAtMs;
    const start = startingPoint(began.stored);
    const made =
      source.kind === "handWritten"
        ? await buildHandWritten(
            ctx,
            run,
            start,
            publishedAtMs,
            source.cache,
            report,
          )
        : source.kind === "history"
          ? await buildHistory(
              ctx,
              run,
              start,
              publishedAtMs,
              source.record,
              report,
            )
          : await buildGenerated(
              ctx,
              run,
              start,
              publishedAtMs,
              source,
              began.stored,
              report,
            );
    const { built, dataSha256, digests } = made;
    window = made.window;
    nextCheckAt = made.nextCheckAt;
    builtTrajectory = {
      path: built.files[0].path,
      dataSha256,
      vehicleDigests: digests,
    };
    report.revisions = made.revisions;
    report.lifecycleState = built.status.lifecycleState;
    report.unfinished = built.unfinished.map(({ vehicleId }) => vehicleId);
    report.withoutTrajectory = [...built.withoutTrajectory];

    const disagreements = inconsistencies(
      built,
      start.previousStatusTexts,
      publishedAtMs,
    );
    if (disagreements.length > 0) {
      throw run.refusal(
        `${missionId}'s files do not agree, so none is written: ${disagreements
          .slice(0, 5)
          .map(({ path, message }) => `${path} ${message}`)
          .join(
            "; ",
          )}${disagreements.length > 5 ? `; and ${String(disagreements.length - 5)} more` : ""}`,
      );
    }

    // The writes, in the library's order; the first that does not land
    // ends the sequence, so no file is ever named before it is there.
    const [trajectoryFile, missionFile, statusFile] = built.files;
    const status = parseStatusFile(statusFile.text);
    const names: StatusNames = {
      trajectoryFile:
        status.trajectoryFile === undefined
          ? null
          : {
              path: status.trajectoryFile.path,
              revision: status.trajectoryFile.revision,
              upgraded: status.trajectoryFile.upgraded.map((upgrade) => ({
                ...upgrade,
              })),
            },
      missionFileRevision: status.missionFileRevision,
    };
    const stored = began.stored;
    const sequence: FileToWrite[] = [
      {
        path: trajectoryFile.path,
        kind: "trajectoryFile",
        missionId,
        text: trajectoryFile.text,
        content: await fileContent(
          trajectoryFile.text,
          made.revisions.trajectoryFile,
          null,
        ),
        vehicleDigests: digests,
        dataSha256,
        stored:
          stored.trajectoryFiles.find(
            ({ path }) => path === trajectoryFile.path,
          ) ?? null,
      },
      {
        path: missionFile.path,
        kind: "missionFile",
        missionId,
        text: missionFile.text,
        content: await fileContent(
          missionFile.text,
          made.revisions.missionFile,
          null,
        ),
        vehicleDigests: null,
        stored: stored.missionFile,
      },
      {
        path: statusFile.path,
        kind: "statusFile",
        missionId,
        text: statusFile.text,
        content: await fileContent(statusFile.text, null, {
          names,
          text: statusFile.text,
          settingsChange: made.settingsChange,
        }),
        vehicleDigests: null,
        stored: stored.statusFile,
      },
    ];
    // A status file whose write is unsettled is sent again, alone, before
    // any newer one (`statusToResend`), so that a long run of writes R2
    // does not answer cannot fill the path's writes that may have landed.
    const resend = statusToResend(
      stored.statusFile,
      sequence[2]?.content.sha256 ?? "",
    );
    let inBucket = true;
    if (resend?.status != null) {
      resent = true;
      inBucket = await run.write({
        path: statusFile.path,
        kind: "statusFile",
        missionId,
        text: resend.status.text,
        content: resend,
        vehicleDigests: null,
        stored: stored.statusFile,
      });
      statusInBucket = inBucket;
      if (inBucket) {
        statusLifecycle = parseStatusFile(resend.status.text).lifecycleState;
      }
    }
    for (const file of resent ? [] : sequence) {
      if (!inBucket) {
        run.files.push({
          path: file.path,
          kind: file.kind,
          revision: file.content.revision,
          sha256: file.content.sha256,
          bytes: file.content.bytes,
          action: "notReached",
          purged: null,
        });
        continue;
      }
      inBucket = await run.write(file);
    }
    if (!resent) {
      statusInBucket = inBucket;
      if (inBucket) statusLifecycle = status.lifecycleState;
    }

    // The mission list, once the status file it copies is in the bucket.
    // A mission whose entry is the one stored, while the list in the bucket
    // is settled, needs neither: the list would be the same bytes. Unless
    // the status file confirmed in the bucket does not yet record the
    // settings change it was built from, which `listEntries` records, as
    // when the maintainer's change left its bytes as they were.
    //
    // `began.listEntry` is the entry only while the list in the bucket is
    // known to give it (`listPending`, set by `listEntries`, cleared by
    // `finish` once the list lands), and the list's latest write must be
    // its confirmed one, listing the mission in this state: so a list write
    // refused, or never sent, is never skipped over.
    const entry = missionListEntry(built);
    const skipList =
      sameEntry(began.listEntry, entry) &&
      listSettled(stored.missionList, Date.now()) &&
      listedStateOf(began, stored.missionList) === entry.lifecycleState &&
      settingsChangeRecorded(stored.statusFile, made.settingsChange);
    if (inBucket && !resent && skipList) {
      listInBucket = true;
    } else if (inBucket && !resent) {
      const statusContent = sequence[2]?.content;
      const listed = await ctx.runMutation(
        internal.publisherRecords.listEntries,
        {
          runId: hold.runId,
          missionId,
          entry: { ...entry },
          statusFileSha256: statusContent?.sha256 ?? "",
          settingsChange: made.settingsChange,
        },
      );
      // Until the list lands, no entry is known to be in it.
      if (listed.entryStored) listEntry = null;
      run.stopIf("missionList:entriesStored");
      const missions = listed.entries.toSorted(byMissionId);
      const text = serializeMissionList({ missions });
      inBucket = await run.write({
        path: MISSION_LIST_PATH,
        kind: "missionList",
        missionId: null,
        text,
        content: {
          ...(await fileContent(text, null, null)),
          listedSha256: await listedSha256(missions, sha256OfText),
          listedChanges: listed.listedChanges,
        },
        vehicleDigests: null,
        stored: listed.missionList,
      });
      if (inBucket && listed.entryStored) {
        listEntry = entry;
        listInBucket = true;
      }
    }
    // Clean: every file is in the bucket as built, purged. A purge not
    // taken leaves the files published, and the alert open. A notice of
    // the composer's is no fault of the publish.
    const faults = run.found.filter(({ kind }) => kind !== "statusNotice");
    clean = inBucket && !resent && faults.length === 0;
    const wrote = run.files.some(({ action }) => action === "written");
    result = done(
      inBucket ? (wrote ? "published" : "unchanged") : "notWritten",
      faults[0]?.message ??
        (resent && inBucket
          ? `${missionId}: the status file R2 had not confirmed was sent again, alone, before any newer one; the next publish writes the newer files`
          : null),
    );
    run.stopIf("beforeFinish");
  } catch (error) {
    if (error instanceof Stopped) throw error;
    if (error instanceof Refused) {
      result = done("refused", error.message);
    } else {
      run.found.push({
        kind: "notWritten",
        message: `The publish of ${missionId} failed: ${messageOf(error)}`,
      });
      result = done("failed", messageOf(error));
    }
  }
  return {
    report: result,
    clean,
    ...(builtTrajectory === undefined ? {} : { builtTrajectory }),
    window,
    confirmedLifecycle: statusInBucket
      ? statusLifecycle
      : began.stored.statusFile?.confirmed?.status?.text === undefined
        ? null
        : parseStatusFile(began.stored.statusFile.confirmed.status.text)
            .lifecycleState,
    listEntry,
    listInBucket,
    nextCheckAt,
    landed: run.landed,
    resent,
  };
}

function emptyReport(missionId: string): PublishReport {
  return {
    missionId,
    record: null,
    runId: null,
    outcome: "off",
    reason: null,
    publishedAtMs: null,
    lifecycleState: null,
    revisions: null,
    files: [],
    requests: { writes: 0, purges: 0 },
    found: [],
    unfinished: [],
    withoutTrajectory: [],
    guardedUntil: null,
    composed: null,
    orbitCorrection: null,
  };
}

/** The arguments `finish` and `finishMission` take, from what a publish did. */
export function finishArgsOf(published: MissionPublish, startedAt: number) {
  const { report } = published;
  return {
    runId: report.runId ?? "",
    missionId: report.missionId,
    startedAt,
    found: report.found,
    clean: published.clean,
    ...(published.builtTrajectory === undefined
      ? {}
      : { trajectoryFile: published.builtTrajectory }),
    listInBucket: published.listInBucket,
    outcome: report.outcome,
    at: Date.now(),
  };
}

/** Where `publishNow` takes a mission from. */
export type FoundSource =
  | { kind: "handWritten" }
  | { kind: "generated"; inputs: GeneratedInputs }
  | { kind: "history"; record: HistoryRecord };

/**
 * Where a mission is published from: the data folder, which takes
 * precedence, the generation job, or the table of history records, which
 * comes last, as a mission in either of the others is published by its own
 * path; or none of them.
 */
export async function sourceOf(
  ctx: ActionCtx,
  missionId: string,
  reader: CountdownReader,
): Promise<FoundSource | null> {
  if (missionIdsOfDataFolder().includes(missionId))
    return { kind: "handWritten" };
  const inputs = await generatedInputs(ctx, reader, missionId);
  if (
    inputs.generated?.record != null &&
    inputs.generated.latest.outcome !== "handWritten"
  ) {
    return { kind: "generated", inputs };
  }
  const history = await ctx.runQuery(internal.historyRecords.record, {
    missionId,
  });
  return history === null
    ? null
    : {
        kind: "history",
        record: { sha256: history.sha256, text: history.text },
      };
}

/**
 * Publishes the mission's files as they are now; see the module's
 * comment. `given` is where to take it from, where the caller has found
 * that already, as `historyRecords:publish` does; otherwise `sourceOf`
 * finds it. A history mission's publish is recorded on its document of
 * `historyMissions` once it has begun (`historyRecords:recordPublish`).
 */
export async function publishNowWith(
  ctx: ActionCtx,
  env: Env,
  missionId: string,
  stopAfter?: string,
  given?: FoundSource,
): Promise<PublishReport> {
  if (stopAfter !== undefined) {
    // Only against stand-ins on this machine: both of the client's
    // endpoints must be loopback origins, never the account's own.
    const read = readCloudflareSettings(env);
    if (
      !read.enabled ||
      !isLoopbackOrigin(read.settings.r2Endpoint) ||
      !isLoopbackOrigin(read.settings.apiOrigin)
    ) {
      throw new Error(
        "stopAfter is for the tests against stand-ins for R2 and Cloudflare's API, and is refused unless R2_ENDPOINT and CLOUDFLARE_API_BASE_URL are loopback addresses",
      );
    }
    if (!STOP_POINTS.includes(stopAfter)) {
      throw new Error(
        `stopAfter must be one of ${STOP_POINTS.join(", ")}, not "${stopAfter}"`,
      );
    }
  }
  const report = emptyReport(missionId);
  const settings = readCloudflareSettings(env);
  if (!settings.enabled) return { ...report, reason: settings.reason };
  const found =
    given ?? (await sourceOf(ctx, missionId, new CountdownReader(ctx)));
  if (found === null) {
    return {
      ...report,
      outcome: "noRecord",
      reason: `data/missions/ has no record of "${missionId}", the generation job keeps none, and the table of history records holds none; the missions data/missions/ has are ${missionIdsOfDataFolder().join(", ")}`,
    };
  }
  const source: MissionSource =
    found.kind === "generated"
      ? { ...found, live: true, cache: new BuildCache() }
      : found;

  const runId = crypto.randomUUID();
  const startedAt = Date.now();
  const began = await ctx.runMutation(internal.publisherRecords.begin, {
    runId,
    missionId,
    at: startedAt,
  });
  if (!began.began) {
    return {
      ...report,
      record: found.kind,
      outcome: "busy",
      reason:
        began.heldBy.holder === "schedule"
          ? `the scheduled publisher holds the lease, from ${new Date(began.heldBy.startedAt).toISOString()} until it hands it on, or ${new Date(began.heldBy.expiresAt).toISOString()} at the latest; it publishes the mission itself`
          : `a publish of "${began.heldBy.missionId}" began at ${new Date(began.heldBy.startedAt).toISOString()} and holds the publisher's lease until it finishes, or until ${new Date(began.heldBy.expiresAt).toISOString()} at the latest`,
    };
  }
  const hold: Hold = {
    runId,
    requestsUntil: startedAt + PUBLISH_REQUESTS_UNTIL_MS,
    ...(stopAfter === undefined ? {} : { stopAfter }),
    requestsPerPurge: purgedCopies(settings.settings).length,
  };
  let published: MissionPublish;
  try {
    published = await publishMissionUnder(
      ctx,
      env,
      hold,
      missionId,
      began,
      source,
    );
  } catch (error) {
    if (error instanceof Stopped) {
      return {
        ...report,
        record: found.kind,
        runId,
        outcome: "stopped",
        reason: error.message,
      };
    }
    throw error;
  }
  let result = published.report;
  try {
    await ctx.runMutation(
      internal.publisherRecords.finish,
      finishArgsOf(published, startedAt),
    );
  } catch (error) {
    // Such as a publish that outlived its lease, which another has taken:
    // what it did is still reported, but nothing it found was alerted.
    result = {
      ...result,
      outcome: "failed",
      reason: `The publish of ${missionId} did what its files say, but could not finish, so its alerts were not raised and its lease was not touched: ${messageOf(error)}${result.reason === null ? "" : `. Before that: ${result.reason}`}`,
    };
  }
  if (found.kind === "history") {
    await ctx.runMutation(internal.historyRecords.recordPublish, {
      missionId,
      sha256: found.record.sha256,
      outcome: result.outcome,
      reason: result.reason,
      at: Date.now(),
    });
  }
  return result;
}

/**
 * Publishes the mission's files now: from its record in the data folder,
 * or else from the record the generation job keeps, with the status
 * composer's status file, or else from its history record. Run by hand. `stopAfter` is for the tests: it
 * stops the publish at one of `STOP_POINTS`, as if its action had died
 * there, leaving the lease in place. It is refused unless `R2_ENDPOINT`
 * and `CLOUDFLARE_API_BASE_URL` are both loopback addresses, so only
 * against stand-ins.
 */
export const publishNow = internalAction({
  args: { missionId: v.string(), stopAfter: v.optional(v.string()) },
  handler: async (ctx, { missionId, stopAfter }): Promise<PublishReport> =>
    await publishNowWith(ctx, process.env, missionId, stopAfter),
});

/** The instant the bundling spike published at, so a dry run compares with its digests. */
const SPIKE_PUBLISHED_AT_MS = 1_794_700_000_000;

/**
 * Makes a mission's files `runs` times in Convex's default runtime and
 * writes nothing: no request, no mutation. Each run gives each file's
 * path, size and SHA-256, and the time it took, so that the cloud's bytes
 * can be compared with Node's, and its runs with each other. The files
 * are made as the site's build makes them, at the first revisions, at the
 * spike's instant unless another is given, and with the mission's entry in
 * data/settings.json, as pushed with the functions, as that build applies
 * it, so that they compare with the files it pins. With `settings`
 * `"table"`, they are made with the mission's entry in the table of
 * mission settings instead, as `publishNow` would make them, and with
 * `false`, with no entry.
 */
export const dryRun = internalAction({
  args: {
    missionId: v.string(),
    runs: v.optional(v.number()),
    publishedAtMs: v.optional(v.number()),
    settings: v.optional(
      v.union(v.literal(false), v.literal("file"), v.literal("table")),
    ),
  },
  handler: async (ctx, args) => {
    const runs = Math.min(Math.max(Math.trunc(args.runs ?? 5), 1), 20);
    const publishedAtMs = args.publishedAtMs ?? SPIKE_PUBLISHED_AT_MS;
    const settings = args.settings ?? "file";
    const fromRecord = fromDataFolder(args.missionId);
    if (fromRecord === null) {
      throw new Error(
        `data/missions/ has no record of "${args.missionId}"; the missions it has are ${missionIdsOfDataFolder().join(", ")}`,
      );
    }
    const lifecycleOverride =
      settings === false
        ? undefined
        : settings === "table"
          ? (await settingsEntry(ctx, args.missionId)).lifecycleOverride
          : readSettings(SETTINGS_FILE).get(args.missionId)?.lifecycle;
    const { input } = withSettings(fromRecord, lifecycleOverride);
    const made = [];
    for (let run = 0; run < runs; run++) {
      const began = Date.now();
      const published = publishMission(input, {
        publishedAtMs,
        revisions: FIRST_REVISIONS,
      });
      const ms = Date.now() - began;
      made.push({
        ms,
        files: await Promise.all(
          published.files.map(async ({ path, text }) => {
            const sha256 = await sha256OfText(text);
            return {
              path,
              bytes: encoder.encode(text).byteLength,
              sha256,
              sha256First16: sha256.slice(0, 16),
            };
          }),
        ),
      });
    }
    const [first] = made;
    return {
      missionId: args.missionId,
      publishedAtMs,
      settings,
      settingsEntry: input.lifecycleOverride?.kind ?? null,
      runs: made.length,
      msEach: made.map(({ ms }) => ms),
      allRunsAgree: made.every(
        ({ files }) =>
          JSON.stringify(files) === JSON.stringify(first?.files ?? []),
      ),
      files: first?.files ?? [],
      differingRuns: made
        .map(({ files }, index) => ({ index, files }))
        .filter(
          ({ files }) =>
            JSON.stringify(files) !== JSON.stringify(first?.files ?? []),
        ),
    };
  },
});

/** What the store says was published: one mission's files, or every file. */
export const published = internalQuery({
  args: { missionId: v.optional(v.string()) },
  handler: async (ctx, { missionId }) => {
    const docs =
      missionId === undefined
        ? await ctx.db.query("publishedFiles").take(1000)
        : await ctx.db
            .query("publishedFiles")
            .withIndex("by_mission_and_kind", (q) =>
              q.eq("missionId", missionId),
            )
            .collect();
    return docs.map((doc) => ({
      path: doc.path,
      kind: doc.kind,
      missionId: doc.missionId,
      latest: {
        revision: doc.latest.revision,
        sha256: doc.latest.sha256,
        bytes: doc.latest.bytes,
        state: doc.latest.state,
        begunAt: doc.latest.begunAt,
      },
      maybeLanded: doc.maybe.map(({ revision, sha256, begunAt }) => ({
        revision,
        sha256,
        begunAt,
      })),
      confirmed:
        doc.confirmed === null
          ? null
          : {
              revision: doc.confirmed.revision,
              sha256: doc.confirmed.sha256,
              bytes: doc.confirmed.bytes,
              writtenAt: doc.confirmed.writtenAt,
            },
      firstWrittenAt: doc.firstWrittenAt,
      purgeOwed: doc.purgeOwed,
      supersededAt: doc.supersededAt,
      removableFrom: doc.removableFrom,
    }));
  },
});

/**
 * The superseded trajectory files the retention rule now allows removing
 * from the bucket. Nothing removes them: the R2 client has no delete.
 */
export const dueForRemoval = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("publishedFiles")
      .withIndex("by_removable_from", (q) =>
        q.gte("removableFrom", 0).lte("removableFrom", now),
      )
      .take(1000);
    return due.map((doc) => ({
      key: bucketKey(doc.path),
      missionId: doc.missionId,
      revision: doc.latest.revision,
      supersededAt: doc.supersededAt,
      removableFrom: doc.removableFrom,
      inBucket:
        doc.confirmed !== null
          ? "yes"
          : doc.maybe.length > 0
            ? "perhaps"
            : "no",
    }));
  },
});
