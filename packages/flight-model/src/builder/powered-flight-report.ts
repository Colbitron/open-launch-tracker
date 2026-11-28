// What a built trajectory's powered flight asks of its engines, and what
// its glides through the atmosphere put its vehicle through. The acceptance
// bar judges a trajectory's shape; this judges whether a rocket could fly
// it: the thrust each powered stretch implies once gravity and drag are
// taken away, how far that thrust tilts from vertical, how hard the air
// slows a glide and whether it climbs back out, and whether the final
// descent sinks below where it ends.

import {
  inertialFromEarthFixed,
  inertialVectorFromEarthFixed,
} from "../geometry/frames";
import {
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, length, scale, subtract } from "../geometry/vector";
import { WGS84_EARTH_ROTATION_RATE_RAD_PER_S } from "../geometry/wgs84";
import type { MissionPlan } from "../plan/mission-plan";
import type { VehicleProfile } from "../plan/vehicle-profile";
import {
  sampleTrajectory,
  trajectorySpan,
} from "../trajectory/sample-trajectory";
import type { Trajectory } from "../trajectory/trajectory";
import { speedOfSoundMPerS } from "./atmosphere";
import type { Orbit } from "../geometry/orbit";
import {
  dragFromAirVelocityMPerS2,
  gravityMPerS2,
  gravityWithOblatenessMPerS2,
} from "./dynamics";
import { eccentricityAcrossRadiusM, meanElements } from "./orbit-flight";
import {
  stretchesWithStarts,
  timeOf,
  vehicleTimeline,
} from "./vehicle-timeline";
import { acos, hypot } from "../math/math";

/** What one powered stretch of a trajectory asks of its engines. */
export interface PoweredStretchReport {
  readonly phaseName: string;
  readonly startMissionClockSeconds: number;
  readonly endMissionClockSeconds: number;
  /** The thrust acceleration just after the stretch starts. */
  readonly thrustAtStartMPerS2: number;
  /** The thrust acceleration just before it ends. */
  readonly thrustAtEndMPerS2: number;
  readonly smallestThrustMPerS2: number;
  readonly largestThrustMPerS2: number;
  /** The largest angle between the thrust and the local vertical. */
  readonly largestTiltRad: number;
  /** The change of velocity the thrust gives: its integral over the stretch. */
  readonly velocityChangeMPerS: number;
  /**
   * The smallest and largest angle between the thrust and the velocity
   * relative to inertial space: near zero for a burn along the velocity,
   * near π for one straight back.
   */
  readonly smallestAngleFromVelocityRad: number;
  readonly largestAngleFromVelocityRad: number;
  /**
   * The part of the change of velocity across the plane of the vehicle's
   * orbit at the stretch's start (its position and inertial velocity), as
   * a size: what the stretch spends turning that plane.
   */
  readonly acrossPlaneVelocityChangeMPerS: number;
  /** The thrust at each sampled time, for plots and tables. */
  readonly samples: readonly ThrustSample[];
}

export interface ThrustSample {
  readonly missionClockSeconds: number;
  /** Altitude above the WGS 84 ellipsoid at the time. */
  readonly altitudeM: number;
  readonly thrustMPerS2: number;
  readonly tiltRad: number;
  /** The angle between the thrust and the velocity relative to inertial space. */
  readonly angleFromVelocityRad: number;
}

/** A thrust sample with the vectors the stretch's totals need. */
interface ThrustAt {
  readonly sample: ThrustSample;
  /** Thrust, in the inertial frame. */
  readonly inertialThrustMPerS2: Vector3;
  /** The state, in the inertial frame. */
  readonly inertial: CartesianState;
}

/**
 * The last part of the final descent, below `belowHeightM` above where it
 * ends: how far it strays from the vertical through its end point, how fast
 * it moves sideways and how far its thrust leans, at most. A catch at a
 * tower comes down this part close to vertical, slowly and upright.
 */
export interface FinalApproach {
  readonly belowHeightM: number;
  /** The largest horizontal distance from the end point's vertical. */
  readonly largestOffsetM: number;
  /** The largest speed across the end point's vertical, relative to the ground. */
  readonly largestSidewaysSpeedMPerS: number;
  /** The largest angle between the thrust and the local vertical. */
  readonly largestTiltRad: number;
}

