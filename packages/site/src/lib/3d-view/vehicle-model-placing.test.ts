// How large a model is drawn and which point of it is on its vehicle's
// position, at each stretch of a flight. CesiumJS takes no part.
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "#lib/mission/vehicle-position.js";
import {
  abovePad,
  EAST,
  FALL,
  flown,
  ON_PAD,
  UP,
  WEST,
} from "#lib/3d-view/test-flights.js";
import {
  FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M,
  FALCON_9_DRAGON_HEIGHT_M,
  FALCON_9_HEIGHT_M,
  FALCON_HEAVY,
} from "#lib/3d-view/vehicle-dimensions.js";
import {
  ROCKET_STACK_LENGTH_M,
  VEHICLE_MODELS,
  partingFromCarrier,
  vehicleModelsOf,
} from "#lib/3d-view/vehicle-model-catalog.js";
import type { VehicleModelSpec } from "#lib/3d-view/vehicle-model-catalog.js";
import {
  FAIRING_SETTLE_SECONDS,
  MODEL_LENGTH_PX,
  modelFormAt,
  placeModels,
  positionsToPlace,
  ridingOnCarrier,
  roomAt,
} from "#lib/3d-view/vehicle-model-placing.js";
import type {
  ModelForm,
  ModelToPlace,
} from "#lib/3d-view/vehicle-model-placing.js";

const BOOSTER = VEHICLE_MODELS["super-heavy"];
const SHIP = VEHICLE_MODELS.starship;
const FALCON_BOOSTER = VEHICLE_MODELS["falcon-9-booster"];
const FALCON_STAGE = VEHICLE_MODELS["falcon-9-second-stage"];
const STACK_M = BOOSTER.lengthM + SHIP.lengthM;
/** A window 900 CSS pixels tall, as CesiumJS's camera sees through it when it is wider. */
const METERS_PER_PIXEL_AT_A_METER = 8.02e-4;
const FAR_FROM_GROUND = 1_000_000;
const DOWN: Vector3 = [-1, 0, 0];

/** A model at a place, pointing a way, so far from the ground. */
function model(
  spec: VehicleModelSpec,
  positionM: Vector3,
  nose: Vector3,
  roomM: number,
  form?: ModelForm,
): ModelToPlace {
  return {
    vehicleId: spec.id,
    spec,
    ...(form === undefined ? {} : { form }),
    orientation: {
      positionM,
      nose,
      windward: nose === UP ? EAST : DOWN,
      rule: "thrust",
    },
    roomM,
  };
}

/** Places models as a camera so far to the north of the pad sees them. */
function placed(
  models: readonly ModelToPlace[],
  cameraAwayM: number,
  lengthPx: number = MODEL_LENGTH_PX.start,
) {
  const [first] = models;
  const about = first?.orientation?.positionM ?? abovePad(0);
  const all = placeModels(
    models,
    {
      positionM: [about[0], about[1], about[2] + cameraAwayM],
      metersPerPixelAtAMeter: METERS_PER_PIXEL_AT_A_METER,
    },
    lengthPx,
  );
  return (spec: VehicleModelSpec) => {
    const one = all.find(({ vehicleId }) => vehicleId === spec.id);
    if (one === undefined) throw new Error(`${spec.id} is not drawn.`);
    return one;
  };
}

const drawnPx = (one: {
  spec: VehicleModelSpec;
  scale: number;
  metersPerPixel: number;
}) => (one.spec.lengthM * one.scale) / one.metersPerPixel;

