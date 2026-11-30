// How a mission page opens, and what of it a page left untouched still
// shows, as plain functions with tests; ShownMission.svelte joins them to
// the page.
//
// A page works out once, as it is made, from one reading of the present
// that its replay clock also starts at, how a newly opened page shows the
// mission: the moment, live or paused, and the view center
// (view-center.ts, `openingCenter`). That is its `Opening`, which nothing
// changes afterwards, a mission that starts again while on show included. From it come two decisions:
//
// - Which view center the page starts with (`startingCenter`): the one the
//   copy it takes over from had, for a mission that starts again while on
//   show; or the one the viewer left the mission with; or, where the viewer
//   moved the camera over the bare globe since the last mission went and
//   before this one arrived, Earth; or else the opening center. The camera never moves by itself once the
//   page is open (docs/spec/3d-view.md, "View centers").
// - Whether the place the viewer leaves is worth keeping
//   (`differsFromOpening`): not where it shows only what the page opened
//   with, so that the few places kept go to missions the viewer did
//   something in.
import type { ReplayClock } from "#lib/replay/clock.js";
import { REAL_TIME } from "#lib/replay/speeds.js";
import {
  centerOfPlace,
  type PlaceLeft,
  type PlaceToRestore,
} from "#lib/mission/place-left.js";
import { sameCenter, type ViewCenter } from "#lib/mission/view-center.js";

/** How a clock opened: live, or paused at a whole second of mission clock. */
export type OpenedClock =
  | { readonly mode: "live" }
  | { readonly mode: "paused"; readonly seconds: number };

/** How a newly opened page shows a mission, worked out once as it opens. */
export interface Opening {
  /** The view center it opens on (view-center.ts, `openingCenter`). */
  readonly center: ViewCenter;
  /**
   * How its clock opens, with no place taken up: at the moment in the
   * address, live, or where a mission that cannot be live opens. Undefined
   * where the present could not be read as the page opened, and then every
   * place is worth keeping.
   */
  readonly clock: OpenedClock | undefined;
}

/**
 * What a copy that takes over a mission starting again while on show is
 * handed by the copy it replaces (ShowMission.svelte starts everything
 * below it again for a new `missionKey`).
 */
export interface HandedOver {
  readonly missionId: string;
  /** The view center on show. */
  readonly center: ViewCenter;
  /** The page's opening, which a mission that starts again keeps. */
  readonly opening: Opening;
  /** Whether the camera was still where the page put it about that center. */
  readonly cameraAsOpened: boolean;
  /**
   * Whether the viewer gave the copy that goes any input: a command to the
   * clock, a view center chosen, or the camera moved by hand. What the
   * clock or the mission does by itself, such as the clock pausing at the
   * end of what it covers, is none.
   */
  readonly touched: boolean;
}

/**
 * What a copy that goes hands over, from what it has on show and the
 * viewer's input to it (`HandedOver`): `viewerInput` is whether the viewer
 * gave the clock a command or chose a center, `cameraMovedByHand` what the
 * camera says, and `handedOver` what this copy was itself handed, if it
 * took over from another, so that a page touched before a restart stays
 * touched after any number of them. Only a page the viewer touched keeps a
 * place as it hands over (ShownMission.svelte, `handOver`).
 */
export function handOverOf({
  missionId,
  center,
  opening,
  cameraAsOpened,
  handedOver,
  viewerInput,
  cameraMovedByHand,
}: {
  readonly missionId: string;
  readonly center: ViewCenter;
  readonly opening: Opening;
  readonly cameraAsOpened: boolean;
  readonly handedOver?: HandedOver | undefined;
  readonly viewerInput: boolean;
  readonly cameraMovedByHand: boolean;
}): HandedOver {
  return {
    missionId,
    center,
    opening,
    cameraAsOpened: cameraAsOpened && !cameraMovedByHand,
    touched: handedOver?.touched === true || viewerInput || cameraMovedByHand,
  };
}

/** How a clock that has just been made opened. */
export function openedClock(clock: ReplayClock): OpenedClock {
  return clock.mode === "live"
    ? { mode: "live" }
    : { mode: "paused", seconds: Math.floor(clock.missionSeconds) };
}

