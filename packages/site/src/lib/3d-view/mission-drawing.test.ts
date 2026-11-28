// What the 3D view decides to draw from the trajectory model and a
// mission-clock time, checked against the flight-model library's own
// sampling. CesiumJS takes no part.
import {
  earthFixedFromInertial,
  sampleTrajectory,
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S as OMEGA,
  WGS84_GM_M3_PER_S2 as MU,
  WGS84_SEMI_MAJOR_AXIS_M as A,
} from "@open-launch-tracker/flight-model";
import type {
  MissionTrajectories,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import {
  FULL_TURNS_AHEAD,
  FULL_TURNS_BEHIND,
  lengthShareAt,
  LINE_TOLERANCE_M,
  missionDrawingAt,
  planMissionDrawing,
  someLineFades,
  TURNS_AHEAD,
  TURNS_BEHIND,
} from "#lib/3d-view/mission-drawing.js";
import type {
  DrawnLine,
  Marker,
  MissionDrawing,
  MissionDrawingAt,
} from "#lib/3d-view/mission-drawing.js";

// A small mission over the equator, from a pad at latitude 0, longitude 0.
// A booster and a ship climb together for 100 s. The booster then falls
// back and lands on the pad at 400 s. The ship climbs on to a circular
// orbit 200 km up, which it joins at 200 s and follows, in the inertial
// frame, for more than one revolution.
const PREDICTED: PositionLabel = { kind: "Predicted", approximate: false };
const TRACKED: PositionLabel = {
  kind: "Tracked",
  approximate: false,
  lastMeasurementMs: 1_800_000_000_000,
};
const SEPARATION_SECONDS = 100;
const INSERTION_SECONDS = 200;
const ORBIT_END_SECONDS = 6200;
const ORBIT_RADIUS_M = A + 200_000;
const ORBIT_RATE_RAD_PER_S = Math.sqrt(MU / ORBIT_RADIUS_M ** 3);

function times(from: number, to: number, spacing: number): number[] {
  const result: number[] = [];
  for (let t = from; t <= to; t += spacing) result.push(t);
  return result;
}

/** A point straight above the pad, in the Earth-fixed frame. */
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

/** The ship after separation, in the inertial frame, over the equator. */
function shipInertial(t: number): {
  positionM: Vector3;
  velocityMPerS: Vector3;
} {
  const s = Math.min((t - SEPARATION_SECONDS) / 100, 1);
  const startRadiusM = A + 100_000;
  const radiusM =
    startRadiusM + (ORBIT_RADIUS_M - startRadiusM) * (3 * s ** 2 - 2 * s ** 3);
  const climbMPerS =
    ((ORBIT_RADIUS_M - startRadiusM) * (6 * s - 6 * s ** 2)) / 100;
  // It leaves the pad turning with Earth and eases up to the orbit's rate.
  const gain = ORBIT_RATE_RAD_PER_S - OMEGA;
  const angleRad =
    OMEGA * Math.min(t, INSERTION_SECONDS) +
    gain * 100 * (s ** 3 - s ** 4 / 2) +
    ORBIT_RATE_RAD_PER_S * Math.max(t - INSERTION_SECONDS, 0);
  const rateRadPerS =
    t < INSERTION_SECONDS
      ? OMEGA + gain * (3 * s ** 2 - 2 * s ** 3)
      : ORBIT_RATE_RAD_PER_S;
  const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];
  return {
    positionM: [radiusM * cos, radiusM * sin, 0],
    velocityMPerS: [
      climbMPerS * cos - radiusM * rateRadPerS * sin,
      climbMPerS * sin + radiusM * rateRadPerS * cos,
      0,
    ],
  };
}

function stackAscent(label = PREDICTED): Phase {
  return {
    name: "ascent",
    frame: "earth-fixed",
    points: times(0, SEPARATION_SECONDS, 10).map((t) =>
      abovePad(t, 10 * t * t, 20 * t, label),
    ),
  };
}

const BOOSTER: Trajectory = {
  vehicleId: "booster",
  phases: [
    stackAscent(),
    {
      name: "coast",
      frame: "earth-fixed",
      points: times(100, 300, 10).map((t) => {
        const tau = t - 100;
        return abovePad(
          t,
          100_000 + 2000 * tau - 10 * tau * tau,
          2000 - 20 * tau,
        );
      }),
    },
    {
      name: "landing",
      frame: "earth-fixed",
      points: times(300, 400, 10).map((t) =>
        abovePad(t, 10 * (t - 400) ** 2, 20 * (t - 400)),
      ),
    },
  ],
};

function ship(labels: { stack?: PositionLabel; orbit?: PositionLabel } = {}) {
  return {
    vehicleId: "ship",
    phases: [
      stackAscent(labels.stack),
      {
        name: "ascent",
        frame: "earth-fixed",
        points: times(SEPARATION_SECONDS, INSERTION_SECONDS, 10).map((t) => ({
          missionClockSeconds: t,
          ...earthFixedFromInertial(shipInertial(t), t),
          label: PREDICTED,
        })),
      },
      {
        name: "orbit",
        frame: "earth-centered-inertial",
        points: times(INSERTION_SECONDS, ORBIT_END_SECONDS, 60).map((t) => ({
          missionClockSeconds: t,
          ...shipInertial(t),
          label: labels.orbit ?? PREDICTED,
        })),
      },
    ],
  } satisfies Trajectory;
}

