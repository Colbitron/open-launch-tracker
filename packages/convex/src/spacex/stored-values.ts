/**
 * Convex validators for what the SpaceX jobs store: the readers' values and
 * the outcome of each try. The schema and the functions' arguments share
 * them. The type checks at the end keep each validator in step with the
 * type it stores.
 */
import { v, type Infer } from "convex/values";
import type { ShapeDifference } from "../read-result";
import type { PendingStore } from "../attempts";
import type { AlertRowKind, AlertState, TryOutcome } from "../source-state";
import type { CountdownEntry } from "./countdown";
import type { TimelineEntry } from "./mission-detail";
import type { MissionListEntry } from "./mission-list";
import type { SpaceXFile } from "./spacex-file";
import type { StoredMissionDetail, StoredTrackerHeader } from "./storing";

export const spaceXFileValidator = v.union(
  v.literal("missionList"),
  v.literal("missionDetail"),
  v.literal("countdown"),
  v.literal("vehicleTracker"),
);

export const missionListEntryValidator = v.object({
  link: v.string(),
  title: v.string(),
  vehicle: v.union(v.string(), v.null()),
  launchSite: v.union(v.string(), v.null()),
  launchDate: v.union(v.string(), v.null()),
  launchTime: v.union(v.string(), v.null()),
  missionStatus: v.string(),
  correlationId: v.union(v.string(), v.null()),
  returnSite: v.union(v.string(), v.null()),
});

export const timelineEntryValidator = v.object({
  id: v.number(),
  time: v.string(),
  missionClockSeconds: v.number(),
  description: v.string(),
});

/** A mission detail's head document; its timelines are stored in chunks. */
export const missionDetailHeadValidator = v.object({
  webcasts: v.array(
    v.object({ videoId: v.string(), streamingVideoType: v.string() }),
  ),
  vehicleTrackerEnabled: v.union(v.boolean(), v.null()),
  preLaunchTimelineLength: v.union(v.number(), v.null()),
  postLaunchTimelineLength: v.union(v.number(), v.null()),
});

export const timelineChunkValidator = v.object({
  timeline: v.union(v.literal("preLaunch"), v.literal("postLaunch")),
  chunkIndex: v.number(),
  entries: v.array(timelineEntryValidator),
});

export const countdownEntryValidator = v.object({
  correlationId: v.string(),
  tZeroMs: v.union(v.number(), v.null()),
  tZeroPaused: v.union(v.boolean(), v.null()),
  tZeroStale: v.union(v.boolean(), v.null()),
  launchWindow: v.union(
    v.object({ openMs: v.number(), closeMs: v.number() }),
    v.null(),
  ),
  tZeroValue: v.union(v.number(), v.null()),
});

const trackerSampleFields = {
  instantMs: v.number(),
  latitudeDegrees: v.number(),
  longitudeDegrees: v.number(),
  altitudeMeters: v.number(),
  /** x, y and z in meters. */
  positionMeters: v.array(v.number()),
};

export const trackerSampleValidator = v.object(trackerSampleFields);
export const currentTrackerSampleValidator = v.object({
  ...trackerSampleFields,
  speed: v.number(),
});

/** The tracker's state: its latest "on" header is kept when it goes off. */
export const trackerHeaderValidator = v.object({
  state: v.union(v.literal("on"), v.literal("off")),
  lastOn: v.union(
    v.object({
      generatedAtMs: v.number(),
      coordinateFrame: v.literal("ECEF"),
      samplePeriodSeconds: v.number(),
    }),
    v.null(),
  ),
});

/** What a tracker answer gave in its header, as the store step receives it. */
export const trackerAnswerHeaderValidator = v.union(
  v.object({ state: v.literal("off") }),
  v.object({
    state: v.literal("on"),
    generatedAtMs: v.number(),
    coordinateFrame: v.literal("ECEF"),
    samplePeriodSeconds: v.number(),
  }),
);

export const shapeDifferenceValidator = v.object({
  pattern: v.string(),
  firstPath: v.string(),
  occurrences: v.number(),
  expected: v.string(),
  found: v.string(),
  message: v.string(),
});

const differencesFields = {
  differences: v.array(shapeDifferenceValidator),
  differencesNotKept: v.number(),
};

