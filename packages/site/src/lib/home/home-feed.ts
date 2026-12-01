// The home page's data, and when it is read (docs/spec/site.md, "Pages",
// Home): the mission list, read when the page opens and every minute
// after; the files of an Upcoming lead, by its mission page's own loader;
// and the files of the replay drawn as a chart, once they are wanted.
//
// One plain object owns the list's and the chart's reads, and the lead's
// loader. The page renders what it holds and asks it for the view at the
// present; the page's clock never reaches it. It works by one rule,
// looked at again on every answer, on every change asked of it, at the
// next moment the present alone changes the lead's places (a live window
// opening or closing, a T-zero passing), and once a second while the tab
// is on show: from what it holds and the present, which mission leads,
// which replay is charted, and when each read falls due; then it makes
// the reads that are due and sleeps until the next. So:
//
// - The lead from the list alone. Which mission leads comes from the list,
//   by the maintainer's order (home-missions.ts), in `mergedView`; no
//   status file changes it.
// - The lead's files by the mission page's own loader. For an Upcoming
//   lead, the feed opens the mission page's loader (mission-loader.svelte
//   .ts) on it, and opens it on the next one when the lead changes. The
//   loader alone reads the lead's files, at the mission page's cadence,
//   with its server time, its checks of the files, its stops and its
//   errors, and reads nothing while the page is hidden, as on the mission
//   page; the view gives its state while it is the lead's. After a scrub
//   the scrubbed mission keeps the lead, showing the scrub, until the
//   list, written with the status file, is read again.
// - A floor, for the list and the chart. No read of either starts sooner
//   than MIN_GAP_MS after the last one of its kind, and no due time is
//   ever later than it was.
// - Ownership. A chart read belongs to its replay: its answer counts only
//   if it is still the replay charted when it arrives. What is no longer
//   wanted is aborted, so no two reads for one key are ever on their way.
// - Two clocks. Due times and the floor run on the steady clock
//   (`monotonic`, performance.now), so setting the device's clock back
//   stalls nothing; the present, by the device's clock and the server's
//   Date, decides only what is shown and where live windows begin and end.
// - Hidden is quiet. No timer of the feed's runs while the tab is hidden;
//   the list's and the chart's reads on their way are aborted, and an
//   answer that arrives then is dropped.
// - A chart that could not be read is not remembered as none: it is asked
//   for again a minute later, or at once when its replay is charted again.
import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import { homeMissions, nextEdgeMs } from "#lib/home/home-missions.js";
import type { HomeMissions } from "#lib/home/home-missions.js";
import type { AltitudeLine, ListRead } from "#lib/home/read-home.js";
import { createMissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import type {
  MissionLoader,
  MissionPageState,
} from "#lib/mission-page/mission-loader.svelte.js";
import {
  presentShownMs,
  serverClockAfter,
} from "#lib/mission-page/server-time.js";
import type {
  ServerClock,
  ServerTimeReading,
} from "#lib/mission-page/server-time.js";

/** How often the list is read again while the page is on show. */
export const LIST_EVERY_MS = 60_000;

/** The least time between two reads of one kind, in milliseconds. */
export const MIN_GAP_MS = 1_000;

/** How often the feed looks again by itself while the tab is on show. */
const WATCH_EVERY_MS = 1_000;

/** How long after a chart read that failed it is tried again. */
const CHART_RETRY_MS = 60_000;

/** How many replays' charts are kept. */
const CHARTS_KEPT = 8;

/** The reads, as read-home.ts makes them; given, so that tests can fake them. */
export interface HomeReaders {
  readHomeList(root: URL, signal: AbortSignal): Promise<ListRead>;
  readAltitudeLines(
    root: URL,
    missionId: string,
    signal: AbortSignal,
  ): Promise<readonly AltitudeLine[] | null | undefined>;
}

/** What the page shows at one moment. */
export interface HomeView {
  /** The present, by the server's time where an answer has given it. */
  readonly presentMs: number;
  /** The list as last read: undefined until the first answer. */
  readonly list: ListRead | undefined;
  /** The merged view's lead and lists; undefined without a list. */
  readonly home: HomeMissions | undefined;
  /**
   * The lead's state, as its own mission page loader holds it, while the
   * loader is the lead's: what the mission page would show of it, at the
   * mission page's present. Undefined for a lead that is not Upcoming, and
   * until the feed has opened the loader on the lead.
   */
  readonly lead:
    | {
        readonly missionId: string;
        readonly state: MissionPageState;
        readonly presentMs: number;
      }
    | undefined;
  /**
   * The charted replay's lines: undefined until read (or not yet wanted, or
   * while its read fails), null where it has nothing to draw.
   */
  readonly chart: readonly AltitudeLine[] | null | undefined;
}

export interface HomeFeed {
  /** The view at this computer's `nowMs`. Reads nothing and changes nothing. */
  view(nowMs: number): HomeView;
  /** The tab shown or hidden: reading stops while it is hidden. */
  setVisible(visible: boolean): void;
  /** The chart's section has come near the window: read its files. */
  wantChart(): void;
  /**
   * The viewer asks to try again to load the lead's files, as the mission
   * page's "Try again" asks its loader (`retry`).
   */
  retryLead(): void;
  /** The page is left: every read and timer stops. */
  stop(): void;
}

/**
 * The lead and lists, from the list alone, by the maintainer's order
 * (home-missions.ts), and the next moment the present alone changes the
 * lead's places (`nextEdgeMs`). No status file changes which mission
 * leads: what it says is shown for the lead, as its mission page's own
 * loader holds it (mission-loader.svelte.ts).
 */
export function mergedView(
  missions: readonly MissionListEntry[],
  presentMs: number,
): { home: HomeMissions; nextEdgeMs: number | undefined } {
  return {
    home: homeMissions(missions, presentMs),
    nextEdgeMs: nextEdgeMs(missions, presentMs),
  };
}

/** One read on its way: what it is for, and how to call it off. */
interface InFlight {
  readonly key: string;
  readonly abort: AbortController;
}

export function createHomeFeed(options: {
  root: URL;
  readers: HomeReaders;
  /** This computer's clock, in milliseconds since the Unix epoch. */
  now: () => number;
  /** A steady clock, in milliseconds, for due times; performance.now if omitted. */
  monotonic?: () => number;
  /** Told whenever what the feed holds changes. */
  onChange: () => void;
  /**
   * Makes the lead's loader: the mission page's own, as the mission page
   * makes it, if omitted.
   */
  leadLoader?: () => MissionLoader;
}): HomeFeed {
  const { root, readers, now, onChange } = options;
  const monotonic = options.monotonic ?? (() => performance.now());

  let list: ListRead | undefined;
  let clock: ServerClock | undefined;
  /**
   * The lead's loader, the mission page's own (mission-loader.svelte.ts):
   * it reads the lead's files, at the mission page's cadence, with its
   * server time, its stops and its errors, and nothing is read for the
   * lead but by it. Made when a lead is first Upcoming.
   */
  let loader: MissionLoader | undefined;
  /** The mission the loader was opened on; undefined for none. */
  let loaderMission: string | undefined;
  /** Charts read, by replay, the latest last. */
  const charts = new Map<string, readonly AltitudeLine[] | null>();
  let chartWanted = false;
  let visible = true;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // The list: when it last began, what is on its way, and a time it is to
  // be read at once (the page opened, or the tab was shown again).
  let listLastMs = -Infinity;
  let listInFlight: InFlight | undefined;
  let listForcedMs: number | undefined = monotonic();
  // The charted replay, in the same way.
  let chartLastMs = -Infinity;
  let chartInFlight: InFlight | undefined;
  let chartTarget: string | undefined;
  let chartTargetSinceMs = monotonic();
  let chartTargetReadMs: number | undefined;

  const makeLoader =
    options.leadLoader ?? (() => createMissionLoader(() => root));

  const heard = (reading: ServerTimeReading | undefined) => {
    if (reading !== undefined) clock = serverClockAfter(clock, reading);
  };
  const merged = (presentMs: number) =>
    typeof list === "object" ? mergedView(list.missions, presentMs) : undefined;

  /** The lead whose files are read, and the replay charted, now. */
  const targets = () => {
    const presentMs = presentShownMs(clock, now());
    const view = merged(presentMs);
    const lead =
      view === undefined || view.home.lead.kind === "none"
        ? undefined
        : view.home.lead;
    return {
      status:
        lead?.mission.lifecycleState === "Upcoming"
          ? lead.mission.missionId
          : undefined,
      chart: chartWanted ? view?.home.showcase?.missionId : undefined,
      /** How long until the present alone may change the lead. */
      edgeInMs:
        view?.nextEdgeMs === undefined
          ? undefined
          : view.nextEdgeMs - presentMs,
    };
  };

  const call = (flight: InFlight | undefined) => {
    flight?.abort.abort();
  };

  const startList = (atMs: number) => {
    const flight: InFlight = { key: "list", abort: new AbortController() };
    listInFlight = flight;
    listLastMs = atMs;
    listForcedMs = undefined;
    readers.readHomeList(root, flight.abort.signal).then(
      (read) => {
        if (stopped || !visible || listInFlight !== flight) return;
        listInFlight = undefined;
        if (typeof read === "object") {
          heard(read.reading);
          list = read;
        } else if (typeof list !== "object") {
          // A list that cannot be read again leaves the last one.
          list = read;
        }
        onChange();
        plan();
      },
      () => {
        if (listInFlight === flight) listInFlight = undefined;
        plan();
      },
    );
  };

  const startChart = (missionId: string, atMs: number) => {
    const flight: InFlight = { key: missionId, abort: new AbortController() };
    chartInFlight = flight;
    chartLastMs = atMs;
    chartTargetReadMs = atMs;
    readers.readAltitudeLines(root, missionId, flight.abort.signal).then(
      (lines) => {
        if (stopped || !visible || chartInFlight !== flight) return;
        chartInFlight = undefined;
        // Kept only if it is still the replay charted, and could be read.
        if (lines !== undefined && targets().chart === missionId) {
          charts.delete(missionId);
          charts.set(missionId, lines);
          for (const old of charts.keys()) {
            if (charts.size <= CHARTS_KEPT) break;
            charts.delete(old);
          }
          onChange();
        }
        plan();
      },
      () => {
        if (chartInFlight === flight) chartInFlight = undefined;
        plan();
      },
    );
  };

  /**
   * Looks again: works out the lead and replay now, calls off what is no
   * longer wanted, makes every read that is due, and sleeps until the
   * next due time, or a second at most.
   */
  const plan = () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || !visible) return;
    const nowMs = monotonic();
    const { status, chart, edgeInMs } = targets();

    // A new Upcoming lead: its loader is opened on it, which gives up
    // whatever it read of the last and loads the new one at once; nothing
    // of a mission that no longer leads is kept.
    if (status !== loaderMission) {
      loaderMission = status;
      if (status !== undefined) loader ??= makeLoader();
      loader?.open(status);
      onChange();
    }
    if (chart !== chartTarget) {
      chartTarget = chart;
      chartTargetSinceMs = nowMs;
      chartTargetReadMs = undefined;
    }
    if (chartInFlight !== undefined && chartInFlight.key !== chart) {
      call(chartInFlight);
      chartInFlight = undefined;
    }

    const due: number[] = [];
    if (listInFlight === undefined) {
      const dueMs =
        listForcedMs !== undefined
          ? Math.max(listForcedMs, listLastMs + MIN_GAP_MS)
          : listLastMs + LIST_EVERY_MS;
      if (dueMs <= nowMs) startList(nowMs);
      else due.push(dueMs);
    }
    if (
      chart !== undefined &&
      chartInFlight === undefined &&
      !charts.has(chart)
    ) {
      const dueMs =
        chartTargetReadMs === undefined
          ? Math.max(chartTargetSinceMs, chartLastMs + MIN_GAP_MS)
          : chartTargetReadMs + CHART_RETRY_MS;
      if (dueMs <= nowMs) startChart(chart, nowMs);
      else due.push(dueMs);
    }
    // The lead changes by the clock alone at a window's edge or a
    // T-zero, looked at then; and the device's clock can be moved, or the
    // present catch up with the server's: never more than a second
    // between looks.
    if (edgeInMs !== undefined) due.push(nowMs + edgeInMs);
    const wakeMs = Math.min(nowMs + WATCH_EVERY_MS, ...due);
    timer = setTimeout(plan, Math.max(0, wakeMs - nowMs));
  };

  const pause = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const flight of [listInFlight, chartInFlight]) call(flight);
    listInFlight = undefined;
    chartInFlight = undefined;
  };

  plan();

  return {
    view(nowMs) {
      const presentMs = presentShownMs(clock, nowMs);
      const view = merged(presentMs);
      const showcase = view?.home.showcase?.missionId;
      const leadMission =
        view === undefined || view.home.lead.kind === "none"
          ? undefined
          : view.home.lead.mission;
      return {
        presentMs,
        list,
        home: view?.home,
        lead:
          loader !== undefined &&
          loaderMission !== undefined &&
          leadMission?.missionId === loaderMission
            ? {
                missionId: loaderMission,
                state: loader.state,
                presentMs: loader.presentMs(),
              }
            : undefined,
        chart: showcase === undefined ? undefined : charts.get(showcase),
      };
    },
    setVisible(nowVisible) {
      if (stopped || nowVisible === visible) return;
      visible = nowVisible;
      if (!visible) {
        pause();
        return;
      }
      // Shown again: the list and the chart at once, floor permitting. The
      // lead's loader reads its files again by itself, as the mission page
      // does, as soon as the page is seen.
      const nowMs = monotonic();
      listForcedMs = nowMs;
      chartTargetSinceMs = nowMs;
      chartTargetReadMs = undefined;
      plan();
    },
    wantChart() {
      if (chartWanted) return;
      chartWanted = true;
      plan();
    },
    retryLead() {
      loader?.retry();
    },
    stop() {
      stopped = true;
      pause();
      loader?.close();
    },
  };
}
