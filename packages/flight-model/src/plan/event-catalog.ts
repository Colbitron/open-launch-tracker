import {
  fail,
  readArray,
  readBoolean,
  readObject,
} from "../trajectory-file/read-json";
import { at, readDistinctNames, readName } from "./read-data";

/** What the flight model needs to know of one canonical event. */
export interface CanonicalEvent {
  readonly name: string;
  /** The kinds of vehicle the event may concern, such as `booster`. */
  readonly vehicleKinds: readonly string[];
  /**
   * Whether a trajectory carries the event at a phase boundary. Events that
   * only mark the mission clock, such as propellant loading, are displayed
   * but not carried.
   */
  readonly carriedByTrajectory: boolean;
  /** Whether vehicles that flew together part at the event. */
  readonly separatesVehicles: boolean;
}

/**
 * The canonical events by name, and the kinds of vehicle there are: what
 * `data/event-names.json` holds, less the wordings, which matter only for
 * reading SpaceX's timelines.
 */
export interface EventCatalog {
  readonly vehicleKinds: ReadonlySet<string>;
  readonly events: ReadonlyMap<string, CanonicalEvent>;
}

/**
 * Reads the event-name mapping (`data/event-names.json`, parsed) into an
 * `EventCatalog`. Throws a `MalformedTrajectoriesError` naming the first
 * problem and where it is, with paths starting `eventNames`: a canonical
 * name given twice, or an event concerning a kind of vehicle the file does
 * not define. Keys this reader does not need are ignored.
 */
export function readEventCatalog(json: unknown): EventCatalog {
  const file = readObject(json, "eventNames", ["vehicleKinds", "events"]);
  // Checked to be an object; its keys are the kinds.
  readObject(file.vehicleKinds, "eventNames.vehicleKinds", []);
  const vehicleKinds = new Set(Object.keys(file.vehicleKinds as object));
  for (const kind of vehicleKinds) {
    readName(kind, `eventNames.vehicleKinds["${kind}"]`);
  }

  const events = new Map<string, CanonicalEvent>();
  readArray(file.events, "eventNames.events").forEach((value, index) => {
    const path = at("eventNames.events", index);
    const json = readObject(value, path, [
      "name",
      "vehicleKinds",
      "carriedByTrajectory",
      "separatesVehicles",
    ]);
    const name = readName(json.name, `${path}.name`);
    if (events.has(name)) fail(`${path}.name`, `"${name}" is defined twice`);
    const kinds = readDistinctNames(json.vehicleKinds, `${path}.vehicleKinds`);
    kinds.forEach((kind, kindIndex) => {
      if (!vehicleKinds.has(kind)) {
        fail(
          at(`${path}.vehicleKinds`, kindIndex),
          `"${kind}" is not a vehicle kind defined in eventNames.vehicleKinds`,
        );
      }
    });
    events.set(name, {
      name,
      vehicleKinds: kinds,
      carriedByTrajectory: readBoolean(
        json.carriedByTrajectory,
        `${path}.carriedByTrajectory`,
      ),
      separatesVehicles: readBoolean(
        json.separatesVehicles,
        `${path}.separatesVehicles`,
      ),
    });
  });
  return { vehicleKinds, events };
}
