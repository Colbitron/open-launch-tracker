/**
 * Where a viewer left a mission, so that coming back to it puts them back
 * there: the moment on show, whether the clock was live, running or
 * paused, the replay speed, the view center and the camera's zoom and angle
 * about it. The mission page keeps it
 * as the viewer goes (ShownMission.svelte) and reads it when the mission is
 * next shown. The rules are here, as plain functions with tests; the README's
 * "Coming back to a mission" gives the reasons.
 *
 * What is stored: one item in the browser's sessionStorage, under the key
 * "open-launch-tracker:places-left", holding at most
 * {@link PLACES_KEPT} missions, the most recently left first, each for
 * {@link PLACE_LASTS_MS} from when it was last left:
 *
 *     {"version":1,"places":[{"mission":"starship-flight-15",
 *       "leftAt":1794700000000,"mode":"paused","seconds":395,"speed":10,
 *       "center":"ship","camera":{"distance":480000,"bearing":-25.5,
 *       "elevation":12}}]}
 *
 * With the Sun-Earth L2 point as the view center the place has
 * `"centerPoint":"sun-earth-l2"`, the mission file's name for it, in place
 * of `center`, so that a reader from before it, which knows no such field,
 * takes the place as left with Earth; with the Moon, `"centerPoint":"moon"`,
 * the mission file's name for that, which a reader from before the Moon
 * takes as Earth in the same way.
 *
 * The camera is kept relative to the view center (view-center.ts,
 * `CameraView`), in meters and degrees: with a vehicle, L2 or the Moon, `distance`,
 * `bearing` and `elevation`; with Earth, `longitude`, `latitude`, `height`,
 * `heading`, `pitch` and `roll`, and only once the viewer has moved it, since
 * until then the page fits the whole Earth to the view by itself. A place
 * written before the camera was kept has none, and the rest of it is taken
 * up all the same, so the format's version stays 1. The camera is the one
 * field that is optional and has many numbers: one that is not as above,
 * such as a number that is not finite, which JSON writes as null, or a
 * camera written by a later version with other fields, is taken as none,
 * and the rest of the place is kept.
 *
 * It stays in the tab it was written in, goes when that tab is closed, is
 * sent nowhere and says nothing about who the viewer is. It is a
 * convenience, not analytics, so it needs no consent.
 *
 * Nothing here throws. A browser that refuses storage, or has no room,
 * keeps nothing, and the page opens as it always has. A write that fails
 * keeps the place most recently left alone, or if that fails too removes
 * what was stored, so no place older than the viewer's latest change comes
 * back. What is read is checked field by field and never trusted: a value
 * that is not this format is taken as nothing kept, and a place that is
 * malformed, but for its camera, too old or dated more than a few seconds
 * in the future is dropped.
 */
import { isMissionId } from "#lib/mission-address.js";
import type { CameraView } from "#lib/mission/view-center.js";
import { REAL_TIME, REPLAY_SPEEDS } from "#lib/replay/speeds.js";
import type { ReplaySpeed } from "#lib/replay/speeds.js";

/** The name of the item in the browser's storage. */
export const PLACES_KEY = "open-launch-tracker:places-left";

/** How many missions' places are kept: the most recently left. */
export const PLACES_KEPT = 3;

/** How long a place is kept after the mission was last left: 24 hours. */
export const PLACE_LASTS_MS = 24 * 60 * 60 * 1000;

/**
 * How far in the future a place may seem to have been left and still be
 * kept: 5 seconds, so that a device's clock corrected back by a second or
 * so just after a place was written does not drop it.
 */
export const CLOCK_STEP_ALLOWED_MS = 5 * 1000;

const FORMAT_VERSION = 1;

/** The longest vehicle id taken from storage, in UTF-16 code units. */
const MAX_VEHICLE_ID_LENGTH = 200;

/**
 * The farthest a camera taken from storage may be from its center, in
 * meters: beyond anything either center allows, which the camera then
 * brings within its own limits.
 */
const MAX_CAMERA_DISTANCE_M = 1e11;
/** The lowest a camera over Earth taken from storage may be, in meters. */
const MIN_CAMERA_HEIGHT_M = -1e4;

/** A view center that is a point of its own, not Earth or a vehicle. */
export type CenterPoint = "l2" | "moon";

const CENTER_POINTS: readonly CenterPoint[] = ["l2", "moon"];

/** Each as stored: the mission file's names for them. */
const STORED_POINT: Readonly<Record<CenterPoint, string>> = {
  l2: "sun-earth-l2",
  moon: "moon",
};

