// The words for a vehicle reported lost, as the text view and the
// announcements say them: according to whom, at about what time, and that
// the time and the place are approximate (docs/spec/live-mode.md, "Failure
// after liftoff"). A loss is always a report, never confirmed: we have no
// live measurement of it.
//
// Every outcome is said in one shape: the outcome in the glossary's words,
// "lost", "as planned" or "not as planned", then who says so, then when
// (outcome-words.ts has the other two). Who says so is what marks it as a
// report, so no sentence says "reported" beside it, which would say the
// same thing twice.
import type { OutcomeReporter } from "@open-launch-tracker/flight-model";
import type { Formatters } from "#lib/format.js";
import { isolated, withoutDirectionControls } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import { missionClockText } from "#lib/mission-clock-text.js";
import type { ReportedLoss } from "#lib/mission/mission-to-show.js";

/**
 * Sources the status file writes as other sources, for want of a reporter
 * of their own in the flight-model library, that the site has words for,
 * by the text the file gives. The countdown interpreter writes a scrub it
 * reads from SpaceX's countdown file as reported by the other source
 * `spacex-countdown` (packages/convex/src/live-timing/interpret-timing.ts,
 * `COUNTDOWN_SCRUB_REPORTER`), and that identifier is no words for a
 * viewer.
 * Making it a known reporter is the library's to do, and then this list
 * goes.
 */
const OTHER_SOURCES_WITH_WORDS: ReadonlyMap<
  string,
  "reporter.spacex-countdown"
> = new Map([["spacex-countdown", "reporter.spacex-countdown"]]);

/**
 * Who says an outcome is so, as a phrase that stands after the outcome's
 * words and carries its own preposition: "according to published reports".
 * A known source has the message file's phrase for it, as has another
 * source the site knows by its text (`OTHER_SOURCES_WITH_WORDS`); any other
 * is said by the text the status file gives, which is data and is isolated
 * as such. The preposition is each reporter's, not the sentence's, so that
 * every reporter reads as a sentence after every outcome, and another
 * language can attribute each source in the way that suits it.
 */
export function reporterWords(
  t: Translator,
  reportedBy: OutcomeReporter,
): string {
  if (typeof reportedBy === "string") return t(`reporter.${reportedBy}`);
  const words = OTHER_SOURCES_WITH_WORDS.get(reportedBy.otherSource);
  return words !== undefined
    ? t(words)
    : t("reporter.other", {
        // Data, so its controls of direction are taken out before it is
        // isolated: none can reach the words around it.
        source: isolated(withoutDirectionControls(reportedBy.otherSource)),
      });
}

/**
 * Whether the loss's time is where the record's hand correction ends the
 * vehicle's trajectory, rather than a time its reporter gives. A hand
 * correction credits published reports with the loss, but its time is the
 * corrected trajectory's end, which the record sets: for Starship Flight
 * 15's booster, a reading of the webcast's mission clock by hand, where
 * the reports say only about six and a half minutes. So that loss is said
 * with the reports credited for the loss alone and the time said as where
 * the trajectory ends. Any other reporter's loss keeps the time beside the
 * reporter, since there the time may be the source's.
 */
export function lossTimedByTrajectory(loss: ReportedLoss): boolean {
  return loss.reportedBy === "hand-correction";
}

/** What is said of a vehicle reported lost, from the time of the loss on. */
export function lossWords(
  t: Translator,
  formatters: Formatters,
  loss: ReportedLoss,
): string {
  return t(
    lossTimedByTrajectory(loss) ? "textView.lostByCorrection" : "textView.lost",
    {
      reporter: reporterWords(t, loss.reportedBy),
      clock: isolated(
        missionClockText(t, formatters, loss.missionClockSeconds),
      ),
    },
  );
}
