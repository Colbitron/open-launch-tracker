/**
 * A mission's T-zero for the generation job, from what the jobs store, in
 * the order live-mode.md gives the timing sources ("Timing sources, in
 * order"): SpaceX's countdown file, then Launch Library 2's scheduled time,
 * then none, never guessed.
 *
 * This is the simplest reading of the spec that today's stored data
 * supports, and the one place the job asks for a T-zero: the full rules for
 * holds and scrubs, which the countdown interpreter (`src/live-timing/`,
 * version 1) works out from the countdown file's sightings, are to replace
 * this function, and nothing else in the job reads a timing source.
 */
import {
  launchLibrary2LaunchAddress,
  type SuppliedTZero,
} from "@open-launch-tracker/flight-model";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import type { CountdownEntry } from "../spacex";

/** SpaceX's countdown file, where its T-zero comes from (data-sources.md). */
export const SPACEX_COUNTDOWN_ADDRESS =
  "https://content.spacex.com/cms-assets/future_missions.json";

/** Which source gave the T-zero, as the status file will name a timing source. */
export type TimingSource = "countdown" | "launchLibrary2" | "none";

export interface MissionTiming {
  source: TimingSource;
  /** What the assembly is given; absent when no source gives a T-zero. */
  tZero?: SuppliedTZero;
  /** The same instant in milliseconds, to judge whether the mission is still Upcoming. */
  tZeroMs?: number;
  /**
   * The countdown entry used marks the clock paused (`TZeroPaused` true).
   * Not interpreted beyond this: a paused T-zero that has passed is not
   * taken as a liftoff (`liftoffState` in upcoming.ts).
   */
  countdownPaused: boolean;
  /** Why each source was or was not used, in order, for the maintainer. */
  why: string[];
}

/** An instant written to the second, as `tZero.utc` must be. */
const toTheSecond = (ms: number) =>
  new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

/**
 * Launch Library 2's `net_precision` that a T-zero can be stated to: its
 * list's "Second" (id 0) and "Minute" (id 1). Anything coarser, such as an
 * hour, a day or a month, gives no T-zero, and neither does a precision not
 * given, which the reader keeps as `null`: a time known only to the hour is
 * not a T-zero to the minute, and none is guessed.
 */
function launchLibrary2Precision(
  precision: LaunchLibrary2Launch["scheduledTZeroPrecision"],
): "second" | "minute" | null {
  if (precision?.id === 0 && precision.name === "Second") return "second";
  if (precision?.id === 1 && precision.name === "Minute") return "minute";
  return null;
}

/**
 * The mission's T-zero: the countdown entry's where the file gives one and
 * does not mark it stale (`TZeroStale` true), to the second; otherwise the
 * matched Launch Library 2 launch's `net`, to the precision it states, when
 * that is the second or the minute; otherwise none. `TZeroPaused` and
 * `TZeroValue` are not interpreted yet: how the file behaves through a hold
 * has not been observed (live-mode.md), so a T-zero during a hold is taken
 * as given, and its being paused is passed on (`countdownPaused`), so that
 * the job never takes a paused T-zero that has passed for a liftoff.
 */
export function missionTiming(
  countdown: CountdownEntry | null,
  launch: LaunchLibrary2Launch | null,
): MissionTiming {
  const why: string[] = [];
  if (countdown === null) {
    why.push(
      "SpaceX's countdown file has no entry with the mission's correlation id",
    );
  } else if (countdown.tZeroMs === null) {
    why.push("SpaceX's countdown file gives the mission no T-zero yet");
  } else if (countdown.tZeroStale === true) {
    why.push("SpaceX's countdown file marks the mission's T-zero stale");
  } else {
    const fraction = countdown.tZeroMs % 1000;
    return {
      source: "countdown",
      tZeroMs: countdown.tZeroMs,
      countdownPaused: countdown.tZeroPaused === true,
      tZero: {
        utc: toTheSecond(countdown.tZeroMs),
        precision: "second",
        source: SPACEX_COUNTDOWN_ADDRESS,
        sourceField: "TZeroLaunchDate",
        note: `SpaceX's countdown file, the entry with correlation id ${countdown.correlationId}, as stored by the fetch job${fraction === 0 ? "" : `; its ${String(fraction)} ms past the second are dropped, as tZero.utc is written to the second`}.${countdown.tZeroPaused === true ? " The file marks the clock paused (TZeroPaused), which is not interpreted yet." : ""}`,
      },
      why: [
        ...why,
        `SpaceX's countdown file gives T-zero ${toTheSecond(countdown.tZeroMs)}`,
      ],
    };
  }
  if (launch === null) {
    why.push("no Launch Library 2 launch is matched to the mission");
    return { source: "none", countdownPaused: false, why };
  }
  const precision = launchLibrary2Precision(launch.scheduledTZeroPrecision);
  if (precision === null) {
    why.push(
      `Launch Library 2's net for ${launch.id} is given ${launch.scheduledTZeroPrecision === null ? "with no precision" : `to the precision "${launch.scheduledTZeroPrecision.name}"`}, not to the second or the minute`,
    );
    return { source: "none", countdownPaused: false, why };
  }
  return {
    source: "launchLibrary2",
    tZeroMs: launch.scheduledTZeroMs,
    countdownPaused: false,
    tZero: {
      utc: toTheSecond(launch.scheduledTZeroMs),
      precision,
      source: launchLibrary2LaunchAddress(launch.id),
      sourceField: "net",
      note: `Launch Library 2's scheduled time (net) for the launch matched to this mission, as the fetch job stored it, stated to the ${precision}, the precision Launch Library 2 gives it (net_precision); scheduled timing, not SpaceX's countdown.`,
    },
    why: [
      ...why,
      `Launch Library 2's net for ${launch.id} is ${toTheSecond(launch.scheduledTZeroMs)}, to the ${precision}`,
    ],
  };
}
