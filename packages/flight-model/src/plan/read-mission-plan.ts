import type { GeodeticPosition } from "../geometry/geodesy";
import type { DepartureOrbit } from "../geometry/orbit";
import type { Vector3 } from "../geometry/vector";
import { cross, dot, length, subtract } from "../geometry/vector";
import { WGS84_GM_M3_PER_S2, WGS84_SEMI_MINOR_AXIS_M } from "../geometry/wgs84";
import type { EarthOrientation } from "../horizons/icrf";
import {
  earthOrientationFromMoonPositions,
  inertialFromIcrf,
} from "../horizons/icrf";
import {
  LAUNCH_DIRECTION_HALVES,
  LAUNCH_DIRECTION_QUADRANTS,
} from "../published-files/mission-file/mission-description";
import type {
  LaunchDirectionHalf,
  LaunchDirectionQuadrant,
} from "../published-files/mission-file/mission-description";
import { T_ZERO_PRECISIONS } from "../published-files/status-file/mission-status";
import { LIMITS, wholeMilliseconds } from "../trajectory/limits";
import { assertWellFormedEvents } from "../trajectory/well-formed";
import {
  describeValue,
  fail,
  readArray,
  readBoolean,
  readFiniteNumber,
  readObject,
  readOneOf,
  readString,
} from "../trajectory-file/read-json";
import type { EventCatalog } from "./event-catalog";
import type {
  BurnEndsEarly,
  EventNotFlownAsPlanned,
  HandCorrection,
  MissionPlan,
  PlannedEndPoint,
  PlannedEvent,
  PlannedSplashdown,
  PlannedVehicle,
} from "./mission-plan";
import {
  at,
  readDegreesAsRadians,
  readDistinctNames,
  readLatitudeRad,
  readLongitudeRad,
  readMissionClockSeconds,
  readName,
  readNumberFromTo,
} from "./read-data";
import {
  readTypicalPositionBasis,
  readTypicalPositionUncertainty,
} from "./droneship-positions";
import type { Site, SiteCatalog } from "./sites";

/** What a mission record refers to by name. */
export interface MissionPlanReferences {
  readonly eventCatalog: EventCatalog;
  readonly sites: SiteCatalog;
}

const ROOT = "missionRecord";

const METERS_PER_KILOMETER = 1000;

/** An ISO 8601 UTC date-time to the second, or to the millisecond. */
const UTC_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/**
 * Reads an instant written as an ISO 8601 UTC date-time, to the second or
 * the millisecond. Only a real instant is accepted: one that reads back as
 * the same text, so that "2026-02-30T00:00:00Z" (which `Date` would take as
 * 2 March) and "T24:00:00Z" (the next day) are refused rather than moving
 * T-zero by a day.
 */
export function readUtcMs(value: unknown, path: string): number {
  const text = readString(value, path);
  const ms = Date.parse(text);
  const readBack = Number.isNaN(ms) ? "" : new Date(ms).toISOString();
  const sameText = readBack === text || readBack.replace(".000Z", "Z") === text;
  if (!UTC_DATE_TIME.test(text) || !sameText) {
    fail(
      path,
      `expected a real UTC date-time such as "2026-11-13T22:47:36Z", got ${describeValue(text)}`,
    );
  }
  return ms;
}

function readSiteReference(
  value: unknown,
  path: string,
  sites: SiteCatalog,
): Site {
  const id = readName(value, path);
  const site = sites.get(id);
  if (site === undefined) fail(path, `no site "${id}" in the sites file`);
  return site;
}

function readAzimuthRad(value: unknown, path: string): number {
  const rad = readDegreesAsRadians(value, path, { min: 0, max: 360 });
  if (rad === 2 * Math.PI) fail(path, "must be below 360; write 0 instead");
  return rad;
}

/**
 * A launch direction's estimate range, where the record gives one: the
 * headings from `fromDeg` to `toDeg`, clockwise, within 0° to 360°, holding
 * both the heading over the ground and the inertial one, on a direction
 * whose `source` is `"estimate"`. Refused otherwise, naming the path, since
 * a range on a heading a source gives, or one that leaves the heading out,
 * would mark points approximate for no reason, or for the wrong one.
 *
 * A range that is exactly one quadrant of the compass, 0° to 90°, 90° to
 * 180°, 180° to 270° or 270° to 360°, as written, is given with that
 * quadrant (`wholeQuadrant`), in the order of
 * `LAUNCH_DIRECTION_QUADRANTS`: the quadrant is then all the record knows
 * of the heading. It follows from the range and is typed nowhere else, so
 * the page's note and the approximate positions cannot disagree. A range
 * that is exactly one half of the compass, 0° to 180°, 90° to 270° or 180°
 * to 360°, two quadrants together, is given likewise with that half
 * (`wholeHalf`), `east`, `south` or `west`.
 */
function readEstimateRange(direction: Readonly<Record<string, unknown>>): {
  readonly estimateRange?: {
    fromRad: number;
    toRad: number;
    wholeQuadrant?: LaunchDirectionQuadrant;
    wholeHalf?: LaunchDirectionHalf;
  };
} {
  const path = `${ROOT}.launchDirection`;
  if (direction.estimateRange === undefined) return {};
  if (direction.source !== "estimate") {
    fail(
      `${path}.estimateRange`,
      'is given, but the heading\'s "source" is not "estimate"',
    );
  }
  const range = readObject(direction.estimateRange, `${path}.estimateRange`, [
    "fromDeg",
    "toDeg",
  ]);
  const fromRad = readDegreesAsRadians(
    range.fromDeg,
    `${path}.estimateRange.fromDeg`,
    { min: 0, max: 360 },
  );
  const toRad = readDegreesAsRadians(
    range.toDeg,
    `${path}.estimateRange.toDeg`,
    { min: (fromRad * 180) / Math.PI, max: 360 },
  );
  for (const key of ["azimuthGroundRelativeDeg", "azimuthInertialDeg"]) {
    const rad = ((direction[key] as number) * Math.PI) / 180;
    if (!(rad >= fromRad && rad <= toRad)) {
      fail(`${path}.${key}`, "lies outside its estimateRange");
    }
  }
  const wholeQuadrant = LAUNCH_DIRECTION_QUADRANTS.find(
    (_, index) =>
      range.fromDeg === index * 90 && range.toDeg === (index + 1) * 90,
  );
  // North, the first half, runs through 0° and cannot be written as a
  // range from a smaller heading to a larger one, so it is never found.
  const wholeHalf = LAUNCH_DIRECTION_HALVES.find(
    (_, index) =>
      index > 0 &&
      range.fromDeg === (index - 1) * 90 &&
      range.toDeg === (index + 1) * 90,
  );
  return {
    estimateRange: {
      fromRad,
      toRad,
      ...(wholeQuadrant === undefined ? {} : { wholeQuadrant }),
      ...(wholeHalf === undefined ? {} : { wholeHalf }),
    },
  };
}

