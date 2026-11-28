// The vehicle models there are, and which vehicle is drawn with which. The
// files are in static/models/, made by vehicle-model-files.ts from the
// dimensions in vehicle-dimensions.ts, which this reads too, so a model's
// file and the code that places it agree on how long the vehicle is. A
// vehicle with no model here keeps its marker. No CesiumJS.
//
// A known limit: the published mission file gives a vehicle's kind and its
// name, not what it is, so a model is chosen by those two. Every booster
// named "Super Heavy" and every ship named "Starship" is drawn with the
// Block 3 models, whichever block flew, since a mission file names no
// block: an earlier one is a meter or two shorter and has four grid fins.
// The project accepts that. Every Falcon 9 booster is drawn with its
// grid fins and legs, though one flown to be expended has neither, and
// every Falcon 9 second stage with the standard fairing, where a mission
// has a fairing separation (`vehicleModelsOf`). Choosing by what the
// vehicle is needs that published; until then the names in the mission
// records decide. The hand-written records and the generated missions use
// the same names (packages/flight-model/src/generating/
// assemble-mission-record.ts, VEHICLE_NAMES). Falcon Heavy's side boosters
// are told apart by their names, 1 and 2, which say nothing of which side
// each flew on: 1 is drawn on one side and 2 on the other; and so are SLS's
// solid rocket boosters. Every SLS is drawn as Block 1, and every vehicle
// named "Orion" with Orion's models, by the hand-written Artemis records'
// names; the payload named "Roman Space Telescope" with Roman's, by the
// hand-written Roman record's.
import {
  DRAGON,
  FALCON_9_BOOSTER,
  FALCON_9_SECOND_STAGE,
  FALCON_9_STAGE_IN_INTERSTAGE_M,
  FALCON_HEAVY,
  FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M,
  ORION_CREW_MODULE,
  ORION_CREW_MODULE_FROM_M,
  ORION_LAUNCH,
  ORION_LAUNCH_LENGTH_M,
  ORION_LENGTH_M,
  ORION_STOWED,
  ROMAN,
  SLS_CORE_STAGE,
  SLS_CORE_STAGE_WITH_ADAPTER_M,
  SLS_ICPS_WITH_ADAPTER_M,
  SLS_ORION_STAGE_ADAPTER,
  SLS_SOLID_ROCKET_BOOSTER,
  SLS_SOLID_ROCKET_BOOSTER_OFFSET_M,
  SLS_STACK,
  STARSHIP,
  SUPER_HEAVY,
} from "#lib/3d-view/vehicle-dimensions.js";
import type {
  BoosterUnpowered,
  FlownBy,
  OrientationKind,
} from "#lib/3d-view/vehicle-orientation.js";

export type VehicleModelId =
  | "super-heavy"
  | "starship"
  | "falcon-9-booster"
  | "falcon-9-second-stage"
  | "falcon-heavy-side-booster-1"
  | "falcon-heavy-side-booster-2"
  | "falcon-heavy-center-core"
  | "falcon-heavy-second-stage"
  | "dragon"
  | "sls-solid-rocket-booster-1"
  | "sls-solid-rocket-booster-2"
  | "sls-core-stage"
  | "sls-icps"
  | "orion-launch"
  | "orion-stowed"
  | "orion"
  | "orion-crew-module"
  | "roman";

/** The rockets whose vehicles have models. */
export type RocketId =
  "starship" | "falcon-9" | "falcon-9-dragon" | "falcon-heavy" | "sls";

/**
 * The node of Falcon 9's second stage's file that holds its fairing:
 * vehicle-model-files.ts names it so, and vehicle-models.ts hides it once
 * the fairing has gone.
 */
export const FAIRING_NODE_NAME = "payload fairing";

