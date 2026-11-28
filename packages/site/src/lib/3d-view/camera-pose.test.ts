// Where the camera is and which way it looks for a view center, checked
// against the flight-model library's own positions and geodesy. CesiumJS
// takes no part.
import {
  geodeticFromEarthFixed,
  sampleTrajectory,
  WGS84_SEMI_MAJOR_AXIS_M as A,
} from "@open-launch-tracker/flight-model";
import type {
  Trajectory,
  TrajectorySample,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import {
  arrivalOffset,
  bearingOfTravelRad,
  centeredPose,
  centerNearEarth,
  DEFAULT_FACING,
  EARTH_FRAME,
  facingOf,
  horizonFrameAt,
  l2Arrival,
  L2_LIMITS,
  lowestElevationRad,
  middleOfFreePart,
  moonArrival,
  moonArrivalBearingRad,
  planMove,
  poseAlongMove,
  seenBy,
  STRAIGHT_AHEAD,
  VEHICLE_LIMITS,
  vehicleLimits,
  wholeEarthFit,
  wholeEarthPose,
  wholeEarthRangeM,
} from "#lib/3d-view/camera-pose.js";
import type {
  CameraPose,
  InCamera,
  MoveEnd,
  ViewOffset,
  Viewport,
} from "#lib/3d-view/camera-pose.js";
import {
  BOOSTER,
  LANDING_SECONDS,
  SHIP,
  TURN_ROUND_SECONDS,
} from "#lib/mission/view-center-mission.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";
import {
  earthFixedFrameAt,
  sunEarthL2Center,
} from "#lib/3d-view/frame-center.js";

const DEG = Math.PI / 180;
const FIELD_OF_VIEW = 60 * DEG;
/** A wide screen, with the page's panel and the replay controls over it. */
const WIDE: Viewport = {
  width: 1440,
  height: 900,
  free: { left: 0, top: 0, right: 1088, bottom: 676 },
};
/** A phone, where nothing covers the globe. */
const PHONE: Viewport = {
  width: 390,
  height: 338,
  free: { left: 0, top: 0, right: 390, bottom: 338 },
};

function at(trajectory: Trajectory, seconds: number): TrajectorySample {
  const sample = sampleTrajectory(trajectory, seconds);
  if (sample === undefined) throw new Error("outside the trajectory");
  return sample;
}

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vector3, b: Vector3): Vector3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const size = (a: Vector3) => Math.hypot(...a);
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vector3): Vector3 => [
  a[0] / size(a),
  a[1] / size(a),
  a[2] / size(a),
];
const angleBetween = (a: Vector3, b: Vector3) =>
  Math.acos(Math.min(1, Math.max(-1, dot(a, b) / size(a) / size(b))));

/** Whether a point is in a camera's view of a canvas, and not behind Earth. */
function inView(pose: CameraPose, pointM: Vector3, viewport: Viewport) {
  const [right, up, forward] = seenBy(pose, pointM);
  if (forward <= 0) return false;
  const focal =
    Math.max(viewport.width, viewport.height) / 2 / Math.tan(FIELD_OF_VIEW / 2);
  const onCanvas =
    Math.abs((right / forward) * focal) <= viewport.width / 2 &&
    Math.abs((up / forward) * focal) <= viewport.height / 2;
  return onCanvas && !behindEarth(pose.positionM, pointM);
}

/** Whether the line from a camera to a point passes through Earth. */
function behindEarth(cameraM: Vector3, pointM: Vector3): boolean {
  for (let step = 1; step < 200; step += 1) {
    const share = step / 200;
    const between: Vector3 = [
      cameraM[0] + (pointM[0] - cameraM[0]) * share,
      cameraM[1] + (pointM[1] - cameraM[1]) * share,
      cameraM[2] + (pointM[2] - cameraM[2]) * share,
    ];
    if (geodeticFromEarthFixed(between).altitudeM < 0) return true;
  }
  return false;
}

const SOUTH_AND_ABOVE: ViewOffset = {
  bearingRad: 180 * DEG,
  elevationRad: 12 * DEG,
  distanceM: 25_000,
};

