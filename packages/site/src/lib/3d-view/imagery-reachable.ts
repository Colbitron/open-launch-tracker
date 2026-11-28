// Whether the tiles of a set of imagery kept outside the site may be asked
// for. Earth's levels 4 to 6 and the Moon's tiles are AVIF pictures on the
// data host, in a folder of their own each (a "set"); the site holds none of
// them, and every one of them is sharper than what the site holds. A set's
// tiles may be asked for only while all of these hold:
//
// - the set has an address: the build was told where the data host is;
// - the browser decodes AVIF, which the page tests once, with a tiny picture
//   of its own, before any tile is asked for;
// - WebGL 2 is there, for a set that needs it (the Moon's, whose textures
//   are not a power of two a side and get their mipmaps only under WebGL 2;
//   Earth's are 512 px, which CesiumJS mipmaps under WebGL 1 too);
// - no tile of the set has answered 404 or failed to decode in this
//   instance's life;
// - the viewer's "Data saver" is off (`setDataSaver`): while it is on, no
//   set here is asked for, and the globe draws what the site holds;
// - the set is not paused after failing again and again (`BACK_OFF`).
//
// A set ruled out by any of the first four is never asked for again by this
// instance. The saver and a pause hold a set back only while they last. The
// globe draws the best of what it has, and nothing is shown as an error.
//
// Backing off. A tile that fails other than by a 404 or a failed decode (no
// answer, or another status) says the host may be down for a while. After
// `BACK_OFF.failuresInARow` such failures of a set with no tile arriving
// between, the set is paused: not asked for. When the pause is over, one
// tile is let through. If it arrives the set goes on as before, and the next
// pause, if any, is the first's length again; if it fails, the set is paused
// again, for twice as long, up to `BACK_OFF.longestPauseMs`. Each pause is
// made longer or shorter by up to `BACK_OFF.spread` of itself, at random, so
// that many viewers' browsers paused by one outage do not all try again at
// once, and is never longer than the longest. A tile that arrives, even one
// asked before the pause, ends the pause at once. The pause grows by a
// factor so that many viewers' computers do not ask a host that is down
// every minute while it recovers.
//
// This module knows nothing of CesiumJS or the page, so its rules can be
// tested alone (imagery-reachable.test.ts).

/** How a set backs off from a host that keeps failing. */
export const BACK_OFF = {
  /** Failures in a row, with no tile arriving between, that pause a set. */
  failuresInARow: 6,
  /** The first pause, in milliseconds; each one after it is twice as long. */
  firstPauseMs: 60_000,
  /** The longest pause, in milliseconds. */
  longestPauseMs: 30 * 60_000,
  /** Each pause is made up to this part of itself longer or shorter. */
  spread: 0.2,
} as const;

/**
 * How a tile that was asked for ended: it arrived; the engine called it
 * off, as no longer wanted, which says nothing of the host; it answered
 * 404; it came but would not decode; or it failed some other way, with no
 * answer or another status.
 */
export type TileOutcome = "arrived" | "cancelled" | "404" | "decode" | "failed";

export interface ImageryReachable {
  /**
   * May tiles of this set be asked for now? False until AVIF support is
   * known, while the data saver is on, and while the set is paused.
   */
  reachable(set: string): boolean;
  /**
   * Is the answer for this set still to come? True while AVIF support is
   * not known and nothing else has ruled the set out: a tile wanted now
   * should be asked for again later, neither fetched nor given up. False
   * while the data saver is on: a tile wanted then is refused, as from a
   * set out of reach.
   */
  pending(set: string): boolean;
  /**
   * A tile of this set is being asked for, now that `reachable` said yes:
   * always call the function returned, exactly once, with how it ended
   * ("cancelled" on teardown): a trial tile never ended holds its set back. A 404 or a
   * failed decode stops the set for the rest of this instance's life (a
   * viewer remade after a lost WebGL context makes a new instance, which
   * asks afresh); other failures count toward a pause (`BACK_OFF`).
   */
  asked(set: string): (outcome: TileOutcome) => void;
  /** Whether the viewer's "Data saver" is on. */
  readonly dataSaver: boolean;
  /**
   * Switches the data saver on or off. While it is on, no set is
   * reachable, whatever else holds, and nothing else is changed: once it
   * is off, each set is as it would have been.
   */
  setDataSaver(on: boolean): void;
  /**
   * Called when any set's answer changes, or the data saver does; returns
   * an unsubscribe. Not called when a pause runs out, which `reachable`
   * answers by the clock when asked.
   */
  onChange(listener: () => void): () => void;
}

export interface ImageryReachableOptions {
  /** Whether the page's WebGL is WebGL 2. */
  webgl2: boolean;
  /**
   * Settles once per page; the caller does the decode test (e.g. a tiny
   * AVIF data URL). A rejection counts as no.
   */
  avifDecodes: Promise<boolean>;
  /** Each set's base address, or undefined when the host isn't configured. */
  addresses: Record<string, string | undefined>;
  /**
   * The sets that can be drawn only with WebGL 2: always given, empty if
   * none, so that a set that needs it is never left out by mistake.
   */
  needWebgl2: readonly string[];
  /** Whether the data saver is on to start with. */
  dataSaver: boolean;
  /** Milliseconds from any fixed start; `performance.now` if omitted. */
  now?: (() => number) | undefined;
  /** A number from 0 to under 1; `Math.random` if omitted. */
  random?: (() => number) | undefined;
}