export interface VehicleModelSpec {
  readonly id: VehicleModelId;
  /** The file in static/models/. */
  readonly file: string;
  /** How long the vehicle is, from its engines to its nose, in meters. */
  readonly lengthM: number;
  /** Half its width, in meters. */
  readonly radiusM: number;
  /** Which rocket it is part of, whose stack sets its scale (ROCKET_STACK_LENGTH_M). */
  readonly rocket: RocketId;
  /**
   * A rocket that carries this model stands as tall at launch as this
   * other entry of ROCKET_STACK_LENGTH_M says, every one of its vehicles
   * drawn to that scale: Falcon 9 with Dragon, 64.9 m drawn, where Falcon 9
   * with its fairing is 70 m.
   */
  readonly stackWhenAboard?: RocketId;
  /** Which rules it is pointed by (vehicle-orientation.ts). */
  readonly orientation: OrientationKind;
  /** For a booster, how it is pointed with no power. */
  readonly boosterUnpowered?: BoosterUnpowered;
  /**
   * The model it rides with until they separate, if it rides with one: on
   * its nose, or beside it where `beside` is given.
   */
  readonly ridesOn?: VehicleModelId;
  /**
   * How far below its carrier's nose its base sits while it rides: its
   * engine inside the carrier's interstage. None if not given.
   */
  readonly ridesIntoM?: number;
  /**
   * For a model that rides beside its carrier, as a Falcon Heavy side
   * booster does beside the center core, which side and how far: its
   * middle this far from the carrier's, across the upright plane the
   * carrier flies in, to the carrier's side (1) or the other (-1), the two
   * bases level. Before they separate the published positions are one,
   * so the drawing puts it there (vehicle-model-placing.ts).
   */
  readonly beside?: { readonly side: 1 | -1; readonly offsetM: number };
  /**
   * For a booster, whether the rider it carried on its nose is drawn side
   * by side with it once the two are apart, while their models would
   * overlap (vehicle-model-placing.ts, SIDE_BY_SIDE_PER_WIDTH): given for
   * Falcon 9's booster and second stage. Not given for Super Heavy, whose
   * stack is left as it is, nor for SLS's core stage, which has no
   * trajectory after separation.
   */
  readonly sideBySideOnceApart?: true;
  /**
   * The share of its width it is drawn at, across its long axis only; its
   * whole width if not given. Falcon 9's second stage is drawn at 98%:
   * after separation the tail-first booster and the stage lie along one
   * line, each drawn kilometers long about its own position a few hundred
   * meters from the other's, and two bodies of the same width on one axis
   * have coinciding skins, which the depth test cannot tell apart, so the
   * two flickered in a stipple for some seconds (T+00:02:32 to about
   * T+00:02:38 on Starlink Group 10-42). Drawn 2% narrower, about 7 cm of
   * its 3.66 m, the stage's skin lies just inside the booster's wherever
   * the two overlap. The model's file keeps the sourced width.
   */
  readonly drawnWidthShare?: number;
  /**
   * A payload fairing it is drawn with until the mission's fairing
   * separation: the node of its file that holds it, and how long and how
   * wide the vehicle is with it.
   */
  readonly fairing?: {
    readonly node: string;
    readonly lengthM: number;
    readonly radiusM: number;
  };
  /**
   * For a vehicle drawn with one model after another, as Orion is, the
   * model that takes this one's place at a mission's event, from that
   * event's time (`vehicleModelsOf`, `shapes`): its id, the event's name,
   * and how far up this one the next one's base is, 0 where the two share
   * their base and one replaces the other in place.
   */
  readonly then?: {
    readonly id: VehicleModelId;
    readonly atEvent: string;
    readonly baseFromM: number;
  };
  /**
   * Which velocity it points along with no power, and takes its roll from
   * (vehicle-orientation.ts, FlownBy): over the ground, as every vehicle
   * that stays near Earth, where not given. Orion and the ICPS fly far out,
   * where the velocity over the ground is mostly the turning Earth's, 7 km/s
   * of it at 100 000 km, so that pointed by it Orion would turn once a day,
   * up to 172° from the way it goes: they point along their velocity in the
   * inertial frame (CoastVelocity, which says how that was measured).
   */
  readonly flownBy?: FlownBy;
}

const FALCON_9_LENGTH_M = FALCON_9_BOOSTER.sourced.lengthM.value;

/**
 * How far apart the middles of a booster and the rider it carried are
 * drawn while side by side (`sideBySideOnceApart`), for each meter of
 * their mean width: Falcon Heavy's spacing at launch, a side
 * booster's middle 4.27 m from the center core's, over the two cores'
 * widths, 3.66 m. So Falcon 9's booster and second stage, each 3.66 m
 * wide, are drawn 4.27 m apart; worked out by width so that a wider pair
 * would not overlap.
 */
export const SIDE_BY_SIDE_PER_WIDTH =
  FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M / FALCON_9_BOOSTER.sourced.diameterM.value;

