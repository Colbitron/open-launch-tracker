import type { GeodeticPosition } from "../geometry/geodesy";
import { LIMITS } from "../trajectory/limits";
import { fail, readArray, readObject } from "../trajectory-file/read-json";
import {
  at,
  readLatitudeRad,
  readLongitudeRad,
  readName,
  readNumberFromTo,
} from "./read-data";

/**
 * A fixed site, such as a launch pad or a catch tower. Its position is
 * exact as far as trajectories are concerned: a trajectory starting or
 * ending there uses this very point.
 */
export interface Site {
  readonly id: string;
  readonly name: string;
  readonly position: GeodeticPosition;
  /**
   * The landing zones in the area of a pad, by their site ids, where the
   * sites file says which (`landingZones.siteIds`, with its source): where
   * it lists exactly one, a booster returning to "a landing zone" from this
   * pad returns to that one. Absent where the file does not say.
   */
  readonly landingZoneIds?: readonly string[];
}

/** The fixed sites by `id`. */
export type SiteCatalog = ReadonlyMap<string, Site>;

/**
 * Reads the fixed sites (`data/sites.json`, parsed). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `sites`, such as an `id` given twice, a latitude out
 * of range, or a site's `landingZones.siteIds` naming a site the file does
 * not have, or none. Keys this reader does not need are ignored.
 */
export function readSites(json: unknown): SiteCatalog {
  const file = readObject(json, "sites", ["sites"]);
  const sites = new Map<string, Site>();
  const zonesToCheck: { readonly zoneId: string; readonly path: string }[] = [];
  readArray(file.sites, "sites.sites").forEach((value, index) => {
    const path = at("sites.sites", index);
    const site = readObject(
      value,
      path,
      ["id", "name", "position", "height"],
      ["landingZones"],
    );
    const id = readName(site.id, `${path}.id`);
    if (sites.has(id)) fail(`${path}.id`, `"${id}" is given twice`);
    const position = readObject(site.position, `${path}.position`, [
      "latitudeDeg",
      "longitudeDeg",
    ]);
    const height = readObject(site.height, `${path}.height`, [
      "heightAboveEllipsoidM",
    ]);
    const zonesPath = `${path}.landingZones`;
    const landingZoneIds =
      site.landingZones === undefined
        ? undefined
        : readArray(
            readObject(site.landingZones, zonesPath, ["siteIds", "source"])
              .siteIds,
            `${zonesPath}.siteIds`,
          ).map((zone, zoneIndex) =>
            readName(zone, at(`${zonesPath}.siteIds`, zoneIndex)),
          );
    if (landingZoneIds?.length === 0) {
      fail(`${zonesPath}.siteIds`, "must name at least one landing zone");
    }
    zonesToCheck.push(
      ...(landingZoneIds ?? []).map((zoneId, zoneIndex) => ({
        zoneId,
        path: at(`${zonesPath}.siteIds`, zoneIndex),
      })),
    );
    sites.set(id, {
      id,
      name: readName(site.name, `${path}.name`),
      position: {
        latitudeRad: readLatitudeRad(
          position.latitudeDeg,
          `${path}.position.latitudeDeg`,
        ),
        longitudeRad: readLongitudeRad(
          position.longitudeDeg,
          `${path}.position.longitudeDeg`,
        ),
        altitudeM: readNumberFromTo(
          height.heightAboveEllipsoidM,
          `${path}.height.heightAboveEllipsoidM`,
          {
            min: -LIMITS.maxPositionComponentM,
            max: LIMITS.maxPositionComponentM,
          },
        ),
      },
      ...(landingZoneIds === undefined ? {} : { landingZoneIds }),
    });
  });
  for (const { zoneId, path } of zonesToCheck) {
    if (!sites.has(zoneId)) fail(path, `no site "${zoneId}" in the sites file`);
  }
  return sites;
}
