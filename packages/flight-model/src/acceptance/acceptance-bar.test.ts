// The acceptance bar's own tests: each condition accepts a good trajectory
// and reports each kind of violation. Permanent, with the bar itself.

import { describe, expect, test } from "vitest";
import type { GeodeticPosition } from "../geometry/geodesy";
import type { Vector3 } from "../geometry/vector";
import {
  BOOSTER,
  EVENTS,
  LAUNCH_PAD,
  PREDICTED,
  SHIP,
  SHIP_ORBIT_ALTITUDE_M,
  STAGE_SEPARATION_SECONDS,
  withPhase,
  withPoint,
} from "../testing/synthetic-mission";
import type { Trajectory, TrajectoryPoint } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import type { PlannedTrajectoryFacts } from "./acceptance-bar";
import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "./acceptance-bar";
import { coincidenceViolations } from "./coincidence";
import { ACCEPTANCE_TOLERANCES } from "./tolerances";
import type { Violation } from "./violation";

const DEGREE_RAD = Math.PI / 180;

/** A place on the equator, a given distance east of the pad. */
function eastOfPad(distanceM: number): GeodeticPosition {
  return { ...LAUNCH_PAD, longitudeRad: distanceM / 6_378_137 };
}

const BOOSTER_FACTS: PlannedTrajectoryFacts = {
  events: EVENTS,
  launchPad: LAUNCH_PAD,
  plannedEnd: { kind: "fixed-site", position: LAUNCH_PAD },
};

const SHIP_ORBIT = {
  perigeeAltitudeM: SHIP_ORBIT_ALTITUDE_M,
  apogeeAltitudeM: SHIP_ORBIT_ALTITUDE_M,
  inclinationRad: 0,
};

const SHIP_FACTS: PlannedTrajectoryFacts = {
  events: EVENTS,
  launchPad: LAUNCH_PAD,
  plannedEnd: { kind: "orbit", orbit: SHIP_ORBIT },
};

/** The booster with its end point marked approximate. */
const BOOSTER_ENDING_APPROXIMATE = withPhase(BOOSTER, 2, (phase) =>
  withPoint(phase, -1, (point) => ({
    ...point,
    label: { ...point.label, approximate: true },
  })),
);

function moved(point: TrajectoryPoint, byM: Vector3): TrajectoryPoint {
  const [x, y, z] = point.positionM;
  return { ...point, positionM: [x + byM[0], y + byM[1], z + byM[2]] };
}

/**
 * Two minutes on a circular 400 km orbit in the inertial frame, starting at
 * its ascending node.
 */
function circularOrbit(inclinationRad: number, nodeRad: number): Trajectory {
  const radiusM = 6_378_137 + 400_000;
  const rateRadPerS = Math.sqrt(3.986_004_418e14 / radiusM ** 3);
  const [cosNode, sinNode] = [Math.cos(nodeRad), Math.sin(nodeRad)];
  const [cosTilt, sinTilt] = [
    Math.cos(inclinationRad),
    Math.sin(inclinationRad),
  ];
  const point = (missionClockSeconds: number): TrajectoryPoint => {
    const angleRad = rateRadPerS * missionClockSeconds;
    const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];
    const speedMPerS = radiusM * rateRadPerS;
    return {
      missionClockSeconds,
      positionM: [
        radiusM * (cosNode * cos - sinNode * sin * cosTilt),
        radiusM * (sinNode * cos + cosNode * sin * cosTilt),
        radiusM * sin * sinTilt,
      ],
      velocityMPerS: [
        speedMPerS * (-cosNode * sin - sinNode * cos * cosTilt),
        speedMPerS * (-sinNode * sin + cosNode * cos * cosTilt),
        speedMPerS * cos * sinTilt,
      ],
      label: PREDICTED,
    };
  };
  return {
    vehicleId: "ship",
    phases: [
      {
        name: "orbit",
        frame: "earth-centered-inertial",
        points: [0, 60, 120].map(point),
      },
    ],
  };
}

/** The booster's ascent, 10t² meters up at 20t m/s, at a time. */
function ascentPoint(missionClockSeconds: number): TrajectoryPoint {
  return {
    missionClockSeconds,
    positionM: [6_378_137 + 10 * missionClockSeconds ** 2, 0, 0],
    velocityMPerS: [20 * missionClockSeconds, 0, 0],
    label: PREDICTED,
  };
}

