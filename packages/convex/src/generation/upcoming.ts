/**
 * The generation job's rules, pure: from what the SpaceX and Launch Library
 * 2 jobs store, which missions are Upcoming, what each is made from, and
 * the record the flight-model library assembles for it. `convex/generation.ts`
 * reads the stores and keeps what this returns; `scripts/compose-status.ts`
 * runs the same function over exported tables.
 */
import {
  applyOverlay,
  assembleMissionRecord,
  drawAscentToStaging,
  generateEvents,
  layLaunchDirectionAndOrbit,
  readMissionDisplay,
  readMissionPlan,
  repeatedSpaceXTitles,
  starlinkGroupOfLaunchName,
  starlinkGroupOfLink,
  type GenerationReport,
  type LaunchWithMeasuredOrbit,
  type SpaceXTimelines,
} from "@open-launch-tracker/flight-model";
import {
  launchWithMeasuredOrbitOf,
  type MeasuredOrbitForRule1,
} from "../celestrak/measured-orbit";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import {
  matchLaunchesToMissions,
  type UnmatchedLaunchReason,
  type UnmatchedMissionReason,
} from "../launch-matching";
import { LIFTOFF_READ_DELAY_MS } from "../live-timing";
import type { GenerationReferences } from "../publisher/data-folder";
import type {
  CountdownEntry,
  MissionDetail,
  MissionListEntry,
} from "../spacex";
import { missionTiming, type MissionTiming } from "./t-zero";

/**
 * The rockets of the missions the site is to have: "Every Upcoming SpaceX
 * mission: Falcon 9, Falcon Heavy and Starship" (product.md, "MVP
 * missions"), by the name SpaceX's mission list gives (`vehicle`).
 */
export const ROCKETS_ON_THE_SITE: ReadonlySet<string> = new Set([
  "Falcon 9",
  "Falcon Heavy",
  "Starship",
]);

/** SpaceX's mission list's status of a mission that has not flown. It lags after liftoff (data-sources.md). */
const UPCOMING_STATUS = "upcoming";

/**
 * Whether a listed mission may be Upcoming, before its T-zero is known: a
 * rocket the site has, and SpaceX's status `upcoming`. Only such missions'
 * details are read. Whether it is Upcoming also needs no liftoff to be
 * known (`liftoffState`), since the status lags by hours after liftoff.
 */
export function mayBeUpcoming(entry: MissionListEntry): boolean {
  return (
    entry.missionStatus === UPCOMING_STATUS &&
    entry.vehicle !== null &&
    ROCKETS_ON_THE_SITE.has(entry.vehicle)
  );
}

/**
 * Whether a liftoff is known, for a mission SpaceX still gives as upcoming
 * (GLOSSARY.md, Upcoming: "a mission that has not yet lifted off"). The job
 * does not decide liftoff; it reads the one sign the spec gives,
 * data-sources.md's "Take liftoff from the countdown file":
 * - `upcoming`: no T-zero, or one still to come;
 * - `liftedOff`: the countdown file's own T-zero, not paused, has come, and
 *   the file was fetched at least `LIFTOFF_READ_DELAY_MS` after it, the
 *   countdown interpreter's delay, so that a file fetched before T-zero,
 *   by a fetch job that has stopped or before a hold was fetched, is not
 *   taken to show a liftoff; the mission leaves the run;
 * - `pastStatedTZero`: the T-zero has come, but it is Launch Library 2's
 *   scheduled time, or the countdown file marks the clock paused, or the
 *   file has not been fetched that long after it, so a hold or a scrub may
 *   be why; live-mode.md keeps a scrubbed mission Upcoming until a new
 *   T-zero is published. The mission stays in the run, its record still
 *   made, with a `past-stated-t-zero` report.
 * `countdownFetchedAt` is when the stored countdown file was last fetched
 * (`storedFetchedAt`): when its answer came, or its store finished, which
 * is later than the request's start the interpreter measures from. The
 * countdown interpreter is to replace this with its own reading of holds,
 * scrubs and liftoffs.
 */
export function liftoffState(
  timing: MissionTiming,
  presentMs: number,
  countdownFetchedAt: number | null,
): "upcoming" | "liftedOff" | "pastStatedTZero" {
  if (timing.tZeroMs === undefined || timing.tZeroMs > presentMs) {
    return "upcoming";
  }
  return timing.source === "countdown" &&
    !timing.countdownPaused &&
    countdownFetchedAt !== null &&
    countdownFetchedAt >= timing.tZeroMs + LIFTOFF_READ_DELAY_MS
    ? "liftedOff"
    : "pastStatedTZero";
}

