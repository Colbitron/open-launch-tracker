/**
 * Where the published files are: the one setting that says so, and the
 * convention for paths within the published area. Nothing else in the site
 * builds the address of a published file.
 *
 * The setting, `PUBLISHED_FILES_ADDRESS`, is fixed when the site is built
 * (src/env.ts). It is the address under which the published files are
 * served, on the site's own origin or another:
 *
 *     /published/                              the default: the site's own origin
 *     https://data.openlaunchtracker.org/      another origin
 *
 * The published area this build reads is the folder under it named for the
 * major version of the files this build understands, as the flight-model
 * library's README recommends ("Introducing a new version"):
 *
 *     /published/v1/
 *
 * Within the area, a publisher must keep to this layout:
 *
 *     missions.json                            the mission list
 *     sources.json                             the sources file
 *     missions/<mission id>/mission.json       each mission's mission file
 *
 * Those three are found from the area and a mission's identity alone, so
 * their places are fixed. Every other file is found through a path that
 * another file gives (the mission file's `statusFile`, the status file's
 * `trajectoryFile.path`), and must lie within the mission's own folder,
 * `missions/<mission id>/`, at any depth; `missions/<mission id>/status.json`
 * and `missions/<mission id>/trajectories-<revision>.json` are the layout
 * the library's README recommends for them. The rule is the page's, not
 * the library's: a status file carries no mission identity, so a mission
 * file that named another mission's status file would show that mission's
 * state under this one's name. A page treats a path outside the folder as
 * files that do not agree, and asks for nothing there.
 */
import { isMissionId } from "#lib/mission-address.js";

/** The major version of the published files this build reads. */
export const PUBLISHED_AREA_VERSION = 1;

/** The setting's value when none is given: a folder of the site's own origin. */
export const DEFAULT_PUBLISHED_FILES_ADDRESS = "/published/";

/** The mission list's path within the published area. */
export const MISSION_LIST_PATH = "missions.json";

/** The sources file's path within the published area, for the status page. */
export const SOURCES_FILE_PATH = "sources.json";

/** Hosts that an address may name over plain http: this computer only. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A path on the site's own origin: segments of plain characters. */
const SITE_PATH = /^(?:\/[A-Za-z0-9][A-Za-z0-9._~-]*)*\/?$/;

/**
 * Reads the setting as it is given when the site is built, and returns it
 * in one form: a path on the site's own origin, or an absolute address,
 * ending with a slash either way. An empty or missing value is the default.
 *
 * Accepted: a path starting with a slash, such as `/published`; an `https`
 * address; and, for running the site on one computer, an `http` address of
 * that computer (`localhost`, `127.0.0.1`, `[::1]`). An address carries no
 * user name, password, query or fragment.
 *
 * @throws {Error} naming the setting, for any other value, so that a build
 *   with a mistyped address fails instead of producing a site that can
 *   show no mission.
 */
export function readPublishedFilesAddress(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (text === "") return DEFAULT_PUBLISHED_FILES_ADDRESS;
  if (text.startsWith("/")) {
    if (!SITE_PATH.test(text)) refuse(text);
    return text.endsWith("/") ? text : `${text}/`;
  }
  let address: URL;
  try {
    address = new URL(text);
  } catch {
    refuse(text);
  }
  const overPlainHttp =
    address.protocol === "http:" && LOOPBACK_HOSTS.has(address.hostname);
  if (
    (address.protocol !== "https:" && !overPlainHttp) ||
    address.username !== "" ||
    address.password !== "" ||
    address.search !== "" ||
    address.hash !== "" ||
    text.includes("?") ||
    text.includes("#")
  ) {
    refuse(text);
  }
  if (!address.pathname.endsWith("/")) address.pathname += "/";
  return address.href;
}

function refuse(text: string): never {
  throw new Error(
    `PUBLISHED_FILES_ADDRESS must be a path on the site's own origin, such as "/published/", or an https address, such as "https://data.example.org/"; got ${JSON.stringify(text.slice(0, 100))}.`,
  );
}

/**
 * The root of the published area this build reads, as an absolute address
 * ending with a slash: the setting, as {@link readPublishedFilesAddress}
 * returns it, with the folder of the files' major version.
 *
 * @param siteOrigin The origin the page was served from, such as
 *   `location.origin`, which a setting on the site's own origin is
 *   resolved against.
 */
export function publishedAreaRoot(setting: string, siteOrigin: string): URL {
  return new URL(`${setting}v${String(PUBLISHED_AREA_VERSION)}/`, siteOrigin);
}

/**
 * The address of a published file: its published path, after the root of
 * the published area. A published path is one a reader of the flight-model
 * library accepted, or one this module built, so it cannot leave the area;
 * it is never resolved against the page's own address.
 */
export function publishedFileAddress(root: URL, publishedPath: string): URL {
  return new URL(publishedPath, root);
}

/**
 * The published path of a mission's own folder, by the layout above,
 * ending with a slash.
 *
 * @throws {RangeError} if `missionId` is not a mission id; see
 *   {@link missionFilePath}.
 */
export function missionFolderPath(missionId: string): string {
  if (!isMissionId(missionId)) {
    throw new RangeError("A mission's folder needs a mission id.");
  }
  return `missions/${missionId}/`;
}

/**
 * Whether a published path lies within a mission's own folder, where its
 * status file and trajectory files must be. A published path is one a
 * reader of the flight-model library accepted, with no `.` or `..`
 * segment, so its start says where it leads.
 */
export function isInMissionFolder(
  missionId: string,
  publishedPath: string,
): boolean {
  const folder = missionFolderPath(missionId);
  return (
    publishedPath.startsWith(folder) && publishedPath.length > folder.length
  );
}

/**
 * The published path of a mission's mission file, by the layout above.
 *
 * @throws {RangeError} if `missionId` is not a mission id. An id comes
 *   from a checked address or a reader of the published files, so such a
 *   value is a bug, and no path is built from it.
 */
export function missionFilePath(missionId: string): string {
  if (!isMissionId(missionId)) {
    throw new RangeError("A mission file's path needs a mission id.");
  }
  return `${missionFolderPath(missionId)}mission.json`;
}