/** Where a viewer left one mission. */
export type PlaceLeft = {
  readonly missionId: string;
  /** When it was left, by the device's clock, in milliseconds since the Unix epoch. */
  readonly leftAtMs: number;
  /** The replay speed chosen. */
  readonly speed: ReplaySpeed;
  /** The vehicle that was the view center; undefined for Earth, L2 or the Moon. */
  readonly centerVehicleId: string | undefined;
  /** "l2" where the Sun-Earth L2 point was the view center, "moon" the Moon. */
  readonly centerPoint?: CenterPoint | undefined;
  /**
   * The camera's zoom and angle about the view center, of the kind the
   * center has; undefined where the page places the camera by itself, as
   * with the whole Earth fitted to the view, and in a place written before
   * the camera was kept.
   */
  readonly camera: CameraView | undefined;
} & (
  | {
      /** Viewed live: there is no moment to come back to but the present. */
      readonly mode: "live";
    }
  | {
      /** A chosen moment, a replay or a preview, running or held. */
      readonly mode: "running" | "paused";
      /** The moment on show, in whole seconds on the mission clock. */
      readonly seconds: number;
    }
);

/** What of a place the page takes up as it opens a mission. */
export interface PlaceToRestore {
  /**
   * The moment to open at, and whether the clock runs on from it; undefined
   * to open as the page would without a place: at the address's moment, or
   * live, or else paused where a mission that cannot be live opens
   * (clock.ts, `replayOpensAtSeconds`).
   */
  readonly moment:
    { readonly seconds: number; readonly running: boolean } | undefined;
  readonly speed: ReplaySpeed;
  readonly centerVehicleId: string | undefined;
  readonly centerPoint?: CenterPoint | undefined;
  /** The camera about that center, to put back once the center is. */
  readonly camera: CameraView | undefined;
}

/**
 * What to take up of the place a mission was left at, given the moment in
 * the address it is opened with, if it has one.
 *
 * - **The address wins.** A link to a moment opens at that moment, paused,
 *   as it always has, and nothing kept is taken up: neither the moment nor
 *   the speed nor the view center nor the camera, so a shared link shows
 *   everyone the same. The one exception is the page's own address: while
 *   the clock is paused the address carries the moment on show, so a place
 *   left paused at the very second the address names is this viewer's own
 *   page coming back, by a reload or the back button, and its speed, view
 *   center and camera are taken up.
 * - **Left live, it opens live.** The place holds no moment for it: the
 *   page opens as it would for anyone, live if the mission still can be,
 *   with the speed and view center kept.
 * - **Left at a chosen moment,** in a replay or a preview, it opens at that
 *   moment, running or paused as it was.
 */
export function whatToRestore(
  place: PlaceLeft | undefined,
  addressSeconds: number | undefined,
): PlaceToRestore | undefined {
  if (place === undefined) return undefined;
  const { speed, centerVehicleId, camera } = place;
  const centerPoint =
    place.centerPoint === undefined ? {} : { centerPoint: place.centerPoint };
  if (addressSeconds !== undefined) {
    return place.mode === "paused" && place.seconds === addressSeconds
      ? { moment: undefined, speed, centerVehicleId, ...centerPoint, camera }
      : undefined;
  }
  return {
    moment:
      place.mode === "live"
        ? undefined
        : { seconds: place.seconds, running: place.mode === "running" },
    speed,
    centerVehicleId,
    ...centerPoint,
    camera,
  };
}

/**
 * Whether a place holds anything a newly opened page would not show
 * anyway. One that does not is not kept, so that the few places kept go to
 * missions there is somewhere to come back to. A page opens live where the
 * mission can be viewed live, and otherwise paused at `opensAtSeconds`
 * (clock.ts, `replayOpensAtSeconds`): 15 seconds before T-zero, or the
 * nearer end of the replay span where that moment lies outside it; at one
 * second a second, with Earth as the view center and the whole of it
 * fitted to the view. So a camera moved by hand over Earth is something to
 * come back to, even with nothing else changed, and so is a replay left
 * paused at any other second, the start of its span included where the
 * span starts before that moment.
 */
export function differsFromFreshOpen(
  place: PlaceLeft,
  fresh: { readonly canGoLive: boolean; readonly opensAtSeconds: number },
): boolean {
  if (
    place.speed !== REAL_TIME ||
    place.centerVehicleId !== undefined ||
    place.centerPoint !== undefined ||
    place.camera !== undefined
  ) {
    return true;
  }
  if (fresh.canGoLive) return place.mode !== "live";
  return !(
    place.mode === "paused" &&
    place.seconds === Math.floor(fresh.opensAtSeconds)
  );
}

/**
 * The places with one more, newest first: the mission's earlier place is
 * replaced, places too old are dropped, and only the most recently left
 * {@link PLACES_KEPT} are kept.
 */
