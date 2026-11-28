// The words for where a mission's countdown stands, as the text view and
// the announcements say them: a hold, a scrub, and live timing that is
// unavailable (docs/spec/live-mode.md, "Timing sources, in order",
// "Holds, scrubs and failures").
//
// A scrub is an outcome, and is said in the shape every outcome has
// (loss-words.ts): what happened, in the glossary's word, then who says
// so. The attempt is named by the T-zero that was canceled, where the
// report gives it, to the minute and no finer: the file writes that
// instant to the millisecond whatever precision its source had, so the
// minute is all the page can stand behind.
import type { Formatters } from "#lib/format.js";
import { instantWords } from "#lib/format.js";
import { isolated } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import { missionClockText } from "#lib/mission-clock-text.js";
import { reporterWords } from "#lib/mission/loss-words.js";
import type { CountdownLine } from "#lib/mission/countdown-news.js";
import type {
  Countdown,
  MissionToShow,
  ReportedScrub,
} from "#lib/mission/mission-to-show.js";

/** The T-zero a scrub canceled, in the viewer's time and in UTC, where it is named. */
function canceledWords(formatters: Formatters, scrub: ReportedScrub) {
  if (scrub.canceledTZeroMs === undefined) return undefined;
  const { local, utc } = instantWords(
    formatters,
    scrub.canceledTZeroMs,
    "minute",
  );
  return { local: isolated(local), utc: isolated(utc) };
}

/**
 * That the current launch attempt was scrubbed, according to whom: the
 * sentence said plainly, once. A scrub that names no attempt is said as
 * that, and never as the current attempt's.
 */
export function scrubbedWords(
  t: Translator,
  formatters: Formatters,
  scrub: ReportedScrub,
): string {
  const reporter = reporterWords(t, scrub.reportedBy);
  const canceled = canceledWords(formatters, scrub);
  return canceled === undefined
    ? t("countdown.scrubbedNotNamed", { reporter })
    : t("countdown.scrubbed", { ...canceled, reporter });
}

/**
 * That an earlier launch attempt was scrubbed, or `count` of them, of
 * which `latest` is the last reported.
 */
export function earlierScrubWords(
  t: Translator,
  formatters: Formatters,
  latest: ReportedScrub,
  count: number,
): string {
  const reporter = reporterWords(t, latest.reportedBy);
  const canceled = canceledWords(formatters, latest);
  return canceled === undefined
    ? t("countdown.earlierScrubNotNamed", { count, reporter })
    : t("countdown.earlierScrub", { count, ...canceled, reporter });
}

/**
 * The standing note for a countdown with a mission clock whose mission has
 * scrubs on record, all of earlier attempts: that, and that the countdown
 * shown is to a new T-zero. Undefined with none.
 */
export function earlierScrubsNote(
  t: Translator,
  formatters: Formatters,
  earlierScrubs: readonly ReportedScrub[],
): string | undefined {
  const latest = earlierScrubs.at(-1);
  return latest === undefined
    ? undefined
    : t("countdown.toNewTZero", {
        scrub: earlierScrubWords(t, formatters, latest, earlierScrubs.length),
      });
}

/**
 * The text view's notice's element, which takes the keyboard's focus when
 * a mission that starts again takes it with what it showed (ShownMission.svelte).
 */
export const COUNTDOWN_NOTICE_ID = "countdown-notice";

/** What the text view says, set apart, of a countdown that is not counting. */
export interface CountdownNotice {
  /** What it is, said first and plainly. */
  readonly lead: string;
  /** What that means for the page. */
  readonly body: string;
}

/**
 * The notice for where the countdown stands; undefined while it counts.
 * `earlierScrubs` is how many earlier attempts were scrubbed, which a
 * scrubbed mission's notice says with its own.
 */
export function countdownNotice(
  t: Translator,
  formatters: Formatters,
  countdown: Countdown,
  earlierScrubs: number,
): CountdownNotice | undefined {
  switch (countdown.state) {
    case "counting":
      return undefined;
    case "holding":
      return {
        lead: t("countdown.hold", {
          clock: isolated(
            missionClockText(t, formatters, countdown.heldAtSeconds),
          ),
        }),
        body: t("countdown.holdMeans"),
      };
    case "scrubbed": {
      // A scrub that names no attempt may not be this one's: the page
      // shows no countdown for it, and says only that.
      const means =
        countdown.scrub.canceledTZeroMs === undefined
          ? t("countdown.scrubbedNotNamedMeans")
          : t("countdown.scrubbedMeans");
      return {
        lead: scrubbedWords(t, formatters, countdown.scrub),
        body:
          earlierScrubs === 0
            ? means
            : t("countdown.withEarlierScrubs", {
                means,
                earlier: t("countdown.earlierScrubsToo", {
                  count: earlierScrubs,
                }),
              }),
      };
    }
    case "timing-unavailable":
      return {
        lead: t("countdown.timingUnavailable"),
        body: t("countdown.timingUnavailableMeans"),
      };
  }
}

/** Whether a line of the countdown's news is said in the notice's words. */
export function saysNotice(line: CountdownLine): boolean {
  return (
    line.kind === "hold" ||
    line.kind === "scrubbed" ||
    line.kind === "timing-unavailable"
  );
}

/**
 * One line of the countdown's news (countdown-news.ts) in words, for the
 * mission's log. `mission` is the mission as it now is, and `liveSeconds`
 * the moment on show while that is live, undefined otherwise: live moves
 * with the countdown, so where it now stands is said, and a chosen moment
 * is said to keep its place.
 *
 * A hold, a scrub and live timing that is unavailable are said in the
 * words of the text view's notice, in the same order, so that what is
 * heard is what is read.
 */
export function countdownLineWords(
  t: Translator,
  formatters: Formatters,
  line: CountdownLine,
  mission: MissionToShow,
  liveSeconds: number | undefined,
): string {
  const clockWords = (seconds: number) =>
    isolated(missionClockText(t, formatters, seconds));
  // T-zero as the mission now has it, to the precision it is known to.
  const tZeroWords = () => {
    if (mission.tZeroMs === undefined) return { local: "", utc: "" };
    const words = instantWords(
      formatters,
      mission.tZeroMs,
      mission.tZeroPrecision,
    );
    return { local: isolated(words.local), utc: isolated(words.utc) };
  };
  switch (line.kind) {
    case "hold":
    case "scrubbed":
    case "timing-unavailable": {
      const notice = countdownNotice(
        t,
        formatters,
        mission.countdown,
        mission.earlierScrubs.length,
      );
      return notice === undefined
        ? ""
        : t("countdown.said", { lead: notice.lead, body: notice.body });
    }
    case "hold-moved":
      return t("announce.holdMoved", {
        clock: clockWords(line.heldAtSeconds),
      });
    case "hold-ended":
      return liveSeconds === undefined
        ? t("announce.holdEnded", tZeroWords())
        : t("announce.holdEndedLive", {
            ...tZeroWords(),
            clock: clockWords(liveSeconds),
          });
    case "earlier-scrub":
      return earlierScrubWords(t, formatters, line.scrub, 1);
    case "timing-returned":
      return line.tZero
        ? t("announce.timingReturned", tZeroWords())
        : t("announce.timingReturnedInHold");
    case "new-t-zero":
      return t("announce.newTZero", tZeroWords());
    case "t-zero-moved":
      return liveSeconds === undefined
        ? t("announce.tZeroMoved", tZeroWords())
        : t("announce.tZeroMovedLive", {
            ...tZeroWords(),
            clock: missionClockText(t, formatters, liveSeconds),
          });
  }
}
