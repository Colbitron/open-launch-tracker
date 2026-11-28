// The words for a launch whose heading no source gives, and for a mission
// drawn only as far as staging, as the mission file's
// `launchDirectionKnownOnlyAs`, `launchDirectionEstimatedAs` and
// `drawnOnlyToStaging` say: one line, which the text view shows under the
// vehicles, whose positions it qualifies. A heading known only as a
// quadrant, or estimated only as a half of the compass, makes them
// approximate; a mission drawn only to staging says in the same line that
// the rest of the flight is not drawn. Each case has a whole message of its
// own, so that a translation can word each as its language needs.
import type { Translator } from "#lib/i18n.js";
import type { MissionToShow } from "#lib/mission/mission-to-show.js";

/** The line, and whether it explains positions marked approximate. */
export interface LaunchHeadingNote {
  readonly words: string;
  readonly approximate: boolean;
}

/** The line, or undefined for a mission whose files say no such thing. */
export function launchHeadingNote(
  t: Translator,
  {
    launchDirectionKnownOnlyAs,
    launchDirectionEstimatedAs,
    drawnOnlyToStaging,
  }: Pick<
    MissionToShow,
    | "launchDirectionKnownOnlyAs"
    | "launchDirectionEstimatedAs"
    | "drawnOnlyToStaging"
  >,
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