/** Where a set is in backing off. */
interface BackingOff {
  /** Failures in a row since a tile last arrived or a pause began. */
  inARow: number;
  /** The length of the latest pause, before its spread. */
  pauseMs: number;
  /** When the latest pause ends; undefined while the set is not paused. */
  pausedUntil: number | undefined;
  /** Whether the one tile let through after a pause is on its way. */
  trying: boolean;
  /** Counts the pauses, so that a late answer to a tile asked before one is known. */
  pauses: number;
}

export function createImageryReachable(
  options: ImageryReachableOptions,
): ImageryReachable {
  const addresses = new Map(Object.entries(options.addresses));
  const needWebgl2 = new Set(options.needWebgl2);
  const now = options.now ?? (() => performance.now());
  const random = options.random ?? Math.random;
  const failed = new Set<string>();
  const backingOff = new Map<string, BackingOff>();
  const listeners = new Set<() => void>();
  /** Whether AVIF decodes; undefined until the test has settled. */
  let avif: boolean | undefined;
  let dataSaver = options.dataSaver;

  // Each listener still subscribed is called, in turn, even if one
  // before it unsubscribed others or threw; a listener's error is passed
  // on afterwards, where it cannot stop the rest or escape as an
  // unhandled rejection of the AVIF test.
  const changed = () => {
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue;
      try {
        listener();
      } catch (cause) {
        queueMicrotask(() => {
          console.error(cause);
        });
      }
    }
  };
  const settle = (decodes: boolean) => {
    avif = decodes;
    changed();
  };
  options.avifDecodes.then(settle, () => {
    settle(false);
  });

  const backOff = (set: string): BackingOff => {
    let state = backingOff.get(set);
    if (state === undefined) {
      state = {
        inARow: 0,
        pauseMs: BACK_OFF.firstPauseMs,
        pausedUntil: undefined,
        trying: false,
        pauses: 0,
      };
      backingOff.set(set, state);
    }
    return state;
  };

  /**
   * Pauses a set for its pause's length, spread, and never longer than
   * the longest pause.
   */
  const pause = (state: BackingOff) => {
    const spread = BACK_OFF.spread * (2 * random() - 1);
    state.pausedUntil =
      now() + Math.min(state.pauseMs * (1 + spread), BACK_OFF.longestPauseMs);
    state.inARow = 0;
    state.trying = false;
    state.pauses += 1;
    changed();
  };

  /** Held back for now by a pause, or by the one tile let through after it. */
  const heldBack = (set: string) => {
    const state = backingOff.get(set);
    if (state?.pausedUntil === undefined) return false;
    return state.trying || now() < state.pausedUntil;
  };

  /** Ruled out whatever the AVIF test says. */
  const ruledOut = (set: string) =>
    dataSaver ||
    addresses.get(set) === undefined ||
    failed.has(set) ||
    (needWebgl2.has(set) && !options.webgl2);

  return {
    reachable: (set) => avif === true && !ruledOut(set) && !heldBack(set),
    pending: (set) => avif === undefined && !ruledOut(set),
    asked(set) {
      const state = backOff(set);
      // The one tile let through after a pause: the set waits for it.
      const trial = state.pausedUntil !== undefined;
      if (trial) state.trying = true;
      const pauses = state.pauses;
      let ended = false;
      return (outcome) => {
        if (ended) return;
        ended = true;
        if (outcome === "404" || outcome === "decode") {
          if (failed.has(set)) return;
          failed.add(set);
          changed();
          return;
        }
        // A tile that arrives shows the host is up, whenever it was asked
        // for: even one asked before a pause ends that pause at once.
        if (outcome === "arrived") {
          const wasPaused = state.pausedUntil !== undefined;
          state.inARow = 0;
          state.pauseMs = BACK_OFF.firstPauseMs;
          state.pausedUntil = undefined;
          state.trying = false;
          if (wasPaused) changed();
          return;
        }
        // A failure or a cancel of a tile asked before the latest pause
        // says nothing more: the pause has counted it.
        if (pauses !== state.pauses) return;
        if (outcome === "cancelled") {
          // Another tile may be let through in its place.
          if (trial) state.trying = false;
          return;
        }
        if (trial) {
          state.pauseMs = Math.min(state.pauseMs * 2, BACK_OFF.longestPauseMs);
          pause(state);
          return;
        }
        if (state.pausedUntil !== undefined) return;
        state.inARow += 1;
        if (state.inARow >= BACK_OFF.failuresInARow) pause(state);
      };
    },
    get dataSaver() {
      return dataSaver;
    },
    setDataSaver(on) {
      if (on === dataSaver) return;
      dataSaver = on;
      changed();
    },
    onChange(listener) {
      // Wrapped, so that one listener added twice is two subscriptions.
      const subscription = () => {
        listener();
      };
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
  };
}
