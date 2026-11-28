import type { GeodeticPosition } from "../geometry/geodesy";
import type { DepartureOrbit, Orbit } from "../geometry/orbit";
import type {
  LaunchDirectionHalf,
  LaunchDirectionQuadrant,
} from "../published-files/mission-file/mission-description";
import type { TZeroPrecision } from "../published-files/status-file/mission-status";
import type { EarthOrientation } from "../horizons/icrf";
import type { MissionEvent } from "../trajectory/trajectory";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { Site } from "./sites";

/**
 * One event of the plan, at its published mission-clock time, with what the
 * event-name mapping says of it.
 */
export interface PlannedEvent extends MissionEvent {
  /** Whether a trajectory carries it at a phase boundary. */
  readonly carried: boolean;
  /** Whether the vehicles it concerns part at it. */
  readonly separatesVehicles: boolean;
}

/**
 * How far a droneship may be from its typical position, as far as the
 * sources say: a radius around it, or unknown where no source gives a
 * position to compare with. It describes the typical position against
 * where a ship really sits, not the trajectory, which the acceptance bar
 * holds to the typical position itself.
 */
export type TypicalPositionUncertainty =
  | { readonly kind: "radius"; readonly radiusM: number }
  | { readonly kind: "unknown" };

/**
 * Whether a typical position rests on a figure a source published, such as
 * the center of a radio-license filing's area, or is inferred, such as a
 * distance laid along the mission's launch direction.
 */
export type TypicalPositionBasis = "published" | "inferred";

/**
 * A droneship's typical position for a kind of mission, with its stated
 * uncertainty and its basis. No provider publishes where a droneship sits
 * for a given mission, so the position is always approximate.
 */
export interface TypicalDroneshipPosition {
  readonly typicalPosition: GeodeticPosition;
  readonly uncertainty: TypicalPositionUncertainty;
  readonly basis: TypicalPositionBasis;
}

/**
 * Where a vehicle's flight is planned to end: at a fixed site, whose
 * position is exact, on a droneship, whose position is only typical, or,
 * for a vehicle that does not come back, on the plan's target orbit, or on
 * its departure orbit (`departure-orbit`), for an upper stage whose last
 * burn leaves Earth's orbit, as Roman's second stage's did; or,
 * for a vehicle whose mission's sources follow it only to its last
 * separation, there (`separation`), wherever it then is, as Falcon Heavy's
 * expended center core, whose fall no source gives. `event` is the event
 * at which the vehicle arrives there, such as `catch` or `landing`, or, on
 * an orbit, its last event, such as a deployment, or its separation.
 *
 * One kind is not an end of the vehicle's flight but of its drawing:
 * `drawn-to-separation`, for a vehicle whose flight goes on after its last
 * separation in ways nothing known gives, such as an Upcoming Falcon 9's
 * booster and second stage when no orbit is known (flight-model.md,
 * "Launch direction and target orbit", rule 3, "Otherwise show the ascent
 * only as far as staging"). Its trajectory ends at that separation, its
 * `event`, and its later events stay in the plan, listed but not drawn.
 */
export type PlannedEndPoint =
  | {
      readonly kind: "fixed-site";
      readonly site: Site;
      readonly event: string;
    }
  | ({
      readonly kind: "droneship";
      readonly event: string;
    } & TypicalDroneshipPosition)
  | {
      readonly kind: "orbit";
      readonly event: string;
    }
  | {
      readonly kind: "departure-orbit";
      readonly event: string;
    }
  | {
      readonly kind: "separation";
      readonly event: string;
    }
  | {
      readonly kind: "drawn-to-separation";
      readonly event: string;
    };

/**
 * The place a planned end point is at: a fixed site's position, or a
 * droneship's typical one; none for an orbit.
 */
export function plannedEndPosition(
  end: PlannedEndPoint,
): GeodeticPosition | undefined {
  switch (end.kind) {
    case "fixed-site":
      return end.site.position;
    case "droneship":
      return end.typicalPosition;
    case "orbit":
    case "departure-orbit":
    case "separation":
    case "drawn-to-separation":
      return undefined;
  }
}

/**
 * Where and when a capsule comes down on the sea, for a payload that
 * returns, as Orion does: the point, on the ellipsoid, which is always
 * approximate, with its stated uncertainty and its basis, as a droneship's
 * typical position has them; the splashdown's event; and the event at which
 * the capsule meets the air, entry interface, after which every point of
 * its path is marked approximate, since the entry is steered to a point
 * known only roughly.
 *
 * It is kept apart from `plannedEnd`: a planned end point is where a
 * trajectory built from the vehicle profile ends, and a payload's is not
 * built from one. It is Tracked from its deployment, and only its entry,
 * from its last measured state, is Predicted (`flyCapsuleEntry`).
 */
export interface PlannedSplashdown {
  readonly event: string;
  readonly entryEvent: string;
  readonly position: GeodeticPosition;
  readonly uncertainty: TypicalPositionUncertainty;
  readonly basis: TypicalPositionBasis;
}

