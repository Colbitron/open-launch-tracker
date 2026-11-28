/**
 * A place in the launch plane: the vertical plane through the launch pad
 * along the launch direction over the ground. Downrange distance is measured
 * along the ground from the pad, positive in the launch direction and
 * negative behind the pad.
 */
export interface LaunchPlanePosition {
  readonly altitudeM: number;
  readonly downrangeDistanceM: number;
}

/**
 * A state in the launch plane. Speed is relative to the ground; the
 * flight-path angle is the velocity's angle above the local horizontal,
 * heading in the launch direction.
 */
export interface LaunchPlaneState extends LaunchPlanePosition {
  readonly groundRelativeSpeedMPerS: number;
  readonly flightPathAngleRad: number;
}

/**
 * What a powered ascent's thrust follows from: engines whose thrust is
 * steady while the vehicle burns its propellant at a steady rate, so that
 * the thrust acceleration is a₀ / (1 − fτ) over the fraction τ of the burn,
 * until the engines throttle to hold it at a ceiling the builder solves.
 */
export interface ThrustLaw {
  /** Thrust over weight, at standard gravity, at the ascent's start: a₀/g₀. */
  readonly thrustToWeightAtStart: number;
  /**
   * The fraction f of the vehicle's mass at the start that it burns by the
   * ascent's end.
   */
  readonly propellantFractionBurned: number;
}

/** An event of the profile, and its typical time when no timeline is published. */
export interface ProfileEvent {
  readonly name: string;
  readonly typicalMissionClockSeconds: number;
}

/**
 * Every phase name the builder can give a trajectory: a profile may name
 * only these, and the builder names an entry itself. The site needs a
 * message for each, and its tests check that it has one. A trajectory file
 * from another producer may still carry any name.
 */
export const BUILDER_PHASE_NAMES = [
  "ascent",
  "coast",
  "boostback",
  "entry burn",
  "insertion burn",
  "departure burn",
  "deorbit burn",
  "entry",
  "landing",
] as const;

/** A phase name the builder can give. */
export type BuilderPhaseName = (typeof BUILDER_PHASE_NAMES)[number];

/** What every stretch of a profile names: its phase and the event it ends at. */
export interface StretchEnd {
  /** The name of the phase it is flown as, such as `ascent`. */
  readonly phaseName: string;
  /** The event it ends at. */
  readonly to: ProfileEvent;
}

/** A stretch flown in the air, which names its drag too. */
export interface StretchBase extends StretchEnd {
  /**
   * The vehicle's ballistic coefficient during the stretch, its mass over
   * its drag coefficient times its reference area: the drag in unpowered
   * flight and in a landing burn, and what is taken away to find the thrust
   * that powered flight implies (see `poweredFlightReport`).
   */
  readonly ballisticCoefficientKgPerM2: number;
}

/**
 * Events a stretch passes through without any change to its motion, such
 * as a deployment or a vehicle slowing through the speed of sound. Where
 * the plan carries one for the vehicle, the stretch's phase is split there,
 * at its published time; where it does not, the stretch flies through. In
 * order on the clock.
 */
export interface PassedEvents {
  readonly passes: readonly ProfileEvent[];
}

/**
 * Where a glide is aimed: above the vehicle's planned end site, moved along
 * the mission's launch direction over the ground, as a vehicle returning to
 * its launch site comes down beside it, off the coast, and its landing burn
 * carries it across.
 */
export interface AimAboveEnd {
  readonly heightAboveSiteM: number;
  /**
   * How far from the site along `offsetAlong`: positive beyond the site,
   * negative short of it.
   */
  readonly downrangeOfSiteM: number;
  /**
   * The heading over the ground the offset is measured along:
   * `launch-direction`, the mission's launch direction; or `approach`, for
   * a fall aimed by an aimed burn only, the heading at the site of the
   * geodesic from where the aimed burn starts, over the ground, to the
   * site: the way the vehicle comes in, wherever the site lies beside the
   * launch direction, so that a landing burn can carry it across the
   * offset with the drift it arrives with. The profile file's
   * `offsetAlong`; where it is not given, the launch direction.
   */
  readonly offsetAlong?: "launch-direction" | "approach";
}

