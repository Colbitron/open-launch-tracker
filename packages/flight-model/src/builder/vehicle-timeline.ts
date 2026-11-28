// Matches a vehicle profile to a mission's plan for one vehicle: which stretches
// of the profile the vehicle flies, at which published times, and which
// events its trajectory carries. Every inconsistency between the two is
// reported here, before anything is flown.

import { ACCEPTANCE_TOLERANCES } from "../acceptance/tolerances";
import { powerOfTen } from "../math/math";
import { DECIMAL_PLACES } from "../trajectory-file/format";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type {
  MissionPlan,
  PlannedEndPoint,
  PlannedEvent,
  PlannedVehicle,
} from "../plan/mission-plan";
import { carriedEventsOf } from "../plan/mission-plan";
import type { ProfileStretch, VehicleProfile } from "../plan/vehicle-profile";
import {
  endsOnDepartureOrbit,
  endsOnTargetOrbit,
  profileVehicleOf,
} from "../plan/vehicle-profile";

/**
 * How close an event within a powered ascent may come to the ascent's
 * start, its end or another event within it: the shortest interval between
 * two points whose rounding in the trajectory file cannot, on its own, use
 * more than half the acceptance bar's acceleration limit for an Earth-fixed
 * phase, leaving the other half for the motion, as `ENTRY_DRAG_MPER_S2`
 * leaves half the gravity residual. A powered ascent's thrust, 3.2 g at
 * most on Flight 15's ship, is well inside that half.
 *
 * The file rounds each position to a decimeter and each velocity to a
 * millimeter per second, so each point's position moves by up to half a
 * step on each axis, 0.05 √3 m, and two points' by twice that relative to
 * each other, δp ≈ 0.173 m; their velocities likewise by δv ≈ 0.0017 m/s.
 * Over an interval of h seconds, cubic Hermite interpolation turns those
 * into an acceleration at the interval's ends of up to 6 δp / h² from the
 * positions and 3 δv / h from the velocities. Holding the sum to 50 m/s²
 * gives h ≈ 0.144 s. Events at whole milliseconds, as every timeline the
 * project reads gives them (in whole seconds), are not moved in time by
 * the file; an event between milliseconds is, by up to half a millisecond,
 * which this does not cover (see the package README).
 */
export const SHORTEST_GAP_WITHIN_ASCENT_SECONDS = (() => {
  const halfStep = (decimals: number) => 0.5 / powerOfTen(decimals);
  const positionM = 2 * halfStep(DECIMAL_PLACES.positionM) * Math.sqrt(3);
  const velocityMPerS =
    2 * halfStep(DECIMAL_PLACES.velocityMPerS) * Math.sqrt(3);
  const budgetMPerS2 = ACCEPTANCE_TOLERANCES.accelerationMPerS2 / 2;
  // budget·h² − 3 δv·h − 6 δp = 0, for the positive h.
  const b = 3 * velocityMPerS;
  return (
    (b + Math.sqrt(b * b + 4 * budgetMPerS2 * 6 * positionM)) /
    (2 * budgetMPerS2)
  );
})();

/** A vehicle that has a trajectory: one with a planned end point. */
export interface FlyingVehicle extends PlannedVehicle {
  readonly plannedEnd: PlannedEndPoint;
}

/**
 * One stretch of a vehicle's flight, placed on the mission clock: the
 * event it starts at and its time, and the published time of every event
 * it ends at and of every event it passes that the plan carries for the
 * vehicle. Times are kept for each stretch, since one name can stand for
 * two events of a rocket: Falcon Heavy's center core flies through its side
 * boosters' main engine cutoff, together with them, before its own.
 */
export interface TimedStretch {
  readonly stretch: ProfileStretch;
  readonly startEvent: string;
  readonly startSeconds: number;
  /** Whether it is flown together with other vehicles, before the vehicle's last separation. */
  readonly together: boolean;
  readonly missionClockSeconds: ReadonlyMap<string, number>;
}

