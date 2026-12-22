/**
 * The mission page's side of the update notice (UpdateNotice.svelte): the
 * countdown, the notice's time once an update is shown, the second before
 * a download is shown, its words, and one line for each of its changes.
 * It lives with the page, not with what shows the mission, so that none
 * of this starts again when the mission display is rebuilt.
 *
 * Call it while the page's component initializes, and `start` it once
 * mounted.
 */
import { untrack } from "svelte";
import { viewerFormatters } from "#lib/format.js";
import type { Formatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import type { MissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import { COUNTDOWN_S, countsDown } from "#lib/mission-page/mission-update.js";
import { changeWords, noticeWords } from "#lib/mission/update-words.js";
import type { ReplayPlayer } from "#lib/replay/player.svelte.js";
import { getUnitsPreference } from "#lib/units.svelte.js";

/** How long the notice that an update was shown stays, in milliseconds. */
const SHOWN_MS = 10_000;
/** How long a download runs before the notice shows it, in milliseconds. */
const DOWNLOAD_SHOWN_AFTER_MS = 1000;

export interface UpdateNoticeDriver {
  /** Whether the notice is to be on the page now. */
  readonly shown: boolean;
  readonly words: string;
  /** The seconds left while the countdown runs. */
  readonly secondsLeft: number | undefined;
  /** The notice's latest line for the mission's log. */
  readonly news: { readonly id: number; readonly text: string } | undefined;
  /** For the notice: the pointer over it, or the focus in it. */
  readonly held: (hovered: boolean, focused: boolean) => void;
  /** For what shows the mission: its replay player, as it comes and goes. */
  readonly takePlayer: (
    player: ReplayPlayer | undefined,
    gone?: ReplayPlayer,
  ) => void;
  /** Starts listening to the page's visibility; returns the stop. */
  start(): () => void;
}

export function createUpdateNoticeDriver(
  t: Translator,
  loader: MissionLoader,
  inView: () => boolean,
): UpdateNoticeDriver {
  const preference = getUnitsPreference();
  let player = $state.raw<ReplayPlayer>();
  let formatters = $state.raw<Formatters>();
  let seen = $state(true);
  let hovered = $state(false);
  let focusedIn = $state(false);
  let secondsLeft = $state<number>();
  let downloadingSeen = $state(false);
  let news = $state.raw<{ id: number; text: string }>();
  let said = 0;

  const update = $derived(loader.update);
  const counting = $derived(
    countsDown(update.notice, {
      viewing: player?.viewing,
      seen,
      hovered,
      focused: focusedIn,
    }),
  );

  // The countdown: 20 seconds from when it starts, again from 20 each time.
  $effect(() => {
    if (!counting) {
      secondsLeft = undefined;
      return;
    }
    const endMs = Date.now() + COUNTDOWN_S * 1000;
    secondsLeft = COUNTDOWN_S;
    const timer = setInterval(() => {
      const left = Math.ceil((endMs - Date.now()) / 1000);
      if (left > 0) {
        secondsLeft = left;
        return;
      }
      clearInterval(timer);
      loader.countdownOver();
    }, 250);
    return () => {
      clearInterval(timer);
    };
  });

  // An update shown is said for 10 seconds.
  $effect(() => {
    if (update.notice.state !== "shown") return;
    const timer = setTimeout(() => {
      loader.noticeGone();
    }, SHOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  // A download is shown once it has run for a second, or at once where
  // the viewer asked for it.
  $effect(() => {
    const { notice } = update;
    downloadingSeen = notice.state === "downloading" && notice.asked;
    if (notice.state !== "downloading" || notice.asked) return;
    const timer = setTimeout(() => {
      downloadingSeen = true;
    }, DOWNLOAD_SHOWN_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  const vehicleName = (vehicleId: string) => {
    const now = untrack(() => loader.state);
    if (now.phase !== "loaded" || now.view.show !== "mission") return vehicleId;
    return (
      now.view.mission.vehicles.find(({ id }) => id === vehicleId)?.name ??
      vehicleId
    );
  };

  // The words, made once for each change of the notice, at the moment on
  // show then.
  const changeOf = (current: typeof update, formats: Formatters | undefined) =>
    current.change === undefined
      ? ""
      : changeWords(
          t,
          formats,
          preference.units,
          current.change,
          player?.missionSeconds,
          current.notice.state === "shown",
        );
  const words = $derived.by(() => {
    const current = update;
    const formats = formatters;
    return untrack(() =>
      noticeWords(t, current, () => changeOf(current, formats), vehicleName),
    );
  });

  // A line belongs to what was on show when it was said: none is left
  // for the next mission, or for a mission that came to be not shown.
  $effect(() => {
    if (loader.settled > 0) news = undefined;
  });

  // One polite line for each change of the notice; a download is not said.
  let saidOf: unknown;
  $effect(() => {
    const { notice } = update;
    const text = words;
    untrack(() => {
      if (notice === saidOf) return;
      saidOf = notice;
      const where = t(
        inView() ? "updateNotice.afterView" : "updateNotice.atTop",
      );
      const line =
        notice.state === "ready"
          ? t(counting ? "updateNotice.sayCounting" : "updateNotice.sayReady", {
              change: changeOf(update, formatters),
              count: COUNTDOWN_S,
              where,
            })
          : notice.state === "waiting"
            ? t("updateNotice.sayWaiting", { where })
            : notice.state === "shown" || notice.state === "failed"
              ? text
              : undefined;
      if (line !== undefined) news = { id: (said += 1), text: line };
    });
  });

  return {
    get shown() {
      const { notice } = update;
      return (
        notice.state !== "none" &&
        (notice.state !== "downloading" || downloadingSeen)
      );
    },
    get words() {
      return words;
    },
    get secondsLeft() {
      return secondsLeft;
    },
    get news() {
      return news;
    },
    held: (isHovered, isFocused) => {
      hovered = isHovered;
      focusedIn = isFocused;
    },
    takePlayer: (given, gone) => {
      if (given !== undefined) player = given;
      else if (player === gone) player = undefined;
    },
    start() {
      formatters = viewerFormatters();
      const look = () => {
        seen = document.visibilityState !== "hidden";
      };
      look();
      document.addEventListener("visibilitychange", look);
      return () => {
        document.removeEventListener("visibilitychange", look);
      };
    },
  };
}