describe("the camera's target and reference directions", () => {
  test("the target is the vehicle's position, and up is its local vertical, in every kind of phase", () => {
    // An Earth-fixed ascent, a boostback, an Earth-fixed climb to orbit and
    // an inertial orbit.
    const samples = [
      at(BOOSTER, 50),
      at(BOOSTER, 300),
      at(SHIP, 150),
      at(SHIP, 3000),
    ];
    for (const sample of samples) {
      const { positionM } = sample.earthFixed;
      const frame = horizonFrameAt(positionM);
      expect(frame.originM).toEqual(positionM);
      const [east, north, up] = frame.axes;
      // Over the equator: up is away from Earth's center, north is the
      // pole, and east is the way Earth turns.
      expect(angleBetween(up, positionM)).toBeLessThan(1e-6);
      expect(angleBetween(north, [0, 0, 1])).toBeLessThan(1e-6);
      expect(angleBetween(east, cross([0, 0, 1], positionM))).toBeLessThan(
        1e-6,
      );
    }
  });

  test("the view stays level and steady as a vehicle turns round and lands", () => {
    let last: CameraPose | undefined;
    for (let seconds = 0; seconds <= LANDING_SECONDS; seconds += 1) {
      const { positionM } = at(BOOSTER, seconds).earthFixed;
      const frame = horizonFrameAt(positionM);
      const pose = centeredPose(frame, SOUTH_AND_ABOVE, STRAIGHT_AHEAD);
      // The vehicle is in the middle of the view, the horizon is level, and
      // the top of the view is the vehicle's up.
      expect(seenBy(pose, positionM)[2]).toBeCloseTo(1, 12);
      expect(dot(cross(pose.direction, pose.up), frame.axes[2])).toBeCloseTo(
        0,
        12,
      );
      expect(dot(pose.up, frame.axes[2])).toBeGreaterThan(0.9);
      // From one second to the next the view turns by no more than the
      // vehicle has moved round Earth: a hundredth of a degree here, with
      // nothing special where it turns round, at 250 s.
      if (last !== undefined) {
        expect(angleBetween(last.up, pose.up)).toBeLessThan(0.01 * DEG);
        expect(angleBetween(last.direction, pose.direction)).toBeLessThan(
          0.01 * DEG,
        );
      }
      last = pose;
    }
    expect(TURN_ROUND_SECONDS).toBeLessThan(LANDING_SECONDS);
  });

  test("a vehicle is seen where the interface leaves room, with the horizon level", () => {
    const seenAt = middleOfFreePart(WIDE, FIELD_OF_VIEW);
    // The middle of the free part is left of the canvas's middle and above it.
    expect(seenAt[0]).toBeLessThan(0);
    expect(seenAt[1]).toBeGreaterThan(0);
    expect(
      angleBetween(middleOfFreePart(PHONE, FIELD_OF_VIEW), STRAIGHT_AHEAD),
    ).toBeLessThan(1e-7);
    const { positionM } = at(SHIP, 3000).earthFixed;
    const frame = horizonFrameAt(positionM);
    const look = (bearing: number, elevation: number) =>
      centeredPose(
        frame,
        {
          bearingRad: bearing * DEG,
          elevationRad: elevation * DEG,
          distanceM: 800_000,
        },
        seenAt,
      );
    for (const bearing of [0, 75, 180, 290]) {
      // From below the vehicle to the highest the camera goes above it.
      for (const elevation of [-10, 0, 12, 60, 80]) {
        const pose = look(bearing, elevation);
        const seen = seenBy(pose, positionM);
        // As high in the view as asked, always; and as far to the side,
        // until the camera looks down more steeply than 60°: from there
        // the vehicle is held less far to the side, on the way to the
        // middle when straight below.
        expect(seen[1] / seen[2]).toBeCloseTo(seenAt[1] / seenAt[2], 9);
        if (elevation <= 60) {
          expect(seen[0]).toBeCloseTo(seenAt[0], 9);
        } else {
          expect(seen[0]).toBeLessThan(0);
          expect(seen[0]).toBeGreaterThan(seenAt[0] / 2);
        }
        expect(dot(cross(pose.direction, pose.up), frame.axes[2])).toBeCloseTo(
          0,
          9,
        );
        expect(dot(pose.up, frame.axes[2])).toBeGreaterThan(0);
        expect(dot(pose.direction, pose.up)).toBeCloseTo(0, 9);
      }
    }
  });
});

describe("how near and how low the camera goes", () => {
  test("never under the ground beside a vehicle on its pad, below a ship in orbit from close by, and no lower than Earth's edge from far off", () => {
    const pad = centerNearEarth(at(BOOSTER, 0));
    for (const distanceM of [500, 5000, 25_000, 400_000, 6e7]) {
      const where = `on the pad, from ${String(distanceM)} m`;
      const lowest = lowestElevationRad(pad, distanceM);
      const { positionM } = centeredPose(
        horizonFrameAt(at(BOOSTER, 0).earthFixed.positionM),
        { bearingRad: 1, elevationRad: lowest, distanceM },
        STRAIGHT_AHEAD,
      );
      expect(
        geodeticFromEarthFixed(positionM).altitudeM,
        where,
      ).toBeGreaterThan(19);
      // And never below the pad's own horizon, from where the ground would
      // lie between.
      expect(lowest, where).toBeGreaterThanOrEqual(0);
    }

    const sample = at(SHIP, 3000);
    const ship = centerNearEarth(sample);
    const frame = horizonFrameAt(sample.earthFixed.positionM);
    // Nearer the ship than the ground is: anywhere, straight below included.
    expect(lowestElevationRad(ship, 100_000), "in orbit, from close by").toBe(
      -90 * DEG,
    );
    // From far off the ship is still in sight at the lowest the camera goes.
    for (const distanceM of [1_700_000, 5e6, 6e7]) {
      const where = `in orbit, from ${String(distanceM)} m`;
      const lowest = lowestElevationRad(ship, distanceM);
      expect(lowest, where).toBeLessThan(0);
      const pose = centeredPose(
        frame,
        { bearingRad: 2, elevationRad: lowest, distanceM },
        STRAIGHT_AHEAD,
      );
      expect(
        behindEarth(pose.positionM, sample.earthFixed.positionM),
        where,
      ).toBe(false);
      expect(
        geodeticFromEarthFixed(pose.positionM).altitudeM,
        where,
      ).toBeGreaterThan(0);
    }
  });
});