/** One vehicle's stretches of a profile, placed on the mission clock by its plan. */
export interface VehicleTimeline {
  readonly vehicle: FlyingVehicle;
  /** Which of the profile's vehicles it flies as: its role, or its kind. */
  readonly profileVehicle: string;
  readonly liftoffEvent: string;
  readonly liftoffSeconds: number;
  /**
   * Its stretches, from liftoff: those flown together with other vehicles,
   * up to its last separation, then its own after it, if they are wanted.
   */
  readonly stretches: readonly TimedStretch[];
  /** The vehicle's own stretches after its last separation, if they are wanted. */
  readonly afterSeparation: readonly ProfileStretch[];
  /** Its last separation, from which it flies alone, and the event's time. */
  readonly lastSeparation: {
    readonly name: string;
    readonly missionClockSeconds: number;
  };
  /**
   * The events the vehicle's trajectory carries at a phase boundary, with
   * their published times. A vehicle's events have distinct names.
   */
  readonly carried: ReadonlyMap<string, number>;
}

function fail(path: string, problem: string): never {
  throw new MalformedTrajectoriesError(path, problem);
}

function seconds(value: number): string {
  return `${String(value)} s`;
}

/** The vehicle with an id, which must have a trajectory. */
export function flyingVehicle(
  plan: MissionPlan,
  vehicleId: string,
): FlyingVehicle {
  const vehicle = plan.vehicles.find(({ id }) => id === vehicleId);
  if (vehicle === undefined) {
    throw new RangeError(`vehicleId: no vehicle "${vehicleId}" in the plan`);
  }
  const { plannedEnd } = vehicle;
  if (plannedEnd === undefined) {
    throw new RangeError(
      `vehicleId: "${vehicleId}" has no planned end point, so it has no trajectory`,
    );
  }
  return { ...vehicle, plannedEnd };
}

/**
 * Which of a profile's vehicles a plan's vehicle flies as: its role, which
 * the profile must have for the vehicle's kind, or its kind, which the
 * profile must not tell apart by role.
 */
function profileVehicleIn(
  profile: VehicleProfile,
  vehicle: PlannedVehicle,
): string {
  const { id, kind, role } = vehicle;
  const roles = [...profile.roles].filter(([, of]) => of === kind);
  if (role !== undefined) {
    if (profile.roles.get(role) !== kind) {
      fail(
        "profile.roles",
        `the plan gives "${id}", a ${kind}, the role "${role}", but the profile has ${roles.length === 0 ? `no roles for a ${kind}` : `only ${roles.map(([name]) => `"${name}"`).join(" and ")} for a ${kind}`}`,
      );
    }
    return role;
  }
  if (roles.length > 0) {
    fail(
      "profile.roles",
      `the profile tells its ${kind}s apart by role (${roles.map(([name]) => `"${name}"`).join(", ")}), but the plan gives "${id}" none`,
    );
  }
  return profileVehicleOf(vehicle);
}

/** Vehicles flying together up to a separation, as the profile has them. */
interface Together {
  readonly vehicles: readonly string[];
  readonly stretches: readonly ProfileStretch[];
  readonly separation: string;
  readonly path: string;
}

/**
 * Places a vehicle's stretches of a profile on the mission clock, up to its
 * last separation (`through: "separation"`) or to its end (`through:
 * "end"`). Up to that separation the vehicle flies with others, and every
 * one of them gets the same stretches at the same times, and so the same
 * path: the times of the stretches flown together up to a separation come
 * from the events concerning any of the vehicles that fly together then,
 * after the separation before and by that one. Every vehicle of the
 * profile flies together until the first separation; some may fly on
 * together to a later one (`stillTogether`), as Falcon Heavy's center core
 * and second stage do.
 *
 * Throws a `RangeError` for a vehicle the plan does not have or that has no
 * trajectory, and a `MalformedTrajectoriesError` naming the profile path
 * where the profile and the plan disagree: a different rocket; a role the
 * profile does not have, or none where it tells the vehicle's kind apart
 * by role; different separation events; an event the plan carries for the
 * vehicle that the profile has no state for, or has not written yet; an
 * event the profile needs that the plan does not carry; events in a
 * different order; or a last state at a different event from the vehicle's
 * planned end, or of a different kind: a landing burn for a vehicle the
 * plan has end on orbit, a coast on the target orbit for one it has land,
 * and any flight of its own for one the plan has end at its last
 * separation, or none for one it does not; and, for a vehicle the plan
 * draws only as far as a separation (`drawn-to-separation`), a separation
 * other than its last, or a timeline asked for to its end.
 */