/** A vehicle, with its planned end's event checked once events are read. */
function readVehicle(
  value: unknown,
  path: string,
  { eventCatalog, sites }: MissionPlanReferences,
): PlannedVehicle {
  const json = readObject(
    value,
    path,
    ["id", "kind"],
    ["role", "plannedEndPoint", "approximateAfter", "splashdown"],
  );
  const id = readName(json.id, `${path}.id`);
  const kind = readName(json.kind, `${path}.kind`);
  if (json.splashdown !== undefined && kind !== "payload") {
    fail(
      `${path}.splashdown`,
      `is where a capsule comes down, but "${id}" is a ${kind}, not a payload`,
    );
  }
  const splashdown =
    json.splashdown === undefined
      ? {}
      : {
          splashdown: readSplashdown(json.splashdown, `${path}.splashdown`),
        };
  if (!eventCatalog.vehicleKinds.has(kind)) {
    fail(
      `${path}.kind`,
      `"${kind}" is not a vehicle kind of the event-name mapping`,
    );
  }
  // A role tells vehicles of one kind apart for the vehicle profile, which
  // says which roles it has, so it is checked against the profile.
  const role =
    json.role === undefined
      ? {}
      : { role: readName(json.role, `${path}.role`) };
  if (json.plannedEndPoint === undefined) {
    if (json.approximateAfter !== undefined) {
      fail(
        `${path}.approximateAfter`,
        "marks points of a trajectory, but the vehicle has no planned end point, so no trajectory",
      );
    }
    return { id, kind, ...role, ...splashdown };
  }
  return {
    id,
    kind,
    ...role,
    ...splashdown,
    plannedEnd: readPlannedEndPoint(
      json.plannedEndPoint,
      `${path}.plannedEndPoint`,
      sites,
    ),
    ...(json.approximateAfter === undefined
      ? {}
      : {
          approximateAfterEvent: readApproximateAfter(
            json.approximateAfter,
            `${path}.approximateAfter`,
          ),
        }),
  };
}

/**
 * Where a capsule comes down (`PlannedSplashdown`): its events, checked
 * once events are read (`checkSplashdowns`), and its point, which must be
 * marked approximate, name its source and state its uncertainty and basis,
 * as a droneship's typical position must. The point is on the ellipsoid:
 * the sea.
 */
function readSplashdown(value: unknown, path: string): PlannedSplashdown {
  const json = readObject(value, path, ["event", "entryEvent", "position"]);
  const positionPath = `${path}.position`;
  const position = readObject(json.position, positionPath, [
    "approximate",
    "latitudeDeg",
    "longitudeDeg",
    "source",
    "uncertainty",
    "basis",
  ]);
  if (!readBoolean(position.approximate, `${positionPath}.approximate`)) {
    fail(
      `${positionPath}.approximate`,
      "must be true: no source gives where a capsule came down closely enough to be exact",
    );
  }
  if (readString(position.source, `${positionPath}.source`).trim() === "") {
    fail(`${positionPath}.source`, "must say where the point comes from");
  }
  return {
    event: readName(json.event, `${path}.event`),
    entryEvent: readName(json.entryEvent, `${path}.entryEvent`),
    position: {
      latitudeRad: readLatitudeRad(
        position.latitudeDeg,
        `${positionPath}.latitudeDeg`,
      ),
      longitudeRad: readLongitudeRad(
        position.longitudeDeg,
        `${positionPath}.longitudeDeg`,
      ),
      altitudeM: 0,
    },
    uncertainty: readTypicalPositionUncertainty(
      position.uncertainty,
      `${positionPath}.uncertainty`,
    ),
    basis: readTypicalPositionBasis(position.basis, `${positionPath}.basis`),
  };
}

/**
 * A splashdown's events: both carried and of the payload, entry interface
 * after the payload's deployment and before the splashdown, and the
 * splashdown the payload's last carried event.
 */
function checkSplashdowns(
  vehicles: readonly PlannedVehicle[],
  events: readonly PlannedEvent[],
): void {
  vehicles.forEach((vehicle, index) => {
    const { splashdown } = vehicle;
    if (splashdown === undefined) return;
    const path = `${at(`${ROOT}.vehicles`, index)}.splashdown`;
    const end = carriedEventOf(events, vehicle.id, splashdown.event);
    const entry = carriedEventOf(events, vehicle.id, splashdown.entryEvent);
    const deployment = carriedEventOf(events, vehicle.id, "deployment");
    if (end === undefined) {
      fail(
        `${path}.event`,
        `no carried event "${splashdown.event}" concerns vehicle "${vehicle.id}"`,
      );
    }
    if (entry === undefined) {
      fail(
        `${path}.entryEvent`,
        `no carried event "${splashdown.entryEvent}" concerns vehicle "${vehicle.id}"`,
      );
    }
    if (
      deployment === undefined ||
      !(entry.missionClockSeconds > deployment.missionClockSeconds) ||
      !(entry.missionClockSeconds < end.missionClockSeconds)
    ) {
      fail(
        `${path}.entryEvent`,
        `"${splashdown.entryEvent}" must come after the deployment of "${vehicle.id}" and before "${splashdown.event}"`,
      );
    }
    const last = lastCarriedEventOf(events, vehicle.id);
    if (
      last !== undefined &&
      last.missionClockSeconds > end.missionClockSeconds
    ) {
      fail(
        `${path}.event`,
        `"${splashdown.event}" at ${String(end.missionClockSeconds)} s ends the flight of "${vehicle.id}", but its event "${last.name}" comes later, at ${String(last.missionClockSeconds)} s`,
      );
    }
  });
}

/**
 * The event after which a vehicle's points are marked approximate, with the
 * reasoning the record must give for it; the event is checked once events
 * are read (`checkPlannedEnds`).
 */
function readApproximateAfter(value: unknown, path: string): string {
  const json = readObject(value, path, ["event", "reasoning"]);
  readString(json.reasoning, `${path}.reasoning`);
  return readName(json.event, `${path}.event`);
}

/**
 * A position given in the record as latitude, longitude and height above
 * the ellipsoid, as a hand correction's end point is.
 */