describe("arriving at a vehicle", () => {
  const booster = planVehiclePositions(BOOSTER);
  const ship = planVehiclePositions(SHIP);

  test("it arrives where the ground round the vehicle and the horizon behind it are in view", () => {
    const seenAt = middleOfFreePart(WIDE, FIELD_OF_VIEW);
    // On its pad, 2.25 km up, at separation 100 km up, and in orbit.
    for (const sample of [
      at(BOOSTER, 0),
      at(BOOSTER, 15),
      at(BOOSTER, 100),
      at(SHIP, 3000),
    ]) {
      const { positionM } = sample.earthFixed;
      const frame = horizonFrameAt(positionM);
      const offset = arrivalOffset(sample, 90 * DEG);
      const pose = centeredPose(frame, offset, seenAt);
      expect(offset.distanceM).toBeLessThanOrEqual(VEHICLE_LIMITS.farthestM);
      // The ground beneath the vehicle, and 10 km either side of it across
      // the view, as a vehicle seen from too close would hide.
      const [east, , up] = frame.axes;
      const beneath = minus(positionM, [
        up[0] * sample.altitudeM,
        up[1] * sample.altitudeM,
        up[2] * sample.altitudeM,
      ]);
      for (const aside of [-10_000, 0, 10_000]) {
        const ground: Vector3 = [
          beneath[0] + east[0] * aside,
          beneath[1] + east[1] * aside,
          beneath[2] + east[2] * aside,
        ];
        expect(inView(pose, ground, WIDE)).toBe(true);
      }
      // The horizon straight ahead, just above it, lies across the view: the
      // camera is a little above the vehicle, not so high that the horizon
      // leaves the top of the view; and near the ground, where the camera is
      // low, it lies behind the vehicle, higher in the view.
      const cameraUp = unit(pose.positionM);
      const level = unit(
        minus(pose.direction, [
          cameraUp[0] * dot(pose.direction, cameraUp),
          cameraUp[1] * dot(pose.direction, cameraUp),
          cameraUp[2] * dot(pose.direction, cameraUp),
        ]),
      );
      const dip = Math.acos(A / size(pose.positionM)) - 0.5 * DEG;
      const horizon: Vector3 = [
        pose.positionM[0] +
          (level[0] * Math.cos(dip) - cameraUp[0] * Math.sin(dip)) * 1e8,
        pose.positionM[1] +
          (level[1] * Math.cos(dip) - cameraUp[1] * Math.sin(dip)) * 1e8,
        pose.positionM[2] +
          (level[2] * Math.cos(dip) - cameraUp[2] * Math.sin(dip)) * 1e8,
      ];
      expect(inView(pose, horizon, WIDE)).toBe(true);
      if (sample.altitudeM < 10_000) {
        expect(seenBy(pose, horizon)[1]).toBeGreaterThan(
          seenBy(pose, positionM)[1],
        );
      }
    }
    // And never farther than the camera may go from a vehicle.
    const far = { ...at(SHIP, 3000), altitudeM: 5e7 };
    expect(arrivalOffset(far, undefined).distanceM).toBe(
      VEHICLE_LIMITS.farthestM,
    );
  });

  test("it looks across the direction of travel, or where a vehicle on its pad will go, from the side nearer the south", () => {
    // Eastward, as the ship flies: from the south, looking north.
    const east = bearingOfTravelRad(ship, at(SHIP, 3000));
    expect(east).toBeCloseTo(90 * DEG, 6);
    expect(arrivalOffset(at(SHIP, 3000), east).bearingRad).toBeCloseTo(
      180 * DEG,
      6,
    );
    // Westward, as the booster comes back: still from the south.
    const west = bearingOfTravelRad(booster, at(BOOSTER, 320));
    expect(west).toBeCloseTo(-90 * DEG, 6);
    expect(
      Math.cos(arrivalOffset(at(BOOSTER, 320), west).bearingRad),
    ).toBeCloseTo(-1, 6);
    // Due north or south: from the west.
    expect(arrivalOffset(at(SHIP, 3000), 0).bearingRad).toBeCloseTo(
      270 * DEG,
      6,
    );
    // Going nowhere: from the south.
    expect(arrivalOffset(at(BOOSTER, 0), undefined).bearingRad).toBe(180 * DEG);
    // Standing on its pad, across where it will go: the booster climbs
    // straight up for 100 s and then goes east, so at liftoff it has not
    // moved, and the next minutes say where it will.
    expect(bearingOfTravelRad(booster, at(BOOSTER, 0))).toBeCloseTo(
      90 * DEG,
      6,
    );
    // At rest after landing it goes nowhere.
    expect(
      bearingOfTravelRad(booster, at(BOOSTER, LANDING_SECONDS)),
    ).toBeUndefined();
  });
});