/**
 * What a glide through the atmosphere puts its vehicle through, from where
 * it meets the atmosphere to the end of the glide.
 */
export interface GlideReport {
  readonly phaseName: string;
  readonly startMissionClockSeconds: number;
  readonly endMissionClockSeconds: number;
  /**
   * The largest deceleration the air gives the vehicle, drag and lift
   * together: what is felt aboard.
   */
  readonly peakDecelerationMPerS2: number;
  readonly peakDecelerationMissionClockSeconds: number;
  readonly peakDecelerationAltitudeM: number;
  /**
   * How far the glide climbs back above the lowest altitude it has reached
   * so far, at most: zero for a glide that only ever descends.
   */
  readonly largestClimbM: number;
  /**
   * The largest ratio of lift to drag the glide uses, where the air slows
   * it by at least `LIFT_TO_DRAG_FROM_MPER_S2`, above which the ratio is
   * well measured.
   */
  readonly largestLiftToDragRatio: number;
  /** The glide at each sampled time, for plots and tables. */
  readonly samples: readonly GlideSample[];
}

export interface GlideSample {
  readonly missionClockSeconds: number;
  readonly altitudeM: number;
  readonly groundRelativeSpeedMPerS: number;
  /** Speed relative to the air, which is still, over the speed of sound. */
  readonly machNumber: number;
  readonly decelerationMPerS2: number;
  /** Lift over drag: the air's force across the velocity over that along it. */
  readonly liftToDragRatio: number;
}

/**
 * What a burn into orbit put the vehicle on: the mean orbit of the coast
 * after it, and whether that is the plan's target orbit or, where the
 * target was too nearly circular to reach from where the burn ends, the
 * least eccentric orbit of its size and inclination (see `solveInsertion`).
 */
export interface InsertionReport {
  readonly phaseName: string;
  readonly startMissionClockSeconds: number;
  readonly endMissionClockSeconds: number;
  /** The mean orbit (`meanOrbit`) from the burn's end. */
  readonly meanOrbit: Orbit;
  /**
   * The mean eccentricity vector's part across the radius at the burn's
   * end, times the mean semi-major axis: zero for a burn flown to the
   * least eccentric orbit of its size.
   */
  readonly eccentricityAcrossRadiusM: number;
  /**
   * `target` where the mean orbit's perigee and apogee are the target's,
   * within `INSERTION_MATCH_M`; `least-eccentric` where they are not, but
   * its size, (perigee + apogee) / 2, is, its part across the radius is
   * zero, both within `INSERTION_MATCH_M`, and it is more spread than the
   * target, which was too nearly circular to reach; `missed` otherwise.
   */
  readonly flownTo: "target" | "least-eccentric" | "missed";
}

/**
 * How close a burn's mean orbit must come to an orbit to be said to be on
 * it: ten times the meter to which the burn is solved, which leaves room
 * for the trajectory file's rounding of the burn's end.
 */
export const INSERTION_MATCH_M = 10;

export interface PoweredFlightReport {
  readonly poweredStretches: readonly PoweredStretchReport[];
  /** Each burn into orbit, in order. */
  readonly insertions: readonly InsertionReport[];
  /** Each glide of the trajectory, in order. */
  readonly glides: readonly GlideReport[];
  /**
   * How far the final powered stretch, the landing, sinks below the height
   * it ends at, at its lowest: zero when it never does.
   */
  readonly finalDescentDipM: number;
  /** The final descent below `FINAL_APPROACH_HEIGHT_M` above its end. */
  readonly finalApproach: FinalApproach;
}

/** The height above its end below which the final approach is measured. */
export const FINAL_APPROACH_HEIGHT_M = 100;

/** How often the report samples a powered stretch. */
const SAMPLE_SPACING_SECONDS = 0.1;
/** How often the report samples a glide, which lasts many minutes. */
const GLIDE_SAMPLE_SPACING_SECONDS = 1;
/**
 * The deceleration above which a glide's lift-to-drag ratio counts towards
 * its largest: where the air is too thin to slow the vehicle by this much,
 * the ratio of two tiny forces is mostly the interpolation's error.
 */
const LIFT_TO_DRAG_FROM_MPER_S2 = 0.5;
/** The half-width of the difference that gives acceleration. */
const DIFFERENCE_SECONDS = 0.005;

