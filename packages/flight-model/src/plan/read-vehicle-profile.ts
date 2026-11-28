import { LIMITS } from "../trajectory/limits";
import {
  describeValue,
  fail,
  readArray,
  readObject,
  readOneOf,
} from "../trajectory-file/read-json";
import type { EventCatalog } from "./event-catalog";
import {
  at,
  readDegreesAsRadians,
  readDistinctNames,
  readMissionClockSeconds,
  readName,
  readNonNegative,
  readNumberFromTo,
} from "./read-data";
import type {
  AfterSeparation,
  AimAboveEnd,
  CapsuleEntryProfile,
  LaunchPlanePosition,
  LaunchPlaneState,
  ProfileEvent,
  ProfileStretch,
  StretchBase,
  StretchEnd,
  StillTogether,
  ThrustLaw,
  VehicleProfile,
} from "./vehicle-profile";
import {
  BUILDER_PHASE_NAMES,
  endsOnDepartureOrbit,
  endsOnTargetOrbit,
} from "./vehicle-profile";

const ROOT = "profile";

const MOTIONS = [
  "powered",
  "unpowered",
  "powered-aiming",
  "landing-burn",
  "coasting",
  "powered-to-orbit",
  "powered-to-departure",
  "powered-deorbit",
  "descending",
  "gliding",
  "powered-ascent",
] as const;
type Motion = (typeof MOTIONS)[number];

/**
 * Motions with no drag of their own to give: those above the atmosphere,
 * and a descent from orbit, which takes the glide's after it.
 */
const MOTIONS_WITHOUT_DRAG: readonly Motion[] = [
  "coasting",
  "powered-to-orbit",
  "powered-to-departure",
  "powered-deorbit",
  "descending",
];

const STATE_KINDS = [
  "launch-pad",
  "given",
  "follows-from-flight",
  "aim",
  "planned-end",
  "target-orbit",
  "departure-orbit",
  "transfer-to-target-orbit",
  "aim-above-end",
  "within-phase",
] as const;

/**
 * The range of lift-to-drag ratios the reader accepts: from a vehicle that
 * makes no lift to more than a winged glider entering the atmosphere makes.
 */
const LIFT_TO_DRAG_RATIO = { min: 0, max: 3 };

/**
 * The range of speeds at which a glider's lift may fall to half: from one
 * that keeps its lift to the ground to one that loses it while hypersonic.
 */
const HALF_LIFT_SPEED_M_PER_S = { min: 0, max: 5_000 };

/**
 * The range of thrust-to-weight ratios at an ascent's start: an upper
 * stage lit high up can start below one, and no rocket starts above ten.
 */
const THRUST_TO_WEIGHT = { min: 0.1, max: 10 };

/**
 * The range of propellant fractions an ascent may burn: more than none,
 * and less than all of the vehicle.
 */
const PROPELLANT_FRACTION = { min: 0.01, max: 0.99 };

/**
 * The range of specific impulses in vacuum a burn's engine may have: from
 * below any liquid-fuelled engine's to above a hydrogen engine's.
 */
const SPECIFIC_IMPULSE_S = { min: 100, max: 500 };

/**
 * The range of ballistic coefficients the reader accepts. A parachute or a
 * light capsule is at the bottom, a dense stage falling end on at the top;
 * a value outside it is a slip of the pen, such as a missing zero.
 */
const BALLISTIC_COEFFICIENT_KG_PER_M2 = { min: 100, max: 1_000_000 };

/** An event entry as written, before entries are joined into stretches. */
interface Entry {
  readonly path: string;
  readonly event: ProfileEvent;
  readonly phaseBefore?: {
    readonly name: string;
    readonly motion: Motion;
    /** Absent for a motion above the atmosphere. */
    readonly ballisticCoefficientKgPerM2?: number;
    /** Present for a glide only. */
    readonly largestLiftToDragRatio?: number;
    readonly halfLiftSpeedMPerS?: number;
    /** Present for a powered ascent only. */
    readonly thrust?: ThrustLaw;
    /**
     * Present for a burn onto a departure orbit, and for a powered phase
     * that asks for steady thrust (`steadyThrust`).
     */
    readonly specificImpulseS?: number;
    /** A powered phase's `"thrust": "steady"`. */
    readonly steadyThrust?: true;
  };
  readonly state:
    | {
        readonly kind:
          | "launch-pad"
          | "follows-from-flight"
          | "target-orbit"
          | "departure-orbit"
          | "within-phase";
      }
    | { readonly kind: "given"; readonly state: LaunchPlaneState }
    | { readonly kind: "planned-end"; readonly heightAboveSiteM: number }
    | { readonly kind: "aim"; readonly position: LaunchPlanePosition }
    | { readonly kind: "transfer-to-target-orbit"; readonly altitudeM: number }
    | { readonly kind: "aim-above-end"; readonly aim: AimAboveEnd };
}

