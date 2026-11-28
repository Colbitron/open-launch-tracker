// Launch Library 2's landing locations, by id, and what each is in the
// project's data: data/launch-library-2-landing-locations.json, read.

import { at, readName } from "../plan/read-data";
import type { SiteCatalog } from "../plan/sites";
import { readText, readWholeNumber } from "../published-files/read";
import {
  fail,
  readArray,
  readObject,
  readOneOf,
} from "../trajectory-file/read-json";

/**
 * What a landing location is: a fixed site of the sites file, a droneship,
 * which the droneship table does not name, or an area of ocean.
 */
export type LandingPlace =
  | { readonly kind: "site"; readonly siteId: string }
  | { readonly kind: "droneship" }
  | { readonly kind: "ocean" };

/** One landing location, with its name exactly as Launch Library 2 writes it. */
export type LandingLocation = LandingPlace & { readonly name: string };

/** The landing locations, by Launch Library 2's id for each. */
export type LandingLocations = ReadonlyMap<number, LandingLocation>;

const ROOT = "landingLocations";

/**
 * Reads Launch Library 2's landing locations
 * (`data/launch-library-2-landing-locations.json`, parsed), checked against
 * the sites (`readSites`). Throws a `MalformedTrajectoriesError` naming the
 * first problem and where it is, with paths starting `landingLocations`: an
 * id that is not a whole number or is listed twice; an entry with both a
 * `siteId` and a `kind`, or neither; a site id the sites do not have; an
 * entry without its `reasoning`; or one without its `evidence`, a `source`
 * and a `quote` of the location's id and name as a response writes them. Keys this reader does not need are
 * ignored.
 */
export function readLaunchLibrary2LandingLocations(
  json: unknown,
  sites: SiteCatalog,
): LandingLocations {
  const file = readObject(json, ROOT, ["locations"]);
  const locations = new Map<number, LandingLocation>();
  readArray(file.locations, `${ROOT}.locations`).forEach((value, index) => {
    const path = at(`${ROOT}.locations`, index);
    const entry = readObject(
      value,
      path,
      ["id", "name", "reasoning", "evidence"],
      ["siteId", "kind"],
    );
    const id = readWholeNumber(
      entry.id,
      `${path}.id`,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    if (locations.has(id)) fail(`${path}.id`, `${String(id)} is listed twice`);
    const name = readName(entry.name, `${path}.name`);
    // Where the id is evidenced: a response, and a short quotation of the
    // location's id and name exactly as it writes them.
    const evidencePath = `${path}.evidence`;
    const evidence = readObject(entry.evidence, evidencePath, [
      "source",
      "quote",
    ]);
    readText(
      evidence.source,
      `${evidencePath}.source`,
      Number.MAX_SAFE_INTEGER,
    );
    const quote = `"landing_location":{"id":${String(id)},"name":${JSON.stringify(name)}`;
    if (evidence.quote !== quote) {
      fail(`${evidencePath}.quote`, `must quote the id and name, as ${quote}`);
    }
    // Prose for people, of any length; only that it is given is read.
    readText(entry.reasoning, `${path}.reasoning`, Number.MAX_SAFE_INTEGER);
    if ((entry.siteId === undefined) === (entry.kind === undefined)) {
      fail(path, 'must give either "siteId", for a site, or "kind"');
    }
    if (entry.siteId !== undefined) {
      const siteId = readName(entry.siteId, `${path}.siteId`);
      if (!sites.has(siteId)) {
        fail(`${path}.siteId`, `no site "${siteId}" in the sites file`);
      }
      locations.set(id, { kind: "site", siteId, name });
      return;
    }
    const kind = readOneOf(entry.kind, `${path}.kind`, [
      "droneship",
      "ocean",
    ] as const);
    locations.set(id, { kind, name });
  });
  return locations;
}