const sideBooster = (
  id: "falcon-heavy-side-booster-1" | "falcon-heavy-side-booster-2",
  side: 1 | -1,
): VehicleModelSpec => ({
  id,
  file: "falcon-heavy-side-booster.glb",
  lengthM:
    FALCON_9_BOOSTER.sourced.stageLengthM.value +
    FALCON_HEAVY.judgedByEye.sideBoosterNoseConeM,
  radiusM: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
  rocket: "falcon-heavy",
  orientation: "booster",
  boosterUnpowered: "tail-first-whole-coast",
  ridesOn: "falcon-heavy-center-core",
  beside: { side, offsetM: FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M },
  // The two fly one path after they separate, until their boostback
  // burns part them, and only by hundreds of meters on NROL-97: drawn
  // kilometers long, two bodies of one width on one line have coinciding
  // skins that flicker (as Falcon 9's second stage's did, below). The
  // second is drawn 2% narrower, so its skin lies inside the first's.
  ...(side === -1 ? { drawnWidthShare: 0.98 } : {}),
});

const slsBooster = (
  id: "sls-solid-rocket-booster-1" | "sls-solid-rocket-booster-2",
  side: 1 | -1,
): VehicleModelSpec => ({
  id,
  file: "sls-solid-rocket-booster.glb",
  lengthM: SLS_SOLID_ROCKET_BOOSTER.sourced.lengthM.value,
  radiusM: SLS_SOLID_ROCKET_BOOSTER.sourced.diameterM.value / 2,
  rocket: "sls",
  orientation: "booster",
  ridesOn: "sls-core-stage",
  beside: { side, offsetM: SLS_SOLID_ROCKET_BOOSTER_OFFSET_M },
});

/**
 * Orion's four models, one after another by the missions' events, each
 * riding on the ICPS until its deployment: at launch under its abort system
 * until the abort system's jettison; with its wings stowed until they open;
 * with them out; and its crew module alone from the service module's
 * jettison. The first three share their base, the main engine's nozzle,
 * and one replaces another in place; the crew module's base is its heat
 * shield, ORION_CREW_MODULE_FROM_M up Orion (vehicle-models.md, "SLS and
 * Orion"). Orion points by the rules of a spacecraft (vehicle-orientation.ts)
 * and along its velocity in the inertial frame, flying far out.
 */
const orionShape = (
  id: "orion-launch" | "orion-stowed" | "orion" | "orion-crew-module",
  file: string,
  lengthM: number,
  radiusM: number,
  then?: VehicleModelSpec["then"],
): VehicleModelSpec => ({
  id,
  file,
  lengthM,
  radiusM,
  rocket: "sls",
  orientation: "spacecraft",
  flownBy: { coastVelocity: "inertial" },
  ridesOn: "sls-icps",
  // Its main engine's nozzle inside the Orion stage adapter (SLS_STACK).
  ridesIntoM:
    SLS_STACK.judgedByEye.icpsBaseM +
    SLS_ICPS_WITH_ADAPTER_M -
    SLS_STACK.judgedByEye.orionBaseM,
  ...(then === undefined ? {} : { then }),
});

export const VEHICLE_MODELS: Readonly<
  Record<VehicleModelId, VehicleModelSpec>
