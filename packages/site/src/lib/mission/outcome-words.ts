// The words for a vehicle reported to have ended as planned or not as
// planned (GLOSSARY.md, "Outcome"), as the text view and the announcements
// say them. Each is said in one shape: the name of the end's
// event, for one as planned; the outcome in the glossary's words, "as
// planned" or "not as planned"; who says so; and when, where the source
// gives a time. Who says so, "according to published reports", is what
// marks it as a report: it is never said as something this site observed,
// and never as a change to the plan. A loss is said in the same shape
// (loss-words.ts).
//
// The outcome is general and the event says the manner: one as planned is
// said beside the display name of the end's event, such as "Catch", and
// the outcome's own words never name a way of coming down.
//
// A reported time is shown to its precision and no finer, in the viewer's
// local time and in UTC (docs/spec/site.md, "Units and times"): to the
// minute it has no seconds in either. It is never put on the mission
// clock, which counts seconds from T-zero: a minute of the report is not a
// minute of the mission clock, so any mission-clock form of it would claim
// a second the source did not give. The mission
// clock time beside a report is the plan's, and is said to be.
import { instantWords } from "#lib/format.js";
import type { Formatters } from "#lib/format.js";
import { isolated } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import { missionClockText } from "#lib/mission-clock-text.js";
import { eventName } from "#lib/mission/event-words.js";
import { reporterWords } from "#lib/mission/loss-words.js";
import type {
  OutcomeToSay,
  ReportedTime,
} from "#lib/mission/mission-to-show.js";

/** An outcome that is not a loss: as planned, or not as planned. */
export type EndToSay = Exclude<OutcomeToSay, { readonly kind: "lost" }>;

/**
 * A reported time in the viewer's local time and in UTC, each to the
 * report's precision: with seconds only for one known to the second.
 */
export function reportedTimeWords(
  formatters: Formatters,
  { startMs, precision }: ReportedTime,
): { readonly local: string; readonly utc: string } {
  return instantWords(formatters, startMs, precision);
}

/**
 * The reporter, and the reported time where there is one, for a message:
 * in the viewer's local time with UTC beside it, or once where the two are
 * written the same, as for a viewer whose time zone is UTC.
 */
function report(t: Translator, formatters: Formatters, outcome: EndToSay) {
  const reporter = reporterWords(t, outcome.reportedBy);
  if (outcome.reportedTime === undefined) return { reporter, when: undefined };
  const { local, utc } = reportedTimeWords(formatters, outcome.reportedTime);
  const when =
    local === utc
      ? isolated(utc)
      : t("outcome.localAndUtc", {
          local: isolated(local),
          utc: isolated(utc),
        });
  return { reporter, when };
}

/**
 * A sentence of a vehicle not as planned, with where it ended pointed to
 * where that is known: only for an outcome by a hand correction, which
 * the flight-model library publishes only with the vehicle's corrected
 * trajectory. Another source's report comes with no such trajectory, and
 * the trajectory alone cannot tell: its approximate end marks a planned
 * droneship landing too, and an upgrade of it may be a Tracked one. So the
 * sentence then says only what was reported, by whom, and when.
 */
function withWhereItEnded(
  t: Translator,
  outcome: Extract<EndToSay, { readonly kind: "not-as-planned" }>,
  said: string,
): string {
  return outcome.reportedBy === "hand-correction"
    ? t("outcome.withWhereItEnded", { said })
    : said;
}

/**
 * The outcome's name, as the glossary has it, said as reported: "Reported:
 * As planned". It stands beside the vehicle's name.
 */
export function outcomeTagWords(
  t: Translator,
  kind: OutcomeToSay["kind"],
): string {
  return t("outcome.reported", { outcome: t(`outcome.name.${kind}`) });
}

/**
 * What is said of a vehicle reported as planned or not as planned: in its
 * part of the text view and, for one as planned, beside its end's event
 * in the list of events. One as planned names that event and gives the
 * event's planned time as the plan's, apart from the reported one.
 */
export function endWords(
  t: Translator,
  formatters: Formatters,
  outcome: EndToSay,
): string {
  const { reporter, when } = report(t, formatters, outcome);
  if (outcome.kind === "not-as-planned") {
    return withWhereItEnded(
      t,
      outcome,
      when === undefined
        ? t("outcome.notAsPlanned", { reporter })
        : t("outcome.notAsPlannedAt", { reporter, when }),
    );
  }
  const named = { event: isolated(eventName(t, outcome.event)), reporter };
  // The plan's time after the report, in a message of its own, so that the
  // two are put together in one place.
  return t("outcome.withPlannedTime", {
    said:
      when === undefined
        ? t("outcome.asPlanned", named)
        : t("outcome.asPlannedAt", { ...named, when }),
    clock: isolated(
      missionClockText(t, formatters, outcome.event.missionClockSeconds),
    ),
  });
}

/**
 * The line that announces it: the vehicle's name, then the same shape, in
 * which who says so marks it as a report. `vehicle` is the vehicle's name.
 */
export function endAnnouncedWords(
  t: Translator,
  formatters: Formatters,
  outcome: EndToSay,
  vehicle: string,
): string {
  const { reporter, when } = report(t, formatters, outcome);
  const said = { vehicle: isolated(vehicle), reporter };
  if (outcome.kind === "not-as-planned") {
    return withWhereItEnded(
      t,
      outcome,
      when === undefined
        ? t("announce.outcomeNotAsPlanned", said)
        : t("announce.outcomeNotAsPlannedAt", { ...said, when }),
    );
  }
  const named = { ...said, event: isolated(eventName(t, outcome.event)) };
  return when === undefined
    ? t("announce.outcomeAsPlanned", named)
    : t("announce.outcomeAsPlannedAt", { ...named, when });
}
