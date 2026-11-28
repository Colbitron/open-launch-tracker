/**
 * What a mission page says around the mission that `ShowMission` does not
 * carry: the link to the official stream, the note that the operator still
 * runs a mission we have ended, the note that scheduled timing is in use,
 * the note that no trajectories are published yet, the note that the
 * launch is over while a payload flies on with no position shown, and
 * when each source last answered, while the mission is in its live window
 * (source-state.ts says how the page judges it). Each
 * follows from the mission's files and the present; nothing here loads
 * anything.
 *
 * The two links are external addresses, which the mission file's reader
 * has checked to be well formed, public `https` addresses and nothing
 * more. They are used as the flight-model library's README permits
 * ("Addresses"): each only as the `href` of a link the viewer follows,
 * never requested or embedded. The reader does not check that a host is
 * the operator's, and no file says which hosts are: the page trusts the
 * published area for that, as it does for everything else it shows, and
 * puts the host in the link's own words, so that a viewer sees where a
 * link leads before following it.
 */
import { countdownOf } from "#lib/mission-page/mission-from-files.js";
import type { MissionFiles } from "#lib/mission-page/mission-from-files.js";
import {
  inLiveWindow,
  liveWindowEndSeconds,
  OPENS_BEFORE_T_ZERO_SECONDS,
} from "#lib/mission-page/live-window.js";
import type { SourceContext } from "#lib/source-state.js";
import type { SourceId } from "@open-launch-tracker/flight-model";

/** A link to another site: the address, and its host to show beside it. */
export interface ExternalLink {
  readonly url: string;
  readonly host: string;
}

/** When each source last answered, and what judging it depends on. */
export interface SourcesToJudge {
  /** The status file's `sourcesLastAnswered`, as its reader returns it. */
  readonly lastAnsweredMs: Readonly<Partial<Record<SourceId, number>>>;
  readonly context: SourceContext;
}

export interface MissionNotes {
  /**
   * The official stream, while the mission is in its live window
   * (docs/spec/site.md, "Pages"): linked to, never embedded.
   */
  readonly officialStream: ExternalLink | undefined;
  /**
   * The operator's site, for a mission we have ended that its operator
   * still runs (docs/spec/product.md, "Mission lifecycle"): only while the
   * status file says the mission is Ended.
   */
  readonly operatorSite: ExternalLink | undefined;
  /**
   * T-zero is Launch Library 2's scheduled time, which the site must say
   * (docs/spec/live-mode.md, "Timing sources, in order"): while the mission
   * is Upcoming, since after liftoff T-zero is the moment of liftoff
   * whichever source gave it, and only while its countdown is counting to
   * that time: of a scrubbed attempt no T-zero is shown, so the note would
   * be about nothing on the page.
   */
  readonly scheduledTiming: boolean;
  /** The status file names no trajectory file yet. */
  readonly trajectoriesNotPublished: boolean;
  /**
   * The names of the payloads that fly on with no position shown, in the
   * mission file's order, once the launch is over: while the mission is
   * Active, as the settings file can keep it (docs/spec/product.md,
   * "Mission lifecycle"), and the present is past its live window's end,
   * the last planned event of its boosters, stages and ships. Only a
   * payload with no trajectory: one with no measured data, which is not
   * followed. Roman, kept Active on its way to L2, was the case it was
   * written for; since it is published with a Tracked trajectory, it is
   * not in it. Empty otherwise, and while the status file names no
   * trajectory file, since the launch cannot be judged over without it.
   */
  readonly flyingOnNotShown: readonly string[];
  /**
   * The state of the mission's sources, shown while the mission is in its
   * live window (docs/spec/live-mode.md, "Source state"), and undefined
   * outside it: it appears and goes at the window's edges, as the
   * stream's link does. The fetch jobs read at their live-window cadence
   * then, from the window's opening, but SpaceX's after a scrub of the
   * current attempt, when they no longer hold a window open for it
   * (source-state.ts, "Which cadence applies").
   */
  readonly sources: SourcesToJudge | undefined;
}

function link(url: string | undefined): ExternalLink | undefined {
  if (url === undefined) return undefined;
  try {
    return { url, host: new URL(url).host };
  } catch {
    // The reader accepts only addresses the URL parser reads; one it does
    // not is not linked to.
    return undefined;
  }
}

/**
 * The payloads of an Active mission whose launch is over at `presentMs`
 * that have no trajectory, by name (see `flyingOnNotShown`).
 */
function flyingOnNotShown(
  { mission, status, trajectories }: MissionFiles,
  presentMs: number,
): readonly string[] {
  // Without the trajectory file the live window's end is only what the
  // mission file's own times give, which can be as early as T-zero: the
  // launch cannot be judged over from part of the files.
  if (
    trajectories === undefined ||
    status.lifecycleState !== "Active" ||
    status.hold !== undefined ||
    status.tZeroMs === undefined ||
    presentMs <=
      status.tZeroMs + liveWindowEndSeconds(mission, trajectories) * 1000
  ) {
    return [];
  }
  const withTrajectory = new Set(
    trajectories.trajectories.map(({ vehicleId }) => vehicleId),
  );
  return mission.vehicles
    .filter(({ id, kind }) => kind === "payload" && !withTrajectory.has(id))
    .map(({ name }) => name);
}

/** The notes for a mission at `presentMs`, the page's present. */
export function missionNotes(
  files: MissionFiles,
  presentMs: number,
): MissionNotes {
  const { mission, status } = files;
  return {
    officialStream: inLiveWindow(files, presentMs)
      ? link(mission.officialStream?.url)
      : undefined,
    operatorSite:
      status.lifecycleState === "Ended"
        ? link(mission.stillRunByOperator?.operatorSiteUrl)
        : undefined,
    scheduledTiming:
      status.lifecycleState === "Upcoming" &&
      status.timingSource === "launch-library-2" &&
      countdownOf(status).state === "counting",
    trajectoriesNotPublished: status.trajectoryFile === undefined,
    flyingOnNotShown: flyingOnNotShown(files, presentMs),
    sources: inLiveWindow(files, presentMs)
      ? {
          lastAnsweredMs: status.sourcesLastAnsweredMs,
          context: {
            lifecycleState: status.lifecycleState,
            fastWindow:
              status.tZeroMs === undefined
                ? undefined
                : {
                    opensMs:
                      status.tZeroMs - OPENS_BEFORE_T_ZERO_SECONDS * 1000,
                    tZeroMs: status.tZeroMs,
                    scrubbed: countdownOf(status).state === "scrubbed",
                  },
          },
        }
      : undefined,
  };
}
