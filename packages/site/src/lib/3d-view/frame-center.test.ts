import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
  MOON_MEAN_RADIUS_M,
  sampleTrajectory,
  sunEarthL2Frame,
} from "@open-launch-tracker/flight-model";
import type {
  BodyPath,
  PositionLabel,
  Trajectory,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import {
  distancesAt,
  drawingFrameAt,
  BLEND_FROM_M,
  BLEND_TO_M,
  blendedLineAt,
  blendedPositionsAt,
  earthFixedFrameAt,
  farPathDrawnAt,
  FRAME_LINE_TOLERANCE_M,
  fromFrame,
  inFrame,
  moonCenter,
  moonReadingsAt,
  planFarPath,
  planFramePath,
  sunEarthL2Center,
  tripShareAt,
  verticesAt,
} from "#lib/3d-view/frame-center.js";

// Roman's T-zero, 2026-08-30 11:26:04 UTC.
const T_ZERO_MS = Date.UTC(2026, 7, 30, 11, 26, 4);
const TRACKED: PositionLabel = {
  kind: "Tracked",
  approximate: false,
  lastMeasurementMs: Date.UTC(2026, 10, 8),
};
const DAY = 86_400;

/**
 * A payload far out, in the inertial frame: from 1 million km from Earth
 * on the L2 side, along a slow arc, for 60 days, a point every 6 hours.
 */
function farOut(): Trajectory {
  const l2 = sunEarthL2Frame({ instantMs: T_ZERO_MS, tZeroMs: T_ZERO_MS });
  const points = Array.from({ length: 241 }, (_, index) => {
    const seconds = DAY + index * 6 * 3600;
    const angle = (seconds / (180 * DAY)) * 2 * Math.PI;
    const radius = 1e9;
    const along = (axis: Vector3, size: number) =>
      axis.map((value) => value * size) as unknown as Vector3;
    const add = (a: Vector3, b: Vector3): Vector3 => [
      a[0] + b[0],
      a[1] + b[1],
      a[2] + b[2],
    ];
    const rate = (2 * Math.PI) / (180 * DAY);
    return {
      missionClockSeconds: seconds,
      positionM: add(
        along(l2.xAxis, radius * Math.cos(angle)),
        along(l2.yAxis, radius * Math.sin(angle)),
      ),
      velocityMPerS: add(
        along(l2.xAxis, -radius * rate * Math.sin(angle)),
        along(l2.yAxis, radius * rate * Math.cos(angle)),
      ),
      label: TRACKED,
    };
  });
  return {
    vehicleId: "payload",
    phases: [{ name: "coast", frame: "earth-centered-inertial", points }],
  };
}

test("draw a path in the Sun-Earth rotating frame, each vertex where the payload was relative to L2 then, within the tolerance between", () => {
  const trajectory = farOut();
  const center = sunEarthL2Center(T_ZERO_MS);
  const lines = planFramePath(trajectory, center, 0);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line.label).toEqual({ kind: "Tracked", approximate: false });
    expect(line.vehicles).toEqual([0]);
    const vertices = line.vertexSeconds.length;
    for (let index = 0; index < vertices; index += 1) {
      const seconds = line.vertexSeconds[index] ?? 0;
      const vertex: Vector3 = [
        line.vertexPositionsM[3 * index] ?? 0,
        line.vertexPositionsM[3 * index + 1] ?? 0,
        line.vertexPositionsM[3 * index + 2] ?? 0,
      ];
      // Back in the Earth-fixed frame, under the frame as it stood then,
      // the vertex is the library's own sample, to the meter: 1.5 million
      // km out, the rounding of the frame's axes alone is micrometers.
      const frame = earthFixedFrameAt(center.inertialFrameAt(seconds), seconds);
      const sample = sampleTrajectory(trajectory, seconds);
      const back = fromFrame(frame, vertex);
      const there = sample?.earthFixed.positionM ?? [0, 0, 0];
      expect(
        Math.hypot(...back.map((v, i) => v - (there[i] ?? 0))),
      ).toBeLessThan(1);
      // Between two vertices the straight line stays near the curve.
      if (index + 1 < vertices) {
        const next = line.vertexSeconds[index + 1] ?? seconds;
        const middle = (seconds + next) / 2;
        const at = sampleTrajectory(trajectory, middle);
        if (at === undefined) throw new Error("no position");
        const local = inFrame(
          center.inertialFrameAt(middle),
          inertialFromEarthFixed(at.earthFixed, middle).positionM,
        );
        const chord = vertex.map(
          (value, i) =>
            (value + (line.vertexPositionsM[3 * (index + 1) + i] ?? 0)) / 2,
        );
        expect(
          Math.hypot(...local.map((v, i) => v - (chord[i] ?? 0))),
        ).toBeLessThan(FRAME_LINE_TOLERANCE_M);
      }
    }
  }
  // The flown part's reach, in vertices, by time.
  const [first] = lines;
  if (first === undefined) throw new Error("no line");
  expect(verticesAt(first, 0)).toBe(0);
  expect(verticesAt(first, 1e12)).toBe(first.vertexSeconds.length - 1);
  const halfway =
    ((first.vertexSeconds[0] ?? 0) + (first.vertexSeconds[1] ?? 0)) / 2;
  expect(verticesAt(first, halfway)).toBeCloseTo(0.5, 9);
});

