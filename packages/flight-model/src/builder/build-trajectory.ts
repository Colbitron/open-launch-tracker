// The trajectory builder: from a mission's plan and a vehicle profile, a
// vehicle's Predicted trajectory, as planned or as changed by a hand
// correction, and the facts the acceptance bar judges it against.

import type {
  CorrectedTrajectoryFacts,
  PlannedTrajectoryFacts,
} from "../acceptance/acceptance-bar";
import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "../acceptance/acceptance-bar";
import type { GeodeticPosition } from "../geometry/geodesy";
import {
  earthFixedFromGeodetic,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import { geodesicInverse } from "../geometry/geodesic";
import { ascendingNodeLongitudeRad } from "../geometry/orbit";
import type { Vector3 } from "../geometry/vector";
import type { MissionPlan, TrajectoryPlan } from "../plan/mission-plan";
import { targetOrbitOf, trajectoryPlan } from "../plan/mission-plan";
import { carriedEvents, plannedEndPosition } from "../plan/mission-plan";
import type { AimAboveEnd } from "../plan/vehicle-profile";
import {
  endsOnDepartureOrbit,
  endsOnTargetOrbit,
} from "../plan/vehicle-profile";
import type {
  LaunchPlanePosition,
  ProfileStretch,
  VehicleProfile,
} from "../plan/vehicle-profile";
import type { PositionLabel, Trajectory } from "../trajectory/trajectory";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { BurnFailure, PhaseDraft } from "./flight";
import {
  ENTRY_DRAG_MPER_S2,
  flyAimedBurnAndFall,
  flyAimedBurnEndingEarly,
  flyLandingBurn,
  flyUnpoweredStretch,
  MAX_SOLVED_ACCELERATION_MPER_S2,
  poweredDraft,
  PREDICTED,
} from "./flight";
import type { LaunchPlane } from "./launch-plane";
import {
  earthFixedPositionInLaunchPlane,
  earthFixedStateInLaunchPlane,
  launchPlaneCoordinates,
  launchPlaneTowards,
} from "./launch-plane";
import { aimFor, flyDeorbitAndGlide } from "./entry-flight";
import {
  flyCoast,
  flyConstantBurn,
  flyDepartureBurn,
  flySteadyThrustBetween,
  solveAimedDepartureBurn,
  solveDepartureBurn,
  inertialOf,
  solveInsertion,
  timedStateOf,
} from "./orbit-flight";
import { flyAscentToOrbit } from "./ascent-flight";
import { phasesOf } from "./phases";
import type { TimedState } from "./powered-flight";
import { steadyPath } from "./powered-flight";
import type {
  FlyingVehicle,
  TimedStretch,
  VehicleTimeline,
} from "./vehicle-timeline";
import {
  flyingVehicle,
  passedEvents,
  stretchEventNames,
  stretchesWithStarts,
  timeOf,
  vehicleTimeline,
} from "./vehicle-timeline";
import { atan2, cos, sin } from "../math/math";

function launchPlaneOf(plan: TrajectoryPlan): LaunchPlane {
  return {
    launchPad: plan.launchSite.position,
    azimuthRad: plan.launchDirection.azimuthGroundRelativeRad,
  };
}

/** Why the vehicles climb in the launch plane, not yawed towards a droneship. */
export type ClimbNotYawed =
  /** No vehicle of the mission ends on a droneship. */
  | { readonly kind: "no-droneship" }
  /** More than one does, and the climb cannot head for both. */
  | { readonly kind: "more-than-one-droneship" }
  /**
   * The droneship is not ahead of the pad along the launch direction
   * (`launchPlaneTowards`): at the pad, 90° or more from the launch
   * direction, or a quarter of the way around the globe or more, its
   * antipode included.
   */
  | {
      readonly kind: "droneship-not-ahead";
      readonly droneship: GeodeticPosition;
    }
  /**
   * The yawed climb was tried and some vehicle could not be flown with it,
   * or did not pass the acceptance bar; `refusal` says which and why,
   * naming the yaw and the launch direction.
   */
  | {
      readonly kind: "yawed-climb-refused";
      readonly droneship: GeodeticPosition;
      readonly yawRad: number;
      readonly refusal: string;
    };

/**
 * How the vehicles climb before they separate, and in which plane: the
 * launch plane yawed towards the droneship by `yawRad`, clockwise from
 * the launch direction, or the launch plane itself, and why.
 */
export type Climb =
  | {
      readonly yawed: true;
      readonly plane: LaunchPlane;
      readonly droneship: GeodeticPosition;
      readonly yawRad: number;
    }
  | {
      readonly yawed: false;
      readonly plane: LaunchPlane;
      readonly why: ClimbNotYawed;
    };

const DEGREES = 180 / Math.PI;

/** An angle in degrees, to a hundredth, for messages. */
function degrees(angleRad: number): string {
  return `${(angleRad * DEGREES).toFixed(2)}°`;
}

/** A place's latitude and longitude, for messages. */
function placeName({ latitudeRad, longitudeRad }: GeodeticPosition): string {
  return `${(latitudeRad * DEGREES).toFixed(4)}°, ${(longitudeRad * DEGREES).toFixed(4)}°`;
}

/** The yaw and the headings, for messages. */
function yawWords(
  launch: LaunchPlane,
  droneship: GeodeticPosition,
  yawRad: number,
): string {
  return `the climb before separation yawed ${degrees(yawRad)} from the launch direction, ${degrees(launch.azimuthRad)}, to ${degrees(launch.azimuthRad + yawRad)}, towards the droneship at ${placeName(droneship)}`;
}

/**
 * The first refusal of a mission's vehicles with a climb: for each vehicle
 * with a planned end, its corrected trajectory where it has a hand
 * correction and its planned one otherwise, as `publishMission` builds
 * them, flown with the climb and held to the acceptance bar.
 */
function firstRefusal(
  plan: MissionPlan,
  profile: VehicleProfile,
  climb: Climb,
): string | undefined {
  for (const { id, plannedEnd } of plan.vehicles) {
    if (plannedEnd === undefined) continue;
    try {
      const violations = plan.handCorrections.some(
        ({ vehicleId }) => vehicleId === id,
      )
        ? correctedTrajectoryViolations(
            correctedWith(plan, profile, id, () => climb),
            correctedTrajectoryFacts(plan, id),
          )
        : plannedTrajectoryViolations(
            plannedWith(plan, profile, id, () => climb, "end"),
            plannedTrajectoryFacts(plan, profile, id),
          );
      if (violations.length > 0) {
        return `"${id}" does not pass the acceptance bar: ${violations.map(({ message }) => message).join("; ")}`;
      }
    } catch (error) {
      if (error instanceof MalformedTrajectoriesError) return error.message;
      throw error;
    }
  }
  return undefined;
}

const climbs = new WeakMap<MissionPlan, WeakMap<VehicleProfile, Climb>>();

/**
 * How a mission's vehicles climb before they separate. Where one vehicle
 * ends on a droneship ahead of the pad, the climb is the launch plane
 * yawed to pass through the droneship's position (`launchPlaneTowards`):
 * its azimuth is the heading at the pad of the great circle to the
 * droneship, so the yaw comes from the geometry alone, the launch site,
 * the target orbit (which gives the launch direction) and the planned end
 * point, and is not fitted to anything the trajectory must meet. The
 * booster then climbs and coasts towards its droneship, and only Earth's
 * turning beneath it carries it off that line, which its aimed burn takes
 * back. The given states of the climb (`powered` stretches before
 * separation) are laid in this plane; everything after separation keeps
 * the launch plane, so the second stage's ascent is solved to end in the
 * launch plane, on the target orbit, and turns back to it from the yawed
 * climb.
 *
 * The yawed climb is used only where every vehicle with a planned end,
 * as `publishMission` builds it, can be flown with it and passes the
 * acceptance bar; otherwise the vehicles climb in the launch plane, as
 * they did before the climb could yaw, so the yaw never stops a mission
 * from building, and the result says why. Without a droneship end, with
 * more than one, or with one not ahead of the pad, they climb in the
 * launch plane too. The answer is kept for the plan and profile, so the
 * trial flights are flown once.
 *
 * Throws as `trajectoryPlan` does, for a plan with no launch direction or
 * target orbit.
 */
export function climbOf(plan: MissionPlan, profile: VehicleProfile): Climb {
  const kept = climbs.get(plan)?.get(profile);
  if (kept !== undefined) return kept;
  const launch = launchPlaneOf(trajectoryPlan(plan));
  const climb = ((): Climb => {
    const [droneship, ...more] = plan.vehicles.flatMap(({ plannedEnd }) =>
      plannedEnd?.kind === "droneship" ? [plannedEnd.typicalPosition] : [],
    );
    if (droneship === undefined) {
      return { yawed: false, plane: launch, why: { kind: "no-droneship" } };
    }
    if (more.length > 0) {
      return {
        yawed: false,
        plane: launch,
        why: { kind: "more-than-one-droneship" },
      };
    }
    const towards = launchPlaneTowards(launch, droneship);
    if (towards === undefined) {
      return {
        yawed: false,
        plane: launch,
        why: { kind: "droneship-not-ahead", droneship },
      };
    }
    const turn = towards.azimuthRad - launch.azimuthRad;
    const yawRad = atan2(sin(turn), cos(turn));
    const yawed: Climb = { yawed: true, plane: towards, droneship, yawRad };
    const refusal = firstRefusal(plan, profile, yawed);
    return refusal === undefined
      ? yawed
      : {
          yawed: false,
          plane: launch,
          why: {
            kind: "yawed-climb-refused",
            droneship,
            yawRad,
            refusal: `With ${yawWords(launch, droneship, yawRad)}, the mission could not be built: ${refusal}`,
          },
        };
  })();
  const forPlan = climbs.get(plan) ?? new WeakMap<VehicleProfile, Climb>();
  forPlan.set(profile, climb);
  climbs.set(plan, forPlan);
  return climb;
}

/**
 * Builds with the mission's climb, and, where the climb was not yawed
 * towards the mission's droneship, says so in a refusal, naming why.
 */
function withClimb<T>(
  plan: MissionPlan,
  profile: VehicleProfile,
  build: (climb: () => Climb) => T,
): T {
  let chosen: Climb | undefined;
  try {
    return build(() => (chosen ??= climbOf(plan, profile)));
  } catch (error) {
    const why = chosen?.yawed === false ? chosen.why : undefined;
    if (
      !(error instanceof MalformedTrajectoriesError) ||
      why === undefined ||
      (why.kind !== "yawed-climb-refused" && why.kind !== "droneship-not-ahead")
    ) {
      throw error;
    }
    const note =
      why.kind === "yawed-climb-refused"
        ? `The climb before separation is therefore not yawed. ${why.refusal}`
        : `The climb before separation is not yawed towards the droneship at ${placeName(why.droneship)}: it does not lie ahead of the pad along the launch direction.`;
    throw new MalformedTrajectoriesError(
      error.path,
      `${error.message.slice(error.path.length + 2)} ${note}`,
    );
  }
}

function atRest(
  missionClockSeconds: number,
  place: GeodeticPosition,
): TimedState {
  return {
    missionClockSeconds,
    earthFixed: {
      positionM: earthFixedFromGeodetic(place),
      velocityMPerS: [0, 0, 0],
    },
  };
}

/**
 * The place of the vehicle's planned end point, a fixed site or a
 * droneship's typical position, which a stretch is flown to. The profile
 * path names where the stretch is, for a vehicle the plan has end on orbit,
 * which has no such place.
 */
function plannedEndSite(
  vehicle: FlyingVehicle,
  profilePath: string,
): GeodeticPosition {
  const position = plannedEndPosition(vehicle.plannedEnd);
  if (position === undefined) {
    throw new MalformedTrajectoriesError(
      profilePath,
      `is flown to its planned end's place, but the plan has "${vehicle.id}" end on the target orbit, which has none`,
    );
  }
  return position;
}

/**
 * The vehicle's planned end point, a fixed site or a droneship's typical
 * position, raised by the profile's height above it.
 */
function plannedEndPlace(
  timeline: VehicleTimeline,
  heightAboveSiteM: number,
): GeodeticPosition {
  const position = plannedEndSite(
    timeline.vehicle,
    `profile.afterSeparation.${timeline.profileVehicle}.events`,
  );
  return { ...position, altitudeM: position.altitudeM + heightAboveSiteM };
}

const BURN_FAILURES: Readonly<Record<BurnFailure, string>> = {
  "no-improvement": "the search for its thrust stopped improving",
  singular: "its thrust could not be solved for",
  "no-convergence": "the search for its thrust did not converge",
  "too-hard": `it would need more than ${String(MAX_SOLVED_ACCELERATION_MPER_S2)} m/s² of acceleration`,
  "mass-share-out-of-range":
    "the share of its mass it would burn is not more than none and less than all",
  "too-much-lift":
    "its glide would need more lift than the profile's largest lift-to-drag ratio",
  "too-much-thrust":
    "it would have to throttle below the profile's thrust from its start",
  "too-little-thrust":
    "the profile's thrust, burning its propellant fraction unthrottled, gives less change of speed than it needs",
  "no-early-cut-off":
    "no cut-off between the burn's start and its published end brings the fall to the corrected end point's distance along the launch direction",
  "through-the-air": `it is flown without air, and the air would slow it by more than ${String(ENTRY_DRAG_MPER_S2)} m/s² on the way`,
};

/**
 * The error for a burn that cannot be flown between two events at the
 * plan's times, naming them, since those times are the likely cause.
 */
function burnFailure(
  timeline: VehicleTimeline,
  timed: TimedStretch,
  what: string,
  fromEvent: string,
  toEvent: string,
  likelyCause:
    | string
    | undefined = "The plan's times for these events are the likely cause.",
): (failure: BurnFailure) => never {
  return (failure) => {
    throw new MalformedTrajectoriesError(
      // A stretch the vehicles fly together is the profile's, before the
      // vehicle's own.
      timed.together
        ? "profile.beforeSeparation"
        : `profile.afterSeparation.${timeline.profileVehicle}.events`,
      `${what} for "${timeline.vehicle.id}" from "${fromEvent}" at ${String(timeOf(timed, fromEvent))} s to "${toEvent}" at ${String(timeOf(timed, toEvent))} s cannot be flown: ${BURN_FAILURES[failure]}. ${likelyCause}`,
    );
  };
}

/**
 * Where a hand-corrected flight leaves the plan and where it ends: from
 * `departsAtEvent` on, or, with `burnEndsEarly`, from the solved cut-off of
 * the aimed burn that starts there, the flight flies to `end` instead of
 * the planned end, and every point after the departure is marked
 * approximate.
 */
interface Departure {
  readonly departsAtEvent: string;
  readonly burnEndsEarly: boolean;
  readonly end: TimedState;
  readonly endPlace: GeodeticPosition;
}

const APPROXIMATE: PositionLabel = { kind: "Predicted", approximate: true };

/**
 * Whether a stretch is flown to the vehicle's planned end point, so that
 * where it goes depends on where that point is: a landing burn, which comes
 * to rest there, a return from orbit, whose glide is aimed above it, and an
 * aimed burn whose fall is aimed above it.
 */
function aimsAtPlannedEnd(stretch: ProfileStretch): boolean {
  return (
    stretch.kind === "landing-burn" ||
    stretch.kind === "deorbit-and-glide" ||
    (stretch.kind === "powered-aiming" && stretch.fall.aim.kind === "above-end")
  );
}

/** Drafts whose first point, shared with the stretch before, is labeled anew. */
function withFirstLabel(
  drafts: readonly PhaseDraft[],
  label: PositionLabel,
): readonly PhaseDraft[] {
  return drafts.map((draft, index) =>
    index === 0
      ? {
          ...draft,
          points: draft.points.map((first, at) =>
            at === 0 ? { ...first, label } : first,
          ),
        }
      : draft,
  );
}

/**
 * Flies every stretch of a timeline from liftoff, at rest on the launch pad,
 * as planned or, given a departure, as corrected from it on. A corrected
 * aimed burn aims its fall at the same place relative to the corrected end
 * as the plan's aim is to the planned end, so that the landing burn after
 * it flies the same kind of descent, to a different place. One that ends
 * early flies as planned until a cut-off solved so that its fall reaches
 * the same distance along the launch direction, wherever its altitude is
 * then.
 */
function fly(
  plan: TrajectoryPlan,
  timeline: VehicleTimeline,
  climb: Climb,
  departure?: Departure,
): readonly PhaseDraft[] {
  const plane = launchPlaneOf(plan);
  const drafts: PhaseDraft[] = [];
  let current = atRest(timeline.liftoffSeconds, plan.launchSite.position);
  let departed = false;
  // A droneship's position is only typical, so the points of a flight
  // steered to it are approximate from the first after the start of the
  // first stretch after separation flown to it, as after a hand
  // correction's departure. The climb before separation, though yawed
  // towards the droneship where it can be (`climbOf`), stays Predicted and
  // not approximate, since the effect is small at the globe's scale:
  // packages/flight-model/README.md, "Predicted, not approximate".
  const endIsApproximate = timeline.vehicle.plannedEnd.kind === "droneship";
  let towardsApproximateEnd = false;
  const stretches = stretchesWithStarts(timeline);
  for (const [index, timed] of stretches.entries()) {
    const { stretch, startEvent } = timed;
    // The point at the departure itself is still the plan's.
    const startLabel =
      departed || towardsApproximateEnd ? APPROXIMATE : PREDICTED;
    departed ||= startEvent === departure?.departsAtEvent;
    towardsApproximateEnd ||= endIsApproximate && aimsAtPlannedEnd(stretch);
    const label = departed || towardsApproximateEnd ? APPROXIMATE : PREDICTED;
    switch (stretch.kind) {
      case "powered": {
        const end: TimedState = {
          missionClockSeconds: timeOf(timed, stretch.to.name),
          earthFixed: earthFixedStateInLaunchPlane(
            timed.together ? climb.plane : plane,
            stretch.endState,
          ),
        };
        const events = { startEvent, endEvent: stretch.to.name };
        drafts.push(
          stretch.steadyThrust === undefined
            ? poweredDraft(
                stretch.phaseName,
                steadyPath(current, end),
                current,
                end,
                events,
                label,
              )
            : flySteadyThrustBetween(
                stretch.phaseName,
                current,
                end,
                {
                  specificImpulseS: stretch.steadyThrust.specificImpulseS,
                  ballisticCoefficientKgPerM2:
                    stretch.ballisticCoefficientKgPerM2,
                },
                events,
                label,
                burnFailure(
                  timeline,
                  timed,
                  "The powered stretch at steady thrust between its two given states",
                  startEvent,
                  stretch.to.name,
                  "The two states, or the plan's times for these events, are the likely cause.",
                ),
              ).draft,
        );
        current = end;
        break;
      }
      case "unpowered": {
        const flown = flyUnpoweredStretch(
          stretch.phaseName,
          current,
          timeOf(timed, stretch.to.name),
          stretch.ballisticCoefficientKgPerM2,
          { startEvent, endEvent: stretch.to.name },
          label,
        );
        drafts.push(...flown.drafts);
        current = flown.end;
        break;
      }
      case "powered-aiming": {
        const { burn, fall } = stretch;
        const plannedEnd = plannedEndOf(timeline);
        const launchAzimuthRad = plan.launchDirection.azimuthGroundRelativeRad;
        // Where the aimed burn starts, from which an aim offset along the
        // approach is measured.
        const burnStartM = current.earthFixed.positionM;
        // The heading the aim's offset is along, for an end at a site.
        const offsetAzimuthRad = (site: GeodeticPosition): number =>
          fall.aim.kind === "above-end" &&
          fall.aim.aboveEnd.offsetAlong === "approach"
            ? approachAzimuthRad(burnStartM, site)
            : launchAzimuthRad;
        // The plan's aim, and the same place relative to a corrected end.
        const aboveEndAim = (aboveEnd: AimAboveEnd): Vector3 => {
          const site = plannedEndSite(
            timeline.vehicle,
            `profile.afterSeparation.${timeline.profileVehicle}.events`,
          );
          return aimFor(site, aboveEnd, offsetAzimuthRad(site));
        };
        const planAimM =
          fall.aim.kind === "launch-plane"
            ? earthFixedPositionInLaunchPlane(plane, fall.aim.position)
            : aboveEndAim(fall.aim.aboveEnd);
        const correctedAim = (
          endPlace: GeodeticPosition,
          from: GeodeticPosition,
        ): { readonly aimM: Vector3; readonly downrangeM: number } => {
          if (fall.aim.kind === "launch-plane") {
            const moved = movedAim(plane, fall.aim.position, from, endPlace);
            return {
              aimM: earthFixedPositionInLaunchPlane(plane, moved),
              downrangeM: moved.downrangeDistanceM,
            };
          }
          const aimM = aimFor(
            endPlace,
            fall.aim.aboveEnd,
            offsetAzimuthRad(endPlace),
          );
          return {
            aimM,
            downrangeM: launchPlaneCoordinates(plane, aimM).downrangeDistanceM,
          };
        };
        const burnAndFall = {
          burnName: burn.phaseName,
          burnEndEvent: burn.to.name,
          burnEndSeconds: timeOf(timed, burn.to.name),
          fallName: fall.phaseName,
          fallEndEvent: fall.to.name,
          fallEndSeconds: timeOf(timed, fall.to.name),
          ballisticCoefficientKgPerM2: fall.ballisticCoefficientKgPerM2,
          startLabel,
          label,
        };
        if (
          departure?.burnEndsEarly === true &&
          startEvent === departure.departsAtEvent &&
          plannedEnd !== undefined
        ) {
          // The burn flies as planned, aimed by the plan, until its cut-off.
          const flown = flyAimedBurnEndingEarly(
            current,
            startEvent,
            { ...burnAndFall, aimM: planAimM },
            plane,
            correctedAim(departure.endPlace, plannedEnd).downrangeM,
            burnFailure(
              timeline,
              timed,
              "The aimed burn ending early, and the fall",
              startEvent,
              fall.to.name,
              "The corrected end point, or the plan's times for these events, is the likely cause.",
            ),
          );
          drafts.push(...flown.drafts);
          current = flown.end;
          break;
        }
        const flown = flyAimedBurnAndFall(
          current,
          startEvent,
          {
            ...burnAndFall,
            aimM:
              departed && departure !== undefined && plannedEnd !== undefined
                ? correctedAim(departure.endPlace, plannedEnd).aimM
                : planAimM,
          },
          burnFailure(
            timeline,
            timed,
            departed
              ? "The corrected aimed burn and fall"
              : "The aimed burn and fall",
            startEvent,
            fall.to.name,
            departed
              ? "The corrected end point, or the plan's times for these events, is the likely cause."
              : undefined,
          ),
        );
        drafts.push(...flown.drafts);
        current = flown.end;
        break;
      }
      case "landing-burn": {
        const plannedEndSeconds = timeOf(timed, stretch.to.name);
        const end =
          departed && departure !== undefined
            ? departure.end
            : atRest(
                plannedEndSeconds,
                plannedEndPlace(timeline, stretch.heightAboveSiteM),
              );
        const endSeconds = end.missionClockSeconds;
        const cuts = passedEvents(timed);
        drafts.push(
          ...flyLandingBurn(
            current,
            {
              name: stretch.phaseName,
              startEvent,
              ...(endSeconds === plannedEndSeconds
                ? { endEvent: stretch.to.name, cuts }
                : {
                    // A corrected end later than planned passes the
                    // planned end event on the way.
                    cuts: [
                      ...cuts,
                      {
                        event: stretch.to.name,
                        missionClockSeconds: plannedEndSeconds,
                      },
                    ],
                  }),
              end,
              ballisticCoefficientKgPerM2: stretch.ballisticCoefficientKgPerM2,
              startLabel,
              label,
            },
            burnFailure(
              timeline,
              timed,
              departed ? "The corrected landing burn" : "The landing burn",
              startEvent,
              stretch.to.name,
              departed
                ? "The corrected end point, or the plan's times for these events, is the likely cause."
                : undefined,
            ),
          ),
        );
        current = end;
        break;
      }
      case "powered-ascent": {
        // The reader makes sure a coast to the burn to orbit follows.
        const next = stretches[index + 1];
        const coast = next?.stretch;
        const node = departureNodeAim(plan, timeline, stretches, index);
        const ascentTarget = targetOrbitOf(
          plan,
          `the powered ascent of "${timeline.vehicle.id}" to "${stretch.to.name}"`,
        );
        const flyAscent = (inclinationRad?: number) =>
          flyAscentToOrbit(
            current,
            {
              name: stretch.phaseName,
              startEvent,
              endEvent: stretch.to.name,
              endSeconds: timeOf(timed, stretch.to.name),
              endAltitudeM: stretch.endAltitudeM,
              burnSeconds:
                next !== undefined && coast?.kind === "coasting"
                  ? timeOf(next, coast.to.name)
                  : Number.NaN,
              target:
                inclinationRad === undefined
                  ? ascentTarget
                  : { ...ascentTarget, inclinationRad },
              plane,
              law: stretch.thrust,
              ballisticCoefficientKgPerM2: stretch.ballisticCoefficientKgPerM2,
              label,
              cuts: passedEvents(timed),
            },
            burnFailure(
              timeline,
              timed,
              "The powered ascent to orbit",
              startEvent,
              stretch.to.name,
              climb.yawed
                ? `The profile's thrust or altitude at the ascent's end, the target orbit, ${yawWords(plane, climb.droneship, climb.yawRad)}, or the plan's times for the ascent and the burn into orbit, are the likely cause.`
                : node === undefined
                  ? "The profile's thrust or altitude at the ascent's end, the target orbit, or the plan's times for the ascent and the burn into orbit, are the likely cause."
                  : "The profile's thrust or altitude at the ascent's end, the target orbit, the departure orbit's ascending node, which the parking orbit's inclination is solved to reach, or the plan's times for the ascent and the burn into orbit, are the likely cause.",
            ),
          );
        const flown =
          node === undefined
            ? flyAscent()
            : aimedAtDepartureNode(
                flyAscent,
                node,
                ascentTarget.inclinationRad,
                timeline,
              );
        drafts.push(...flown.drafts);
        current = flown.end;
        break;
      }
      case "coasting": {
        const flown = flyCoast(
          stretch.phaseName,
          inertialOf(current),
          timeOf(timed, stretch.to.name),
          {
            startEvent,
            endEvent: stretch.to.name,
            cuts: passedEvents(timed),
          },
          label,
        );
        drafts.push(...flown.drafts);
        current = timedStateOf(flown.end);
        break;
      }
      case "powered-to-orbit": {
        const from = inertialOf(current);
        const toSeconds = timeOf(timed, stretch.to.name);
        const acceleration = solveInsertion(
          from,
          toSeconds,
          targetOrbitOf(
            plan,
            `the burn of "${timeline.vehicle.id}" from "${startEvent}" into orbit`,
          ),
          burnFailure(
            timeline,
            timed,
            "The burn to the target orbit",
            startEvent,
            stretch.to.name,
            "The target orbit, or the plan's times for these events, is the likely cause.",
          ),
        );
        const flown = flyConstantBurn(
          stretch.phaseName,
          from,
          toSeconds,
          acceleration,
          { startEvent, endEvent: stretch.to.name },
          label,
        );
        drafts.push(flown.draft);
        current = timedStateOf(flown.end);
        break;
      }
      case "powered-to-departure": {
        const from = inertialOf(current);
        const toSeconds = timeOf(timed, stretch.to.name);
        const failed: (failure: BurnFailure) => never = burnFailure(
          timeline,
          timed,
          "The burn onto the departure orbit",
          startEvent,
          stretch.to.name,
          "The departure orbit, the parking orbit before it, the engine's specific impulse, or the plan's times for these events, are the likely cause.",
        );
        const { departureOrbit } = plan;
        if (departureOrbit === undefined) {
          throw new MalformedTrajectoriesError(
            "missionRecord",
            `is missing "departureOrbit", which the burn of "${timeline.vehicle.id}" from "${startEvent}" onto it needs`,
          );
        }
        // Only coasts follow it (`endsOnDepartureOrbit`): the orbit is
        // matched where the last of them ends, the vehicle's last event.
        const last = stretches.at(-1);
        const lastSeconds =
          last === undefined
            ? toSeconds
            : timeOf(last, stretchEventNames(last.stretch).at(-1) ?? "");
        // Where the record gives a state the orbit passes through, the
        // burn is aimed to arrive at it, at its time, during those coasts.
        const through = departureOrbit.passesThrough;
        if (
          through !== undefined &&
          !(
            through.missionClockSeconds >= toSeconds &&
            through.missionClockSeconds <= lastSeconds
          )
        ) {
          throw new MalformedTrajectoriesError(
            "missionRecord.departureOrbit.passesThrough",
            `is at ${String(through.missionClockSeconds)} s, which is not on the coast of "${timeline.vehicle.id}" after its burn onto the departure orbit, from "${stretch.to.name}" at ${String(toSeconds)} s to its last event at ${String(lastSeconds)} s`,
          );
        }
        const burn =
          through === undefined
            ? solveDepartureBurn(
                from,
                toSeconds,
                lastSeconds,
                departureOrbit,
                stretch.specificImpulseS,
                failed,
              )
            : solveAimedDepartureBurn(
                from,
                toSeconds,
                {
                  missionClockSeconds: through.missionClockSeconds,
                  inertial: through.inertial,
                },
                stretch.specificImpulseS,
                burnFailure(
                  timeline,
                  timed,
                  "The burn onto the departure orbit, aimed at the state it passes through,",
                  startEvent,
                  stretch.to.name,
                  "The state, the parking orbit before the burn, or the plan's times for these events, are the likely cause.",
                ),
              );
        const flown = flyDepartureBurn(
          stretch.phaseName,
          from,
          toSeconds,
          burn,
          { startEvent, endEvent: stretch.to.name },
          label,
        );
        if (flown === undefined) failed("too-hard");
        drafts.push(flown.draft);
        current = timedStateOf(flown.end);
        break;
      }
      case "deorbit-and-glide": {
        const { burn, descent, glide } = stretch;
        const flown = flyDeorbitAndGlide(
          inertialOf(current),
          startEvent,
          {
            burnName: burn.phaseName,
            burnEndEvent: burn.to.name,
            burnEndSeconds: timeOf(timed, burn.to.name),
            descentName: descent.phaseName,
            descentEndEvent: descent.to.name,
            descentEndSeconds: timeOf(timed, descent.to.name),
            glideName: glide.phaseName,
            glideEndEvent: glide.to.name,
            glideEndSeconds: timeOf(timed, glide.to.name),
            cuts: passedEvents(timed),
            ballisticCoefficientKgPerM2: glide.ballisticCoefficientKgPerM2,
            largestLiftToDragRatio: glide.largestLiftToDragRatio,
            halfLiftSpeedMPerS: glide.halfLiftSpeedMPerS,
            site: plannedEndSite(
              timeline.vehicle,
              `profile.afterSeparation.${timeline.profileVehicle}.events`,
            ),
            launchAzimuthRad: plan.launchDirection.azimuthGroundRelativeRad,
            aim: glide.aim,
            label,
          },
          burnFailure(
            timeline,
            timed,
            "The return from orbit",
            startEvent,
            glide.to.name,
            "The plan's times for the return, or the profile's lift or aim, are the likely cause.",
          ),
        );
        drafts.push(...withFirstLabel(flown.drafts, startLabel));
        current = flown.end;
        break;
      }
    }
  }
  const marked = approximateAfterEvent(drafts, timeline);
  return plan.launchDirection.estimateRange === undefined
    ? marked
    : approximateFromHeading(marked, timeline);
}

/**
 * Drafts marked approximate after the event the record names for the
 * vehicle (`PlannedVehicle.approximateAfterEvent`): every point later than
 * the event's time. The point at the event is not marked.
 */
function approximateAfterEvent(
  drafts: readonly PhaseDraft[],
  timeline: VehicleTimeline,
): readonly PhaseDraft[] {
  const event = timeline.vehicle.approximateAfterEvent;
  if (event === undefined) return drafts;
  const afterSeconds = timeline.carried.get(event);
  if (afterSeconds === undefined) {
    throw new MalformedTrajectoriesError(
      `vehicles.${timeline.vehicle.id}.approximateAfter.event`,
      `"${event}" is not an event the vehicle's trajectory carries`,
    );
  }
  return drafts.map((draft) => ({
    ...draft,
    points: draft.points.map((point) =>
      point.missionClockSeconds > afterSeconds
        ? { ...point, label: APPROXIMATE }
        : point,
    ),
  }));
}

/**
 * Drafts marked approximate wherever an estimated launch heading shapes
 * them (`LaunchDirection.estimateRange`): every point but the first, at
 * rest on the pad, and, for a vehicle that lands on a fixed site, the
 * last, at rest on it. Both are exact whatever the heading; everything
 * between, the climb, and a booster's flight back as far as its landing,
 * whose aims are placed along the way it comes in, moves with the heading.
 * A droneship's end is approximate already, and stays so.
 */
function approximateFromHeading(
  drafts: readonly PhaseDraft[],
  timeline: VehicleTimeline,
): readonly PhaseDraft[] {
  const keepsLast = timeline.vehicle.plannedEnd.kind === "fixed-site";
  return drafts.map((draft, draftIndex) => ({
    ...draft,
    points: draft.points.map((point, pointIndex) => {
      const first = draftIndex === 0 && pointIndex === 0;
      const last =
        keepsLast &&
        draftIndex === drafts.length - 1 &&
        pointIndex === draft.points.length - 1;
      return first || last ? point : { ...point, label: APPROXIMATE };
    }),
  }));
}

/**
 * What an ascent aimed at a departure orbit's node needs, where the plan
 * gives one and the ascent's coast ends at a departure burn: the node, and
 * a way to find where the coast, the departure burn and the coasts after it
 * put the node at the vehicle's last event, from where the ascent ends.
 */
interface DepartureNodeAim {
  readonly targetRad: number;
  readonly nodeAtEndRad: (ascentEnd: TimedState) => number;
}

function departureNodeAim(
  plan: TrajectoryPlan,
  timeline: VehicleTimeline,
  stretches: readonly TimedStretch[],
  index: number,
): DepartureNodeAim | undefined {
  const target = plan.departureOrbit;
  const coastTimed = stretches[index + 1];
  const burnTimed = stretches[index + 2];
  const last = stretches.at(-1);
  if (
    target?.ascendingNode === undefined ||
    coastTimed?.stretch.kind !== "coasting" ||
    burnTimed?.stretch.kind !== "powered-to-departure" ||
    last === undefined
  ) {
    return undefined;
  }
  const burn = burnTimed.stretch;
  const burnStartSeconds = timeOf(coastTimed, coastTimed.stretch.to.name);
  const burnEndSeconds = timeOf(burnTimed, burn.to.name);
  const endSeconds = timeOf(last, stretchEventNames(last.stretch).at(-1) ?? "");
  const failed: (failure: BurnFailure) => never = burnFailure(
    timeline,
    burnTimed,
    "The burn onto the departure orbit, from an ascent aimed at its node,",
    burnTimed.startEvent,
    burn.to.name,
    "The departure orbit's node, its other figures, or the plan's times for these events, are the likely cause.",
  );
  return {
    targetRad: target.ascendingNode.longitudeRad,
    nodeAtEndRad: (ascentEnd) => {
      const atBurn = flyCoast(
        "coast",
        inertialOf(ascentEnd),
        burnStartSeconds,
        { startEvent: "", endEvent: "", cuts: [] },
      ).end;
      const solved = solveDepartureBurn(
        atBurn,
        burnEndSeconds,
        endSeconds,
        target,
        burn.specificImpulseS,
        failed,
      );
      const flown = flyDepartureBurn("burn", atBurn, burnEndSeconds, solved, {
        startEvent: "",
        endEvent: "",
      });
      if (flown === undefined) failed("too-hard");
      const end = flyCoast("coast", flown.end, endSeconds, {
        startEvent: "",
        endEvent: "",
        cuts: [],
      }).end;
      return ascendingNodeLongitudeRad(end.inertial) ?? Number.NaN;
    },
  };
}

/**
 * How many parking orbits the ascent is flown to, at most, in search of the
 * one from which the departure burn reaches the node; how close to it the
 * vehicle's last event must come, a microradian; and the first step of the
 * search, 0.002 rad (about 0.11°) of the parking orbit's inclination.
 */
const NODE_AIMS = 8;
const NODE_AIM_TOLERANCE_RAD = 1e-6;
const NODE_AIM_FIRST_STEP_RAD = 0.002;

/**
 * Flies an ascent so that the vehicle reaches a departure orbit's
 * ascending node at its last event, by two turns of the plane, the model's
 * estimate, found by searching one family of steering, not by optimizing:
 * the climb keeps its launch plane, and the ascent's end position stays in
 * it, as always, but the ascent is given another parking inclination, and
 * since its solver sets the end velocity's direction from that
 * inclination, the first burn yaws, tilting the parking orbit's plane off
 * the launch plane's and moving its node (by about 1.1° and 1.9° for
 * Roman); the departure burn, solved as always for the departure orbit's
 * inclination, then turns the plane back up to it, which, about 140° past
 * the ascending node, moves the node again. The parking inclination is
 * searched for by the secant method from the record's, until the node at
 * the last event is within a microradian. Throws, naming the
 * vehicle, if it is not within eight ascents; an ascent the profile's
 * thrust cannot fly throws as it always does.
 */
function aimedAtDepartureNode<T extends { readonly end: TimedState }>(
  flyAscent: (inclinationRad: number) => T,
  aim: DepartureNodeAim,
  startInclinationRad: number,
  timeline: VehicleTimeline,
): T {
  const missOf = (flown: T) =>
    angleFromRad(aim.targetRad, aim.nodeAtEndRad(flown.end));
  let before = {
    inclinationRad: startInclinationRad,
    flown: flyAscent(startInclinationRad),
  };
  let beforeMiss = missOf(before.flown);
  if (Math.abs(beforeMiss) <= NODE_AIM_TOLERANCE_RAD) return before.flown;
  let inclinationRad =
    startInclinationRad - Math.sign(beforeMiss) * NODE_AIM_FIRST_STEP_RAD;
  for (let attempt = 1; attempt < NODE_AIMS; attempt += 1) {
    const flown = flyAscent(inclinationRad);
    const miss = missOf(flown);
    if (Math.abs(miss) <= NODE_AIM_TOLERANCE_RAD) return flown;
    const slope =
      (miss - beforeMiss) / (inclinationRad - before.inclinationRad);
    before = { inclinationRad, flown };
    beforeMiss = miss;
    inclinationRad -= miss / slope;
  }
  throw new MalformedTrajectoriesError(
    `profile.afterSeparation.${timeline.profileVehicle}.events`,
    `no parking orbit was found, within ${String(NODE_AIMS)} ascents, from which "${timeline.vehicle.id}"'s departure burn reaches the departure orbit's ascending node at its last event`,
  );
}

/** The angle from one direction to another, in (−π, π]. */
function angleFromRad(fromRad: number, toRad: number): number {
  const differenceRad = toRad - fromRad;
  return atan2(sin(differenceRad), cos(differenceRad));
}

/**
 * The heading over the ground at a site of the geodesic that comes to it
 * from a place: the way a vehicle falling from there comes in, clockwise
 * from north.
 */
function approachAzimuthRad(fromM: Vector3, site: GeodeticPosition): number {
  const back = geodesicInverse(site, geodeticFromEarthFixed(fromM));
  return back.initialAzimuthRad + Math.PI;
}

/** The planned end place of a timeline's last stretch, if it is a landing burn. */
function plannedEndOf(timeline: VehicleTimeline): GeodeticPosition | undefined {
  const last = timeline.afterSeparation.at(-1);
  return last?.kind === "landing-burn"
    ? plannedEndPlace(timeline, last.heightAboveSiteM)
    : undefined;
}

/**
 * An aim moved with its end: the same place relative to `to` in the launch
 * plane as `aim` is to `from`.
 */
function movedAim(
  plane: LaunchPlane,
  aim: LaunchPlanePosition,
  from: GeodeticPosition,
  to: GeodeticPosition,
): LaunchPlanePosition {
  const fromCoordinates = launchPlaneCoordinates(
    plane,
    earthFixedFromGeodetic(from),
  );
  const toCoordinates = launchPlaneCoordinates(
    plane,
    earthFixedFromGeodetic(to),
  );
  return {
    altitudeM:
      aim.altitudeM - fromCoordinates.altitudeM + toCoordinates.altitudeM,
    downrangeDistanceM:
      aim.downrangeDistanceM -
      fromCoordinates.downrangeDistanceM +
      toCoordinates.downrangeDistanceM,
  };
}

/**
 * A vehicle's Predicted trajectory as planned: from liftoff, at rest on the
 * launch pad, to its planned end, at rest, with a phase boundary at the
 * published time of every event it carries. It does not depend on T-zero.
 *
 * Throws a `RangeError` for a vehicle the plan does not have or that has no
 * trajectory, and a `MalformedTrajectoriesError` where the plan and the
 * profile disagree (see `vehicleTimeline`), where a burn cannot be flown
 * at the plan's times, or where the plan has no launch direction or target
 * orbit (`trajectoryPlan`), which `readMissionPlan` gives whenever a vehicle
 * has a planned end point.
 */
export function buildPlannedTrajectory(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
): Trajectory {
  return withClimb(plan, profile, (climb) =>
    plannedWith(plan, profile, vehicleId, climb, "end"),
  );
}

/** A vehicle's planned trajectory, to its end or its separation, with a climb. */
function plannedWith(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
  climb: () => Climb,
  through: "separation" | "end",
): Trajectory {
  const timeline = vehicleTimeline(plan, profile, vehicleId, { through });
  return {
    vehicleId,
    phases: phasesOf(
      fly(trajectoryPlan(plan), timeline, climb()),
      timeline.carried,
    ),
  };
}

/**
 * A vehicle's Predicted trajectory from liftoff to its separation from the
 * vehicles it flies with, which every one of them shares point for point.
 * A trajectory built for a vehicle begins with exactly these points; this
 * builds them for a vehicle whose own profile after separation is not yet
 * written. Throws as `buildPlannedTrajectory` does.
 */
export function buildTrajectoryUntilSeparation(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
): Trajectory {
  return withClimb(plan, profile, (climb) =>
    plannedWith(plan, profile, vehicleId, climb, "separation"),
  );
}

function correctionOf(plan: MissionPlan, vehicleId: string) {
  const correction = plan.handCorrections.find(
    (candidate) => candidate.vehicleId === vehicleId,
  );
  if (correction === undefined) {
    throw new RangeError(`vehicleId: "${vehicleId}" has no hand correction`);
  }
  return correction;
}

/**
 * The events at which a corrected trajectory may leave the plan: the start
 * of the aimed burn (the boostback), from which the fall is aimed anew, and
 * the start of the landing burn. Anywhere else, the flight model has no way
 * to fly from the plan to a corrected end.
 */
function allowedDepartures(timeline: VehicleTimeline): readonly string[] {
  const stretches = stretchesWithStarts(timeline);
  const last = stretches.at(-1);
  const beforeLast = stretches.at(-2);
  if (last?.stretch.kind !== "landing-burn") return [];
  return [
    ...(beforeLast?.stretch.kind === "powered-aiming"
      ? [beforeLast.startEvent]
      : []),
    last.startEvent,
  ];
}

/**
 * A vehicle's Predicted trajectory as changed by its hand correction: as
 * planned until the event at which the correction says its flight departed
 * from the plan, which must be the start of its aimed burn or of its
 * landing burn; from there, the same kinds of flight to the corrected end
 * point, where it ends at rest at the corrected end time. Departing at the
 * aimed burn, the burn aims the fall at the same place relative to the
 * corrected end as the plan's aim is to the planned end, so the landing
 * burn after it comes down the same way, to the corrected end. With
 * `burnEndsEarly`, the departure is during the aimed burn instead: the burn
 * flies as planned, aimed by the plan, until a cut-off solved so that the
 * fall reaches the same distance along the launch direction relative to
 * the corrected end as the plan's aim is to the planned end; it shares the
 * plan's points until then, and passes the burn's published end unpowered.
 * Every event it carries keeps its published time, and every point after
 * the departure is marked approximate.
 *
 * Throws as `buildPlannedTrajectory` does, a `RangeError` for a vehicle with
 * no hand correction, and a `MalformedTrajectoriesError` naming the allowed
 * events when the correction departs anywhere else, or when no cut-off
 * reaches the corrected end's distance.
 */
export function buildCorrectedTrajectory(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
): Trajectory {
  return withClimb(plan, profile, (climb) =>
    correctedWith(plan, profile, vehicleId, climb),
  );
}

/** A vehicle's corrected trajectory, with a climb. */
function correctedWith(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
  climb: () => Climb,
): Trajectory {
  const correction = correctionOf(plan, vehicleId);
  const timeline = vehicleTimeline(plan, profile, vehicleId, {
    through: "end",
  });
  const burnEndsEarly = correction.burnEndsEarly !== undefined;
  // Only the aimed burn can end early: a landing burn cut short is no end
  // at rest, which is all a corrected trajectory can end at so far.
  const allowed = allowedDepartures(timeline).slice(
    0,
    burnEndsEarly ? -1 : undefined,
  );
  if (!allowed.includes(correction.departsAtEvent)) {
    const where =
      allowed.length > 0
        ? allowed.map((event) => `"${event}"`).join(" or ")
        : burnEndsEarly
          ? "the start of an aimed burn followed by a landing burn, which this profile has not"
          : "the start of an aimed burn or a landing burn, which this profile has not";
    throw new MalformedTrajectoriesError(
      `profile.afterSeparation.${timeline.profileVehicle}.events`,
      burnEndsEarly
        ? `the hand correction for "${vehicleId}" departs during a burn that ends early, starting at "${correction.departsAtEvent}", but only an aimed burn can end early, at ${where}`
        : `the hand correction for "${vehicleId}" departs from the plan at "${correction.departsAtEvent}", but a corrected trajectory can depart only at ${where}`,
    );
  }
  const departure: Departure = {
    departsAtEvent: correction.departsAtEvent,
    burnEndsEarly,
    end: atRest(correction.endMissionClockSeconds, correction.endPoint),
    endPlace: correction.endPoint,
  };
  return {
    vehicleId,
    phases: phasesOf(
      fly(trajectoryPlan(plan), timeline, climb(), departure),
      timeline.carried,
    ),
  };
}

/**
 * What a trajectory built from the plan for a vehicle must honor: the
 * plan's carried events, the launch pad, and the vehicle's planned end
 * point, raised by the profile's height above its site: a fixed site, or a
 * droneship's typical position, from the plan, which the acceptance bar
 * holds the end to within its droneship tolerance; for a vehicle that
 * stays in orbit, the plan's target orbit; or, for one whose trajectory
 * ends at its last separation, that separation's time.
 */
export function plannedTrajectoryFacts(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
): PlannedTrajectoryFacts {
  const timeline = vehicleTimeline(plan, profile, vehicleId, {
    through: "end",
  });
  const { plannedEnd } = timeline.vehicle;
  const path = `profile.afterSeparation.${timeline.profileVehicle}.events`;
  if (plannedEnd.kind === "separation") {
    return {
      events: carriedEvents(plan),
      launchPad: plan.launchSite.position,
      plannedEnd: {
        kind: "separation",
        missionClockSeconds: timeline.lastSeparation.missionClockSeconds,
      },
    };
  }
  if (plannedEnd.kind === "drawn-to-separation") {
    // `vehicleTimeline` refuses to place such a vehicle's flight to its end.
    throw new MalformedTrajectoriesError(
      path,
      `cannot be held to a planned end, since "${timeline.vehicle.id}" is drawn only as far as "${plannedEnd.event}"`,
    );
  }
  if (plannedEnd.kind === "departure-orbit") {
    const { departureOrbit } = plan;
    if (!endsOnDepartureOrbit(timeline.afterSeparation)) {
      throw new MalformedTrajectoriesError(
        path,
        "must end with a coast on the departure orbit, after a burn onto it",
      );
    }
    if (departureOrbit === undefined) {
      throw new MalformedTrajectoriesError(
        "missionRecord",
        'is missing "departureOrbit", which a "departure-orbit" end needs',
      );
    }
    return {
      events: carriedEvents(plan),
      launchPad: plan.launchSite.position,
      plannedEnd: { kind: "departure-orbit", orbit: departureOrbit },
    };
  }
  if (plannedEnd.kind === "orbit") {
    if (!endsOnTargetOrbit(timeline.afterSeparation)) {
      throw new MalformedTrajectoriesError(
        path,
        "must end with a coast on the target orbit, after a burn into it",
      );
    }
    return {
      events: carriedEvents(plan),
      launchPad: plan.launchSite.position,
      plannedEnd: {
        kind: "orbit",
        orbit: targetOrbitOf(
          plan,
          `the "orbit" end of "${timeline.vehicle.id}"`,
        ),
      },
    };
  }
  const last = timeline.afterSeparation.at(-1);
  if (last?.kind !== "landing-burn") {
    throw new MalformedTrajectoriesError(
      path,
      "must end with a landing burn to the planned end",
    );
  }
  return {
    events: carriedEvents(plan),
    launchPad: plan.launchSite.position,
    plannedEnd: {
      kind: plannedEnd.kind,
      position: plannedEndPlace(timeline, last.heightAboveSiteM),
    },
  };
}

/**
 * What a vehicle's trajectory changed by its hand correction must honor:
 * the plan's carried events, the launch pad and the corrected end point.
 */
export function correctedTrajectoryFacts(
  plan: MissionPlan,
  vehicleId: string,
): CorrectedTrajectoryFacts {
  flyingVehicle(plan, vehicleId);
  return {
    events: carriedEvents(plan),
    launchPad: plan.launchSite.position,
    correctedEnd: correctionOf(plan, vehicleId).endPoint,
  };
}
