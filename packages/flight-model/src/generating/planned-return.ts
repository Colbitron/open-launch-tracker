// A generated record's planned return for its booster, from SpaceX's mission
// list `returnSite`: where the booster's flight is planned to end, for
// judging the outcome Launch Library 2 reports, and for nothing else. It is
// not a planned end point: the plan's reader ignores it, no trajectory is
// built to it, and an outcome judged against it is not published. Pure.

import type { Site, SiteCatalog } from "../plan/sites";
import type { GeneratedEvent } from "./generated-event";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { SpaceXSiteNames } from "./spacex-site-names";
import type { EntryTimelineName } from "./timelines";
import type { GeneratedVehicle } from "./vehicles";

/**
 * Where a vehicle's flight is planned to end, as SpaceX's return site says:
 * on a named landing zone; on a droneship that names no ship and has no
 * position; in a splashdown at sea, the vehicle not recovered; or with no
 * landing.
 */
export type PlannedReturn =
  | { readonly kind: "landing-zone"; readonly site: Site }
  | { readonly kind: "droneship" }
  | { readonly kind: "splashdown" }
  | { readonly kind: "no-landing" };

/**
 * One source of a planned return, in data/README.md's form for a source:
 * a field and its value (`sourceField` and `value`), or an entry's own
 * words (`quote`).
 */
export interface PlannedReturnSource {
  readonly source: string;
  readonly sourceField?: string;
  readonly value?: string | null;
  readonly quote?: string;
  readonly timeline?: EntryTimelineName;
  readonly entryId?: number;
  readonly note?: string;
}

/** A planned return as a generated record holds it, `vehicles[].plannedReturn`. */
export type RecordPlannedReturn = (
  | { readonly kind: "landing-zone"; readonly siteId: string }
  | { readonly kind: "droneship" }
  | { readonly kind: "splashdown" }
  | { readonly kind: "no-landing" }
) & {
  readonly about: string;
  readonly reasoning: string;
  readonly sources: readonly PlannedReturnSource[];
};

/** The vehicle SpaceX's return site is for: the booster. */
export const RETURN_SITE_VEHICLE = "booster";

const ABOUT =
  "The planned return of this vehicle, from SpaceX's mission list returnSite, read by the rules in data/README.md, 'Outcomes from Launch Library 2'. Only addLaunchLibrary2Outcomes reads it, to judge an outcome for a vehicle with no planned end point; it is not one, so no trajectory is built to it, a planned end point given by hand wins over it, and an outcome judged against it stays in the record for people and is not published.";

/** What the planned return is made from: the list entry's and the detail's. */
export interface ReturnSiteEvidence {
  /** `returnSite`, exactly as written, or null where the entry gives none. */
  readonly returnSite: string | null;
  /** The rocket, SpaceX's `vehicle`. */
  readonly rocket: string;
  /** The launch site, whose `landingZoneIds` may settle a landing zone. */
  readonly launchSite: Site | undefined;
  /** The mission list's address, the source of `returnSite`. */
  readonly listSource: string;
  /** The mission detail's address, the source of the timelines. */
  readonly detailSource: string;
  readonly vehicles: readonly GeneratedVehicle[];
  readonly events: readonly GeneratedEvent[];
}

/**
 * The booster's planned return from SpaceX's return site, or none, with the
 * reports on it, every one a note, as the README of this package describes
 * ("Assembling a mission record"):
 *
 * - "Droneship" is a droneship, naming no ship and with no position;
 * - "Landing Zone" is the landing zone that the booster's landing wording
 *   names (`landingZoneWordings` in data/spacex-site-names.json), or, where
 *   it names none, the launch site's one landing zone, where the sites file
 *   lists exactly one (`landingZones`); none otherwise
 *   (`landing-zone-not-named`);
 * - "Expended" is a splashdown at sea where the timeline gives the booster a
 *   landing burn (`landing-burn-start`), and no landing
 *   where it gives neither a landing burn nor a landing;
 * - anything else, or nothing, is reported (`return-site-not-read`), as is
 *   a return site the timeline disagrees with: a "Droneship" whose landing
 *   names a landing zone, or an "Expended" with a landing and no landing
 *   burn (`return-site-disagrees-with-the-timeline`).
 */
