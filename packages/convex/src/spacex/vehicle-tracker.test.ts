import { describe, expect, test } from "vitest";
import off from "../../../../data/snapshots/spacex/starship-flight-15/vehicle-tracker.json";
import on from "../../../../data/snapshots/spacex/starship-flight-15/vehicle-tracker-with-data-wayback.json";
import { differencesOf, edited, readValue } from "../test-support";
import { readVehicleTracker } from "./vehicle-tracker";

describe("the vehicle tracker reader", () => {
  test("reads the empty tracker as switched off", () => {
    expect(readVehicleTracker(off)).toEqual({
      outcome: "read",
      file: "vehicleTracker",
      value: { state: "off" },
    });
  });

  test("reads the Internet Archive copy's ship, converting GPS time to UTC", () => {
    const tracker = readValue(readVehicleTracker(on));
    if (tracker.state !== "on") throw new Error("Expected data.");

    // GPS 1469029029.841644 s is 2026-07-25 15:36:51.841644 UTC with GPS
    // time 18 s ahead of UTC, 14 s before the archive saved the copy.
    const currentMs = Date.UTC(2026, 6, 25, 15, 36, 51) + 841.644;
    expect(tracker.generatedAtMs).toBeCloseTo(currentMs, 2);
    expect(tracker.coordinateFrame).toBe("ECEF");
    expect(tracker.samplePeriodSeconds).toBe(60);
    expect(tracker.vehicles).toHaveLength(1);

    const [ship] = tracker.vehicles;
    expect(ship?.key).toBe("ship40");
    expect(ship?.current).toMatchObject({
      latitudeDegrees: -17.388108,
      longitudeDegrees: 106.456566,
      altitudeMeters: -24.633409,
      speed: 0,
      positionMeters: [-1724792.5, 5839052.5, -1893858.875],
    });
    expect(ship?.current.instantMs).toBeCloseTo(currentMs, 2);

    const trajectory = ship?.trajectory ?? [];
    expect(trajectory).toHaveLength(16);
    expect(trajectory[0]?.instantMs).toBeCloseTo(
      Date.UTC(2026, 6, 25, 10, 20, 41) + 948.627,
      2,
    );
    for (const [index, sample] of trajectory.slice(1).entries()) {
      const previous = trajectory[index];
      expect(sample.instantMs - (previous?.instantMs ?? 0)).toBeCloseTo(
        60_000,
        3,
      );
    }
  });

  test("reports a relied-on field that is renamed, removed or of another type", () => {
    expect(
      differencesOf(
        readVehicleTracker(
          edited(on, ["ship40", "current", "gps_time"], { rename: "time" }),
        ),
      ).map((difference) => difference.message),
    ).toEqual([
      'SpaceX vehicle tracker, ["ship40"].current.gps_time: expected GPS seconds between 2017 and 2100, found nothing (the field is missing).',
    ]);
    expect(
      differencesOf(
        readVehicleTracker(
          edited(on, ["ship40", "trajectory", 3, "r_ecef"], { set: [1, 2] }),
        ),
      ),
    ).toMatchObject([{ firstPath: '["ship40"].trajectory[3].r_ecef' }]);
    expect(
      differencesOf(
        readVehicleTracker(edited(on, ["metadata"], { remove: true })),
      ),
    ).toMatchObject([{ firstPath: "metadata", expected: "an object" }]);
    expect(
      differencesOf(
        readVehicleTracker(
          edited(on, ["metadata", "coordinate_frame"], { set: "ECI" }),
        ),
      ),
    ).toMatchObject([{ firstPath: "metadata.coordinate_frame" }]);
  });

  test("reports a GPS time before 2017, when the offset from UTC was not 18 s", () => {
    // 2016-12-31 23:59:00 UTC, with the offset of 2017 on.
    expect(
      differencesOf(
        readVehicleTracker(
          edited(on, ["ship40", "trajectory", 0, "time"], {
            set: 1_167_263_958,
          }),
        ),
      ),
    ).toMatchObject([
      {
        firstPath: '["ship40"].trajectory[0].time',
        expected: "GPS seconds between 2017 and 2100",
      },
    ]);
  });

  test("reports a key that holds no vehicle as unexpected, and still reads the vehicles", () => {
    const result = readVehicleTracker(
      edited(on, ["launchpad"], { set: { status: "go" } }),
    );
    expect(
      differencesOf(result, "partlyRead").map(
        (difference) => difference.message,
      ),
    ).toEqual([
      'SpaceX vehicle tracker, ["launchpad"]: expected "metadata" or a vehicle (an object with current and trajectory), found an unexpected key holding an object.',
    ]);
    expect(
      result.outcome === "partlyRead" && result.value.state === "on"
        ? result.value.vehicles.map((vehicle) => vehicle.key)
        : [],
    ).toEqual(["ship40"]);
  });

  test("reports a sample whose r_ecef is not where its latitude, longitude and altitude say", () => {
    // r_ecef in kilometers instead of meters.
    const inKilometers = on.ship40.trajectory[3]?.r_ecef.map(
      (meters) => meters / 1000,
    );
    const differences = differencesOf(
      readVehicleTracker(
        edited(on, ["ship40", "trajectory", 3, "r_ecef"], {
          set: inKilometers,
        }),
      ),
    );
    expect(differences).toMatchObject([
      { firstPath: '["ship40"].trajectory[3].r_ecef' },
    ]);
    expect(differences[0]?.found).toMatch(/^a position \d+ m from them$/);
  });
});