const SHIP = ship();
const MISSION: MissionTrajectories = {
  events: [],
  trajectories: [BOOSTER, SHIP],
};
const DRAWING = planMissionDrawing(MISSION);

function distanceM(a: Vector3, b: Vector3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function sampled(trajectory: Trajectory, missionClockSeconds: number): Vector3 {
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) throw new Error("outside the trajectory's span");
  return sample.earthFixed.positionM;
}

/**
 * Where a line's vertex is drawn, in the Earth-fixed frame; a vertex number
 * between two whole ones is on the straight line between them.
 */
function drawnVertex(line: DrawnLine, vertex: number): Vector3 {
  const before = Math.floor(vertex);
  const share = vertex - before;
  const along = (axis: number): number => {
    const from = line.vertexPositionsM[3 * before + axis] ?? Number.NaN;
    const to = line.vertexPositionsM[3 * (before + 1) + axis] ?? from;
    return from + (to - from) * share;
  };
  return [along(0), along(1), along(2)];
}

/** Where each partly flown line's flown part ends, in the Earth-fixed frame. */
function flownEnds(drawing: MissionDrawing, at: MissionDrawingAt): Vector3[] {
  return drawing.lines.flatMap((line, index) => {
    const flown = at.flownVertices[index] ?? 0;
    return flown > 0 && flown < line.vertexSeconds.length - 1
      ? [drawnVertex(line, flown)]
      : [];
  });
}

/** The mission-clock time at a place on a line counted in vertices. */
function secondsAt(line: DrawnLine, vertex: number): number {
  const before = Math.floor(vertex);
  const from = line.vertexSeconds[before] ?? Number.NaN;
  const to = line.vertexSeconds[before + 1] ?? from;
  return from + (to - from) * (vertex - before);
}

/**
 * The stretches of mission-clock time that are drawn at a time, one for
 * each line any of which is drawn, in the order of the lines.
 */
function drawnStretches(
  drawing: MissionDrawing,
  at: MissionDrawingAt,
): [fromSeconds: number, toSeconds: number][] {
  return drawing.lines.flatMap((line, index) => {
    const from = at.drawnFromVertices[index] ?? Number.NaN;
    const to = at.drawnToVertices[index] ?? Number.NaN;
    return to > from ? [[secondsAt(line, from), secondsAt(line, to)]] : [];
  });
}

/**
 * How strongly a mission-clock time is drawn at a time: the lesser of the
 * two fades of the line that holds it, each in proportion between its two
 * places and never under 0 nor over 1. One answer for each line that holds
 * the time, so two where one line ends and the next begins.
 */
function strengthsAt(
  drawing: MissionDrawing,
  at: MissionDrawingAt,
  seconds: number,
): number[] {
  return drawing.lines.flatMap((line, index) => {
    const first = line.vertexSeconds[0] ?? Number.NaN;
    const last = line.vertexSeconds.at(-1) ?? Number.NaN;
    if (seconds < first || seconds > last) return [];
    // Where the time is on the line, in vertices.
    let vertex = 0;
    while ((line.vertexSeconds[vertex + 1] ?? Infinity) <= seconds) vertex += 1;
    const before = line.vertexSeconds[vertex] ?? Number.NaN;
    const after = line.vertexSeconds[vertex + 1] ?? before;
    const place =
      vertex + (after > before ? (seconds - before) / (after - before) : 0);
    const along = (
      fade: MissionDrawingAt["fadeBehind"][number] | undefined,
    ) => {
      if (fade === undefined) return Number.NaN;
      const { fromVertices, toVertices, fromStrength, toStrength } = fade;
      if (toVertices <= fromVertices) return fromStrength;
      const share = (place - fromVertices) / (toVertices - fromVertices);
      return Math.min(
        Math.max(fromStrength + (toStrength - fromStrength) * share, 0),
        1,
      );
    };
    return [Math.min(along(at.fadeBehind[index]), along(at.fadeAhead[index]))];
  });
}

