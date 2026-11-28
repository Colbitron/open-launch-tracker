/**
 * What the publisher tells the maintainer of a generated mission's status from
 * the status composer's answer, pure: its refusals and its `toAlert`, as
 * the publisher's alert conditions (conditions.ts). Each condition has a
 * signature with nothing volatile in it, so that a composer giving the
 * same notice at every tick, its message naming new instants, raises it
 * once, and closes it, with a `recovered`, at the first clean publish
 * without it.
 *
 * The noise rule, from "Left to the composer" under "Live timing" in the
 * package README: Launch Library 2 is tried for every mission whose
 * countdown entry has no T-zero, which is every mission days ahead, and a
 * status its rules do not know, such as "To Be Confirmed", is not
 * recognized. So a Launch Library 2 status not recognized is told only
 * inside the mission's live window, once for each reason; outside it, it
 * is recorded in the schedule's `lastCompose` and not alerted. The
 * countdown file not recognized is told whenever it happens, once for
 * each reason, as it means a state the rules were not written for.
 *
 * A liftoff taken from the countdown file and not shown
 * (`liftoffAssumedNotShown`) is told only once Launch Library 2 has had its
 * chance to report the launch: while no read of the matched launch's query
 * has answered since T-zero, and T-zero is less than
 * `LAUNCH_REPORT_DUE_MS` ago, it is held (`launchReportStillDue`). On a
 * normal launch that read reports it, the mission goes Active, and nothing
 * is told. Held or not, it stays in the composer's account, which the
 * schedule records in `lastCompose`.
 */
import type { ComposerAnswer, ToAlert } from "../status-composer";
import type { PublisherCondition } from "./conditions";

const MINUTE = 60_000;

/**
 * How long after T-zero a read of Launch Library 2 is still due: its live
 * cadence, every 30 minutes, and the planner's 5-minute period
 * (src/launch-library-2/cadence.ts), and 5 more for a `net` a little before
 * the countdown T-zero. Whatever the phase of its slots, a read starts
 * within this of T-zero, unless the job is stopped or failing,
 * which its own alerts tell.
 */
export const LAUNCH_REPORT_DUE_MS = 40 * MINUTE;

/** When the matched launch's query last answered, and the present, as the publisher composed at. */
export interface LaunchReadTimes {
  /** `null` with no launch matched, or none read: no report can come. */
  readonly lastReadAtMs: number | null;
  readonly presentMs: number;
}

/**
 * Whether a read of Launch Library 2 that may report the launch is still
 * to come for a mission at T-zero `tZeroMs`: a launch is matched and read,
 * no read of it has answered since T-zero, and T-zero is less than
 * `LAUNCH_REPORT_DUE_MS` ago. The project's choice, 2026-11-22.
 */
export function launchReportStillDue(
  tZeroMs: number,
  { lastReadAtMs, presentMs }: LaunchReadTimes,
): boolean {
  return (
    lastReadAtMs !== null &&
    lastReadAtMs <= tZeroMs &&
    presentMs < tZeroMs + LAUNCH_REPORT_DUE_MS
  );
}

const WHAT: Record<Exclude<ToAlert["kind"], "refused">, string> = {
  timingNotRecognized: "its timing is not recognized",
  timingWithheldForAScrub:
    "its timing is withheld: the countdown file's reads show its T-zero scrubbed",
  launchReportedAgainstAScrub:
    "Launch Library 2 reports a launch at a T-zero the countdown file's reads show scrubbed",
  liftoffAssumedNotShown:
    "a liftoff is taken from the countdown file and not shown: it stays Upcoming until Launch Library 2 reports the launch",
  liftoffKeptFromPublished:
    "its liftoff is kept from the status file last published: the interpreter no longer gives it",
  recordOlderThanLatestRun:
    "its status is composed from an older record than the generation job's latest run",
};

/** The conditions the composer's answer opens for the mission. */
export function composerConditions(
  missionId: string,
  answer: ComposerAnswer,
  live: boolean,
  /** Where given, `liftoffAssumedNotShown` is held while `launchReportStillDue`. */
  launchRead: LaunchReadTimes | null = null,
): PublisherCondition[] {
  const conditions: PublisherCondition[] = [];
  if (answer.outcome === "refused") {
    conditions.push({
      kind: "publishRefused",
      key: "composer",
      signature: `${missionId}: the status composer refuses its status file (${answer.code})`,
      message: `${missionId}: the status composer refused to compose its status file (${answer.code}): ${answer.message} Nothing is written; the files in the bucket stand.`,
    });
  }
  for (const notice of answer.account.toAlert) {
    if (notice.kind === "refused") continue;
    if (notice.kind === "liftoffAssumedNotShown" && launchRead !== null) {
      const { status } = answer.account.interpreter;
      if (
        status.timingSource !== "none" &&
        launchReportStillDue(status.tZeroMs, launchRead)
      ) {
        continue;
      }
    }
    let key = `notice:${notice.kind}`;
    let what = WHAT[notice.kind];
    if (notice.kind === "timingNotRecognized") {
      const why = answer.account.interpreter.notRecognized;
      if (why === null) continue;
      if (why.source === "launch-library-2" && !live) continue;
      key += `:${why.source}:${why.reason}`;
      what += ` (${why.source}: ${why.reason})`;
    }
    conditions.push({
      kind: "statusNotice",
      key,
      signature: `${missionId}: ${what}`,
      message: `${notice.message} The publisher goes on publishing what the composer gives; this is told once while it lasts.`,
    });
  }
  return conditions;
}