/** One document of the stored mission list, listed or not. */
export interface StoredListEntry {
  link: string;
  occurrence: number;
  listed: boolean;
  entry: MissionListEntry;
}

/** One stored Launch Library 2 launch. */
export interface StoredLaunch {
  launchId: string;
  changedAt: number;
  launch: LaunchLibrary2Launch;
}

/** A stored mission detail, complete. */
export interface StoredDetail {
  /** The request whose content is stored (`storedVersion`). */
  version: number;
  changedAt: number;
  detail: MissionDetail;
}

/** A match of a launch to a mission, as a run keeps it. */
export interface KeptMatch {
  link: string;
  launchId: string;
}

/** Everything one run reads from the stores, besides the data folder. */
export interface GenerationInputs {
  /** The present: Upcoming is judged against it. */
  presentMs: number;
  /**
   * The whole stored mission list, unlisted entries too, from one store
   * (`version`); `readInFull` is false when that store was of an answer
   * read only partly.
   */
  missionList: {
    version: number;
    readInFull: boolean;
    /** When the stored list was last fetched (`storedFetchedAt`): an answer stored, or the same as one that was. */
    fetchedAt: number | null;
    entries: readonly StoredListEntry[];
  };
  /** The listed countdown entries, or `null` while the file is not completely stored. */
  countdown: {
    version: number;
    fetchedAt: number | null;
    entries: readonly CountdownEntry[];
  } | null;
  /** Every stored launch. */
  launches: readonly StoredLaunch[];
  /** The stored details of the missions `mayBeUpcoming` allows, by link. */
  details: ReadonlyMap<string, StoredDetail>;
  /** The matches of the latest run whose mission list read in full, held while this one's did not. */
  heldMatches: { runId: string; matches: readonly KeptMatch[] } | null;
  /**
   * The CelesTrak job's measured orbit documents that rule 1 may take a
   * similar launch from: those of launches from the pads of the Upcoming
   * missions whose links name a Starlink group, from a little over 90 days
   * before the present (`MEASURED_ORBITS_READ_FROM_MS`). Absent reads as
   * none.
   */
  measuredOrbits?: readonly MeasuredOrbitForRule1[];
}

/**
 * How long before the present a run reads measured orbits from: the 90 days
 * a similar launch may be older than its mission (`SIMILAR_LAUNCH_MAX_AGE_MS`
 * in the flight model), and 7 days more for a mission still in the run
 * past its stated T-zero. Rule 1 holds each to its own 90 days.
 */
export const MEASURED_ORBITS_READ_FROM_MS = 97 * 86_400_000;

/** A report kept with a mission: the library's, or the job's own. */
export interface KeptReport {
  code: string;
  severity: "left-out" | "refused" | "note";
  message: string;
  /** The timeline entries it concerns, with SpaceX's wording and time as written. */
  entries: {
    timeline: string;
    entryId: number;
    wording: string;
    spacexTime: string;
  }[];
  vehicleIds: string[];
}

/** The job's own report codes, apart from the library's, each with its one severity. */
export const JOB_REPORT_SEVERITIES = {
  "no-mission-detail": "note",
  "list-entry-not-one": "refused",
  "hand-written-record": "note",
  "matches-held": "note",
  "no-launch-library-2-match": "note",
  "past-stated-t-zero": "note",
  "refused-by-a-reader": "refused",
  "record-too-large": "refused",
} as const satisfies Readonly<Record<string, KeptReport["severity"]>>;

type JobReportCode = keyof typeof JOB_REPORT_SEVERITIES;

const jobReport = (code: JobReportCode, message: string): KeptReport => ({
  code,
  severity: JOB_REPORT_SEVERITIES[code],
  message,
  entries: [],
  vehicleIds: [],
});

const kept = (report: GenerationReport): KeptReport => ({
  code: report.code,
  severity: report.severity,
  message: report.message,
  entries: report.entries.map(({ timeline, entryId, wording, spacexTime }) => ({
    timeline,
    entryId,
    wording,
    spacexTime,
  })),
  vehicleIds: [...report.vehicleIds],
});

/**
 * What one Upcoming mission got:
 * - `generated`: a record, with the library's reports;
 * - `refused`: the library, or the job, held it, with every reason;
 * - `awaitingDetail`: no mission detail is stored, so it has no events, and
 *   no record is made;
 * - `handWritten`: data/missions/ has its record, which is the truth for it.
 */