> = {
  "super-heavy": {
    id: "super-heavy",
    file: "super-heavy.glb",
    lengthM: SUPER_HEAVY.sourced.lengthM.value,
    radiusM: SUPER_HEAVY.sourced.diameterM.value / 2,
    rocket: "starship",
    orientation: "booster",
    boosterUnpowered: "nose-first-then-tail-first",
  },
  starship: {
    id: "starship",
    file: "starship.glb",
    lengthM: STARSHIP.sourced.lengthM.value,
    radiusM: STARSHIP.sourced.diameterM.value / 2,
    rocket: "starship",
    orientation: "ship",
    ridesOn: "super-heavy",
  },
  "falcon-9-booster": {
    id: "falcon-9-booster",
    file: "falcon-9-booster.glb",
    lengthM: FALCON_9_LENGTH_M,
    radiusM: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
    rocket: "falcon-9",
    orientation: "booster",
    boosterUnpowered: "tail-first-whole-coast",
    sideBySideOnceApart: true,
  },
  "falcon-9-second-stage": {
    id: "falcon-9-second-stage",
    file: "falcon-9-second-stage.glb",
    lengthM: FALCON_9_SECOND_STAGE.sourced.lengthM.value,
    radiusM: FALCON_9_SECOND_STAGE.sourced.diameterM.value / 2,
    rocket: "falcon-9",
    orientation: "upper-stage",
    ridesOn: "falcon-9-booster",
    ridesIntoM: FALCON_9_STAGE_IN_INTERSTAGE_M,
    drawnWidthShare: 0.98,
    fairing: {
      node: FAIRING_NODE_NAME,
      lengthM:
        FALCON_9_SECOND_STAGE.sourced.lengthM.value +
        FALCON_9_SECOND_STAGE.sourced.fairingLengthM.value,
      radiusM: FALCON_9_SECOND_STAGE.sourced.fairingDiameterM.value / 2,
    },
  },
  "falcon-heavy-side-booster-1": sideBooster("falcon-heavy-side-booster-1", 1),
  "falcon-heavy-side-booster-2": sideBooster("falcon-heavy-side-booster-2", -1),
  // The center core is drawn with Falcon 9's booster: the same shape.
  "falcon-heavy-center-core": {
    id: "falcon-heavy-center-core",
    file: "falcon-9-booster.glb",
    lengthM: FALCON_9_LENGTH_M,
    radiusM: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
    rocket: "falcon-heavy",
    orientation: "booster",
    boosterUnpowered: "tail-first-whole-coast",
    sideBySideOnceApart: true,
  },
  // And the second stage with Falcon 9's, on the center core's nose.
  "falcon-heavy-second-stage": {
    id: "falcon-heavy-second-stage",
    file: "falcon-9-second-stage.glb",
    lengthM: FALCON_9_SECOND_STAGE.sourced.lengthM.value,
    radiusM: FALCON_9_SECOND_STAGE.sourced.diameterM.value / 2,
    rocket: "falcon-heavy",
    orientation: "upper-stage",
    ridesOn: "falcon-heavy-center-core",
    ridesIntoM: FALCON_9_STAGE_IN_INTERSTAGE_M,
    drawnWidthShare: 0.98,
    fairing: {
      node: FAIRING_NODE_NAME,
      lengthM:
        FALCON_9_SECOND_STAGE.sourced.lengthM.value +
        FALCON_9_SECOND_STAGE.sourced.fairingLengthM.value,
      radiusM: FALCON_9_SECOND_STAGE.sourced.fairingDiameterM.value / 2,
    },
  },
  // Dragon, Crew and Cargo alike, on Falcon 9's second stage. It has no
  // trajectory in any mission yet, published or generated: it is drawn
  // on the stage until its deployment (vehicle-model-placing.ts,
  // positionsToPlace), and with a trajectory of its own would fly from
  // there, along its thrust under power and its velocity on a coast, as a
  // stage does (the project's proposal).
  dragon: {
    id: "dragon",
    file: "dragon.glb",
    lengthM: DRAGON.sourced.lengthM.value,
    radiusM: DRAGON.sourced.diameterM.value / 2,
    rocket: "falcon-9",
    stackWhenAboard: "falcon-9-dragon",
    orientation: "upper-stage",
    ridesOn: "falcon-9-second-stage",
  },
  // SLS: the two solid rocket boosters beside the core stage, bases level,
  // one to each side across the upright plane it flies in, as Falcon
  // Heavy's side boosters are; the ICPS on the core stage's nose, its
  // lower part inside the launch vehicle stage adapter; and Orion on the
  // ICPS. Each booster's and the core stage's published trajectory ends at
  // its separation, so none is drawn after it.
  "sls-solid-rocket-booster-1": slsBooster("sls-solid-rocket-booster-1", 1),
  "sls-solid-rocket-booster-2": slsBooster("sls-solid-rocket-booster-2", -1),
  "sls-core-stage": {
    id: "sls-core-stage",
    file: "sls-core-stage.glb",
    lengthM: SLS_CORE_STAGE_WITH_ADAPTER_M,
    radiusM: SLS_CORE_STAGE.sourced.diameterM.value / 2,
    rocket: "sls",
    orientation: "booster",
  },
  "sls-icps": {
    id: "sls-icps",
    file: "sls-icps.glb",
    lengthM: SLS_ICPS_WITH_ADAPTER_M,
    radiusM: SLS_ORION_STAGE_ADAPTER.sourced.diameterM.value / 2,
    rocket: "sls",
    orientation: "upper-stage",
    flownBy: { coastVelocity: "inertial" },
    ridesOn: "sls-core-stage",
    // The base of its hydrogen tank's cylinder on the adapter's top.
    ridesIntoM: SLS_CORE_STAGE_WITH_ADAPTER_M - SLS_STACK.judgedByEye.icpsBaseM,
  },
  "orion-launch": orionShape(
    "orion-launch",
    "orion-launch.glb",
    ORION_LAUNCH_LENGTH_M,
    ORION_LAUNCH.judgedByEye.panelsDiameterM / 2,
    {
      id: "orion-stowed",
      atEvent: "launch-abort-system-jettison",
      baseFromM: 0,
    },
  ),
  "orion-stowed": orionShape(
    "orion-stowed",
    "orion-stowed.glb",
    ORION_LENGTH_M,
    ORION_STOWED.sourced.diameterM.value / 2,
    { id: "orion", atEvent: "solar-arrays-open", baseFromM: 0 },
  ),
  // Drawn 2% narrower across its long axis, as Falcon 9's second stage is:
  // after its deployment it flies along one line with the ICPS, each drawn
  // kilometers long about its own position, and its crew module, 5.03 m
  // across, would lie just inside the Orion stage adapter's 5.4 m and the
  // ICPS's 5.1 m, where the depths tie (VehicleModelSpec, drawnWidthShare).
  orion: {
    ...orionShape(
      "orion",
      "orion.glb",
      ORION_LENGTH_M,
      ORION_CREW_MODULE.sourced.diameterM.value / 2,
      {
        id: "orion-crew-module",
        atEvent: "service-module-jettison",
        baseFromM: ORION_CREW_MODULE_FROM_M,
      },
    ),
    drawnWidthShare: 0.98,
  },
  "orion-crew-module": orionShape(
    "orion-crew-module",
    "orion-crew-module.glb",
    ORION_CREW_MODULE.sourced.lengthM.value,
    ORION_CREW_MODULE.sourced.diameterM.value / 2,
  ),
  // The Roman Space Telescope, deployed (vehicle-models.md, "Roman"). It
  // rides on nothing: its trajectory begins at its deployment, and before
  // that it is inside the fairing, so nothing of it is drawn until then.
  // It is drawn to its rocket's scale, Falcon Heavy's with its fairing, as
  // the stack rule has it, alone at L2 too: at the slider's start about
  // 19 px long far out and 25 px from 25 km, its marker beside it
  // (marker-beside.ts), rather than at a scale of its own once alone. It
  // points by the Sun (vehicle-orientation.ts, "observatory").
  roman: {
    id: "roman",
    file: "roman.glb",
    lengthM: ROMAN.sourced.lengthM.value,
    radiusM: ROMAN.sourced.widthM.value / 2,
    rocket: "falcon-heavy",
    orientation: "observatory",
  },
};