describe("the whole Earth", () => {
  test("fits the part of the canvas the interface leaves free", () => {
    const focalOf = (viewport: Viewport) =>
      Math.max(viewport.width, viewport.height) /
      2 /
      Math.tan(FIELD_OF_VIEW / 2);
    for (const viewport of [WIDE, PHONE]) {
      const range = wholeEarthRangeM(viewport, FIELD_OF_VIEW);
      expect(range).toBeDefined();
      if (range === undefined) continue;
      const pose = wholeEarthPose(DEFAULT_FACING, range);
      // Earth's edge as the camera sees it: in the free part all round, and
      // reaching to within a quarter of the free part's shorter side of
      // its nearest edge, so that the whole Earth is not a dot.
      const focal = focalOf(viewport);
      const right = cross(pose.direction, pose.up);
      const edgeAngle = Math.asin(A / range);
      let nearest = Infinity;
      for (let step = 0; step < 72; step += 1) {
        const round = (step / 72) * 2 * Math.PI;
        const across: Vector3 = [
          right[0] * Math.cos(round) + pose.up[0] * Math.sin(round),
          right[1] * Math.cos(round) + pose.up[1] * Math.sin(round),
          right[2] * Math.cos(round) + pose.up[2] * Math.sin(round),
        ];
        const towardsEdge: Vector3 = [
          pose.direction[0] * Math.cos(edgeAngle) +
            across[0] * Math.sin(edgeAngle),
          pose.direction[1] * Math.cos(edgeAngle) +
            across[1] * Math.sin(edgeAngle),
          pose.direction[2] * Math.cos(edgeAngle) +
            across[2] * Math.sin(edgeAngle),
        ];
        const [x, y, z] = seenBy(pose, [
          pose.positionM[0] + towardsEdge[0],
          pose.positionM[1] + towardsEdge[1],
          pose.positionM[2] + towardsEdge[2],
        ]);
        const left = viewport.width / 2 + (x / z) * focal;
        const top = viewport.height / 2 - (y / z) * focal;
        const { free } = viewport;
        expect(left).toBeGreaterThanOrEqual(free.left - 1e-6);
        expect(left).toBeLessThanOrEqual(free.right + 1e-6);
        expect(top).toBeGreaterThanOrEqual(free.top - 1e-6);
        expect(top).toBeLessThanOrEqual(free.bottom + 1e-6);
        nearest = Math.min(
          nearest,
          left - free.left,
          free.right - left,
          top - free.top,
          free.bottom - top,
        );
      }
      const shorter = Math.min(
        viewport.free.right - viewport.free.left,
        viewport.free.bottom - viewport.free.top,
      );
      expect(nearest).toBeLessThan(shorter / 4);
    }
    // With no room for it, there is no such view.
    expect(
      wholeEarthRangeM(
        { ...WIDE, free: { left: 0, top: 0, right: 700, bottom: 900 } },
        FIELD_OF_VIEW,
      ),
    ).toBeUndefined();
  });

  test("is drawn around the middle of the free part where the layout puts it there", () => {
    // A phone, 390 by 844 with replay controls 136 tall, whose sheet covers
    // the canvas's end: at rest, and up, where the canvas's own middle,
    // 354 down, is under the sheet.
    const phone = (covered: number): Viewport => ({
      width: 390,
      height: 708,
      free: { left: 0, top: 0, right: 390, bottom: 708 - covered },
      earthIn: "free-part",
    });
    // And a wide screen, whose panel and replay controls leave a free part
    // whose middle is off the canvas's both sideways and upwards.
    const wide: Viewport = { ...WIDE, earthIn: "free-part" };
    for (const viewport of [phone(182), phone(370), wide]) {
      const fit = wholeEarthFit(viewport, FIELD_OF_VIEW);
      expect(fit).toBeDefined();
      if (fit === undefined) continue;
      const pose = wholeEarthPose(DEFAULT_FACING, fit.rangeM, fit.seenAt);
      // North is still up.
      expect(dot(cross(pose.direction, pose.up), [0, 0, 1])).toBeCloseTo(0, 12);
      // Earth's edge as the camera sees it, round the line to its center.
      const focal =
        Math.max(viewport.width, viewport.height) /
        2 /
        Math.tan(FIELD_OF_VIEW / 2);
      const towards = unit(minus([0, 0, 0], pose.positionM));
      const aside = unit(cross(towards, pose.up));
      const above = cross(aside, towards);
      const edgeAngle = Math.asin(A / fit.rangeM);
      const drawn = {
        left: Infinity,
        right: -Infinity,
        top: Infinity,
        bottom: -Infinity,
      };
      const edge: [left: number, top: number][] = [];
      for (let step = 0; step < 720; step += 1) {
        const round = (step / 720) * 2 * Math.PI;
        const [x, y, z] = seenBy(pose, [
          pose.positionM[0] +
            towards[0] * Math.cos(edgeAngle) +
            (aside[0] * Math.cos(round) + above[0] * Math.sin(round)) *
              Math.sin(edgeAngle),
          pose.positionM[1] +
            towards[1] * Math.cos(edgeAngle) +
            (aside[1] * Math.cos(round) + above[1] * Math.sin(round)) *
              Math.sin(edgeAngle),
          pose.positionM[2] +
            towards[2] * Math.cos(edgeAngle) +
            (aside[2] * Math.cos(round) + above[2] * Math.sin(round)) *
              Math.sin(edgeAngle),
        ]);
        const left = viewport.width / 2 + (x / z) * focal;
        const top = viewport.height / 2 - (y / z) * focal;
        edge.push([left, top]);
        drawn.left = Math.min(drawn.left, left);
        drawn.right = Math.max(drawn.right, left);
        drawn.top = Math.min(drawn.top, top);
        drawn.bottom = Math.max(drawn.bottom, top);
      }
      const { free } = viewport;
      // Its middle is the free part's, to a tenth of a CSS pixel.
      expect((drawn.left + drawn.right) / 2).toBeCloseTo(
        (free.left + free.right) / 2,
        1,
      );
      expect((drawn.top + drawn.bottom) / 2).toBeCloseTo(
        (free.top + free.bottom) / 2,
        1,
      );
      // Its longest span, which lies along the line from the canvas's
      // middle, is 76% of the free part's shorter side, and it is not much
      // less across or down.
      const shorter = Math.min(free.right - free.left, free.bottom - free.top);
      const longest = Math.max(
        ...edge.slice(0, 360).map(([left, top], step) => {
          const [oppositeLeft = left, oppositeTop = top] =
            edge[step + 360] ?? [];
          return Math.hypot(left - oppositeLeft, top - oppositeTop);
        }),
      );
      expect(longest).toBeCloseTo(0.76 * shorter, 1);
      expect(
        Math.min(drawn.right - drawn.left, drawn.bottom - drawn.top),
      ).toBeGreaterThan(0.7 * shorter);
    }
    // With the free part's middle in the canvas's, it is the fit in the
    // middle of the canvas, which is the one a layout gets if it says
    // nothing.
    expect(
      wholeEarthFit({ ...PHONE, earthIn: "free-part" }, FIELD_OF_VIEW),
    ).toEqual(wholeEarthFit(PHONE, FIELD_OF_VIEW));
    expect(wholeEarthFit(WIDE, FIELD_OF_VIEW)).toEqual({
      rangeM: wholeEarthRangeM(WIDE, FIELD_OF_VIEW),
      seenAt: [0, 0, 1],
    });
  });

  test("shows the side the mission's vehicles are on, with north up", () => {
    const pad = at(BOOSTER, 0).earthFixed.positionM;
    const facing = facingOf([pad, at(SHIP, 150).earthFixed.positionM]);
    expect(facing).toBeDefined();
    if (facing === undefined) return;
    expect(angleBetween(facing, pad)).toBeLessThan(1 * DEG);
    const pose = wholeEarthPose(facing, 3e7);
    expect(seenBy(pose, [0, 0, 0])[2]).toBeCloseTo(1, 12);
    expect(dot(pose.up, [0, 0, 1])).toBeGreaterThan(0.99);
    expect(inView(pose, pad, PHONE)).toBe(true);
    // No vehicles, or vehicles on opposite sides: no one side shows them.
    expect(facingOf([])).toBeUndefined();
    expect(facingOf([pad, [-pad[0], -pad[1], -pad[2]]])).toBeUndefined();
    expect(Math.hypot(...DEFAULT_FACING)).toBeCloseTo(1, 12);
  });
});