function earthFixedAt(
  trajectory: Trajectory,
  missionClockSeconds: number,
): CartesianState {
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) {
    throw new RangeError(
      `trajectory: has no position at ${String(missionClockSeconds)} s, inside a powered stretch of its profile`,
    );
  }
  return sample.earthFixed;
}

/**
 * A trajectory's acceleration relative to inertial space at a time within
 * a span, expressed in the Earth-fixed frame: its acceleration in that
 * frame, from a difference that stays within the span, plus the Coriolis
 * and centrifugal terms of that turning frame. With its state at the time.
 */
function inertialAccelerationAt(
  trajectory: Trajectory,
  missionClockSeconds: number,
  {
    fromSeconds,
    toSeconds,
  }: { readonly fromSeconds: number; readonly toSeconds: number },
): { readonly state: CartesianState; readonly accelerationMPerS2: Vector3 } {
  const before = Math.max(
    fromSeconds,
    missionClockSeconds - DIFFERENCE_SECONDS,
  );
  const after = Math.min(toSeconds, missionClockSeconds + DIFFERENCE_SECONDS);
  // Just before the stretch's end, so the phase in force is this one.
  const state = earthFixedAt(
    trajectory,
    Math.min(missionClockSeconds, toSeconds - 1e-6),
  );
  const accelerationMPerS2 = scale(
    subtract(
      earthFixedAt(trajectory, Math.min(after, toSeconds - 1e-6)).velocityMPerS,
      earthFixedAt(trajectory, before).velocityMPerS,
    ),
    1 / (Math.min(after, toSeconds - 1e-6) - before),
  );
  const omega = WGS84_EARTH_ROTATION_RATE_RAD_PER_S;
  const [x, y] = state.positionM;
  const [vx, vy] = state.velocityMPerS;
  const coriolisAndCentrifugal: Vector3 = [
    -2 * omega * vy - omega * omega * x,
    2 * omega * vx - omega * omega * y,
    0,
  ];
  return {
    state,
    accelerationMPerS2: add(accelerationMPerS2, coriolisAndCentrifugal),
  };
}

/**
 * The thrust acceleration a trajectory implies at a time within a powered
 * stretch: its acceleration relative to inertial space less gravity and,
 * in the air, drag.
 */
function thrustAt(
  trajectory: Trajectory,
  missionClockSeconds: number,
  span: { readonly fromSeconds: number; readonly toSeconds: number },
  ballisticCoefficientKgPerM2: number | undefined,
): ThrustAt {
  const { state, accelerationMPerS2 } = inertialAccelerationAt(
    trajectory,
    missionClockSeconds,
    span,
  );
  const withoutGravity = subtract(
    accelerationMPerS2,
    gravityMPerS2(state.positionM),
  );
  const thrust =
    ballisticCoefficientKgPerM2 === undefined
      ? withoutGravity
      : subtract(
          withoutGravity,
          dragFromAirVelocityMPerS2(
            state.positionM,
            state.velocityMPerS,
            ballisticCoefficientKgPerM2,
          ),
        );
  const thrustMPerS2 = length(thrust);
  const vertical = eastNorthUpFromEarthFixedVelocity(
    thrust,
    geodeticFromEarthFixed(state.positionM),
  )[2];
  const inertial = inertialFromEarthFixed(state, missionClockSeconds);
  const inertialThrustMPerS2 = inertialVectorFromEarthFixed(
    thrust,
    missionClockSeconds,
  );
  const angleCosine =
    dot(inertialThrustMPerS2, inertial.velocityMPerS) /
    (thrustMPerS2 * length(inertial.velocityMPerS));
  return {
    sample: {
      missionClockSeconds,
      altitudeM: geodeticFromEarthFixed(state.positionM).altitudeM,
      thrustMPerS2,
      tiltRad: acos(Math.max(-1, Math.min(1, vertical / thrustMPerS2))),
      angleFromVelocityRad: acos(Math.max(-1, Math.min(1, angleCosine))),
    },
    inertialThrustMPerS2,
    inertial,
  };
}

function times(
  fromSeconds: number,
  toSeconds: number,
  spacing: number,
): number[] {
  const count = Math.max(1, Math.ceil((toSeconds - fromSeconds) / spacing));
  return Array.from(
    { length: count + 1 },
    (_, index) => fromSeconds + ((toSeconds - fromSeconds) * index) / count,
  );
}