export type MissionOutcome =
  "generated" | "refused" | "awaitingDetail" | "handWritten";

/** What a mission was made from: each input's identity, with the value to digest. */
export interface MissionInputs {
  /** The list entry, from the mission list's store `version`. */
  listEntry: { version: number; value: MissionListEntry } | null;
  detail: { version: number; changedAt: number; value: MissionDetail } | null;
  countdown: { version: number; value: CountdownEntry } | null;
  launch: {
    launchId: string;
    changedAt: number;
    value: LaunchLibrary2Launch;
  } | null;
  /** The overlay's file and text, where the mission has one. */
  overlay: { file: string; text: string } | null;
  /**
   * The measured orbits rule 1 was given for the mission: those of launches
   * matched to a link of the same Starlink group (`similarLaunchFor` then
   * holds them to its pad and 90 days). Absent where none was given, as for
   * a mission whose link names no group.
   */
  measuredOrbits?: readonly MeasuredOrbitForRule1[];
  /**
   * When the mission list and the countdown file were last fetched, as
   * stored: each input is read on its own, and a fetch job that stopped
   * leaves old data that only these show.
   */
  fetchedAt: { missionList: number | null; countdown: number | null };
}

export interface MissionResult {
  link: string;
  outcome: MissionOutcome;
  timing: {
    source: MissionTiming["source"];
    tZeroUtc: string | null;
    precision: string | null;
    /** The T-zero has come with no liftoff known (`liftoffState`). */
    pastStatedTZero: boolean;
    why: string[];
  };
  reports: KeptReport[];
  /** The record, as JSON text with a final line break, for `generated` alone. */
  recordText: string | null;
  inputs: MissionInputs;
}

/** An alert the job raises, once: the key identifies the condition, and its row is never raised twice. */
export interface GenerationAlert {
  kind: "unmappedWording" | "matchNeedsAPerson";
  /** Without anything volatile, so the same condition finds its row. */
  key: string;
  message: string;
}

export interface GenerationResult {
  matching: {
    /** True when the mission list read only partly, and the matches are an earlier run's. */
    held: boolean;
    heldFrom: string | null;
    /** The matches used. */
    matches: KeptMatch[];
  };
  /** One for each Upcoming mission, in the order of their links. */
  missions: MissionResult[];
  /** Missions SpaceX still lists as upcoming whose countdown T-zero has come, unpaused: lifted off. */
  pastTZero: { link: string; tZeroUtc: string }[];
  /** Listed missions SpaceX gives as upcoming on a rocket the site does not have. */
  otherRockets: { link: string; vehicle: string | null }[];
  /**
   * Every listed link the run did not generate, and why: the run stamps
   * the kept row of each with it (a link it finds on no listed entry is
   * `notListed`, which only the store can tell).
   */
  notConsidered: NotConsidered[];
  /** The missions refused, each with its refusing reports. */
  refused: { link: string; reasons: { code: string; message: string }[] }[];
  /** Matching reasons that raised no alert because they are routine for now, each with why. */
  matchingNotAlerted: { launchId: string; reason: string; why: string }[];
  alerts: GenerationAlert[];
}

/** Why a run did not consider a mission. */
export interface NotConsidered {
  link: string;
  reason: "liftedOff" | "statusNotUpcoming" | "otherRocket" | "notListed";
  note: string;
}

/**
 * Launch Library 2's statuses that are not firm: "To Be Determined" (2)
 * and "To Be Confirmed" (8), by their ids in its list.
 */
const NOT_FIRM_STATUSES: ReadonlySet<number> = new Set([2, 8]);
/** Launch Library 2's `net_precision` ids from "Second" (0) to "Day" (5); every later one is coarser than a day. */
const LAST_DAY_PRECISION_ID = 5;

/**
 * Why a launch naming a link SpaceX does not list raises no alert, or
 * `null` when it does: a launch Launch Library 2's editors list before
 * SpaceX does, as Starlink launches are, is routine while its `net` is to
 * come and it is not firm, or known only to coarser than a day.
 */