function readRecordPosition(
  json: Readonly<Record<string, unknown>>,
  path: string,
): GeodeticPosition {
  const height = readObject(json.height, `${path}.height`, [
    "heightAboveEllipsoidM",
  ]);
  return {
    latitudeRad: readLatitudeRad(json.latitudeDeg, `${path}.latitudeDeg`),
    longitudeRad: readLongitudeRad(json.longitudeDeg, `${path}.longitudeDeg`),
    altitudeM: readNumberFromTo(
      height.heightAboveEllipsoidM,
      `${path}.height.heightAboveEllipsoidM`,
      {
        min: -LIMITS.maxPositionComponentM,
        max: LIMITS.maxPositionComponentM,
      },
    ),
  };
}

/**
 * A planned end point: a fixed site by its id in the sites file; a
 * droneship at the typical position the record gives, which must be marked
 * approximate, name its source and state its uncertainty and basis, since
 * no provider publishes where a droneship sits for a given mission; the
 * record's target orbit, for a vehicle that stays in orbit, ending at its
 * last carried event; the record's departure orbit, for an upper stage
 * whose last burn leaves Earth's orbit, ending likewise; or the vehicle's
 * last separation, for a vehicle whose
 * sources follow it no further, which must be an event at which vehicles
 * separate (checked once events are read); or, for a vehicle drawn only as
 * far as staging, the separation its drawing stops at
 * (`drawn-to-separation`), an event at which vehicles separate too, which
 * later carried events may follow.
 */
function readPlannedEndPoint(
  value: unknown,
  path: string,
  sites: SiteCatalog,
): PlannedEndPoint {
  const kind = readOneOf(
    readObject(value, path, ["kind"]).kind,
    `${path}.kind`,
    [
      "fixed-site",
      "droneship",
      "orbit",
      "departure-orbit",
      "separation",
      "drawn-to-separation",
    ],
  );
  // A key of another kind of end would be ignored, though its author would
  // believe it used: a site on a droneship's or an orbit's end, a position
  // on a fixed site's or an orbit's, or an orbit of the end's own.
  const json = value as Readonly<Record<string, unknown>>;
  const where =
    kind === "fixed-site"
      ? 'the site that "siteId" names'
      : kind === "droneship"
        ? 'its "typicalPosition"'
        : kind === "orbit"
          ? 'the record\'s "targetOrbit"'
          : kind === "departure-orbit"
            ? 'the record\'s "departureOrbit"'
            : kind === "separation"
              ? "its last separation"
              : "the separation its drawing stops at";
  const foreign: readonly (readonly [string, string])[] = [
    ["siteId", 'names a fixed site, as a "fixed-site" end does'],
    ["typicalPosition", 'is a droneship\'s, as a "droneship" end gives it'],
    ["orbit", "is an orbit of the end's own, which no end has"],
    ["targetOrbit", "is an orbit of the end's own, which no end has"],
    ["departureOrbit", "is an orbit of the end's own, which no end has"],
  ];
  for (const [key, what] of foreign) {
    const own =
      (key === "siteId" && kind === "fixed-site") ||
      (key === "typicalPosition" && kind === "droneship");
    if (!own && Object.hasOwn(json, key)) {
      fail(
        `${path}.${key}`,
        `${what}, but this is ${kind === "orbit" ? "an" : "a"} "${kind}" end, at ${where}, so it would not be used`,
      );
    }
  }
  switch (kind) {
    case "fixed-site": {
      const end = readObject(value, path, ["kind", "siteId", "event"]);
      return {
        kind,
        site: readSiteReference(end.siteId, `${path}.siteId`, sites),
        event: readName(end.event, `${path}.event`),
      };
    }
    case "droneship": {
      const end = readObject(value, path, ["kind", "typicalPosition", "event"]);
      const positionPath = `${path}.typicalPosition`;
      const position = readObject(end.typicalPosition, positionPath, [
        "approximate",
        "latitudeDeg",
        "longitudeDeg",
        "height",
        "source",
        "uncertainty",
        "basis",
      ]);
      if (!readBoolean(position.approximate, `${positionPath}.approximate`)) {
        fail(
          `${positionPath}.approximate`,
          "must be true: a droneship's position is only typical, so it is always approximate",
        );
      }
      readName(position.source, `${positionPath}.source`);
      return {
        kind,
        typicalPosition: readRecordPosition(position, positionPath),
        uncertainty: readTypicalPositionUncertainty(
          position.uncertainty,
          `${positionPath}.uncertainty`,
        ),
        basis: readTypicalPositionBasis(
          position.basis,
          `${positionPath}.basis`,
        ),
        event: readName(end.event, `${path}.event`),
      };
    }
    case "orbit":
    case "departure-orbit":
    case "separation":
    case "drawn-to-separation": {
      // The record's target orbit, which the vehicle stays on, its
      // departure orbit, which the vehicle leaves Earth on, or the
      // vehicle's last separation, where its trajectory ends, at the end
      // of its flight or only of its drawing.
      const end = readObject(value, path, ["kind", "event"]);
      return { kind, event: readName(end.event, `${path}.event`) };
    }
  }
}

function readEvent(
  value: unknown,
  path: string,
  vehicles: ReadonlyMap<string, PlannedVehicle>,
  { eventCatalog }: MissionPlanReferences,
): PlannedEvent {
  const json = readObject(value, path, [
    "name",
    "missionClockSeconds",
    "vehicleIds",
  ]);
  const name = readName(json.name, `${path}.name`);
  const canonical = eventCatalog.events.get(name);
  if (canonical === undefined) {
    fail(`${path}.name`, `"${name}" is not a canonical event name`);
  }
  const missionClockSeconds = readMissionClockSeconds(
    json.missionClockSeconds,
    `${path}.missionClockSeconds`,
  );
  if (canonical.carriedByTrajectory && missionClockSeconds < 0) {
    fail(
      path,
      `"${name}" is carried by trajectories, which start at liftoff, but falls before it, at ${String(missionClockSeconds)} s`,
    );
  }
  const vehicleIds = readDistinctNames(json.vehicleIds, `${path}.vehicleIds`);
  vehicleIds.forEach((vehicleId, index) => {
    const idPath = at(`${path}.vehicleIds`, index);
    const vehicle = vehicles.get(vehicleId);
    if (vehicle === undefined) {
      fail(idPath, `no vehicle "${vehicleId}" in ${ROOT}.vehicles`);
    }
    if (!canonical.vehicleKinds.includes(vehicle.kind)) {
      fail(
        idPath,
        `"${vehicleId}" is a ${vehicle.kind}, but "${name}" concerns only ${canonical.vehicleKinds.join(", ")}`,
      );
    }
  });
  return {
    name,
    missionClockSeconds,
    vehicleIds,
    carried: canonical.carriedByTrajectory,
    separatesVehicles: canonical.separatesVehicles,
  };
}