function readLaunchPlanePosition(
  json: Readonly<Record<string, unknown>>,
  path: string,
): LaunchPlanePosition {
  return {
    altitudeM: readNumberFromTo(json.altitudeM, `${path}.altitudeM`, {
      min: 0,
      max: LIMITS.maxPositionComponentM,
    }),
    downrangeDistanceM: readNumberFromTo(
      json.downrangeDistanceM,
      `${path}.downrangeDistanceM`,
      // Half way round the Earth either way.
      { min: -20_000_000, max: 20_000_000 },
    ),
  };
}

function readState(value: unknown, path: string): Entry["state"] {
  const kind = readOneOf(
    readObject(value, path, ["kind"]).kind,
    `${path}.kind`,
    STATE_KINDS,
  );
  switch (kind) {
    case "launch-pad":
    case "follows-from-flight":
    case "target-orbit":
    case "departure-orbit":
    case "within-phase":
      return { kind };
    case "aim-above-end": {
      const json = readObject(
        value,
        path,
        ["kind", "heightAboveSiteM", "downrangeOfSiteM"],
        ["offsetAlong"],
      );
      return {
        kind,
        aim: {
          heightAboveSiteM: readNumberFromTo(
            json.heightAboveSiteM,
            `${path}.heightAboveSiteM`,
            { min: 0, max: 100_000 },
          ),
          downrangeOfSiteM: readNumberFromTo(
            json.downrangeOfSiteM,
            `${path}.downrangeOfSiteM`,
            { min: -100_000, max: 100_000 },
          ),
          ...(json.offsetAlong === undefined
            ? {}
            : {
                offsetAlong: readOneOf(
                  json.offsetAlong,
                  `${path}.offsetAlong`,
                  ["launch-direction", "approach"],
                ),
              }),
        },
      };
    }
    case "transfer-to-target-orbit": {
      const json = readObject(value, path, ["kind", "altitudeM"]);
      return {
        kind,
        altitudeM: readNumberFromTo(json.altitudeM, `${path}.altitudeM`, {
          min: 0,
          max: LIMITS.maxPositionComponentM,
        }),
      };
    }
    case "aim": {
      const json = readObject(value, path, [
        "kind",
        "altitudeM",
        "downrangeDistanceM",
      ]);
      return { kind, position: readLaunchPlanePosition(json, path) };
    }
    case "given": {
      const json = readObject(value, path, [
        "kind",
        "altitudeM",
        "downrangeDistanceM",
        "groundRelativeSpeedMPerS",
        "flightPathAngleDeg",
      ]);
      return {
        kind,
        state: {
          ...readLaunchPlanePosition(json, path),
          groundRelativeSpeedMPerS: readNonNegative(
            json.groundRelativeSpeedMPerS,
            `${path}.groundRelativeSpeedMPerS`,
          ),
          flightPathAngleRad: readDegreesAsRadians(
            json.flightPathAngleDeg,
            `${path}.flightPathAngleDeg`,
            { min: -90, max: 90 },
          ),
        },
      };
    }
    case "planned-end": {
      const json = readObject(value, path, ["kind", "heightAboveSiteM"]);
      return {
        kind,
        heightAboveSiteM: readNonNegative(
          json.heightAboveSiteM,
          `${path}.heightAboveSiteM`,
        ),
      };
    }
  }
}