test("place the L2 frame in the Earth-fixed frame as the library turns a position, and measure from L2 and from Earth's center", () => {
  const center = sunEarthL2Center(T_ZERO_MS);
  const seconds = 80 * DAY + 1234;
  const inertial = center.inertialFrameAt(seconds);
  const frame = earthFixedFrameAt(inertial, seconds);
  const { positionM } = earthFixedFromInertial(
    { positionM: inertial.originM, velocityMPerS: [0, 0, 0] },
    seconds,
  );
  expect(frame.originM[0]).toBeCloseTo(positionM[0], 3);
  expect(frame.originM[1]).toBeCloseTo(positionM[1], 3);
  expect(frame.originM[2]).toBeCloseTo(positionM[2], 3);
  // The computed point, 1.48 to 1.53 million km out.
  const l2FromEarthM = Math.hypot(...inertial.originM);
  expect(l2FromEarthM).toBeGreaterThan(1.48e9);
  expect(l2FromEarthM).toBeLessThan(1.53e9);
  // The payload of the first test, a million km from Earth.
  const distances = distancesAt(farOut(), center, 2 * DAY);
  expect(distances?.fromEarthM).toBeCloseTo(1e9, -1);
  expect(distances?.fromCenterM).toBeGreaterThan(4e8);
  expect(distancesAt(farOut(), center, 0)).toBeUndefined();
});

test("the share of a trip made, by the distance along the path, the way NASA's Where Is Webb? gives it, up to a made-up arrival", () => {
  const trajectory = farOut();
  const start = DAY;
  // A made-up arrival, for this test only: Roman's data states none.
  const arrival = 31 * DAY;
  expect(tripShareAt(trajectory, arrival, start)).toBe(0);
  expect(tripShareAt(trajectory, arrival, arrival)).toBeCloseTo(1, 12);
  // The far-out payload goes round an arc at a steady rate, so a time
  // halfway is the trip halfway.
  expect(tripShareAt(trajectory, arrival, 16 * DAY)).toBeCloseTo(0.5, 3);
  // Before the start, after the arrival, or with an arrival beyond the
  // path: none.
  expect(tripShareAt(trajectory, arrival, start - 1)).toBeUndefined();
  expect(tripShareAt(trajectory, arrival, arrival + 1)).toBeUndefined();
  expect(tripShareAt(trajectory, 200 * DAY, 10 * DAY)).toBeUndefined();
});

test("the share of a trip is by distance, not time: a payload that speeds up has made a quarter of its trip at half its time", () => {
  // Out along a straight line, a million km from Earth, the distance from
  // its start growing as the square of the time: half the time, a quarter
  // of the way.
  const start = DAY;
  const span = 30 * DAY;
  const lengthM = 4e8;
  const points = Array.from({ length: 121 }, (_, index) => {
    const s = index / 120;
    return {
      missionClockSeconds: start + s * span,
      positionM: [1e9 + lengthM * s * s, 0, 0] as Vector3,
      velocityMPerS: [(2 * lengthM * s) / span, 0, 0] as Vector3,
      label: TRACKED,
    };
  });
  const speedingUp: Trajectory = {
    vehicleId: "payload",
    phases: [{ name: "coast", frame: "earth-centered-inertial", points }],
  };
  const share = tripShareAt(speedingUp, start + span, start + span / 2);
  expect(share).toBeCloseTo(0.25, 3);
});