/** The carried event of a vehicle with a name, if there is one. */
function carriedEventOf(
  events: readonly PlannedEvent[],
  vehicleId: string,
  name: string,
): PlannedEvent | undefined {
  return events.find(
    (event) =>
      event.carried &&
      event.name === name &&
      event.vehicleIds.includes(vehicleId),
  );
}

function lastCarriedEventOf(
  events: readonly PlannedEvent[],
  vehicleId: string,
): PlannedEvent | undefined {
  return events
    .filter((event) => event.carried && event.vehicleIds.includes(vehicleId))
    .reduce<PlannedEvent | undefined>(
      (last, event) =>
        last === undefined ||
        event.missionClockSeconds >= last.missionClockSeconds
          ? event
          : last,
      undefined,
    );
}

/**
 * A vehicle's carried events each need a phase boundary of their own, at a
 * time the trajectory file can tell apart from the others: so no two may
 * fall in the same whole millisecond, the file's step of time, once their
 * times are rounded to it. Events 0.9 ms apart that round to different
 * milliseconds are accepted.
 */
function checkCarriedEventsApart(events: readonly PlannedEvent[]): void {
  const indexed = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.carried);
  for (const { event, index } of indexed) {
    const clash = indexed.find(
      (other) =>
        other.index < index &&
        other.event.vehicleIds.some((id) => event.vehicleIds.includes(id)) &&
        wholeMilliseconds(other.event.missionClockSeconds) ===
          wholeMilliseconds(event.missionClockSeconds),
    );
    if (clash !== undefined) {
      fail(
        at(`${ROOT}.events`, index),
        `"${event.name}" at ${String(event.missionClockSeconds)} s falls in the same whole millisecond as "${clash.event.name}" at ${String(clash.event.missionClockSeconds)} s (${at(`${ROOT}.events`, clash.index)}) once both are rounded to the millisecond, as the trajectory file writes times; both are carried for the same vehicle, which needs a phase boundary for each`,
      );
    }
  }
}

function checkPlannedEnds(
  vehicles: readonly PlannedVehicle[],
  events: readonly PlannedEvent[],
): void {
  vehicles.forEach((vehicle, index) => {
    if (vehicle.plannedEnd === undefined) return;
    const path = `${at(`${ROOT}.vehicles`, index)}.plannedEndPoint.event`;
    const { event: name } = vehicle.plannedEnd;
    const event = carriedEventOf(events, vehicle.id, name);
    if (event === undefined) {
      fail(path, `no carried event "${name}" concerns vehicle "${vehicle.id}"`);
    }
    const { kind } = vehicle.plannedEnd;
    if (
      (kind === "separation" || kind === "drawn-to-separation") &&
      !event.separatesVehicles
    ) {
      fail(
        path,
        `a "${kind}" end is at the vehicle's last separation, but "${name}" separates no vehicles`,
      );
    }
    const marked = vehicle.approximateAfterEvent;
    if (marked !== undefined) {
      const markedPath = `${at(`${ROOT}.vehicles`, index)}.approximateAfter.event`;
      const from = carriedEventOf(events, vehicle.id, marked);
      if (from === undefined) {
        fail(
          markedPath,
          `no carried event "${marked}" concerns vehicle "${vehicle.id}"`,
        );
      }
      if (!(from.missionClockSeconds < event.missionClockSeconds)) {
        fail(
          markedPath,
          `"${marked}" at ${String(from.missionClockSeconds)} s is not before the vehicle's end, "${name}" at ${String(event.missionClockSeconds)} s, so it would mark no point`,
        );
      }
    }
    // A vehicle drawn only as far as a separation flies on after it: its
    // later events are listed, and not drawn.
    if (kind === "drawn-to-separation") return;
    const last = lastCarriedEventOf(events, vehicle.id);
    if (
      last !== undefined &&
      last.missionClockSeconds > event.missionClockSeconds
    ) {
      fail(
        path,
        `"${name}" at ${String(event.missionClockSeconds)} s ends the flight of "${vehicle.id}", but its event "${last.name}" comes later, at ${String(last.missionClockSeconds)} s`,
      );
    }
  });
}

/**
 * A departure during the burn that starts at `departureEvent`, which ended
 * early at a cut-off the builder solves for. The burn's published end is
 * the vehicle's next carried event; it happened, but earlier, so the
 * correction must list it with `flown: true`.
 */
function readBurnEndsEarly(
  value: unknown,
  path: string,
  departureEvent: PlannedEvent,
  {
    vehicleId,
    events,
    eventsNotFlownAsPlanned,
    notFlownPath,
  }: {
    readonly vehicleId: string;
    readonly events: readonly PlannedEvent[];
    readonly eventsNotFlownAsPlanned: readonly EventNotFlownAsPlanned[];
    readonly notFlownPath: string;
  },
): BurnEndsEarly {
  const json = readObject(value, path, ["cutOffSolvedFor"]);
  const cutOffSolvedFor = readOneOf(
    json.cutOffSolvedFor,
    `${path}.cutOffSolvedFor`,
    ["end-point-downrange-distance"],
  );
  const burnEnd = events
    .filter(
      (event) =>
        event.carried &&
        event.vehicleIds.includes(vehicleId) &&
        event.missionClockSeconds > departureEvent.missionClockSeconds,
    )
    .reduce<PlannedEvent | undefined>(
      (first, event) =>
        first === undefined ||
        event.missionClockSeconds < first.missionClockSeconds
          ? event
          : first,
      undefined,
    );
  if (burnEnd === undefined) {
    fail(
      path,
      `"${departureEvent.name}" is the last carried event of "${vehicleId}", so no burn starts there to end early`,
    );
  }
  const listed = eventsNotFlownAsPlanned.find(
    ({ name }) => name === burnEnd.name,
  );
  if (listed?.flown !== true) {
    fail(
      notFlownPath,
      `must list "${burnEnd.name}", the published end of the burn that ended early, with "flown": true, so that it is shown as flown differently, never as flown as planned`,
    );
  }
  return { cutOffSolvedFor };
}