function readEntry(
  value: unknown,
  path: string,
  eventCatalog: EventCatalog,
  vehicleKinds: readonly string[],
): Entry {
  const json = readObject(
    value,
    path,
    ["event", "typicalMissionClockSeconds", "state"],
    ["phaseBefore"],
  );
  const name = readName(json.event, `${path}.event`);
  const canonical = eventCatalog.events.get(name);
  if (canonical === undefined) {
    fail(`${path}.event`, `"${name}" is not a canonical event name`);
  }
  if (!canonical.carriedByTrajectory) {
    fail(
      `${path}.event`,
      `"${name}" is not carried by trajectories, so a profile gives no state for it`,
    );
  }
  if (!vehicleKinds.some((kind) => canonical.vehicleKinds.includes(kind))) {
    fail(
      `${path}.event`,
      `"${name}" concerns only ${canonical.vehicleKinds.join(", ")}, not ${vehicleKinds.join(" or ")}`,
    );
  }
  const event: ProfileEvent = {
    name,
    typicalMissionClockSeconds: readMissionClockSeconds(
      json.typicalMissionClockSeconds,
      `${path}.typicalMissionClockSeconds`,
    ),
  };
  const state = readState(json.state, `${path}.state`);
  if (json.phaseBefore === undefined) return { path, event, state };

  const phasePath = `${path}.phaseBefore`;
  const motion = readOneOf(
    readObject(json.phaseBefore, phasePath, ["name", "motion"]).motion,
    `${phasePath}.motion`,
    MOTIONS,
  );
  const airless = MOTIONS_WITHOUT_DRAG.includes(motion);
  const gliding = motion === "gliding";
  const ascending = motion === "powered-ascent";
  const departing = motion === "powered-to-departure";
  // A powered phase may ask for steady thrust, the only kind it can ask
  // for: without the key it is the path whose acceleration changes steadily.
  const thrust = readObject(json.phaseBefore, phasePath, [], ["thrust"]).thrust;
  if (thrust !== undefined && motion !== "powered") {
    fail(
      `${phasePath}.thrust`,
      `only a "powered" phase, between two given states, can ask for its thrust, not ${motion === "unpowered" ? "an" : "a"} "${motion}" one`,
    );
  }
  const steady = thrust !== undefined;
  if (steady) readOneOf(thrust, `${phasePath}.thrust`, ["steady"]);
  if (
    airless &&
    Object.hasOwn(json.phaseBefore as object, "ballisticCoefficientKgPerM2")
  ) {
    fail(
      `${phasePath}.ballisticCoefficientKgPerM2`,
      motion === "descending"
        ? 'a "descending" phase is flown with the drag of the glide after it, so it has none of its own'
        : `a "${motion}" phase is flown above the atmosphere, so it has no drag to give`,
    );
  }
  const phase = readObject(json.phaseBefore, phasePath, [
    "name",
    "motion",
    ...(airless ? [] : ["ballisticCoefficientKgPerM2"]),
    ...(gliding ? ["largestLiftToDragRatio", "halfLiftSpeedMPerS"] : []),
    ...(ascending ? ["thrustToWeightAtStart", "propellantFractionBurned"] : []),
    ...(departing || steady ? ["specificImpulseS"] : []),
  ]);
  return {
    path,
    event,
    state,
    phaseBefore: {
      name: readOneOf(phase.name, `${phasePath}.name`, BUILDER_PHASE_NAMES),
      motion,
      ...(airless
        ? {}
        : {
            ballisticCoefficientKgPerM2: readNumberFromTo(
              phase.ballisticCoefficientKgPerM2,
              `${phasePath}.ballisticCoefficientKgPerM2`,
              BALLISTIC_COEFFICIENT_KG_PER_M2,
            ),
          }),
      ...(gliding
        ? {
            largestLiftToDragRatio: readNumberFromTo(
              phase.largestLiftToDragRatio,
              `${phasePath}.largestLiftToDragRatio`,
              LIFT_TO_DRAG_RATIO,
            ),
            halfLiftSpeedMPerS: readNumberFromTo(
              phase.halfLiftSpeedMPerS,
              `${phasePath}.halfLiftSpeedMPerS`,
              HALF_LIFT_SPEED_M_PER_S,
            ),
          }
        : {}),
      ...(ascending
        ? {
            thrust: {
              thrustToWeightAtStart: readNumberFromTo(
                phase.thrustToWeightAtStart,
                `${phasePath}.thrustToWeightAtStart`,
                THRUST_TO_WEIGHT,
              ),
              propellantFractionBurned: readNumberFromTo(
                phase.propellantFractionBurned,
                `${phasePath}.propellantFractionBurned`,
                PROPELLANT_FRACTION,
              ),
            },
          }
        : {}),
      ...(departing || steady
        ? {
            specificImpulseS: readNumberFromTo(
              phase.specificImpulseS,
              `${phasePath}.specificImpulseS`,
              SPECIFIC_IMPULSE_S,
            ),
          }
        : {}),
      ...(steady ? { steadyThrust: true as const } : {}),
    },
  };
}

function readEntries(
  value: unknown,
  path: string,
  eventCatalog: EventCatalog,
  vehicleKinds: readonly string[],
): readonly Entry[] {
  return readArray(value, path).map((entry, index) =>
    readEntry(entry, at(path, index), eventCatalog, vehicleKinds),
  );
}

function wrongState(entry: Entry, expected: string): never {
  const phase = entry.phaseBefore;
  const after =
    phase === undefined
      ? "no phase"
      : `${phase.motion === "unpowered" ? "an" : "a"} ${phase.motion} phase`;
  return fail(
    `${entry.path}.state.kind`,
    `after ${after} the state must be ${expected}, got "${entry.state.kind}"`,
  );
}

function stretchEnd(
  entry: Entry,
  phase: NonNullable<Entry["phaseBefore"]>,
): StretchEnd {
  return { phaseName: phase.name, to: entry.event };
}

function stretchBase(
  entry: Entry,
  phase: NonNullable<Entry["phaseBefore"]>,
): StretchBase {
  return {
    ...stretchEnd(entry, phase),
    // Every motion in the air has one; the reader made sure of it.
    ballisticCoefficientKgPerM2:
      phase.ballisticCoefficientKgPerM2 ?? Number.NaN,
  };
}

/**
 * The entries from `index` on that fall within the phase ending at the
 * next entry with a phase, and that entry's index.
 */