export function placesWith(
  places: readonly PlaceLeft[],
  place: PlaceLeft,
): PlaceLeft[] {
  return [place, ...placesWithout(places, place.missionId)]
    .filter((kept) => isFresh(kept.leftAtMs, place.leftAtMs))
    .slice(0, PLACES_KEPT);
}

/** The places without a mission's. */
export function placesWithout(
  places: readonly PlaceLeft[],
  missionId: string,
): PlaceLeft[] {
  return places.filter((place) => place.missionId !== missionId);
}

/** The places as the text to store; undefined for none, which stores nothing. */
export function placesText(places: readonly PlaceLeft[]): string | undefined {
  if (places.length === 0) return undefined;
  return JSON.stringify({
    version: FORMAT_VERSION,
    places: places.map((place) => ({
      mission: place.missionId,
      leftAt: place.leftAtMs,
      mode: place.mode,
      ...(place.mode === "live" ? {} : { seconds: place.seconds }),
      speed: place.speed,
      ...(place.centerVehicleId === undefined
        ? {}
        : { center: place.centerVehicleId }),
      ...(place.centerPoint === undefined
        ? {}
        : { centerPoint: STORED_POINT[place.centerPoint] }),
      ...(place.camera === undefined ? {} : cameraText(place.camera)),
    })),
  });
}

/**
 * An angle in degrees, to a ten-thousandth, which is a few centimeters
 * seen from 25 km; with `wrap`, brought to from -180 up to 180 first.
 */
function degrees(rad: number, wrap = false): number {
  const deg = (rad * 180) / Math.PI;
  const within = wrap ? deg - 360 * Math.ceil((deg - 180) / 360) : deg;
  return Math.round(within * 1e4) / 1e4;
}

const radians = (deg: number) => (deg * Math.PI) / 180;

/**
 * The camera as stored, as a field of its place; none where a number is not
 * finite, which JSON would write as null.
 */
function cameraText(
  camera: CameraView,
): { camera: Record<string, number> } | Record<string, never> {
  const numbers = Object.values(camera).filter(
    (value) => typeof value === "number",
  );
  if (!numbers.every(Number.isFinite)) return {};
  const text =
    camera.kind !== "earth"
      ? {
          distance: Math.round(camera.distanceM),
          bearing: degrees(camera.bearingRad, true),
          elevation: degrees(camera.elevationRad),
        }
      : {
          longitude: degrees(camera.longitudeRad, true),
          latitude: degrees(camera.latitudeRad),
          height: Math.round(camera.heightM),
          heading: degrees(camera.headingRad, true),
          pitch: degrees(camera.pitchRad),
          roll: degrees(camera.rollRad, true),
        };
  return { camera: text };
}

/**
 * A camera read from storage, of the kind its place's center calls for:
 * undefined for none, and for anything else, which leaves the rest of the
 * place as it is.
 */
function readCamera(
  stored: unknown,
  about: "vehicle" | CenterPoint | "earth",
): CameraView | undefined {
  if (!isRecord(stored)) return undefined;
  const within = (value: unknown, least: number, most: number) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= least &&
    value <= most;
  if (about !== "earth") {
    const { distance, bearing, elevation } = stored;
    return within(distance, Number.MIN_VALUE, MAX_CAMERA_DISTANCE_M) &&
      within(bearing, -180, 180) &&
      within(elevation, -90, 90)
      ? {
          kind: about,
          distanceM: distance as number,
          bearingRad: radians(bearing as number),
          elevationRad: radians(elevation as number),
        }
      : undefined;
  }
  const { longitude, latitude, height, heading, pitch, roll } = stored;
  return within(longitude, -180, 180) &&
    within(latitude, -90, 90) &&
    within(height, MIN_CAMERA_HEIGHT_M, MAX_CAMERA_DISTANCE_M) &&
    within(heading, -180, 180) &&
    within(pitch, -90, 90) &&
    within(roll, -180, 180)
    ? {
        kind: "earth",
        longitudeRad: radians(longitude as number),
        latitudeRad: radians(latitude as number),
        heightM: height as number,
        headingRad: radians(heading as number),
        pitchRad: radians(pitch as number),
        rollRad: radians(roll as number),
      }
    : undefined;
}

/**
 * Reads stored text as the places still kept at `nowMs`, newest first as
 * stored. Text that is not this format gives none; a place that is
 * malformed, older than {@link PLACE_LASTS_MS}, dated more than
 * {@link CLOCK_STEP_ALLOWED_MS} later than `nowMs`, or a second place for
 * one mission is left out. Never throws.
 */