function readHandCorrection(
  value: unknown,
  path: string,
  vehicles: ReadonlyMap<string, PlannedVehicle>,
  events: readonly PlannedEvent[],
): HandCorrection {
  const json = readObject(value, path, [
    "vehicleId",
    "departsFromPlan",
    "endTime",
    "endPoint",
    "eventsNotFlownAsPlanned",
  ]);
  const vehicleId = readName(json.vehicleId, `${path}.vehicleId`);
  if (vehicles.get(vehicleId)?.plannedEnd === undefined) {
    fail(
      `${path}.vehicleId`,
      `no vehicle "${vehicleId}" with a planned end point in ${ROOT}.vehicles`,
    );
  }

  const endTimePath = `${path}.endTime`;
  const endTime = readObject(json.endTime, endTimePath, [
    "missionClockSeconds",
  ]);
  const endMissionClockSeconds = readMissionClockSeconds(
    endTime.missionClockSeconds,
    `${endTimePath}.missionClockSeconds`,
  );
  const last = lastCarriedEventOf(events, vehicleId);
  if (last !== undefined && last.missionClockSeconds > endMissionClockSeconds) {
    fail(
      `${endTimePath}.missionClockSeconds`,
      `ends "${vehicleId}" at ${String(endMissionClockSeconds)} s, before its event "${last.name}" at ${String(last.missionClockSeconds)} s, which the trajectory must still carry`,
    );
  }

  const departurePath = `${path}.departsFromPlan.event`;
  const departure = readObject(
    json.departsFromPlan,
    `${path}.departsFromPlan`,
    ["event"],
    ["burnEndsEarly"],
  );
  const departsAtEvent = readName(departure.event, departurePath);
  const departureEvent = carriedEventOf(events, vehicleId, departsAtEvent);
  if (departureEvent === undefined) {
    fail(
      departurePath,
      `no carried event "${departsAtEvent}" concerns vehicle "${vehicleId}"`,
    );
  }
  if (departureEvent.missionClockSeconds >= endMissionClockSeconds) {
    fail(
      departurePath,
      `"${departsAtEvent}" at ${String(departureEvent.missionClockSeconds)} s is not before the corrected end at ${String(endMissionClockSeconds)} s`,
    );
  }

  const endPointPath = `${path}.endPoint`;
  const endPoint = readObject(json.endPoint, endPointPath, [
    "approximate",
    "latitudeDeg",
    "longitudeDeg",
    "height",
  ]);
  if (!readBoolean(endPoint.approximate, `${endPointPath}.approximate`)) {
    fail(
      `${endPointPath}.approximate`,
      "must be true: a hand-corrected end point is always approximate",
    );
  }
  const height = readObject(endPoint.height, `${endPointPath}.height`, [
    "heightAboveEllipsoidM",
  ]);

  const notFlownPath = `${path}.eventsNotFlownAsPlanned`;
  const eventsNotFlownAsPlanned = readArray(
    json.eventsNotFlownAsPlanned,
    notFlownPath,
  ).map((entry, index) => {
    const entryPath = at(notFlownPath, index);
    const notFlown = readObject(entry, entryPath, [
      "name",
      "vehicleId",
      "missionClockSeconds",
      "flown",
    ]);
    const name = readName(notFlown.name, `${entryPath}.name`);
    if (readName(notFlown.vehicleId, `${entryPath}.vehicleId`) !== vehicleId) {
      fail(
        `${entryPath}.vehicleId`,
        `must be "${vehicleId}", the corrected vehicle`,
      );
    }
    const event = events.find(
      (candidate) =>
        candidate.name === name && candidate.vehicleIds.includes(vehicleId),
    );
    if (event === undefined) {
      fail(
        `${entryPath}.name`,
        `no event "${name}" concerns vehicle "${vehicleId}"`,
      );
    }
    const seconds = readMissionClockSeconds(
      notFlown.missionClockSeconds,
      `${entryPath}.missionClockSeconds`,
    );
    if (seconds !== event.missionClockSeconds) {
      fail(
        `${entryPath}.missionClockSeconds`,
        `is ${String(seconds)} s, but "${name}" is published at ${String(event.missionClockSeconds)} s`,
      );
    }
    return { name, flown: readBoolean(notFlown.flown, `${entryPath}.flown`) };
  });
  const plannedEndEvent = vehicles.get(vehicleId)?.plannedEnd?.event;
  if (plannedEndEvent !== undefined) {
    const listed = eventsNotFlownAsPlanned.findIndex(
      ({ name }) => name === plannedEndEvent,
    );
    if (listed === -1) {
      fail(
        notFlownPath,
        `must list "${plannedEndEvent}", the event of the planned end point that this correction replaces, so that it is never shown as flown`,
      );
    }
    if (eventsNotFlownAsPlanned[listed]?.flown !== false) {
      fail(
        `${at(notFlownPath, listed)}.flown`,
        `must be false: "${plannedEndEvent}" is the event of the planned end point that this correction replaces, which did not happen, and must never be shown as flown`,
      );
    }
  }

  const burnEndsEarly =
    departure.burnEndsEarly === undefined
      ? undefined
      : readBurnEndsEarly(
          departure.burnEndsEarly,
          `${path}.departsFromPlan.burnEndsEarly`,
          departureEvent,
          {
            vehicleId,
            events,
            eventsNotFlownAsPlanned,
            notFlownPath,
          },
        );

  return {
    vehicleId,
    departsAtEvent,
    ...(burnEndsEarly === undefined ? {} : { burnEndsEarly }),
    endMissionClockSeconds,
    endPoint: {
      latitudeRad: readLatitudeRad(
        endPoint.latitudeDeg,
        `${endPointPath}.latitudeDeg`,
      ),
      longitudeRad: readLongitudeRad(
        endPoint.longitudeDeg,
        `${endPointPath}.longitudeDeg`,
      ),
      altitudeM: readNumberFromTo(
        height.heightAboveEllipsoidM,
        `${endPointPath}.height.heightAboveEllipsoidM`,
        {
          min: -LIMITS.maxPositionComponentM,
          max: LIMITS.maxPositionComponentM,
        },
      ),
    },
    eventsNotFlownAsPlanned,
  };
}

/**
 * Whether a record's vehicle, as given, flies nothing that uses a target
 * orbit: a booster whose planned end is not on an orbit, one that ends on
 * a site, a droneship or its separation, or any vehicle drawn only as far
 * as its separation (`drawn-to-separation`), whose drawing stops before
 * any flight to an orbit. A booster ending on an `orbit` or a
 * `departure-orbit` end needs the target orbit as any vehicle would.
 */
function fliesOffOrbit(vehicle: object): boolean {
  const { kind, plannedEndPoint } = vehicle as {
    readonly kind?: unknown;
    readonly plannedEndPoint?: unknown;
  };
  const endKind =
    typeof plannedEndPoint === "object" && plannedEndPoint !== null
      ? (plannedEndPoint as { readonly kind?: unknown }).kind
      : undefined;
  return (
    endKind === "drawn-to-separation" ||
    (kind === "booster" && endKind !== "orbit" && endKind !== "departure-orbit")
  );
}

/**
 * Whether the record, as given, lets its launch direction and target orbit
 * be absent: only where it lists its vehicles and none of them, or, with
 * `exceptOffOrbit`, none but vehicles that fly nothing using a target
 * orbit (`fliesOffOrbit`), has a planned end point. A record
 * whose vehicles cannot be told apart this way is read as needing both, as
 * every record did before.
 */