/**
 * Each rocket's stack at launch, base to nose: the models drawn in it,
 * each on the nose of the one below. Falcon Heavy's side boosters, beside
 * its center core, add nothing to its length.
 */
export const STACK_AT_LAUNCH: Readonly<
  Record<RocketId, readonly VehicleModelId[]>
> = {
  starship: ["super-heavy", "starship"],
  "falcon-9": ["falcon-9-booster", "falcon-9-second-stage"],
  "falcon-9-dragon": ["falcon-9-booster", "falcon-9-second-stage", "dragon"],
  "falcon-heavy": ["falcon-heavy-center-core", "falcon-heavy-second-stage"],
  sls: ["sls-core-stage", "sls-icps", "orion-launch"],
};

/**
 * How long a stack is drawn at launch, in meters: each model's length
 * less what of it is inside the one below, the top one with its fairing
 * where it has one. A model with another on its nose, as Falcon 9's second
 * stage under Dragon, is drawn without its fairing.
 */
function drawnStackLengthM(ids: readonly VehicleModelId[]): number {
  return ids.reduce((total, id, index) => {
    const spec = VEHICLE_MODELS[id];
    const top = index === ids.length - 1;
    const lengthM =
      top && spec.fairing !== undefined ? spec.fairing.lengthM : spec.lengthM;
    return total + lengthM - (index === 0 ? 0 : (spec.ridesIntoM ?? 0));
  }, 0);
}

