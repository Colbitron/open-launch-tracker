// Starship Flight 15 as the published files would describe it, with the facts
// of data/missions/starship-flight-15.json written out here rather than read
// from disk: its identity and name, its vehicles, every event with SpaceX's
// wording, the times of the events no trajectory carries (those marked
// carriedByTrajectory false in data/event-names.json), the booster's catch
// that was not flown and the hand correction that ends the booster, the
// ship's catch reported as planned, its launch site's name in data/sites.json, and its T-zero. Instants, addresses and source times that the record does not
// hold are examples, marked as such.

import type { MissionDescription } from "../mission-file/mission-description";
import type { MissionListEntry } from "../mission-list/mission-list";
import type { MissionStatus } from "../status-file/mission-status";

/** T-zero, from the record's `tZero.utc`. */
export const T_ZERO_MS = Date.parse("2026-11-13T22:47:36Z");

/** The ship's catch, its last planned event: the end of the live window. */
export const LIVE_WINDOW_END_MISSION_CLOCK_SECONDS = 81154;

// Example addresses: the published area's layout is not yet decided.
export const MISSION_FILE_PATH = "missions/starship-flight-15/mission.json";
export const STATUS_FILE_PATH = "missions/starship-flight-15/status.json";
export const trajectoryFilePath = (revision: number): string =>
  `missions/starship-flight-15/trajectories-${String(revision)}.json`;

export const MISSION: MissionDescription = {
  missionId: "starship-flight-15",
  // An example: the first file, before the catch was known not flown, was
  // revision 1.
  revision: 2,
  name: "Starship Flight 15",
  launchSite: { name: "Starbase Pad 2" },
  vehicles: [
    { id: "booster", kind: "booster", name: "Super Heavy" },
    { id: "ship", kind: "ship", name: "Starship" },
    {
      id: "payload-batch",
      kind: "payload-batch",
      name: "Starlink V3 satellites",
      shownAtEvent: "deployment-end",
    },
  ],
  eventTimes: "published",
  events: [
    {
      name: "go-for-propellant-load",
      vehicleIds: ["booster", "ship"],
      missionClockSeconds: -3000,
      wording:
        "SpaceX Flight Director conducts poll and verifies GO for propellant load",
    },
    {
      name: "lox-load-start",
      vehicleIds: ["booster"],
      missionClockSeconds: -2133,
      wording: "Booster LOX (liquid oxygen) load underway",
    },
    {
      name: "fuel-load-start",
      vehicleIds: ["booster"],
      missionClockSeconds: -2130,
      wording: "Booster fuel (liquid methane) load underway",
    },
    {
      name: "lox-load-start",
      vehicleIds: ["ship"],
      missionClockSeconds: -2112,
      wording: "Ship LOX load underway",
    },
    {
      name: "fuel-load-start",
      vehicleIds: ["ship"],
      missionClockSeconds: -2111,
      wording: "Ship fuel load underway",
    },
    {
      name: "engine-chill-start",
      vehicleIds: ["booster", "ship"],
      missionClockSeconds: -1300,
      wording: "Raptor begins engine chill on booster and ship",
    },
    {
      name: "propellant-load-complete",
      vehicleIds: ["booster"],
      missionClockSeconds: -170,
      wording: "Booster propellant load complete",
    },
    {
      name: "propellant-load-complete",
      vehicleIds: ["ship"],
      missionClockSeconds: -130,
      wording: "Ship propellant load complete",
    },
    {
      name: "go-for-launch",
      vehicleIds: ["booster", "ship"],
      missionClockSeconds: -30,
      wording: "SpaceX flight director verifies GO for launch",
    },
    {
      name: "flame-diverter-activation",
      vehicleIds: ["booster"],
      missionClockSeconds: -17,
      wording: "Flame diverter activation",
    },
    {
      name: "ignition-sequence-start",
      vehicleIds: ["booster"],
      missionClockSeconds: -3,
      wording: "Booster engine startup command",
    },
    { name: "liftoff", vehicleIds: ["booster", "ship"], wording: "Liftoff" },
    {
      name: "max-q",
      vehicleIds: ["booster", "ship"],
      wording: "Max Q (moment of peak aerodynamic stress on the rocket)",
    },
    {
      name: "main-engine-cutoff",
      vehicleIds: ["booster"],
      wording: "Super Heavy MECO (most engines cut off)",
    },
    {
      name: "hot-staging",
      vehicleIds: ["booster", "ship"],
      wording: "Hot-staging (Starship Raptor ignition and stage separation)",
    },
    {
      name: "boostback-burn-start",
      vehicleIds: ["booster"],
      wording: "Super Heavy boostback burn start",
    },
    {
      name: "boostback-burn-end",
      vehicleIds: ["booster"],
      wording: "Super Heavy boostback burn shutdown",
    },
    {
      name: "landing-burn-start",
      vehicleIds: ["booster"],
      wording: "Super Heavy landing burn start",
    },
    {
      name: "catch",
      vehicleIds: ["booster"],
      wording: "Super Heavy landing burn shutdown and catch",
      flownState: "not-flown",
    },
    {
      name: "second-engine-cutoff-1",
      vehicleIds: ["ship"],
      wording: "Starship engine cutoff",
    },
    {
      name: "orbital-insertion-burn-start",
      vehicleIds: ["ship"],
      wording: "Starship orbital insertion burn start",
    },
    {
      name: "orbital-insertion-burn-end",
      vehicleIds: ["ship"],
      wording: "Starship orbital insertion burn shutdown",
    },
    {
      name: "deployment-start",
      vehicleIds: ["ship", "payload-batch"],
      wording: "Payload deploy start",
    },
    {
      name: "deployment-end",
      vehicleIds: ["ship", "payload-batch"],
      wording: "Payload deploy complete",
    },
    {
      name: "return-check-1",
      vehicleIds: ["ship"],
      missionClockSeconds: 5266,
      wording: "Early Hawaii Return Check",
    },
    {
      name: "return-check-2",
      vehicleIds: ["ship"],
      missionClockSeconds: 26135,
      wording: "Mid Chile Return Check",
    },
    {
      name: "return-check-3",
      vehicleIds: ["ship"],
      missionClockSeconds: 74515,
      wording: "Final Hawaii Return Check",
    },
    {
      name: "deorbit-burn-start",
      vehicleIds: ["ship"],
      wording: "Deorbit burn start",
    },
    {
      name: "deorbit-burn-end",
      vehicleIds: ["ship"],
      wording: "Deorbit burn shutdown",
    },
    { name: "entry", vehicleIds: ["ship"], wording: "Starship entry" },
    {
      name: "transonic",
      vehicleIds: ["ship"],
      wording: "Starship is transonic",
    },
    { name: "subsonic", vehicleIds: ["ship"], wording: "Starship is subsonic" },
    {
      name: "landing-burn-start",
      vehicleIds: ["ship"],
      wording: "Landing burn start",
    },
    { name: "landing-flip", vehicleIds: ["ship"], wording: "Landing flip" },
    {
      name: "landing-burn-engines-3-to-2",
      vehicleIds: ["ship"],
      wording: "Landing burn 3 to 2 engines",
    },
    {
      name: "landing-burn-engines-2-to-1",
      vehicleIds: ["ship"],
      wording: "Landing burn 2 to 1 engine",
    },
    {
      name: "catch",
      vehicleIds: ["ship"],
      wording: "Starship landing burn shutdown and catch",
    },
  ],
  generatedFromHistory: false,
  reviewed: true,
  // An example: SpaceX's webcast is an X broadcast embedded in its mission
  // page, and the record holds no address for it.
  officialStream: { url: "https://www.spacex.com/launches/starship-flight-15" },
  statusFile: STATUS_FILE_PATH,
};