describe("the move to a new center", () => {
  /** The end of a move to a vehicle, as of a mission-clock time. */
  function endAt(
    trajectory: Trajectory,
    seconds: number,
    seenAt: InCamera,
  ): MoveEnd {
    const sample = at(trajectory, seconds);
    const frame = horizonFrameAt(sample.earthFixed.positionM);
    return {
      pose: centeredPose(frame, arrivalOffset(sample, 90 * DEG), seenAt),
      targetM: frame.originM,
      zenith: frame.axes[2],
      seenAt,
    };
  }

  /** Every pose of a move, with the mission clock running as it goes. */
  function poses(
    from: CameraPose,
    endOf: (seconds: number) => MoveEnd,
    startSeconds: number,
  ) {
    const move = planMove(from, endOf(startSeconds));
    const steps = Math.ceil(move.durationSeconds * 60);
    return Array.from({ length: steps + 1 }, (_, step) => {
      const end = endOf(startSeconds + (step / steps) * move.durationSeconds);
      return { pose: poseAlongMove(move, step / steps, end), end };
    });
  }

  const aboveGround = (pose: CameraPose) =>
    geodeticFromEarthFixed(pose.positionM).altitudeM;

  test("from Earth, or from another vehicle once both are in view, to a vehicle: it is in view at every moment", () => {
    const moves = [WIDE, PHONE].map((viewport) => {
      const seenAt = middleOfFreePart(viewport, FIELD_OF_VIEW);
      return {
        name: `from Earth to the booster, ${viewport === WIDE ? "wide" : "phone"}`,
        viewport,
        // The whole Earth, seen from a side the booster is on but not above
        // it, so that the move has a way to go round Earth.
        from: wholeEarthPose(
          facingOf([[A, 0.5 * A, 0.4 * A]]) ?? DEFAULT_FACING,
          wholeEarthRangeM(viewport, FIELD_OF_VIEW) ?? 3e7,
        ),
        endOf: (s: number) => endAt(BOOSTER, s, seenAt),
        startSeconds: 120,
      };
    });
    // With the booster, 150 s in, from far enough to see the ship as well.
    const seenAt = middleOfFreePart(WIDE, FIELD_OF_VIEW);
    const boosterNow = at(BOOSTER, 150);
    const fromBooster = centeredPose(
      horizonFrameAt(boosterNow.earthFixed.positionM),
      { bearingRad: 180 * DEG, elevationRad: 12 * DEG, distanceM: 600_000 },
      seenAt,
    );
    expect(inView(fromBooster, at(SHIP, 150).earthFixed.positionM, WIDE)).toBe(
      true,
    );
    moves.push({
      name: "from the booster to the ship",
      viewport: WIDE,
      from: fromBooster,
      endOf: (s: number) => endAt(SHIP, s, seenAt),
      startSeconds: 150,
    });

    for (const { name, viewport, from, endOf, startSeconds } of moves) {
      const all = poses(from, endOf, startSeconds);
      // It begins exactly as the camera was.
      expect(all[0]?.pose.positionM, name).toEqual(from.positionM);
      expect(
        angleBetween(all[0]?.pose.up ?? [0, 0, 0], from.up),
        name,
      ).toBeLessThan(1e-6);
      expect(
        angleBetween(all[0]?.pose.direction ?? [0, 0, 0], from.direction),
        name,
      ).toBeLessThan(1e-6);
      for (const { pose, end } of all) {
        expect(inView(pose, end.targetM, viewport), name).toBe(true);
        expect(aboveGround(pose), name).toBeGreaterThan(1000);
      }
      // It arrives exactly where the camera stays with the vehicle.
      expect(all.at(-1)?.pose, name).toEqual(all.at(-1)?.end.pose);
    }
  });

  test("from straight above a vehicle: the view does not swing round on the way down", () => {
    // The whole Earth as a mission starts with it, turned to the vehicle:
    // the camera is straight above it, with north up and east to the right.
    // It arrives south of the vehicle looking north, east still to its
    // right, so nothing on the way should turn the view about.
    const seenAt = middleOfFreePart(WIDE, FIELD_OF_VIEW);
    const sample = at(BOOSTER, 100);
    const from = wholeEarthPose(
      facingOf([sample.earthFixed.positionM]) ?? DEFAULT_FACING,
      wholeEarthRangeM(WIDE, FIELD_OF_VIEW) ?? 3e7,
    );
    const east = horizonFrameAt(sample.earthFixed.positionM).axes[0];
    expect(angleBetween(cross(from.direction, from.up), east)).toBeLessThan(
      1 * DEG,
    );
    let last = from;
    for (const { pose, end } of poses(
      from,
      (s) => endAt(BOOSTER, s, seenAt),
      100,
    )) {
      expect(inView(pose, end.targetM, WIDE)).toBe(true);
      // East stays to the right, within the little a level view heads off
      // the line to a target it holds to one side: a quarter of the swing
      // a view makes that turns as it comes over its target.
      expect(angleBetween(cross(pose.direction, pose.up), east)).toBeLessThan(
        25 * DEG,
      );
      // And from one frame to the next the view turns by a few degrees at most.
      expect(angleBetween(last.up, pose.up)).toBeLessThan(4 * DEG);
      expect(angleBetween(last.direction, pose.direction)).toBeLessThan(
        4 * DEG,
      );
      last = pose;
    }
  });

  test("to a vehicle on the far side: round Earth, never through it", () => {
    const seenAt = middleOfFreePart(PHONE, FIELD_OF_VIEW);
    // From close beside the booster on its pad to the ship half an orbit on.
    const from = centeredPose(
      horizonFrameAt(at(BOOSTER, LANDING_SECONDS).earthFixed.positionM),
      SOUTH_AND_ABOVE,
      seenAt,
    );
    const farSide = 200 + 2650;
    expect(
      behindEarth(from.positionM, at(SHIP, farSide).earthFixed.positionM),
    ).toBe(true);
    const all = poses(from, (s) => endAt(SHIP, s, seenAt), farSide);
    let seen = false;
    for (const { pose, end } of all) {
      expect(aboveGround(pose)).toBeGreaterThan(1000);
      // Never empty sky: Earth lies in the middle of the view, or the ship
      // is in view above its edge.
      const ahead: Vector3 = [
        pose.positionM[0] + pose.direction[0] * 1e8,
        pose.positionM[1] + pose.direction[1] * 1e8,
        pose.positionM[2] + pose.direction[2] * 1e8,
      ];
      expect(
        behindEarth(pose.positionM, ahead) || inView(pose, end.targetM, PHONE),
      ).toBe(true);
      // And the horizon stays level, as it began: the camera's right has
      // no part along the ship's up to speak of once the turn is made.
      expect(dot(pose.up, unit(pose.positionM))).toBeGreaterThan(-0.2);
      // The camera turns to where the ship is, and looks at Earth until the
      // ship comes over the horizon; once in view it stays.
      const visible = inView(pose, end.targetM, PHONE);
      if (seen) expect(visible).toBe(true);
      seen ||= visible;
    }
    expect(seen).toBe(true);
    expect(all.at(-1)?.pose).toEqual(all.at(-1)?.end.pose);
  });

  test("from a vehicle to Earth: Earth is in view throughout", () => {
    const from = centeredPose(
      horizonFrameAt(at(SHIP, 3000).earthFixed.positionM),
      arrivalOffset(at(SHIP, 3000), 90 * DEG),
      middleOfFreePart(WIDE, FIELD_OF_VIEW),
    );
    const end: MoveEnd = {
      pose: wholeEarthPose(
        facingOf([at(SHIP, 3000).earthFixed.positionM]) ?? DEFAULT_FACING,
        wholeEarthRangeM(WIDE, FIELD_OF_VIEW) ?? 3e7,
      ),
      targetM: EARTH_FRAME.originM,
      zenith: EARTH_FRAME.axes[2],
      seenAt: STRAIGHT_AHEAD,
    };
    const all = poses(from, () => end, 3000);
    let lastHeight = 0;
    for (const { pose } of all) {
      // Earth's nearest point is in front of the camera, and the camera
      // only ever climbs.
      expect(dot(pose.direction, pose.positionM)).toBeLessThan(0);
      expect(aboveGround(pose)).toBeGreaterThanOrEqual(lastHeight - 1e-6);
      lastHeight = aboveGround(pose);
    }
    expect(all.at(-1)?.pose).toEqual(end.pose);
    expect(seenBy(end.pose, [0, 0, 0])[2]).toBeCloseTo(1, 12);
  });

  test("the view turns a few degrees a frame at most, and a move takes one to three seconds", () => {
    // The demonstration mission's switches, with the mission clock running:
    // from the booster to the ship and back, and from the whole Earth to
    // each, from liftoff to the ship half an orbit away and more. Among
    // them, a ship far round Earth from the camera (2600 s, 3700 s and
    // 4100 s), which begins nearly behind it, and a booster on its pad far
    // from a camera that comes down to it.
    const seenAt = middleOfFreePart(WIDE, FIELD_OF_VIEW);
    const range = wholeEarthRangeM(WIDE, FIELD_OF_VIEW) ?? 3e7;
    for (const seconds of [150, 250, 400, 1000, 2600, 3700, 4100, 6000]) {
      const booster = (s: number) =>
        endAt(BOOSTER, Math.min(s, LANDING_SECONDS), seenAt);
      const ship = (s: number) => endAt(SHIP, s, seenAt);
      for (const [from, to] of [
        [booster(seconds).pose, ship],
        [ship(seconds).pose, booster],
        [
          wholeEarthPose(
            facingOf([ship(seconds).targetM]) ?? DEFAULT_FACING,
            range,
          ),
          ship,
        ],
        [
          wholeEarthPose(
            facingOf([ship(seconds).targetM]) ?? DEFAULT_FACING,
            range,
          ),
          booster,
        ],
      ] as const) {
        const move = planMove(from, to(seconds));
        expect(move.durationSeconds).toBeGreaterThanOrEqual(1.2);
        expect(move.durationSeconds).toBeLessThanOrEqual(3);
        const all = poses(from, to, seconds);
        let last = from;
        for (const { pose } of all) {
          // At sixty frames a second.
          expect(angleBetween(last.direction, pose.direction)).toBeLessThan(
            6 * DEG,
          );
          last = pose;
        }
        expect(all.at(-1)?.pose).toEqual(all.at(-1)?.end.pose);
      }
    }
  });
});