/**
 * The booster with its ascent split to carry an event, the second part
 * having points at the given times, from the split, and at separation.
 */
function boosterSplitAt(
  eventName: string,
  secondPartSeconds: readonly number[],
): Trajectory {
  const splitSeconds = secondPartSeconds[0] ?? Number.NaN;
  const firstPartSeconds = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].filter(
    (seconds) => seconds < splitSeconds,
  );
  return {
    ...BOOSTER,
    phases: [
      {
        name: "ascent",
        frame: "earth-fixed",
        startEvent: "Liftoff",
        endEvent: eventName,
        points: [...firstPartSeconds, splitSeconds].map(ascentPoint),
      },
      {
        name: "ascent",
        frame: "earth-fixed",
        startEvent: eventName,
        endEvent: "Stage separation",
        points: [...secondPartSeconds, STAGE_SEPARATION_SECONDS].map(
          ascentPoint,
        ),
      },
      ...BOOSTER.phases.slice(1),
    ],
  };
}

/** Points every 10 s from 8.24 s, added up as a builder would. */
const FROM_8_24_SECONDS: number[] = [];
for (let t = 8.24; t < STAGE_SEPARATION_SECONDS; t += 10) {
  FROM_8_24_SECONDS.push(t);
}

function kinds(violations: readonly Violation[]): readonly string[] {
  return violations.map((violation) => violation.kind);
}

