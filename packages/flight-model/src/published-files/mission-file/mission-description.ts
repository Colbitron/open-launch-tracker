// What a mission's mission file holds, as a page uses it: what a mission
// page shows that is neither a trajectory nor changing by the second. Each
// field names the sentence of the spec it answers to. Nothing here is also
// stated in the trajectory file: event times there stay there, and T-zero,
// the lifecycle state and the trajectory file's address are in the status
// file.

/**
 * The kinds of vehicle, as the data folder's event-name mapping defines
 * them. A closed set: a page decides from the kind whether a vehicle can be
 * followed, is shown once as a batch, and ends the live window, and a
 * reader that guessed would get each wrong, so adding a kind raises the
 * version.
 */
export const VEHICLE_KINDS = [
  "booster",
  "upper-stage",
  "ship",
  "payload",
  "payload-batch",
] as const;

export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/**
 * One of the mission's vehicles, with its display name, such as "Super
 * Heavy". Its `id` is the one the trajectory file and the status file use.
 */
export type MissionVehicle =
  | {
      readonly id: string;
      readonly kind: "booster" | "upper-stage" | "ship";
      readonly name: string;
    }
  | {
      readonly id: string;
      readonly kind: "payload";
      readonly name: string;
      /**
       * Whether we keep showing the payload after its deployment (product.md,
       * "What is followed"). Only payloads can be followed.
       */
      readonly followed: boolean;
      /**
       * Present only for a followed payload whose arrival a source states,
       * as NASA is to state Roman's at L2: that moment, in UTC
       * milliseconds since the Unix epoch, from its record's `arrival`,
       * whose source the record keeps. The page shows the share of the
       * trip made from it. Absent for every other vehicle; absence says
       * nothing.
       */
      readonly arrivesAtMs?: number;
    }
  | {
      readonly id: string;
      readonly kind: "payload-batch";
      readonly name: string;
      /**
       * The event at which the batch is shown, once, at the position of the
       * vehicle carrying it. A batch is never followed and has no trajectory
       * (GLOSSARY.md, "Payload batch"), and its deployment can span two
       * events, so the page cannot tell which one on its own.
       */
      readonly shownAtEvent: string;
    };

/**
 * What is known of how a planned event was flown, when it is known not to
 * have been flown as planned: `not-flown` when it did not happen at all,
 * such as Flight 15's booster catch, and `flown-differently` when it
 * happened otherwise than planned. The page shows the event as planned and
 * says which, never that it was flown. A closed set: a reader that guessed
 * at a new value could show an event as happened that did not, so adding
 * one raises the version.
 */
export const FLOWN_STATES = ["not-flown", "flown-differently"] as const;

export type FlownState = (typeof FLOWN_STATES)[number];

/**
 * One event as the page lists it, in the order the mission file gives.
 *
 * An event is the one with the same `name` concerning the same vehicles in
 * the trajectory file, where there is one: the trajectory file carries the
 * events of a vehicle's motion, with their times, and this file gives no
 * time for them. The events that only mark the mission clock, such as
 * propellant loading, are in no trajectory, so this file gives their times.
 */
export interface DisplayedEvent {
  /** The canonical event name, from the data folder's event-name mapping. */
  readonly name: string;
  readonly vehicleIds: readonly string[];
  /** Present exactly when the trajectory file does not list the event. */
  readonly missionClockSeconds?: number;
  /** The operator's own words for it, where it published a timeline. */
  readonly wording?: string;
  /** Present only when the event is known not to have been flown as planned. */
  readonly flownState?: FlownState;
}

/**
 * Where the mission's event times come from (flight-model.md, "Vehicle
 * profiles"): the operator's `published` timeline; the vehicle profile's
 * `typical` event times when no timeline was published, in which case the
 * page says that typical timing is in use; or, for a past mission whose
 * operator's detail has no timeline, Launch Library 2's timeline for the
 * launch (`launch-library-2`), which the page also says. A closed set: a
 * reader that took a new value for `published` would present times from
 * elsewhere as the operator's, so a reader refuses a value it does not
 * know. `launch-library-2` was added within version 1 before the public
 * release: a reader before it refuses a file with it, so the site was
 * deployed first.
 */
export const EVENT_TIMES = [
  "published",
  "typical",
  "launch-library-2",
] as const;

export type EventTimes = (typeof EVENT_TIMES)[number];

/**
 * The quadrants of the compass a launch direction can be known only as:
 * `northeast` is every heading from 0° to 90°, clockwise from north,
 * `southeast` 90° to 180°, `southwest` 180° to 270° and `northwest` 270° to
 * 360°. The names are those a mission record's `launchDirection.direction`
 * uses. A closed set: a reader that guessed at a new value would name a
 * part of the compass the file does not mean, so adding one raises the
 * version.
 */