function passedFrom(
  entries: readonly Entry[],
  index: number,
): { readonly passes: readonly ProfileEvent[]; readonly next: number } {
  const passes: ProfileEvent[] = [];
  let next = index;
  while (entries[next]?.state.kind === "within-phase") {
    const entry = entries[next];
    if (entry?.phaseBefore !== undefined) {
      fail(
        `${entry.path}.phaseBefore`,
        'an event "within-phase" falls inside the phase that ends at the next event, so it has no phase of its own',
      );
    }
    passes.push(entry?.event ?? { name: "", typicalMissionClockSeconds: 0 });
    next += 1;
  }
  return { passes, next };
}

/** The motions whose phase an event may fall within. */
const PASSABLE: readonly Motion[] = [
  "coasting",
  "landing-burn",
  "gliding",
  "powered-ascent",
];

/**
 * Joins event entries into stretches, checking that each state fits the
 * motion before it: a powered phase ends at a given state, an unpowered
 * phase or a coast at a state that follows from the flight, an aiming burn
 * at a state that follows from it before an unpowered fall to an aim, in
 * the launch plane or above the planned end, an
 * insertion burn on the target orbit, a deorbit burn at a state that
 * follows from it before a coast to the atmosphere and a glide to an aim
 * above the end, and a landing burn at the planned end. An event within a
 * phase goes with the stretch that ends after it, which must be a coast, a
 * glide, a landing burn or a powered ascent.
 */
function stretchesOf(entries: readonly Entry[]): readonly ProfileStretch[] {
  const stretches: ProfileStretch[] = [];
  let index = 0;
  while (index < entries.length) {
    const { passes, next } = passedFrom(entries, index);
    const entry = entries[next];
    if (entry === undefined) {
      fail(
        entries[index]?.path ?? "",
        'an event "within-phase" must come before the event that ends its phase',
      );
    }
    index = next;
    const phase = entry.phaseBefore;
    if (phase === undefined) {
      fail(
        entry.path,
        'needs "phaseBefore", the phase that ends at this event',
      );
    }
    if (passes.length > 0 && !PASSABLE.includes(phase.motion)) {
      fail(
        entries[index - passes.length]?.path ?? entry.path,
        `an event can fall within a coasting, gliding, landing-burn or powered-ascent phase only, not ${phase.motion === "unpowered" ? "an" : "a"} ${phase.motion} one`,
      );
    }
    const { state } = entry;
    switch (phase.motion) {
      case "powered":
        if (state.kind !== "given") wrongState(entry, '"given"');
        stretches.push({
          kind: "powered",
          ...stretchBase(entry, phase),
          endState: state.state,
          ...(phase.steadyThrust === true
            ? {
                steadyThrust: {
                  specificImpulseS: phase.specificImpulseS ?? Number.NaN,
                },
              }
            : {}),
        });
        break;
      case "landing-burn":
        if (state.kind !== "planned-end") wrongState(entry, '"planned-end"');
        stretches.push({
          kind: "landing-burn",
          ...stretchBase(entry, phase),
          passes,
          heightAboveSiteM: state.heightAboveSiteM,
        });
        break;
      case "coasting":
        if (state.kind !== "follows-from-flight") {
          wrongState(entry, '"follows-from-flight"');
        }
        stretches.push({
          kind: "coasting",
          ...stretchEnd(entry, phase),
          passes,
        });
        break;
      case "powered-to-orbit":
        if (state.kind !== "target-orbit") wrongState(entry, '"target-orbit"');
        stretches.push({
          kind: "powered-to-orbit",
          ...stretchEnd(entry, phase),
        });
        break;
      case "powered-to-departure":
        if (state.kind !== "departure-orbit") {
          wrongState(entry, '"departure-orbit"');
        }
        stretches.push({
          kind: "powered-to-departure",
          ...stretchEnd(entry, phase),
          specificImpulseS: phase.specificImpulseS ?? Number.NaN,
        });
        break;
      case "gliding":
      case "descending":
        fail(
          `${entry.path}.phaseBefore.motion`,
          `a "${phase.motion}" phase must follow a "powered-deorbit" phase, as its descent and glide`,
        );
        break;
      case "powered-ascent": {
        const coast = entries[index + 1];
        const burn = entries[index + 2];
        if (
          state.kind !== "transfer-to-target-orbit" ||
          coast?.phaseBefore?.motion !== "coasting" ||
          coast.state.kind !== "follows-from-flight" ||
          (burn?.phaseBefore?.motion !== "powered-to-orbit" &&
            burn?.phaseBefore?.motion !== "powered-to-departure")
        ) {
          fail(
            entry.path,
            'a "powered-ascent" phase must end at a "transfer-to-target-orbit" state, followed by a "coasting" phase and a "powered-to-orbit" or "powered-to-departure" burn, which the transfer aims at',
          );
        }
        stretches.push({
          kind: "powered-ascent",
          ...stretchBase(entry, phase),
          passes,
          thrust: phase.thrust ?? {
            thrustToWeightAtStart: Number.NaN,
            propellantFractionBurned: Number.NaN,
          },
          endAltitudeM: state.altitudeM,
        });
        break;
      }
      case "unpowered":
        if (state.kind === "aim" || state.kind === "aim-above-end") {
          fail(
            `${entry.path}.state.kind`,
            'an unpowered fall can end at an aim only after a "powered-aiming" phase, which aims it',
          );
        }
        if (state.kind !== "follows-from-flight") {
          wrongState(entry, '"follows-from-flight"');
        }
        stretches.push({ kind: "unpowered", ...stretchBase(entry, phase) });
        break;
      case "powered-aiming": {
        if (state.kind !== "follows-from-flight") {
          wrongState(entry, '"follows-from-flight"');
        }
        const fall = entries[index + 1];
        const fallPhase = fall?.phaseBefore;
        const aimed = fall?.state;
        if (
          fall === undefined ||
          fallPhase?.motion !== "unpowered" ||
          (aimed?.kind !== "aim" && aimed?.kind !== "aim-above-end")
        ) {
          fail(
            entry.path,
            'a "powered-aiming" phase must be followed by an unpowered phase ending at an "aim" or "aim-above-end" state',
          );
        }
        stretches.push({
          kind: "powered-aiming",
          burn: stretchBase(entry, phase),
          fall: {
            ...stretchBase(fall, fallPhase),
            aim:
              aimed.kind === "aim"
                ? { kind: "launch-plane", position: aimed.position }
                : { kind: "above-end", aboveEnd: aimed.aim },
          },
        });
        index += 1;
        break;
      }
      case "powered-deorbit": {
        if (state.kind !== "follows-from-flight") {
          wrongState(entry, '"follows-from-flight"');
        }
        const descent = entries[index + 1];
        const descentPhase = descent?.phaseBefore;
        const glided = passedFrom(entries, index + 2);
        const glide = entries[glided.next];
        const glidePhase = glide?.phaseBefore;
        if (
          descent === undefined ||
          descentPhase?.motion !== "descending" ||
          descent.state.kind !== "follows-from-flight" ||
          glide === undefined ||
          glidePhase?.motion !== "gliding" ||
          glide.state.kind !== "aim-above-end"
        ) {
          fail(
            entry.path,
            'a "powered-deorbit" phase must be followed by a "descending" phase ending at a state that follows from the flight, then a "gliding" phase ending at an "aim-above-end" state',
          );
        }
        if (glide.state.aim.offsetAlong === "approach") {
          fail(
            `${glide.path}.state.offsetAlong`,
            'an offset along the "approach" is for a fall aimed by an aimed burn; a glide\'s aim is offset along the "launch-direction"',
          );
        }
        stretches.push({
          kind: "deorbit-and-glide",
          burn: stretchEnd(entry, phase),
          descent: stretchEnd(descent, descentPhase),
          glide: {
            ...stretchBase(glide, glidePhase),
            passes: glided.passes,
            largestLiftToDragRatio:
              glidePhase.largestLiftToDragRatio ?? Number.NaN,
            halfLiftSpeedMPerS: glidePhase.halfLiftSpeedMPerS ?? Number.NaN,
            aim: glide.state.aim,
          },
        });
        index = glided.next;
        break;
      }
    }
    index += 1;
  }
  return stretches;
}