/**
 * The opening a page keeps. For a mission that starts again while on show,
 * the opening center the copy it takes over from had, and:
 *
 * - where the viewer had touched that copy, its opening clock too, so that
 *   a pause the viewer made, which the address now carries, is not taken
 *   for how the page opened, and stays kept;
 * - otherwise the clock this page worked out, the one the mission now
 *   opens with, so that an untouched page that the mission itself started
 *   again, as when it became Ended, keeps no place, even where its clock
 *   had paused by itself at the end of what it covered.
 *
 * For a mission newly on show, the opening this page worked out.
 */
export function openingKept(
  handedOver: HandedOver | undefined,
  worked: Opening,
): Opening {
  if (handedOver === undefined) return worked;
  return handedOver.touched
    ? handedOver.opening
    : { center: handedOver.opening.center, clock: worked.clock };
}

/**
 * The view center a page starts with, and whether the camera is then where
 * the page puts it about its opening center. In order:
 *
 * - A mission that starts again while on show keeps the center it had, so
 *   that the camera does not move, whether or not a place was kept.
 * - A place the viewer left takes its center back.
 * - A camera the viewer moved over the bare globe before the mission
 *   arrived stays theirs: Earth, where it is.
 * - Otherwise the opening center, chosen before the viewer has touched
 *   anything.
 *
 * `has` says whether the mission on show still has a center: a vehicle its
 * trajectories place, or a point it offers. One it has not is Earth.
 */
export function startingCenter({
  handedOver,
  restored,
  cameraTouched,
  opening,
  has,
}: {
  readonly handedOver: HandedOver | undefined;
  readonly restored: PlaceToRestore | undefined;
  readonly cameraTouched: boolean;
  readonly opening: Opening;
  readonly has: (center: ViewCenter) => boolean;
}): { readonly center: ViewCenter; readonly cameraAsOpened: boolean } {
  const earth = { center: { kind: "earth" } as const, cameraAsOpened: false };
  if (handedOver !== undefined) {
    return has(handedOver.center)
      ? { center: handedOver.center, cameraAsOpened: handedOver.cameraAsOpened }
      : earth;
  }
  if (restored !== undefined) {
    const center = centerOfPlace(restored);
    return has(center) ? { center, cameraAsOpened: false } : earth;
  }
  if (cameraTouched || !has(opening.center)) return earth;
  return {
    center: opening.center,
    cameraAsOpened: opening.center.kind !== "earth",
  };
}

/**
 * Whether the camera goes with the place the viewer leaves: not while it
 * is still where the page put it about the center it opened on, since a
 * new page puts it there again. `cameraAsOpened` is cleared when the
 * viewer chooses a center; `movedByHand` is the camera's own word, true
 * from the first input that moves it.
 */
export function cameraGoesWithPlace({
  center,
  opening,
  cameraAsOpened,
  movedByHand,
}: {
  readonly center: ViewCenter;
  readonly opening: Opening;
  readonly cameraAsOpened: boolean;
  readonly movedByHand: boolean;
}): boolean {
  return !(
    cameraAsOpened &&
    !movedByHand &&
    sameCenter(center, opening.center)
  );
}

/**
 * Whether a place holds anything the page did not open with: a speed, a
 * center or a moment other than the opening's, or a camera. One that does
 * not is not kept. The opening is the one worked out as the page opened,
 * not one worked out again as it is left: a page that opened on a ship and
 * is left untouched after the ship has landed has nothing to come back to,
 * nor has an untouched link to a moment.
 */
export function differsFromOpening(
  place: PlaceLeft,
  opening: Opening,
): boolean {
  if (
    place.speed !== REAL_TIME ||
    place.camera !== undefined ||
    !sameCenter(centerOfPlace(place), opening.center) ||
    opening.clock === undefined
  ) {
    return true;
  }
  return opening.clock.mode === "live"
    ? place.mode !== "live"
    : !(place.mode === "paused" && place.seconds === opening.clock.seconds);
}