export function readPlaces(
  text: string | null | undefined,
  nowMs: number,
): PlaceLeft[] {
  let stored: unknown;
  try {
    stored = JSON.parse(text ?? "null");
  } catch {
    return [];
  }
  if (
    !isRecord(stored) ||
    stored.version !== FORMAT_VERSION ||
    !Array.isArray(stored.places)
  ) {
    return [];
  }
  const places: PlaceLeft[] = [];
  for (const item of stored.places as unknown[]) {
    const place = readPlace(item);
    if (
      place !== undefined &&
      isFresh(place.leftAtMs, nowMs) &&
      !places.some((kept) => kept.missionId === place.missionId)
    ) {
      places.push(place);
    }
  }
  return places.slice(0, PLACES_KEPT);
}

function readPlace(item: unknown): PlaceLeft | undefined {
  if (!isRecord(item)) return undefined;
  const { mission, leftAt, mode, seconds, speed, center } = item;
  // A place with both is not one this writes; its vehicle is taken.
  const point =
    center === undefined
      ? CENTER_POINTS.find((each) => STORED_POINT[each] === item.centerPoint)
      : undefined;
  const camera = readCamera(
    item.camera,
    center !== undefined ? "vehicle" : (point ?? "earth"),
  );
  if (
    typeof mission !== "string" ||
    !isMissionId(mission) ||
    typeof leftAt !== "number" ||
    !Number.isFinite(leftAt) ||
    !isReplaySpeed(speed) ||
    !(
      center === undefined ||
      (typeof center === "string" &&
        center !== "" &&
        center.length <= MAX_VEHICLE_ID_LENGTH)
    )
  ) {
    return undefined;
  }
  const shared = {
    missionId: mission,
    leftAtMs: leftAt,
    speed,
    centerVehicleId: center,
    ...(point === undefined ? {} : { centerPoint: point }),
    camera,
  };
  if (mode === "live") return { ...shared, mode };
  if (
    (mode === "running" || mode === "paused") &&
    typeof seconds === "number" &&
    Number.isSafeInteger(seconds)
  ) {
    return { ...shared, mode, seconds };
  }
  return undefined;
}

/** Whether a place left at `leftAtMs` is still kept at `nowMs`. */
function isFresh(leftAtMs: number, nowMs: number): boolean {
  const ageMs = nowMs - leftAtMs;
  return ageMs >= -CLOCK_STEP_ALLOWED_MS && ageMs <= PLACE_LASTS_MS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReplaySpeed(value: unknown): value is ReplaySpeed {
  return REPLAY_SPEEDS.some((speed) => speed === value);
}

/** The part of the browser's storage that is used. */
export type PlaceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Where places are kept: the browser's storage, behind the rules above. */
export interface PlaceStore {
  /**
   * The place a mission was left at, if one is still kept at `nowMs`. What
   * is stored is tidied as it is read: places too old, and anything
   * malformed, are removed from the storage.
   */
  placeFor(missionId: string, nowMs: number): PlaceLeft | undefined;
  /** Keeps a place, as the most recently left. */
  keep(place: PlaceLeft): void;
  /** Keeps no place for a mission. */
  forget(missionId: string, nowMs: number): void;
}

/**
 * A store over a storage. `storage` is asked for each time, inside the
 * guard, because a browser that blocks storage throws on the mere mention
 * of it.
 */
export function placeStoreIn(storage: () => PlaceStorage): PlaceStore {
  const stored = (): string | null => {
    try {
      return storage().getItem(PLACES_KEY);
    } catch {
      // No storage: nothing is kept.
      return null;
    }
  };
  const store = (places: readonly PlaceLeft[], before: string | null) => {
    const text = placesText(places) ?? null;
    if (text === before) return;
    const newest = placesText(places.slice(0, 1)) ?? null;
    try {
      if (text === null || newest === null) {
        storage().removeItem(PLACES_KEY);
      } else {
        try {
          storage().setItem(PLACES_KEY, text);
        } catch {
          // No room for them all: the most recently left alone, and with no
          // room even for that, none, so that no place older than the
          // viewer's latest change comes back on a reload.
          try {
            storage().setItem(PLACES_KEY, newest);
          } catch {
            storage().removeItem(PLACES_KEY);
          }
        }
      }
    } catch {
      // No storage, or no room even to remove: the place lasts while the
      // page does.
    }
  };
  return {
    placeFor(missionId, nowMs) {
      const before = stored();
      const places = readPlaces(before, nowMs);
      store(places, before);
      return places.find((place) => place.missionId === missionId);
    },
    keep(place) {
      const before = stored();
      store(placesWith(readPlaces(before, place.leftAtMs), place), before);
    },
    forget(missionId, nowMs) {
      const before = stored();
      store(placesWithout(readPlaces(before, nowMs), missionId), before);
    },
  };
}

/**
 * The store the mission page uses: the tab's sessionStorage, which lasts
 * through a reload, going away and coming back, and the browser unloading
 * the tab's memory, and ends with the tab.
 */
export function browserPlaceStore(): PlaceStore {
  return placeStoreIn(() => sessionStorage);
}