/**
 * Event names distinct, typical times strictly increasing. Names need only
 * be distinct from `from` on: entries before it belong to vehicles flying
 * together up to an earlier separation, and one name can stand for two
 * events of a rocket, as Falcon Heavy's side boosters' main engine cutoff
 * and its center core's.
 */
function checkOrder(entries: readonly Entry[], from = 0): void {
  entries.forEach((entry, index) => {
    const before = entries.slice(0, index);
    if (
      index >= from &&
      before.slice(from).some(({ event }) => event.name === entry.event.name)
    ) {
      fail(`${entry.path}.event`, `"${entry.event.name}" is listed twice`);
    }
    const previous = before.at(-1);
    if (
      previous !== undefined &&
      entry.event.typicalMissionClockSeconds <=
        previous.event.typicalMissionClockSeconds
    ) {
      fail(
        `${entry.path}.typicalMissionClockSeconds`,
        `is ${String(entry.event.typicalMissionClockSeconds)} s, not after "${previous.event.name}" at ${String(previous.event.typicalMissionClockSeconds)} s`,
      );
    }
  });
}

function readAfterSeparation(
  value: unknown,
  path: string,
  kind: string,
  before: readonly Entry[],
  eventCatalog: EventCatalog,
): AfterSeparation {
  const json = readObject(value, path, ["events"], ["notYetWritten"]);
  const entries = readEntries(json.events, `${path}.events`, eventCatalog, [
    kind,
  ]);
  checkOrder([...before, ...entries], before.length);
  entries.forEach((entry) => {
    if (before.some(({ event }) => event.name === entry.event.name)) {
      fail(`${entry.path}.event`, `"${entry.event.name}" is listed twice`);
    }
  });
  const stretches = stretchesOf(entries);
  entries.slice(0, -1).forEach((entry) => {
    if (entry.state.kind === "planned-end") {
      fail(`${entry.path}.state.kind`, '"planned-end" must be the last state');
    }
  });

  if (json.notYetWritten === undefined) {
    if (
      entries.length > 0 &&
      entries.at(-1)?.state.kind !== "planned-end" &&
      !endsOnTargetOrbit(stretches) &&
      !endsOnDepartureOrbit(stretches)
    ) {
      fail(
        `${path}.events`,
        'must end at a "planned-end" state, or in a "coasting" phase on the target orbit after a "powered-to-orbit" burn or on the departure orbit after a "powered-to-departure" burn, or be empty, for a vehicle whose trajectory ends at its last separation, or list what is missing in "notYetWritten"',
      );
    }
    return { stretches, notYetWritten: [] };
  }
  const gapPath = `${path}.notYetWritten.events`;
  const gap = readObject(json.notYetWritten, `${path}.notYetWritten`, [
    "events",
  ]);
  const notYetWritten = readDistinctNames(gap.events, gapPath);
  notYetWritten.forEach((name, index) => {
    if (!eventCatalog.events.has(name)) {
      fail(at(gapPath, index), `"${name}" is not a canonical event name`);
    }
    if (entries.some(({ event }) => event.name === name)) {
      fail(at(gapPath, index), `"${name}" has a state in ${path}.events`);
    }
  });
  return { stretches, notYetWritten };
}