/**
 * What a glide puts its vehicle through: the deceleration the air gives
 * it, which is its acceleration relative to inertial space less gravity
 * (with Earth's oblateness, as the glide is flown), and its altitude, at
 * `GLIDE_SAMPLE_SPACING_SECONDS`.
 */
function glideReport(
  trajectory: Trajectory,
  span: {
    readonly phaseName: string;
    readonly fromSeconds: number;
    readonly toSeconds: number;
  },
): GlideReport {
  const samples = times(
    span.fromSeconds,
    span.toSeconds,
    GLIDE_SAMPLE_SPACING_SECONDS,
  ).map((missionClockSeconds): GlideSample => {
    const { state, accelerationMPerS2 } = inertialAccelerationAt(
      trajectory,
      missionClockSeconds,
      span,
    );
    const air = subtract(
      accelerationMPerS2,
      gravityWithOblatenessMPerS2(state.positionM),
    );
    // In the Earth-fixed frame the air is still, so the velocity there is
    // the velocity relative to the air.
    const along = scale(state.velocityMPerS, 1 / length(state.velocityMPerS));
    const dragMPerS2 = -dot(air, along);
    const altitudeM = geodeticFromEarthFixed(state.positionM).altitudeM;
    return {
      missionClockSeconds,
      altitudeM,
      groundRelativeSpeedMPerS: length(state.velocityMPerS),
      machNumber: length(state.velocityMPerS) / speedOfSoundMPerS(altitudeM),
      decelerationMPerS2: length(air),
      liftToDragRatio:
        length(subtract(air, scale(along, -dragMPerS2))) / dragMPerS2,
    };
  });
  const peak = samples.reduce((best, sample) =>
    sample.decelerationMPerS2 > best.decelerationMPerS2 ? sample : best,
  );
  let lowestM = Infinity;
  let largestClimbM = 0;
  for (const { altitudeM } of samples) {
    lowestM = Math.min(lowestM, altitudeM);
    largestClimbM = Math.max(largestClimbM, altitudeM - lowestM);
  }
  return {
    phaseName: span.phaseName,
    startMissionClockSeconds: span.fromSeconds,
    endMissionClockSeconds: span.toSeconds,
    peakDecelerationMPerS2: peak.decelerationMPerS2,
    peakDecelerationMissionClockSeconds: peak.missionClockSeconds,
    peakDecelerationAltitudeM: peak.altitudeM,
    largestClimbM,
    largestLiftToDragRatio: Math.max(
      0,
      ...samples
        .filter(
          ({ decelerationMPerS2 }) =>
            decelerationMPerS2 >= LIFT_TO_DRAG_FROM_MPER_S2,
        )
        .map(({ liftToDragRatio }) => liftToDragRatio),
    ),
    samples,
  };
}

/**
 * Where the trajectory's burn phase of a name that starts at an event ends:
 * at the burn's published end, or, for a hand-corrected burn that ended
 * early, at its cut-off, after which the vehicle falls unpowered.
 */
function burnPhaseEnd(
  trajectory: Trajectory,
  phaseName: string,
  startEvent: string,
): number | undefined {
  return trajectory.phases
    .find(
      (phase) => phase.name === phaseName && phase.startEvent === startEvent,
    )
    ?.points.at(-1)?.missionClockSeconds;
}

/**
 * Reports what a trajectory built from a plan and a profile asks of its
 * engines in each powered stretch of the profile (powered flight, aimed
 * burns, burns to and out of orbit and landing burns, not unpowered flight
 * or coasts), what each glide puts the vehicle through, how far its final
 * descent sinks below its end, and how its final approach, the last
 * `FINAL_APPROACH_HEIGHT_M` above its end, strays from the vertical. The
 * final landing burn is taken to run to the trajectory's end, which covers
 * a corrected trajectory too. Thrust is an acceleration: the force over the
 * vehicle's mass at the time.
 *
 * Drag is taken away with the profile's ballistic coefficient for each
 * stretch in the air (a burn above the atmosphere has none), so the report
 * is only as good as that estimate; where drag is small, as in the thin air
 * of a boostback, it hardly matters. Throws as
 * `buildPlannedTrajectory` does for a plan and profile that disagree, and a
 * `RangeError` for a trajectory with no position inside a powered stretch.
 */