test("read a vehicle's distance from the Moon's center, its height above the surface and its speed relative to the Moon", () => {
  // The Moon moving steadily from T+1 day to T+2 days, and a vehicle on
  // its far side from Earth, 100 km above it at T+0, drifting away from it
  // at 1 km/s.
  const moonVelocity: Vector3 = [100, 1000, 0];
  const moonPlaceAt = (seconds: number): Vector3 => [
    3.8e8 + 100 * seconds,
    1000 * seconds,
    0,
  ];
  const moon: BodyPath = {
    bodyId: "moon",
    points: [DAY, 2 * DAY].map((seconds) => ({
      missionClockSeconds: seconds,
      positionM: moonPlaceAt(seconds),
      velocityMPerS: moonVelocity,
    })),
  };
  const above = MOON_MEAN_RADIUS_M + 100_000;
  const vehicleVelocity: Vector3 = [100, 2000, 0];
  const trajectory: Trajectory = {
    vehicleId: "orion",
    phases: [
      {
        name: "coast",
        frame: "earth-centered-inertial",
        points: [DAY, 1.5 * DAY, 2 * DAY].map((seconds) => {
          const [x, y] = moonPlaceAt(seconds);
          return {
            missionClockSeconds: seconds,
            positionM: [x + above, y + 1000 * seconds, 0],
            velocityMPerS: vehicleVelocity,
            label: TRACKED,
          };
        }),
      },
    ],
  };
  const readings = moonReadingsAt(trajectory, moon, 1.5 * DAY);
  // The vehicle has drifted 1000 m/s × 1.5 days along y from the Moon.
  const apart = Math.hypot(above, 1000 * 1.5 * DAY);
  expect(readings?.fromCenterM).toBeCloseTo(apart, 0);
  expect(readings?.aboveSurfaceM).toBeCloseTo(apart - MOON_MEAN_RADIUS_M, 0);
  expect(readings?.speedMPerS).toBeCloseTo(1000, 3);
  // Nothing outside the Moon's path.
  expect(moonReadingsAt(trajectory, moon, 2.5 * DAY)).toBeUndefined();
});