/**
 * The profile's roles (`roles`), each with its vehicle kind: names that
 * tell vehicles of one kind apart where they fly differently. A role is
 * not itself a vehicle kind, so the two cannot be confused.
 */
function readRoles(
  value: unknown,
  eventCatalog: EventCatalog,
): ReadonlyMap<string, string> {
  const roles = new Map<string, string>();
  if (value === undefined) return roles;
  const path = `${ROOT}.roles`;
  readObject(value, path, []);
  const json = value as Readonly<Record<string, unknown>>;
  for (const role of Object.keys(json)) {
    const rolePath = `${path}.${role}`;
    readName(role, rolePath);
    if (eventCatalog.vehicleKinds.has(role)) {
      fail(
        rolePath,
        `"${role}" is a vehicle kind of the event-name mapping, so it cannot also be a role`,
      );
    }
    const kind = readName(
      readObject(json[role], rolePath, ["kind"]).kind,
      `${rolePath}.kind`,
    );
    if (!eventCatalog.vehicleKinds.has(kind)) {
      fail(
        `${rolePath}.kind`,
        `"${kind}" is not a vehicle kind of the event-name mapping`,
      );
    }
    roles.set(role, kind);
  }
  return roles;
}

/**
 * Checks the entries of vehicles flying together up to a separation: no
 * launch pad but at liftoff, no planned end, and a last event at which
 * vehicles separate.
 */
function checkTogether(
  entries: readonly Entry[],
  eventsPath: string,
  eventCatalog: EventCatalog,
): Entry {
  entries.forEach((entry, index) => {
    if (index === 0 && entry.state.kind === "launch-pad") return;
    if (entry.state.kind === "launch-pad") {
      fail(`${entry.path}.state.kind`, '"launch-pad" must be the first state');
    }
    if (entry.state.kind === "planned-end") {
      fail(
        `${entry.path}.state.kind`,
        '"planned-end" belongs to a vehicle after separation',
      );
    }
  });
  const separation = entries.at(-1);
  if (
    separation === undefined ||
    eventCatalog.events.get(separation.event.name)?.separatesVehicles !== true
  ) {
    fail(
      eventsPath,
      "must end at an event at which the vehicles separate (separatesVehicles in the event-name mapping)",
    );
  }
  return separation;
}

/**
 * Reads a vehicle profile (`data/vehicle-profiles/<profile>.json`, parsed).
 * Throws a `MalformedTrajectoriesError` naming the first problem and where
 * it is, with paths starting `profile`. Besides the shape of each value, it
 * rejects an event that is not canonical, not carried by trajectories or
 * not of the vehicle's kind; events out of order or listed twice; a profile
 * that does not start at rest on the launch pad or whose vehicles do not
 * fly together until an event at which they separate; vehicles flying on
 * together after it (`stillTogether`) that are fewer than two, were not
 * flying together before, or do not fly on to an event at which they
 * separate; a role that is a vehicle kind or whose kind is not one; and a
 * state that does not fit the motion before it (see `ProfileStretch`); and
 * a ballistic coefficient outside 100 to 1 000 000 kg/m². A vehicle's
 * profile must end at its planned end, or in a coast on the target orbit
 * after a burn into it, or list the events it does not cover yet in
 * `notYetWritten`, or be empty, where its trajectory ends at its last
 * separation. Each vehicle is keyed by its role, or by its kind where the
 * profile gives that kind no roles, and every kind flying together has a
 * vehicle. Keys this reader does not need, such as sources and reasoning,
 * are ignored.
 */
