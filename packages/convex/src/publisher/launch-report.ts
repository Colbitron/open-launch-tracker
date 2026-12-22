/**
 * Launch Library 2's report on how a mission's vehicles ended, as the
 * library's `reportedNotSuccessful` reads it: the launch's status and each
 * stage's landing, attempted and successful. The publisher gives it to
 * every build, of a hand-written mission as of a generated one, so that a
 * vehicle reported not to have got to its planned end is drawn only as
 * far as staging (live-mode.md, "Holds, scrubs and failures").
 */
import type { LaunchLibrary2LaunchReport } from "@open-launch-tracker/flight-model";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import type { FromDataFolder } from "./data-folder";

/** The part of a stored launch the rule reads; none for no launch. */
export function launchReportOf(
  launch: Pick<LaunchLibrary2Launch, "status" | "stages"> | null | undefined,
): LaunchLibrary2LaunchReport | undefined {
  if (launch === null || launch === undefined) return undefined;
  return {
    status: { id: launch.status.id },
    stages: launch.stages.map(({ stageKind, landing }) => ({
      stageKind,
      landing:
        landing === null
          ? null
          : { attempted: landing.attempted, succeeded: landing.succeeded },
    })),
  };
}

/**
 * The read with the report given to its build. The report is added to
 * the read's `data` too, so that a trajectory it changes counts as new
 * data (`decideRevisions`), and a build kept for other data is not reused.
 */
export function withLaunchReport(
  read: FromDataFolder,
  report: LaunchLibrary2LaunchReport | undefined,
): FromDataFolder {
  if (report === undefined) return read;
  return {
    input: { ...read.input, launchLibrary2Launch: report },
    data: `${read.data}\n${JSON.stringify({ launchLibrary2Launch: report })}`,
  };
}
