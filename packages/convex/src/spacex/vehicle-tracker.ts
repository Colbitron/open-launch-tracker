import { geodeticFromEarthFixed } from "@open-launch-tracker/flight-model";
import {
  gpsSecondsToUtcMs,
  OFFSET_VALID_FROM_GPS_SECONDS,
  utcMsToGpsSeconds,
} from "./gps-time";
import {
  exactly,
  finiteNumber,
  identifier,
  isJsonObject,
  REJECTED,
  type JsonObject,
  type Path,
  type ReadResult,
  type Rule,
  type ShapeCheck,
} from "../read-result";
import { readSpaceXFile, type SpaceXFile } from "./spacex-file";

/** One position of a vehicle. Positions from the vehicle tracker are Tracked. */
export interface TrackerSample {
  /** The sample's UTC instant, in milliseconds since the Unix epoch, converted from GPS time. */
  instantMs: number;
  /** Geodetic latitude on the WGS 84 ellipsoid. */
  latitudeDegrees: number;
  longitudeDegrees: number;
  /** Height above the WGS 84 ellipsoid, in meters. Can be below zero. */
  altitudeMeters: number;
  /**
   * x, y and z in meters, in the Earth-fixed frame
   * `VehicleTracker.coordinateFrame` names. The reader checks that it is the
   * same place as the latitude, longitude and altitude.
   */
  positionMeters: readonly [number, number, number];
}

/** The latest sample, which alone carries a speed. */
export interface CurrentTrackerSample extends TrackerSample {
  /** As SpaceX gives it. Its unit is not stated, and the only saved copy with data shows 0. */
  speed: number;
}

export interface TrackerVehicle {
  /** The key SpaceX files the vehicle under, such as "ship40". */
  key: string;
  current: CurrentTrackerSample;
  /**
   * Samples `samplePeriodSeconds` apart, without speed. What they stand for
   * is not known. In the one copy seen, the Internet Archive's of
   * 2026-07-25, the first has the current sample's position but a time about
   * five hours before it, and the rest descend far below the surface, so
   * they may be past positions, a projection forward, or neither.
   */
  trajectory: TrackerSample[];
}

/**
 * The vehicle tracker (`https://content.spacex.com/cms-assets/starship_tracker_public.json`).
 * `off` is the empty object SpaceX serves when the tracker is switched off,
 * which is a normal state, not a shape change.
 */
export type VehicleTracker =
  | { state: "off" }
  | {
      state: "on";
      /** `metadata.generation_time` as a UTC instant in milliseconds. */
      generatedAtMs: number;
      /** The frame of every `positionMeters`. Only "ECEF" (Earth-centered, Earth-fixed) is understood. */
      coordinateFrame: "ECEF";
      samplePeriodSeconds: number;
      vehicles: TrackerVehicle[];
    };

const METADATA_KEY = "metadata";
/** More than this is reported, not walked. A day at one sample a minute is 1440. */
const MAX_VEHICLES = 100;
const MAX_TRAJECTORY_SAMPLES = 100_000;

// Before 2017 the GPS offset was not 18 s; after 2100 is not a tracker time.
const LATEST_GPS_SECONDS = utcMsToGpsSeconds(Date.UTC(2100, 0, 1));
const gpsTime: Rule<number> = {
  expected: "GPS seconds between 2017 and 2100",
  accept: (value) =>
    typeof value === "number" &&
    value >= OFFSET_VALID_FROM_GPS_SECONDS &&
    value <= LATEST_GPS_SECONDS
      ? gpsSecondsToUtcMs(value)
      : REJECTED,
  fallback: 0,
};
const latitude = finiteNumber("degrees from -90 to 90", -90, 90);
const longitude = finiteNumber("degrees from -180 to 180", -180, 180);
const meters = finiteNumber("a finite number of meters");
const speed = finiteNumber();
const samplePeriod = finiteNumber(
  "a positive number of seconds",
  Number.MIN_VALUE,
);

function readPosition(
  check: ShapeCheck,
  sample: JsonObject,
  path: Path,
): TrackerSample["positionMeters"] {
  const at = [...path, "r_ecef"];
  const value = check.field(sample, "r_ecef");
  if (!Array.isArray(value) || value.length !== 3) {
    check.report(at, "an array of 3 numbers", value);
    return [0, 0, 0];
  }
  const values: readonly unknown[] = value;
  return [
    check.take(values[0], [...at, 0], meters),
    check.take(values[1], [...at, 1], meters),
    check.take(values[2], [...at, 2], meters),
  ];
}

/**
 * How far `r_ecef` may lie from the place its sample's latitude, longitude
 * and altitude give: 10 m, or a millionth of its distance from Earth's
 * center where that is more. The file gives latitude and longitude to a
 * millionth of a degree (about 0.1 m at the surface), and every sample in
 * the Internet Archive copy agrees to within 5 cm. The fraction leaves room
 * for `r_ecef` rounded to single precision, as the current sample's is,
 * far from Earth. A change of units or frame would put them kilometers
 * apart, and so would altitude above a sphere instead of the ellipsoid (up
 * to 21 km).
 */
const AGREEMENT_FLOOR_M = 10;
const AGREEMENT_FRACTION = 1e-6;
const AGREEMENT_EXPECTED =
  "a position within 10 m, or a millionth of its distance from Earth's center where that is more, of the sample's latitude, longitude and altitude";
const RADIANS_PER_DEGREE = Math.PI / 180;