/**
 * A capsule's entry figures (`capsuleEntry`): each a number in the range a
 * capsule's can have, the main parachutes opening below the drogues, and
 * the splashdown's speeds in order.
 */
function readCapsuleEntry(value: unknown, path: string): CapsuleEntryProfile {
  const json = readObject(value, path, [
    "ballisticCoefficientKgPerM2",
    "largestLiftToDragRatio",
    "drogueParachutes",
    "mainParachutes",
    "splashdownSpeedMPerS",
  ]);
  const droguePath = `${path}.drogueParachutes`;
  const drogue = readObject(json.drogueParachutes, droguePath, [
    "openingAltitudeM",
    "ballisticCoefficientKgPerM2",
  ]);
  const mainPath = `${path}.mainParachutes`;
  const main = readObject(json.mainParachutes, mainPath, [
    "openingAltitudeM",
    "inflationSeconds",
  ]);
  const speedPath = `${path}.splashdownSpeedMPerS`;
  const speed = readObject(json.splashdownSpeedMPerS, speedPath, [
    "min",
    "max",
  ]);
  const altitude = { min: 0, max: 100_000 };
  const entry: CapsuleEntryProfile = {
    ballisticCoefficientKgPerM2: readNumberFromTo(
      json.ballisticCoefficientKgPerM2,
      `${path}.ballisticCoefficientKgPerM2`,
      BALLISTIC_COEFFICIENT_KG_PER_M2,
    ),
    largestLiftToDragRatio: readNumberFromTo(
      json.largestLiftToDragRatio,
      `${path}.largestLiftToDragRatio`,
      LIFT_TO_DRAG_RATIO,
    ),
    drogueOpeningAltitudeM: readNumberFromTo(
      drogue.openingAltitudeM,
      `${droguePath}.openingAltitudeM`,
      altitude,
    ),
    drogueBallisticCoefficientKgPerM2: readNumberFromTo(
      drogue.ballisticCoefficientKgPerM2,
      `${droguePath}.ballisticCoefficientKgPerM2`,
      BALLISTIC_COEFFICIENT_KG_PER_M2,
    ),
    mainOpeningAltitudeM: readNumberFromTo(
      main.openingAltitudeM,
      `${mainPath}.openingAltitudeM`,
      altitude,
    ),
    mainInflationSeconds: readNumberFromTo(
      main.inflationSeconds,
      `${mainPath}.inflationSeconds`,
      { min: 0, max: 600 },
    ),
    splashdownSpeedMPerS: {
      min: readNumberFromTo(speed.min, `${speedPath}.min`, {
        min: 0,
        max: 1000,
      }),
      max: readNumberFromTo(speed.max, `${speedPath}.max`, {
        min: 0,
        max: 1000,
      }),
    },
  };
  if (!(entry.mainOpeningAltitudeM < entry.drogueOpeningAltitudeM)) {
    fail(
      `${mainPath}.openingAltitudeM`,
      "must be below the altitude at which the drogue parachutes open",
    );
  }
  if (!(entry.splashdownSpeedMPerS.min < entry.splashdownSpeedMPerS.max)) {
    fail(speedPath, '"min" must be less than "max"');
  }
  return entry;
}