function routineUnlisted(
  launch: LaunchLibrary2Launch,
  presentMs: number,
): string | null {
  if (launch.scheduledTZeroMs <= presentMs) return null;
  const precision = launch.scheduledTZeroPrecision;
  const coarse = precision === null || precision.id > LAST_DAY_PRECISION_ID;
  const notFirm = NOT_FIRM_STATUSES.has(launch.status.id);
  if (!coarse && !notFirm) return null;
  return `its net, ${new Date(launch.scheduledTZeroMs).toISOString()}, is still to come and ${[
    ...(notFirm ? [`its status is "${launch.status.name}"`] : []),
    ...(coarse
      ? [
          precision === null
            ? "its precision is not given"
            : `its precision is "${precision.name}", coarser than a day`,
        ]
      : []),
  ].join(" and ")}: SpaceX may list the mission later`;
}

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A reason of the matching that wants a person; `null` for one that is normal for a while. */
function matchingAlert(
  launchId: string,
  reason: UnmatchedLaunchReason,
): GenerationAlert | null {
  const launch = `Launch Library 2's launch ${launchId}`;
  switch (reason.kind) {
    case "noMissionAddress":
      return null;
    case "noMissionWithLink":
      return {
        kind: "matchNeedsAPerson",
        key: `match:${launchId}:noMissionWithLink:${JSON.stringify(reason.links)}`,
        message: `${launch} names SpaceX's mission page for ${reason.links.map((link) => JSON.stringify(link)).join(", ")}, which no mission on SpaceX's stored mission list has, so it is matched to no mission and gives none a T-zero. Either the editors' address is not SpaceX's key, as for four launches in the check of 2026-11-16, or SpaceX does not list the mission.`,
      };
    case "severalMissions":
      return {
        kind: "matchNeedsAPerson",
        key: `match:${launchId}:severalMissions:${JSON.stringify(reason.links)}`,
        message: `${launch} names SpaceX's pages for several missions on the stored mission list (${reason.links.map((link) => JSON.stringify(link)).join(", ")}), so it is matched to none of them.`,
      };
    case "linkOnSeveralMissions":
      return {
        kind: "matchNeedsAPerson",
        key: `match:${launchId}:linkOnSeveralMissions:${JSON.stringify(reason.link)}`,
        message: `${launch} names SpaceX's page for ${JSON.stringify(reason.link)}, a link that ${String(reason.missions)} entries of the stored mission list share, so it is matched to none of them.`,
      };
    case "missionNamedByOtherLaunches":
      return {
        kind: "matchNeedsAPerson",
        key: `match:${launchId}:missionNamedByOtherLaunches:${JSON.stringify(reason.link)}:${JSON.stringify([...reason.launchIds].sort(byCodeUnits))}`,
        message: `${launch} and ${reason.launchIds.join(", ")} all name SpaceX's page for ${JSON.stringify(reason.link)}, so none of them is matched to it.`,
      };
  }
}

/** The library's timelines from a stored detail: each entry's id, time and description as SpaceX wrote them. */
function timelinesOf(detail: MissionDetail): SpaceXTimelines {
  const raw = (entries: MissionDetail["preLaunchTimeline"]) =>
    entries === null
      ? null
      : entries.map(({ id, time, description }) => ({ id, time, description }));
  return {
    preLaunchTimeline: raw(detail.preLaunchTimeline),
    postLaunchTimeline: raw(detail.postLaunchTimeline),
  };
}

/**
 * The run: matches the launches to the missions, finds the Upcoming
 * missions and generates each, one at a time, so that one refused stops no
 * other. `sha256Hex` keys the alert of an unmapped wording, which can be
 * long. Throws only for a fault of the code; nothing a store holds makes
 * it throw.
 */
