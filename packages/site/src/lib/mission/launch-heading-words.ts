// The words for a launch whose heading no source gives, and for a mission
// drawn only as far as staging, as the mission file's
// `launchDirectionKnownOnlyAs`, `launchDirectionEstimatedAs` and
// `drawnOnlyToStaging` say: one line, which the text view shows under the
// vehicles, whose positions it qualifies. A heading known only as a
// quadrant, or estimated only as a half of the compass, makes them
// approximate; a mission drawn only to staging says in the same line that
// the rest of the flight is not drawn. Each case has a whole message of its
// own, so that a translation can word each as its language needs.
import {
  OUTCOME_REPORTERS,
  type OutcomeReporter,
} from "@open-launch-tracker/flight-model";
import { isolated, type Translator } from "#lib/i18n.js";
import { reporterWords } from "#lib/mission/loss-words.js";
import type { MissionToShow } from "#lib/mission/mission-to-show.js";

/** The line, and whether it explains positions marked approximate. */
export interface LaunchHeadingNote {
  readonly words: string;
  readonly approximate: boolean;
}

type NoteFields = Pick<
  MissionToShow,
  | "launchDirectionKnownOnlyAs"
  | "launchDirectionEstimatedAs"
  | "drawnOnlyToStaging"
  | "reportedNotSuccessful"
  | "vehicles"
>;

/**
 * The line, or undefined for a mission whose files say no such thing. A
 * vehicle drawn only as far as staging because a source reports it did
 * not get to its planned end has the report said after it, by whom, and
 * nothing more: not whether it was lost, nor when or where.
 */
export function launchHeadingNote(
  t: Translator,
  mission: NoteFields,
): LaunchHeadingNote | undefined {
  const note = headingNote(t, mission);
  const reports = (mission.reportedNotSuccessful ?? []).map(
    ({ vehicleId, reported, reportedBy }) => {
      const vehicle = isolated(
        mission.vehicles.find(({ id }) => id === vehicleId)?.name ?? vehicleId,
      );
      const reporter = reporterWords(t, reporterOf(reportedBy));
      return reported === "landing-not-successful" ||
        reported === "launch-failure"
        ? t(`textView.reportedNotSuccessful.${reported}`, { vehicle, reporter })
        : t("textView.reportedNotSuccessful.other", { vehicle, reporter });
    },
  );
  if (reports.length === 0) return note;
  // Each report says that its own vehicle is drawn only to staging, so the
  // line for the whole mission, whose other vehicles may be drawn to their
  // ends, is said only where it also qualifies the heading.
  const heading = note?.approximate === true ? [note.words] : [];
  return {
    words: [...heading, ...reports].join(" "),
    approximate: heading.length > 0,
  };
}

/** A reporter as the status file's readers give one. */
function reporterOf(reportedBy: string): OutcomeReporter {
  return (OUTCOME_REPORTERS as readonly string[]).includes(reportedBy)
    ? (reportedBy as OutcomeReporter)
    : { otherSource: reportedBy };
}

function headingNote(
  t: Translator,
  {
    launchDirectionKnownOnlyAs,
    launchDirectionEstimatedAs,
    drawnOnlyToStaging,
  }: NoteFields,
): LaunchHeadingNote | undefined {
  const staging = drawnOnlyToStaging === true;
  if (launchDirectionEstimatedAs !== undefined) {
    return {
      words: staging
        ? t(
            `textView.drawnOnlyToStaging.estimatedAs.${launchDirectionEstimatedAs}`,
          )
        : t(`textView.launchHeadingEstimatedAs.${launchDirectionEstimatedAs}`),
      approximate: true,
    };
  }
  if (launchDirectionKnownOnlyAs !== undefined) {
    const heading = t(
      `textView.launchHeadingKnownOnlyAs.${launchDirectionKnownOnlyAs}`,
    );
    return {
      words: staging
        ? `${heading} ${t("textView.drawnOnlyToStaging.alone")}`
        : heading,
      approximate: true,
    };
  }
  return staging
    ? { words: t("textView.drawnOnlyToStaging.alone"), approximate: false }
    : undefined;
}