describe("the acceptance bar for a trajectory built from the plan", () => {
  test("accepts trajectories that meet every condition", () => {
    expect(plannedTrajectoryViolations(BOOSTER, BOOSTER_FACTS)).toEqual([]);
    expect(plannedTrajectoryViolations(SHIP, SHIP_FACTS)).toEqual([]);
    expect(
      plannedTrajectoryViolations(BOOSTER_ENDING_APPROXIMATE, {
        ...BOOSTER_FACTS,
        plannedEnd: { kind: "droneship", position: eastOfPad(500) },
      }),
    ).toEqual([]);

    // A phase split at a published time, with points every 10 s from it:
    // floating-point addition puts some 10.000000000000002 s apart.
    const throttleDown = {
      name: "Throttle down",
      missionClockSeconds: 8.24,
      vehicleIds: ["booster"],
    };
    expect(
      plannedTrajectoryViolations(
        boosterSplitAt(throttleDown.name, FROM_8_24_SECONDS),
        { ...BOOSTER_FACTS, events: [...EVENTS, throttleDown] },
      ),
    ).toEqual([]);
  });

  test("still accepts a trajectory after a round trip through the file", () => {
    // The boundary and the event are 0.2 ms apart, and round to
    // neighboring milliseconds, 72.500 s and 72.499 s.
    const maxQ = {
      name: "Max Q",
      missionClockSeconds: 72.4994,
      vehicleIds: ["booster"],
    };
    const mission = {
      events: [...EVENTS, maxQ],
      trajectories: [boosterSplitAt(maxQ.name, [72.4996, 80, 90])],
    };
    const [booster] = mission.trajectories;
    if (booster === undefined) throw new Error("no booster");
    expect(
      plannedTrajectoryViolations(booster, {
        ...BOOSTER_FACTS,
        events: mission.events,
      }),
    ).toEqual([]);

    const read = parseTrajectoryFile(serializeTrajectoryFile(mission));
    const [readBooster] = read.trajectories;
    if (readBooster === undefined) throw new Error("no booster read back");
    expect(
      plannedTrajectoryViolations(readBooster, {
        ...BOOSTER_FACTS,
        events: read.events,
      }),
    ).toEqual([]);
  });

  test("reports an event off its published time or not published", () => {
    const lateEvents = EVENTS.map((event) =>
      event.name === "Landing burn start"
        ? { ...event, missionClockSeconds: 302 }
        : event,
    );
    const late = plannedTrajectoryViolations(BOOSTER, {
      ...BOOSTER_FACTS,
      events: lateEvents,
    });
    expect(late).toEqual([
      expect.objectContaining({ condition: "events", kind: "event-time" }),
    ]);
    expect(late[0]?.message).toMatch(
      /"Landing burn start" is published at 302/,
    );

    const unpublished = withPhase(BOOSTER, 1, (phase) => ({
      ...phase,
      startEvent: "Boostback burn start",
    }));
    expect(
      kinds(plannedTrajectoryViolations(unpublished, BOOSTER_FACTS)),
    ).toEqual(["unpublished-event"]);
  });

  test("reports a published event the trajectory does not carry", () => {
    // Maximum dynamic pressure changes no motion, but a phase boundary must
    // still carry it.
    const withMaxQ = plannedTrajectoryViolations(BOOSTER, {
      ...BOOSTER_FACTS,
      events: [
        ...EVENTS,
        { name: "Max Q", missionClockSeconds: 60, vehicleIds: ["booster"] },
      ],
    });
    expect(kinds(withMaxQ)).toEqual(["event-not-carried"]);
    expect(withMaxQ[0]?.message).toMatch(/^"Max Q", published for vehicle/);

    // With no events at all, nothing places the trajectory on the clock.
    const unnamed: Trajectory = {
      ...BOOSTER,
      phases: BOOSTER.phases.map(({ name, frame, points }) => ({
        name,
        frame,
        points,
      })),
    };
    expect(
      kinds(
        plannedTrajectoryViolations(unnamed, { ...BOOSTER_FACTS, events: [] }),
      ),
    ).toEqual(["no-events"]);
  });

  test("reports a start away from the launch pad", () => {
    const violations = plannedTrajectoryViolations(BOOSTER, {
      ...BOOSTER_FACTS,
      launchPad: eastOfPad(10),
    });
    expect(kinds(violations)).toEqual(["start-position"]);
    expect(violations[0]?.message).toMatch(
      /^Starts 10\.0 m from the launch pad/,
    );

    // On the pad but already moving at 300 m/s is no start.
    const moving = withPhase(BOOSTER, 0, (phase) =>
      withPoint(phase, 0, (point) => ({
        ...point,
        velocityMPerS: [300, 0, 0],
      })),
    );
    expect(kinds(plannedTrajectoryViolations(moving, BOOSTER_FACTS))).toContain(
      "start-speed",
    );
  });

  test("reports an end away from a fixed site or a droneship", () => {
    expect(
      kinds(
        plannedTrajectoryViolations(BOOSTER, {
          ...BOOSTER_FACTS,
          plannedEnd: { kind: "fixed-site", position: eastOfPad(5) },
        }),
      ),
    ).toEqual(["end-position"]);

    expect(
      kinds(
        plannedTrajectoryViolations(BOOSTER_ENDING_APPROXIMATE, {
          ...BOOSTER_FACTS,
          plannedEnd: { kind: "droneship", position: eastOfPad(5000) },
        }),
      ),
    ).toEqual(["end-position"]);

    // A droneship's position is only typical, so the end must say so.
    expect(
      kinds(
        plannedTrajectoryViolations(BOOSTER, {
          ...BOOSTER_FACTS,
          plannedEnd: { kind: "droneship", position: LAUNCH_PAD },
        }),
      ),
    ).toEqual(["end-not-approximate"]);

    // On its site or its droneship, but still moving at 300 m/s, is no end.
    const notStopped = (trajectory: Trajectory) =>
      withPhase(trajectory, 2, (phase) =>
        withPoint(phase, -1, (point) => ({
          ...point,
          velocityMPerS: [-300, 0, 0],
        })),
      );
    expect(
      kinds(plannedTrajectoryViolations(notStopped(BOOSTER), BOOSTER_FACTS)),
    ).toContain("end-speed");
    expect(
      kinds(
        plannedTrajectoryViolations(notStopped(BOOSTER_ENDING_APPROXIMATE), {
          ...BOOSTER_FACTS,
          plannedEnd: { kind: "droneship", position: LAUNCH_PAD },
        }),
      ),
    ).toContain("end-speed");
  });

  test("reports an end off the target orbit", () => {
    const higher = plannedTrajectoryViolations(SHIP, {
      ...SHIP_FACTS,
      plannedEnd: {
        kind: "orbit",
        orbit: {
          perigeeAltitudeM: 265_000,
          apogeeAltitudeM: 279_000,
          inclinationRad: 0,
        },
      },
    });
    expect(kinds(higher)).toEqual(["end-orbit"]);
    expect(higher[0]?.message).toMatch(
      /perigee altitude 200\.0 km against 265\.0 km/,
    );

    const tilted = plannedTrajectoryViolations(SHIP, {
      ...SHIP_FACTS,
      plannedEnd: {
        kind: "orbit",
        orbit: {
          perigeeAltitudeM: SHIP_ORBIT_ALTITUDE_M,
          apogeeAltitudeM: SHIP_ORBIT_ALTITUDE_M,
          inclinationRad: 30.5 * DEGREE_RAD,
        },
      },
    });
    expect(kinds(tilted)).toEqual(["end-orbit"]);
    expect(tilted[0]?.message).toMatch(/inclination 0\.00° against 30\.50°/);

    // The booster ends at rest on the pad, nowhere near that orbit.
    expect(kinds(plannedTrajectoryViolations(BOOSTER, SHIP_FACTS))).toEqual([
      "end-orbit",
    ]);

    // Inclination alone cannot tell orbit planes apart; the ascending node
    // can. This orbit, inclined 30.5°, crosses the equator northbound at
    // 60° in the inertial frame.
    const inclined = circularOrbit(30.5 * DEGREE_RAD, 60 * DEGREE_RAD);
    const endOrbitWithNodeAt = (nodeRad: number) =>
      plannedTrajectoryViolations(inclined, {
        ...SHIP_FACTS,
        plannedEnd: {
          kind: "orbit",
          orbit: {
            perigeeAltitudeM: 400_000,
            apogeeAltitudeM: 400_000,
            inclinationRad: 30.5 * DEGREE_RAD,
            ascendingNode: {
              longitudeRad: nodeRad,
              toleranceRad: 0.5 * DEGREE_RAD,
            },
          },
        },
      }).filter((violation) => violation.kind === "end-orbit");
    expect(endOrbitWithNodeAt(60 * DEGREE_RAD)).toEqual([]);
    const otherPlane = endOrbitWithNodeAt(-120 * DEGREE_RAD);
    expect(otherPlane).toHaveLength(1);
    expect(otherPlane[0]?.message).toMatch(
      /ascending node at 60\.00° against -120\.00°/,
    );
  });

  test("reports jumps in position or speed between phases", () => {
    const shifted = withPhase(BOOSTER, 1, (phase) =>
      withPoint(phase, 0, (point) => moved(point, [0, 500, 0])),
    );
    expect(
      kinds(plannedTrajectoryViolations(shifted, BOOSTER_FACTS)),
    ).toContain("position-jump");

    const faster = withPhase(BOOSTER, 1, (phase) =>
      withPoint(phase, 0, (point) => ({
        ...point,
        velocityMPerS: [point.velocityMPerS[0] + 50, 0, 0],
      })),
    );
    expect(kinds(plannedTrajectoryViolations(faster, BOOSTER_FACTS))).toEqual([
      "speed-jump",
    ]);

    // A turn is a jump too, even at the same speed: rising at 2000 m/s
    // becomes flying east at 2000 m/s.
    const turned = withPhase(BOOSTER, 1, (phase) =>
      withPoint(phase, 0, (point) => ({
        ...point,
        velocityMPerS: [0, 2000, 0],
      })),
    );
    expect(kinds(plannedTrajectoryViolations(turned, BOOSTER_FACTS))).toContain(
      "speed-jump",
    );

    // The frames must line up where the ship's Earth-fixed ascent hands
    // over to its inertial orbit; a lag of 10 s in the orbit shows as a jump.
    const lagging = withPhase(SHIP, 2, (phase) =>
      withPoint(phase, 0, (point) => {
        const next = phase.points[1] ?? point;
        const share =
          10 / (next.missionClockSeconds - point.missionClockSeconds);
        return moved(point, [
          (point.positionM[0] - next.positionM[0]) * share,
          (point.positionM[1] - next.positionM[1]) * share,
          0,
        ]);
      }),
    );
    expect(kinds(plannedTrajectoryViolations(lagging, SHIP_FACTS))).toContain(
      "position-jump",
    );
  });

  // The builder's phases meet exactly, and a round trip through the file
  // leaves them under half a meter and a thousandth of a meter per second
  // apart, so a join is held to 10 m and 1 m/s; this fails if either is
  // loosened back towards the old 100 m and 10 m/s.
  test("refuses a jump at a phase join just over its tolerance, and accepts one just under", () => {
    const shiftedBy = (byM: number) =>
      withPhase(BOOSTER, 1, (phase) =>
        withPoint(phase, 0, (point) => moved(point, [0, byM, 0])),
      );
    expect(
      kinds(plannedTrajectoryViolations(shiftedBy(10.5), BOOSTER_FACTS)),
    ).toEqual(["position-jump"]);
    expect(plannedTrajectoryViolations(shiftedBy(9.5), BOOSTER_FACTS)).toEqual(
      [],
    );

    const fasterBy = (byMPerS: number) =>
      withPhase(BOOSTER, 1, (phase) =>
        withPoint(phase, 0, (point) => ({
          ...point,
          velocityMPerS: [
            point.velocityMPerS[0],
            point.velocityMPerS[1] + byMPerS,
            point.velocityMPerS[2],
          ],
        })),
      );
    expect(
      kinds(plannedTrajectoryViolations(fasterBy(1.05), BOOSTER_FACTS)),
    ).toEqual(["speed-jump"]);
    expect(plannedTrajectoryViolations(fasterBy(0.95), BOOSTER_FACTS)).toEqual(
      [],
    );
  });

  test("reports a point out of line, however far apart points are", () => {
    const kinked = withPhase(BOOSTER, 1, (phase) =>
      withPoint(phase, 2, (point) => moved(point, [0, 0, 50_000])),
    );
    const violations = plannedTrajectoryViolations(kinked, BOOSTER_FACTS);
    expect(new Set(kinds(violations))).toEqual(new Set(["acceleration"]));

    // An inertial phase is unpowered, so its path must follow gravity. A
    // point 10 km off the orbit, 60 s from its neighbors, needs only about
    // 17 m/s² more, well under a flat limit of 10 g.
    const offOrbit = withPhase(SHIP, 2, (phase) =>
      withPoint(phase, 10, (point) => moved(point, [0, 0, 10_000])),
    );
    const offOrbitViolations = plannedTrajectoryViolations(
      offOrbit,
      SHIP_FACTS,
    );
    expect(kinds(offOrbitViolations)).toEqual(["acceleration", "acceleration"]);
    expect(offOrbitViolations[0]?.message).toMatch(/differs from gravity by/);

    // The wider the spacing, the less acceleration a jump needs: with orbit
    // points 300 s apart, a 1000 km sideways jump needs under 70 m/s². So
    // spacing is capped for each frame.
    const sparseOrbit = withPhase(SHIP, 2, (phase) => ({
      ...phase,
      points: phase.points.filter((_, index) => index % 5 === 0),
    }));
    expect(kinds(plannedTrajectoryViolations(sparseOrbit, SHIP_FACTS))).toEqual(
      ["point-spacing"],
    );
    const sparseCoast = withPhase(BOOSTER, 1, (phase) => ({
      ...phase,
      points: phase.points.filter((_, index) => index % 2 === 0),
    }));
    expect(
      kinds(plannedTrajectoryViolations(sparseCoast, BOOSTER_FACTS)),
    ).toEqual(["point-spacing"]);
  });

  test("reports a position below the surface, at or between points", () => {
    // The landing undershoots: at 390 s the booster is 1 km underground.
    const undershoot: Trajectory = withPhase(BOOSTER, 2, (phase) =>
      withPoint(phase, -2, (point) => moved(point, [-2000, 0, 0])),
    );
    const violations = plannedTrajectoryViolations(undershoot, BOOSTER_FACTS);
    expect(kinds(violations)).toContain("below-surface");

    // From 200 m, falling at 240 m/s, to 200 m at rest 10 s later, the path
    // is at −100 m halfway but dips to −156 m a third of the way along.
    // (The same shape over 60 s from 3000 m at −400 m/s dips to −556 m.)
    const overPad = (missionClockSeconds: number, verticalMPerS: number) => ({
      missionClockSeconds,
      positionM: [6_378_137 + 200, 0, 0] as const,
      velocityMPerS: [verticalMPerS, 0, 0] as const,
      label: PREDICTED,
    });
    const dip: Trajectory = {
      vehicleId: "booster",
      phases: [
        {
          name: "landing",
          frame: "earth-fixed",
          points: [overPad(0, -240), overPad(10, 0)],
        },
      ],
    };
    const dipViolations = plannedTrajectoryViolations(
      dip,
      BOOSTER_FACTS,
    ).filter((violation) => violation.kind === "below-surface");
    expect(dipViolations).toHaveLength(1);
    expect(dipViolations[0]?.message).toMatch(
      /^In "landing" at \d\.\d+ s, altitude is -1[2-5]\d\.\d m/,
    );
  });
});

