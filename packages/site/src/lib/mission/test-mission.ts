// A small mission for the tests of the text view's logic, built with the
// flight-model library's types. A booster and a ship climb together
// straight up from a pad at latitude 0, longitude 0, at 20 m/s², for 100 s.
// The booster then comes back down and lands on the pad at 200 s. The ship
// climbs on at 2 km/s until 300 s, where its trajectory ends with it still flying, and
// from 200 s on its positions are Tracked.
//
// Altitude is 10·t² and speed 20·t while they climb together: the library's
// interpolation follows a curve of that kind exactly, so the expected
// numbers are round.
import { WGS84_SEMI_MAJOR_AXIS_M as A } from "@open-launch-tracker/flight-model";
import type {
  FlownState,
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
} from "@open-launch-tracker/flight-model";
import type {
  EventToShow,
  MissionToShow,
} from "#lib/mission/mission-to-show.js";

const PREDICTED: PositionLabel = { kind: "Predicted", approximate: false };
export const LAST_MEASUREMENT_MS = Date.UTC(2026, 10, 13, 23, 0, 0);
const TRACKED: PositionLabel = {
  kind: "Tracked",
  approximate: false,
  lastMeasurementMs: LAST_MEASUREMENT_MS,
};

function times(from: number, to: number): number[] {
  const result: number[] = [];
  for (let t = from; t <= to; t += 10) result.push(t);
  return result;
}

function abovePad(
  missionClockSeconds: number,
  altitudeM: number,
  climbMPerS: number,
  label = PREDICTED,
): TrajectoryPoint {
  return {
    missionClockSeconds,
    positionM: [A + altitudeM, 0, 0],
    velocityMPerS: [climbMPerS, 0, 0],
    label,
  };
}

const together = times(0, 100).map((t) => abovePad(t, 10 * t * t, 20 * t));

export const BOOSTER: Trajectory = {
  vehicleId: "booster",
  phases: [
    { name: "ascent", frame: "earth-fixed", points: together },
    {
      // A phase name the message file does not know.
      name: "fall back",
      frame: "earth-fixed",
      points: times(100, 200).map((t) =>
        abovePad(t, 10 * (200 - t) ** 2, -20 * (200 - t)),
      ),
    },
  ],
};

export const SHIP: Trajectory = {
  vehicleId: "ship",
  phases: [
    { name: "ascent", frame: "earth-fixed", points: together },
    {
      name: "coast",
      frame: "earth-fixed",
      points: times(100, 300).map((t) =>
        abovePad(
          t,
          100_000 + 2000 * (t - 100),
          2000,
          t >= 200 ? TRACKED : PREDICTED,
        ),
      ),
    },
  ],
};

const event = (
  name: string,
  missionClockSeconds: number,
  vehicleIds: string[],
  flownState?: FlownState,
): EventToShow => ({
  name,
  missionClockSeconds,
  vehicleIds,
  wording: `${name}, in the mission's words`,
  ...(flownState === undefined ? {} : { flownState }),
});

export const LIFTOFF = event("liftoff", 0, ["booster", "ship"]);
export const SEPARATION = event("stage-separation", 100, ["booster", "ship"]);
/** Planned, and recorded as not flown. */
export const CATCH = event("catch", 200, ["booster"], "not-flown");
export const EVENTS = [SEPARATION, CATCH, LIFTOFF];

/**
 * The mission as a caller hands it over: the trajectories carry liftoff
 * and separation with their times, and the mission's list adds a poll of
 * the launch team, which no trajectory carries, and the catch. A payload
 * batch, which has no trajectory, is shown when the ship deploys it.
 */
export function missionToShow(): MissionToShow {
  const carried = (one: EventToShow) => ({
    name: one.name,
    missionClockSeconds: one.missionClockSeconds,
    vehicleIds: [...one.vehicleIds],
  });
  const deployment = {
    name: "deployment-end",
    missionClockSeconds: 250,
    vehicleIds: ["ship", "batch"],
  };
  return {
    id: "test-flight-1",
    name: "Test Flight 1",
    lifecycle: "Ended",
    tZeroMs: Date.UTC(2026, 10, 13, 22, 0, 0),
    tZeroPrecision: "second",
    trajectories: {
      events: [
        carried(LIFTOFF),
        carried(SEPARATION),
        carried(CATCH),
        deployment,
      ],
      trajectories: [BOOSTER, SHIP],
    },
    vehicles: [
      { id: "booster", kind: "booster", name: "Booster" },
      { id: "ship", kind: "ship", name: "Ship" },
      {
        id: "batch",
        kind: "payload-batch",
        name: "Satellites",
        shownAtEvent: "deployment-end",
      },
    ],
    events: [
      {
        name: "go-for-launch",
        vehicleIds: ["booster", "ship"],
        missionClockSeconds: -30,
      },
      { name: "liftoff", vehicleIds: ["booster", "ship"] },
      { name: "stage-separation", vehicleIds: ["booster", "ship"] },
      { name: "catch", vehicleIds: ["booster"], flownState: "not-flown" },
      { name: "deployment-end", vehicleIds: ["ship", "batch"] },
    ],
    eventTimes: "published",
    reviewed: true,
    replaySpan: { startSeconds: -600, endSeconds: 300 },
    losses: [],
    reportedEnds: [],
    countdown: { state: "counting" },
    earlierScrubs: [],
  };
}
