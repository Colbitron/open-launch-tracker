// How large a vehicle's model is drawn and where it is put, decided without
// the 3D engine: plain functions, which vehicle-model-placing.test.ts
// tests, and which vehicle-models.ts hands to CesiumJS to draw.
//
// Two things are settled here.
//
// **The size.** A model is drawn larger than life wherever its real size
// would be smaller on screen than the size asked for, at any zoom, so
// that it is never drawn smaller than that size, and never smaller than
// life. `modelScale` says how much larger, with each rocket's whole stack
// at launch setting its scale.
//
// **The marker never moves; the model does.** A vehicle's marker is on its
// published position at every moment, and so are the join between flown
// and ahead on its line, what "out of view" is judged from and what the
// camera stays with. The model is put about that position: in flight its
// middle is there, midway up the vehicle's length, and standing on the
// ground its base is,
// so that a vehicle stands on its pad and is not drawn half under it.
// `placeOnModel` says how one becomes the other with no jump. Moving the
// marker to the model's middle instead would look the same and put the
// one thing that says "the vehicle is here" somewhere it is not, by half
// the model's drawn length.
//
// Vehicles that have not separated share a position and are drawn in one
// piece, the stack: one that rides on another, as a ship does on its
// booster, has its base at its carrier's nose, or, as Falcon 9's second
// stage does, its engine inside its carrier's interstage, and the point on
// the position is the stack's. `placeModels` says when a stack comes
// apart.
//
// A model with a payload fairing, Falcon 9's second stage, is drawn with it
// until the fairing separates, then bare (`modelFormAt`). Only the fairing
// goes: the stage stays where it was drawn, and its middle moves onto its
// position over the seconds after. A vehicle drawn with one model after
// another, as Orion is, has each take the last one's place the same way
// (`modelShapeAt`).
import type { Vector3 } from "@open-launch-tracker/flight-model";
import {
  ROCKET_STACK_LENGTH_M,
  SIDE_BY_SIDE_PER_WIDTH,
  VEHICLE_MODELS,
} from "#lib/3d-view/vehicle-model-catalog.js";
import type {
  ModelShape,
  VehicleModelSpec,
} from "#lib/3d-view/vehicle-model-catalog.js";
import { upAt } from "#lib/3d-view/vehicle-orientation.js";
import type { VehicleOrientation } from "#lib/3d-view/vehicle-orientation.js";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * The size setting: how long a rocket's whole stack, as it stands at
 * launch, is drawn, in CSS pixels, with the camera ZOOM_REFERENCE_M from
 * it (ROCKET_STACK_LENGTH_M). Every vehicle of the rocket is drawn to that
 * one scale, before and after the stack comes apart, so a ship stays
 * shorter than its booster and a second stage shorter than its first.
 *
 * Every vehicle holds its proportions to its stack at launch: 140 pixels
 * is the length of Super Heavy with Starship, and of Falcon 9 or Falcon
 * Heavy with its fairing or payload. That draws Super Heavy 81 pixels long
 * instead of 140, and Dragon and Orion under 24 pixels, so there is no
 * least size below which a model is not drawn.
 *
 * It starts at 140 and goes from 48 to 384, which leaves room to go
 * larger. Steps of 4 put
 * 140 on one. At 48 and with the whole Earth in view a stack is 36 pixels
 * long and Falcon 9's bare second stage 7; at 384 a stack is 384 pixels
 * from 25 km and 288 with the whole Earth in view.
 */
export const MODEL_LENGTH_PX = {
  least: 48,
  most: 384,
  step: 4,
  start: 140,
} as const;

/**
 * The distance of the camera at which a model is drawn at the size the
 * setting gives: 25 km, where the camera arrives when a vehicle is made
 * the view center.
 */
export const ZOOM_REFERENCE_M = 25_000;
/**
 * The distance of the camera from which a model is at its size for the
 * whole Earth in view, and no smaller from further: 25 000 km, about where
 * the camera is when a mission's page opens.
 */
export const ZOOM_FAR_M = 25_000_000;
/**
 * How long the middle of a model takes to settle onto its position once
 * its fairing has gone, in seconds: the build's choice, as long as a
 * model's turn where its rule changes (vehicle-orientation.ts,
 * EASE_SECONDS), so that the stage does not jump as the fairing goes.
 */
export const FAIRING_SETTLE_SECONDS = 4;
/**
 * And once a model has taken another's place on its vehicle, as Orion's
 * do: the same, for the same reason.
 */
export const SHAPE_SETTLE_SECONDS = FAIRING_SETTLE_SECONDS;
/**
 * How large a model is with the whole Earth in view, as a share of the
 * setting's size: three quarters. It is a fixed number, not a setting of
 * the viewer's.
 */
export const WHOLE_EARTH_SHARE = 0.75;
/**
 * By this far from the ground it left, or the ground it comes down to, a
 * vehicle's model has its middle at the vehicle's position however large
 * it is drawn: 20 km, which Starship Flight 15's stack reaches 78 seconds
 * after liftoff.
 */