function mayLackFlightGeometry(
  json: unknown,
  { exceptOffOrbit }: { readonly exceptOffOrbit: boolean },
): boolean {
  if (typeof json !== "object" || json === null) return false;
  const { vehicles } = json as { readonly vehicles?: unknown };
  return (
    Array.isArray(vehicles) &&
    vehicles.every(
      (vehicle: unknown) =>
        typeof vehicle === "object" &&
        vehicle !== null &&
        (!Object.hasOwn(vehicle, "plannedEndPoint") ||
          (vehicle as { readonly plannedEndPoint?: unknown })
            .plannedEndPoint === undefined ||
          (exceptOffOrbit && fliesOffOrbit(vehicle))),
    )
  );
}

/**
 * Reads a mission record (`data/missions/<mission>.json`, parsed) into the
 * `MissionPlan` the trajectory builder takes, resolving its references to
 * canonical events, vehicles and sites. Throws a `MalformedTrajectoriesError`
 * naming the first problem and where it is, with paths starting
 * `missionRecord`, such as `missionRecord.events[12].name`. Besides the
 * shape of each value, it rejects:
 *
 * - an event whose name is not canonical, or that concerns a vehicle the
 *   record does not list, or a kind of vehicle the event cannot concern;
 * - a carried event before liftoff, since trajectories start there;
 * - two carried events of one vehicle in the same whole millisecond, once
 *   rounded to it as the trajectory file writes times;
 * - two events of one vehicle with one name (see `assertWellFormed`);
 * - a site reference that does not resolve;
 * - a droneship's typical position not marked approximate, or with no
 *   source, or without its `uncertainty` (`{ "kind": "radius",
 *   "radiusM": … }`, above 0, or `{ "kind": "unknown" }`, with no radius)
 *   and its `basis` (`"published"` or `"inferred"`);
 * - a planned end point with a key of another kind of end, which would not
 *   be used: a `siteId` on a droneship's or an orbit's end, a
 *   `typicalPosition` on a fixed site's or an orbit's, or an `orbit` or a
 *   `targetOrbit` on any;
 * - a planned end whose event is not the vehicle's last carried event;
 * - a hand correction for an unknown vehicle, ending before an event it must
 *   still carry, departing from the plan at an event that is not one of the
 *   vehicle's carried events before that end, with an end point not
 *   marked approximate, or not listing the planned end's event among those
 *   not flown as planned, with `flown: false`;
 * - a departure during a burn that ended early (`burnEndsEarly`) with a
 *   cut-off rule other than `end-point-downrange-distance`, at the
 *   vehicle's last carried event, or not listing the burn's published end,
 *   the vehicle's next carried event, as flown differently, with
 *   `flown: true`;
 * - a T-zero that is not a real UTC date-time;
 * - a `departure-orbit` end in a record with no `departureOrbit`, and a
 *   `departureOrbit` in a record with no such end, which would not be
 *   used;
 * - a record without its `launchDirection` where any vehicle has a planned
 *   end point, or without its `targetOrbit` where any vehicle but a booster
 *   has one, or a booster has an `orbit` or `departure-orbit` end. Where none has, no trajectory is built, and either may be
 *   absent; the plan then has none, and `trajectoryPlan` refuses it to the
 *   builder. Where only boosters have one, as NROL-97's side boosters and
 *   center core do while no source gives its second stage's orbit, the
 *   target orbit may be absent: a booster's flight never uses it, and the
 *   builder refuses a flight to orbit without it (`targetOrbitOf`). Either,
 *   where given, is read as always.
 *
 * Keys this reader does not need, such as sources and quotations, are
 * ignored.
 */