export function vehicleTimeline(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicleId: string,
  { through }: { readonly through: "separation" | "end" },
): VehicleTimeline {
  const vehicle = flyingVehicle(plan, vehicleId);
  if (plan.rocket !== profile.rocket) {
    fail(
      "profile.rocket",
      `the profile is for "${profile.rocket}", but the mission flies "${plan.rocket}"`,
    );
  }
  const profileVehicle = profileVehicleIn(profile, vehicle);
  if (through === "end" && vehicle.plannedEnd.kind === "drawn-to-separation") {
    fail(
      `profile.afterSeparation.${profileVehicle}`,
      `is not flown for "${vehicleId}", which the plan draws only as far as "${vehicle.plannedEnd.event}", since nothing gives its flight after it: its trajectory is built only to that separation (buildTrajectoryUntilSeparation)`,
    );
  }
  const beforePath = "profile.beforeSeparation";
  const afterPath = `profile.afterSeparation.${profileVehicle}`;
  const { beforeSeparation } = profile;
  const afterProfile = profile.afterSeparation.get(profileVehicle);
  if (afterProfile === undefined) {
    fail(
      "profile.afterSeparation",
      `has nothing for ${vehicle.role === undefined ? `a ${vehicle.kind}` : `the role "${vehicle.role}"`}`,
    );
  }

  // Each separation of the profile in order, with the vehicles flying
  // together up to it; this vehicle flies with them up to the last whose
  // vehicles include it.
  const chain: readonly Together[] = [
    {
      vehicles: [...profile.afterSeparation.keys()],
      stretches: beforeSeparation.stretches,
      separation: beforeSeparation.separation.name,
      path: `${beforePath}.events`,
    },
    ...beforeSeparation.stillTogether.map((group, index) => ({
      vehicles: group.vehicles,
      stretches: group.stretches,
      separation: group.separation.name,
      path: `${beforePath}.stillTogether[${String(index)}].events`,
    })),
  ];
  const lastIndex = chain.findLastIndex(({ vehicles }) =>
    vehicles.includes(profileVehicle),
  );
  const mine = chain.slice(0, lastIndex + 1);
  const separationNames = mine.map(({ separation }) => separation);
  const lastSeparationName = separationNames.at(-1) ?? "";

  const carried = carriedEventsOf(plan, vehicleId);
  const separations = carried.filter((event) => event.separatesVehicles);
  if (
    separations.at(-1)?.name !== lastSeparationName ||
    separations.some(({ name }) => !separationNames.includes(name))
  ) {
    fail(
      `${beforePath}.events`,
      `${mine.length === 1 ? `the profile's vehicles separate at "${lastSeparationName}"` : `the profile has a ${profileVehicle} separate at ${separationNames.map((name) => `"${name}"`).join(" and then ")}`}, but the plan has "${vehicleId}" separate at ${separations.length === 0 ? "no event" : separations.map(({ name }) => `"${name}"`).join(" and ")}`,
    );
  }

  // Each separation of the profile in the plan, the vehicles it says part
  // there, and so who flies together up to each: those parting there or at
  // any later separation.
  const planSeparations = chain.map(({ separation, path }) => {
    const found = plan.events.filter(
      (event) =>
        event.carried && event.separatesVehicles && event.name === separation,
    );
    const [event, ...more] = found;
    if (event === undefined || more.length > 0) {
      fail(
        path,
        `the profile's vehicles separate at "${separation}", which the plan carries ${found.length === 0 ? "for no vehicle" : `${String(found.length)} times`}`,
      );
    }
    return event;
  });
  const togetherIds = chain.map((_, index) => [
    ...new Set(
      planSeparations.slice(index).flatMap(({ vehicleIds }) => vehicleIds),
    ),
  ]);
  chain.forEach((group, index) => {
    for (const id of togetherIds[index] ?? []) {
      const other = plan.vehicles.find((candidate) => candidate.id === id);
      if (other === undefined) continue;
      const as = profileVehicleIn(profile, other);
      if (!group.vehicles.includes(as)) {
        fail(
          index === 0 ? `${beforePath}.vehicleKinds` : group.path,
          `the plan has "${id}", a ${as}, fly with "${vehicleId}" until "${group.separation}", but the profile has only ${group.vehicles.join(" and ")} fly together`,
        );
      }
    }
  });

  // The time of each event the stretches reach, from the plan, stretch by
  // stretch.
  const placeOnClock = (
    name: string,
    from: readonly PlannedEvent[],
    path: string,
    whose: string,
  ): number => {
    const event = from.find((candidate) => candidate.name === name);
    if (event === undefined) {
      fail(
        path,
        `needs the time of "${name}", but the plan carries no such event for ${whose}`,
      );
    }
    return event.missionClockSeconds;
  };
  const togetherEvents = (index: number): readonly PlannedEvent[] => {
    const ids = togetherIds[index] ?? [];
    const after =
      index === 0
        ? Number.NEGATIVE_INFINITY
        : (planSeparations[index - 1]?.missionClockSeconds ?? Number.NaN);
    const by = planSeparations[index]?.missionClockSeconds ?? Number.NaN;
    return plan.events.filter(
      (event) =>
        event.carried &&
        event.vehicleIds.some((id) => ids.includes(id)) &&
        event.missionClockSeconds > after &&
        event.missionClockSeconds <= by,
    );
  };
  const whoTogether = (index: number) =>
    (togetherIds[index] ?? []).map((id) => `"${id}"`).join(" or ");
  const liftoffSeconds = placeOnClock(
    beforeSeparation.liftoff.name,
    togetherEvents(0),
    `${beforePath}.events`,
    whoTogether(0),
  );

  const timed: TimedStretch[] = [];
  const paths: string[] = [];
  let startEvent = beforeSeparation.liftoff.name;
  let startSeconds = liftoffSeconds;
  const place = (
    stretch: ProfileStretch,
    from: readonly PlannedEvent[],
    path: string,
    whose: string,
    together: boolean,
  ) => {
    const times = new Map<string, number>();
    for (const name of stretchEventNames(stretch)) {
      times.set(name, placeOnClock(name, from, path, whose));
    }
    // An event a stretch passes is split at only if the plan carries it.
    for (const name of passedEventNames(stretch)) {
      const event = carried.find((candidate) => candidate.name === name);
      if (event !== undefined) times.set(name, event.missionClockSeconds);
    }
    timed.push({
      stretch,
      startEvent,
      startSeconds,
      together,
      missionClockSeconds: times,
    });
    paths.push(path);
    startEvent = stretchEventNames(stretch).at(-1) ?? "";
    startSeconds = times.get(startEvent) ?? Number.NaN;
  };
  mine.forEach((group, index) => {
    const from = togetherEvents(index);
    for (const stretch of group.stretches) {
      place(stretch, from, group.path, whoTogether(index), true);
    }
  });
  const afterSeparation = through === "end" ? afterProfile.stretches : [];
  for (const stretch of afterSeparation) {
    place(stretch, carried, `${afterPath}.events`, `"${vehicleId}"`, false);
  }

  const lastSeparation = {
    name: lastSeparationName,
    missionClockSeconds:
      planSeparations[lastIndex]?.missionClockSeconds ?? Number.NaN,
  };

  // Every event the vehicle's trajectory must carry has a state.
  const reached = new Set<string>([
    `${beforeSeparation.liftoff.name}@${String(liftoffSeconds)}`,
    ...timed.flatMap(({ missionClockSeconds }) =>
      [...missionClockSeconds].map(([name, time]) => `${name}@${String(time)}`),
    ),
  ]);
  const pathAt = (time: number): string => {
    if (time > lastSeparation.missionClockSeconds) return `${afterPath}.events`;
    const index = planSeparations.findIndex(
      ({ missionClockSeconds }) => time <= missionClockSeconds,
    );
    return chain[index]?.path ?? `${beforePath}.events`;
  };
  const wanted = carried.filter(
    (event) =>
      through === "end" ||
      event.missionClockSeconds <= lastSeparation.missionClockSeconds,
  );
  for (const event of wanted) {
    if (reached.has(`${event.name}@${String(event.missionClockSeconds)}`)) {
      continue;
    }
    const after =
      event.missionClockSeconds > lastSeparation.missionClockSeconds;
    if (after && afterProfile.notYetWritten.includes(event.name)) {
      fail(
        `${afterPath}.notYetWritten`,
        `the profile does not cover "${event.name}" yet, which the plan carries for "${vehicleId}" at ${seconds(event.missionClockSeconds)}, so its trajectory cannot be built past "${lastSeparationName}" until it does`,
      );
    }
    fail(
      pathAt(event.missionClockSeconds),
      `has no state for "${event.name}", which the plan carries for "${vehicleId}" at ${seconds(event.missionClockSeconds)}`,
    );
  }

  // The plan's times follow the profile's order.
  const order = [
    {
      name: beforeSeparation.liftoff.name,
      time: liftoffSeconds,
      path: `${beforePath}.events`,
    },
    ...timed.flatMap(({ stretch, missionClockSeconds }, index) =>
      eventNamesInOrder(stretch).flatMap((name) => {
        const time = missionClockSeconds.get(name);
        return time === undefined
          ? []
          : [{ name, time, path: paths[index] ?? "" }];
      }),
    ),
  ];
  order.forEach(({ name, time, path }, index) => {
    const previous = order[index - 1];
    if (previous === undefined) return;
    if (!(time > previous.time)) {
      fail(
        path,
        `the plan puts "${name}" at ${seconds(time)}, not after "${previous.name}" at ${seconds(previous.time)}, as the profile orders them`,
      );
    }
  });

  // Events within a powered ascent, apart enough for the file's rounding.
  timed.forEach(
    (
      {
        stretch,
        startEvent: from,
        startSeconds: fromSeconds,
        missionClockSeconds,
      },
      index,
    ) => {
      if (stretch.kind !== "powered-ascent") return;
      const marks = [
        { name: from, seconds: fromSeconds },
        ...[...passedEventNames(stretch), stretch.to.name].flatMap((name) => {
          const time = missionClockSeconds.get(name);
          return time === undefined ? [] : [{ name, seconds: time }];
        }),
      ];
      marks.slice(1).forEach((mark, at) => {
        const before = marks[at];
        if (before === undefined) return;
        const gapSeconds = mark.seconds - before.seconds;
        if (gapSeconds < SHORTEST_GAP_WITHIN_ASCENT_SECONDS) {
          fail(
            paths[index] ?? "",
            `the plan puts "${mark.name}" at ${seconds(mark.seconds)}, ${seconds(gapSeconds)} after "${before.name}" at ${seconds(before.seconds)}, within the powered ascent to "${stretch.to.name}"; an event within an ascent must be at least ${SHORTEST_GAP_WITHIN_ASCENT_SECONDS.toFixed(3)} s from its start, its end and each other, or the trajectory file's rounding would show as an acceleration past the acceptance bar's limit`,
          );
        }
      });
    },
  );

  // The profile's end is the plan's: a landing burn to a site or a
  // droneship, a coast on the target orbit, or, for a vehicle whose
  // trajectory ends at its last separation, no flight of its own, each at
  // the same event.
  const own = afterProfile.stretches;
  const atSeparation = vehicle.plannedEnd.kind === "separation";
  const drawnToSeparation = vehicle.plannedEnd.kind === "drawn-to-separation";
  if (drawnToSeparation && vehicle.plannedEnd.event !== lastSeparationName) {
    fail(
      `${beforePath}.events`,
      `has "${vehicleId}" part last at "${lastSeparationName}", but the plan draws it only as far as "${vehicle.plannedEnd.event}"`,
    );
  }
  if (
    !drawnToSeparation &&
    afterProfile.notYetWritten.length === 0 &&
    (own.length === 0) !== atSeparation
  ) {
    fail(
      `${afterPath}.events`,
      atSeparation
        ? `flies "${vehicleId}" on after "${lastSeparationName}", but the plan has its trajectory end at that separation`
        : `has no flight after "${lastSeparationName}", as for a vehicle whose trajectory ends at its last separation, but the plan has "${vehicleId}" end ${vehicle.plannedEnd.kind === "orbit" ? "on the target orbit" : vehicle.plannedEnd.kind === "departure-orbit" ? "on the departure orbit" : `at a ${vehicle.plannedEnd.kind === "droneship" ? "droneship" : "fixed site"}`}`,
    );
  }
  if (atSeparation && vehicle.plannedEnd.event !== lastSeparationName) {
    fail(
      `${afterPath}.events`,
      `ends at "${lastSeparationName}", its last separation, but the plan has "${vehicleId}" reach its planned end at "${vehicle.plannedEnd.event}"`,
    );
  }
  const last = afterSeparation.at(-1);
  const onOrbit = endsOnTargetOrbit(afterSeparation);
  const onDepartureOrbit = endsOnDepartureOrbit(afterSeparation);
  const leaves = vehicle.plannedEnd.kind === "departure-orbit";
  if (
    (last?.kind === "landing-burn" || onOrbit || onDepartureOrbit) &&
    onDepartureOrbit !== leaves
  ) {
    fail(
      `${afterPath}.events`,
      onDepartureOrbit
        ? `ends in a coast on the departure orbit, but the plan has "${vehicleId}" end ${vehicle.plannedEnd.kind === "orbit" ? "on the target orbit" : `at a ${vehicle.plannedEnd.kind === "droneship" ? "droneship" : "fixed site"}`}`
        : `does not end in a coast on the departure orbit, but the plan has "${vehicleId}" end on it`,
    );
  }
  if (last?.kind === "landing-burn" || onOrbit || onDepartureOrbit) {
    const inOrbit = vehicle.plannedEnd.kind === "orbit";
    if (onOrbit !== inOrbit) {
      fail(
        `${afterPath}.events`,
        onOrbit
          ? `ends in a coast on the target orbit, but the plan has "${vehicleId}" end at a ${vehicle.plannedEnd.kind === "droneship" ? "droneship" : "fixed site"}`
          : `ends with a landing burn, but the plan has "${vehicleId}" end on the target orbit`,
      );
    }
    const endEvent = last === undefined ? "" : stretchEventNames(last).at(-1);
    if (endEvent !== vehicle.plannedEnd.event) {
      fail(
        `${afterPath}.events`,
        `ends at "${endEvent ?? ""}", but the plan has "${vehicleId}" reach its planned end at "${vehicle.plannedEnd.event}"`,
      );
    }
  }

  return {
    vehicle,
    profileVehicle,
    liftoffEvent: beforeSeparation.liftoff.name,
    liftoffSeconds,
    stretches: timed,
    afterSeparation,
    lastSeparation,
    carried: new Map(
      carried.map(({ name, missionClockSeconds }) => [
        name,
        missionClockSeconds,
      ]),
    ),
  };
}