/**
 * Where an aimed burn's fall is aimed: a place in the launch plane, given
 * from the pad, as Starship's booster is aimed back over its tower; or a
 * place above the vehicle's planned end site, moved along the launch
 * direction (`AimAboveEnd`, as a glide is aimed), which follows the end
 * wherever it is, off the launch plane too, as a droneship or a landing
 * zone beside the launch direction is.
 */
export type FallAim =
  | { readonly kind: "launch-plane"; readonly position: LaunchPlanePosition }
  | { readonly kind: "above-end"; readonly aboveEnd: AimAboveEnd };

/**
 * A powered stretch between two given states flown as a stage burns, where
 * the profile's `phaseBefore` says `"thrust": "steady"`: a long burn above
 * the air in which the vehicle burns much of its mass, as SLS's core stage
 * does from the abort system's jettison to its cutoff, three quarters of
 * it in 287 s. The path whose acceleration changes steadily between the
 * two states, a `powered` stretch's otherwise, cannot bend as such a burn
 * does, whose acceleration grows as one over the mass left, so the thrust
 * it implies points tens of degrees off the path at the stretch's start.
 * The builder solves the burn so that it passes through both states
 * (`flySteadyThrustBetween`); nothing but the two states and the two times
 * shapes it. It is flown without air, so the builder refuses one that the
 * air would slow by more than a coast may be slowed.
 */
export interface SteadyThrust {
  /**
   * The engine's specific impulse in vacuum, in seconds. It only starts
   * the search: the burn's own, which the share of mass it is solved to
   * burn implies, is what a profile's published figures are checked
   * against.
   */
  readonly specificImpulseS: number;
}

/**
 * How a vehicle flies from one event to the next, and what the profile gives
 * about its state at the second: one stretch of its flight. Each kind fixes
 * the motion completely, so the builder needs nothing else. The kinds are
 * the profile file's `motion` values:
 *
 * - `powered`: under thrust from a known state to a state the profile gives,
 *   with the acceleration changing steadily between them; or, where the
 *   profile asks for steady thrust (`SteadyThrust`), as a stage burns:
 *   thrust of one size on a vehicle that lightens, turning at a steady
 *   rate, solved to pass through both states.
 * - `unpowered`: under gravity and drag alone. The state at the end follows
 *   from the flight.
 * - `powered-aiming`: a burn at constant acceleration, aimed so that the
 *   unpowered fall after it reaches a position the profile gives at the time
 *   of the fall's end event (`FallAim`). The state at the burn's end, and the velocity
 *   at the fall's end, follow from the flight. This is how a booster's
 *   boostback burn sends it back. The burn and the fall are one stretch of
 *   the profile, since neither is fixed without the other.
 * - `landing-burn`: under thrust that falls from its largest at ignition to
 *   what holds the vehicle up at the end, with gravity and drag, steered to
 *   arrive at rest at the vehicle's planned end point.
 * - `powered-ascent`: under thrust that follows from the vehicle burning
 *   propellant at a steady rate (`ThrustLaw`), throttled to a ceiling, and
 *   steered to an altitude the profile gives, in the launch plane, from
 *   which the coast after it reaches the target orbit's altitude at the
 *   start of the burn to orbit.
 * - `coasting`: above the atmosphere, under gravity alone, with Earth's
 *   oblateness: a coast in orbit, or on the way to it.
 * - `powered-to-orbit`: a burn at constant acceleration that puts the
 *   vehicle on the mission's target orbit: an orbital insertion burn.
 * - `powered-to-departure`: a burn from the target orbit, a parking orbit
 *   here, onto the mission's departure orbit, which leaves Earth: a steady
 *   thrust in a fixed inertial direction, the vehicle lightening as its
 *   engine burns at the profile's specific impulse, both solved.
 * - `deorbit-and-glide`: a burn straight back out of orbit, a descent from
 *   it in which the air takes hold, ending at an event that falls where it
 *   falls, and a glide on lift through the atmosphere to an aim above the
 *   planned end site at the time of the glide's end event. The burn and the
 *   lift are solved together, so the three are one stretch of the profile.
 */