export async function generateUpcoming(
  inputs: GenerationInputs,
  references: GenerationReferences,
  sha256Hex: (text: string) => Promise<string>,
): Promise<GenerationResult> {
  const alerts = new Map<string, GenerationAlert>();
  const raise = (alert: GenerationAlert | null) => {
    if (alert !== null && !alerts.has(alert.key)) alerts.set(alert.key, alert);
  };

  // Every stored launch and the whole mission list, unlisted entries too,
  // so that every candidate can contest a match ("Matching a launch to a
  // SpaceX mission", "Left to the generation job").
  const fresh = matchLaunchesToMissions(
    inputs.launches.map(({ launch }) => launch),
    inputs.missionList.entries.map(({ entry }) => entry),
  );
  const held = !inputs.missionList.readInFull;
  const matches: KeptMatch[] = held
    ? [...(inputs.heldMatches?.matches ?? [])]
    : fresh.matches.map(({ launch, mission }) => ({
        link: mission.link,
        launchId: launch.id,
      }));
  // A partly read list can make an ambiguity look like none, or none like
  // one, so nothing about the matching is alerted from it.
  const matchingNotAlerted: GenerationResult["matchingNotAlerted"] = [];
  if (!held) {
    for (const { launch, reason } of fresh.unmatchedLaunches) {
      if (reason.kind === "noMissionWithLink") {
        const routine = routineUnlisted(launch, inputs.presentMs);
        if (routine !== null) {
          matchingNotAlerted.push({
            launchId: launch.id,
            reason: `noMissionWithLink: ${reason.links.join(", ")}`,
            why: routine,
          });
          continue;
        }
      }
      raise(matchingAlert(launch.id, reason));
    }
    for (const { launch, mission, addressesNamingNoMission } of fresh.matches) {
      if (addressesNamingNoMission.length === 0) continue;
      raise({
        kind: "matchNeedsAPerson",
        key: `match:${launch.id}:addressesNamingNoMission:${JSON.stringify(addressesNamingNoMission)}`,
        message: `Launch Library 2's launch ${launch.id} is matched to ${JSON.stringify(mission.link)}, and also names ${addressesNamingNoMission.map((address) => JSON.stringify(address)).join(", ")}, which name no mission on SpaceX's stored mission list.`,
      });
    }
  }
  const launchOf = new Map(
    inputs.launches.map((stored) => [stored.launchId, stored]),
  );
  const matchedLaunch = new Map(
    matches.map(({ link, launchId }) => [link, launchOf.get(launchId) ?? null]),
  );
  // Rule 1's launches: a measured orbit is used only where this run's
  // matching pairs its launch with its link, as it pairs an Upcoming
  // mission with its launch.
  const matchedPairs = new Set(
    matches.map(({ link, launchId }) => `${link} ${launchId}`),
  );
  const measuredOrbits = (inputs.measuredOrbits ?? []).filter(
    ({ spacexLink, launchId }) =>
      spacexLink !== null && matchedPairs.has(`${spacexLink} ${launchId}`),
  );
  const unmatchedReason = new Map<string, UnmatchedMissionReason>();
  for (const { mission, reason } of fresh.unmatchedMissions) {
    if (!unmatchedReason.has(mission.link)) {
      unmatchedReason.set(mission.link, reason);
    }
  }

  const listed = inputs.missionList.entries.filter(({ listed }) => listed);
  // A title is repeated when it would name two or more listed missions.
  const repeatedTitles = repeatedSpaceXTitles(
    listed.map(({ link, entry }) => ({ link, title: entry.title })),
  );
  const byLink = new Map<string, StoredListEntry[]>();
  for (const stored of listed) {
    byLink.set(stored.link, [...(byLink.get(stored.link) ?? []), stored]);
  }
  const countdownOf = new Map(
    (inputs.countdown?.entries ?? []).map((entry) => [
      entry.correlationId,
      entry,
    ]),
  );

  const missions: MissionResult[] = [];
  const pastTZero: GenerationResult["pastTZero"] = [];
  const otherRockets: GenerationResult["otherRockets"] = [];
  const notConsidered: NotConsidered[] = [];
  for (const [link, entries] of [...byLink].sort(([a], [b]) =>
    byCodeUnits(a, b),
  )) {
    const candidates = entries.filter(
      ({ entry }) => entry.missionStatus === UPCOMING_STATUS,
    );
    if (candidates.length === 0) {
      notConsidered.push({
        link,
        reason: "statusNotUpcoming",
        note: `SpaceX's mission list gives its status as ${entries.map(({ entry }) => JSON.stringify(entry.missionStatus)).join(", ")}, not "upcoming"`,
      });
      continue;
    }
    if (!candidates.some(({ entry }) => mayBeUpcoming(entry))) {
      const vehicle = candidates[0]?.entry.vehicle ?? null;
      otherRockets.push({ link, vehicle });
      notConsidered.push({
        link,
        reason: "otherRocket",
        note: `SpaceX's mission list gives its rocket as ${JSON.stringify(vehicle)}, which the site does not have`,
      });
      continue;
    }
    const [first] = entries;
    if (first === undefined) continue;
    const { entry } = first;
    const countdownEntry =
      entry.correlationId === null
        ? null
        : (countdownOf.get(entry.correlationId) ?? null);
    const launch = matchedLaunch.get(link) ?? null;
    const timing = missionTiming(countdownEntry, launch?.launch ?? null);
    const state = liftoffState(
      timing,
      inputs.presentMs,
      inputs.countdown?.fetchedAt ?? null,
    );
    if (state === "liftedOff") {
      const tZeroUtc = timing.tZero?.utc ?? "";
      pastTZero.push({ link, tZeroUtc });
      notConsidered.push({
        link,
        reason: "liftedOff",
        note: `SpaceX's countdown file gives T-zero ${tZeroUtc}, not paused, and it has come, in a file fetched at least ${String(LIFTOFF_READ_DELAY_MS / 1000)} s after it: lifted off, by data-sources.md's "Take liftoff from the countdown file"`,
      });
      continue;
    }
    const detail = inputs.details.get(link) ?? null;
    const overlay = references.overlays.get(link);
    const overlayText = references.overlayTexts.get(link);
    const group = starlinkGroupOfLink(link);
    // A Starship is compared with earlier Starship flights, whose links
    // name no Starlink group: every document with a Starship's facts.
    const sameGroup =
      entry.vehicle === "Starship"
        ? measuredOrbits.filter(({ starship }) => starship !== undefined)
        : group === undefined
          ? []
          : measuredOrbits.filter(
              ({ spacexLink }) =>
                spacexLink !== null &&
                starlinkGroupOfLink(spacexLink) === group,
            );
    const missionInputs: MissionInputs = {
      listEntry:
        entries.length === 1
          ? { version: inputs.missionList.version, value: entry }
          : null,
      detail:
        detail === null
          ? null
          : {
              version: detail.version,
              changedAt: detail.changedAt,
              value: detail.detail,
            },
      countdown:
        countdownEntry === null || inputs.countdown === null
          ? null
          : { version: inputs.countdown.version, value: countdownEntry },
      launch:
        launch === null
          ? null
          : {
              launchId: launch.launchId,
              changedAt: launch.changedAt,
              value: launch.launch,
            },
      overlay:
        overlay === undefined || overlayText === undefined
          ? null
          : { file: overlay.file, text: overlayText },
      fetchedAt: {
        missionList: inputs.missionList.fetchedAt,
        countdown: inputs.countdown?.fetchedAt ?? null,
      },
      ...(sameGroup.length === 0 ? {} : { measuredOrbits: sameGroup }),
    };
    const result = generateOne({
      link,
      entries,
      detail,
      timing,
      pastStatedTZero: state === "pastStatedTZero",
      launch,
      unmatched: unmatchedReason.get(link) ?? null,
      held,
      heldFrom: inputs.heldMatches?.runId ?? null,
      references,
      repeatedTitles,
      inputs: missionInputs,
    });
    missions.push(result);
    for (const report of result.reports) {
      if (report.code !== "unmapped-wording") continue;
      const [where] = report.entries;
      if (where === undefined) continue;
      const wording = where.wording;
      raise({
        kind: "unmappedWording",
        key: `unmappedWording:${await sha256Hex(wording)}`,
        message: `SpaceX's mission detail for ${JSON.stringify(link)} has a timeline entry whose description data/event-names.json does not map: ${JSON.stringify(wording)} (${where.timeline}, entry ${String(where.entryId)}, at ${JSON.stringify(where.spacexTime)}). The entry is left out of the generated record and the rest of the mission is generated; this alert is raised once for the wording, whichever mission has it. Map the wording in data/event-names.json, or mark it ignored.`,
      });
    }
  }

  return {
    matching: {
      held,
      heldFrom: held ? (inputs.heldMatches?.runId ?? null) : null,
      matches,
    },
    missions,
    pastTZero,
    otherRockets,
    notConsidered,
    refused: missions
      .filter(({ outcome }) => outcome === "refused")
      .map(({ link, reports }) => ({
        link,
        reasons: reports
          .filter(({ severity }) => severity === "refused")
          .map(({ code, message }) => ({ code, message })),
      })),
    matchingNotAlerted,
    alerts: [...alerts.values()],
  };
}