/**
 * How long each rocket's whole stack is drawn at launch, in meters, from
 * the rims of its first stage's nozzles to the top of what it carries:
 * the length the size setting is for (vehicle-model-placing.ts,
 * `modelScale`), so that every vehicle of one rocket is drawn to one
 * scale and the stack is exactly the size asked for. Worked out from the
 * models drawn (STACK_AT_LAUNCH), and the one place each rocket's is kept.
 * Each is the real height, sourced, but one:
 *
 * - Starship: Super Heavy and the ship, 72.3 + 52.1 = 124.4 m, the total
 *   height Wikipedia's "SpaceX Starship" gives for Block 3 (its table of
 *   versions, read 2026-11-16).
 * - Falcon 9 with its fairing: 70 m, SpaceX's Falcon user's guide, the
 *   height "including both stages, interstage, and standard fairing"
 *   (vehicle-dimensions.ts, FALCON_9_HEIGHT_M), as the stage's engine is
 *   drawn 4.7 m into the interstage to make it.
 * - Falcon Heavy with its fairing: 70 m, Wikipedia's "Falcon Heavy" (its
 *   infobox, "229.6 ft", citing SpaceX's page; vehicle-dimensions.ts,
 *   FALCON_HEAVY), the same as Falcon 9's: its center core is a Falcon 9
 *   first stage and its second stage and fairing are Falcon 9's.
 * - Falcon 9 with Dragon: 64.9 m drawn, where the rocket is 65.7 m
 *   (vehicle-dimensions.ts, FALCON_9_DRAGON_HEIGHT_M): 0.8 m of it is not
 *   drawn. Scaled by the 64.9 m, the stack drawn is the size asked for.
 * - SLS with Orion under its launch abort system: 79.9 + 18.56 = 98.46 m
 *   drawn, the core stage and the ICPS with their adapters and Orion's
 *   launch shape as they stand on one another at launch (vehicle-
 *   dimensions.ts, SLS_STACK), from the core stage's nozzles to the abort
 *   system's tip; the abort system's 13.7 m is Pad Abort-1's 2010 figure,
 *   not Artemis's, and both joins are placeholders. Wikipedia's "Space
 *   Launch System" gives 98.1 m (322 ft). Orion is part of SLS's stack,
 *   and drawn to its scale throughout, alone too.
 */
export const ROCKET_STACK_LENGTH_M: Readonly<Record<RocketId, number>> = {
  starship: drawnStackLengthM(STACK_AT_LAUNCH.starship),
  "falcon-9": drawnStackLengthM(STACK_AT_LAUNCH["falcon-9"]),
  "falcon-9-dragon": drawnStackLengthM(STACK_AT_LAUNCH["falcon-9-dragon"]),
  "falcon-heavy": drawnStackLengthM(STACK_AT_LAUNCH["falcon-heavy"]),
  sls: drawnStackLengthM(STACK_AT_LAUNCH.sls),
};

/**
 * Whether a payload is a Dragon: its name says so, or it is the one
 * payload named in `nosecone-opening-start`. data/event-names.json gives
 * that event as "Dragon begins opening its nosecone in orbit, uncovering
 * its docking port", and it is on every Dragon mission saved (Crew-11
 * to 13, CRS-33 to 35) and on no other. The one payload: the generator gives the
 * event to every payload aboard, so where it names two, which is Dragon is
 * not known, and neither is taken for one. The generator names such a
 * payload "Dragon" by the same rule (packages/flight-model,
 * assemble-mission-record.ts); the event
 * is still read here, since a record generated before that rule names its
 * Dragon "Payload 1" until it is generated and published again.
 *
 * A known limit: a Dragon mission whose timeline has no
 * `nosecone-opening-start`, and whose Dragon's name does not say Dragon,
 * gets no Dragon drawn; its stage is drawn bare, with nothing on its nose.
 * And a Dragon recognized but with no `deployment` naming both it and the
 * stage is never drawn, having no carrier to ride until it parts; yet its
 * stack is still scaled as Falcon 9 with Dragon, 64.9 m, and the stage
 * drawn bare.
 */
function isDragon(
  vehicle: {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
  },
  vehicles: readonly { readonly id: string; readonly kind: string }[],
  events: readonly {
    readonly name: string;
    readonly vehicleIds: readonly string[];
  }[],
): boolean {
  if (vehicle.kind !== "payload") return false;
  if (/\bDragon\b/.test(vehicle.name)) return true;
  const payloads = new Set(
    vehicles.filter(({ kind }) => kind === "payload").map(({ id }) => id),
  );
  return events.some(({ name, vehicleIds }) => {
    if (name !== "nosecone-opening-start") return false;
    const named = vehicleIds.filter((id) => payloads.has(id));
    return named.length === 1 && named[0] === vehicle.id;
  });
}