export function poweredFlightReport(
  plan: MissionPlan,
  profile: VehicleProfile,
  trajectory: Trajectory,
): PoweredFlightReport {
  const timeline = vehicleTimeline(plan, profile, trajectory.vehicleId, {
    through: "end",
  });
  const trajectoryEnd = trajectorySpan(trajectory).endMissionClockSeconds;
  const all = stretchesWithStarts(timeline);
  const powered = all.flatMap(
    (
      timed,
      index,
    ): readonly {
      readonly phaseName: string;
      readonly fromSeconds: number;
      readonly toSeconds: number;
      readonly ballisticCoefficientKgPerM2?: number;
    }[] => {
      const { stretch, startEvent } = timed;
      const fromSeconds = timed.startSeconds;
      switch (stretch.kind) {
        case "unpowered":
        case "coasting":
          return [];
        case "powered-to-orbit":
        case "powered-to-departure":
          return [
            {
              phaseName: stretch.phaseName,
              fromSeconds,
              toSeconds: timeOf(timed, stretch.to.name),
            },
          ];
        case "deorbit-and-glide":
          return [
            {
              phaseName: stretch.burn.phaseName,
              fromSeconds,
              toSeconds: timeOf(timed, stretch.burn.to.name),
            },
          ];
        case "powered-aiming":
          return [
            {
              phaseName: stretch.burn.phaseName,
              fromSeconds,
              toSeconds:
                burnPhaseEnd(trajectory, stretch.burn.phaseName, startEvent) ??
                timeOf(timed, stretch.burn.to.name),
              ballisticCoefficientKgPerM2:
                stretch.burn.ballisticCoefficientKgPerM2,
            },
          ];
        case "powered":
        case "powered-ascent":
        case "landing-burn":
          return [
            {
              phaseName: stretch.phaseName,
              fromSeconds,
              toSeconds:
                index === all.length - 1
                  ? trajectoryEnd
                  : timeOf(timed, stretch.to.name),
              ballisticCoefficientKgPerM2: stretch.ballisticCoefficientKgPerM2,
            },
          ];
      }
    },
  );

  const poweredStretches = powered.map((span) => {
    const sampled = times(
      span.fromSeconds,
      span.toSeconds,
      SAMPLE_SPACING_SECONDS,
    ).map((time) =>
      thrustAt(trajectory, time, span, span.ballisticCoefficientKgPerM2),
    );
    const samples = sampled.map(({ sample }) => sample);
    const thrusts = samples.map(({ thrustMPerS2 }) => thrustMPerS2);
    const angles = samples.map(
      ({ angleFromVelocityRad }) => angleFromVelocityRad,
    );
    const start = sampled[0]?.inertial;
    const normal =
      start === undefined
        ? ([0, 0, 0] as const)
        : scale(
            cross(start.positionM, start.velocityMPerS),
            1 / length(cross(start.positionM, start.velocityMPerS)),
          );
    // The trapezoid rule over the samples.
    let velocityChangeMPerS = 0;
    let acrossPlaneMPerS = 0;
    sampled.slice(1).forEach((after, index) => {
      const before = sampled[index];
      if (before === undefined) return;
      const seconds =
        after.sample.missionClockSeconds - before.sample.missionClockSeconds;
      velocityChangeMPerS +=
        ((before.sample.thrustMPerS2 + after.sample.thrustMPerS2) / 2) *
        seconds;
      acrossPlaneMPerS +=
        ((dot(before.inertialThrustMPerS2, normal) +
          dot(after.inertialThrustMPerS2, normal)) /
          2) *
        seconds;
    });
    return {
      phaseName: span.phaseName,
      startMissionClockSeconds: span.fromSeconds,
      endMissionClockSeconds: span.toSeconds,
      thrustAtStartMPerS2: thrusts[0] ?? Number.NaN,
      thrustAtEndMPerS2: thrusts.at(-1) ?? Number.NaN,
      smallestThrustMPerS2: Math.min(...thrusts),
      largestThrustMPerS2: Math.max(...thrusts),
      largestTiltRad: Math.max(...samples.map(({ tiltRad }) => tiltRad)),
      velocityChangeMPerS,
      smallestAngleFromVelocityRad: Math.min(...angles),
      largestAngleFromVelocityRad: Math.max(...angles),
      acrossPlaneVelocityChangeMPerS: Math.abs(acrossPlaneMPerS),
      samples,
    };
  });

  const { targetOrbit } = plan;
  const insertions = all.flatMap((timed) => {
    const { stretch } = timed;
    if (stretch.kind !== "powered-to-orbit" || targetOrbit === undefined) {
      return [];
    }
    const endSeconds = timeOf(timed, stretch.to.name);
    const state = inertialFromEarthFixed(
      earthFixedAt(trajectory, endSeconds),
      endSeconds,
    );
    const elements = meanElements(state);
    if (elements === undefined) return [];
    const { orbit } = elements;
    const across = eccentricityAcrossRadiusM(state, elements);
    const within = (a: number, b: number) =>
      Math.abs(a - b) <= INSERTION_MATCH_M;
    const flownTo: InsertionReport["flownTo"] =
      within(orbit.perigeeAltitudeM, targetOrbit.perigeeAltitudeM) &&
      within(orbit.apogeeAltitudeM, targetOrbit.apogeeAltitudeM)
        ? "target"
        : within(
              (orbit.perigeeAltitudeM + orbit.apogeeAltitudeM) / 2,
              (targetOrbit.perigeeAltitudeM + targetOrbit.apogeeAltitudeM) / 2,
            ) &&
            within(across, 0) &&
            orbit.apogeeAltitudeM - orbit.perigeeAltitudeM >
              targetOrbit.apogeeAltitudeM - targetOrbit.perigeeAltitudeM
          ? "least-eccentric"
          : "missed";
    return [
      {
        phaseName: stretch.phaseName,
        startMissionClockSeconds: timed.startSeconds,
        endMissionClockSeconds: endSeconds,
        meanOrbit: orbit,
        eccentricityAcrossRadiusM: across,
        flownTo,
      },
    ];
  });

  const glides = all.flatMap((timed) =>
    timed.stretch.kind === "deorbit-and-glide"
      ? [
          glideReport(trajectory, {
            phaseName: timed.stretch.glide.phaseName,
            fromSeconds: timeOf(timed, timed.stretch.descent.to.name),
            toSeconds: timeOf(timed, timed.stretch.glide.to.name),
          }),
        ]
      : [],
  );

  const landing = powered.at(-1);
  const end = earthFixedAt(trajectory, trajectoryEnd);
  const endPlace = geodeticFromEarthFixed(end.positionM);
  const descent =
    landing === undefined
      ? []
      : times(
          landing.fromSeconds,
          landing.toSeconds,
          SAMPLE_SPACING_SECONDS / 2,
        ).map((time) => {
          const state = earthFixedAt(trajectory, time);
          const [east, north, up] = eastNorthUpFromEarthFixedVelocity(
            subtract(state.positionM, end.positionM),
            endPlace,
          );
          const [eastMPerS, northMPerS] = eastNorthUpFromEarthFixedVelocity(
            state.velocityMPerS,
            endPlace,
          );
          return {
            time,
            heightM: up,
            altitudeM: geodeticFromEarthFixed(state.positionM).altitudeM,
            offsetM: hypot(east, north),
            sidewaysMPerS: hypot(eastMPerS, northMPerS),
          };
        });
  const lowestM = Math.min(
    endPlace.altitudeM,
    ...descent.map(({ altitudeM }) => altitudeM),
  );
  const approach = descent.filter(
    ({ heightM }) => heightM <= FINAL_APPROACH_HEIGHT_M,
  );
  const landingSamples = poweredStretches.at(-1)?.samples ?? [];
  const approachStart = approach[0]?.time ?? Infinity;
  return {
    poweredStretches,
    insertions,
    glides,
    finalDescentDipM: Math.max(0, endPlace.altitudeM - lowestM),
    finalApproach: {
      belowHeightM: FINAL_APPROACH_HEIGHT_M,
      largestOffsetM: Math.max(0, ...approach.map(({ offsetM }) => offsetM)),
      largestSidewaysSpeedMPerS: Math.max(
        0,
        ...approach.map(({ sidewaysMPerS }) => sidewaysMPerS),
      ),
      largestTiltRad: Math.max(
        0,
        ...landingSamples
          .filter(
            ({ missionClockSeconds }) => missionClockSeconds >= approachStart,
          )
          .map(({ tiltRad }) => tiltRad),
      ),
    },
  };
}