/** The events a stretch reaches, in order: the ends of its parts. */
export function stretchEventNames(stretch: ProfileStretch): readonly string[] {
  switch (stretch.kind) {
    case "powered-aiming":
      return [stretch.burn.to.name, stretch.fall.to.name];
    case "deorbit-and-glide":
      return [
        stretch.burn.to.name,
        stretch.descent.to.name,
        stretch.glide.to.name,
      ];
    default:
      return [stretch.to.name];
  }
}

/** The events a stretch may pass, splitting its phase, in order. */
export function passedEventNames(stretch: ProfileStretch): readonly string[] {
  switch (stretch.kind) {
    case "coasting":
    case "landing-burn":
    case "powered-ascent":
      return stretch.passes.map(({ name }) => name);
    case "deorbit-and-glide":
      return stretch.glide.passes.map(({ name }) => name);
    default:
      return [];
  }
}

/** Every event a stretch reaches or may pass, in order on the clock. */
function eventNamesInOrder(stretch: ProfileStretch): readonly string[] {
  const ends = stretchEventNames(stretch);
  return [
    ...ends.slice(0, -1),
    ...passedEventNames(stretch),
    ...ends.slice(-1),
  ];
}

/**
 * The events a stretch passes that the plan carries for the vehicle, with
 * their published times, in order.
 */
export function passedEvents(
  timed: TimedStretch,
): readonly { readonly event: string; readonly missionClockSeconds: number }[] {
  return passedEventNames(timed.stretch).flatMap((event) => {
    const missionClockSeconds = timed.missionClockSeconds.get(event);
    return missionClockSeconds === undefined
      ? []
      : [{ event, missionClockSeconds }];
  });
}

/** Each stretch of a timeline with the event it starts at. */
export function stretchesWithStarts(
  timeline: VehicleTimeline,
): readonly TimedStretch[] {
  return timeline.stretches;
}

/**
 * The published time of an event a stretch starts at, ends at or passes.
 */
export function timeOf(timed: TimedStretch, event: string): number {
  if (event === timed.startEvent) return timed.startSeconds;
  const time = timed.missionClockSeconds.get(event);
  if (time === undefined) throw new Error(`No time for "${event}".`);
  return time;
}
