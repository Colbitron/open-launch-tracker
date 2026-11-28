import {
  inertialFromEarthFixed,
  sampleTrajectory,
} from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import {
  BOOSTER,
  CATCH,
  EVENTS,
  LAST_MEASUREMENT_MS,
  LIFTOFF,
  SEPARATION,
  SHIP,
} from "#lib/mission/test-mission.js";
import type { EventToShow } from "#lib/mission/mission-to-show.js";
import {
  eventMarksAt,
  eventsInOrder,
  EARTH_CENTERED_FROM_M,
  eventStatus,
  labelsInUse,
  previewShows,
  vehicleStatusAt,
} from "#lib/mission/text-view.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";

test("an event has passed from its own second on, and one not flown as planned never has", () => {
  expect(eventStatus(SEPARATION, 99.9)).toBe("ahead");
  expect(eventStatus(SEPARATION, 100)).toBe("passed");
  // From the second the clock reads, not the exact time: at 100.2 s the
  // clock reads T+00:01:40, the second of an event at 100.6 s.
  const later = { ...SEPARATION, missionClockSeconds: 100.6 };
  expect(eventStatus(later, 99.99)).toBe("ahead");
  expect(eventStatus(later, 100.2)).toBe("passed");
  expect(eventStatus(SEPARATION, undefined)).toBeUndefined();
  for (const seconds of [-10, 200, 5000, undefined]) {
    expect(eventStatus(CATCH, seconds)).toBe("not-flown");
  }
  expect(eventsInOrder(EVENTS)).toEqual([LIFTOFF, SEPARATION, CATCH]);
});

test("in a preview, an event between the live moment and the moment on show has not passed", () => {
  // Live is at 50 s; the viewer looks ahead to 150 s, past the separation
  // at 100 s.
  expect(eventStatus(LIFTOFF, 150, 50)).toBe("passed");
  expect(eventStatus(SEPARATION, 150, 50)).toBe("ahead-of-live");
  expect(eventStatus(SEPARATION, 99, 50)).toBe("ahead");
  // It passes when live reaches its second, and has in any replay.
  expect(eventStatus(SEPARATION, 150, 100.2)).toBe("passed");
  expect(eventStatus(SEPARATION, 100, 150)).toBe("passed");
  // What is recorded as not flown stays so.
  expect(eventStatus(CATCH, 250, 50)).toBe("not-flown");
});

