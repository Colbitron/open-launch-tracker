/**
 * The replay player's state for components: the replay clock, read from a
 * time source on every animation frame, with its values reactive. It is
 * the one player for live, replay and preview (clock.ts says which is
 * which).
 *
 * Call {@link createReplayPlayer} while a component initializes. The clock
 * starts when the component is mounted in the browser and stops when the
 * component is destroyed. While pages are prerendered nothing runs: the
 * moment on show is undefined, so the prerendered page shows no time and
 * hydration matches it.
 *
 * Animation frames stop while the page is hidden. On return, live shows the
 * present again, and a replay or a preview carries on from where it was
 * (see "Readings of the time source" in clock.ts).
 *
 * The reactive clock is replaced only when what it shows changes, so live
 * read twice at the same instant does not re-run what depends on it, and a
 * paused clock does so once a second at most, as the live moment beside it
 * moves on to its next whole second; one of a mission that cannot be live
 * never does. Commands read the clock without tracking it, so a
 * command called inside an effect does not make the effect depend on it.
 *
 * Reduced motion: the clock runs whatever the viewer's preference. The spec
 * asks for no automatic camera movement under reduced motion, and that is
 * the 3D view's concern; a moving clock is the content itself.
 */
import { untrack } from "svelte";
import {
  advance,
  canGoLive,
  createReplayClock,
  goLive,
  hold,
  isHeld,
  isReading,
  liveSeconds,
  moveTZero,
  pause,
  play,
  seek,
  setSpeed,
  showsTheSame,
  viewing,
  type ReplayClock,
  type ReplayClockMode,
  type ReplayClockOptions,
  type Viewing,
} from "#lib/replay/clock.js";
import {
  jumpToNextEvent,
  jumpToPreviousEvent,
  nextEventSeconds,
  previousEventSeconds,
} from "#lib/replay/events.js";
import type { ReplaySpeed } from "#lib/replay/speeds.js";

/**
 * Returns the current instant, in milliseconds since the Unix epoch.
 *
 * A value that is not a finite number counts as no reading: the player
 * keeps its state, a command given then does nothing, and the next
 * animation frame reads again. Before the first reading the clock has not
 * started.
 */
export type TimeSource = () => number;

export interface ReplayPlayerOptions extends ReplayClockOptions {
  /**
   * Where the player reads the time; `Date.now` if omitted. "Match my
   * stream" would pass a delayed source here (see clock.ts).
   */
  timeSource?: TimeSource | undefined;
  /**
   * A reading of the time source the caller has taken already, for the
   * clock to start at in place of a reading of its own, so that what the
   * caller worked out from that reading, such as the moment a page opens
   * at, and the clock agree. Taken only for the clock's first start, and
   * only if it is a reading.
   */
  firstReadingMs?: number | undefined;
  /**
   * Called when a command a viewer gives is applied and changes what the
   * clock shows: play, pause, seek, a change of speed, go live, or a jump
   * to an event. Not for a command that changes nothing, such as "Go to
   * live" pressed while live, and never for what the clock does by itself,
   * such as pausing at the end of what it covers, nor for a new T-zero or a
   * hold.
   */
  onCommand?: (() => void) | undefined;
}

export interface ReplayPlayer {
  /** The mission-clock time on show, in seconds; undefined until the clock starts in the browser. */
  readonly missionSeconds: number | undefined;
  /** Live, or a chosen moment that is running or paused; undefined until the clock starts. */
  readonly mode: ReplayClockMode | undefined;
  /**
   * How the mission is viewed: live, in replay, or in preview, which is a
   * chosen moment later than the live one and shows the plan. Undefined
   * until the clock starts.
   */
  readonly viewing: Viewing | undefined;
  /** Whether the moment on show moves: live, or a running replay or preview. */
  readonly running: boolean;
  readonly live: boolean;
  /** Whether {@link goLive} would show the present. */
  readonly canGoLive: boolean;
  /**
   * The live moment on the mission clock, in seconds, for a mission that
   * can be live; undefined for one that cannot, and until the clock starts.
   * While the clock is paused it is good to the whole second.
   */
  readonly liveSeconds: number | undefined;
  /**
   * The value the mission clock is held at, in seconds, while it is in a
   * hold, so that the live moment stands still there; undefined while it
   * counts, and until the clock starts.
   */
  readonly heldAtSeconds: number | undefined;
  /** T-zero as the clock has it, in milliseconds since the Unix epoch; undefined until the clock starts. */
  readonly tZeroMs: number | undefined;
  /** The chosen speed; undefined until the clock starts. Live always runs at real time. */
  readonly speed: ReplaySpeed | undefined;
  play(): void;
  pause(): void;
  seek(missionSeconds: number): void;
  setSpeed(speed: ReplaySpeed): void;
  goLive(): void;
  /** Applies a new T-zero; every moment keeps its place on the mission clock. */
  moveTZero(tZeroMs: number): void;
  /**
   * Applies the mission's timing as the status file now has it, in one
   * change: T-zero, and the value the mission clock is held at, or
   * undefined while it counts. So a hold that ends with a new T-zero never
   * shows the old T-zero counting, nor the new one held.
   */
  retime(tZeroMs: number, heldAtSeconds: number | undefined): void;
  /** The next event that can be jumped to; read reactively to enable a control. */
  nextEventSeconds(eventSeconds: readonly number[]): number | undefined;
  /** The previous event that can be jumped to; read reactively to enable a control. */
  previousEventSeconds(eventSeconds: readonly number[]): number | undefined;
  jumpToNextEvent(eventSeconds: readonly number[]): void;
  jumpToPreviousEvent(eventSeconds: readonly number[]): void;
}