export const LAUNCH_DIRECTION_QUADRANTS = [
  "northeast",
  "southeast",
  "southwest",
  "northwest",
] as const;

export type LaunchDirectionQuadrant =
  (typeof LAUNCH_DIRECTION_QUADRANTS)[number];

/**
 * The halves of the compass a launch direction can be estimated only as,
 * where no source gives the mission's heading or even its quadrant:
 * `north` is every heading from 270° through 0° to 90°, clockwise from
 * north, `east` 0° to 180°, `south` 90° to 270° and `west` 180° to 360°,
 * each two quadrants together. A closed set, for the same reason as the
 * quadrants: a reader that guessed at a new value would name a part of the
 * compass the file does not mean, so adding one raises the version.
 */
export const LAUNCH_DIRECTION_HALVES = [
  "north",
  "east",
  "south",
  "west",
] as const;

export type LaunchDirectionHalf = (typeof LAUNCH_DIRECTION_HALVES)[number];

/**
 * The view centers a mission's page may offer beyond Earth and its
 * vehicles, each named in the mission file where it applies
 * (docs/spec/3d-view.md, "View centers"). `sun-earth-l2` is the Sun-Earth
 * L2 point, with the paths of the mission's followed payloads drawn in the
 * Sun-Earth rotating frame about it, as for Roman. `moon` is the Moon, a
 * body the mission's trajectory file places (`bodies`), with the paths of
 * its followed payloads drawn relative to Earth about it,
 * as for Artemis I and II. The set is open: a reader leaves out a name it
 * does not know, and offers one center fewer, which misleads nobody, so
 * adding one, as the Moon's was, keeps the version.
 */
export const EXTRA_VIEW_CENTERS = ["sun-earth-l2", "moon"] as const;

export type ExtraViewCenter = (typeof EXTRA_VIEW_CENTERS)[number];

/**
 * A source's report that a vehicle did not get to its planned end, for
 * which it is drawn only as far as staging: Launch Library 2's landing
 * record attempted and not successful (`landing-not-successful`), or its
 * launch status a failure (`launch-failure`). It says nothing more: not
 * whether the vehicle was lost or came down intact elsewhere, nor when or
 * where. `reported` and `reportedBy` are open sets: a page shows a value
 * it does not know as a report it cannot describe.
 */
export interface ReportedNotSuccessful {
  readonly vehicleId: string;
  readonly reported: string;
  readonly reportedBy: string;
}

/** The earlier launch a mission's target orbit was taken from. */
export interface OrbitTakenFrom {
  /** The launch's name, such as "Starlink Group 15-18". */
  readonly name: string;
  /** Its T-zero, in UTC milliseconds since the Unix epoch. */
  readonly tZeroMs: number;
}

/**
 * Who measured the payloads' orbit a mission's second stage's target orbit
 * was corrected from: CelesTrak, the one so far. A closed set: a new value
 * raises the mission file's version.
 */
export const ORBIT_MEASURERS = ["celestrak"] as const;

export type OrbitMeasurer = (typeof ORBIT_MEASURERS)[number];

/** Whose figures an orbit from CelesTrak is, where not the US Space Force's (`OrbitFromMeasurement.figuresBy`). */
export const ORBIT_FIGURES_BY = ["spacex"] as const;

export type OrbitFiguresBy = (typeof ORBIT_FIGURES_BY)[number];

/** The payloads' measured orbit a flown mission's target orbit was corrected from. */
export interface OrbitFromMeasurement {
  /** Who measured it, as the page names them. */
  readonly by: OrbitMeasurer;
  /**
   * Whose figures CelesTrak gave, where they are not the US Space Force's
   * element sets: `spacex`, SpaceX's own post-deployment figures that
   * CelesTrak republishes. A closed set, beside `by` rather than in it, so
   * that a reader written before it, which knows only `by`, reads the file.
   */
  readonly figuresBy?: OrbitFiguresBy;
  /** The median epoch of the element sets, in UTC milliseconds since the Unix epoch. */
  readonly epochMs: number;
}

/**
 * One mission's mission file. The rules that tie its fields together are
 * those `parseMissionFile` checks.
 */