test("the current event is the last flown as planned, and the plan's mark the last not flown as planned after it", () => {
  // A booster's part as Flight 15 flew it: its boostback burn's end and
  // its landing burn's start were flown differently from the plan and its
  // catch was not flown, and the ship's engine cutoff comes after them.
  const planned = (
    missionClockSeconds: number,
    flownState?: EventToShow["flownState"],
  ): EventToShow => ({
    name: `event-at-${String(missionClockSeconds)}`,
    missionClockSeconds,
    vehicleIds: ["booster"],
    wording: "",
    ...(flownState === undefined ? {} : { flownState }),
  });
  const events = [
    planned(0),
    planned(146),
    planned(182, "flown-differently"),
    planned(370, "flown-differently"),
    planned(395, "not-flown"),
    planned(489),
  ];
  const marks = (seconds: number | undefined, liveSeconds?: number) => {
    const { current, planReached, next } = eventMarksAt(
      events,
      seconds,
      liveSeconds,
    );
    return [current, planReached, next];
  };
  // Each row: the moment on show, then the places in the list of the
  // current event, the plan's mark and the next event.
  const table: [number | undefined, (number | undefined)[]][] = [
    // Before the clock starts, and before the first event.
    [undefined, [undefined, undefined, undefined]],
    [-10, [undefined, undefined, 0]],
    // Exactly at an event, and within its second.
    [0, [0, undefined, 1]],
    [146.9, [1, undefined, 2]],
    // Between two: the planned time of an event not flown as planned is
    // not yet reached, then reached, and the current event stays.
    [181.9, [1, undefined, 2]],
    [182, [1, 2, 3]],
    [369.9, [1, 2, 3]],
    // The mark moves on to the latest such event, and leaves no trail.
    [370, [1, 3, 4]],
    [395, [1, 4, 5]],
    [488.9, [1, 4, 5]],
    // The current event's mark moves on, and the plan's mark goes.
    [489, [5, undefined, undefined]],
    [5000, [5, undefined, undefined]],
  ];
  for (const [seconds, expected] of table) {
    expect(marks(seconds), String(seconds)).toEqual(expected);
  }
  // Backwards, the same moments give the same marks: nothing is kept
  // from where the moment on show has been.
  for (const [seconds, expected] of table.toReversed()) {
    expect(marks(seconds), String(seconds)).toEqual(expected);
  }
  // Several reached at once, as by a jump from 150 s to 400 s: the latest
  // of them has the mark.
  expect(marks(400)).toEqual([1, 4, 5]);
  // With no event flown as planned reached yet, the plan's mark stands
  // alone.
  expect(eventMarksAt(events.slice(2), 200)).toMatchObject({
    current: undefined,
    planReached: 0,
    next: 1,
  });
  // In a preview the marks are placed by the moment on show, as live and
  // in a replay; a planned time live has not reached is said to be ahead
  // of live.
  expect(marks(400, 150)).toEqual([1, 4, 5]);
  expect(eventMarksAt(events, 400, 150).planReachedAheadOfLive).toBe(true);
  expect(eventMarksAt(events, 400, 396).planReachedAheadOfLive).toBe(false);
  expect(eventMarksAt(events, 400).planReachedAheadOfLive).toBe(false);
});

test("says of a flying vehicle what the flight-model library's sampling gives", () => {
  const status = vehicleStatusAt(planVehiclePositions(SHIP), 50);
  const sample = sampleTrajectory(SHIP, 50);
  expect(status).toEqual({
    state: "flying",
    phaseName: "ascent",
    label: { kind: "Predicted", approximate: false },
    altitudeM: sample?.altitudeM,
    fromEarthCenterM: Math.hypot(...(sample?.earthFixed.positionM ?? [])),
    speedMPerS: sample?.groundRelativeSpeedMPerS,
    measuredFrom: "ground",
  });
  // The numbers themselves: 10·t² up, at 20·t.
  expect(sample?.altitudeM).toBeCloseTo(25_000, 3);
  expect(sample?.groundRelativeSpeedMPerS).toBeCloseTo(1000, 6);
  // At a boundary the phase that begins there is in force, and a Tracked
  // position carries its last measurement.
  expect(vehicleStatusAt(planVehiclePositions(SHIP), 250)).toMatchObject({
    phaseName: "coast",
    label: { kind: "Tracked", lastMeasurementMs: LAST_MEASUREMENT_MS },
  });
});

