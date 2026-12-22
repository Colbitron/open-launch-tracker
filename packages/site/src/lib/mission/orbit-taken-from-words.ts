// The words for an Upcoming mission whose target orbit was taken from an
// earlier similar launch's measured orbit, as the mission file's
// `orbitTakenFrom` says: one line, which the text view shows under the
// vehicles, where the line on the launch heading stands. It names the
// source launch and its UTC date, as in "Orbit taken from Starlink Group
// 15-18, launched 2026-10-24". Nothing is marked approximate for it.
//
// And the words for a flown mission whose second stage's target orbit was
// corrected from its own payloads' measured orbit, as the mission file's
// `orbitFromMeasurement` says, in the same place: "Orbit from its
// satellites' measured orbit (CelesTrak).", or, where the orbit is from
// SpaceX's own figures after deployment, "Orbit from its satellites' orbit
// after deployment (SpaceX's figures via CelesTrak).", with no date. Its positions stay Predicted, and nothing is marked
// approximate for it.
import { isolated, withoutDirectionControls } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import type { MissionToShow } from "#lib/mission/mission-to-show.js";

/** The line, or undefined for a mission whose files name no such launch. */
export function orbitTakenFromNote(
  t: Translator,
  { orbitTakenFrom }: Pick<MissionToShow, "orbitTakenFrom">,
): string | undefined {
  if (orbitTakenFrom === undefined) return undefined;
  return t("textView.orbitTakenFrom", {
    name: isolated(withoutDirectionControls(orbitTakenFrom.name)),
    // The UTC date, as in "2026-10-24".
    date: isolated(new Date(orbitTakenFrom.tZeroMs).toISOString().slice(0, 10)),
  });
}

/** The line, or undefined for a mission whose files say no such correction. */
export function orbitFromMeasurementNote(
  t: Translator,
  { orbitFromMeasurement }: Pick<MissionToShow, "orbitFromMeasurement">,
): string | undefined {
  if (orbitFromMeasurement === undefined) return undefined;
  return orbitFromMeasurement.figuresBy === "spacex"
    ? t("textView.orbitFromOperatorFigures")
    : t("textView.orbitFromMeasurement");
}
