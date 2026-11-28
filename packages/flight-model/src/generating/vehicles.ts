// A rocket's own vehicles, and which of Falcon Heavy's boosters an event
// concerns. SpaceX's files name no vehicle, so the rocket's own vehicles come
// from the rocket; its payloads come from the deployments (deployments.ts).

import { normalizeDescription } from "./event-wordings";

/** One vehicle of a generated mission, with a kind from the event-name mapping. */
export interface GeneratedVehicle {
  readonly id: string;
  readonly kind: string;
  /**
   * Which of its vehicle profile's vehicles of its kind it flies as, where
   * the profile tells them apart by role: Falcon Heavy's side boosters and
   * center core, all boosters (data/vehicle-profiles/falcon-heavy.json).
   */
  readonly role?: string;
  /**
   * How many events that separate vehicles it takes part in, where it is
   * not one: two for Falcon Heavy's center core, which its side boosters
   * leave at `side-booster-separation` and its second stage at
   * `stage-separation`, as the event-name mapping's descriptions say and
   * the Falcon Heavy profile flies it.
   */
  readonly separations?: number;
}

/**
 * The rocket's own vehicles, by the rocket's name as SpaceX's mission list
 * gives it. The ids follow Starship Flight 15's record (`booster`, `ship`)
 * and, for Falcon, its kinds.
 */
const ROCKETS: ReadonlyMap<string, readonly GeneratedVehicle[]> = new Map([
  [
    "Falcon 9",
    [
      { id: "booster", kind: "booster" },
      { id: "upper-stage", kind: "upper-stage" },
    ],
  ],
  [
    "Falcon Heavy",
    [
      { id: "side-booster-1", kind: "booster", role: "side-booster" },
      { id: "side-booster-2", kind: "booster", role: "side-booster" },
      {
        id: "center-core",
        kind: "booster",
        role: "center-core",
        separations: 2,
      },
      { id: "upper-stage", kind: "upper-stage" },
    ],
  ],
  [
    "Starship",
    [
      { id: "booster", kind: "booster" },
      { id: "ship", kind: "ship" },
    ],
  ],
]);

/** The vehicle kinds that are a rocket's own stages, not its payloads. */
export const ROCKET_KINDS: readonly string[] = [
  "booster",
  "upper-stage",
  "ship",
];

/** The rocket's own vehicles, or `undefined` for a rocket not known here. */
export function rocketVehicles(
  rocket: string,
): readonly GeneratedVehicle[] | undefined {
  return ROCKETS.get(rocket);
}

const SIDE_BOOSTERS: readonly string[] = ["side-booster-1", "side-booster-2"];
const CENTER_CORE = "center-core";

/**
 * Which of Falcon Heavy's three boosters an event of the booster kind
 * concerns. The kind alone gives all three, which the notes in
 * data/event-names.json confirm for the "1st stage" loading wordings ("all
 * three cores") and the event description confirms for
 * `side-booster-separation` ("the two side boosters and the center core").
 * `side-booster-separation` is checked first, since its wording, "Side
 * boosters separate", names the side boosters and has no note. Where the
 * notes and descriptions say otherwise:
 *
 * - any other wording naming the side boosters ("Side boosters flip", "Side
 *   booster engine cutoff (BECO)") concerns the two of them, as each such
 *   wording's note says;
 * - `main-engine-cutoff` otherwise is the center core's ("1st stage main
 *   engine cutoff (MECO)"), as the event's description and the wordings'
 *   notes say;
 * - `stage-separation` is the center core's, since the upper stage "stays
 *   attached to the center core until stage-separation"
 *   (`side-booster-separation`'s description), as the wordings' notes say.
 *
 * This reads the wording and the event, not the notes, which are prose: a
 * new Falcon Heavy wording whose note names another booster needs a line
 * here.
 */
export function falconHeavyBoosters(
  description: string,
  eventName: string,
): readonly string[] {
  if (eventName === "side-booster-separation") {
    return [...SIDE_BOOSTERS, CENTER_CORE];
  }
  if (normalizeDescription(description).startsWith("side booster")) {
    return SIDE_BOOSTERS;
  }
  if (eventName === "main-engine-cutoff" || eventName === "stage-separation") {
    return [CENTER_CORE];
  }
  return [...SIDE_BOOSTERS, CENTER_CORE];
}
