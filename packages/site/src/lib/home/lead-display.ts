// What the home page's first screen shows of its lead (docs/spec/site.md,
// "Pages", Home). Which mission leads comes from the list alone
// (home-missions.ts). For an Upcoming lead, what is shown is the state of
// its mission page's own loader (mission-loader.svelte.ts), opened on it
// by the feed: what the mission page makes of the lead's files
// (`missionFromFiles`), the notice it gives of the files held, and its
// load errors in its own words; and the lead is live where the mission
// page's notes give the sources' states, which they do exactly in its
// live window (mission-notes.ts, `inLiveWindow`); while it loads, the
// mission page's loading line, and where it failed, its words and its
// control. The list's own timing is never shown for an Upcoming lead the
// loader is on: the list chooses which mission it is, the files say how
// it stands, Active or Ended included.
import type { Lead } from "#lib/home/home-missions.js";
import type { HomeView } from "#lib/home/home-feed.js";
import type {
  HeldFilesNotice,
  Problem,
} from "#lib/mission-page/load-mission.js";
import type { NotYetShown } from "#lib/mission-page/mission-from-files.js";
import { problemWords } from "#lib/mission-page/problem-words.js";
import { createReplayClock, viewing } from "#lib/replay/clock.js";

export interface LeadDisplay {
  /**
   * The line above the name and the lead's link: its place in the order,
   * by the list; or, once its loader holds its files, "live" in its live
   * window, "next" with a T-zero still ahead, and that of a launch with no
   * T-zero ahead otherwise, as also while they load or where they could
   * not be loaded. Files that say it has lifted off give "active" where
   * its mission page opens live, and "ended", a replay, where it opens in
   * replay; files that say Ended give "ended".
   */
  readonly kind: Exclude<Lead["kind"], "none">;
  /**
   * The T-zero shown, and counted to or held at; undefined for "T-zero not
   * yet announced", or where no clock can be shown. An Ended lead's is its
   * replay's.
   */
  readonly tZeroMs: number | undefined;
  /** Where the clock is held, in a hold. */
  readonly heldAtSeconds: number | undefined;
  /**
   * The word said of the countdown: in a hold, or scrubbed; where the
   * mission page shows its safe facts alone, that its state cannot be
   * shown yet; and where the lead's files could not be loaded, why.
   */
  readonly note:
    "hold" | "scrub" | "not-shown" | "problem" | "loading" | undefined;
  /** Why the state cannot be shown, where it cannot, as the mission page says. */
  readonly notYetShown: readonly NotYetShown[];
  /** Why the lead's files could not be loaded, where they could not. */
  readonly problem: Problem | undefined;
  /** What the mission page tells of the files held, if anything. */
  readonly tell: HeldFilesNotice;
  /**
   * The lead's state by its files, where they say it has lifted off or
   * ended while the list still says Upcoming: the line above its name
   * then names it, in the mission page's words.
   */
  readonly lifecycle: "Active" | "Ended" | undefined;
  /**
   * Whether the lead's pad is marked on Earth, as the plan at T-zero: only
   * while it has not lifted off, by its files where they have been read.
   */
  readonly showsPad: boolean;
  /**
   * What the lead's link says, as a message key: "Open the mission", for
   * every lead. How the mission page opens, live or in replay, turns on
   * the viewer's own place left there and on files the home page may not
   * have read, so the link never claims it; the line above the name says
   * how the mission stands.
   */
  readonly linkMessage: "home.openMission";
  /**
   * The control the mission page offers: "Try again" for a load that
   * failed and may go better, with whether the viewer has asked and how
   * it went; or "Reload this page" where only a newer copy of the site, or
   * a reload, can read on.
   */
  readonly recovery:
    | {
        readonly kind: "try-again";
        readonly trying: boolean;
        readonly tried: boolean;
      }
    | { readonly kind: "reload" }
    | undefined;
}