export interface MissionDescription {
  /**
   * The mission's identity, which its page's address and the mission list
   * use, such as `starship-flight-15`.
   */
  readonly missionId: string;
  /**
   * 1 for the first mission file, and one more each time it changes, such
   * as when the stream's address becomes known or an event is found not
   * flown as planned. The status file names the current revision, so a
   * page knows when to read this file again.
   */
  readonly revision: number;
  /** The mission's name, such as "Starship Flight 15". */
  readonly name: string;
  /** The launch site, by name, such as "Starbase Pad 2". */
  readonly launchSite: { readonly name: string };
  /**
   * Present only where no source gives the launch's heading, only the
   * quadrant of the compass it lay in, as the press's "north-easterly" for
   * NROL-97: that quadrant. The trajectories are then drawn on an estimated
   * heading, the quadrant's middle, with every position that heading
   * shapes marked approximate in the trajectory file, and the page says why
   * (flight-model.md, "Launch direction and target orbit"). Absent for every other mission,
   * whose heading a source gives or an orbit fixes; absence says nothing.
   */
  readonly launchDirectionKnownOnlyAs?: LaunchDirectionQuadrant;
  /**
   * Present only where no source gives the launch's heading, nor even its
   * quadrant, and the heading is an estimate within half the compass, as
   * for an Upcoming mission drawn only as far as staging, whose heading
   * comes from its orbit type or its pad's usual direction
   * (flight-model.md, "Launch direction and target orbit", rule 3): that
   * half. Every position the heading shapes is marked approximate in the
   * trajectory file, and the page says why. Absent for every other
   * mission; absence says nothing.
   */
  readonly launchDirectionEstimatedAs?: LaunchDirectionHalf;
  /**
   * Present, and true, only where some of the rocket's vehicles are drawn
   * only as far as staging, because nothing known gives the rest of their
   * flight (flight-model.md, "Launch direction and target orbit", rule 3):
   * their trajectories end at their separation while their later events
   * are still listed, and the page says that the rest of the flight is not
   * drawn. Absent for every other mission; absence says nothing.
   */
  readonly drawnOnlyToStaging?: true;
  /**
   * Present only where a source reports that some vehicles did not get to
   * their planned end: each such vehicle, drawn only as far as staging,
   * with what was reported and by whom. Absence says nothing.
   */
  readonly reportedNotSuccessful?: readonly ReportedNotSuccessful[];
  /**
   * Present only where the target orbit of an Upcoming mission is taken
   * from an earlier similar launch's measured orbit (flight-model.md,
   * "Launch direction and target orbit", rule 1): that launch, by its name
   * and its T-zero, so that the page can say where the orbit came from.
   * Nothing is marked approximate for it: a copied orbit is a prediction
   * like any other. Absent for every other mission; absence says nothing.
   */
  readonly orbitTakenFrom?: OrbitTakenFrom;
  /**
   * Present only where a flown mission's second stage's target orbit was
   * corrected from its own payloads' measured orbit (flight-model.md,
   * "Launch direction and target orbit": "For a past mission, use its own
   * payloads' measured orbit where one exists."), so that the page can say
   * so: who measured it, and the sets' epoch. The trajectories stay
   * Predicted. Never with `orbitTakenFrom`: the orbit is then the
   * mission's own. Absent for every other mission; absence says nothing.
   */
  readonly orbitFromMeasurement?: OrbitFromMeasurement;
  /**
   * Present only where the mission's page offers view centers beyond Earth
   * and the vehicles: those centers, each once, in the record's order. Its
   * record names them, since nothing in the trajectories says that a
   * center applies. Absent for every other mission; absence says nothing.
   */
  readonly viewCenters?: readonly ExtraViewCenter[];
  /** Every vehicle the mission shows, followed or not, with or without a trajectory. */
  readonly vehicles: readonly MissionVehicle[];
  readonly eventTimes: EventTimes;
  /** Every event the page lists, carried by a trajectory or not. */
  readonly events: readonly DisplayedEvent[];
  /**
   * Whether the mission was generated automatically from history, after it
   * flew. False for one generated before it flies, and for one written by
   * hand.
   */
  readonly generatedFromHistory: boolean;
  /**
   * Whether the mission has been reviewed: false for every mission
   * generated automatically, from history or before it flies, whose page
   * notes that it has not been reviewed (site.md); true for one written by
   * hand. The mission file carries it only where it is false.
   */
  readonly reviewed: boolean;
  /**
   * The official stream, which the page links to while the mission is in
   * its live window and never embeds (site.md). Absent until known.
   */
  readonly officialStream?: { readonly url: string };
  /**
   * Present when the operator still runs a mission we have ended: the page
   * says so and points to the operator's site (product.md, "Mission
   * lifecycle"). Whether the mission is Ended is in its status file.
   */
  readonly stillRunByOperator?: { readonly operatorSiteUrl: string };
  /**
   * Where the mission's status file is, relative to the root of the
   * published area. The status file says where the current trajectory file
   * is.
   */
  readonly statusFile: string;
}