export type ProfileStretch =
  | (StretchBase & {
      readonly kind: "powered";
      readonly endState: LaunchPlaneState;
      /** Absent for the path whose acceleration changes steadily. */
      readonly steadyThrust?: SteadyThrust;
    })
  | (StretchBase &
      PassedEvents & {
        readonly kind: "powered-ascent";
        readonly thrust: ThrustLaw;
        /**
         * The altitude at which the ascent ends, in the launch plane; how far
         * downrange, and its speed, climb and heading there, follow from the
         * thrust and the target orbit.
         */
        readonly endAltitudeM: number;
      })
  | (StretchBase & { readonly kind: "unpowered" })
  | {
      readonly kind: "powered-aiming";
      readonly burn: StretchBase;
      readonly fall: StretchBase & { readonly aim: FallAim };
    }
  | (StretchBase &
      PassedEvents & {
        readonly kind: "landing-burn";
        /**
         * How far above its planned end site the vehicle comes to rest, such
         * as where a tower catches it.
         */
        readonly heightAboveSiteM: number;
      })
  | (StretchEnd & PassedEvents & { readonly kind: "coasting" })
  | (StretchEnd & { readonly kind: "powered-to-orbit" })
  | (StretchEnd & {
      readonly kind: "powered-to-departure";
      /**
       * The engine's specific impulse in vacuum, in seconds: with the
       * thrust the builder solves, it sets how fast the vehicle lightens,
       * and so how its acceleration grows through the burn.
       */
      readonly specificImpulseS: number;
    })
  | {
      readonly kind: "deorbit-and-glide";
      readonly burn: StretchEnd;
      /**
       * From the burn's end to an event, such as entry, carried wherever
       * the flight puts the vehicle at its time.
       */
      readonly descent: StretchEnd;
      readonly glide: StretchBase &
        PassedEvents & {
          /** The most lift the vehicle can make, as a ratio to its drag. */
          readonly largestLiftToDragRatio: number;
          /**
           * The speed relative to the air at which its lift has fallen to
           * half, as the vehicle pitches up to fall broadside: its lift is
           * the solved share of drag times v²/(v² + v½²).
           */
          readonly halfLiftSpeedMPerS: number;
          readonly aim: AimAboveEnd;
        };
    };

/**
 * Some of the vehicles flying on together after an earlier separation,
 * until a separation of their own, as Falcon Heavy's center core and
 * second stage fly on together after its side boosters leave them.
 */
export interface StillTogether {
  /**
   * The profile's vehicles flying on together (`afterSeparation`'s keys),
   * at least two, all of them among those flying together before.
   */
  readonly vehicles: readonly string[];
  /** From the separation before; the last ends at `separation`. */
  readonly stretches: readonly ProfileStretch[];
  /** The event at which they separate. */
  readonly separation: ProfileEvent;
}

/** The profile of the vehicles that fly together until they separate. */
export interface BeforeSeparation {
  /** The kinds of the vehicles flying together, such as booster and ship. */
  readonly vehicleKinds: readonly string[];
  /** Liftoff: at rest on the launch pad, at T-zero. */
  readonly liftoff: ProfileEvent;
  /** From liftoff; the last ends at `separation`. */
  readonly stretches: readonly ProfileStretch[];
  /**
   * The first event at which vehicles separate. Every vehicle of the
   * profile flies together until it; those that separate there fly alone
   * from it, and the rest fly on together (`stillTogether`).
   */
  readonly separation: ProfileEvent;
  /**
   * Each later separation, in order, of vehicles still flying together
   * after the one before: none for a rocket whose vehicles separate once,
   * one for Falcon Heavy. A vehicle flies alone from the last separation
   * whose `vehicles` include it.
   */
  readonly stillTogether: readonly StillTogether[];
}

/** One vehicle's own profile, from its last separation to its end. */
export interface AfterSeparation {
  /**
   * From its last separation; the last is a landing burn to the planned
   * end, or, for a vehicle that stays in orbit, a coast on the target orbit
   * after a burn into it (`endsOnTargetOrbit`). None for a vehicle whose
   * trajectory ends at its last separation, where its mission's sources
   * stop following it, as Falcon Heavy's expended center core's does (a
   * planned end of the kind `separation`).
   */
  readonly stretches: readonly ProfileStretch[];
  /**
   * Events the profile does not cover yet. A trajectory that needs one
   * cannot be built, and the error says so.
   */
  readonly notYetWritten: readonly string[];
}