export function leadDisplay(
  lead: Exclude<Lead, { kind: "none" }>,
  loaded: HomeView["lead"],
): LeadDisplay {
  const { mission } = lead;
  const fromList: LeadDisplay = {
    kind: lead.kind,
    tZeroMs: lead.kind === "untimed" ? undefined : mission.tZeroMs,
    heldAtSeconds: undefined,
    note: undefined,
    notYetShown: [],
    problem: undefined,
    tell: undefined,
    lifecycle: undefined,
    recovery: undefined,
    showsPad: mission.lifecycleState === "Upcoming",
    linkMessage: "home.openMission",
  };
  // Active by the list, with no files read: home cannot tell whether its
  // mission page opens live or in replay, which turns on its files, so it
  // claims neither: its state, the time since T-zero, which is true
  // either way, and a plain link. Its files are not read for this alone.
  if (mission.lifecycleState === "Active") {
    return {
      ...fromList,
      kind: "active",
      tZeroMs: mission.tZeroMs,
      lifecycle: "Active",
      showsPad: false,
    };
  }
  if (mission.lifecycleState !== "Upcoming") return fromList;
  // From here on, what the mission page shows: nothing of the list's own
  // timing, which the lead's files may since have overtaken.
  const plain: LeadDisplay = {
    ...fromList,
    kind: "untimed",
    tZeroMs: undefined,
  };
  // A lead the loader is not yet on, as when the clock alone has just
  // changed the lead: loading, until the feed opens it on the lead.
  if (loaded?.missionId !== mission.missionId) {
    return { ...plain, note: "loading" };
  }
  const { state, presentMs } = loaded;
  switch (state.phase) {
    case "waiting":
    case "no-mission":
    case "loading":
      // As the mission page says it while it loads: no clock, nothing live.
      return { ...plain, note: "loading" };
    case "failed": {
      const { remedy } = problemWords(state.problem);
      return {
        ...plain,
        note: "problem",
        problem: state.problem,
        recovery:
          remedy === "try-again"
            ? { kind: "try-again", trying: state.trying, tried: state.tried }
            : remedy === "reload"
              ? { kind: "reload" }
              : undefined,
      };
    }
    case "loaded":
      break;
  }
  const { view, notes, tell } = state;
  const live = notes.sources !== undefined;
  const recovery: LeadDisplay["recovery"] =
    tell === "reload" || tell === "status-gone"
      ? { kind: "reload" }
      : undefined;
  const lifecycle =
    view.show === "mission" ? view.mission.lifecycle : view.facts.lifecycle;
  // Lifted off, or ended, by its files while the list still says Upcoming:
  // what the mission page shows of them, named by their state, until the
  // list is read again and moves the lead.
  const lifted = lifecycle === "Upcoming" ? undefined : lifecycle;
  if (view.show === "safe-facts") {
    return {
      ...plain,
      kind:
        lifted === "Ended"
          ? "ended"
          : live
            ? "live"
            : lifted === "Active"
              ? "active"
              : "untimed",
      tZeroMs: view.facts.liftoff?.ms,
      note: "not-shown",
      notYetShown: view.notYetShown,
      tell,
      lifecycle: lifted,
      recovery,
      showsPad: lifted === undefined,
    };
  }
  const { countdown, tZeroMs } = view.mission;
  // Lifted off, by its files: viewed live, with its mission clock, only
  // where its mission page opens live (replay/clock.ts, as ShownMission
  // makes its clock); otherwise it opens in replay, before liftoff, and
  // is shown so, with its T-zero and no running clock.
  const opensLive =
    lifted === "Active" &&
    tZeroMs !== undefined &&
    viewing(
      createReplayClock(
        {
          tZeroMs,
          coverage: view.mission.replaySpan,
          ended: false,
          heldAtSeconds:
            countdown.state === "holding" ? countdown.heldAtSeconds : undefined,
        },
        presentMs,
      ),
    ) === "live";
  const kind =
    lifted === "Ended" || (lifted === "Active" && !opensLive)
      ? "ended"
      : live
        ? "live"
        : lifted === "Active"
          ? "active"
          : tZeroMs !== undefined && tZeroMs >= presentMs
            ? "next"
            : "untimed";
  return {
    kind,
    linkMessage: "home.openMission",
    tZeroMs,
    heldAtSeconds:
      countdown.state === "holding" ? countdown.heldAtSeconds : undefined,
    note:
      countdown.state === "holding"
        ? "hold"
        : countdown.state === "scrubbed"
          ? "scrub"
          : undefined,
    notYetShown: [],
    problem: undefined,
    tell,
    lifecycle: lifted,
    recovery,
    showsPad: lifted === undefined,
  };
}
