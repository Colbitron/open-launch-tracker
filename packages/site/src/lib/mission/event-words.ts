// An event's name for viewers: the message file's name for a canonical
// event it knows, and otherwise the mission's own wording, or, where the
// mission gives none or an empty one, the event's name as given. Never a
// raw key, and never blank.
import { nameFromMessages } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import type { EventToShow } from "#lib/mission/mission-to-show.js";

export function eventName(t: Translator, event: EventToShow): string {
  const { name, wording } = event;
  const otherwise =
    wording === undefined || wording.trim() === "" ? name : wording;
  return nameFromMessages(t, "event", name, otherwise);
}

/**
 * The name of an event where it stands alone, as in an announcement or the
 * name of a button: an event known not to have been flown as planned says
 * which, not flown or flown differently, so that it is never read as
 * something that happened as planned.
 */
export function eventNameWithStanding(
  t: Translator,
  event: EventToShow,
): string {
  const name = eventName(t, event);
  if (event.flownState === "not-flown") {
    return t("eventStanding.notFlown", { event: name });
  }
  if (event.flownState === "flown-differently") {
    return t("eventStanding.flownDifferently", { event: name });
  }
  return name;
}