/** An example instant: a few seconds before the status was written. */
const answeredAt = (secondsAfterTZero: number): number =>
  T_ZERO_MS + secondsAfterTZero * 1000;

const DAY_MS = 86_400_000;

/**
 * The booster's loss, as the record has it: a hand correction (the
 * record's `flown.handCorrections`), which ends the booster at 397 s, the
 * booster's end as read by hand from the webcast's mission clock,
 * two seconds after its planned catch. No source we read reported it.
 */
const BOOSTER_LOST = {
  kind: "vehicle-lost",
  reportedBy: "hand-correction",
  vehicleId: "booster",
  missionClockSeconds: 397,
} as const;

/**
 * The ship reported caught by the tower, as planned, at 21:20 UTC to the
 * minute, from the record's `plannedEndReached`.
 */
const SHIP_AS_PLANNED = {
  kind: "vehicle-as-planned",
  reportedBy: "hand-entered-report",
  vehicleId: "ship",
  event: "catch",
  reportedTime: {
    startMs: Date.parse("2026-11-14T21:20:00Z"),
    precision: "minute",
  },
} as const;

/**
 * The trajectory file once the hand correction has replaced the booster's
 * planned end: its second revision, which upgraded the booster.
 */
const CORRECTED_TRAJECTORIES = {
  path: trajectoryFilePath(2),
  revision: 2,
  upgraded: [{ vehicleId: "booster", revision: 2 }],
} as const;

/** The first trajectory file. */
const FIRST_TRAJECTORIES = {
  path: trajectoryFilePath(1),
  revision: 1,
  upgraded: [],
} as const;

/**
 * Flight 15's status in each state the status file must cover. The states
 * before liftoff are hypothetical: Flight 15 was not held or scrubbed as
 * far as the record says. So are the times of sources' answers, the
 * trajectory revisions and the mission file's revisions. The loss of the
 * booster is the record's.
 */