test.each([
  ["before the flyby", 1],
  ["at the flyby", 2],
  ["after the flyby", 3],
] as const)(
  "in the Moon view, %s, a path is drawn relative to Earth and the vehicle's marker is within 5 m of its line",
  (_, momentDays) => {
    // The Moon going round Earth over four days, and a vehicle on a curved
    // path past it, a point every 2.4 hours.
    const orbitRate = (2 * Math.PI) / (27.32 * DAY);
    const moonAt = (seconds: number): Vector3 => [
      3.84e8 * Math.cos(orbitRate * seconds),
      3.84e8 * Math.sin(orbitRate * seconds),
      0,
    ];
    const moon: BodyPath = {
      bodyId: "moon",
      points: Array.from({ length: 17 }, (_, index) => {
        const seconds = (index / 4) * DAY;
        return {
          missionClockSeconds: seconds,
          positionM: moonAt(seconds),
          velocityMPerS: [
            -3.84e8 * orbitRate * Math.sin(orbitRate * seconds),
            3.84e8 * orbitRate * Math.cos(orbitRate * seconds),
            0,
          ],
        };
      }),
    };
    const turnRate = (2 * Math.PI) / (12 * DAY);
    const vehicleAt = (seconds: number): Vector3 => [
      3.5e8 * Math.cos(turnRate * seconds),
      3.5e8 * Math.sin(turnRate * seconds),
      2e7 * Math.sin(turnRate * seconds),
    ];
    const trajectory: Trajectory = {
      vehicleId: "orion",
      phases: [
        {
          name: "coast",
          frame: "earth-centered-inertial",
          points: Array.from({ length: 41 }, (_, index) => {
            const seconds = (index / 10) * DAY;
            return {
              missionClockSeconds: seconds,
              positionM: vehicleAt(seconds),
              velocityMPerS: [
                -3.5e8 * turnRate * Math.sin(turnRate * seconds),
                3.5e8 * turnRate * Math.cos(turnRate * seconds),
                2e7 * turnRate * Math.cos(turnRate * seconds),
              ],
              label: TRACKED,
            };
          }),
        },
      ],
    };
    const center = moonCenter(moon, T_ZERO_MS);
    const moment = momentDays * DAY;
    // Every point is drawn where the vehicle was relative to Earth,
    // whatever the moment on show.
    const drawn = fromFrame(
      drawingFrameAt(center, moment),
      inFrame(drawingFrameAt(center, 0.5 * DAY), vehicleAt(0.5 * DAY)),
    );
    expect(
      Math.hypot(
        ...vehicleAt(0.5 * DAY).map(
          (value, axis) => value - (drawn[axis] ?? 0),
        ),
      ),
    ).toBeLessThan(1e-3);
    // The marker, at the vehicle's place, is within 5 m of the planned line.
    const local = inFrame(drawingFrameAt(center, moment), vehicleAt(moment));
    const lines = planFramePath(trajectory, center, 0);
    const line = lines.find(
      ({ vertexSeconds }) =>
        (vertexSeconds[0] ?? 0) <= moment &&
        moment <= (vertexSeconds.at(-1) ?? 0),
    );
    if (line === undefined) throw new Error("no line spans the moment");
    const index = Math.min(
      Math.floor(verticesAt(line, moment)),
      line.vertexSeconds.length - 2,
    );
    const vertex = (at: number): Vector3 => [
      line.vertexPositionsM[3 * at] ?? 0,
      line.vertexPositionsM[3 * at + 1] ?? 0,
      line.vertexPositionsM[3 * at + 2] ?? 0,
    ];
    const [from, to] = [vertex(index), vertex(index + 1)];
    const along = to.map((value, axis) => value - (from[axis] ?? 0));
    const share = Math.min(
      Math.max(
        local.reduce(
          (sum, value, axis) =>
            sum + (value - (from[axis] ?? 0)) * (along[axis] ?? 0),
          0,
        ) / along.reduce((sum, value) => sum + value ** 2, 0),
        0,
      ),
      1,
    );
    const offLineM = Math.hypot(
      ...local.map(
        (value, axis) => value - (from[axis] ?? 0) - share * (along[axis] ?? 0),
      ),
    );
    expect(center.toleranceM).toBe(5);
    expect(offLineM).toBeLessThan(5);
  },
);

