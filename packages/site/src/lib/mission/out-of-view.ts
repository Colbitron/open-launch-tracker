// Which vehicles the notice over the globe names as out of view, decided
// without a component.
//
// With Earth as the view center the camera stays where the viewer put it,
// so a vehicle in orbit flies round to the far side of Earth, and one may
// leave the window when the viewer has moved nearer. The page then says so
// in a small notice with a button that makes the vehicle the view center
// (OutOfViewNotice.svelte); the camera never moves by itself. The 3D view
// says which vehicles are out of view at each frame it draws
// (src/lib/3d-view/in-view.ts), and this module says which of them the
// notice names.
//
// A vehicle is named once it has been out of view for a moment, without a
// break: turning the globe past a vehicle, or a marker crossing Earth's
// edge under a hand, is no news. It is no longer named the moment it is
// back in view, so the notice never says what the globe contradicts; to be
// named again it must stay out for the whole moment again.
//
// The notice comes each time, but a vehicle is said, in the mission's log,
// only if it has not been said for some minutes by the wall clock: in a
// fast replay a vehicle in orbit goes out of view and back every few
// seconds, and the log would say the same line over and over. A vehicle is
// said as it comes to be named, and as it comes to be the one the notice's
// button takes, so that the button never takes another vehicle unsaid
// unless that one was said a moment ago. The component showing the mission
// starts again from none when the view center changes; another mission is
// another component.

/**
 * How long a vehicle must be out of view, without a break, before the
 * notice names it, in milliseconds.
 */
export const OUT_OF_VIEW_HOLDS_MS = 1000;

/**
 * How long after a vehicle was said to be out of view, by the wall clock,
 * before it may be said again, in milliseconds.
 */
export const OUT_OF_VIEW_SAID_AGAIN_MS = 5 * 60_000;

/** What is kept between two looks at the vehicles out of view. */
export interface OutOfView {
  /** When each vehicle out of view at the last look went out, by its id. */
  readonly sinceMs: ReadonlyMap<string, number>;
  /** The vehicles the notice names, in the order they were last given. */
  readonly named: readonly string[];
  /** When each vehicle was last said to be out of view, by its id. */
  readonly saidMs: ReadonlyMap<string, number>;
}

export const NONE_OUT_OF_VIEW: OutOfView = {
  sinceMs: new Map(),
  named: [],
  saidMs: new Map(),
};

/**
 * Takes in the vehicles out of view as of `nowMs`, the wall clock, in the
 * order the notice is to name them, and says which the notice names now,
 * what to say of them, and how long until it should be asked again, with
 * the same vehicles if none has changed.
 */
export function outOfViewNext(
  state: OutOfView,
  outOfView: readonly string[],
  nowMs: number,
): {
  readonly next: OutOfView;
  /**
   * What to say: the vehicles newly named, or newly the one the button
   * takes, that were not said a moment ago, in the order given, and the
   * one the button takes; undefined when there is nothing to say.
   */
  readonly said:
    | { readonly vehicles: readonly string[]; readonly target: string }
    | undefined;
  /** How long until another vehicle may be named; undefined when none waits. */
  readonly waitMs: number | undefined;
} {
  const sinceMs = new Map<string, number>();
  const named: string[] = [];
  let waitMs: number | undefined;
  for (const vehicleId of outOfView) {
    const since = state.sinceMs.get(vehicleId) ?? nowMs;
    sinceMs.set(vehicleId, since);
    const heldMs = nowMs - since;
    // A clock set back does not name a vehicle early.
    if (heldMs >= OUT_OF_VIEW_HOLDS_MS) {
      named.push(vehicleId);
    } else {
      const wait = OUT_OF_VIEW_HOLDS_MS - Math.max(0, heldMs);
      waitMs = waitMs === undefined ? wait : Math.min(waitMs, wait);
    }
  }
  const [target] = named;
  const saidMs = new Map(state.saidMs);
  const toSay = named.filter((vehicleId) => {
    const isNew =
      !state.named.includes(vehicleId) ||
      (vehicleId === target && target !== state.named[0]);
    const sinceSaidMs = nowMs - (saidMs.get(vehicleId) ?? -Infinity);
    // A clock set back does not keep a vehicle unsaid.
    return (
      isNew && (sinceSaidMs >= OUT_OF_VIEW_SAID_AGAIN_MS || sinceSaidMs < 0)
    );
  });
  for (const vehicleId of toSay) saidMs.set(vehicleId, nowMs);
  return {
    next: { sinceMs, named, saidMs },
    said:
      target !== undefined && toSay.length > 0
        ? { vehicles: toSay, target }
        : undefined,
    waitMs,
  };
}
