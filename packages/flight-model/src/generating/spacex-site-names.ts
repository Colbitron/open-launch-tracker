// SpaceX's names for its launch sites, as its mission list writes them,
// and the site each names, and its landing wordings that name a landing
// zone: data/spacex-site-names.json, read.

import { at, readName } from "../plan/read-data";
import type { SiteCatalog } from "../plan/sites";
import { fail, readArray, readObject } from "../trajectory-file/read-json";

/**
 * The site id each of SpaceX's launch site names gives, by the name exactly
 * as the mission list writes it, trailing white space and all; and the
 * names known to give none, with the reason.
 */
export interface SpaceXSiteNames {
  readonly siteIds: ReadonlyMap<string, string>;
  readonly notMapped: ReadonlyMap<string, string>;
  /**
   * The landing zone's site id that each of SpaceX's wordings of a
   * booster's landing names, by the wording exactly as a mission detail
   * writes it. A wording not here names no landing zone.
   */
  readonly landingZoneWordings: ReadonlyMap<string, string>;
}

const ROOT = "spacexSiteNames";

/**
 * Reads SpaceX's launch site names (`data/spacex-site-names.json`, parsed),
 * checked against the sites (`readSites`). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `spacexSiteNames`: a name listed twice, in either
 * list or across both; a site id that the sites do not have; a name under
 * `notMapped` without its reason; or a landing wording listed twice. Keys
 * this reader does not need are ignored.
 */
export function readSpaceXSiteNames(
  json: unknown,
  sites: SiteCatalog,
): SpaceXSiteNames {
  const file = readObject(json, ROOT, [
    "names",
    "notMapped",
    "landingZoneWordings",
  ]);
  const seen = new Set<string>();
  const once = (name: string, path: string) => {
    if (seen.has(name)) {
      fail(path, `${JSON.stringify(name)} is listed twice`);
    }
    seen.add(name);
  };

  const siteIds = new Map<string, string>();
  readArray(file.names, `${ROOT}.names`).forEach((value, index) => {
    const path = at(`${ROOT}.names`, index);
    const entry = readObject(value, path, ["spacexName", "siteId"]);
    const name = readName(entry.spacexName, `${path}.spacexName`);
    once(name, `${path}.spacexName`);
    const siteId = readName(entry.siteId, `${path}.siteId`);
    if (!sites.has(siteId)) {
      fail(`${path}.siteId`, `no site "${siteId}" in the sites file`);
    }
    siteIds.set(name, siteId);
  });

  const notMapped = new Map<string, string>();
  readArray(file.notMapped, `${ROOT}.notMapped`).forEach((value, index) => {
    const path = at(`${ROOT}.notMapped`, index);
    const entry = readObject(value, path, ["spacexName", "reason"]);
    const name = readName(entry.spacexName, `${path}.spacexName`);
    once(name, `${path}.spacexName`);
    notMapped.set(name, readName(entry.reason, `${path}.reason`));
  });

  const landingZoneWordings = new Map<string, string>();
  const wordingsPath = `${ROOT}.landingZoneWordings`;
  readArray(file.landingZoneWordings, wordingsPath).forEach((value, index) => {
    const path = at(wordingsPath, index);
    const entry = readObject(value, path, ["wording", "siteId"]);
    const wording = readName(entry.wording, `${path}.wording`);
    if (landingZoneWordings.has(wording)) {
      fail(`${path}.wording`, `${JSON.stringify(wording)} is listed twice`);
    }
    const siteId = readName(entry.siteId, `${path}.siteId`);
    if (!sites.has(siteId)) {
      fail(`${path}.siteId`, `no site "${siteId}" in the sites file`);
    }
    landingZoneWordings.set(wording, siteId);
  });

  return { siteIds, notMapped, landingZoneWordings };
}