export const STATUSES = {
  /** Weeks ahead, with no T-zero from either timing source. */
  upcomingWithoutTZero: {
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    timingSource: "none",
    outcomes: [],
    sourcesLastAnsweredMs: {
      "spacex-mission-list": answeredAt(-30 * 86_400),
      "launch-library-2": answeredAt(-30 * 86_400 - 600),
    },
  },
  /** Days ahead, with Launch Library 2's scheduled time. */
  upcomingScheduled: {
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    timingSource: "launch-library-2",
    outcomes: [],
    sourcesLastAnsweredMs: {
      "spacex-mission-list": answeredAt(-3 * 86_400),
      "launch-library-2": answeredAt(-3 * 86_400 - 300),
    },
  },
  /** In the countdown, with SpaceX's countdown running. */
  upcomingCountdown: {
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    timingSource: "spacex-countdown",
    outcomes: [],
    trajectoryFile: FIRST_TRAJECTORIES,
    sourcesLastAnsweredMs: {
      "spacex-countdown": answeredAt(-1798),
      "spacex-mission-detail": answeredAt(-1920),
      "launch-library-2": answeredAt(-2050),
    },
  },
  /** In the countdown, held at T-40 minutes. */
  inAHold: {
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    hold: { missionClockSeconds: -2400 },
    timingSource: "spacex-countdown",
    outcomes: [],
    trajectoryFile: FIRST_TRAJECTORIES,
    sourcesLastAnsweredMs: {
      "spacex-countdown": answeredAt(-2398),
      "spacex-mission-detail": answeredAt(-2520),
      "launch-library-2": answeredAt(-2650),
    },
  },
  /**
   * Scrubbed on each of the two days before, and now scheduled again:
   * neither scrub concerns the current T-zero.
   */
  scrubbedTwice: {
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    timingSource: "launch-library-2",
    outcomes: [
      {
        kind: "scrub",
        reportedBy: "launch-library-2",
        canceledTZeroMs: T_ZERO_MS - 2 * DAY_MS,
      },
      {
        kind: "scrub",
        reportedBy: "spacex-mission-list",
        canceledTZeroMs: T_ZERO_MS - DAY_MS,
      },
    ],
    trajectoryFile: FIRST_TRAJECTORIES,
    sourcesLastAnsweredMs: {
      "spacex-countdown": answeredAt(-86_340),
      "spacex-mission-list": answeredAt(-43_200),
      "launch-library-2": answeredAt(-43_260),
    },
  },
  /** Just after liftoff, with nothing reported. */
  activeAtLiftoff: {
    lifecycleState: "Active",
    missionFileRevision: 1,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    timingSource: "spacex-countdown",
    outcomes: [],
    trajectoryFile: FIRST_TRAJECTORIES,
    sourcesLastAnsweredMs: {
      "spacex-countdown": answeredAt(5),
      "spacex-mission-detail": answeredAt(-40),
      "launch-library-2": answeredAt(-90),
    },
  },
  /**
   * At 05:30 UTC the next morning, when the record's facts were gathered:
   * the ship still flying, the booster's loss entered as a hand correction,
   * its trajectory corrected and the catch marked not flown in the mission
   * file's second revision.
   */
  active: {
    lifecycleState: "Active",
    missionFileRevision: 2,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    timingSource: "spacex-countdown",
    outcomes: [BOOSTER_LOST],
    trajectoryFile: CORRECTED_TRAJECTORIES,
    sourcesLastAnsweredMs: {
      "spacex-countdown": answeredAt(24_140),
      "spacex-mission-list": answeredAt(24_085),
      "spacex-mission-detail": answeredAt(24_101),
      "spacex-vehicle-tracker": answeredAt(24_143),
      "launch-library-2": answeredAt(23_980),
      celestrak: answeredAt(24_060),
    },
  },
  /** After the ship's catch, reported as planned. */
  ended: {
    lifecycleState: "Ended",
    missionFileRevision: 2,
    tZeroMs: T_ZERO_MS,
    tZeroPrecision: "second",
    outcomes: [BOOSTER_LOST, SHIP_AS_PLANNED],
    trajectoryFile: CORRECTED_TRAJECTORIES,
    sourcesLastAnsweredMs: {},
  },
} as const satisfies Record<string, MissionStatus>;

export const LIST_ENTRY: MissionListEntry = {
  missionId: "starship-flight-15",
  name: "Starship Flight 15",
  lifecycleState: "Active",
  tZeroMs: T_ZERO_MS,
  liveWindowEndMissionClockSeconds: LIVE_WINDOW_END_MISSION_CLOCK_SECONDS,
  missionFile: MISSION_FILE_PATH,
};