export function plannedReturnFromReturnSite(
  evidence: ReturnSiteEvidence,
  siteNames: SpaceXSiteNames,
): {
  readonly plannedReturn?: RecordPlannedReturn;
  readonly reports: readonly GenerationReport[];
} {
  const { returnSite, rocket, launchSite, listSource, detailSource } = evidence;
  const vehicleIds = [RETURN_SITE_VEHICLE];
  const quoted = JSON.stringify(returnSite);
  const fromTheList: PlannedReturnSource = {
    source: listSource,
    sourceField: "returnSite",
    value: returnSite,
    note: "The field and its value, in the mission's entry; not a quotation of the file's text.",
  };
  if (!evidence.vehicles.some(({ id }) => id === RETURN_SITE_VEHICLE)) {
    return {
      reports: [
        report(
          "return-site-not-read",
          `SpaceX's return site is ${quoted}, but this ${rocket} has no one booster for it to be the return site of, so no planned return is given`,
        ),
      ],
    };
  }
  const boosterEvents = evidence.events.filter(({ vehicleIds: ids }) =>
    ids.includes(RETURN_SITE_VEHICLE),
  );
  // generateEvents gives a vehicle one event of a name at most, so the
  // booster has one landing at most.
  const [landing] = boosterEvents.filter(({ name }) => name === "landing");
  const zoneNamed =
    landing === undefined
      ? undefined
      : siteNames.landingZoneWordings.get(landing.source.wording);
  const wordingsOf = (events: readonly GeneratedEvent[]): string =>
    events.map(({ source }) => JSON.stringify(source.wording)).join(", ");
  const entries = (events: readonly GeneratedEvent[]) =>
    events.map(({ source }) => source);
  const given = (plannedReturn: RecordPlannedReturn) => ({
    plannedReturn,
    reports: [],
  });

  switch (returnSite) {
    case "Droneship": {
      if (landing !== undefined && zoneNamed !== undefined) {
        return {
          reports: [
            report(
              "return-site-disagrees-with-the-timeline",
              `SpaceX's return site is "Droneship", but the booster's landing, ${wordingsOf([landing])}, names a landing zone; no planned return is given`,
              { vehicleIds, entries: entries([landing]) },
            ),
          ],
        };
      }
      return given({
        kind: "droneship",
        about: ABOUT,
        reasoning:
          'SpaceX\'s return site says only "Droneship": it names no ship, and the planned return gives no position. Any droneship counts as where it was planned to land. data/droneship-positions.json has a row for each pad, kind of orbit and direction flown, and a generated record gives only the pad, which chooses a row for LC-39A alone; and nothing would read the position.',
        sources: [fromTheList],
      });
    }
    case "Landing Zone": {
      if (landing !== undefined && zoneNamed !== undefined) {
        return given({
          kind: "landing-zone",
          siteId: zoneNamed,
          about: ABOUT,
          reasoning:
            "SpaceX's return site says \"Landing Zone\", and the booster's landing in the mission detail names which, by a wording data/spacex-site-names.json lists under landingZoneWordings.",
          sources: [
            fromTheList,
            {
              source: detailSource,
              quote: landing.source.wording,
              timeline: landing.source.timeline,
              entryId: landing.source.entryId,
            },
          ],
        });
      }
      const zonesThere = launchSite?.landingZoneIds;
      const [onlyZone, ...otherZones] = zonesThere ?? [];
      if (
        launchSite !== undefined &&
        onlyZone !== undefined &&
        otherZones.length === 0
      ) {
        return given({
          kind: "landing-zone",
          siteId: onlyZone,
          about: ABOUT,
          reasoning: `SpaceX's return site says "Landing Zone", and data/sites.json gives ${launchSite.name} (${launchSite.id}) exactly one landing zone in its area, so that is the one; SLC-4E's means LZ-4.`,
          sources: [
            fromTheList,
            {
              source: "data/sites.json",
              sourceField: `the site "${launchSite.id}", landingZones.siteIds`,
              value: onlyZone,
            },
          ],
        });
      }
      return {
        reports: [
          report(
            "landing-zone-not-named",
            `SpaceX's return site is "Landing Zone", and ${landing === undefined ? "the timeline gives the booster no landing" : `the booster's landing, ${wordingsOf([landing])}, is not a wording data/spacex-site-names.json lists as naming a landing zone`}; nor does the launch site settle it, since data/sites.json ${zonesThere === undefined ? "does not say which landing zones are" : `lists ${String(zonesThere.length)} landing zones`} in the area of ${launchSite === undefined ? "the launch site" : `${launchSite.name} (${launchSite.id})`}, so no planned return is given`,
            {
              vehicleIds,
              entries: entries(landing === undefined ? [] : [landing]),
            },
          ),
        ],
      };
    }
    case "Expended": {
      // "Expended" plus a landing burn in the timeline is a splashdown.
      const [landingBurn] = boosterEvents.filter(
        ({ name }) => name === "landing-burn-start",
      );
      if (landingBurn !== undefined) {
        return given({
          kind: "splashdown",
          about: ABOUT,
          reasoning: `SpaceX's return site says "Expended", and the timeline gives the booster a landing burn, ${wordingsOf([landingBurn])}: it is planned to come down under power at sea and not to be recovered, a splashdown.`,
          sources: [
            fromTheList,
            {
              source: detailSource,
              quote: landingBurn.source.wording,
              timeline: landingBurn.source.timeline,
              entryId: landingBurn.source.entryId,
            },
          ],
        });
      }
      if (landing !== undefined) {
        return {
          reports: [
            report(
              "return-site-disagrees-with-the-timeline",
              `SpaceX's return site is "Expended", but the timeline gives the booster a landing, ${wordingsOf([landing])}, with no landing burn; a planned splashdown is "Expended" with a landing burn, so no planned return is given`,
              { vehicleIds, entries: entries([landing]) },
            ),
          ],
        };
      }
      return given({
        kind: "no-landing",
        about: ABOUT,
        reasoning:
          'SpaceX\'s return site says "Expended", and the timeline gives the booster no landing burn and no landing: no landing is planned.',
        sources: [fromTheList],
      });
    }
    default:
      return {
        reports: [
          report(
            "return-site-not-read",
            returnSite === null
              ? "SpaceX's mission list gives no return site, so no planned return is given"
              : `SpaceX's return site is ${quoted}, not "Droneship", "Landing Zone" or "Expended", the three a planned return is read from, so none is given`,
            { vehicleIds },
          ),
        ],
      };
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The planned returns a record's vehicles hold, by vehicle id, read from the
 * record's `vehicles` as written. One that is not in the form above, such as
 * a landing zone the sites do not have, is reported
 * (`planned-return-not-read`) and not read; this never throws.
 */
export function readPlannedReturns(
  vehicles: unknown,
  sites: SiteCatalog,
): {
  readonly plannedReturns: ReadonlyMap<string, PlannedReturn>;
  readonly reports: readonly GenerationReport[];
} {
  const plannedReturns = new Map<string, PlannedReturn>();
  const reports: GenerationReport[] = [];
  if (!Array.isArray(vehicles)) return { plannedReturns, reports };
  for (const vehicle of vehicles as unknown[]) {
    if (!isObject(vehicle) || vehicle.plannedReturn === undefined) continue;
    const { id, plannedReturn } = vehicle;
    if (typeof id !== "string") continue;
    const kind = isObject(plannedReturn) ? plannedReturn.kind : undefined;
    const site =
      isObject(plannedReturn) && typeof plannedReturn.siteId === "string"
        ? sites.get(plannedReturn.siteId)
        : undefined;
    if (
      kind === "droneship" ||
      kind === "splashdown" ||
      kind === "no-landing"
    ) {
      plannedReturns.set(id, { kind });
    } else if (kind === "landing-zone" && site !== undefined) {
      plannedReturns.set(id, { kind, site });
    } else {
      reports.push(
        report(
          "planned-return-not-read",
          `"${id}"'s plannedReturn is not a "landing-zone" with a siteId the sites have, a "droneship", a "splashdown" or a "no-landing", so it is not read`,
          { vehicleIds: [id] },
        ),
      );
    }
  }
  return { plannedReturns, reports };
}
