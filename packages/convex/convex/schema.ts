import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  alertKindValidator,
  alertStateValidator,
  countdownEntryValidator,
  currentTrackerSampleValidator,
  missionDetailHeadValidator,
  missionListEntryValidator,
  pendingStoreValidator,
  spaceXFileValidator,
  timelineEntryValidator,
  trackerHeaderValidator,
  trackerSampleValidator,
  tryOutcomeValidator,
} from "../src/spacex/stored-values";
import {
  launchLibrary2LaunchValidator,
  launchLibrary2QueryValidator,
} from "../src/launch-library-2/stored-values";
import {
  gpQueryValidator,
  launchQueryStateValidator,
  measuredOrbitFields,
  starshipOrbitFields,
  officialElementSetValidator,
  skipValidator,
} from "../src/celestrak/stored-values";
import {
  confirmedWriteValidator,
  latestWriteValidator,
  lifecycleStateValidator,
  maybeWriteValidator,
  missionListEntryValidator as publishedListEntryValidator,
  publishedFileKindValidator,
  publisherConditionsValidator,
  vehicleDigestValidator,
} from "../src/publisher/stored-values";
import { publisherScheduleFields } from "../src/publisher/schedule-values";
import {
  sourceRecordFields,
  sourcesFileStateFields,
} from "../src/sources-file/stored-values";
import {
  keptRecordValidator,
  latestResultValidator,
  notConsideredValidator,
  runSummaryFields,
  triggerStateFields,
} from "../src/generation/stored-values";

const nullableNumber = v.union(v.number(), v.null());
const nullableString = v.union(v.string(), v.null());

/** The sources that can be stopped: SpaceX's website files, Launch Library 2, CelesTrak and NASA/JPL Horizons. */
export const sourceValidator = v.union(
  v.literal("spacex"),
  v.literal("launchLibrary2"),
  v.literal("celestrak"),
  v.literal("horizons"),
);

/** Who an alert is about: a source, the publisher, or the generation job. */
export const alertSourceValidator = v.union(
  v.literal("spacex"),
  v.literal("launchLibrary2"),
  v.literal("celestrak"),
  v.literal("horizons"),
  v.literal("publisher"),
  v.literal("generation"),
);

/** What one request of the Horizons job was for (src/horizons/requests.ts). */
const horizonsRequestValidator = v.union(
  v.literal("probe"),
  v.literal("minute"),
  v.literal("tenMinute"),
  v.literal("hourly"),
  v.literal("moon"),
);

/** The Horizons job's stored solution of a mission, without its states (`horizonsTrackedStates`). */
export const horizonsStoredValidator = v.object({
  /** The SHA-256 of the positions' text (`trackedText` in src/horizons/refresh.ts). */
  digest: v.string(),
  revised: v.string(),
  trajectoryStatement: v.string(),
  trajectoryFiles: v.array(
    v.object({ name: v.string(), startTdb: v.string(), endTdb: v.string() }),
  ),
  /** The last measurement the header states, 00:00 UTC of its day. */
  lastMeasurementMs: v.number(),
  firstStateMs: v.number(),
  endMs: v.number(),
  stateCount: v.number(),
  /** When each request of the run that fetched it was answered. */
  fetched: v.array(
    v.object({ request: horizonsRequestValidator, at: v.number() }),
  ),
  /** The latest of them, compared with the data folder's file (`solutionInUse`). */
  fetchedAtMs: v.number(),
  requestCount: v.number(),
  storedAt: v.number(),
  statesId: v.id("horizonsTrackedStates"),
});

/**
 * The Moon's positions over a mission that the Horizons job stored, without
 * their states (`horizonsMoonStates`): one table of the Moon, asked for
 * when the one in use no longer runs far enough past the mission's path.
 */
export const horizonsMoonValidator = v.object({
  /** The SHA-256 of the positions' text (`moonText` in src/horizons/refresh.ts). */
  digest: v.string(),
  firstStateMs: v.number(),
  endMs: v.number(),
  stateCount: v.number(),
  /** When the table was answered, compared with the data folder's file's. */
  fetchedAtMs: v.number(),
  storedAt: v.number(),
  statesId: v.id("horizonsMoonStates"),
});

/**
 * What the SpaceX jobs and the Launch Library 2 job store, and what the
 * publisher has published. Times are UTC milliseconds since the Unix
 * epoch. Every record is split so that no document, array or write can
 * exceed Convex's limits, whatever a reader accepts.
 */