export const MIDDLE_BY_M = 20_000;
/**
 * How far apart a rider and its carrier are, in the carrier's real
 * lengths, when the two are no longer drawn as one stack at the latest.
 */
export const RIDE_ENDS_BY_LENGTHS = 30;
/**
 * A rider and its carrier whose noses are this far apart are a stack no
 * longer. Small, so that a booster that turns away comes off the stack as
 * it starts to turn, and turns about its own middle: about the stack's,
 * which is near the booster's nose, its base would swing wide.
 */
const APART_BY_DEG = 30;
/**
 * Two vehicles whose published positions are no farther apart than this
 * have not separated. Before a separation the positions are the same
 * numbers, 0 m apart; a centimeter is far above the rounding of a
 * position and far below what any two vehicles move apart in the first
 * frame after they separate.
 */
const JOINED_WITHIN_M = 0.01;

/** A vehicle no faster than this over the ground, this low, is on the ground. */
const AT_REST_M_PER_S = 1;
const ON_THE_GROUND_BELOW_M = 10_000;

const smooth = (share: number) => {
  const s = Math.min(Math.max(share, 0), 1);
  return s * s * (3 - 2 * s);
};
const distanceM = (a: Vector3, b: Vector3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const along = (from: Vector3, direction: Vector3, by: number): Vector3 => [
  from[0] + direction[0] * by,
  from[1] + direction[1] * by,
  from[2] + direction[2] * by,
];

/**
 * How many times its real size a model is drawn, with the camera
 * `cameraDistanceM` from it, where a CSS pixel covers `metersPerPixel`
 * there, `lengthPx` is the size setting and `stackLengthM` how long the
 * model's rocket is, stacked as at launch (ROCKET_STACK_LENGTH_M).
 *
 * The size asked for, for that stack, is `lengthPx` with the camera
 * ZOOM_REFERENCE_M away and WHOLE_EARTH_SHARE of that from ZOOM_FAR_M and
 * beyond. Between the two it changes evenly with each tenfold of the
 * distance, and nearer than ZOOM_REFERENCE_M it goes on growing at the
 * same rate, until the real size is the larger, which is then what is
 * drawn: a model is never drawn smaller than life.
 *
 * The scale is worked out here, not by CesiumJS's `minimumPixelSize`, so
 * that vehicles of one rocket that share a position are scaled alike, and
 * a ship still sits on its booster; so that the length counts, where CesiumJS measures
 * a sphere round the model in device pixels; and so that the drawn size
 * is known, for picking and for where the model sits on its position.
 */
export function modelScale(
  lengthPx: number,
  metersPerPixel: number,
  cameraDistanceM: number,
  stackLengthM: number,
): number {
  const tenfolds = Math.log10(ZOOM_FAR_M / ZOOM_REFERENCE_M);
  const growth = -Math.log10(WHOLE_EARTH_SHARE) / tenfolds;
  const askedPx =
    lengthPx *
    Math.max(
      (ZOOM_REFERENCE_M / Math.max(cameraDistanceM, 1)) ** growth,
      WHOLE_EARTH_SHARE,
    );
  return Math.max(1, (askedPx * metersPerPixel) / stackLengthM);
}

/** What a model is drawn as at a moment: with its fairing, or bare. */
export interface ModelForm {
  /**
   * How long it counts, from its base to its nose, in meters: how long it
   * is drawn, but for the seconds after it takes another model's place
   * (`modelShapeAt`), when it counts from the other's nose to its own, so
   * that a stack it is part of does not jump.
   */
  readonly lengthM: number;
  /** How long it is drawn, from its base to its nose, in meters. */
  readonly drawnLengthM: number;
  /** Half how wide. */
  readonly radiusM: number;
  /**
   * How far from its base the point is counted that is its middle, for
   * `placeOnModel`: half its length, but for the seconds after its fairing
   * goes, when it moves from the middle with the fairing to the middle
   * without, so that the stage does not jump.
   */
  readonly middleM: number;
  /** Whether its fairing is drawn. */
  readonly fairing: boolean;
}

/**
 * What a model is drawn as at a mission-clock time: with its fairing, if
 * it has one, before `fairingSeparationSeconds`, and bare from then on. No
 * time of separation draws it bare throughout.
 */
export function modelFormAt(
  spec: VehicleModelSpec,
  fairingSeparationSeconds: number | undefined,
  missionClockSeconds: number,
): ModelForm {
  const bare: ModelForm = {
    lengthM: spec.lengthM,
    drawnLengthM: spec.lengthM,
    radiusM: spec.radiusM,
    middleM: spec.lengthM / 2,
    fairing: false,
  };
  const { fairing } = spec;
  if (fairing === undefined || fairingSeparationSeconds === undefined) {
    return bare;
  }
  const since = missionClockSeconds - fairingSeparationSeconds;
  if (since < 0) {
    return {
      lengthM: fairing.lengthM,
      drawnLengthM: fairing.lengthM,
      radiusM: fairing.radiusM,
      middleM: fairing.lengthM / 2,
      fairing: true,
    };
  }
  const settled = smooth(since / FAIRING_SETTLE_SECONDS);
  return {
    ...bare,
    middleM:
      fairing.lengthM / 2 + (bare.middleM - fairing.lengthM / 2) * settled,
  };
}

/**
 * Which model a vehicle is drawn with at a mission-clock time, and as what:
 * `first` until the first of `shapes` (vehicle-model-catalog.ts,
 * `vehicleModelsOf`), then each in turn from its time. The new model is
 * drawn where the last one was, its base `baseFromM` up the last one's, and
 * its middle moves from there onto its position over SHAPE_SETTLE_SECONDS:
 * Orion's first three models share their base, so one replaces another in
 * place, and its crew module, whose base is its heat shield 4.46 m up
 * Orion, starts where it was on Orion and does not jump.
 *
 * And over the same seconds the length it counts goes from the last one's
 * nose to its own, at the same pace as its middle, so that the stack it is
 * part of, which counts it (vehicle-model-placing.ts, `placeModels`), does
 * not jump either: Orion goes from 18.56 m under its launch abort system to
 * 7.76 m with its wings stowed as the abort system goes, still on the ICPS,
 * and counted at once, the stack's middle would move 5.4 m down it, which
 * at the slider's start from 25 km is 7.7 pixels in one frame.
 */
export function modelShapeAt(
  first: VehicleModelSpec,
  shapes: readonly ModelShape[] | undefined,
  fairingSeparationSeconds: number | undefined,
  missionClockSeconds: number,
): { readonly spec: VehicleModelSpec; readonly form: ModelForm } {
  const index = (shapes ?? []).findLastIndex(
    ({ fromSeconds }) => fromSeconds <= missionClockSeconds,
  );
  const shape = shapes?.[index];
  if (shapes === undefined || shape === undefined) {
    return {
      spec: first,
      form: modelFormAt(first, fairingSeparationSeconds, missionClockSeconds),
    };
  }
  const spec = VEHICLE_MODELS[shape.id];
  const before = modelShapeAt(
    first,
    shapes.slice(0, index),
    fairingSeparationSeconds,
    shape.fromSeconds,
  );
  // From its own base, where the last one's middle and nose were.
  const fromM = before.form.middleM - shape.baseFromM;
  const fromLengthM = before.form.lengthM - shape.baseFromM;
  const settled = smooth(
    (missionClockSeconds - shape.fromSeconds) / SHAPE_SETTLE_SECONDS,
  );
  return {
    spec,
    form: {
      lengthM: fromLengthM + (spec.lengthM - fromLengthM) * settled,
      drawnLengthM: spec.lengthM,
      radiusM: spec.radiusM,
      middleM: fromM + (spec.lengthM / 2 - fromM) * settled,
      fairing: false,
    },
  };
}

/**
 * How far along a model, from its base toward its nose, the point is that
 * is put at its vehicle's position, in meters of the vehicle's real size.
 *
 * `halfLengthM` is half of what is drawn in one piece: the vehicle, or the
 * stack it is part of. In flight the answer is that, the middle. Standing
 * on the ground it is 0, the base. Between, it grows with `roomM`, how far
 * the vehicle is from the ground it left or will come down to, whichever
 * is nearer (`roomAt`): smoothly from the base at none to the middle at
 * twice the drawn half length, `halfLengthM` times `scale`, or at
 * MIDDLE_BY_M if that is less.
 *
 * Only a model that stands upright needs room under it. `upright` is how
 * far it does, from 0, lying level or nose down, to 1, nose straight up,
 * and the point is moved toward the base by that share only. So a ship
 * that falls level keeps its middle at its position down to its flip, and
 * its base comes to its position as it swings upright.
 *
 * So an upright model drawn no taller than MIDDLE_BY_M has its base rise
 * at a quarter of the vehicle's speed or more, never falling back toward
 * its pad, and one up to twice that tall still never has its base under
 * the ground it left. Drawn taller, as from hundreds of kilometers off,
 * its base does go under for a while, where a pixel is hundreds of meters
 * and no ground is in sight to tell.
 *
 * A point at or below the base, a `halfLengthM` of 0 or less, stays where
 * it is: none of the model is under it to need room. Orion's crew module
 * has one for a moment as it takes Orion's place, its base 4.46 m up Orion
 * and so 0.58 m above Orion's middle, from where it settles (`modelShapeAt`).
 */
export function placeOnModel(
  halfLengthM: number,
  scale: number,
  roomM: number,
  upright: number,
): number {
  if (halfLengthM <= 0) return halfLengthM;
  const over = Math.min(2 * halfLengthM * scale, MIDDLE_BY_M);
  const clear = smooth(roomM / over);
  return halfLengthM * (1 - Math.min(Math.max(upright, 0), 1) * (1 - clear));
}

/**
 * How far a vehicle at a position is from the ground it left or the ground
 * it comes down to, whichever is nearer, in a straight line: from its
 * trajectory's first point, if it starts at rest on the ground, and from
 * its last, if it ends so (vehicle-position.ts). Infinite for a vehicle
 * that does neither, as one deployed in orbit that stays there.
 */
export function roomAt(
  positions: VehiclePositions,
  positionM: Vector3,
): number {
  const { atStart, afterEnd } = positions;
  const startsOnGround =
    atStart.groundRelativeSpeedMPerS <= AT_REST_M_PER_S &&
    atStart.altitudeM <= ON_THE_GROUND_BELOW_M;
  return Math.min(
    startsOnGround
      ? distanceM(positionM, atStart.earthFixed.positionM)
      : Infinity,
    afterEnd === undefined
      ? Infinity
      : distanceM(positionM, afterEnd.earthFixed.positionM),
  );
}

/**
 * Which positions a vehicle's model is placed by at a moment: its own,
 * wherever it has one; otherwise, if it rides on a carrier (`ridesOn` or
 * `beside` in the catalog) that has one then, its carrier's, until the
 * two part; otherwise none, and it is not drawn. A rider with no published
 * position is still on its carrier, and drawn there, keyed to the
 * carrier's position and orientation, so nothing is invented. They part
 * where its own trajectory begins, if it has one, as a payload's begins at
 * its deployment (data/event-names.json, `liftoff`): from there it is
 * placed by its own, which starts where the carrier is, with no jump, and
 * comes apart from it as any rider does. With no trajectory at all, as
 * NROL-97's second stage, they part at `separationSeconds`, the first
 * event that separates the two (vehicle-model-catalog.ts,
 * carrierSeparationSeconds), and it is not drawn after.
 */
export function positionsToPlace(
  own: VehiclePositions | undefined,
  carrier: VehiclePositions | undefined,
  separationSeconds: number | undefined,
  missionClockSeconds: number,
): VehiclePositions | undefined {
  if (own !== undefined && placeable(own, missionClockSeconds)) return own;
  const parts = own?.span.startMissionClockSeconds ?? separationSeconds;
  return carrier !== undefined &&
    ridingOnCarrier(carrier, parts, missionClockSeconds)
    ? carrier
    : undefined;
}

/** Whether a vehicle has a position to place at a moment. */
function placeable(
  positions: VehiclePositions,
  missionClockSeconds: number,
): boolean {
  const { state } = vehiclePositionAt(positions, missionClockSeconds);
  return state !== "before-start" && state !== "past-end" && state !== "lost";
}

/**
 * Whether a rider is placed on its carrier at a moment, so drawn there:
 * the carrier has a position then, and the two have not yet parted, at
 * `partsAtSeconds`. At the moment they part it is still on the carrier,
 * as its carrier is still drawn then: so the moment is drawn whole, both
 * or neither. Never with no carrier positions (none published, or the
 * mission's trajectories refused), no parting, or no clock. The 3D view
 * places riders by it (positionsToPlace), and the text view's row of a
 * rider with no trajectory says it rides on its carrier only when it holds
 * (mission-to-show.ts, `ridesOn`).
 */
export function ridingOnCarrier(
  carrier: VehiclePositions | undefined,
  partsAtSeconds: number | undefined,
  missionClockSeconds: number | undefined,
): boolean {
  return (
    carrier !== undefined &&
    partsAtSeconds !== undefined &&
    missionClockSeconds !== undefined &&
    Number.isFinite(missionClockSeconds) &&
    missionClockSeconds <= partsAtSeconds &&
    placeable(carrier, missionClockSeconds)
  );
}

/** A vehicle's model, as it is to be placed at a moment. */
export interface ModelToPlace {
  readonly vehicleId: string;
  readonly spec: VehicleModelSpec;
  /** From `modelFormAt`; the model bare if not given. */
  readonly form?: ModelForm;
  /** Where the vehicle is and which way it points, if it has a position. */
  readonly orientation: VehicleOrientation | undefined;
  /** From `roomAt`. */
  readonly roomM: number;
  /**
   * Past the end of the trajectory its position comes from, which way it
   * pointed at the last moment it flew; none before then.
   */
  readonly lastFlying?: VehicleOrientation | undefined;
}

/** Where the camera is, and how it sees. */
export interface CameraForPlacing {
  /** In the Earth-fixed frame. */
  readonly positionM: Vector3;
  /** How many meters a CSS pixel covers, a meter from the camera. */
  readonly metersPerPixelAtAMeter: number;
}

/** A model as it is drawn. */
export interface PlacedModel {
  readonly vehicleId: string;
  readonly spec: VehicleModelSpec;
  /** With its fairing or bare. */
  readonly form: ModelForm;
  /** How many times its real size. */
  readonly scale: number;
  /** How many meters a CSS pixel covers where the vehicle is. */
  readonly metersPerPixel: number;
  /** The vehicle's published position, which the marker is on. */
  readonly positionM: Vector3;
  /** Where the middle of the model's base is drawn. */
  readonly baseM: Vector3;
  readonly nose: Vector3;
  readonly windward: Vector3;
  /**
   * How far from its base, toward its nose, the point of the model is
   * that is on the vehicle's position, in meters of its real size;
   * negative for a rider still on its carrier, whose position is then
   * inside the carrier.
   */
  readonly positionFromBaseM: number;
  /**
   * Whether it is drawn with its dark edge. CesiumJS draws a model's edge
   * as the model a pixel larger, wherever the model itself is not, and so
   * over any other model whose skin lies just inside that larger copy: a
   * model drawn narrower to lie inside another (VehicleModelSpec,
   * drawnWidthShare) would draw the other dark, speckled where the depths
   * tie. Such a model goes without its edge while it overlaps another
   * vehicle of its rocket that it is not joined to; the one it lies inside
   * keeps its edge round both.
   */
  readonly outlined: boolean;
}

/**
 * Places every model, for a camera and a size setting: none for a vehicle
 * with no position. However short a model comes out, it is drawn: no
 * vehicle is shown by its marker alone for being drawn short (MODEL_LENGTH_PX).
 *
 * A rider and its carrier are one stack while they are in one place and
 * point one way. The stack comes apart as they move apart, by the time
 * they are the carrier's drawn length from each other, or
 * RIDE_ENDS_BY_LENGTHS of its real lengths if that is less: drawn larger
 * than life, the carrier is longer than the two are apart for a long
 * while, and the rider would be drawn far from its own position all that
 * time. And it comes apart as they turn away from each other, by the time
 * their noses are APART_BY_DEG apart, as a booster turns to fly back: each
 * is then drawn about its own position, turning about its own middle.
 *
 * Each model is scaled for its own rocket (`modelScale`), so a rider and
 * its carrier, of one rocket, are scaled alike.
 */
export function placeModels(
  models: readonly ModelToPlace[],
  camera: CameraForPlacing,
  lengthPx: number,
): readonly PlacedModel[] {
  // Which stack each rocket's scale is for: its own, or the one a model
  // aboard names, as Falcon 9's with Dragon (VehicleModelSpec,
  // stackWhenAboard), whether or not that model is drawn at the moment.
  const stackOf = (spec: VehicleModelSpec) =>
    models.find(
      (model) =>
        model.spec.rocket === spec.rocket &&
        model.spec.stackWhenAboard !== undefined,
    )?.spec.stackWhenAboard ?? spec.rocket;
  // How large each is drawn, which what rides on it needs.
  const own = models.flatMap((model) => {
    const { orientation, spec } = model;
    if (orientation === undefined) return [];
    const form = model.form ?? modelFormAt(spec, undefined, 0);
    const away = distanceM(camera.positionM, orientation.positionM);
    const metersPerPixel = away * camera.metersPerPixelAtAMeter;
    const scale = modelScale(
      lengthPx,
      metersPerPixel,
      away,
      ROCKET_STACK_LENGTH_M[stackOf(spec)],
    );
    return [{ ...model, form, orientation, metersPerPixel, scale }];
  });
  type Sized = (typeof own)[number];
  const ownCarrierOf = (rider: Sized) =>
    own.find(
      (other) => other !== rider && other.spec.id === rider.spec.ridesOn,
    );
  // A stack is one rigid piece until it comes apart: a rider whose
  // published position is still its carrier's points as its carrier does,
  // on its nose or beside it. Each vehicle's own orientation comes from its
  // own trajectory's phases, which may end at different moments, as
  // Falcon Heavy's side boosters' and center core's do, and would part a
  // stack that has not separated. Resolved from the bottom of the stack
  // up, so that at any depth a rider points as its carrier as drawn, and
  // so as the bottom while all are joined: Dragon on Falcon 9's second
  // stage on its booster, Orion on the ICPS on SLS's core stage.
  const rigid = new Map<Sized, Sized>();
  const rigidOf = (model: Sized, climbing: ReadonlySet<Sized>): Sized => {
    const done = rigid.get(model);
    if (done !== undefined) return done;
    const carrier = ownCarrierOf(model);
    const result =
      carrier === undefined ||
      climbing.has(carrier) ||
      distanceM(model.orientation.positionM, carrier.orientation.positionM) >
        JOINED_WITHIN_M
        ? model
        : {
            ...model,
            orientation: {
              ...rigidOf(carrier, new Set([...climbing, model])).orientation,
              positionM: model.orientation.positionM,
            },
          };
    rigid.set(model, result);
    return result;
  };
  const sized = own.map((model) => rigidOf(model, new Set([model])));
  const carrierOf = (rider: Sized) =>
    sized.find(
      (other) => other !== rider && other.spec.id === rider.spec.ridesOn,
    );
  // The rider on a carrier's nose, if it has one; riders beside it, as
  // Falcon Heavy's side boosters beside its center core, are not part of
  // the stack's length.
  const noseRiderOf = (carrier: Sized) =>
    sized.find(
      (other) =>
        other.spec.beside === undefined && carrierOf(other) === carrier,
    );
  // How much of its ride each rider has left, from 1 to 0.
  const rides = new Map<string, number>();
  for (const rider of sized) {
    const carrier = carrierOf(rider);
    if (carrier === undefined) continue;
    const apart = distanceM(
      rider.orientation.positionM,
      carrier.orientation.positionM,
    );
    const over = Math.min(
      carrier.form.lengthM * carrier.scale,
      carrier.form.lengthM * RIDE_ENDS_BY_LENGTHS,
    );
    // Turning apart counts only once they are apart: before, the two are
    // one piece, whatever their own trajectories would point them.
    const turnedApart = Math.cos((APART_BY_DEG * Math.PI) / 180);
    const together =
      apart <= JOINED_WITHIN_M
        ? 1
        : smooth(
            (dot(rider.orientation.nose, carrier.orientation.nose) -
              turnedApart) /
              (1 - turnedApart),
          );
    rides.set(rider.vehicleId, Math.max(0, 1 - apart / over) * together);
  }
  // The carrier a model rides on the nose of; riders beside a carrier,
  // as Falcon Heavy's side boosters, are not part of its stack's length.
  const noseCarrierOf = (model: Sized) =>
    model.spec.beside === undefined ? carrierOf(model) : undefined;
  // The line of models a model is stacked in, base to nose: the bottom
  // of its chain of carriers, and each rider on the nose of the one
  // below, however many deep (booster, stage and Dragon; SLS and Orion).
  // A known limit: one rider on each nose. A second rider on one nose
  // falls out of the line (noseRiderOf finds only the first) and is drawn
  // with its base on its own position; no vehicle in the catalog has one.
  const lineOf = (model: Sized): readonly Sized[] => {
    let bottom = model;
    for (
      let carrier = noseCarrierOf(bottom);
      carrier !== undefined && carrier !== model;
      carrier = noseCarrierOf(bottom)
    ) {
      bottom = carrier;
    }
    const line = [bottom];
    for (
      let rider = noseRiderOf(bottom);
      rider !== undefined && !line.includes(rider);
      rider = noseRiderOf(rider)
    ) {
      line.push(rider);
    }
    return line;
  };

  // Each model as it is drawn alone or in a stack, nose to base.
  //
  // While the rides last, the stack is drawn as one piece about its
  // middle: each model's base is the lengths below it, less what of each
  // rider is inside the one below, above the stack's base. As a ride
  // ends, what is beyond it counts for less, by that ride and every ride
  // between, until each model is drawn about its own position alone. Each
  // model works this out from where it is in the line, so that a model
  // with a rider and a carrier, as Falcon 9's second stage under Dragon,
  // counts both. In meters of the model's own real size.
  const inLine = (model: Sized): Omit<PlacedModel, "outlined"> => {
    const { vehicleId, spec, form, orientation, scale, metersPerPixel } = model;
    const { positionM, nose, windward } = orientation;
    const line = lineOf(model);
    const at = line.indexOf(model);
    // How much of each model in the line counts from this one: the
    // product of the rides between them.
    const counts = line.map(() => 1);
    for (let index = at + 1; index < line.length; index += 1) {
      counts[index] =
        (counts[index - 1] ?? 0) *
        (rides.get(line[index]?.vehicleId ?? "") ?? 0);
    }
    for (let index = at - 1; index >= 0; index -= 1) {
      counts[index] =
        (counts[index + 1] ?? 0) *
        (rides.get(line[index + 1]?.vehicleId ?? "") ?? 0);
    }
    // In this model's meters.
    const ownMeters = (other: Sized, meters: number) =>
      (meters * other.scale) / scale;
    let stackLengthM = 0;
    let baseAboveM = 0;
    line.forEach((other, index) => {
      const count = counts[index] ?? 0;
      const lengthM = ownMeters(other, other.form.lengthM);
      // What of it is inside the one below, counted as the one of the
      // two farther from this model counts.
      const insideM =
        index === 0 ? 0 : ownMeters(other, other.spec.ridesIntoM ?? 0);
      const insideCount = index <= at ? (counts[index - 1] ?? 0) : count;
      stackLengthM += count * lengthM - insideCount * insideM;
      if (index < at) baseAboveM += count * lengthM;
      if (index > 0 && index <= at) baseAboveM -= insideCount * insideM;
    });
    // Half what is drawn in one piece, about the model's own middle.
    const halfLengthM = form.middleM + (stackLengthM - form.lengthM) / 2;
    const positionFromBaseM =
      placeOnModel(
        halfLengthM,
        scale,
        model.roomM,
        dot(nose, upAt(positionM)),
      ) - baseAboveM;
    return {
      vehicleId,
      spec,
      form,
      scale,
      metersPerPixel,
      positionM,
      baseM: along(positionM, nose, -positionFromBaseM * scale),
      nose,
      windward,
      positionFromBaseM,
    };
  };
  // The bottom of the stack a model rides in: its carrier's carrier, and
  // so on, or itself.
  const stackOfModel = (model: Sized): Sized => {
    let bottom = model;
    for (
      let carrier = carrierOf(bottom);
      carrier !== undefined;
      carrier = carrierOf(bottom)
    ) {
      if (carrier === model) break;
      bottom = carrier;
    }
    return bottom;
  };
  // A booster and the rider it carried on its nose, once apart, drawn
  // side by side while their models would overlap (VehicleModelSpec,
  // sideBySideOnceApart): how far they are held apart, from 1, while
  // their published positions are closer than half their two drawn
  // lengths, to 0 at twice that, and only as the ride ends. Falcon 9's
  // booster and second stage fly one path after separation, the booster
  // tail first, each drawn kilometers long about its own position, and
  // read as one long rocket until they are that far apart: minutes with
  // the whole Earth in view. Held while they would overlap, not while closer
  // than the spacing as Falcon Heavy's side boosters are, since they part
  // along their path.
  const sideBySideOf = (rider: Sized) => {
    if (rider.spec.beside !== undefined) return undefined;
    const carrier = carrierOf(rider);
    if (carrier?.spec.sideBySideOnceApart !== true) return undefined;
    const apartM = distanceM(
      rider.orientation.positionM,
      carrier.orientation.positionM,
    );
    const overlapM =
      (carrier.form.lengthM * carrier.scale +
        rider.form.lengthM * rider.scale) /
      2;
    const held =
      (1 - smooth((apartM - overlapM) / overlapM)) *
      (1 - (rides.get(rider.vehicleId) ?? 0));
    return held > 0 ? { carrier, held } : undefined;
  };
  // Whether two models are held fully side by side, so that they do not
  // overlap however near their positions are.
  const heldApart = (a: Sized, b: Sized) =>
    [sideBySideOf(a), sideBySideOf(b)].some(
      (pair, index) =>
        pair !== undefined &&
        pair.held >= 1 &&
        pair.carrier === (index === 0 ? b : a),
    );
  const overlapsAnother = (model: Sized) =>
    (model.spec.drawnWidthShare ?? 1) < 1 &&
    sized.some((other) => {
      if (
        other === model ||
        other.spec.rocket !== model.spec.rocket ||
        heldApart(model, other)
      ) {
        return false;
      }
      const apart = distanceM(
        model.orientation.positionM,
        other.orientation.positionM,
      );
      // Joined: at one position and in one stack, whichever of them
      // carries which, as side boosters and the stage are with the center
      // core before they separate, and as the two side boosters are with
      // each other after it, while they share one published position (to
      // about T+164 s on NROL-97, T+163 s on Roman), drawn side by side
      // then (below): none of them loses its edge.
      const joined =
        apart <= JOINED_WITHIN_M && stackOfModel(model) === stackOfModel(other);
      return (
        !joined &&
        apart <
          (model.form.lengthM * model.scale +
            other.form.lengthM * other.scale) /
            2
      );
    });
  const placed = new Map(
    sized.map(
      (model) =>
        [
          model.vehicleId,
          { ...inLine(model), outlined: !overlapsAnother(model) },
        ] as const,
    ),
  );

  // A rider beside its carrier, while its ride lasts, has its base beside
  // the carrier's, across the upright plane the carrier flies in, at its
  // real distance from the carrier's middle to the carrier's scale; once
  // apart, it is drawn about its own position, as any vehicle is. Between
  // the two, its base moves from one to the other as its ride ends.
  //
  // Two riders beside the same carrier, once off it, keep their launch
  // spacing, each its distance from the carrier's middle to one side of
  // the midpoint of their two positions, across the upright plane each
  // flies in, while their positions are no farther apart than that
  // spacing is drawn; from there each eases onto its own position, by
  // twice the spacing. Falcon Heavy's side boosters fly one path after
  // separation, and only hundreds of meters apart on NROL-97: drawn
  // kilometers long about their positions, the two would lie through each
  // other as one body, so they are drawn side by side until apart. Each
  // model sits a few pixels off its
  // marker while they are close; the markers stay on the published
  // positions, and each points by its own trajectory.
  for (const model of sized) {
    const { beside } = model.spec;
    const alone = placed.get(model.vehicleId);
    if (beside === undefined || alone === undefined) continue;
    let freeBaseM = alone.baseM;
    const sibling = sized.find(
      (other) =>
        other !== model &&
        other.spec.beside !== undefined &&
        other.spec.ridesOn === model.spec.ridesOn,
    );
    if (sibling?.spec.beside !== undefined) {
      const { positionM } = model.orientation;
      const theirs = sibling.orientation.positionM;
      const spacingM =
        Math.abs(
          beside.side * beside.offsetM -
            sibling.spec.beside.side * sibling.spec.beside.offsetM,
        ) * model.scale;
      const keep =
        1 - smooth((distanceM(positionM, theirs) - spacingM) / spacingM);
      if (keep > 0) {
        // One axis for the pair, from one of them, the one to the
        // carrier's side (beside.side 1): each rider's own roll can spin
        // apart from the other's, as where a boostback pushes across the
        // plane the two fly in (vehicle-orientation.ts, RollReference),
        // and an axis of its own would then put both to one side.
        const reference =
          beside.side === 1 ? alone : placed.get(sibling.vehicleId);
        const across =
          reference === undefined
            ? cross(alone.nose, alone.windward)
            : cross(reference.nose, reference.windward);
        const acrossM = beside.side * beside.offsetM * model.scale;
        const shift = along(
          [
            (theirs[0] - positionM[0]) / 2,
            (theirs[1] - positionM[1]) / 2,
            (theirs[2] - positionM[2]) / 2,
          ],
          across,
          acrossM,
        );
        freeBaseM = along(freeBaseM, shift, keep);
      }
    }
    const carrier = carrierOf(model);
    const carried = carrier && placed.get(carrier.vehicleId);
    const ride = carried ? (rides.get(model.vehicleId) ?? 0) : 0;
    const besideM = carried
      ? along(
          carried.baseM,
          cross(carried.nose, carried.windward),
          beside.side * beside.offsetM * carried.scale,
        )
      : freeBaseM;
    const baseM: Vector3 = [
      freeBaseM[0] + (besideM[0] - freeBaseM[0]) * ride,
      freeBaseM[1] + (besideM[1] - freeBaseM[1]) * ride,
      freeBaseM[2] + (besideM[2] - freeBaseM[2]) * ride,
    ];
    const fromBase: Vector3 = [
      alone.positionM[0] - baseM[0],
      alone.positionM[1] - baseM[1],
      alone.positionM[2] - baseM[2],
    ];
    placed.set(model.vehicleId, {
      ...alone,
      baseM,
      positionFromBaseM: dot(fromBase, alone.nose) / alone.scale,
    });
  }

  // A booster and the rider it carried, side by side (sideBySideOf above):
  // each moved across the upright plane the booster flies in, one axis
  // for the two, to either side of its own position by half their spacing
  // (SIDE_BY_SIDE_PER_WIDTH), the booster to the side opposite its own
  // (cross of nose and windward), the rider to it. What rides on the
  // rider, as Dragon on Falcon 9's second stage, moves with it, as much
  // as it still rides. Each model is a few pixels off its marker while
  // held; the markers stay on the published positions.
  const moveAcross = (model: Sized, across: Vector3, byM: number) => {
    const one = placed.get(model.vehicleId);
    if (one === undefined) return;
    const baseM = along(one.baseM, across, byM);
    const fromBase: Vector3 = [
      one.positionM[0] - baseM[0],
      one.positionM[1] - baseM[1],
      one.positionM[2] - baseM[2],
    ];
    placed.set(model.vehicleId, {
      ...one,
      baseM,
      positionFromBaseM: dot(fromBase, one.nose) / one.scale,
    });
  };
  for (const rider of sized) {
    const pair = sideBySideOf(rider);
    const carried = pair && placed.get(pair.carrier.vehicleId);
    if (pair === undefined || carried === undefined) continue;
    // The booster's axis; past the end of its trajectory, as at rest on a
    // droneship, the axis it had at its last moment of flight, so that
    // the two do not step as it stands upright and its roll is taken
    // afresh (`lastFlying`): they stay side by side, the stage going on.
    const axisFrom = pair.carrier.lastFlying ?? carried;
    const across = cross(axisFrom.nose, axisFrom.windward);
    const halfM =
      (SIDE_BY_SIDE_PER_WIDTH *
        (pair.carrier.spec.radiusM + rider.spec.radiusM)) /
      2;
    moveAcross(pair.carrier, across, -halfM * pair.carrier.scale * pair.held);
    let share = pair.held;
    for (
      let above: Sized | undefined = rider;
      above !== undefined && share > 0;
      above = noseRiderOf(above)
    ) {
      if (above !== rider) share *= rides.get(above.vehicleId) ?? 0;
      moveAcross(above, across, halfM * above.scale * share);
    }
  }
  return sized.flatMap((model) => {
    const one = placed.get(model.vehicleId);
    return one === undefined ? [] : [one];
  });
}