test("the deep-space camera: L2 arrived at with Earth in the free part, reached from the whole Earth with L2 kept in view once seen, and a vehicle far out never four times its altitude away", () => {
  // Roman's T-zero and 80 days on.
  const tZeroMs = Date.UTC(2026, 7, 30, 11, 26, 4);
  const seconds = 80 * 86_400;
  const center = sunEarthL2Center(tZeroMs);
  const frame = earthFixedFrameAt(center.inertialFrameAt(seconds), seconds);
  for (const viewport of [WIDE, PHONE]) {
    const seenAt = middleOfFreePart(viewport, FIELD_OF_VIEW);
    const offset = l2Arrival(viewport, FIELD_OF_VIEW);
    expect(offset.distanceM).toBeLessThanOrEqual(L2_LIMITS.farthestM);
    const end = {
      pose: centeredPose(frame, offset, seenAt),
      targetM: frame.originM,
      zenith: frame.axes[2],
      seenAt,
    };
    // Earth is inside the free part, to one side of L2.
    const [right, , forward] = seenBy(end.pose, [0, 0, 0]);
    const focal =
      Math.max(viewport.width, viewport.height) /
      2 /
      Math.tan(FIELD_OF_VIEW / 2);
    const halfWidth = (viewport.free.right - viewport.free.left) / 2;
    const x = viewport.width / 2 + (focal * right) / forward;
    expect(forward).toBeGreaterThan(0);
    expect(Math.abs(x - (viewport.free.left + halfWidth))).toBeLessThan(
      0.9 * halfWidth,
    );
    // From the whole Earth: once L2 is in front of the camera it stays
    // there, and the camera never goes inside Earth.
    const fit = wholeEarthFit(viewport, FIELD_OF_VIEW);
    if (fit === undefined) throw new Error("no fit");
    const from = wholeEarthPose(DEFAULT_FACING, fit.rangeM, fit.seenAt);
    const move = planMove(from, end);
    let seen = false;
    for (let step = 0; step <= 600; step += 1) {
      const pose = poseAlongMove(move, step / 600, end);
      expect(size(pose.positionM)).toBeGreaterThan(6.4e6);
      const ahead = seenBy(pose, frame.originM)[2] > 0;
      if (seen) expect(ahead).toBe(true);
      seen ||= ahead;
    }
    expect(seen).toBe(true);
  }
  // Roman at 1.3 million km: the camera arrives 60,000 km from it, may go
  // out far enough to see Earth, and the far plane reaches past Earth.
  const sample = {
    earthFixed: { positionM: [1.3e9, 0, 0], velocityMPerS: [0, 0, 0] },
    altitudeM: 1.3e9 - 6.378e6,
  } as unknown as Parameters<typeof vehicleLimits>[0];
  const limits = vehicleLimits(sample);
  expect(limits.farthestM).toBe(2.6e9);
  expect(limits.farPlaneM).toBeGreaterThan(2 * 1.3e9);
  expect(arrivalOffset(sample, undefined, limits).distanceM).toBe(6e7);
  expect(
    vehicleLimits({
      ...sample,
      earthFixed: { positionM: [7e6, 0, 0] },
    } as never),
  ).toBe(VEHICLE_LIMITS);
});