export default defineSchema({
  /**
   * The state of each file: one document per file, and one per mission for
   * the mission detail (`link` is `null` for the other three).
   */
  spacexFileStates: defineTable({
    file: spaceXFileValidator,
    link: nullableString,
    /** When the planner last scheduled a read on the file's cadence. */
    lastScheduledAt: nullableNumber,
    /** When the newest recorded request was started. An older answer's outcome is stale, unless it is a refusal. */
    lastTriedAt: nullableNumber,
    /** When the newest recorded request that gave content was started. Older content is stale and stores nothing. */
    contentTriedAt: nullableNumber,
    /** What the newest recorded try gave. */
    lastOutcome: v.union(tryOutcomeValidator, v.null()),
    /** When an answer last read in full and its store completed. */
    lastGoodAt: nullableNumber,
    /** When the stored data was last fetched: an answer that was stored, or was the same as one that was. */
    storedFetchedAt: nullableNumber,
    /** The request whose content is the stored data, set when its store completed. */
    storedVersion: nullableNumber,
    /** The SHA-256 of the stored content, set only when a store of a file that read in full completed. */
    storedSha256: nullableString,
    /** A store begun and not yet finished; given up and alerted after 10 minutes. */
    pendingStore: v.union(pendingStoreValidator, v.null()),
    /**
     * Mission list and vehicle tracker: a store written in several steps
     * began at this try and has not completed, so the stored records may be
     * half old, half new. Cleared only when such a store completes.
     */
    batchInProgress: nullableNumber,
    /** When the stored data last changed. */
    storedChangedAt: nullableNumber,
    /** When an answer older than one already recorded last arrived. */
    lastStaleAt: nullableNumber,
    /** The SHA-256 of the newest content recorded, in hexadecimal. */
    lastAnswerSha256: nullableString,
    /**
     * When the newest request that read (`read` or `partlyRead`) was
     * started, for the source's soft-block count (`sourceSoftBlocks`).
     */
    lastReadTriedAt: v.optional(nullableNumber),
    /** Tries in a row with no usable answer, for the back-off. */
    consecutiveBadTries: v.number(),
    /** No read before this, as a `Retry-After` asked. */
    notBefore: nullableNumber,
    /** Open and recently closed conditions, and today's alert count. */
    alertState: alertStateValidator,
    /**
     * Mission detail only: what the cadence needs from the latest good
     * detail, kept here so the planner reads one small document per mission.
     */
    lastPlannedEventSeconds: nullableNumber,
    vehicleTrackerEnabled: v.union(v.boolean(), v.null()),
    /** Countdown file only: the T-zeros whose final reads are scheduled. */
    finalReadsScheduledFor: v.array(v.number()),
  })
    .index("by_file_and_link", ["file", "link"])
    .index("by_last_read_tried_at", ["lastReadTriedAt"]),

  /** The latest good mission list, one document per entry. */
  spacexMissionList: defineTable({
    link: v.string(),
    /** 0 for the first entry with this link, 1 for a second, and so on. */
    occurrence: v.number(),
    /** The entry's `correlationId`, copied here to be indexed. */
    correlationId: nullableString,
    entry: missionListEntryValidator,
    /** `false` once a list that read in full no longer has the entry. */
    listed: v.boolean(),
    /** When the request of the latest answer that had the entry was started. */
    lastListedIn: v.number(),
    firstSeenAt: v.number(),
    changedAt: v.number(),
  })
    .index("by_link_and_occurrence", ["link", "occurrence"])
    .index("by_correlation_id", ["correlationId"])
    .index("by_listed_and_last_listed_in", ["listed", "lastListedIn"]),

  /** The latest good mission detail of each mission, by its exact `link`, without its timelines. */
  spacexMissionDetails: defineTable({
    link: v.string(),
    head: missionDetailHeadValidator,
    /** SHA-256 of the whole detail as read, to tell a change without reading the chunks. */
    valueSha256: v.string(),
    firstSeenAt: v.number(),
    changedAt: v.number(),
  }).index("by_link", ["link"]),

  /** The timelines of the latest good mission details, 100 entries a document. */
  spacexMissionDetailTimelines: defineTable({
    link: v.string(),
    timeline: v.union(v.literal("preLaunch"), v.literal("postLaunch")),
    chunkIndex: v.number(),
    entries: v.array(timelineEntryValidator),
  }).index("by_link", ["link"]),

  /** The latest good countdown file, one document per mission entry. */
  spacexCountdown: defineTable({
    correlationId: v.string(),
    entry: countdownEntryValidator,
    /** `false` once a countdown file that read in full no longer has the entry. */
    listed: v.boolean(),
    firstSeenAt: v.number(),
    changedAt: v.number(),
  })
    .index("by_correlation_id", ["correlationId"])
    .index("by_listed", ["listed"]),

  /** The vehicle tracker's state: one document. */
  spacexVehicleTracker: defineTable({
    header: trackerHeaderValidator,
    firstSeenAt: v.number(),
    changedAt: v.number(),
  }),

  /**
   * Each vehicle the tracker has given: its latest sample, stored apart
   * from its trajectory, which is in chunks.
   */
  spacexTrackerVehicles: defineTable({
    key: v.string(),
    current: currentTrackerSampleValidator,
    trajectoryLength: v.number(),
    /** SHA-256 of the stored trajectory, to tell a change without reading its chunks. */
    trajectorySha256: v.string(),
    trajectoryLastInstantMs: nullableNumber,
    /** The try whose chunks hold the trajectory; samples appended later keep it. */
    generation: v.number(),
    /** The index the next appended chunk takes. */
    nextChunkIndex: v.number(),
    /** `false` once a tracker answer that read in full no longer has the vehicle, or is off. */
    listed: v.boolean(),
    firstSeenAt: v.number(),
    changedAt: v.number(),
  }),

  /** Vehicles' trajectories, 1,000 samples a document, by the try that wrote them. */
  spacexTrackerSampleChunks: defineTable({
    key: v.string(),
    generation: v.number(),
    chunkIndex: v.number(),
    samples: v.array(trackerSampleValidator),
  }).index("by_key_generation_and_chunk", ["key", "generation", "chunkIndex"]),

  /**
   * Raw successful answers, each distinct content once. The body is in file
   * storage unless the file's raw budget was reached (`storageId` null).
   */
  spacexRawAnswers: defineTable({
    file: spaceXFileValidator,
    link: nullableString,
    sha256: v.string(),
    storageId: v.union(v.id("_storage"), v.null()),
    bytes: v.number(),
    /** What reading it gave the first time. */
    outcomeKind: v.string(),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    timesSeen: v.number(),
  }).index("by_file_link_and_sha256", ["file", "link", "sha256"]),

  /** The bytes of raw answers kept per file, against its budget. */
  spacexRawBudgets: defineTable({
    file: spaceXFileValidator,
    keptBytes: v.number(),
    approachingAlerted: v.boolean(),
    reachedAlerted: v.boolean(),
  }).index("by_file", ["file"]),

  /**
   * Every try of the countdown file, in order, with the raw answer it gave:
   * the record of how the file behaves through holds, scrubs and liftoffs.
   */
  spacexCountdownSightings: defineTable({
    triedAt: v.number(),
    answeredAt: v.number(),
    /** The raw answer, or `null` when there was no successful answer. */
    rawAnswerId: v.union(v.id("spacexRawAnswers"), v.null()),
    outcomeKind: v.string(),
    /** The T-zero a read in the last three seconds was for, else `null`. */
    finalReadFor: nullableNumber,
    /** Whether a newer answer had already been recorded, so this one stored nothing. */
    stale: v.boolean(),
  })
    /**
     * For the status composer and the scheduled publisher, which read a
     * mission's tries from a lower bound rather than every try.
     */
    .index("by_tried_at", ["triedAt"]),

  /**
   * Each time a source was stopped, by a block, a rate-limit answer (for
   * Launch Library 2, three in a row), three soft blocks in a row or the
   * maintainer, and when the maintainer cleared it. A stop is in place while
   * `clearedAt` is `null`.
   */
  sourceStops: defineTable({
    source: sourceValidator,
    stoppedAt: v.number(),
    reason: v.string(),
    clearedAt: nullableNumber,
  }).index("by_source_and_cleared_at", ["source", "clearedAt"]),

  /**
   * Each source's soft blocks in a row, and Launch Library 2's rate-limit
   * answers in a row, counted across its files by when each request was
   * started (`afterSourceTry` in src/source-state.ts): one document per
   * source, written only when an answer counts or the maintainer clears a
   * stop. The third of either requested after the newest successful read
   * (`lastReadTriedAt` on the files' states), or the maintainer's latest
   * clear, stops the source.
   */
  sourceSoftBlocks: defineTable({
    source: sourceValidator,
    /** Answers requested at or before this do not count. */
    countFrom: nullableNumber,
    /** When the newest soft blocks after `countFrom` were requested, oldest first; at most 3. */
    softBlocks: v.array(v.number()),
    /** Likewise for Launch Library 2's rate-limit answers, which stop it at the third in a row. */
    rateLimits: v.optional(v.array(v.number())),
  }).index("by_source", ["source"]),

  /**
   * Alerts for the maintainer, emailed when email delivery is set up
   * (convex/alertEmail.ts). A condition that returns soon after closing
   * counts on its alert (`occurrences`) and offers it for delivery again.
   */
  alerts: defineTable({
    source: alertSourceValidator,
    /** A SpaceX file or a Launch Library 2 query, as `source` says; `null` for the source itself and for the publisher. */
    file: v.union(spaceXFileValidator, launchLibrary2QueryValidator, v.null()),
    /** A SpaceX mission's `link`; for the publisher, the mission id. */
    link: nullableString,
    kind: alertKindValidator,
    /** 0 for a block, a rate limit or a stall; 1 for anything to look at; 2 for news that something is over. */
    severity: v.number(),
    /** Identifies the condition, so a repeat finds its alert. */
    alertKey: v.string(),
    message: v.string(),
    raisedAt: v.number(),
    lastRaisedAt: v.number(),
    occurrences: v.number(),
    deliveredAt: nullableNumber,
    /**
     * Whether it waits to be put in an email: set when it is raised or
     * raised again, cleared once an email carries it, its email failed, or
     * it was marked delivered. Unset on alerts from before email delivery.
     */
    awaitingEmail: v.optional(v.boolean()),
    /** The email carrying this alert now, while it is being sent (convex/alertEmail.ts). */
    emailId: v.optional(v.union(v.id("alertEmails"), v.null())),
    /**
     * Why its email kept failing. It is not emailed again unless it is
     * raised again; it stays undelivered, in `alerts:undelivered`.
     */
    emailFailure: v.optional(nullableString),
  })
    .index("by_delivered_severity_and_time", [
      "deliveredAt",
      "severity",
      "lastRaisedAt",
    ])
    .index("by_alert_key", ["alertKey"])
    .index("by_awaiting_email_and_time", ["awaitingEmail", "lastRaisedAt"]),

  /**
   * Emails to the maintainer, each created once with its content fixed, so a
   * retry sends the same email under the same idempotency key.
   */
  alertEmails: defineTable({
    kind: v.union(
      v.literal("alert"),
      v.literal("digest"),
      v.literal("heldNotice"),
    ),
    /** The alerts it carries, with the occurrence each was at. */
    alerts: v.array(v.object({ id: v.id("alerts"), occurrences: v.number() })),
    subject: v.string(),
    text: v.string(),
    createdAt: v.number(),
    /** `pending` until tried; `sending` while a try is under way; then `sent` or `failed`. */
    state: v.union(
      v.literal("pending"),
      v.literal("sending"),
      v.literal("sent"),
      v.literal("failed"),
    ),
    /** Tries started, the one under way included. */
    attempts: v.number(),
    /** Pending: when to try. Sending: when the try is taken to have died. */
    nextTryAt: v.number(),
    lastError: nullableString,
    sentAt: nullableNumber,
    /** Resend's id for the email, once accepted. */
    resendId: nullableString,
  }).index("by_state_and_next_try", ["state", "nextTryAt"]),

  /** One document: what email delivery keeps between runs. */
  alertEmailState: defineTable({
    /** Emails created today (UTC), for the daily ceiling. */
    day: v.number(),
    created: v.number(),
    heldNoticeCreated: v.boolean(),
    /** Alerts wait for tomorrow: today's ceiling is reached. */
    waitingForTomorrow: v.boolean(),
    lastDigestAt: nullableNumber,
    digestDueAt: nullableNumber,
  }),

  /** How many alert rows each subject has created today, for the daily cap. */
  alertDays: defineTable({
    /** A file, one mission's detail, or the source itself. */
    subject: v.string(),
    day: v.number(),
    created: v.number(),
    tooManyCreated: v.boolean(),
  }).index("by_subject", ["subject"]),

  /**
   * The state of each Launch Library 2 query, one document per query, with
   * the fields of `spacexFileStates` that recording and storing a try use
   * (src/attempts.ts), so a try is recorded and stored as a SpaceX file's is.
   */
  launchLibrary2QueryStates: defineTable({
    query: launchLibrary2QueryValidator,
    lastScheduledAt: nullableNumber,
    lastTriedAt: nullableNumber,
    contentTriedAt: nullableNumber,
    lastOutcome: v.union(tryOutcomeValidator, v.null()),
    lastGoodAt: nullableNumber,
    storedFetchedAt: nullableNumber,
    storedVersion: nullableNumber,
    storedSha256: nullableString,
    pendingStore: v.union(pendingStoreValidator, v.null()),
    batchInProgress: nullableNumber,
    storedChangedAt: nullableNumber,
    lastStaleAt: nullableNumber,
    lastAnswerSha256: nullableString,
    /** When the newest request that read was started, for the source's soft-block count. */
    lastReadTriedAt: nullableNumber,
    consecutiveBadTries: v.number(),
    notBefore: nullableNumber,
    alertState: alertStateValidator,
  })
    .index("by_query", ["query"])
    .index("by_last_read_tried_at", ["lastReadTriedAt"]),

  /**
   * Every launch a Launch Library 2 answer has given, one document per
   * launch, as the reader read it: never a field naming a person. A page
   * is not the whole database, so a launch a later answer leaves out is
   * kept as it was. Only the planner reads them yet, for their T-zeros.
   */
  launchLibrary2Launches: defineTable({
    /** Launch Library 2's id for the launch, a UUID. */
    launchId: v.string(),
    launch: launchLibrary2LaunchValidator,
    /** Which query's answer last changed it, and when that request was started. */
    changedIn: launchLibrary2QueryValidator,
    changedByTriedAt: v.number(),
    firstSeenAt: v.number(),
    changedAt: v.number(),
  })
    .index("by_launch_id", ["launchId"])
    /**
     * For the scheduled publisher's link, which looks at each tick for a
     * change of each live mission's matched launch since its copy was read
     * (`publisherInputs:tickProbe`): an empty range while none changed.
     */
    .index("by_launch_id_and_changed_at", ["launchId", "changedAt"])
    /** For the planner, which tells a live window from the T-zeros stored. */
    .index("by_scheduled_t_zero", ["launch.scheduledTZeroMs"]),

  /**
   * Each query's latest successful answer, reduced before it was hashed
   * or stored to the fields in src/launch-library-2/kept-fields.ts. The
   * body is in file storage; `storageId` is `null` for an answer that was
   * not JSON, which cannot be reduced and so is not kept.
   */
  launchLibrary2RawAnswers: defineTable({
    query: launchLibrary2QueryValidator,
    sha256: v.string(),
    storageId: v.union(v.id("_storage"), v.null()),
    /** Bytes as kept, after reducing it to the fields kept; as received for an answer that was not JSON. */
    bytes: v.number(),
    outcomeKind: v.string(),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    timesSeen: v.number(),
  }).index("by_query_and_sha256", ["query", "sha256"]),

  /**
   * One row per request made to Launch Library 2, written before the
   * request, for the hourly limit. Rows older than an hour are deleted.
   */
  launchLibrary2Requests: defineTable({
    requestedAt: v.number(),
    query: launchLibrary2QueryValidator,
  }).index("by_requested_at", ["requestedAt"]),

  /**
   * One document: the Launch Library 2 stall watch's own state
   * (`launchLibrary2Schedule:watch`), written only by a run that finds
   * fetching on and the source not stopped. The planner and the job never
   * read it.
   */
  launchLibrary2Watchdog: defineTable({
    /** Since when the watch has seen fetching on and the source not stopped, at runs at most 15 minutes apart. */
    watchingSince: v.number(),
    /** The watch's latest run that saw fetching on and the source not stopped. */
    lastWatchedAt: v.number(),
    /**
     * Since when its runs, on from `watchingSince`, have each seen a live
     * window open; absent while they see none. Optional, so documents
     * written before it was added still match.
     */
    liveWindowSeenSince: v.optional(v.number()),
    /** The stall it has alerted and not yet seen end: when it was raised, and the queries found stalled while open. */
    stall: v.union(
      v.null(),
      v.object({
        raisedAt: v.number(),
        queries: v.array(launchLibrary2QueryValidator),
      }),
    ),
  }),

  /**
   * Each launch the CelesTrak job has asked about or skipped, one document
   * per launch designator (src/celestrak/orbit-data-job.ts,
   * `LaunchQueryState`). Once a launch is answered, with data or with "no
   * data", or skipped, it is never asked again unless the maintainer asks for it.
   */
  celestrakLaunchQueries: defineTable({
    /** The launch designator asked by, `yyyy-nnn`, from Launch Library 2. */
    designator: v.string(),
    /** The Launch Library 2 launch it came from, its name and its T-zero then. */
    launchId: v.string(),
    launchName: v.string(),
    scheduledTZeroMs: v.number(),
    state: launchQueryStateValidator,
    /** Tries made, the one under way included, since the maintainer last asked for it again. */
    tries: v.number(),
    /** When the newest try was started; `null` for a launch skipped and never tried. */
    lastTriedAt: nullableNumber,
    /** When the newest try was recorded, and what it gave; `null` while it is under way. */
    lastAnsweredAt: nullableNumber,
    lastStatus: nullableNumber,
    lastOutcome: v.union(tryOutcomeValidator, v.null()),
    /** How many element sets of the launch are stored. */
    elementSetCount: v.number(),
    /**
     * Why the skip rule skipped it (src/celestrak/skip-rule.ts), for state
     * `skipped`. Optional: absent on every launch the rule did not skip.
     */
    skip: v.optional(skipValidator),
    /**
     * Which GP query the newest try asked (src/celestrak/requests.ts,
     * `GpQuery`): `first`, `gp-first.php`. Optional: absent on a launch
     * last tried with the older `gp.php` query, which reads as `latest`,
     * and on one skipped and never tried.
     */
    query: v.optional(gpQueryValidator),
    /**
     * When the maintainer last had the launch asked again
     * (`celestrakRecords:askAgain`). Such a launch is asked even when its
     * T-zero is more than 30 days ago. Optional: absent on every launch the
     * maintainer has not had asked again.
     */
    askedAgainAt: v.optional(v.number()),
    /**
     * The mission whose own record gave the designator, where the maintainer had
     * it asked for that mission (`celestrak:fetchForMission`), as for
     * sl-10-42, whose launch is not stored from Launch Library 2: its
     * measured orbit document then takes the mission's link, name, pad and
     * T-zero from the record. Optional: absent on every launch the job
     * found in Launch Library 2's store. The job never asks such a launch
     * on its own.
     */
    missionId: v.optional(v.string()),
  })
    .index("by_designator", ["designator"])
    .index("by_state", ["state"]),

  /**
   * One row per request made to CelesTrak, written before the request, for
   * the hourly limit, the minute between requests and the count of errors
   * in two hours. Rows older than two hours are deleted.
   */
  celestrakRequests: defineTable({
    requestedAt: v.number(),
    designator: v.string(),
    /** Whether CelesTrak answered with an HTTP error, any status but 200; `false` until answered. */
    error: v.boolean(),
    status: nullableNumber,
  }).index("by_requested_at", ["requestedAt"]),

  /**
   * Each 200 the CelesTrak job received, as received: the body, CSV or
   * whatever came, in file storage, with what was asked and when. Kept
   * private; nothing publishes it. An answer the size limit kept from being
   * read has no body here (`storageId` `null`).
   */
  celestrakRawAnswers: defineTable({
    designator: v.string(),
    /**
     * The path and query asked, such as
     * `/NORAD/elements/gp-first.php?INTDES=2026-246&FORMAT=CSV`, or
     * `/NORAD/elements/gp.php?…` for an answer asked with the older query.
     */
    path: v.string(),
    requestedAt: v.number(),
    answeredAt: v.number(),
    status: v.number(),
    sha256: nullableString,
    bytes: v.number(),
    storageId: v.union(v.id("_storage"), v.null()),
  }).index("by_designator", ["designator"]),

  /**
   * The official element sets each launch's answer gave, one document per
   * element set, as the reader read them. Private: CelesTrak states no
   * terms for publishing them, so nothing publishes them yet.
   */
  celestrakElementSets: defineTable({
    /** The launch designator asked by, `yyyy-nnn`. */
    launchDesignator: v.string(),
    elementSet: officialElementSetValidator,
    /**
     * Which GP query gave it: `first`, the object's first element set
     * (`gp-first.php`), or `latest`, its latest when asked (`gp.php`).
     * Optional: absent on sets stored by the older query, all asked with
     * `gp.php`, which read as `latest`. A set a first answer gives
     * that a latest one had stored already, the same object at the same
     * epoch, is marked `first`.
     */
    query: v.optional(gpQueryValidator),
    /** When the request that gave it was started, and when it was answered. */
    requestedAt: v.number(),
    answeredAt: v.number(),
  })
    .index("by_launch_designator", ["launchDesignator"])
    .index("by_catalog_number_and_epoch", [
      "elementSet.catalogNumber",
      "elementSet.epochMs",
    ]),

  /**
   * One launch's measured orbit, one document per launch designator, for
   * rule 1 of "Launch direction and target orbit" (src/celestrak/
   * measured-orbit.ts): the flight model's summary of the launch's first
   * element sets, never its latest, with its T-zero, SpaceX link, name and
   * pad, or why one is not found. Written when a launch's first sets are
   * stored (`recordAnswer`), and by the one-off `backfillMeasuredOrbits`;
   * rewritten only when it changes. Private, as the sets are.
   */
  celestrakMeasuredOrbits: defineTable({
    ...measuredOrbitFields,
    /** When it was last written. */
    madeAt: v.number(),
  })
    .index("by_designator", ["designator"])
    /** For the generation job: the launches from one pad since a moment. */
    .index("by_pad_site_and_t_zero", ["padSiteId", "tZeroMs"])
    /** For the generation trigger: the newest written. */
    .index("by_made_at", ["madeAt"]),

  /**
   * The in-flight upgrade's asks, one document per Starship mission it
   * has asked about (convex/celestrak.ts, `fetchPostDeployment`): when it
   * last asked, the supplemental file the index named and is still to be
   * read, whether figures were found, what the last ask gave, and
   * whether the file named was answered with a 404, after which the mission
   * is not asked about again.
   */
  celestrakPostDeploymentAsks: defineTable({
    missionId: v.string(),
    asks: v.number(),
    lastAskedAt: v.number(),
    pendingFile: v.union(v.string(), v.null()),
    found: v.boolean(),
    fileMissing: v.optional(v.boolean()),
    lastOutcome: v.string(),
  }).index("by_mission", ["missionId"]),

  /**
   * Each Starship flight's orbit from SpaceX's post-deployment figures, as
   * the in-flight upgrade found it, one document per Launch Library 2
   * launch (src/celestrak/measured-orbit.ts,
   * `StoredStarshipOrbit`), with what rule 1 compares a Starship by. Read by
   * the publisher for the flight itself and by the generation job for the
   * next. Private: derived from figures CelesTrak states no terms for.
   */
  celestrakStarshipOrbits: defineTable({
    ...starshipOrbitFields,
    madeAt: v.number(),
  })
    .index("by_launch_id", ["launchId"])
    .index("by_pad_site_and_t_zero", ["padSiteId", "tZeroMs"]),

  /**
   * One document: the planner's own state, recorded on every run. The
   * watchdog reads it only while no run of the planner's is in
   * `spacexPlannerRuns` yet, just after that table was added.
   */
  spacexPlanner: defineTable({
    /** The time before which the planner has nothing to do; 0 after anything it relies on changes. */
    nextPlanAt: v.number(),
    /** When a planning run last completed. A run that fails records nothing. */
    lastCompletedAt: v.number(),
    /** Since when fetching has been on, as the planner saw it; `null` while off. */
    fetchingOnSince: nullableNumber,
    /**
     * The stalls the watchdog had alerted and not yet seen end, before it
     * kept them in `spacexWatchdog`. Now written only as `[]`, when this
     * document is created (`markPlannerDue` in sourceStops.ts), and read
     * only while `spacexWatchdog` holds no document.
     */
    stallsOpen: v.array(v.string()),
  }),

  /**
   * The planner's runs, one document for each of `PLANNER_RUN_SLOTS`
   * slots: each run records itself in the slot for the minute it ran in,
   * and the watchdog reads only slots no planner run overlapping it can be
   * writing (`settledPlannerRuns` in src/spacex/cadence.ts).
   */
  spacexPlannerRuns: defineTable({
    slot: v.number(),
    /** When the run completed. A run that fails records nothing. */
    completedAt: v.number(),
    /** Since when fetching has been on, as that run saw it; `null` while off. */
    fetchingOnSince: nullableNumber,
  }).index("by_slot", ["slot"]),

  /**
   * One document: the watchdog's own state, apart from the planner's, so
   * that the planner never reads what the watchdog writes.
   */
  spacexWatchdog: defineTable({
    /** Which stalls the watchdog has alerted and not yet seen end. */
    stallsOpen: v.array(v.string()),
  }),

  /**
   * What the publisher has published: one document per path within the
   * published area, such as `missions/roman/status.json` (its key in the
   * bucket is under `v1/`). It holds the latest write begun for the path
   * and the latest content R2 confirmed, so that what may be in the bucket
   * is always known, even after a publish that stopped part-way
   * (src/publisher/revisions.ts). Nothing is ever deleted from it.
   */
  publishedFiles: defineTable({
    path: v.string(),
    kind: publishedFileKindValidator,
    /** The mission whose file it is; `null` for the mission list. */
    missionId: nullableString,
    /** The latest write begun: its content, revision, and where it stands. */
    latest: latestWriteValidator,
    /** The latest content R2 took, and when; `null` until R2 has taken one. */
    confirmed: v.union(confirmedWriteValidator, v.null()),
    /**
     * Every content whose write may have landed since R2 last took one
     * for this path, begun or sent with no answer; kept until a later
     * write to the path is confirmed, and at most `MAX_POSSIBLY_LANDED`.
     */
    maybe: v.array(maybeWriteValidator),
    /** When R2 first took a content for this path. */
    firstWrittenAt: nullableNumber,
    /** The confirmed content's purge was not taken; the next publish of the mission retries it. */
    purgeOwed: v.boolean(),
    /** Trajectory files: each trajectory's digest, to tell which the next file upgrades. */
    vehicleDigests: v.union(v.array(vehicleDigestValidator), v.null()),
    /**
     * Trajectory files: the SHA-256 of the data the latest publish that
     * built this file built it from, to tell a trajectory the library
     * changed from one new data changed. Absent where none is known.
     */
    dataSha256: v.optional(v.string()),
    /** Trajectory files: when a status file naming another trajectory file was written. */
    supersededAt: nullableNumber,
    /**
     * Trajectory files: from when the retention rule allows removing it
     * from the bucket. Nothing removes it: the R2 client has no delete, so
     * this only records what is due (`publisher:dueForRemoval`).
     */
    removableFrom: nullableNumber,
  })
    .index("by_path", ["path"])
    .index("by_mission_and_kind", ["missionId", "kind"])
    .index("by_purge_owed_and_mission", ["purgeOwed", "missionId"])
    .index("by_removable_from", ["removableFrom"]),

  /**
   * One document per mission the publisher has been asked to publish: its
   * entry in the mission list, as its status file in the bucket gives it,
   * and its alert conditions.
   */
  publishedMissions: defineTable({
    missionId: v.string(),
    /** `null` until a status file of the mission is in the bucket. */
    listEntry: v.union(publishedListEntryValidator, v.null()),
    /**
     * `false` once a publish found the mission list in the bucket as built
     * from `listEntry`, written or unchanged; set by `listEntries` whenever
     * it stores the entry, and absent on a document from before it was
     * kept, which counts as `true`. While not `false`, no publish skips the
     * list, so a list write that was refused, or never sent, is never
     * skipped over.
     */
    listPending: v.optional(v.boolean()),
    conditions: publisherConditionsValidator,
    /** The latest publish of it that finished, and what it did. */
    lastPublish: v.union(
      v.object({
        runId: v.string(),
        startedAt: v.number(),
        finishedAt: v.number(),
        outcome: v.string(),
      }),
      v.null(),
    ),
  }).index("by_mission", ["missionId"]),

  /**
   * Every mission's entry in the mission list, one small document each,
   * as the `listEntry` of its `publishedMissions` document gives it, kept
   * in step by `publisherRecords:listEntries`, the one place an entry is
   * written: so that writing the list reads the entries alone, not every
   * mission's alert conditions and last publish too. Built once from
   * `publishedMissions` when it is empty.
   */
  publishedListEntries: defineTable({
    ...publishedListEntryValidator.fields,
    /**
     * The lifecycle state the mission list R2 last confirmed gives the
     * mission, recorded from the list's `listedChanges` once R2 takes it
     * (`recordWrite`), or once a publish finds those bytes confirmed
     * (`recordListed`); absent where the store does not know, as for a
     * mission not yet in a confirmed list, or a document from before it
     * was kept, while the confirmed list keeps `listed` instead.
     */
    confirmedListState: v.optional(lifecycleStateValidator),
  }).index("by_mission", ["missionId"]),

  /**
   * At most one document: the publish under way, of any mission. A publish
   * begins only when there is none, or when the one there has run past
   * `expiresAt`, by which time it has stopped (convex/publisher.ts).
   */
  publisherLease: defineTable({
    runId: v.string(),
    missionId: v.string(),
    startedAt: v.number(),
    expiresAt: v.number(),
    /**
     * Before the fence: its publish finished, but a write got no answer,
     * so the lease was left to run out. Never set since; kept so that a
     * lease left so before the push still reads.
     */
    keptAfterUnconfirmedWrite: v.optional(v.boolean()),
    /** Who holds it: a publish run by hand, or a link of the scheduled publisher. Absent before the schedule. */
    holder: v.optional(v.union(v.literal("hand"), v.literal("schedule"))),
  }),

  /**
   * The scheduled publisher's state: at most one document, read by its
   * cron every 30 minutes and written by each link of its chain
   * (convex/publisherSchedule.ts): the link running, the fence's end, and
   * for each mission it publishes, its live window, when it is next
   * checked, its last success, its stall and what the composer last gave.
   */
  publisherSchedule: defineTable(publisherScheduleFields),

  /**
   * Each mission's countdown reads, as the interpreter takes them, kept
   * compact for the scheduled publisher, so that it does not read every
   * try and its raw answer's body again at each check: the tries since the
   * mission's lower bound that read, each with the mission's entry as its
   * body gives it, in chunks of at most 400 (src/publisher/countdown-reads.ts).
   */
  publisherCountdownReads: defineTable({
    link: v.string(),
    correlationId: v.string(),
    /** The lower bound: tries started before it are not kept. */
    fromTriedAt: v.number(),
    chunk: v.number(),
    /** The reads, each its try's `triedAt`, its outcome and its entry, an index into `entries`, as text (`encodeReads`). */
    reads: v.string(),
    entries: v.array(countdownEntryValidator),
    /** The newest try folded in, on every chunk; the last chunk's is the one read. */
    throughTriedAt: v.number(),
  }).index("by_link_and_chunk", ["link", "chunk"]),

  /**
   * The settings of each mission's lifecycle: one document per change,
   * inserted and never patched or deleted, so the history of who decided
   * what is kept. A mission's latest change is its entry, which the
   * publisher reads; a `clear` leaves the lifecycle rule alone to decide
   * (convex/missionSettings.ts).
   */
  missionSettingsChanges: defineTable({
    missionId: v.string(),
    lifecycle: v.union(
      v.object({ kind: v.literal("keep-active") }),
      v.object({
        kind: v.literal("end"),
        /** As given, an ISO 8601 UTC instant to the second. */
        endsAt: v.string(),
        endsAtMs: v.number(),
      }),
      v.object({ kind: v.literal("clear") }),
    ),
    /** Who decided, on what day, and in their words, verbatim. */
    decided: v.object({ by: v.string(), on: v.string(), words: v.string() }),
    /** The question the words answer, for people. */
    asked: v.optional(v.string()),
    /** For people. */
    note: v.optional(v.string()),
    /** When the change was recorded here, which may be after it was decided. */
    recordedAt: v.number(),
    /** Recorded by the command, or seeded from data/settings.json. */
    from: v.union(v.literal("command"), v.literal("settingsFile")),
    /** A seeded change's entry in the settings file, as JSON, verbatim. */
    settingsFileEntry: v.optional(v.string()),
  }).index("by_mission", ["missionId"]),

  /**
   * Each time someone cleared a path's writes that may have landed by
   * hand (`publisherRecords:clearPossiblyLanded`), after looking at the
   * bucket: who, why, what they found there, and what the store held.
   */
  publisherRepairs: defineTable({
    path: v.string(),
    at: v.number(),
    by: v.string(),
    reason: v.string(),
    /** The SHA-256 of what was found at the key, or `nothing`. */
    bucketHolds: v.string(),
    /** The confirmed content's SHA-256 before, and the contents cleared. */
    confirmedBefore: v.union(v.string(), v.null()),
    cleared: v.array(
      v.object({ sha256: v.string(), revision: v.union(v.number(), v.null()) }),
    ),
  }).index("by_path", ["path"]),

  /**
   * The generation job's records of Upcoming missions, one document per
   * mission it has considered, by SpaceX's link: its latest result, whatever
   * it was, and the latest record generated for it, kept until a later one
   * replaces it (convex/generation.ts). Nothing publishes from it yet.
   */
  generatedMissions: defineTable({
    link: v.string(),
    latest: latestResultValidator,
    record: v.union(keptRecordValidator, v.null()),
    /**
     * Set by each run that did not consider the mission, with why, so that
     * `latest`, an earlier run's, is not read as the latest run's; `null`
     * when the latest run considered it.
     */
    notConsidered: v.union(notConsideredValidator, v.null()),
    firstSeenAt: v.number(),
    /**
     * While `notConsidered` is set, the SHA-256 of the link, its reason and
     * its note (`stampKeyOf` in convex/generationRecords.ts); absent while
     * it is `null`, and on a row stamped before the field was added until a
     * run reads it. A run reads only the rows whose key is not the one it
     * would stamp them with, so a row it would leave as it is is not read.
     */
    stampKey: v.optional(v.string()),
  })
    .index("by_link", ["link"])
    .index("by_stamp_key", ["stampKey"]),

  /**
   * Each run of the generation job: what it read, the matches it used,
   * and what each Upcoming mission got. The matches of the latest run whose
   * mission list read in full are those a run holds when its list read
   * only partly.
   */
  generationRuns: defineTable({
    ...runSummaryFields,
    finishedAt: v.number(),
    missions: v.array(v.object({ link: v.string(), outcome: v.string() })),
    /** Alerts this run stored; those raised before are not raised again. */
    alertsRaised: v.number(),
    /**
     * Alerts this run would have raised that the daily cap held back: a
     * later run raises the job's own, and a mission's are dropped.
     */
    alertsHeldByCap: v.number(),
  }).index("by_list_read_in_full_and_finished_at", [
    "listReadInFull",
    "finishedAt",
  ]),

  /**
   * One document: what the generation job's scheduled tick keeps between
   * runs (`generation:tick`, src/generation/trigger.ts): when it last
   * started and finished a run, the stored versions that run read, and the
   * moments after which its result may change by the clock alone. Written
   * only when a tick starts or finishes a run.
   */
  generationTrigger: defineTable(triggerStateFields),

  /**
   * The Horizons job's requests in the last two hours, for its hourly limit
   * and its spacing (src/horizons/requests.ts). Older rows are deleted.
   */
  horizonsRequests: defineTable({
    requestedAt: v.number(),
    missionId: v.string(),
    request: horizonsRequestValidator,
    /** The HTTP status, or `null` before the answer or for none. */
    status: nullableNumber,
    error: v.boolean(),
    /**
     * When the answer ended, or the request gave up; missing before then.
     * The spacing between requests counts from it (`beforeRequest`).
     */
    answeredAt: v.optional(v.number()),
  }).index("by_requested_at", ["requestedAt"]),

  /**
   * One document for each mission the Horizons job refreshes, about 1 KB:
   * its run lease, what its last run did, and the solution it stored, if
   * any, without its states. The publisher reads it at each build of the
   * mission; the states only when the stored solution is in use.
   */
  horizonsMissions: defineTable({
    missionId: v.string(),
    /** The run that holds the job, until when; `null` between runs. */
    lease: v.union(
      v.object({ runId: v.number(), until: v.number() }),
      v.null(),
    ),
    lastRun: v.union(
      v.object({
        startedAt: v.number(),
        endedAt: v.number(),
        result: v.union(
          v.literal("unchanged"),
          v.literal("changed"),
          v.literal("stopped"),
          v.literal("noAnswer"),
          v.literal("notStored"),
          /** It threw before it could record what it gave (`failRun`). */
          v.literal("failed"),
        ),
        requests: v.number(),
        summary: v.string(),
      }),
      v.null(),
    ),
    stored: v.union(horizonsStoredValidator, v.null()),
    /** The Moon's positions it stored, if any; missing before it stored any. */
    moon: v.optional(v.union(horizonsMoonValidator, v.null())),
  }).index("by_mission_id", ["missionId"]),

  /**
   * The states of the Horizons job's stored solution of a mission: the
   * states chosen for publishing, as 64-bit floats, seven to a state
   * (`encodeStates`), about 19 KB for Roman's 337. Only the latest is
   * kept.
   */
  horizonsTrackedStates: defineTable({
    missionId: v.string(),
    digest: v.string(),
    states: v.bytes(),
    storedAt: v.number(),
  }).index("by_mission_id", ["missionId"]),

  /**
   * The states of the Moon's stored positions over a mission, as 64-bit
   * floats, seven to a state (`encodeStates`), about 82 KB for a year of
   * six-hour states. Only the latest is kept.
   */
  horizonsMoonStates: defineTable({
    missionId: v.string(),
    digest: v.string(),
    states: v.bytes(),
    storedAt: v.number(),
  }).index("by_mission_id", ["missionId"]),

  /**
   * The sources file's record of each source, one small document each, and
   * the state of its writes, one document. Both are empty unless
   * `SOURCES_FILE_PUBLISHING` is `on`.
   */
  sourceRecords: defineTable(sourceRecordFields).index("by_source", ["source"]),
  sourcesFileState: defineTable(sourcesFileStateFields),

  /**
   * The history runner's records of past missions, one document per
   * mission: the record's text exactly as the runner wrote it, its SHA-256,
   * and when and from which file of which run it was imported. Written only
   * by `historyRecords:importRecords`, run by hand; read only by the
   * publishes of history missions, run by hand. Nothing scheduled reads it.
   */
  historyRecords: defineTable({
    missionId: v.string(),
    text: v.string(),
    sha256: v.string(),
    importedAt: v.number(),
    /** The file within the runner's output folder, such as `missions/crew11.json`. */
    file: v.string(),
    /** The SHA-256 of the run's `report.json`, which names the run. */
    reportSha256: v.string(),
  }).index("by_mission", ["missionId"]),

  /**
   * One small document per history record, about 240 bytes, so that an
   * import compares and a publish chooses without reading any record's
   * text: the SHA-256 of the record stored, and where its publish stands.
   * `due` until the record stored is published, `published` once a
   * publish of it ended published or unchanged, `refused` once one was
   * refused; an import of other text makes it `due` again.
   */
  historyMissions: defineTable({
    missionId: v.string(),
    sha256: v.string(),
    state: v.union(
      v.literal("due"),
      v.literal("published"),
      v.literal("refused"),
    ),
    /** The latest publish that ended published or unchanged: the record's SHA-256 it published. */
    published: v.union(
      v.object({ sha256: v.string(), at: v.number(), outcome: v.string() }),
      v.null(),
    ),
    /** The latest publish tried, whatever its outcome. */
    lastTry: v.union(
      v.object({
        sha256: v.string(),
        at: v.number(),
        outcome: v.string(),
        reason: v.union(v.string(), v.null()),
      }),
      v.null(),
    ),
  })
    .index("by_mission", ["missionId"])
    .index("by_state", ["state"]),
});