/** The longitude of an Earth-fixed position, in degrees east. */
function longitudeDeg([x, y]: Vector3): number {
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/**
 * The farthest the lines drawn for one vehicle stray from the library's
 * curve: between each two vertices, at 64 times, from the point as far
 * along the straight line as the time is along the span. That is also how
 * far the end of the flown part can be from the vehicle's marker.
 */
function largestStrayM(trajectory: Trajectory): number {
  const drawing = planMissionDrawing({
    events: [],
    trajectories: [trajectory],
  });
  const STEPS = 64;
  let largestM = 0;
  for (const line of drawing.lines) {
    for (let vertex = 0; vertex + 1 < line.vertexSeconds.length; vertex += 1) {
      const from = line.vertexSeconds[vertex] ?? Number.NaN;
      const to = line.vertexSeconds[vertex + 1] ?? Number.NaN;
      for (let step = 1; step < STEPS; step += 1) {
        const seconds = from + ((to - from) * step) / STEPS;
        const curve = sampled(trajectory, seconds);
        const along = (axis: number): number => {
          const a = line.vertexPositionsM[3 * vertex + axis] ?? Number.NaN;
          const b = line.vertexPositionsM[3 * vertex + 3 + axis] ?? Number.NaN;
          return a + ((b - a) * step) / STEPS;
        };
        largestM = Math.max(
          largestM,
          distanceM(curve, [along(0), along(1), along(2)]),
        );
      }
    }
  }
  return largestM;
}

function onePhase(
  frame: Phase["frame"],
  points: readonly Omit<TrajectoryPoint, "label">[],
): Trajectory {
  return {
    vehicleId: "vehicle",
    phases: [
      {
        name: "flight",
        frame,
        points: points.map((point) => ({ ...point, label: PREDICTED })),
      },
    ],
  };
}

describe("the drawing of a mission", () => {
  test("the drawn line stays within the tolerance of the library's curve, however the curve bends", () => {
    // Straight up from the pad, turned to horizontal flight in 10 s.
    const turning = onePhase("earth-fixed", [
      {
        missionClockSeconds: 0,
        positionM: [A, 0, 0],
        velocityMPerS: [0, 0, 0],
      },
      {
        missionClockSeconds: 10,
        positionM: [A + 2500, 0, 2500],
        velocityMPerS: [0, 0, 1000],
      },
    ]);
    // Sideways at the start and at the end alike, so the curve crosses its
    // chord at the middle of the span and bows either side of it.
    const crossing = onePhase("earth-fixed", [
      {
        missionClockSeconds: 0,
        positionM: [A + 1000, 0, 0],
        velocityMPerS: [1000, 500, 0],
      },
      {
        missionClockSeconds: 10,
        positionM: [A + 11_000, 0, 0],
        velocityMPerS: [1000, 500, 0],
      },
    ]);
    // A revolution of the orbit, with points as far apart as the
    // acceptance bar allows in an inertial phase.
    const orbit = onePhase(
      "earth-centered-inertial",
      times(0, 5400, 120).map((t) => {
        const angle = ORBIT_RATE_RAD_PER_S * t;
        const speed = ORBIT_RADIUS_M * ORBIT_RATE_RAD_PER_S;
        return {
          missionClockSeconds: t,
          positionM: [
            ORBIT_RADIUS_M * Math.cos(angle),
            ORBIT_RADIUS_M * Math.sin(angle),
            0,
          ],
          velocityMPerS: [-speed * Math.sin(angle), speed * Math.cos(angle), 0],
        };
      }),
    );
    for (const trajectory of [turning, crossing, orbit]) {
      expect(largestStrayM(trajectory)).toBeLessThanOrEqual(LINE_TOLERANCE_M);
    }
  });

  test("a trajectory is drawn where the vehicle is over the turning Earth, in one piece through every change of frame", () => {
    // The ship comes down out of its orbit in an Earth-fixed entry.
    const joinSeconds = ORBIT_END_SECONDS;
    const entryStart = earthFixedFromInertial(
      shipInertial(joinSeconds),
      joinSeconds,
    );
    const { positionM, velocityMPerS } = entryStart;
    const entry: Phase = {
      name: "entry",
      frame: "earth-fixed",
      points: [
        { missionClockSeconds: joinSeconds, ...entryStart, label: PREDICTED },
        {
          missionClockSeconds: joinSeconds + 100,
          positionM: [
            positionM[0] + 100 * velocityMPerS[0],
            positionM[1] + 100 * velocityMPerS[1],
            positionM[2] + 100 * velocityMPerS[2],
          ],
          velocityMPerS,
          label: PREDICTED,
        },
      ],
    };
    const returning: Trajectory = { ...SHIP, phases: [...SHIP.phases, entry] };
    const drawing = planMissionDrawing({
      events: [],
      trajectories: [returning],
    });

    // Every vertex is the library's Earth-fixed position at its own time,
    // in the Earth-fixed ascent, the inertial orbit and the entry alike.
    for (const line of drawing.lines) {
      line.vertexSeconds.forEach((seconds, vertex) => {
        const offM = distanceM(
          drawnVertex(line, vertex),
          sampled(returning, seconds),
        );
        expect(offM).toBeLessThan(0.001);
      });
    }
    // So each line starts where the one before it ended, whatever frames
    // the phases on either side are in, and at whatever time it is looked
    // at: nothing about a line changes with the mission clock.
    expect(drawing.lines.length).toBeGreaterThan(3);
    drawing.lines.slice(1).forEach((line, index) => {
      const before = drawing.lines[index];
      if (before === undefined) throw new Error("no line before");
      const gapM = distanceM(
        drawnVertex(before, before.vertexSeconds.length - 1),
        drawnVertex(line, 0),
      );
      expect(gapM).toBeLessThan(0.001);
      expect(line.startAlongM).toBeCloseTo(
        before.startAlongM + before.lengthM,
        6,
      );
    });

    // A revolution later the ship is over ground further west by as much
    // as Earth has turned meanwhile, some 22°: the laps of an orbit do not
    // lie on each other.
    const revolutionSeconds = (2 * Math.PI) / ORBIT_RATE_RAD_PER_S;
    const longitudeAt = (seconds: number) => {
      const [end] = flownEnds(drawing, missionDrawingAt(drawing, seconds));
      if (end === undefined) throw new Error("no line is partly flown");
      return longitudeDeg(end);
    };
    const westwardDeg = longitudeAt(500) - longitudeAt(500 + revolutionSeconds);
    expect(westwardDeg).toBeCloseTo(
      (OMEGA * revolutionSeconds * 180) / Math.PI,
      3,
    );
    expect(westwardDeg).toBeGreaterThan(22);
  });

  test("of a coast of many laps, only the quarter turn behind the vehicle and the three quarters ahead are drawn, in one piece, at full strength near the vehicle and fading to nothing at both ends", () => {
    // Eleven revolutions of the orbit, over the equator.
    const endSeconds = 60_000;
    const coasting = onePhase(
      "earth-centered-inertial",
      times(0, endSeconds, 120).map((t) => {
        const angle = ORBIT_RATE_RAD_PER_S * t;
        const speed = ORBIT_RADIUS_M * ORBIT_RATE_RAD_PER_S;
        return {
          missionClockSeconds: t,
          positionM: [
            ORBIT_RADIUS_M * Math.cos(angle),
            ORBIT_RADIUS_M * Math.sin(angle),
            0,
          ],
          velocityMPerS: [-speed * Math.sin(angle), speed * Math.cos(angle), 0],
        };
      }),
    );
    const drawing = planMissionDrawing({
      events: [],
      trajectories: [coasting],
    });
    // Over the turning Earth the ship comes round once in a little longer
    // than a revolution.
    const turnSeconds = (2 * Math.PI) / (ORBIT_RATE_RAD_PER_S - OMEGA);
    expect(endSeconds / turnSeconds).toBeGreaterThan(10);

    const drawnAt = (seconds: number | undefined) => {
      const stretches = drawnStretches(
        drawing,
        missionDrawingAt(drawing, seconds),
      );
      // One piece: each stretch begins where the one before it ended.
      stretches.slice(1).forEach(([from], index) => {
        expect(from).toBe(stretches[index]?.[1]);
      });
      return [stretches[0]?.[0], stretches.at(-1)?.[1]];
    };
    const expectDrawn = (
      seconds: number | undefined,
      fromSeconds: number,
      toSeconds: number,
    ) => {
      const [from, to] = drawnAt(seconds);
      expect(from).toBeCloseTo(fromSeconds, 3);
      expect(to).toBeCloseTo(toSeconds, 3);
    };

    // In the middle of the coast: so far each way, and no more, so the
    // part drawn never laps over itself.
    const midCoast = 30_000;
    expectDrawn(
      midCoast,
      midCoast - TURNS_BEHIND * turnSeconds,
      midCoast + TURNS_AHEAD * turnSeconds,
    );
    expect(TURNS_BEHIND + TURNS_AHEAD).toBeLessThanOrEqual(1);
    // A little later both ends have moved on by as much: the part drawn
    // slides along the trajectory, and nothing appears or goes at once.
    expectDrawn(
      midCoast + 7,
      midCoast + 7 - TURNS_BEHIND * turnSeconds,
      midCoast + 7 + TURNS_AHEAD * turnSeconds,
    );
    // Near an end of the trajectory, no further than that end; and with no
    // time, or before the start, from the start.
    expectDrawn(600, 0, 600 + TURNS_AHEAD * turnSeconds);
    expectDrawn(
      endSeconds - 600,
      endSeconds - 600 - TURNS_BEHIND * turnSeconds,
      endSeconds,
    );
    expectDrawn(undefined, 0, TURNS_AHEAD * turnSeconds);
    expectDrawn(-3600, 0, TURNS_AHEAD * turnSeconds);

    // The line is at full strength from an eighth of a turn behind the
    // vehicle to three eighths ahead, and fades evenly from there to
    // nothing where the part drawn ends: an end that is not the
    // trajectory's own never reads as one.
    const at = missionDrawingAt(drawing, midCoast);
    const strengthAt = (turnsFromVehicle: number) => {
      const strengths = strengthsAt(
        drawing,
        at,
        midCoast + turnsFromVehicle * turnSeconds,
      );
      // Where two lines meet they are as strong as each other.
      for (const strength of strengths) {
        expect(strength).toBeCloseTo(strengths[0] ?? Number.NaN, 6);
      }
      return strengths[0];
    };
    expect(strengthAt(0)).toBe(1);
    expect(strengthAt(-FULL_TURNS_BEHIND + 0.001)).toBe(1);
    expect(strengthAt(FULL_TURNS_AHEAD - 0.001)).toBe(1);
    expect(strengthAt(-(FULL_TURNS_BEHIND + TURNS_BEHIND) / 2)).toBeCloseTo(
      0.5,
      3,
    );
    expect(strengthAt((FULL_TURNS_AHEAD + TURNS_AHEAD) / 2)).toBeCloseTo(
      0.5,
      3,
    );
    expect(strengthAt(-TURNS_BEHIND + 1e-6)).toBeCloseTo(0, 3);
    expect(strengthAt(TURNS_AHEAD - 1e-6)).toBeCloseTo(0, 3);
    // It only ever falls away from the vehicle, each way, and at every
    // meeting of two lines the two agree.
    for (const [from, to] of [
      [0, -TURNS_BEHIND],
      [0, TURNS_AHEAD],
    ] as const) {
      let before = 1;
      for (let step = 1; step < 200; step += 1) {
        const strength = strengthAt((from + (to - from) * step) / 200) ?? 0;
        expect(strength).toBeLessThanOrEqual(before + 1e-9);
        before = strength;
      }
    }
    // Where the trajectory's own start is nearer than the end of the part
    // drawn, the line stops there at the strength it has: a true end is
    // cut, not faded out.
    const early = 0.2 * turnSeconds;
    const [atStart] = strengthsAt(drawing, missionDrawingAt(drawing, early), 0);
    expect(atStart).toBeCloseTo(
      (TURNS_BEHIND - 0.2) / (TURNS_BEHIND - FULL_TURNS_BEHIND),
      3,
    );
  });

  test("the ends of the part drawn move with the vehicle, never much further than it does, through a coast and a descent straight down to a standstill", () => {
    // Three revolutions of the orbit, then straight down from where the
    // orbit ends to the ground, slowing to rest there, as at a landing.
    const coastEndSeconds = 3 * 5400;
    const descentSeconds = 400;
    const orbit = (t: number) => {
      const angle = ORBIT_RATE_RAD_PER_S * t;
      const speed = ORBIT_RADIUS_M * ORBIT_RATE_RAD_PER_S;
      return {
        positionM: [
          ORBIT_RADIUS_M * Math.cos(angle),
          ORBIT_RADIUS_M * Math.sin(angle),
          0,
        ] as Vector3,
        velocityMPerS: [
          -speed * Math.sin(angle),
          speed * Math.cos(angle),
          0,
        ] as Vector3,
      };
    };
    const over = earthFixedFromInertial(
      orbit(coastEndSeconds),
      coastEndSeconds,
    ).positionM;
    const scaled = ([x, y, z]: Vector3, by: number): Vector3 => [
      x * by,
      y * by,
      z * by,
    ];
    const up = scaled(over, 1 / ORBIT_RADIUS_M);
    const heightM = ORBIT_RADIUS_M - A;
    const landing: Trajectory = {
      vehicleId: "ship",
      phases: [
        {
          name: "coast",
          frame: "earth-centered-inertial",
          points: times(0, coastEndSeconds, 60).map((t) => ({
            missionClockSeconds: t,
            ...orbit(t),
            label: PREDICTED,
          })),
        },
        {
          name: "landing",
          frame: "earth-fixed",
          points: times(0, descentSeconds, 10).map((tau) => {
            const left = 1 - tau / descentSeconds;
            const radiusM = A + heightM * left ** 2;
            const climbMPerS = (-2 * heightM * left) / descentSeconds;
            return {
              missionClockSeconds: coastEndSeconds + tau,
              positionM: scaled(up, radiusM),
              velocityMPerS: scaled(up, climbMPerS),
              label: PREDICTED,
            };
          }),
        },
      ],
    };
    const drawing = planMissionDrawing({
      events: [],
      trajectories: [landing],
    });
    const endsAt = (seconds: number): [Vector3, Vector3] => {
      const at = missionDrawingAt(drawing, seconds);
      const drawn = drawing.lines.flatMap((line, index) => {
        const from = at.drawnFromVertices[index] ?? Number.NaN;
        const to = at.drawnToVertices[index] ?? Number.NaN;
        return to > from
          ? [[drawnVertex(line, from), drawnVertex(line, to)] as const]
          : [];
      });
      const first = drawn[0];
      const last = drawn.at(-1);
      if (first === undefined || last === undefined) throw new Error("none");
      return [first[0], last[1]];
    };

    // Stepped through every moment from before the start to after the end,
    // a tenth of a second at a time, neither end moves further in a step
    // than the vehicle does, but for the ratio of their distances from
    // Earth's center: here at most 1.03, 200 km up against the ground.
    const STEP_SECONDS = 0.1;
    const end = coastEndSeconds + descentSeconds;
    let before = endsAt(-1);
    let vehicleBefore = sampled(landing, 0);
    let largestM = 0;
    for (let seconds = 0; seconds <= end + 1; seconds += STEP_SECONDS) {
      const ends = endsAt(seconds);
      const vehicle = sampled(landing, Math.min(seconds, end));
      const travelM = distanceM(vehicle, vehicleBefore);
      for (const side of [0, 1] as const) {
        const movedM = distanceM(ends[side], before[side]);
        expect(movedM).toBeLessThanOrEqual(1.04 * travelM + 1e-6);
        largestM = Math.max(largestM, movedM);
      }
      before = ends;
      vehicleBefore = vehicle;
    }
    // And they do move: as fast as the vehicle in orbit, some 7 km/s.
    expect(largestM).toBeGreaterThan(STEP_SECONDS * 6000);
  });

  test("a trajectory of less than a quarter turn is drawn whole at every moment, and a longer one's ascent until the vehicle is a quarter turn on", () => {
    const boosterLines = DRAWING.lines.filter((line) =>
      line.vehicles.includes(0),
    );
    const shipOnlyAscent = DRAWING.lines.filter(
      (line) =>
        !line.vehicles.includes(0) &&
        (line.vertexSeconds.at(-1) ?? 0) <= INSERTION_SECONDS,
    );
    expect(boosterLines.length).toBeGreaterThan(2);
    expect(shipOnlyAscent.length).toBeGreaterThan(0);
    const whole = (at: MissionDrawingAt, line: DrawnLine) => {
      const index = DRAWING.lines.indexOf(line);
      return (
        at.drawnFromVertices[index] === 0 &&
        at.drawnToVertices[index] === line.vertexSeconds.length - 1
      );
    };

    // The booster goes straight up and comes straight down: on the pad, at
    // its apogee, at its landing and an hour and a half after it, the
    // whole of its trajectory is drawn, the climb it shared with the ship
    // included.
    for (const seconds of [undefined, -60, 0, 200, 400, 6000]) {
      const at = missionDrawingAt(DRAWING, seconds);
      expect(boosterLines.every((line) => whole(at, line))).toBe(true);
    }
    // The ship's own climb to orbit is drawn whole from the pad until the
    // ship is a quarter of the way round Earth, some 1600 s after liftoff,
    // and not at all a little after.
    for (const seconds of [0, 150, 1200]) {
      const at = missionDrawingAt(DRAWING, seconds);
      expect(shipOnlyAscent.every((line) => whole(at, line))).toBe(true);
    }
    const wellOn = missionDrawingAt(DRAWING, 2400);
    for (const line of shipOnlyAscent) {
      const index = DRAWING.lines.indexOf(line);
      expect(wellOn.drawnToVertices[index]).toBe(
        wellOn.drawnFromVertices[index],
      );
    }
  });

  test("three vehicles that separate at two different times share a marker and a line until each separates, each marker where the library puts it", () => {
    // A capsule rides the ship until 980 s, and then drifts outward.
    const capsuleSeparationSeconds = 980;
    const capsule: Trajectory = {
      vehicleId: "capsule",
      phases: SHIP.phases.map((phase) => ({
        ...phase,
        points: phase.points.map((point) => {
          const drift = point.missionClockSeconds - capsuleSeparationSeconds;
          if (drift <= 0) return point;
          const scale = 1 + drift * 1e-5;
          const [x, y, z] = point.positionM;
          return { ...point, positionM: [x * scale, y * scale, z * scale] };
        }),
      })),
    };
    const drawing = planMissionDrawing({
      events: [],
      trajectories: [BOOSTER, SHIP, capsule],
    });
    const groups = (seconds: number) =>
      missionDrawingAt(drawing, seconds).markers.map(
        ({ vehicleIds }) => vehicleIds,
      );
    expect(groups(50)).toEqual([["booster", "ship", "capsule"]]);
    expect(groups(150)).toEqual([["booster"], ["ship", "capsule"]]);
    expect(groups(500)).toEqual([["booster"], ["ship", "capsule"]]);
    expect(groups(2000)).toEqual([["booster"], ["ship"], ["capsule"]]);
    // Each marker is exactly where the library puts its first vehicle.
    for (const seconds of [50, 150]) {
      const [first, second] = missionDrawingAt(drawing, seconds).markers;
      expect(first?.earthFixedPositionM, `${String(seconds)} s`).toEqual(
        sampled(BOOSTER, seconds),
      );
      if (seconds === 150) {
        expect(second?.earthFixedPositionM).toEqual(sampled(SHIP, seconds));
      }
    }

    for (const seconds of [50, 150, 500, 975, 1000, 2000, 5000]) {
      const at = missionDrawingAt(drawing, seconds);
      const moving = at.markers.filter(
        ({ vehicleIds }) => !(vehicleIds[0] === "booster" && seconds > 400),
      );
      // Each stretch is drawn once: one partly flown line for each marker
      // that moves, ending at the marker.
      const ends = flownEnds(drawing, at);
      expect(ends).toHaveLength(moving.length);
      for (const marker of moving) {
        const offM = Math.min(
          ...ends.map((end) => distanceM(end, marker.earthFixedPositionM)),
        );
        expect(offM).toBeLessThan(LINE_TOLERANCE_M);
      }
    }
  });

  test("outside its span a vehicle stands at its first point before, and stays at its last point after only if that is at rest on the ground; with no mission-clock time there are no markers, nothing is flown, and each trajectory is drawn from its start", () => {
    const before = missionDrawingAt(DRAWING, -3600);
    expect(before.markers).toHaveLength(1);
    expect(before.markers[0]?.vehicleIds).toEqual(["booster", "ship"]);
    expect(before.markers[0]?.earthFixedPositionM).toEqual(sampled(BOOSTER, 0));
    expect(before.flownVertices.every((flown) => flown === 0)).toBe(true);

    // The booster has landed on the pad; the ship's trajectory ends in orbit.
    const after = missionDrawingAt(DRAWING, ORBIT_END_SECONDS + 1);
    expect(after.markers.map((marker) => marker.vehicleIds)).toEqual([
      ["booster"],
    ]);
    expect(after.markers[0]?.earthFixedPositionM).toEqual(
      sampled(BOOSTER, 400),
    );
    expect(
      after.flownVertices.every(
        (flown, index) =>
          flown === (DRAWING.lines[index]?.vertexSeconds.length ?? 0) - 1,
      ),
    ).toBe(true);

    // With no mission-clock time, or one that is not a number.
    for (const seconds of [undefined, Number.NaN]) {
      const at = missionDrawingAt(DRAWING, seconds);
      expect(at.markers, String(seconds)).toEqual([]);
      expect(
        at.flownVertices.every((flown) => flown === 0),
        String(seconds),
      ).toBe(true);
      const stretches = drawnStretches(DRAWING, at);
      expect(
        Math.min(...stretches.map(([from]) => from)),
        String(seconds),
      ).toBe(0);
      // The ship's way ahead stops three quarters of a turn on, short of
      // its orbit's end.
      const reach = Math.max(...stretches.map(([, to]) => to));
      expect(reach, String(seconds)).toBeGreaterThan(INSERTION_SECONDS);
      expect(reach, String(seconds)).toBeLessThan(ORBIT_END_SECONDS);
    }
  });

  test("a vehicle reported lost has no marker from its loss on, even where its trajectory ends at rest, and its line is flown to its end", () => {
    // The booster's trajectory ends at rest on the pad at 400 s, as a
    // corrected one ends at the sea's surface; it is reported lost there.
    const drawing = planMissionDrawing(
      { events: [], trajectories: [BOOSTER, SHIP] },
      [
        {
          vehicleId: "booster",
          missionClockSeconds: 400,
          reportedBy: "hand-correction",
        },
      ],
    );
    const groups = (seconds: number) =>
      missionDrawingAt(drawing, seconds).markers.map(
        ({ vehicleIds }) => vehicleIds,
      );
    expect(groups(399)).toEqual([["booster"], ["ship"]]);
    expect(groups(400)).toEqual([["ship"]]);
    const after = missionDrawingAt(drawing, ORBIT_END_SECONDS + 1);
    expect(after.markers).toEqual([]);
    expect(
      after.flownVertices.every(
        (flown, index) =>
          flown === (drawing.lines[index]?.vertexSeconds.length ?? 0) - 1,
      ),
    ).toBe(true);
  });

  test("the flown part of a line ends at the vehicle's marker, in an Earth-fixed phase and in an inertial one", () => {
    for (const seconds of [33, 123.4, 250, 399, 1234.5, 5000, 6100]) {
      const at = missionDrawingAt(DRAWING, seconds);
      const moving = at.markers.filter(
        ({ vehicleIds }) => !(vehicleIds[0] === "booster" && seconds > 400),
      );
      const ends = flownEnds(DRAWING, at);
      expect(ends).toHaveLength(moving.length);
      for (const marker of moving) {
        const offM = Math.min(
          ...ends.map((end) => distanceM(end, marker.earthFixedPositionM)),
        );
        expect(offM).toBeLessThan(LINE_TOLERANCE_M);
      }
    }
  });

  test("a place on a line is given as the share of the line's length before it, however unevenly its vertices are spaced", () => {
    for (const line of DRAWING.lines) {
      const vertices = line.vertexSeconds.length;
      // The length of the straight lines from the first vertex to a place.
      const lengthToM = (place: number) => {
        let lengthM = 0;
        for (let vertex = 0; vertex + 1 <= place; vertex += 1) {
          lengthM += distanceM(
            drawnVertex(line, vertex),
            drawnVertex(line, vertex + 1),
          );
        }
        const whole = Math.floor(place);
        return (
          lengthM +
          distanceM(drawnVertex(line, whole), drawnVertex(line, place))
        );
      };
      expect(line.lengthM).toBeCloseTo(lengthToM(vertices - 1), 6);
      for (const place of [0, 0.25, 1, (vertices - 1) / 3, vertices - 1]) {
        expect(lengthShareAt(line, place)).toBeCloseTo(
          lengthToM(place) / line.lengthM,
          9,
        );
      }
    }
  });

  test("lines and markers carry the labels of their positions, and vehicles known in different ways are drawn apart even before they separate", () => {
    const roughly: PositionLabel = { kind: "Predicted", approximate: true };
    const landing = BOOSTER.phases[2];
    if (landing === undefined) throw new Error("no landing phase");
    const drawing = planMissionDrawing({
      events: [],
      trajectories: [
        // The booster's landing point is only roughly known.
        {
          ...BOOSTER,
          phases: [
            ...BOOSTER.phases.slice(0, 2),
            {
              ...landing,
              points: landing.points.map((point, index) =>
                index === landing.points.length - 1
                  ? { ...point, label: roughly }
                  : point,
              ),
            },
          ],
        },
        // The ship is Tracked while it rides the Predicted booster, and in
        // orbit.
        ship({ stack: TRACKED, orbit: TRACKED }),
      ],
    });

    const labels = new Set(
      drawing.lines.map(
        ({ label }) =>
          `${label.kind}${label.approximate ? " approximate" : ""}`,
      ),
    );
    expect(labels).toEqual(
      new Set(["Predicted", "Predicted approximate", "Tracked"]),
    );
    // Only the last ten seconds before the landing point are approximate.
    const approximate = drawing.lines.filter((line) => line.label.approximate);
    expect(approximate).toHaveLength(1);
    expect(approximate[0]?.vertexSeconds[0]).toBe(390);
    expect(approximate[0]?.vertexSeconds.at(-1)).toBe(400);

    // On the pad and in the climb the two are in one place but known in
    // different ways, so each has its own marker and its own line.
    for (const seconds of [-60, 50]) {
      const at = missionDrawingAt(drawing, seconds);
      expect(
        at.markers.map(({ vehicleIds, label }) => [vehicleIds, label]),
      ).toEqual([
        [["booster"], PREDICTED],
        [["ship"], TRACKED],
      ]);
      if (seconds > 0) expect(flownEnds(drawing, at)).toHaveLength(2);
    }
    expect(
      missionDrawingAt(drawing, 1000).markers.map(({ label }) => label),
    ).toEqual([roughly, TRACKED]);

    // Tracked both, but last measured at different moments: still apart.
    const measuredApart = missionDrawingAt(
      planMissionDrawing({
        events: [],
        trajectories: [
          ship({ stack: TRACKED }),
          {
            ...ship({
              stack: { ...TRACKED, lastMeasurementMs: 1_800_000_001_000 },
            }),
            vehicleId: "capsule",
          },
        ],
      }),
      50,
    );
    expect(measuredApart.markers.map(({ vehicleIds }) => vehicleIds)).toEqual([
      ["ship"],
      ["capsule"],
    ]);
  });

  test("in a preview nothing after the live moment is flown, and each vehicle is marked at the live moment too", () => {
    // Live is at 2000 s, in orbit; the viewer looks ahead to 4000 s.
    const preview = missionDrawingAt(DRAWING, 4000, 2000);
    expect(preview.preview).toBe(true);
    const ofShip = (markers: readonly Marker[]) =>
      markers.find(({ vehicleIds }) => vehicleIds.includes("ship"))
        ?.earthFixedPositionM;
    expect(ofShip(preview.markers)).toEqual(sampled(SHIP, 4000));
    expect(ofShip(preview.liveMarkers)).toEqual(sampled(SHIP, 2000));
    // The flown part ends where the ship is at the live moment, not at
    // its marker for the moment on show.
    const ends = flownEnds(DRAWING, preview);
    expect(ends).toHaveLength(1);
    expect(distanceM(ends[0] ?? [0, 0, 0], sampled(SHIP, 2000))).toBeLessThan(
      1,
    );
    // The flown part behind the live moment is drawn, and stops there.
    const behindLive = DRAWING.lines.flatMap((line, index) => {
      const from = preview.liveFromVertices[index] ?? 0;
      const to = preview.liveToVertices[index] ?? 0;
      return to > from ? [drawnVertex(line, to)] : [];
    });
    expect(
      behindLive.some((end) => distanceM(end, sampled(SHIP, 2000)) < 1),
    ).toBe(true);

    // A live moment at or after the moment on show changes nothing: the
    // drawing is a replay's, or live's.
    const replay = missionDrawingAt(DRAWING, 2000, 4000);
    expect(replay.preview).toBe(false);
    expect(replay.liveMarkers).toEqual([]);
    expect(replay.flownVertices).toEqual(
      missionDrawingAt(DRAWING, 2000).flownVertices,
    );
  });

  test("the key's fading line is for a mission with a trajectory of more than a quarter turn, which is where the part drawn can end short of the trajectory's own ends", () => {
    // A vehicle going round the equator at a lap in 5400 s, over the
    // turning Earth, for so many turns.
    const radiusM = A + 200_000;
    const rateRadPerS = (2 * Math.PI) / 5400;
    const circling = (turns: number): MissionTrajectories => ({
      events: [],
      trajectories: [
        onePhase(
          "earth-fixed",
          times(0, turns * 5400, 60).map((t) => {
            const [cos, sin] = [
              Math.cos(rateRadPerS * t),
              Math.sin(rateRadPerS * t),
            ];
            return {
              missionClockSeconds: t,
              positionM: [radiusM * cos, radiusM * sin, 0],
              velocityMPerS: [
                -radiusM * rateRadPerS * sin,
                radiusM * rateRadPerS * cos,
                0,
              ],
            };
          }),
        ),
      ],
    });

    // A fifth of a turn fades near its ends but is always drawn to them:
    // more than the eighth drawn at full strength, less than the quarter
    // drawn behind the vehicle.
    expect(someLineFades(circling(0.2))).toBe(false);
    expect(someLineFades(circling(0.3))).toBe(true);
    expect(someLineFades({ events: [], trajectories: [BOOSTER] })).toBe(false);
    expect(someLineFades(MISSION)).toBe(true);
  });
});