/** The model a vehicle is drawn with, or undefined: it keeps its marker. */
function modelIdOf(
  vehicle: {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
  },
  vehicles: readonly { readonly id: string; readonly kind: string }[],
  events: readonly {
    readonly name: string;
    readonly vehicleIds: readonly string[];
  }[],
): VehicleModelId | undefined {
  return (
    vehicleModelFor(vehicle) ??
    (isDragon(vehicle, vehicles, events) ? "dragon" : undefined)
  );
}

/** The model a vehicle is drawn with by its kind and name alone. */
export function vehicleModelFor(vehicle: {
  readonly kind: string;
  readonly name: string;
}): VehicleModelId | undefined {
  const { kind, name } = vehicle;
  if (kind === "booster" && name === "Super Heavy") return "super-heavy";
  if (kind === "ship" && name === "Starship") return "starship";
  if (kind === "booster" && name === "Falcon 9 booster") {
    return "falcon-9-booster";
  }
  if (kind === "upper-stage" && name === "Falcon 9 second stage") {
    return "falcon-9-second-stage";
  }
  if (kind === "booster" && name === "Falcon Heavy side booster 1") {
    return "falcon-heavy-side-booster-1";
  }
  if (kind === "booster" && name === "Falcon Heavy side booster 2") {
    return "falcon-heavy-side-booster-2";
  }
  if (kind === "booster" && name === "Falcon Heavy center core") {
    return "falcon-heavy-center-core";
  }
  if (kind === "upper-stage" && name === "Falcon Heavy second stage") {
    return "falcon-heavy-second-stage";
  }
  if (kind === "booster" && name === "SLS solid rocket booster 1") {
    return "sls-solid-rocket-booster-1";
  }
  if (kind === "booster" && name === "SLS solid rocket booster 2") {
    return "sls-solid-rocket-booster-2";
  }
  if (kind === "booster" && name === "SLS core stage") return "sls-core-stage";
  if (kind === "upper-stage" && name === "Interim cryogenic propulsion stage") {
    return "sls-icps";
  }
  // Orion's first model; the others follow it by the mission's events.
  if (kind === "payload" && name === "Orion") return "orion-launch";
  if (kind === "payload" && name === "Roman Space Telescope") return "roman";
  return undefined;
}

/**
 * The events at which a rider parts from its carrier: those that
 * data/event-names.json marks `separatesVehicles` (hot staging, side
 * booster separation, stage separation), and the deployments that a
 * payload leaves its carrier at, the first of a batch's included, which
 * that file does not mark so, a payload's trajectory beginning there
 * instead. The catalog itself is not loaded by the site, being large:
 * vehicle-models-starlink-10-42.test.ts checks that the first three are
 * every event it marks so.
 */
export const PARTING_EVENTS: ReadonlySet<string> = new Set([
  "hot-staging",
  "side-booster-separation",
  "stage-separation",
  "deployment",
  "deployment-start",
]);

/**
 * For a vehicle whose model rides on a carrier, the carrier and the first
 * event in PARTING_EVENTS that names both, at which they part; undefined
 * for any other vehicle, or one with no such event, which is then never
 * drawn on its carrier. A vehicle with no trajectory of its own is drawn
 * on its carrier until that event, and not after (vehicle-models.ts); the
 * text view says so in its row (mission-to-show.ts).
 */
export function partingFromCarrier<
  Event extends {
    readonly name: string;
    readonly vehicleIds: readonly string[];
    readonly missionClockSeconds: number;
  },
>(
  vehicle: {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
  },
  vehicles: readonly {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
  }[],
  events: readonly Event[],
): { readonly carrierId: string; readonly event: Event } | undefined {
  const id = modelIdOf(vehicle, vehicles, events);
  const ridesOn = id === undefined ? undefined : VEHICLE_MODELS[id].ridesOn;
  if (ridesOn === undefined) return undefined;
  const carrier = vehicles.find((other) => vehicleModelFor(other) === ridesOn);
  if (carrier === undefined) return undefined;
  const event = events
    .filter(
      ({ name, vehicleIds, missionClockSeconds }) =>
        PARTING_EVENTS.has(name) &&
        vehicleIds.includes(vehicle.id) &&
        vehicleIds.includes(carrier.id) &&
        Number.isFinite(missionClockSeconds),
    )
    .sort((a, b) => a.missionClockSeconds - b.missionClockSeconds)[0];
  return event === undefined ? undefined : { carrierId: carrier.id, event };
}