test("refuses to judge what it cannot, saying what is wrong", () => {
  expect(() =>
    plannedTrajectoryViolations(
      { vehicleId: "booster", phases: [] },
      BOOSTER_FACTS,
    ),
  ).toThrow("trajectory.phases: must hold at least one phase");

  // NaN would pass any comparison written as "over the limit", so facts and
  // tolerances are checked before anything is compared with them.
  const cases: readonly (readonly [() => unknown, string])[] = [
    [
      () =>
        plannedTrajectoryViolations(BOOSTER, {
          ...BOOSTER_FACTS,
          launchPad: { ...LAUNCH_PAD, latitudeRad: Number.NaN },
        }),
      "facts.launchPad.latitudeRad: must be a finite number, got NaN",
    ],
    [
      () =>
        plannedTrajectoryViolations(SHIP, {
          ...SHIP_FACTS,
          plannedEnd: {
            kind: "orbit",
            orbit: { ...SHIP_ORBIT, perigeeAltitudeM: Number.NaN },
          },
        }),
      "facts.plannedEnd.orbit.perigeeAltitudeM: must be a finite number, got NaN",
    ],
    [
      () =>
        plannedTrajectoryViolations(BOOSTER, {
          ...BOOSTER_FACTS,
          events: EVENTS.map((event) => ({
            ...event,
            missionClockSeconds: Number.NaN,
          })),
        }),
      "facts.events[0].missionClockSeconds: must be a finite number",
    ],
    [
      () =>
        plannedTrajectoryViolations(BOOSTER, BOOSTER_FACTS, {
          ...ACCEPTANCE_TOLERANCES,
          fixedSiteM: Number.NaN,
        }),
      "tolerances.fixedSiteM: must be a finite number, at least 0, got NaN",
    ],
    [
      () =>
        correctedTrajectoryViolations(BOOSTER, {
          events: EVENTS,
          launchPad: LAUNCH_PAD,
          correctedEnd: { ...LAUNCH_PAD, altitudeM: Number.NaN },
        }),
      "facts.correctedEnd.altitudeM: must be a finite number, got NaN",
    ],
  ];
  for (const [judge, message] of cases) expect(judge).toThrow(message);
});