export function readMissionPlan(
  json: unknown,
  references: MissionPlanReferences,
): MissionPlan {
  // The launch direction and the target orbit are needed only to build a
  // trajectory, and so may be absent only where no vehicle has a planned
  // end point. Decided from the record as given, before anything is read,
  // so that a record with one is read exactly as before, keys and messages
  // in the same order.
  const flightGeometry = ["launchDirection", "targetOrbit"];
  const mayLack = mayLackFlightGeometry(json, { exceptOffOrbit: false });
  const mayLackOrbit = mayLackFlightGeometry(json, { exceptOffOrbit: true });
  const record = readObject(
    json,
    ROOT,
    [
      "mission",
      "rocket",
      "tZero",
      "launchSiteId",
      ...(mayLack ? [] : ["launchDirection"]),
      ...(mayLackOrbit ? [] : ["targetOrbit"]),
      "vehicles",
      "events",
    ],
    ["flown", "departureOrbit", "earthOrientationAtTZero", ...flightGeometry],
  );

  const vehiclesPath = `${ROOT}.vehicles`;
  const vehicleList = readArray(record.vehicles, vehiclesPath).map(
    (vehicle, index) =>
      readVehicle(vehicle, at(vehiclesPath, index), references),
  );
  const vehicles = new Map<string, PlannedVehicle>();
  vehicleList.forEach((vehicle, index) => {
    if (vehicles.has(vehicle.id)) {
      fail(`${at(vehiclesPath, index)}.id`, `"${vehicle.id}" is given twice`);
    }
    vehicles.set(vehicle.id, vehicle);
  });

  const eventsPath = `${ROOT}.events`;
  const events = readArray(record.events, eventsPath).map((event, index) =>
    readEvent(event, at(eventsPath, index), vehicles, references),
  );
  assertWellFormedEvents(events, eventsPath);
  checkCarriedEventsApart(events);
  checkPlannedEnds(vehicleList, events);
  checkSplashdowns(vehicleList, events);

  const correctionsPath = `${ROOT}.flown.handCorrections`;
  const flown =
    record.flown === undefined
      ? undefined
      : readObject(record.flown, `${ROOT}.flown`, [], ["handCorrections"]);
  const handCorrections =
    flown?.handCorrections === undefined
      ? []
      : readArray(flown.handCorrections, correctionsPath).map(
          (correction, index) =>
            readHandCorrection(
              correction,
              at(correctionsPath, index),
              vehicles,
              events,
            ),
        );
  handCorrections.forEach((correction, index) => {
    if (
      handCorrections.findIndex(
        ({ vehicleId }) => vehicleId === correction.vehicleId,
      ) !== index
    ) {
      fail(
        `${at(correctionsPath, index)}.vehicleId`,
        `"${correction.vehicleId}" has a hand correction already`,
      );
    }
  });

  const mission = readObject(record.mission, `${ROOT}.mission`, ["title"]);
  const rocket = readObject(
    record.rocket,
    `${ROOT}.rocket`,
    ["name"],
    ["vehicleProfileId"],
  );
  const tZero = readObject(record.tZero, `${ROOT}.tZero`, ["utc", "precision"]);
  const direction =
    mayLack && record.launchDirection === undefined
      ? undefined
      : readObject(
          record.launchDirection,
          `${ROOT}.launchDirection`,
          ["azimuthGroundRelativeDeg", "azimuthInertialDeg"],
          ["source", "estimateRange"],
        );
  const orbitPath = `${ROOT}.targetOrbit`;
  const orbit =
    mayLackOrbit && record.targetOrbit === undefined
      ? undefined
      : readObject(record.targetOrbit, orbitPath, [
          "perigeeAltitudeM",
          "apogeeAltitudeM",
          "inclinationDeg",
        ]);
  const altitudeRange = { min: 0, max: LIMITS.maxPositionComponentM };
  const tZeroMs = readUtcMs(tZero.utc, `${ROOT}.tZero.utc`);
  const earthOrientationAtTZero = readEarthOrientation(
    record.earthOrientationAtTZero,
    tZeroMs,
  );
  const departureOrbit = readDepartureOrbit(
    record.departureOrbit,
    vehicleList,
    events,
    tZeroMs,
    earthOrientationAtTZero,
  );
  const perigeeAltitudeM =
    orbit === undefined
      ? undefined
      : readNumberFromTo(
          orbit.perigeeAltitudeM,
          `${orbitPath}.perigeeAltitudeM`,
          altitudeRange,
        );
  return {
    title: readName(mission.title, `${ROOT}.mission.title`),
    rocket: readName(rocket.name, `${ROOT}.rocket.name`),
    ...(rocket.vehicleProfileId === undefined
      ? {}
      : {
          vehicleProfileId: readName(
            rocket.vehicleProfileId,
            `${ROOT}.rocket.vehicleProfileId`,
          ),
        }),
    tZeroMs,
    tZeroPrecision: readOneOf(
      tZero.precision,
      `${ROOT}.tZero.precision`,
      T_ZERO_PRECISIONS,
    ),
    launchSite: readSiteReference(
      record.launchSiteId,
      `${ROOT}.launchSiteId`,
      references.sites,
    ),
    ...(direction === undefined
      ? {}
      : {
          launchDirection: {
            azimuthGroundRelativeRad: readAzimuthRad(
              direction.azimuthGroundRelativeDeg,
              `${ROOT}.launchDirection.azimuthGroundRelativeDeg`,
            ),
            azimuthInertialRad: readAzimuthRad(
              direction.azimuthInertialDeg,
              `${ROOT}.launchDirection.azimuthInertialDeg`,
            ),
            ...readEstimateRange(direction),
          },
        }),
    ...(orbit === undefined || perigeeAltitudeM === undefined
      ? {}
      : {
          targetOrbit: {
            perigeeAltitudeM,
            apogeeAltitudeM: readNumberFromTo(
              orbit.apogeeAltitudeM,
              `${orbitPath}.apogeeAltitudeM`,
              { ...altitudeRange, min: perigeeAltitudeM },
            ),
            inclinationRad: readDegreesAsRadians(
              orbit.inclinationDeg,
              `${orbitPath}.inclinationDeg`,
              { min: 0, max: 180 },
            ),
          },
        }),
    ...(departureOrbit === undefined ? {} : { departureOrbit }),
    ...(earthOrientationAtTZero === undefined
      ? {}
      : { earthOrientationAtTZero }),
    vehicles: vehicleList,
    events,
    handCorrections,
  };
}

/** A vector of three finite numbers in kilometers, or in kilometers per second, in meters. */
function readKilometers(value: unknown, path: string): Vector3 {
  const numbers = readArray(value, path);
  if (numbers.length !== 3) {
    fail(path, `expected three numbers, got ${String(numbers.length)}`);
  }
  const [x, y, z] = numbers.map(
    (number, index) =>
      readFiniteNumber(number, at(path, index)) * METERS_PER_KILOMETER,
  );
  return [x ?? Number.NaN, y ?? Number.NaN, z ?? Number.NaN];
}

/**
 * How far from a right angle, or from a length of one, the axes of Earth's
 * orientation may be: the Moon's four positions each have 16 digits of some
 * 400,000 km, so the three differences, of some 6,400 km, are good to a
 * few parts in 10¹⁴. A wrong digit, or a position from another place or
 * instant, misses by far more.
 */
const ORIENTATION_TOLERANCE = 1e-9;

/**
 * Earth's orientation at T-zero from the record's
 * `earthOrientationAtTZero`: the Moon's geometric position in the ICRF at
 * T-zero, in kilometers as NASA/JPL Horizons gives it, from Earth's center
 * and from the WGS 84 ellipsoid at latitude 0 and longitude 0, at latitude
 * 0 and longitude 90° east, and at the north pole
 * (`earthOrientationFromMoonPositions`). Refuses positions that do not
 * give three axes of length one at right angles, as positions misread, or
 * read at different instants, would not.
 */
function readEarthOrientation(
  value: unknown,
  tZeroMs: number,
): EarthOrientation | undefined {
  if (value === undefined) return undefined;
  const path = `${ROOT}.earthOrientationAtTZero`;
  const positionsPath = `${path}.moonPositionsKm`;
  const positions = readObject(
    readObject(value, path, ["moonPositionsKm"]).moonPositionsKm,
    positionsPath,
    [
      "fromEarthCenter",
      "fromLongitude0Latitude0",
      "fromLongitude90Latitude0",
      "fromNorthPole",
    ],
  );
  const orientation = earthOrientationFromMoonPositions({
    instantMs: tZeroMs,
    fromEarthCenterM: readKilometers(
      positions.fromEarthCenter,
      `${positionsPath}.fromEarthCenter`,
    ),
    fromLongitude0Latitude0M: readKilometers(
      positions.fromLongitude0Latitude0,
      `${positionsPath}.fromLongitude0Latitude0`,
    ),
    fromLongitude90Latitude0M: readKilometers(
      positions.fromLongitude90Latitude0,
      `${positionsPath}.fromLongitude90Latitude0`,
    ),
    fromNorthPoleM: readKilometers(
      positions.fromNorthPole,
      `${positionsPath}.fromNorthPole`,
    ),
  });
  const { xAxis, yAxis, zAxis } = orientation;
  const off = Math.max(
    Math.abs(length(xAxis) - 1),
    Math.abs(length(yAxis) - 1),
    Math.abs(length(zAxis) - 1),
    Math.abs(dot(xAxis, yAxis)),
    Math.abs(dot(yAxis, zAxis)),
    Math.abs(dot(zAxis, xAxis)),
    length(subtract(cross(xAxis, yAxis), zAxis)),
  );
  if (!(off <= ORIENTATION_TOLERANCE)) {
    fail(
      positionsPath,
      "the four positions of the Moon do not give Earth three axes of length one at right angles, x to y to z; they must be read at T-zero, from Earth's center and from the ellipsoid at latitude 0 and longitude 0, at latitude 0 and longitude 90° east, and at the north pole",
    );
  }
  return orientation;
}

