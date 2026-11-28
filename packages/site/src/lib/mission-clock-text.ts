// The mission clock as text: "T-00:10:00" before T-zero, "T+00:02:19" from
// it on. The digits come from Intl, through the viewer's formatters, and
// the "T" and the sign from the message file, so every place that shows
// the mission clock reads the same.
import type { Formatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";

export function missionClockText(
  t: Translator,
  formatters: Formatters,
  missionClockSeconds: number,
): string {
  const { beforeTZero, time } = formatters.missionClock(missionClockSeconds);
  return t(beforeTZero ? "clock.beforeTZero" : "clock.fromTZero", { time });
}