describe("the acceptance bar for a trajectory changed by a hand correction", () => {
  const correctedEnd = LAUNCH_PAD;
  const facts = { events: EVENTS, launchPad: LAUNCH_PAD, correctedEnd };

  test("accepts a trajectory that ends at the corrected end point, approximate", () => {
    expect(
      correctedTrajectoryViolations(BOOSTER_ENDING_APPROXIMATE, facts),
    ).toEqual([]);
  });

  test("reports an end not at the corrected point or not marked approximate", () => {
    expect(
      kinds(
        correctedTrajectoryViolations(BOOSTER_ENDING_APPROXIMATE, {
          ...facts,
          correctedEnd: eastOfPad(5),
        }),
      ),
    ).toEqual(["end-position"]);
    expect(kinds(correctedTrajectoryViolations(BOOSTER, facts))).toEqual([
      "end-not-approximate",
    ]);
  });

  test("keeps the conditions on events, start and plausibility", () => {
    const lateEvents = EVENTS.map((event) =>
      event.name === "Landing" ? { ...event, missionClockSeconds: 390 } : event,
    );
    const shifted = withPhase(BOOSTER_ENDING_APPROXIMATE, 1, (phase) =>
      withPoint(phase, 0, (point) => moved(point, [0, 500, 0])),
    );
    const violations = correctedTrajectoryViolations(shifted, {
      ...facts,
      events: lateEvents,
      launchPad: eastOfPad(10),
    });
    expect(new Set(violations.map((violation) => violation.condition))).toEqual(
      new Set(["events", "start", "plausibility"]),
    );
  });
});

describe("coincidence before separation", () => {
  test("accepts vehicles that share their path until they separate", () => {
    expect(
      coincidenceViolations(BOOSTER, SHIP, STAGE_SEPARATION_SECONDS),
    ).toEqual([]);
  });

  test("reports where they differ before separating", () => {
    const drifted = withPhase(SHIP, 0, (phase) =>
      withPoint(phase, 1, (point) => moved(point, [0, 0, 1000])),
    );
    const violations = coincidenceViolations(
      BOOSTER,
      drifted,
      STAGE_SEPARATION_SECONDS,
    );
    expect(kinds(violations)).toEqual(["not-coincident"]);
    expect(violations[0]?.message).toMatch(
      /differ from 5\.000 s to 15\.000 s: they are up to 1000\.0 m/,
    );

    // Separating later than they really do shows their paths parting.
    expect(kinds(coincidenceViolations(BOOSTER, SHIP, 150))).toEqual([
      "not-coincident",
    ]);
  });
});