test("the Moon arrived at from 40° round from the Sun, on the side nearer 150°, across ±180° too", () => {
  // The Sun's place in the Moon's frame at a bearing, as offsetOfPosition
  // takes one: x toward 90°, y toward 0°.
  const sunAt = (bearingDeg: number): Vector3 => [
    Math.sin(bearingDeg * DEG),
    Math.cos(bearingDeg * DEG),
    0,
  ];
  for (const [sunDeg, arrivalDeg] of [
    [0, 40],
    [120, 160],
    [180, 140],
    // 145° + 40° is 185°, given as −175°.
    [145, -175],
    // −160° − 40° is −200°, given as 160°.
    [-160, 160],
  ] as const) {
    expect(moonArrivalBearingRad(sunAt(sunDeg)) / DEG).toBeCloseTo(
      arrivalDeg,
      9,
    );
  }
});

test("the Moon arrived at from 25,000 km when Orion cannot be brought in view within 100,000 km", () => {
  const bearingRad = 70 * DEG;
  // Orion 2 million km out, far beyond what 100,000 km brings in view.
  for (const viewport of [WIDE, PHONE]) {
    const offset = moonArrival(
      viewport,
      FIELD_OF_VIEW,
      [2e9, 0, 0],
      bearingRad,
    );
    expect(offset.distanceM).toBe(25_000_000);
    expect(offset.bearingRad).toBe(bearingRad);
  }
});