export const tryOutcomeValidator = v.union(
  v.object({ kind: v.literal("read") }),
  v.object({
    kind: v.literal("partlyRead"),
    entriesNotRead: v.number(),
    ...differencesFields,
  }),
  v.object({ kind: v.literal("shapeChanged"), ...differencesFields }),
  v.object({
    kind: v.literal("unusable"),
    cause: v.union(
      v.literal("notUtf8"),
      v.literal("html"),
      v.literal("notJson"),
      v.literal("tooLarge"),
      v.literal("reader"),
    ),
    reason: v.string(),
  }),
  v.object({ kind: v.literal("notFound"), status: v.number() }),
  v.object({
    kind: v.literal("redirected"),
    status: v.number(),
    location: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal("rateLimited"),
    status: v.number(),
    retryAfterSeconds: v.union(v.number(), v.null()),
  }),
  v.object({ kind: v.literal("blocked"), status: v.number() }),
  v.object({
    kind: v.literal("serverError"),
    status: v.number(),
    retryAfterSeconds: v.union(v.number(), v.null()),
  }),
  v.object({ kind: v.literal("otherStatus"), status: v.number() }),
  v.object({ kind: v.literal("networkFailure"), reason: v.string() }),
  v.object({ kind: v.literal("notStored"), reason: v.string() }),
);

/** Every kind of alert: those of a file's conditions, the source's own, and the publisher's. */
export const alertKindValidator = v.union(
  v.literal("failing"),
  v.literal("rateLimited"),
  v.literal("blocked"),
  v.literal("shapeChanged"),
  v.literal("partlyRead"),
  v.literal("unusable"),
  v.literal("notStored"),
  v.literal("recovered"),
  v.literal("tooMany"),
  v.literal("softBlocked"),
  v.literal("stopped"),
  v.literal("stopCleared"),
  v.literal("liveWindowClamped"),
  v.literal("rawBudget"),
  v.literal("stalled"),
  v.literal("publishRefused"),
  v.literal("notWritten"),
  v.literal("notPurged"),
  v.literal("statusNotice"),
  v.literal("unmappedWording"),
  v.literal("matchNeedsAPerson"),
  v.literal("missionRefused"),
  v.literal("missionNotListed"),
  v.literal("stoppedOnAnswer"),
  v.literal("noData"),
);

export const alertStateValidator = v.object({
  consecutiveFailures: v.number(),
  open: v.array(
    v.object({
      conditionClass: v.union(
        v.literal("failure"),
        v.literal("refusal"),
        v.literal("answer"),
        v.literal("store"),
      ),
      kind: v.union(
        v.literal("failing"),
        v.literal("rateLimited"),
        v.literal("blocked"),
        v.literal("shapeChanged"),
        v.literal("partlyRead"),
        v.literal("unusable"),
        v.literal("notStored"),
      ),
      signature: v.string(),
      since: v.number(),
      reopened: v.boolean(),
    }),
  ),
  recentlyClosed: v.array(v.object({ key: v.string(), closedAt: v.number() })),
});

/** A store begun and not yet finished. */
export const pendingStoreValidator = v.object({
  triedAt: v.number(),
  sha256: v.string(),
  startedAt: v.number(),
});

// Each validator must accept exactly the type it stores: this type fails to
// compile when one drifts from its type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type StoredValueChecks = [
  Assert<Same<Infer<typeof spaceXFileValidator>, SpaceXFile>>,
  Assert<Same<Infer<typeof missionListEntryValidator>, MissionListEntry>>,
  Assert<Same<Infer<typeof timelineEntryValidator>, TimelineEntry>>,
  Assert<
    Same<Infer<typeof missionDetailHeadValidator>, StoredMissionDetail["head"]>
  >,
  Assert<
    Same<
      Infer<typeof timelineChunkValidator>,
      StoredMissionDetail["timelineChunks"][number]
    >
  >,
  Assert<Same<Infer<typeof countdownEntryValidator>, CountdownEntry>>,
  Assert<Same<Infer<typeof trackerHeaderValidator>, StoredTrackerHeader>>,
  Assert<Same<Infer<typeof shapeDifferenceValidator>, ShapeDifference>>,
  Assert<Same<Infer<typeof tryOutcomeValidator>, TryOutcome>>,
  Assert<Same<Infer<typeof alertStateValidator>, AlertState>>,
  Assert<Same<Infer<typeof pendingStoreValidator>, PendingStore>>,
  Assert<Same<Infer<typeof alertKindValidator>, AlertRowKind>>,
];