/**
 * Creates the player. `options` is called when the component is mounted
 * in the browser, for the time source, and again when the clock starts, at
 * the first reading of it, for the rest; so it may read what only the
 * browser has, such as the address's query, and the clock starts with the
 * latest T-zero it gives. A new T-zero is applied with `moveTZero`, and a hold with `retime`; nothing changes the
 * coverage afterwards, so a component that can be handed a different
 * mission creates its player inside a `{#key}` block for the mission. Commands given before the clock starts, or
 * after its component is destroyed, do nothing.
 *
 * ```svelte
 * <script lang="ts">
 *   import { page } from "$app/state";
 *   import { momentFromAddress } from "#lib/moment-in-address.js";
 *   import { createReplayPlayer } from "#lib/replay/player.svelte.js";
 *
 *   let { mission } = $props();
 *
 *   const player = createReplayPlayer(() => ({
 *     tZeroMs: mission.tZeroMs,
 *     coverage: mission.coverage,
 *     openAtSeconds: momentFromAddress(page.url),
 *   }));
 * </script>
 *
 * <input
 *   type="range"
 *   min={mission.coverage.startSeconds}
 *   max={mission.coverage.endSeconds}
 *   bind:value={() => player.missionSeconds ?? 0, player.seek}
 * />
 * ```
 */
export function createReplayPlayer(
  options: () => ReplayPlayerOptions,
): ReplayPlayer {
  let clock = $state.raw<ReplayClock>();
  /** Set while the clock runs: from its start in the browser until the player is destroyed. */
  let timeSource: TimeSource | undefined;

  const missionSeconds = $derived(clock?.missionSeconds);
  const mode = $derived(clock?.mode);
  const speed = $derived(clock?.speed);
  const tZeroMs = $derived(clock?.tZeroMs);
  const heldAtSeconds = $derived(
    clock !== undefined && isHeld(clock) ? clock.heldAtSeconds : undefined,
  );
  const liveIsPossible = $derived(clock !== undefined && canGoLive(clock));
  const shownViewing = $derived(clock && viewing(clock));
  const live = $derived(clock && liveSeconds(clock));

  $effect(() => {
    const { timeSource: source = Date.now, firstReadingMs } = untrack(options);
    timeSource = source;
    let given = firstReadingMs;
    const start = () => {
      const instantMs =
        given !== undefined && isReading(given) ? given : source();
      given = undefined;
      if (isReading(instantMs)) {
        // Read as the clock starts, at its first reading of the present, so
        // that a T-zero that moved before then is the one it starts with:
        // `moveTZero` does nothing before the clock starts.
        clock = createReplayClock(untrack(options), instantMs);
      }
    };
    start();
    let frame = requestAnimationFrame(onFrame);
    function onFrame() {
      // The next frame is asked for first, so that nothing this frame does
      // can stop the clock.
      frame = requestAnimationFrame(onFrame);
      if (untrack(() => clock) === undefined) {
        start();
      } else {
        update(advance);
      }
    }
    return () => {
      timeSource = undefined;
      cancelAnimationFrame(frame);
    };
  });

  /** Applies a change as of a new reading, replacing the clock only if what it shows changed. */
  function update(
    change: (current: ReplayClock, instantMs: number) => ReplayClock,
  ) {
    const current = untrack(() => clock);
    if (timeSource === undefined || current === undefined) {
      return;
    }
    const next = change(current, timeSource());
    if (!showsTheSame(current, next)) {
      clock = next;
    }
  }

  /**
   * Applies a viewer's command, and says so (`onCommand`) where it changed
   * something beyond the time that passed: going live while live, or
   * pausing a paused clock, is no input.
   */
  const command: typeof update = (change) => {
    const current = untrack(() => clock);
    if (timeSource === undefined || current === undefined) return;
    const instantMs = timeSource();
    const next = change(current, instantMs);
    if (!showsTheSame(advance(current, instantMs), next)) {
      untrack(options).onCommand?.();
    }
    if (!showsTheSame(current, next)) clock = next;
  };

  return {
    get missionSeconds() {
      return missionSeconds;
    },
    get mode() {
      return mode;
    },
    get viewing() {
      return shownViewing;
    },
    get running() {
      return mode === "live" || mode === "running";
    },
    get live() {
      return mode === "live";
    },
    get canGoLive() {
      return liveIsPossible;
    },
    get speed() {
      return speed;
    },
    get tZeroMs() {
      return tZeroMs;
    },
    get heldAtSeconds() {
      return heldAtSeconds;
    },
    get liveSeconds() {
      return live;
    },
    play: () => {
      command(play);
    },
    pause: () => {
      command(pause);
    },
    seek: (seconds) => {
      command((current, instantMs) => seek(current, seconds, instantMs));
    },
    setSpeed: (newSpeed) => {
      command((current, instantMs) => setSpeed(current, newSpeed, instantMs));
    },
    goLive: () => {
      command(goLive);
    },
    moveTZero: (tZeroMs) => {
      update((current, instantMs) => moveTZero(current, tZeroMs, instantMs));
    },
    retime: (tZeroMs, heldAtSeconds) => {
      update((current, instantMs) =>
        hold(moveTZero(current, tZeroMs, instantMs), heldAtSeconds, instantMs),
      );
    },
    nextEventSeconds: (eventSeconds) =>
      clock && nextEventSeconds(clock, eventSeconds),
    previousEventSeconds: (eventSeconds) =>
      clock && previousEventSeconds(clock, eventSeconds),
    jumpToNextEvent: (eventSeconds) => {
      command((current, instantMs) =>
        jumpToNextEvent(current, eventSeconds, instantMs),
      );
    },
    jumpToPreviousEvent: (eventSeconds) => {
      command((current, instantMs) =>
        jumpToPreviousEvent(current, eventSeconds, instantMs),
      );
    },
  };
}