test.each([
  { direction: "outbound", share: 0.25, laterDays: 0 },
  { direction: "outbound", share: 0.25, laterDays: 0.5 },
  { direction: "outbound", share: 0.25, laterDays: 3 },
  { direction: "inbound", share: 0.75, laterDays: 0 },
  { direction: "inbound", share: 0.75, laterDays: 0.5 },
  { direction: "inbound", share: 0.75, laterDays: 3 },
] as const)(
  "with Earth as the center, crossing 100,000 km $direction moves no flown point, the line has no seam and the marker stays on it, and $laterDays days later the band is drawn at its own distance",
  ({ share, laterDays }) => {
    // A coast out to 400,000 km and back over eight days, a point an hour,
    // turning slowly among the stars.
    const span = 8 * DAY;
    const placeAt = (seconds: number): Vector3 => {
      const radius = 7e6 + 4e8 * Math.sin((Math.PI * seconds) / span);
      const angle = (0.4 * seconds) / span;
      return [radius * Math.cos(angle), radius * Math.sin(angle), 0.1 * radius];
    };
    const velocityAt = (seconds: number): Vector3 => {
      const [a, b] = [placeAt(seconds - 1), placeAt(seconds + 1)];
      return [0, 1, 2].map((axis) => ((b[axis] ?? 0) - (a[axis] ?? 0)) / 2) as [
        number,
        number,
        number,
      ];
    };
    const trajectory: Trajectory = {
      vehicleId: "orion",
      phases: [
        {
          name: "coast",
          frame: "earth-centered-inertial",
          points: Array.from({ length: 8 * 24 + 1 }, (_, index) => ({
            missionClockSeconds: index * 3600,
            positionM: placeAt(index * 3600),
            velocityMPerS: velocityAt(index * 3600),
            label: TRACKED,
          })),
        },
      ],
    };
    // The crossing, outbound in the first half, back in the second.
    let [low, high] = share < 0.5 ? [0, span / 2] : [span / 2, span];
    const outward = share < 0.5;
    for (let step = 0; step < 60; step += 1) {
      const middle = (low + high) / 2;
      const beyond = Math.hypot(...placeAt(middle)) > 1e8;
      if (beyond === outward) high = middle;
      else low = middle;
    }
    const crossing = (low + high) / 2;
    const [before, after] = [crossing - 60, crossing + 60];
    const path = planFarPath(trajectory);
    const drawnBefore = farPathDrawnAt(path, before);
    const drawnAfter = farPathDrawnAt(path, after);

    // Every point flown before the crossing moves only as the stars do
    // over Earth in those two minutes: not at all over the turning Earth,
    // a few hundred meters at most among the stars.
    let flown = 0;
    drawnBefore.forEach(({ seconds, positionsM }, piece) => {
      const later = drawnAfter[piece]?.positionsM ?? new Float64Array();
      seconds.forEach((at, index) => {
        if (at > before) return;
        flown += 1;
        const was: Vector3 = [0, 1, 2].map(
          (axis) => positionsM[3 * index + axis] ?? 0,
        ) as unknown as Vector3;
        const is: Vector3 = [0, 1, 2].map(
          (axis) => later[3 * index + axis] ?? 0,
        ) as unknown as Vector3;
        const movedM = Math.hypot(...was.map((v, axis) => v - (is[axis] ?? 0)));
        const skyM = Math.hypot(...was) * 7.2921159e-5 * (after - before);
        expect(movedM).toBeLessThan(skyM + 1e-3);
      });
    });
    expect(flown).toBeGreaterThan(30);

    // Later, half a turn of Earth on as on Artemis I at T+21:29:48, when
    // the two frames face opposite ways, or days on: every point of the
    // band is drawn at its own distance from Earth, vertices and the points
    // put between them alike, so the line never passes through the globe
    // nor winds round it, and a second on each has moved only a little.
    const later = after + laterDays * DAY;
    for (const blended of path.between) {
      const drawn = blendedPositionsAt(blended, later);
      const aSecondOn = blendedPositionsAt(blended, later + 1);
      blended.weights.forEach((_weight, index) => {
        const fixed = [0, 1, 2].map(
          (axis) => blended.earthFixedPositionsM[3 * index + axis] ?? 0,
        );
        const at = [0, 1, 2].map((axis) => drawn[3 * index + axis] ?? 0);
        const next = [0, 1, 2].map((axis) => aSecondOn[3 * index + axis] ?? 0);
        expect(Math.abs(Math.hypot(...at) - Math.hypot(...fixed))).toBeLessThan(
          1e-3,
        );
        expect(
          Math.hypot(...at.map((value, axis) => value - (next[axis] ?? 0))),
        ).toBeLessThan(1e-3 * Math.hypot(...fixed));
      });
      const line = blendedLineAt(blended, later);
      let sweptRad = 0;
      for (let index = 1; index < line.vertexSeconds.length; index += 1) {
        const azimuth = (at: number) =>
          Math.atan2(
            line.vertexPositionsM[3 * at + 1] ?? 0,
            line.vertexPositionsM[3 * at] ?? 0,
          );
        const step = azimuth(index) - azimuth(index - 1);
        sweptRad += Math.abs(Math.atan2(Math.sin(step), Math.cos(step)));
      }
      expect(sweptRad).toBeLessThan(2 * Math.PI);
      for (let index = 0; index < line.vertexSeconds.length; index += 1) {
        const radiusM = Math.hypot(
          ...[0, 1, 2].map(
            (axis) => line.vertexPositionsM[3 * index + axis] ?? 0,
          ),
        );
        expect(radiusM).toBeGreaterThan(0.999 * BLEND_FROM_M);
        expect(radiusM).toBeLessThan(1.001 * BLEND_TO_M);
      }
    }

    // Drawn as a whole, the band turns gently at every point, where the
    // two frames face opposite ways as much as elsewhere: no tight hook
    // near its edges, where the blend levels off.
    const band = path.between
      .map((blended) => blendedLineAt(blended, later))
      .sort((a, b) => (a.vertexSeconds[0] ?? 0) - (b.vertexSeconds[0] ?? 0));
    // Each crossing's pieces, end to end: a piece goes on where the one
    // before it ended.
    const crossings: number[][][] = [];
    let endsAt = Number.NaN;
    for (const line of band) {
      const run =
        line.vertexSeconds[0] === endsAt ? crossings.at(-1) : undefined;
      const points = run ?? [];
      if (run === undefined) crossings.push(points);
      const first = run === undefined ? 0 : 1;
      for (let index = first; index < line.vertexSeconds.length; index += 1) {
        points.push(
          [0, 1, 2].map((axis) => line.vertexPositionsM[3 * index + axis] ?? 0),
        );
      }
      endsAt = line.vertexSeconds.at(-1) ?? Number.NaN;
    }
    expect(crossings).toHaveLength(2);
    let sharpestRad = 0;
    for (const drawn of crossings)
      for (let index = 1; index + 1 < drawn.length; index += 1) {
        const [a, b, c] = [drawn[index - 1], drawn[index], drawn[index + 1]];
        if (a === undefined || b === undefined || c === undefined) continue;
        const into = b.map((value, axis) => value - (a[axis] ?? 0));
        const out = c.map((value, axis) => value - (b[axis] ?? 0));
        const cos =
          into.reduce((sum, value, axis) => sum + value * (out[axis] ?? 0), 0) /
          (Math.hypot(...into) * Math.hypot(...out));
        if (Number.isFinite(cos)) {
          sharpestRad = Math.max(
            sharpestRad,
            Math.acos(Math.min(1, Math.max(-1, cos))),
          );
        }
      }
    expect(sharpestRad).toBeLessThan((2 * Math.PI) / 180);

    // The pieces meet end to end, as drawn now and days later, when the
    // stars have turned far from the ground: the line has no seam.
    for (const moment of [after, later]) {
      const pieces = farPathDrawnAt(path, moment)
        .map(({ seconds, positionsM }) => ({ seconds, positionsM }))
        .sort((a, b) => (a.seconds[0] ?? 0) - (b.seconds[0] ?? 0));
      pieces.slice(1).forEach((piece, index) => {
        const last = pieces[index];
        if (last === undefined) throw new Error("no piece");
        const end = last.seconds.length - 1;
        expect(piece.seconds[0]).toBe(last.seconds[end]);
        const gapM = Math.hypot(
          ...[0, 1, 2].map(
            (axis) =>
              (piece.positionsM[axis] ?? 0) -
              (last.positionsM[3 * end + axis] ?? 0),
          ),
        );
        expect(gapM).toBeLessThan(1e-3);
      });
    }

    // The marker, at the vehicle's place over the turning Earth, is on
    // the line drawn, on either side of the crossing.
    for (const moment of [before, after]) {
      const marker = earthFixedFromInertial(
        { positionM: placeAt(moment), velocityMPerS: velocityAt(moment) },
        moment,
      ).positionM;
      const piece = farPathDrawnAt(path, moment).find(
        ({ seconds }) =>
          (seconds[0] ?? 0) <= moment && moment <= (seconds.at(-1) ?? 0),
      );
      if (piece === undefined) throw new Error("no piece spans the moment");
      const index = Math.min(
        Math.floor(verticesAt({ vertexSeconds: piece.seconds }, moment)),
        piece.seconds.length - 2,
      );
      const vertex = (at: number) =>
        [0, 1, 2].map((axis) => piece.positionsM[3 * at + axis] ?? 0);
      const [from, to] = [vertex(index), vertex(index + 1)];
      const along = to.map((value, axis) => value - (from[axis] ?? 0));
      const t = Math.min(
        Math.max(
          marker.reduce(
            (sum, value, axis) =>
              sum + (value - (from[axis] ?? 0)) * (along[axis] ?? 0),
            0,
          ) / along.reduce((sum, value) => sum + value ** 2, 0),
          0,
        ),
        1,
      );
      const offLineM = Math.hypot(
        ...marker.map(
          (value, axis) => value - (from[axis] ?? 0) - t * (along[axis] ?? 0),
        ),
      );
      expect(offLineM).toBeLessThan(5);
    }
  },
);