describe("how large a model is drawn", () => {
  const flying = [model(BOOSTER, abovePad(80_000), EAST, FAR_FROM_GROUND)];
  /** Super Heavy's share of Starship's stack, as the stack rule draws it. */
  const share = BOOSTER.lengthM / ROCKET_STACK_LENGTH_M.starship;

  test("a rocket's stack at launch is the setting's length from 25 km, 140 pixels to start with, and each vehicle its share", () => {
    expect(ROCKET_STACK_LENGTH_M.starship).toBeCloseTo(124.4, 9);
    expect(drawnPx(placed(flying, 25_000)(BOOSTER))).toBeCloseTo(
      140 * share,
      6,
    );
    expect(drawnPx(placed(flying, 25_000, 200)(BOOSTER))).toBeCloseTo(
      200 * share,
      6,
    );
  });

  test("it shrinks evenly to three quarters of that with the whole Earth in view, and no further", () => {
    expect(drawnPx(placed(flying, 25_000_000)(BOOSTER))).toBeCloseTo(
      105 * share,
      6,
    );
    expect(drawnPx(placed(flying, 60_000_000)(BOOSTER))).toBeCloseTo(
      105 * share,
      6,
    );
    // Each tenfold of the distance takes the same share off.
    const [near, middle, far] = [25_000, 250_000, 2_500_000].map((away) =>
      drawnPx(placed(flying, away)(BOOSTER)),
    );
    expect((middle ?? 0) / (near ?? 1)).toBeCloseTo(
      (far ?? 0) / (middle ?? 1),
      9,
    );
  });

  test("up close it is its real size, never smaller", () => {
    expect(placed(flying, 300)(BOOSTER).scale).toBe(1);
  });

  test("Falcon 9's stack, 70 m with its fairing, is drawn as long as Starship's, each of its vehicles in proportion", () => {
    const falcon = placed(
      [
        model(FALCON_BOOSTER, abovePad(80_000), EAST, FAR_FROM_GROUND),
        // Turned away from it, so that the two are not one stack.
        model(FALCON_STAGE, abovePad(80_000), [0, -1, 0], FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(ROCKET_STACK_LENGTH_M["falcon-9"]).toBeCloseTo(70, 9);
    expect(drawnPx(falcon(FALCON_BOOSTER))).toBeCloseTo(
      (140 * FALCON_BOOSTER.lengthM) / 70,
      6,
    );
    expect(drawnPx(falcon(FALCON_STAGE))).toBeCloseTo(
      (140 * FALCON_STAGE.lengthM) / 70,
      6,
    );
  });

  test("however short a model comes out, it is drawn, and never left to its marker", () => {
    const capsule: VehicleModelSpec = { ...SHIP, lengthM: 8 };
    const [far] = placeModels(
      [model(capsule, abovePad(400_000), EAST, FAR_FROM_GROUND)],
      {
        positionM: abovePad(30_000_000),
        metersPerPixelAtAMeter: METERS_PER_PIXEL_AT_A_METER,
      },
      MODEL_LENGTH_PX.least,
    );
    expect(far === undefined ? 0 : drawnPx(far)).toBeGreaterThan(0);
    expect(far === undefined ? 24 : drawnPx(far)).toBeLessThan(24);
  });
});

/** How far above the pad a model's base is drawn. */
const baseUpM = (one: { baseM: Vector3 }) => one.baseM[0] - abovePad(0)[0];

describe("which point of a model is on its vehicle's position", () => {
  test("on the pad: the booster's base, with the ship standing on the booster's nose", () => {
    const stack = placed(
      [model(BOOSTER, abovePad(0), UP, 0), model(SHIP, abovePad(0), UP, 0)],
      25_000,
    );
    expect(stack(BOOSTER).positionFromBaseM).toBeCloseTo(0, 9);
    expect(baseUpM(stack(BOOSTER))).toBeCloseTo(0, 6);
    expect(baseUpM(stack(SHIP))).toBeCloseTo(
      BOOSTER.lengthM * stack(BOOSTER).scale,
      6,
    );
  });

  test("the stack in flight: the stack's middle, which is inside the booster", () => {
    const stack = placed(
      [
        model(BOOSTER, abovePad(40_000), UP, FAR_FROM_GROUND),
        model(SHIP, abovePad(40_000), UP, FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(stack(BOOSTER).positionFromBaseM).toBeCloseTo(STACK_M / 2, 9);
    expect(stack(SHIP).positionFromBaseM).toBeCloseTo(
      STACK_M / 2 - BOOSTER.lengthM,
      9,
    );
  });

  test("after they separate: each one's own middle", () => {
    const apart = placed(
      [
        model(BOOSTER, abovePad(70_000), UP, FAR_FROM_GROUND),
        model(SHIP, abovePad(80_000), UP, FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(apart(BOOSTER).positionFromBaseM).toBeCloseTo(BOOSTER.lengthM / 2);
    expect(apart(SHIP).positionFromBaseM).toBeCloseTo(SHIP.lengthM / 2);
  });

  test("a booster that has turned away is no longer part of the stack, though it is still beside the ship", () => {
    // Five meters apart: separated, and far closer than the 30 lengths.
    const turned = placed(
      [
        model(BOOSTER, abovePad(70_005), [0, -1, 0], FAR_FROM_GROUND),
        model(SHIP, abovePad(70_000), EAST, FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(turned(BOOSTER).positionFromBaseM).toBeCloseTo(BOOSTER.lengthM / 2);
    expect(turned(SHIP).positionFromBaseM).toBeCloseTo(SHIP.lengthM / 2);
  });

  test("after liftoff the marker climbs the model while the model's base keeps rising, never falling back to its pad", () => {
    // Seen from 500 m, where the model is its real size, and from 5 km and
    // 25 km, where it is drawn larger than life.
    for (const cameraAwayM of [500, 5000, 25_000]) {
      let before = -1;
      let point = 0;
      for (let upM = 0; upM <= 12_000; upM += 20) {
        const stack = placed(
          [
            model(BOOSTER, abovePad(upM), UP, upM),
            model(SHIP, abovePad(upM), UP, upM),
          ],
          cameraAwayM,
        )(BOOSTER);
        expect(baseUpM(stack)).toBeGreaterThanOrEqual(before);
        expect(stack.positionFromBaseM).toBeGreaterThanOrEqual(point);
        before = baseUpM(stack);
        point = stack.positionFromBaseM;
      }
      // By then the marker is at the stack's middle.
      expect(point).toBeCloseTo(STACK_M / 2, 6);
    }
  });

  test("a ship falling level keeps its middle on its position, and comes onto its base as it swings upright", () => {
    const at = abovePad(100);
    const level = placed([model(SHIP, at, EAST, 100)], 5000)(SHIP);
    expect(level.positionFromBaseM).toBeCloseTo(SHIP.lengthM / 2, 9);
    const upright = placed([model(SHIP, at, UP, 100)], 5000)(SHIP);
    expect(upright.positionFromBaseM).toBeLessThan(SHIP.lengthM / 2);
    expect(
      placed([model(SHIP, abovePad(0), UP, 0)], 5000)(SHIP).positionFromBaseM,
    ).toBeCloseTo(0, 9);
  });
});

describe("Falcon Heavy: two side boosters beside the center core", () => {
  const CORE = VEHICLE_MODELS["falcon-heavy-center-core"];
  const SIDE_1 = VEHICLE_MODELS["falcon-heavy-side-booster-1"];
  const SIDE_2 = VEHICLE_MODELS["falcon-heavy-side-booster-2"];
  const STAGE = VEHICLE_MODELS["falcon-heavy-second-stage"];

  test("on the pad the three cores stand side by side, bases level, the side boosters 4.27 m across to the drawn scale, and the stage on the core's nose", () => {
    const pad = placed(
      [CORE, STAGE, SIDE_1, SIDE_2].map((spec) =>
        model(spec, abovePad(0), UP, 0),
      ),
      25_000,
    );
    const core = pad(CORE);
    const offsetM = SIDE_1.beside?.offsetM ?? 0;
    expect(offsetM).toBeCloseTo(4.27, 2);
    for (const [spec, side] of [
      [SIDE_1, 1],
      [SIDE_2, -1],
    ] as const) {
      const one = pad(spec);
      expect(one.scale).toBe(core.scale);
      // Across the upright plane the core flies in: up crossed with east.
      expect(one.baseM[0]).toBeCloseTo(core.baseM[0], 6);
      expect(one.baseM[1]).toBeCloseTo(core.baseM[1], 6);
      expect(one.baseM[2] - core.baseM[2]).toBeCloseTo(
        side * offsetM * core.scale,
        6,
      );
    }
    // Stacked, none loses its dark edge, side booster 2 and the stage
    // included, though each is drawn narrower than its file.
    for (const spec of [CORE, STAGE, SIDE_1, SIDE_2]) {
      expect(pad(spec).outlined).toBe(true);
    }
    // The side boosters add nothing to the stack's length: the stage sits
    // on the core's nose as on Falcon 9.
    expect(baseUpM(pad(STAGE)) / core.scale).toBeCloseTo(
      CORE.lengthM - (STAGE.ridesIntoM ?? 0),
      6,
    );
  });

  test("before they separate, the stack is one rigid piece: riders point as the core does, whatever their own trajectories say", () => {
    // At one published position, the side booster and the stage pointing
    // 40 degrees from the core, as their own phases would have them.
    const leaning: Vector3 = [0.766, 0.643, 0];
    const joined = placed(
      [
        model(CORE, abovePad(70_000), UP, FAR_FROM_GROUND),
        model(SIDE_1, abovePad(70_000), leaning, FAR_FROM_GROUND),
        model(STAGE, abovePad(70_000), leaning, FAR_FROM_GROUND),
      ],
      25_000,
    );
    for (const spec of [SIDE_1, STAGE]) {
      expect(joined(spec).nose).toEqual(joined(CORE).nose);
    }
    // The stage is still on the core's nose: the angle has not parted them.
    expect(joined(STAGE).positionFromBaseM).toBeLessThan(0);
  });

  test("off the core, two side boosters close together stand at their launch spacing about their midpoint, and each on its own position once well apart", () => {
    // Off the core: 5 km from it, and turned from it.
    const core = model(CORE, abovePad(70_000), UP, FAR_FROM_GROUND);
    const close = placed(
      [
        core,
        model(SIDE_1, abovePad(75_000), EAST, FAR_FROM_GROUND),
        model(SIDE_2, abovePad(75_000, 50), EAST, FAR_FROM_GROUND),
      ],
      25_000,
    );
    const one = close(SIDE_1);
    const two = close(SIDE_2);
    const offsetM = SIDE_1.beside?.offsetM ?? 0;
    expect(
      Math.hypot(
        one.baseM[0] - two.baseM[0],
        one.baseM[1] - two.baseM[1],
        one.baseM[2] - two.baseM[2],
      ),
    ).toBeCloseTo(2 * offsetM * one.scale, 3);
    // Their markers' positions are untouched.
    expect(one.positionM).toEqual(abovePad(75_000));
    // Far apart: each about its own position again.
    const apart = placed(
      [
        core,
        model(SIDE_1, abovePad(75_000), EAST, FAR_FROM_GROUND),
        model(SIDE_2, abovePad(75_000, 20_000), EAST, FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(apart(SIDE_1).positionFromBaseM).toBeCloseTo(SIDE_1.lengthM / 2, 9);
  });

  test("the two keep their spacing even where their own rolls differ, as in a boostback where one's roll spins", () => {
    const core = model(CORE, abovePad(70_000), UP, FAR_FROM_GROUND);
    const rolled = (
      spec: VehicleModelSpec,
      windward: Vector3,
    ): ModelToPlace => ({
      vehicleId: spec.id,
      spec,
      orientation: {
        positionM: abovePad(75_000),
        nose: EAST,
        windward,
        rule: "thrust",
      },
      roomM: FAR_FROM_GROUND,
    });
    // Side booster 1 rolled half a turn from side booster 2.
    const pair = placed(
      [core, rolled(SIDE_1, DOWN), rolled(SIDE_2, UP)],
      25_000,
    );
    const [one, two] = [pair(SIDE_1), pair(SIDE_2)];
    expect(
      Math.hypot(
        one.baseM[0] - two.baseM[0],
        one.baseM[1] - two.baseM[1],
        one.baseM[2] - two.baseM[2],
      ),
    ).toBeCloseTo(2 * (SIDE_1.beside?.offsetM ?? 0) * one.scale, 3);
  });

  test("once a side booster has turned away, it is drawn about its own position", () => {
    const apart = placed(
      [
        model(CORE, abovePad(70_000), UP, FAR_FROM_GROUND),
        model(SIDE_1, abovePad(70_005), [0, -1, 0], FAR_FROM_GROUND),
      ],
      25_000,
    );
    expect(apart(SIDE_1).positionFromBaseM).toBeCloseTo(SIDE_1.lengthM / 2, 9);
  });
});

describe("Falcon 9's second stage, its engine in the interstage and its fairing", () => {
  const formAt = (seconds: number) => modelFormAt(FALCON_STAGE, 179, seconds);

  test("stacked, its tank sits on the interstage, and the whole is the rocket's 70 m", () => {
    const stack = placed(
      [
        model(FALCON_BOOSTER, abovePad(0), UP, 0),
        model(FALCON_STAGE, abovePad(0), UP, 0, formAt(0)),
      ],
      25_000,
    );
    const { scale } = stack(FALCON_BOOSTER);
    expect(stack(FALCON_STAGE).scale).toBe(scale);
    expect(baseUpM(stack(FALCON_STAGE)) / scale).toBeCloseTo(
      FALCON_BOOSTER.lengthM - (FALCON_STAGE.ridesIntoM ?? 0),
      6,
    );
    expect(
      baseUpM(stack(FALCON_STAGE)) / scale + stack(FALCON_STAGE).form.lengthM,
    ).toBeCloseTo(70, 6);
  });

  test("its fairing goes at the fairing separation, and the stage does not jump", () => {
    const at = (seconds: number) =>
      placed(
        [
          model(
            FALCON_STAGE,
            abovePad(100_000),
            EAST,
            FAR_FROM_GROUND,
            formAt(seconds),
          ),
        ],
        25_000,
      )(FALCON_STAGE);
    const before = at(178.999);
    const after = at(179);
    expect(before.form.fairing).toBe(true);
    expect(after.form.fairing).toBe(false);
    expect(after.baseM[1]).toBeCloseTo(before.baseM[1], 1);
    // Then its own middle comes onto its position.
    const settled = at(179 + FAIRING_SETTLE_SECONDS);
    expect(settled.positionFromBaseM).toBeCloseTo(FALCON_STAGE.lengthM / 2, 9);
    // With no fairing separation it is bare throughout.
    expect(modelFormAt(FALCON_STAGE, undefined, 0).fairing).toBe(false);
  });
});

describe("a booster and the rider it carried, side by side once apart", () => {
  test("Falcon 9's booster, tail first, and its second stage 200 m ahead are drawn 4.27 m apart to their scale across their path; Super Heavy and the ship are not", () => {
    // How far apart the two bases are drawn across the booster's upright
    // plane, in meters to the drawing's scale.
    const acrossOf = (booster: VehicleModelSpec, rider: VehicleModelSpec) => {
      const at = placed(
        [
          model(booster, abovePad(80_000), WEST, FAR_FROM_GROUND),
          model(rider, abovePad(80_000, 200), EAST, FAR_FROM_GROUND),
        ],
        25_000,
      );
      const [one, two] = [at(booster), at(rider)];
      const across: Vector3 = [
        one.nose[1] * one.windward[2] - one.nose[2] * one.windward[1],
        one.nose[2] * one.windward[0] - one.nose[0] * one.windward[2],
        one.nose[0] * one.windward[1] - one.nose[1] * one.windward[0],
      ];
      const apart = two.baseM.map((part, i) => part - (one.baseM[i] ?? 0));
      return {
        acrossM:
          ((apart[0] ?? 0) * across[0] +
            (apart[1] ?? 0) * across[1] +
            (apart[2] ?? 0) * across[2]) /
          one.scale,
        // The markers stay on the published positions.
        positions: [one.positionM, two.positionM],
      };
    };
    const falcon = acrossOf(FALCON_BOOSTER, FALCON_STAGE);
    // To a millimeter: the two are at slightly different distances from the
    // camera, so their scales differ a little.
    expect(falcon.acrossM).toBeCloseTo(FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M, 3);
    expect(falcon.positions).toEqual([abovePad(80_000), abovePad(80_000, 200)]);
    expect(acrossOf(BOOSTER, SHIP).acrossM).toBeCloseTo(0, 6);
  });
});

describe("how far a vehicle is from the ground it left or comes down to", () => {
  test("a vehicle that goes up and comes back: from whichever is nearer", () => {
    const hop = flown(ON_PAD, [
      ["ascent", 10, [20, 0]],
      ["landing", 10, [-40, 0]],
      ["landing", 10, [20, 0]],
    ]);
    const positions = planVehiclePositions(hop);
    expect(roomAt(positions, abovePad(0))).toBe(0);
    expect(roomAt(positions, abovePad(700))).toBeCloseTo(700, 6);
  });

  test("a vehicle that stays up: from where it left the ground", () => {
    const toOrbit = flown(ON_PAD, [
      ["ascent", 100, [20, 30]],
      ["coast", 20, FALL],
    ]);
    const positions = planVehiclePositions(toOrbit);
    expect(positions.afterEnd).toBeUndefined();
    expect(roomAt(positions, abovePad(3000, 4000))).toBeCloseTo(5000, 6);
  });
});

describe("a rider with no position of its own is placed on its carrier until they part", () => {
  // A carrier that climbs from the pad and then coasts.
  const carrierFlight = flown(ON_PAD, [
    ["ascent", 100, [20, 30]],
    ["coast", 20, FALL],
  ]);
  const carrier = planVehiclePositions(carrierFlight);

  test("with no trajectory at all, as NROL-97's second stage: on its carrier until their separation, then not drawn", () => {
    expect(positionsToPlace(undefined, carrier, 60, 30)).toBe(carrier);
    // At the moment they part, still on it: the moment is drawn whole.
    expect(positionsToPlace(undefined, carrier, 60, 60)).toBe(carrier);
    expect(positionsToPlace(undefined, carrier, 60, 61)).toBeUndefined();
    // With no separation known it is not drawn at all.
    expect(positionsToPlace(undefined, carrier, undefined, 30)).toBeUndefined();
  });

  test("riding, for the 3D view and the text view's row alike: only while the carrier has a position, up to and at their parting, and with a clock", () => {
    // The carrier's trajectory runs from T+0 to T+120 s.
    expect(ridingOnCarrier(carrier, 60, 30)).toBe(true);
    expect(ridingOnCarrier(carrier, 60, 60)).toBe(true);
    expect(ridingOnCarrier(carrier, 60, 61)).toBe(false);
    expect(ridingOnCarrier(carrier, 60, undefined)).toBe(false);
    // Parting after the carrier's trajectory ends, as a Dragon deployed
    // after a stage drawn only to staging: not riding once it has ended.
    expect(ridingOnCarrier(carrier, 600, 100)).toBe(true);
    expect(ridingOnCarrier(carrier, 600, 300)).toBe(false);
    // No carrier positions: none published, or the trajectories refused.
    expect(ridingOnCarrier(undefined, 60, 30)).toBe(false);
  });

  test("with a trajectory that begins only at its deployment: on its carrier before, on its own from then, starting where the carrier is", () => {
    // Its own trajectory is the carrier's coast: it begins at T+100 s,
    // where the carrier is then.
    const own = planVehiclePositions({
      vehicleId: "payload",
      phases: carrierFlight.phases.slice(1),
    });
    expect(positionsToPlace(own, carrier, undefined, 50)).toBe(carrier);
    expect(positionsToPlace(own, carrier, undefined, 101)).toBe(own);
    // No jump where it changes over.
    const before = vehiclePositionAt(carrier, 100);
    const after = vehiclePositionAt(own, 100);
    if (before.state !== "flying" || after.state !== "flying") {
      throw new Error("Not flying.");
    }
    const [a, b] = [
      before.sample.earthFixed.positionM,
      after.sample.earthFixed.positionM,
    ];
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1);
  });
});

describe("Dragon", () => {
  test("a generated mission's Dragon, a payload named only Payload 1, is known by its nosecone event, where that names it alone, and rides the second stage until its deployment", () => {
    const models = vehicleModelsOf(
      [
        { id: "booster", kind: "booster", name: "Falcon 9 booster" },
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon 9 second stage",
        },
        { id: "payload-1", kind: "payload", name: "Payload 1" },
      ],
      [
        {
          name: "stage-separation",
          vehicleIds: ["booster", "upper-stage"],
          missionClockSeconds: 147,
        },
        {
          name: "deployment",
          vehicleIds: ["upper-stage", "payload-1"],
          missionClockSeconds: 577,
        },
        {
          name: "nosecone-opening-start",
          vehicleIds: ["payload-1"],
          missionClockSeconds: 625,
        },
      ],
    );
    expect(models["payload-1"]).toEqual({
      id: "dragon",
      carrierSeparationSeconds: 577,
    });
    // With no fairing separation, the stage is drawn bare.
    expect(models["upper-stage"]?.fairingSeparationSeconds).toBeUndefined();
    // Where the opening names two payloads, as the generator gives it to
    // every payload aboard, which is Dragon is not known: neither is one.
    expect(
      vehicleModelsOf(
        [
          { id: "payload-1", kind: "payload", name: "Payload 1" },
          { id: "payload-2", kind: "payload", name: "Payload 2" },
        ],
        [
          {
            name: "nosecone-opening-start",
            vehicleIds: ["payload-1", "payload-2"],
            missionClockSeconds: 625,
          },
        ],
      ),
    ).toEqual({});
  });

  test("a Dragon the generator names Dragon, Crew Dragon or Cargo Dragon is one by its name alone, and the text view is told it rides the stage until its deployment", () => {
    const dragon = { id: "payload-1", kind: "payload", name: "Dragon" };
    const vehicles = [
      { id: "booster", kind: "booster", name: "Falcon 9 booster" },
      { id: "upper-stage", kind: "upper-stage", name: "Falcon 9 second stage" },
      dragon,
    ];
    const deployment = {
      name: "deployment",
      vehicleIds: ["upper-stage", "payload-1"],
      missionClockSeconds: 577,
    };
    const events = [
      {
        name: "stage-separation",
        vehicleIds: ["booster", "upper-stage"],
        missionClockSeconds: 147,
      },
      deployment,
    ];
    expect(vehicleModelsOf(vehicles, events)["payload-1"]).toEqual({
      id: "dragon",
      carrierSeparationSeconds: 577,
    });
    // And by each name the generator gives one.
    for (const name of ["Crew Dragon", "Cargo Dragon"]) {
      const named = vehicles.map((vehicle) =>
        vehicle === dragon ? { ...dragon, name } : vehicle,
      );
      expect(vehicleModelsOf(named, events)["payload-1"]?.id).toBe("dragon");
    }
    expect(partingFromCarrier(dragon, vehicles, events)).toEqual({
      carrierId: "upper-stage",
      event: deployment,
    });
  });

  test("booster, stage and Dragon stack three deep: Dragon points as the booster and its base is the stage's top, together and after the booster parts", () => {
    const DRAGON_MODEL = VEHICLE_MODELS.dragon;
    // A Dragon mission's stage has no fairing.
    const bare = modelFormAt(FALCON_STAGE, undefined, 0);
    const tops = (boosterAt: Vector3) => {
      const at = placed(
        [
          // Each with an orientation of its own that differs from the
          // others', as their own trajectories' phases may give them.
          model(
            FALCON_STAGE,
            abovePad(80_000),
            [0, 0, 1],
            FAR_FROM_GROUND,
            bare,
          ),
          model(FALCON_BOOSTER, boosterAt, EAST, FAR_FROM_GROUND),
          model(DRAGON_MODEL, abovePad(80_000), WEST, FAR_FROM_GROUND),
        ],
        25_000,
      );
      const alongNose = (one: ReturnType<typeof at>, meters: number) =>
        one.baseM.map((part, i) => part + (one.nose[i] ?? 0) * meters);
      const [booster, stage, dragon] = [
        at(FALCON_BOOSTER),
        at(FALCON_STAGE),
        at(DRAGON_MODEL),
      ];
      return {
        boosterTopLessInside: alongNose(
          booster,
          (booster.form.lengthM - (FALCON_STAGE.ridesIntoM ?? 0)) *
            booster.scale,
        ),
        booster,
        dragon,
        stageBase: stage.baseM,
        stageTop: alongNose(stage, stage.form.lengthM * stage.scale),
        dragonBase: dragon.baseM,
        // From the booster's base to Dragon's nose, in pixels.
        stackPx:
          Math.hypot(
            ...alongNose(dragon, dragon.form.lengthM * dragon.scale).map(
              (part, i) => part - (booster.baseM[i] ?? 0),
            ),
          ) / booster.metersPerPixel,
        // The middle of what is drawn in one piece.
        middle: (pieces: number) =>
          alongNose(
            pieces === 3 ? booster : stage,
            ((pieces === 3
              ? FALCON_BOOSTER.lengthM -
                (FALCON_STAGE.ridesIntoM ?? 0) +
                FALCON_STAGE.lengthM +
                DRAGON_MODEL.lengthM
              : FALCON_STAGE.lengthM + DRAGON_MODEL.lengthM) *
              stage.scale) /
              2,
          ),
      };
    };
    const close = (a: readonly number[], b: readonly number[]) => {
      for (let axis = 0; axis < 3; axis += 1) {
        expect(a[axis]).toBeCloseTo(b[axis] ?? 0, 6);
      }
    };
    // Together, at one position: one stack, its middle on the position.
    const together = tops(abovePad(80_000));
    close(together.dragonBase, together.stageTop);
    close(together.stageBase, together.boosterTopLessInside);
    close(together.middle(3), abovePad(80_000));
    // The whole stack is the slider's length.
    expect(together.stackPx).toBeCloseTo(140, 6);
    // One rigid piece: Dragon, two above the booster, points exactly as
    // the booster does, not as the stage's own orientation would.
    expect(together.dragon.nose).toEqual(together.booster.nose);
    expect(together.dragon.windward).toEqual(together.booster.windward);
    // The booster 3 km below, past its drawn length: the stage and
    // Dragon are the stack, its middle on their position.
    const apart = tops(abovePad(77_000));
    close(apart.dragonBase, apart.stageTop);
    close(apart.middle(2), abovePad(80_000));
  });

  test("each stack is scaled by the length it is drawn at launch: the real height for Starship, Falcon 9 and Falcon Heavy, 64.9 m of Falcon 9 with Dragon's 65.7 m", () => {
    expect(ROCKET_STACK_LENGTH_M["falcon-heavy"]).toBeCloseTo(
      FALCON_HEAVY.sourced.heightM.value,
      9,
    );
    expect(ROCKET_STACK_LENGTH_M["falcon-9"]).toBeCloseTo(
      FALCON_9_HEIGHT_M.value,
      9,
    );
    // The 0.8 m of Falcon 9 with Dragon not drawn.
    expect(ROCKET_STACK_LENGTH_M["falcon-9-dragon"]).toBeCloseTo(64.9, 9);
    expect(FALCON_9_DRAGON_HEIGHT_M.value).toBe(65.7);
    const DRAGON_MODEL = VEHICLE_MODELS.dragon;
    const BOOSTER_9 = VEHICLE_MODELS["falcon-9-booster"];
    const withDragon = placed(
      [
        model(BOOSTER_9, abovePad(80_000), EAST, FAR_FROM_GROUND),
        // Not drawn at the moment, but aboard.
        {
          ...model(DRAGON_MODEL, abovePad(80_000), EAST, FAR_FROM_GROUND),
          orientation: undefined,
        },
      ],
      25_000,
    );
    expect(drawnPx(withDragon(BOOSTER_9))).toBeCloseTo(
      (140 * BOOSTER_9.lengthM) / 64.9,
      6,
    );
  });
});