export function readVehicleProfile(
  json: unknown,
  eventCatalog: EventCatalog,
): VehicleProfile {
  const file = readObject(
    json,
    ROOT,
    ["id", "rocket", "beforeSeparation", "afterSeparation"],
    ["roles", "capsuleEntry"],
  );
  const roles = readRoles(file.roles, eventCatalog);
  const beforePath = `${ROOT}.beforeSeparation`;
  const beforeJson = readObject(
    file.beforeSeparation,
    beforePath,
    ["vehicleKinds", "events"],
    ["stillTogether"],
  );
  const vehicleKinds = readDistinctNames(
    beforeJson.vehicleKinds,
    `${beforePath}.vehicleKinds`,
  );
  vehicleKinds.forEach((kind, index) => {
    if (!eventCatalog.vehicleKinds.has(kind)) {
      fail(
        at(`${beforePath}.vehicleKinds`, index),
        `"${kind}" is not a vehicle kind of the event-name mapping`,
      );
    }
  });
  if (vehicleKinds.length < 2 && roles.size === 0) {
    fail(`${beforePath}.vehicleKinds`, "must name at least two vehicle kinds");
  }

  // The profile's vehicles: its roles, and each kind flying together that
  // has none.
  const afterPath = `${ROOT}.afterSeparation`;
  if (
    typeof file.afterSeparation !== "object" ||
    file.afterSeparation === null ||
    Array.isArray(file.afterSeparation)
  ) {
    fail(
      afterPath,
      `expected an object, got ${describeValue(file.afterSeparation)}`,
    );
  }
  const afterJson = file.afterSeparation as Readonly<Record<string, unknown>>;
  const kindOf = (vehicle: string): string => roles.get(vehicle) ?? vehicle;
  const vehicles = [
    ...[...roles.keys()],
    ...vehicleKinds.filter((kind) => ![...roles.values()].includes(kind)),
  ];
  roles.forEach((kind, role) => {
    if (!vehicleKinds.includes(kind)) {
      fail(
        `${ROOT}.roles.${role}.kind`,
        `"${kind}" is not one of ${beforePath}.vehicleKinds`,
      );
    }
  });
  for (const vehicle of Object.keys(afterJson)) {
    if (!vehicles.includes(vehicle)) {
      fail(
        `${afterPath}.${vehicle}`,
        roles.has(vehicle) || !vehicleKinds.includes(vehicle)
          ? `"${vehicle}" is not one of ${beforePath}.vehicleKinds`
          : `"${vehicle}" has roles in ${ROOT}.roles, so its vehicles are given by role`,
      );
    }
  }
  vehicles.forEach((vehicle) => {
    if (!Object.hasOwn(afterJson, vehicle)) {
      fail(afterPath, `is missing "${vehicle}"`);
    }
  });

  const eventsPath = `${beforePath}.events`;
  const before = readEntries(
    beforeJson.events,
    eventsPath,
    eventCatalog,
    vehicleKinds,
  );
  checkOrder(before);
  const [liftoff, ...climb] = before;
  if (
    liftoff?.state.kind !== "launch-pad" ||
    liftoff.phaseBefore !== undefined
  ) {
    fail(
      `${eventsPath}[0]`,
      'must be liftoff, with state "launch-pad" and no "phaseBefore"',
    );
  }
  const separation = checkTogether(before, eventsPath, eventCatalog);
  if (separation === liftoff) {
    fail(
      eventsPath,
      "must end at an event at which the vehicles separate (separatesVehicles in the event-name mapping)",
    );
  }

  // Vehicles flying on together after the first separation, each group
  // among the one before, with the entries each vehicle has flown by then.
  const flownBefore = new Map<string, readonly Entry[]>(
    vehicles.map((vehicle) => [vehicle, before]),
  );
  const stillTogetherPath = `${beforePath}.stillTogether`;
  const stillTogether = (
    beforeJson.stillTogether === undefined
      ? []
      : readArray(beforeJson.stillTogether, stillTogetherPath)
  ).reduce<{
    readonly groups: readonly StillTogether[];
    readonly flying: readonly string[];
    readonly flown: readonly Entry[];
  }>(
    ({ groups, flying, flown }, value, index) => {
      const groupPath = at(stillTogetherPath, index);
      const group = readObject(value, groupPath, ["vehicles", "events"]);
      const together = readDistinctNames(
        group.vehicles,
        `${groupPath}.vehicles`,
      );
      together.forEach((vehicle, at_) => {
        if (!flying.includes(vehicle)) {
          fail(
            at(`${groupPath}.vehicles`, at_),
            `"${vehicle}" is not one of the vehicles flying together before (${flying.join(", ")})`,
          );
        }
      });
      if (together.length < 2) {
        fail(`${groupPath}.vehicles`, "must name at least two vehicles");
      }
      const groupEventsPath = `${groupPath}.events`;
      const entries = readEntries(
        group.events,
        groupEventsPath,
        eventCatalog,
        together.map(kindOf),
      );
      const all = [...flown, ...entries];
      checkOrder(all, flown.length);
      if (entries[0]?.phaseBefore === undefined) {
        fail(
          entries[0]?.path ?? groupEventsPath,
          'needs "phaseBefore", the phase that ends at this event',
        );
      }
      const groupSeparation = checkTogether(
        entries,
        groupEventsPath,
        eventCatalog,
      );
      together.forEach((vehicle) => flownBefore.set(vehicle, all));
      return {
        groups: [
          ...groups,
          {
            vehicles: together,
            stretches: stretchesOf(entries),
            separation: groupSeparation.event,
          },
        ],
        flying: together,
        flown: all,
      };
    },
    { groups: [], flying: vehicles, flown: before },
  ).groups;

  const afterSeparation = new Map<string, AfterSeparation>();
  for (const vehicle of Object.keys(afterJson)) {
    afterSeparation.set(
      vehicle,
      readAfterSeparation(
        afterJson[vehicle],
        `${afterPath}.${vehicle}`,
        kindOf(vehicle),
        flownBefore.get(vehicle) ?? before,
        eventCatalog,
      ),
    );
  }

  return {
    id: readName(file.id, `${ROOT}.id`),
    rocket: readName(file.rocket, `${ROOT}.rocket`),
    beforeSeparation: {
      vehicleKinds,
      liftoff: liftoff.event,
      stretches: stretchesOf(climb),
      separation: separation.event,
      stillTogether,
    },
    roles,
    afterSeparation,
    ...(file.capsuleEntry === undefined
      ? {}
      : {
          capsuleEntry: readCapsuleEntry(
            file.capsuleEntry,
            `${ROOT}.capsuleEntry`,
          ),
        }),
  };
}