function generateOne({
  link,
  entries,
  detail,
  timing,
  pastStatedTZero,
  launch,
  unmatched,
  held,
  heldFrom,
  references,
  repeatedTitles,
  inputs,
}: {
  link: string;
  entries: readonly StoredListEntry[];
  detail: StoredDetail | null;
  timing: MissionTiming;
  pastStatedTZero: boolean;
  launch: StoredLaunch | null;
  unmatched: UnmatchedMissionReason | null;
  held: boolean;
  heldFrom: string | null;
  references: GenerationReferences;
  repeatedTitles: ReadonlyMap<string, readonly string[]>;
  inputs: MissionInputs;
}): MissionResult {
  const reports: KeptReport[] = [];
  const result = (
    outcome: MissionOutcome,
    recordText: string | null = null,
  ): MissionResult => ({
    link,
    outcome,
    timing: {
      source: timing.source,
      tZeroUtc: timing.tZero?.utc ?? null,
      precision: timing.tZero?.precision ?? null,
      pastStatedTZero,
      why: timing.why,
    },
    reports,
    recordText,
    inputs,
  });
  if (held) {
    reports.push(
      jobReport(
        "matches-held",
        heldFrom === null
          ? "SpaceX's stored mission list was read only partly, and no earlier run read it in full, so no launch is matched to any mission in this run."
          : `SpaceX's stored mission list was read only partly, so the matches are those of run ${heldFrom}, the latest whose list read in full.`,
      ),
    );
  }
  if (pastStatedTZero) {
    reports.push(
      jobReport(
        "past-stated-t-zero",
        `The T-zero stated, ${timing.tZero?.utc ?? ""} from ${timing.source !== "countdown" ? "Launch Library 2's scheduled time" : timing.countdownPaused ? "SpaceX's countdown file, which marks the clock paused" : `SpaceX's countdown file, not paused, but last fetched ${inputs.fetchedAt.countdown === null ? "at a time not known" : new Date(inputs.fetchedAt.countdown).toISOString()}, not ${String(LIFTOFF_READ_DELAY_MS / 1000)} s after it, so no fetch shows it has passed`}, has come, and no liftoff is known: a hold or a scrub may be why, or a fetch job that stopped, which this job does not judge, so the mission stays in the run and its record is still made.`,
      ),
    );
  }
  if (launch === null) {
    reports.push(
      jobReport(
        "no-launch-library-2-match",
        held
          ? "No Launch Library 2 launch is matched to the mission among the matches held."
          : unmatched === null || unmatched.kind === "noLaunch"
            ? "No Launch Library 2 launch names the mission; that is normal until its editors add SpaceX's page for it."
            : `No Launch Library 2 launch is matched to the mission: ${unmatched.kind === "severalLaunches" ? `several launches name it (${unmatched.launchIds.join(", ")})` : unmatched.kind === "linkOnSeveralMissions" ? `its link is on ${String(unmatched.missions)} entries of the list` : `the one launch naming it, ${unmatched.launchId}, names other missions too (${unmatched.links.join(", ")})`}; the run's alerts say so.`,
      ),
    );
  }
  if (references.handWritten.has(link)) {
    reports.push(
      jobReport(
        "hand-written-record",
        `data/missions/${link}.json is the hand-written record of this mission, which is the truth for it, so nothing is generated.`,
      ),
    );
    return result("handWritten");
  }
  if (entries.length !== 1) {
    reports.push(
      jobReport(
        "list-entry-not-one",
        `SpaceX's stored mission list has ${String(entries.length)} listed entries with the link ${JSON.stringify(link)}; the record takes the mission's title, rocket and sites from exactly one.`,
      ),
    );
    return result("refused");
  }
  if (detail === null) {
    reports.push(
      jobReport(
        "no-mission-detail",
        "No mission detail is stored for the mission, so there are no event times, and no record is made: none is invented. The SpaceX job stores details only once reading them is switched on (stage 2).",
      ),
    );
    return result("awaitingDetail");
  }

  const [{ entry }] = entries as [StoredListEntry];
  const overlay = references.overlays.get(link);
  const events = generateEvents(
    {
      rocket: entry.vehicle ?? "",
      timelines: timelinesOf(detail.detail),
      hasTZero: timing.tZero !== undefined,
    },
    { eventCatalog: references.eventCatalog, wordings: references.wordings },
    overlay?.overlay,
  );
  const assembled = assembleMissionRecord(
    {
      link,
      listEntry: {
        title: entry.title,
        vehicle: entry.vehicle ?? "",
        launchSite: entry.launchSite ?? "",
        returnSite: entry.returnSite,
        missionStatus: entry.missionStatus,
      },
      events,
      tZero: timing.tZero ?? { why: timing.why.join("; ") },
      repeatedTitles,
    },
    {
      eventCatalog: references.eventCatalog,
      sites: references.sites,
      siteNames: references.siteNames,
    },
  );
  reports.unshift(...assembled.reports.map(kept));
  if (assembled.refused) return result("refused");
  const overlaid =
    overlay === undefined
      ? assembled
      : applyOverlay(assembled.record, overlay.overlay, {
          eventCatalog: references.eventCatalog,
          sites: references.sites,
        });
  if (overlaid !== assembled) {
    reports.splice(assembled.reports.length, 0, ...overlaid.reports.map(kept));
  }
  if (overlaid.refused) return result("refused");
  let at =
    assembled.reports.length +
    (overlaid === assembled ? 0 : overlaid.reports.length);

  // Rules 1 and 2 of the spec's "Launch direction and target orbit", in
  // order (the flight model's layLaunchDirectionAndOrbit): an Upcoming
  // Falcon 9 to a droneship takes the orbit of the newest similar launch
  // with a measured orbit, same pad and same Starlink group within 90 days,
  // or else the row the table of known orbits has for it, unless its
  // overlay gives a plan of its own. An Upcoming Starship to be caught
  // takes the newest earlier Starship flight's from the same pad within 90
  // days, only where the two agree in Starlink group, return site, events
  // after liftoff and deorbit burn.
  const launchesWithMeasuredOrbits = (inputs.measuredOrbits ?? []).flatMap(
    (document): LaunchWithMeasuredOrbit[] => {
      const usable = launchWithMeasuredOrbitOf(document);
      return usable === undefined ? [] : [usable];
    },
  );
  // A Starship's Starlink group is in Launch Library 2's mission name, such
  // as "Starlink Group 31-3 (Starship Flight 16)"; its return site is
  // SpaceX's list's.
  const starlinkGroup = starlinkGroupOfLaunchName(
    launch?.launch.mission?.name ?? "",
  );
  const laid = layLaunchDirectionAndOrbit(
    { record: overlaid.record, plan: overlaid.plan },
    {
      launchesWithMeasuredOrbits,
      ...(entry.vehicle === "Starship"
        ? {
            starship: {
              returnSite: entry.returnSite,
              ...(starlinkGroup === undefined ? {} : { starlinkGroup }),
            },
          }
        : {}),
    },
    {
      eventCatalog: references.eventCatalog,
      sites: references.sites,
      droneshipPositions: references.droneshipPositions,
      knownOrbits: references.knownOrbits,
      profiles: references.profiles,
    },
  );
  reports.splice(at, 0, ...laid.reports.map(kept));
  at += laid.reports.length;
  if (laid.refused) return result("refused");

  // Rule 3: a mission neither rule laid an orbit into is drawn as far as
  // staging, on a heading from Launch Library 2's orbit type or its pad's
  // usual direction, marked approximate, unless its overlay gives a plan of
  // its own (the flight model's drawAscentToStaging). One that rule 1 or 2
  // laid in has a plan, which rule 3 leaves alone.
  const orbitType = launch?.launch.mission?.orbit?.abbrev;
  const staged = drawAscentToStaging(
    { record: laid.record, plan: laid.plan },
    {
      ...(launch === null ? {} : { launchId: launch.launchId }),
      ...(orbitType === undefined ? {} : { orbitType }),
    },
    {
      eventCatalog: references.eventCatalog,
      sites: references.sites,
      usualLaunchDirections: references.usualLaunchDirections,
      knownOrbits: references.knownOrbits,
      profiles: references.profiles,
    },
  );
  reports.splice(at, 0, ...staged.reports.map(kept));
  if (staged.refused) return result("refused");

  // The library's assembly marks every record generated from history, as
  // it was written for past missions; this one is generated before the
  // mission flies, which the format says with `fromHistory` false. The
  // marker stays, so the page notes that the mission has not been
  // reviewed, as for one generated from history. The record is read again by the library's readers with it, as a file would
  // be, so that what is kept is what the publisher's readers accept.
  const record = {
    ...staged.record,
    generated: {
      ...(staged.record.generated as Record<string, unknown>),
      fromHistory: false,
    },
  };
  const recordText = `${JSON.stringify(record, null, 2)}\n`;
  try {
    const reread = JSON.parse(recordText) as unknown;
    readMissionDisplay(
      reread,
      readMissionPlan(reread, {
        eventCatalog: references.eventCatalog,
        sites: references.sites,
      }),
    );
  } catch (error) {
    reports.push(
      jobReport(
        "refused-by-a-reader",
        `The record, marked as generated before the mission flies, is refused by the library's readers: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return result("refused");
  }
  return result("generated", recordText);
}