export interface PlannedVehicle {
  readonly id: string;
  /** A vehicle kind from the event-name mapping, such as `booster`. */
  readonly kind: string;
  /**
   * Which of the vehicle profile's vehicles of its kind it flies as, where
   * the profile tells them apart by role, as Falcon Heavy's side boosters
   * and center core are told apart (`VehicleProfile.roles`).
   */
  readonly role?: string;
  /** Absent for a vehicle with no trajectory, such as a payload batch. */
  readonly plannedEnd?: PlannedEndPoint;
  /**
   * The carried event after which every point of the vehicle's trajectory
   * is marked approximate, where the record names one (`approximateAfter`):
   * its path from then on rests on an estimate or on no source, as Artemis
   * I's upper stage's does from its perigee raise maneuver, flown to an
   * estimated parking orbit. The point at the event itself is not marked.
   * Only a vehicle with a planned end has one.
   */
  readonly approximateAfterEvent?: string;
  /** Where a payload that returns comes down; only a payload has one. */
  readonly splashdown?: PlannedSplashdown;
}

/** The heading of the launch, clockwise from north. */
export interface LaunchDirection {
  /** The heading over the ground, which the vehicles' paths follow. */
  readonly azimuthGroundRelativeRad: number;
  /** The heading in the inertial frame. */
  readonly azimuthInertialRad: number;
  /**
   * Present only where the record marks the heading as an estimate with a
   * range (`"source": "estimate"` and `estimateRange`), as NROL-97's is,
   * known only as "north-easterly": the range of headings over the ground
   * the estimate stands for, which holds both headings. The builder then
   * marks approximate every point whose position the heading shapes
   * (`buildPlannedTrajectory`). A heading derived from an orbit, such as
   * sl-10-42's, has none, and its points stay as they were.
   */
  readonly estimateRange?: {
    readonly fromRad: number;
    readonly toRad: number;
    /**
     * The quadrant of the compass the range is, where it is exactly one:
     * `northeast` for 0° to 90°, as NROL-97's is. Then the quadrant is all
     * that is known of the heading, which the publisher writes in the
     * mission file (`launchDirectionKnownOnlyAs`) for the page to say.
     * Absent for any other range, which no published key describes yet.
     */
    readonly wholeQuadrant?: LaunchDirectionQuadrant;
    /**
     * The half of the compass the range is, where it is exactly one, two
     * quadrants together: `south` for 90° to 270°, as the estimate an
     * Upcoming mission from Vandenberg is drawn on when no source gives its
     * heading (`approximateLaunchDirection`). Then the half is all that the
     * record holds of the heading, which the publisher writes in the
     * mission file (`launchDirectionEstimatedAs`) for the page to say.
     * `north`, from 270° through 0° to 90°, is a range the record cannot
     * give, since it runs from a larger heading to a smaller one.
     */
    readonly wholeHalf?: LaunchDirectionHalf;
  };
}

/** A planned event that did not happen as planned. */
export interface EventNotFlownAsPlanned {
  readonly name: string;
  /** False when it did not happen at all. */
  readonly flown: boolean;
}

/**
 * How a burn that ended early is timed: `end-point-downrange-distance`, the
 * only rule so far, solves its cut-off so that the vehicle comes down at the
 * corrected end point's distance along the launch direction.
 */
export interface BurnEndsEarly {
  readonly cutOffSolvedFor: "end-point-downrange-distance";
}

/**
 * A hand correction: what a vehicle did instead of reaching its planned end
 * point, such as Flight 15's diverted booster. Its trajectory follows the
 * plan until `departsAtEvent`, or, with `burnEndsEarly`, until the solved
 * cut-off of the burn that starts there, then flies to `endPoint`, where it
 * ends at `endMissionClockSeconds`. Every event keeps its published time.
 */
export interface HandCorrection {
  readonly vehicleId: string;
  /**
   * The carried event of the vehicle at which its flight left the plan, or,
   * with `burnEndsEarly`, the start of the burn during which it did.
   */
  readonly departsAtEvent: string;
  /**
   * Present when the flight left the plan during the burn that starts at
   * `departsAtEvent`: the burn flies as planned and ends early, at a moment
   * the builder solves for by this rule, which the record does not give.
   */
  readonly burnEndsEarly?: BurnEndsEarly;
  readonly endMissionClockSeconds: number;
  /** Where the vehicle's flight ended. Always approximate. */
  readonly endPoint: GeodeticPosition;
  readonly eventsNotFlownAsPlanned: readonly EventNotFlownAsPlanned[];
}

/**
 * A mission's plan, as the trajectory builder needs it, with the hand
 * corrections from what is known as flown. Every time is on the mission
 * clock.
 */