/**
 * Reports a sample whose `r_ecef` is not the place its latitude, longitude
 * and altitude give, converting `r_ecef` to geodetic coordinates on WGS 84.
 * The angles' differences become distances at the sample's own radius,
 * which is ample for a tolerance of this size.
 */
function checkAgreement(
  check: ShapeCheck,
  sample: TrackerSample,
  path: Path,
): void {
  const position = sample.positionMeters;
  const [x, y, z] = position;
  const geodetic = geodeticFromEarthFixed(position);
  const radiusM = Math.hypot(x, y, z);
  const northM =
    (geodetic.latitudeRad - sample.latitudeDegrees * RADIANS_PER_DEGREE) *
    radiusM;
  const longitudeRad =
    geodetic.longitudeRad - sample.longitudeDegrees * RADIANS_PER_DEGREE;
  const eastM =
    Math.atan2(Math.sin(longitudeRad), Math.cos(longitudeRad)) *
    Math.hypot(x, y);
  const upM = geodetic.altitudeM - sample.altitudeMeters;
  const apartM = Math.hypot(northM, eastM, upM);
  // Written so that NaN, from a position at Earth's center, is reported.
  if (apartM <= Math.max(AGREEMENT_FLOOR_M, AGREEMENT_FRACTION * radiusM)) {
    return;
  }
  check.report(
    [...path, "r_ecef"],
    AGREEMENT_EXPECTED,
    position,
    Number.isFinite(apartM)
      ? `a position ${String(Math.round(apartM))} m from them`
      : "a position that cannot be compared with them",
  );
}

function readSample(
  check: ShapeCheck,
  sample: JsonObject,
  path: Path,
  timeField: "gps_time" | "time",
): TrackerSample {
  const before = check.reported;
  const read: TrackerSample = {
    instantMs: check.takeField(sample, path, timeField, gpsTime),
    latitudeDegrees: check.takeField(sample, path, "latitude", latitude),
    longitudeDegrees: check.takeField(sample, path, "longitude", longitude),
    altitudeMeters: check.takeField(sample, path, "altitude", meters),
    positionMeters: readPosition(check, sample, path),
  };
  // Only fields that were read can be compared; others are reported already.
  if (check.reported === before) checkAgreement(check, read, path);
  return read;
}

function readVehicle(
  check: ShapeCheck,
  file: JsonObject,
  key: string,
): TrackerVehicle | undefined {
  const path: Path = [{ key }];
  if (identifier.accept(key) === REJECTED) {
    check.report(path, `a vehicle key that is ${identifier.expected}`, key);
    return undefined;
  }
  const vehicle = check.field(file, key);
  // A key that holds no vehicle is something new in the file, not a vehicle
  // missing its samples.
  if (
    !isJsonObject(vehicle) ||
    (!check.has(vehicle, "current") && !check.has(vehicle, "trajectory"))
  ) {
    check.unexpectedKey(
      path,
      '"metadata" or a vehicle (an object with current and trajectory)',
      vehicle,
    );
    return undefined;
  }
  const currentPath = [...path, "current"];
  const current = check.object(check.field(vehicle, "current"), currentPath);
  const trajectoryPath = [...path, "trajectory"];
  const trajectory: TrackerSample[] = [];
  const values =
    check.array(
      check.field(vehicle, "trajectory"),
      trajectoryPath,
      MAX_TRAJECTORY_SAMPLES,
    ) ?? [];
  for (const [index, value] of values.entries()) {
    const at = [...trajectoryPath, index];
    const sample = check.object(value, at);
    if (sample) trajectory.push(readSample(check, sample, at, "time"));
  }
  if (!current) return undefined;
  return {
    key,
    current: {
      ...readSample(check, current, currentPath, "gps_time"),
      speed: check.takeField(current, currentPath, "speed", speed),
    },
    trajectory,
  };
}

/**
 * Reads the vehicle tracker: `{}` when it is off; otherwise an object with
 * one entry per vehicle, keyed by a name such as "ship40", and a `metadata`
 * entry. A key other than `metadata` that holds no `current` or `trajectory`
 * is reported as unexpected, and the vehicles beside it still read.
 */
export function readVehicleTracker(
  input: unknown,
): ReadResult<VehicleTracker, SpaceXFile> {
  return readSpaceXFile(
    "vehicleTracker",
    input,
    (check, value): VehicleTracker => {
      const file = check.object(value, []);
      if (!file) return { state: "off" };
      const keys = check.keys(file, [], MAX_VEHICLES + 1);
      if (keys.length === 0) return { state: "off" };

      const metadataPath = [METADATA_KEY];
      const metadata = check.object(
        check.field(file, METADATA_KEY),
        metadataPath,
      );
      const vehicles: TrackerVehicle[] = [];
      for (const key of keys) {
        if (key === METADATA_KEY) continue;
        // Each vehicle stands on its own: one that does not read, down to a
        // single sample, is left out whole.
        const vehicle = check.entry(() => readVehicle(check, file, key));
        if (vehicle) vehicles.push(vehicle);
      }
      if (!metadata) return { state: "off" };
      return {
        state: "on",
        generatedAtMs: check.takeField(
          metadata,
          metadataPath,
          "generation_time",
          gpsTime,
        ),
        coordinateFrame: check.takeField(
          metadata,
          metadataPath,
          "coordinate_frame",
          exactly("ECEF"),
        ),
        samplePeriodSeconds: check.takeField(
          metadata,
          metadataPath,
          "sample_period",
          samplePeriod,
        ),
        vehicles,
      };
    },
  );
}