export interface VehicleModelChoice {
  readonly id: VehicleModelId;
  /**
   * For a model with a fairing, the mission-clock time of the mission's
   * fairing separation, from which it is drawn bare. Undefined draws it
   * bare throughout: a mission with no fairing separation, as one that
   * flies Dragon, has no fairing to draw.
   */
  readonly fairingSeparationSeconds?: number;
  /**
   * For a model that rides on a carrier, the mission-clock time of the
   * first event in PARTING_EVENTS that names both vehicles. A vehicle with no
   * trajectory of its own, as NROL-97's second stage, is drawn on its
   * carrier until then, and not after (vehicle-models.ts).
   */
  readonly carrierSeparationSeconds?: number;
  /**
   * For a vehicle drawn with one model after another (VehicleModelSpec,
   * `then`), each model that takes the one before's place, in order, from
   * the mission-clock time of its event: the first is `id`. A model whose
   * event the mission does not have is never drawn, and the next takes the
   * place of the one before it.
   */
  readonly shapes?: readonly ModelShape[];
  /**
   * The mission's T-zero, in milliseconds since the Unix epoch, which
   * places the Sun: for a model pointed by the Sun ("observatory",
   * vehicle-orientation.ts), where undefined, as with no T-zero, draws it
   * pointed nowhere, so it keeps its marker; and for a model lit by the
   * Sun (vehicle-models.ts), where undefined lights it as in sunlight.
   */
  readonly tZeroMs?: number;
}

/** A model that takes another's place on a vehicle, from a time. */
export interface ModelShape {
  readonly id: VehicleModelId;
  readonly fromSeconds: number;
  /** How far up the model before its base is, in meters. */
  readonly baseFromM: number;
}

/**
 * The models of a mission's vehicles, by vehicle id; none for the rest.
 * `events` are the mission's events with their times: a model with a
 * fairing keeps it until the first `fairing-separation` that names its
 * vehicle; a model that rides on a carrier is told when they separate.
 * `tZeroMs`, the mission's T-zero, is handed to every model, for the Sun.
 */
export function vehicleModelsOf(
  vehicles: readonly {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
  }[],
  events: readonly {
    readonly name: string;
    readonly vehicleIds: readonly string[];
    readonly missionClockSeconds: number;
  }[] = [],
  tZeroMs?: number,
): Readonly<Record<string, VehicleModelChoice>> {
  const models: Record<string, VehicleModelChoice> = {};
  const firstOf = (
    named: (event: (typeof events)[number]) => boolean,
  ): number | undefined =>
    events
      .filter(
        (event) => named(event) && Number.isFinite(event.missionClockSeconds),
      )
      .map(({ missionClockSeconds }) => missionClockSeconds)
      .sort((a, b) => a - b)[0];
  for (const vehicle of vehicles) {
    const id = modelIdOf(vehicle, vehicles, events);
    if (id === undefined) continue;
    const parted = partingFromCarrier(vehicle, vehicles, events)?.event
      .missionClockSeconds;
    const separation =
      VEHICLE_MODELS[id].fairing === undefined
        ? undefined
        : events
            .filter(
              ({ name, vehicleIds, missionClockSeconds }) =>
                name === "fairing-separation" &&
                vehicleIds.includes(vehicle.id) &&
                Number.isFinite(missionClockSeconds),
            )
            .map(({ missionClockSeconds }) => missionClockSeconds)
            .sort((a, b) => a - b)[0];
    // Each model that follows, from its event; the next one's base is
    // counted up from the base of the one drawn before it.
    const shapes: ModelShape[] = [];
    let baseFromM = 0;
    for (
      let then = VEHICLE_MODELS[id].then;
      then !== undefined;
      then = VEHICLE_MODELS[then.id].then
    ) {
      const { atEvent } = then;
      baseFromM += then.baseFromM;
      const fromSeconds = firstOf(
        ({ name, vehicleIds }) =>
          name === atEvent && vehicleIds.includes(vehicle.id),
      );
      if (fromSeconds === undefined) continue;
      shapes.push({ id: then.id, fromSeconds, baseFromM });
      baseFromM = 0;
    }
    models[vehicle.id] = {
      id,
      ...(separation === undefined
        ? {}
        : { fairingSeparationSeconds: separation }),
      ...(parted === undefined ? {} : { carrierSeparationSeconds: parted }),
      ...(shapes.length === 0 ? {} : { shapes }),
      ...(tZeroMs !== undefined ? { tZeroMs } : {}),
    };
  }
  return models;
}