export interface MissionPlan {
  readonly title: string;
  /** The rocket's name, which a vehicle profile must share. */
  readonly rocket: string;
  /**
   * The vehicle profile the mission flies, by its `id`, where the record
   * names one (`rocket.vehicleProfileId`). A rocket with several kinds of
   * mission has several profiles, and only the record can say which; with
   * none named, the rocket's own profile is used if it has only one
   * (`vehicleProfileFor`).
   */
  readonly vehicleProfileId?: string;
  /**
   * T-zero, in UTC milliseconds since the Unix epoch. Trajectories are built
   * on the mission clock and never use it, so a change of T-zero needs no
   * rebuilding.
   */
  readonly tZeroMs: number;
  /**
   * How precisely `tZeroMs` is known, as the record's `tZero.precision`
   * gives it: `"second"`, or `"minute"` for Launch Library 2's `net` on a
   * past mission. `tZeroMs` is to the second either way; the status file
   * carries this beside it.
   */
  readonly tZeroPrecision: TZeroPrecision;
  readonly launchSite: Site;
  /**
   * Absent only where no vehicle has a planned end point, and so no
   * trajectory is built, such as a generated record before its rocket has
   * a vehicle profile: the record's sources give no launch direction, and
   * none is invented. The reader requires it as soon as one vehicle has a
   * planned end point (`trajectoryPlan`).
   */
  readonly launchDirection?: LaunchDirection;
  /**
   * Absent where no vehicle has a planned end point, as `launchDirection`
   * may be, and where every vehicle that has one is a booster whose end is
   * not on an orbit, whose flight never uses it, as NROL-97's record gives its side boosters and
   * center core planned ends and its second stage, whose orbit no source
   * gives, none: no orbit is invented to build the boosters. The reader
   * requires it as soon as an upper stage or a ship has a planned end
   * point, and the builder refuses a flight to orbit without it
   * (`targetOrbitOf`). For a mission whose upper stage leaves Earth's
   * orbit, the parking orbit its first burn reaches, from which its last
   * burn departs.
   */
  readonly targetOrbit?: Orbit;
  /**
   * The orbit an upper stage leaves Earth on after its parking orbit, as
   * the record's `departureOrbit` gives it: present exactly when a vehicle
   * of the plan ends on it (`PlannedEndPoint`'s `departure-orbit`).
   */
  readonly departureOrbit?: DepartureOrbit;
  /**
   * Earth's orientation at T-zero, the axes of this library's inertial
   * frame in the ICRF, where the record gives the Moon's positions it is
   * taken from (`earthOrientationAtTZero`,
   * `earthOrientationFromMoonPositions`): what turns a state measured in a
   * calendar-based frame, such as NASA's as-flown states of Orion, into
   * the inertial frame (`inertialFromIcrf`).
   */
  readonly earthOrientationAtTZero?: EarthOrientation;
  readonly vehicles: readonly PlannedVehicle[];
  /** Every event, carried or not, in the order the record lists them. */
  readonly events: readonly PlannedEvent[];
  readonly handCorrections: readonly HandCorrection[];
}

/**
 * A plan with what building any trajectory needs: its launch direction.
 * `readMissionPlan` gives it whenever a vehicle has a planned end point,
 * and the trajectory builder takes only this. The target orbit, which only
 * a flight to orbit needs, may still be absent (`targetOrbitOf`).
 */
export interface TrajectoryPlan extends MissionPlan {
  readonly launchDirection: LaunchDirection;
}

/**
 * The plan, as one a trajectory can be built from. Throws a
 * `MalformedTrajectoriesError` for a plan without its launch direction,
 * which `readMissionPlan` gives only where no vehicle has a planned end
 * point, and so nothing is to be built.
 */
export function trajectoryPlan(plan: MissionPlan): TrajectoryPlan {
  const { launchDirection } = plan;
  if (launchDirection === undefined) missingForATrajectory("launchDirection");
  return { ...plan, launchDirection };
}

/**
 * The plan's target orbit, for a flight that needs it: `needs` says what,
 * such as `the powered ascent of "upper-stage"`. Throws a
 * `MalformedTrajectoriesError` for a plan without one, which
 * `readMissionPlan` gives only where every vehicle with a planned end point
 * is a booster whose end is not on an orbit.
 */
export function targetOrbitOf(plan: MissionPlan, needs: string): Orbit {
  if (plan.targetOrbit === undefined) {
    throw new MalformedTrajectoriesError(
      "missionRecord",
      `is missing "targetOrbit", which ${needs} needs`,
    );
  }
  return plan.targetOrbit;
}

function missingForATrajectory(key: string): never {
  throw new MalformedTrajectoriesError(
    "missionRecord",
    `is missing "${key}", which building a trajectory needs; the plan has none because no vehicle of it has a planned end point`,
  );
}

/**
 * The events a trajectory carries, as the trajectory model holds them: what
 * the builder passes to the acceptance bar and what a trajectory file lists.
 * Events that only mark the mission clock are left out.
 */
export function carriedEvents(plan: MissionPlan): readonly MissionEvent[] {
  return plan.events
    .filter((event) => event.carried)
    .map(({ name, missionClockSeconds, vehicleIds }) => ({
      name,
      missionClockSeconds,
      vehicleIds,
    }));
}

/** The carried events that concern one vehicle, in order on the clock. */
export function carriedEventsOf(
  plan: MissionPlan,
  vehicleId: string,
): readonly PlannedEvent[] {
  return plan.events
    .filter((event) => event.carried && event.vehicleIds.includes(vehicleId))
    .toSorted((a, b) => a.missionClockSeconds - b.missionClockSeconds);
}