test("measures a Tracked position in the inertial frame from Earth's center beyond 40,000 km, and says what a preview of it shows", () => {
  // The ship's Tracked coast, given in the inertial frame as Roman's is,
  // as it is, about 6,600 km from Earth's center, and ten times as far.
  const inertialCoast = (times: number) => ({
    ...SHIP,
    phases: SHIP.phases.map((phase) =>
      phase.name === "coast"
        ? {
            ...phase,
            frame: "earth-centered-inertial" as const,
            points: phase.points.map((point) => {
              const { positionM, velocityMPerS } = inertialFromEarthFixed(
                point,
                point.missionClockSeconds,
              );
              return {
                ...point,
                positionM: [
                  positionM[0] * times,
                  positionM[1] * times,
                  positionM[2] * times,
                ] as const,
                velocityMPerS: [
                  velocityMPerS[0] * times,
                  velocityMPerS[1] * times,
                  velocityMPerS[2] * times,
                ] as const,
              };
            }),
          }
        : phase,
    ),
  });
  // Near Earth, as Roman and Orion are for their first hours: altitude and
  // ground speed, as for every vehicle.
  const near = vehicleStatusAt(planVehiclePositions(inertialCoast(1)), 300);
  expect(near).toMatchObject({ measuredFrom: "ground" });
  // Beyond 40,000 km: from Earth's center.
  const far = inertialCoast(10);
  const coasting = vehicleStatusAt(planVehiclePositions(far), 300);
  const sample = sampleTrajectory(far, 300);
  expect(sample && Math.hypot(...sample.earthFixed.positionM)).toBeGreaterThan(
    EARTH_CENTERED_FROM_M,
  );
  expect(coasting).toMatchObject({
    measuredFrom: "earth-center",
    speedMPerS: sample?.inertialSpeedMPerS,
  });
  // Predicted, as an ascent, stays over the ground.
  const climbing = vehicleStatusAt(planVehiclePositions(far), 50);
  expect(climbing).toMatchObject({ measuredFrom: "ground" });
  expect(previewShows([coasting])).toBe("projection");
  expect(previewShows([coasting, climbing])).toBe("both");
  expect(previewShows([climbing, { state: "past-end" }])).toBe("plan");
  // A booster at rest on its pad since before live adds nothing.
  const landed = vehicleStatusAt(planVehiclePositions(BOOSTER), 1000, 900);
  expect(landed.state).toBe("at-rest");
  expect(previewShows([coasting, landed])).toBe("projection");
});

test("outside its trajectory a vehicle stands at its start, rests where it landed, or has no position", () => {
  const booster = planVehiclePositions(BOOSTER);
  const ship = planVehiclePositions(SHIP);
  // Before the start: at the first point, standing still, in no phase.
  expect(vehicleStatusAt(booster, -600)).toMatchObject({
    state: "at-start",
    phaseName: undefined,
    speedMPerS: 0,
  });
  expect(vehicleStatusAt(booster, -600)).toHaveProperty("altitudeM", 0);
  // After a trajectory whose end is at rest on the ground: still there.
  expect(vehicleStatusAt(booster, 3600)).toMatchObject({
    state: "at-rest",
    phaseName: undefined,
    speedMPerS: 0,
  });
  // After one whose end is still flying: nothing more is known.
  expect(vehicleStatusAt(ship, 300)).toHaveProperty("state", "flying");
  expect(vehicleStatusAt(ship, 300.5)).toEqual({ state: "past-end" });
  // With no mission-clock time, or no readable trajectory: nothing to say.
  expect(vehicleStatusAt(ship, undefined)).toEqual({ state: "unknown" });
  expect(vehicleStatusAt(undefined, 50)).toEqual({ state: "unknown" });
});

test("finds which position labels a mission's trajectories carry", () => {
  expect(labelsInUse({ events: [], trajectories: [BOOSTER] })).toEqual({
    predicted: true,
    tracked: false,
    approximate: false,
  });
  expect(labelsInUse({ events: [], trajectories: [BOOSTER, SHIP] })).toEqual({
    predicted: true,
    tracked: true,
    approximate: false,
  });
});

test("a vehicle reported lost is said to be from the reported time on, never at rest where its trajectory ends", () => {
  // The booster's trajectory ends at rest on the pad at 200 s, and it is
  // reported lost there.
  const loss = {
    vehicleId: "booster",
    missionClockSeconds: 200,
    reportedBy: "hand-correction",
  } as const;
  const booster = planVehiclePositions(BOOSTER, loss);
  expect(vehicleStatusAt(booster, 150)).toMatchObject({
    state: "flying",
    phaseName: "fall back",
  });
  expect(vehicleStatusAt(booster, 199.999)).toHaveProperty("state", "flying");
  for (const seconds of [200, 200.5, 3600]) {
    expect(vehicleStatusAt(booster, seconds)).toEqual({ state: "lost", loss });
  }
  // Without the report it would rest there.
  expect(vehicleStatusAt(planVehiclePositions(BOOSTER), 3600)).toHaveProperty(
    "state",
    "at-rest",
  );
});
