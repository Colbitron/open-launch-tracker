import {
  identifier,
  orNull,
  text,
  type ReadResult,
  type ShapeCheck,
} from "../read-result";
import { correlationId, readSpaceXFile, type SpaceXFile } from "./spacex-file";

/**
 * One mission in the SpaceX mission list
 * (`https://content.spacex.com/api/spacex-website/launches-page-tiles`).
 * Text is passed through as SpaceX wrote it.
 */
export interface MissionListEntry {
  /**
   * The mission's address on spacex.com, which also names its mission detail
   * file. Kept verbatim, so it must be encoded to be placed in an address.
   */
  link: string;
  title: string;
  vehicle: string | null;
  launchSite: string | null;
  /** As SpaceX writes it; not interpreted. `null` in the Flight 15 snapshot. */
  launchDate: string | null;
  /** As SpaceX writes it; not interpreted. `null` in the Flight 15 snapshot. */
  launchTime: string | null;
  /**
   * Free text such as "upcoming". It lags by hours, so liftoff is taken from
   * the countdown file instead.
   */
  missionStatus: string;
  /** Joins the mission to its countdown file entry. */
  correlationId: string | null;
  returnSite: string | null;
}

/** More entries than this is reported, not walked. The list held 743 on 2026-11-14. */
const MAX_MISSIONS = 20_000;

/**
 * Reads the mission list: an array with one entry per mission. An empty
 * list is a shape change.
 *
 * The CMS behind it leaves unset fields `null` (Flight 15's `launchDate`,
 * `launchTime` and `shortTitle`), so every text field may be `null` except
 * the `link` the mission detail is fetched by, the `title` and the
 * `missionStatus`.
 */
export function readMissionList(
  input: unknown,
): ReadResult<MissionListEntry[], SpaceXFile> {
  return readSpaceXFile("missionList", input, (check, file) => {
    const missions: MissionListEntry[] = [];
    const entries = check.array(file, [], MAX_MISSIONS);
    if (!entries) return missions;
    // SpaceX lists every mission it has flown, so a list that suddenly holds
    // none is not a normal state: storing it would replace every mission.
    if (entries.length === 0) {
      check.report([], "an array of at least one mission", entries);
      return missions;
    }
    for (const [index, value] of entries.entries()) {
      // Each mission stands on its own: one that does not read is left out.
      const mission = check.entry(() => readMission(check, value, index));
      if (mission) missions.push(mission);
    }
    return missions;
  });
}

function readMission(
  check: ShapeCheck,
  value: unknown,
  index: number,
): MissionListEntry | undefined {
  const at = [index];
  const entry = check.object(value, at);
  if (!entry) return undefined;
  return {
    link: check.takeField(entry, at, "link", identifier),
    title: check.takeField(entry, at, "title", text),
    vehicle: check.takeField(entry, at, "vehicle", orNull(text)),
    launchSite: check.takeField(entry, at, "launchSite", orNull(text)),
    launchDate: check.takeField(entry, at, "launchDate", orNull(text)),
    launchTime: check.takeField(entry, at, "launchTime", orNull(text)),
    missionStatus: check.takeField(entry, at, "missionStatus", text),
    correlationId: check.takeField(
      entry,
      at,
      "correlationId",
      orNull(correlationId),
    ),
    returnSite: check.takeField(entry, at, "returnSite", orNull(text)),
  };
}