/**
 * Whether a vehicle's stretches end on the mission's target orbit: a burn
 * into it, then one or more coasts, the last ending at the vehicle's last
 * event, as an upper stage that is not brought back ends at its
 * deployment.
 */
export function endsOnTargetOrbit(
  stretches: readonly ProfileStretch[],
): boolean {
  const lastBurn = stretches.findLastIndex(
    ({ kind }) => kind === "powered-to-orbit",
  );
  const after = stretches.slice(lastBurn + 1);
  return (
    lastBurn !== -1 &&
    after.length > 0 &&
    after.every(({ kind }) => kind === "coasting")
  );
}

/**
 * Whether a vehicle's stretches end on the mission's departure orbit: a
 * burn onto it, then one or more coasts, the last ending at the vehicle's
 * last event, as an upper stage that leaves Earth's orbit ends at its
 * deployment.
 */
export function endsOnDepartureOrbit(
  stretches: readonly ProfileStretch[],
): boolean {
  const lastBurn = stretches.findLastIndex(
    ({ kind }) => kind === "powered-to-departure",
  );
  const after = stretches.slice(lastBurn + 1);
  return (
    lastBurn !== -1 &&
    after.length > 0 &&
    after.every(({ kind }) => kind === "coasting")
  );
}

/**
 * The figures of a capsule's entry and descent under parachutes, for a
 * rocket whose payload is a capsule that returns, as SLS's Orion does: what
 * `flyCapsuleEntry` takes of the capsule (`CapsuleEntry`).
 */
export interface CapsuleEntryProfile {
  /** The capsule's ballistic coefficient before its parachutes open. */
  readonly ballisticCoefficientKgPerM2: number;
  /** The most lift the solved entry may use, as a ratio to its drag. */
  readonly largestLiftToDragRatio: number;
  /** The altitude at which the drogue parachutes open. */
  readonly drogueOpeningAltitudeM: number;
  /** The capsule's ballistic coefficient under its drogue parachutes. */
  readonly drogueBallisticCoefficientKgPerM2: number;
  /** The altitude at which the main parachutes open. */
  readonly mainOpeningAltitudeM: number;
  /** How long the main parachutes take to open fully. */
  readonly mainInflationSeconds: number;
  /** The slowest and the fastest the capsule may be falling at the splashdown. */
  readonly splashdownSpeedMPerS: { readonly min: number; readonly max: number };
}

/**
 * A vehicle profile: the typical states and event times of each vehicle of
 * one rocket flying one kind of mission (see the glossary). A Predicted
 * trajectory is built from it and a mission's plan.
 */
export interface VehicleProfile {
  readonly id: string;
  /** The rocket's name, as mission records give it. */
  readonly rocket: string;
  readonly beforeSeparation: BeforeSeparation;
  /**
   * Roles that tell vehicles of one kind apart where they fly differently,
   * each with its vehicle kind, such as Falcon Heavy's side boosters and
   * center core, all boosters. Empty where the kind alone tells the
   * vehicles apart.
   */
  readonly roles: ReadonlyMap<string, string>;
  /**
   * Each vehicle's own profile, from its last separation, by its role, or
   * by its kind where the profile gives that kind no roles
   * (`profileVehicleOf`).
   */
  readonly afterSeparation: ReadonlyMap<string, AfterSeparation>;
  /**
   * The entry of the capsule the rocket carries, where it carries one that
   * returns and the profile gives its figures (`capsuleEntry`).
   */
  readonly capsuleEntry?: CapsuleEntryProfile;
}

/**
 * Which of a profile's vehicles a mission's vehicle flies as: its role,
 * where the mission record gives it one, as Falcon Heavy's records give its
 * side boosters and center core, or else its kind.
 */
export function profileVehicleOf(vehicle: {
  readonly kind: string;
  readonly role?: string;
}): string {
  return vehicle.role ?? vehicle.kind;
}

/**
 * The event at which one of a profile's vehicles separates last, from which
 * it flies alone: the last separation whose vehicles include it.
 */
export function lastSeparationOf(
  profile: VehicleProfile,
  profileVehicle: string,
): string {
  const { separation, stillTogether } = profile.beforeSeparation;
  return (
    stillTogether.findLast(({ vehicles }) => vehicles.includes(profileVehicle))
      ?.separation.name ?? separation.name
  );
}