/**
 * The frames a record may give a measured state in, each taken as the
 * ICRF: the ICRF itself, and EME2000, Earth's mean equator and equinox of
 * J2000, which NASA's files of Orion name. The two differ by a fixed turn
 * of about 0.02 arcseconds (packages/flight-model/README.md, "SLS and
 * Artemis I and II", "The frame"), which is not applied.
 */
const MEASURED_STATE_FRAMES = ["ICRF", "EME2000"] as const;

/**
 * The record's departure orbit, which a vehicle ending on it needs and
 * which is refused where none does, since it would not be used: its C3,
 * counted with Earth's oblateness, from twice the most negative energy a
 * state above the surface can have to a fast escape; its perigee altitude;
 * its inclination; and, where given, its ascending node, with the
 * tolerance the acceptance bar holds the end to, which the builder steers
 * the upper stage onto, or a state it passes through (`passesThrough`),
 * which the builder steers the burn onto it to arrive at.
 *
 * `passesThrough` gives a measured state of the payload as its source
 * does: the event it is at, which must be an event the vehicle ending on
 * the orbit carries; its instant (`utc`), which must be that event's time,
 * to the millisecond; its frame; and its position and velocity in
 * kilometers and kilometers per second. It is turned into the inertial
 * frame by the record's `earthOrientationAtTZero`, which it needs.
 */
function readDepartureOrbit(
  value: unknown,
  vehicles: readonly PlannedVehicle[],
  events: readonly PlannedEvent[],
  tZeroMs: number,
  earthOrientationAtTZero: EarthOrientation | undefined,
): DepartureOrbit | undefined {
  const path = `${ROOT}.departureOrbit`;
  const endsOnIt = vehicles.findIndex(
    ({ plannedEnd }) => plannedEnd?.kind === "departure-orbit",
  );
  if (value === undefined) {
    if (endsOnIt !== -1) {
      fail(
        `${at(`${ROOT}.vehicles`, endsOnIt)}.plannedEndPoint`,
        `is a "departure-orbit" end, but the record has no "departureOrbit"`,
      );
    }
    return undefined;
  }
  if (endsOnIt === -1) {
    fail(
      path,
      'no vehicle has a "departure-orbit" end, so it would not be used',
    );
  }
  const orbit = readObject(
    value,
    path,
    ["c3WithOblatenessM2PerS2", "perigeeAltitudeM", "inclinationDeg"],
    ["ascendingNode", "passesThrough"],
  );
  const nodePath = `${path}.ascendingNode`;
  const node =
    orbit.ascendingNode === undefined
      ? undefined
      : readObject(orbit.ascendingNode, nodePath, [
          "longitudeDeg",
          "toleranceDeg",
        ]);
  const throughPath = `${path}.passesThrough`;
  if (node !== undefined && orbit.passesThrough !== undefined) {
    fail(
      throughPath,
      'fixes the whole orbit, its ascending node too, so the record must not also give "ascendingNode"',
    );
  }
  return {
    ...(node === undefined
      ? {}
      : {
          ascendingNode: {
            longitudeRad: readLongitudeRad(
              node.longitudeDeg,
              `${nodePath}.longitudeDeg`,
            ),
            toleranceRad: readDegreesAsRadians(
              node.toleranceDeg,
              `${nodePath}.toleranceDeg`,
              { min: 0, max: 180 },
            ),
          },
        }),
    ...(orbit.passesThrough === undefined
      ? {}
      : {
          passesThrough: readPassesThrough(
            orbit.passesThrough,
            throughPath,
            vehicles[endsOnIt]?.id ?? "",
            events,
            tZeroMs,
            earthOrientationAtTZero,
          ),
        }),
    c3WithOblatenessM2PerS2: readNumberFromTo(
      orbit.c3WithOblatenessM2PerS2,
      `${path}.c3WithOblatenessM2PerS2`,
      {
        min: (-2 * WGS84_GM_M3_PER_S2) / WGS84_SEMI_MINOR_AXIS_M,
        max: 1e9,
      },
    ),
    perigeeAltitudeM: readNumberFromTo(
      orbit.perigeeAltitudeM,
      `${path}.perigeeAltitudeM`,
      { min: 0, max: LIMITS.maxPositionComponentM },
    ),
    inclinationRad: readDegreesAsRadians(
      orbit.inclinationDeg,
      `${path}.inclinationDeg`,
      { min: 0, max: 180 },
    ),
  };
}

/** A departure orbit's `passesThrough`: see `readDepartureOrbit`. */
function readPassesThrough(
  value: unknown,
  path: string,
  vehicleId: string,
  events: readonly PlannedEvent[],
  tZeroMs: number,
  earthOrientationAtTZero: EarthOrientation | undefined,
): NonNullable<DepartureOrbit["passesThrough"]> {
  const through = readObject(value, path, [
    "event",
    "utc",
    "frame",
    "positionKm",
    "velocityKmPerS",
  ]);
  const eventName = readName(through.event, `${path}.event`);
  const event = events.find(
    ({ name, vehicleIds, carried }) =>
      name === eventName && carried && vehicleIds.includes(vehicleId),
  );
  if (event === undefined) {
    fail(
      `${path}.event`,
      `"${eventName}" is not an event "${vehicleId}", which ends on the departure orbit, carries`,
    );
  }
  const instantMs = readUtcMs(through.utc, `${path}.utc`);
  const eventMs = Math.round(event.missionClockSeconds * 1000);
  if (instantMs - tZeroMs !== eventMs) {
    fail(
      `${path}.utc`,
      `is ${String((instantMs - tZeroMs) / 1000)} s after T-zero, but "${eventName}" is at ${String(event.missionClockSeconds)} s: the state must be at its event's time, to the millisecond`,
    );
  }
  readOneOf(through.frame, `${path}.frame`, MEASURED_STATE_FRAMES);
  if (earthOrientationAtTZero === undefined) {
    fail(
      path,
      'is in a calendar-based frame, so the record must give "earthOrientationAtTZero" to turn it into the inertial frame',
    );
  }
  return {
    missionClockSeconds: event.missionClockSeconds,
    inertial: inertialFromIcrf(
      {
        positionM: readKilometers(through.positionKm, `${path}.positionKm`),
        velocityMPerS: readKilometers(
          through.velocityKmPerS,
          `${path}.velocityKmPerS`,
        ),
      },
      earthOrientationAtTZero,
    ),
  };
}
