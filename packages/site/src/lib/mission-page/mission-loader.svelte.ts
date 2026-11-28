/**
 * The mission page's state for components: which mission it has been
 * asked for, how loading it went, and the files it holds, kept up to date
 * for as long as the page stays open.
 *
 * Call {@link createMissionLoader} while a component initializes, `open`
 * it in the browser with the mission the address names, and `close` it
 * when the component goes. While pages are prerendered nothing runs.
 *
 * One mission at a time. Opening another gives up whatever was being read
 * for the last and shows "loading" at once, so that nothing of one
 * mission is ever on show under another's address. A read that was given
 * up changes nothing when it returns.
 *
 * Reading again. The status file is read again 5 seconds after the last
 * read inside the mission's live window and 60 seconds after it outside
 * (live-window.ts); a mission that could not be loaded is tried again
 * after 60 seconds. Reads that give no good answer back off: the wait
 * doubles with each one in a row, drawn at random from its upper half, up
 * to five minutes (`waitBeforeReadingMs`), and the first good answer
 * brings the usual wait back. A page that has met files newer than it
 * understands reads nothing more, since only reloading it can help. A read
 * that falls due while the page is hidden, or while the browser says it
 * is offline, waits: it is made as soon as the page is seen again or the
 * connection returns, so a page left in a background tab asks for nothing
 * and is up to date within one read of being looked at.
 *
 * One read at a time, and none left hanging. Each read of a file ends
 * within its deadline (read-file.ts), so a read always ends. When the
 * viewer tries again, or the connection returns, the read in hand is
 * given up and a new one made at once: what the given-up read brings back
 * is ignored, and it holds nothing up.
 *
 * The present. The page judges the live window, and so how often it reads,
 * against the present as it knows it: the server's time, worked out from
 * the status file's responses (`Date` and `Age`; server-time.ts) and
 * carried between them by this computer's clock. It tends to the lowest
 * the server's time can be by the responses read, which is right behind a
 * cache that gives the time of its answer as `Date`, as Cloudflare does,
 * and catches up, never leaping, behind one that keeps the origin's. The
 * page hands the same present to the replay player (`presentMs`), so that
 * the mission clock, the live window and the cadence agree, and a viewer
 * whose clock is wrong sees the right moment. The state of each source,
 * such as "updated 4 sec ago", is counted from this same present
 * (`serverPresent`), never from this computer's clock. Where the
 * response does not say the server's time, as from a published area on
 * another origin that does not expose `Date`, this computer's own clock is
 * used, uncorrected: a wrong clock then moves the live mission clock by as
 * much as it is wrong, can show an Active mission live when it is not, or
 * the reverse, and can read at the wrong cadence. An Ended mission still
 * opens as a replay, whatever the clock says.
 *
 * The check of the files against each other (load-mission.ts, "The
 * present") is given the highest the server's time can be, with a second
 * to spare, and only where a response has said it: an outcome reported at
 * a time later than that is a disagreement between the files. So a true
 * report is not refused while the responses leave the present open by a
 * cache's `Age`; and this computer's clock alone never judges a report,
 * since a clock set wrong would refuse a true one.
 *
 * A read that finds nothing changed replaces nothing here, so nothing
 * that depends on this state runs again: not the text view, not the
 * globe, not the keyboard's focus or the moment on show.
 *
 * The decisions are in load-mission.ts, live-window.ts and
 * mission-from-files.ts, as plain functions with tests; this joins them
 * to the browser's timers and events.
 */
import { untrack } from "svelte";
import { equalByValue } from "#lib/mission/mission-to-show.js";
import {
  nextLiveWindowEdgeMs,
  pollIntervalMs,
  POLL_INTERVAL_MS,
  waitBeforeReadingMs,
} from "#lib/mission-page/live-window.js";
import {
  heldFilesNotice,
  loadMission,
  refreshMission,
} from "#lib/mission-page/load-mission.js";
import type {
  HeldFilesNotice,
  LoadOutcome,
  Problem,
  RefreshOutcome,
} from "#lib/mission-page/load-mission.js";
import { missionFromFiles } from "#lib/mission-page/mission-from-files.js";
import type {
  MissionFiles,
  MissionFromFiles,
} from "#lib/mission-page/mission-from-files.js";
import { missionNotes } from "#lib/mission-page/mission-notes.js";
import type { MissionNotes } from "#lib/mission-page/mission-notes.js";
import {
  latestServerPresentMs,
  presentShownMs,
  serverClockAfter,
} from "#lib/mission-page/server-time.js";
import type { ServerClock } from "#lib/mission-page/server-time.js";
import { publishedFileAddress } from "#lib/published/area.js";
import type { SourcesPresent } from "#lib/source-state.js";
import { fetchPublishedFile } from "#lib/published/read-file.js";
import type { PublishedArea } from "#lib/published/read-file.js";

export type MissionPageState =
  /** Nothing has run: the prerendered page, before the browser starts it. */
  | { readonly phase: "waiting" }
  /** The address names no mission. */
  | { readonly phase: "no-mission" }
  | { readonly phase: "loading" }
  | {
      readonly phase: "failed";
      readonly problem: Problem;
      /** The viewer asked to try again, and the answer has not come. */
      readonly trying: boolean;
      /** The viewer asked to try again, and the problem is the same. */
      readonly tried: boolean;
    }
  | {
      readonly phase: "loaded";
      /** What to show: the mission, or the facts safe to show of it. */
      readonly view: MissionFromFiles;
      readonly notes: MissionNotes;
      /** What to tell the viewer about the files held, if anything. */
      readonly tell: HeldFilesNotice;
    };

export interface MissionLoader {
  readonly state: MissionPageState;
  /**
   * Counts the times what the page shows changed in kind: a load ended,
   * well or badly, or a mission on show became one whose state cannot be
   * shown, or the reverse. A page moves the keyboard's focus on these.
   */
  readonly settled: number;
  /** Shows the mission with this identity; undefined when the address names none. */
  open(missionId: string | undefined): void;
  /** Tries again at once to load a mission that could not be loaded. */
  retry(): void;
  /**
   * The present as the page knows it, in milliseconds since the Unix
   * epoch: the server's time where a status file's response gave it, and
   * otherwise this computer's clock. For the replay player's time source,
   * and for anything that says how long ago something was.
   */
  presentMs(): number;
  /**
   * The same present, but only where a status file's response gave the
   * server's time, with the latest it can be: undefined until one has, so
   * that how long ago a source last answered is never counted from this
   * computer's clock alone.
   */
  serverPresent(): SourcesPresent | undefined;
  /** Gives up everything in hand; for when the component goes. */
  close(): void;
}

/** One mission being shown, from `open` until the next or `close`. */
interface Run {
  readonly missionId: string;
  /** The root of the published area. */
  readonly root: URL;
  /** The last good set of files; undefined until one has been loaded. */
  held: MissionFiles | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Due when the mission next enters or leaves its live window. */
  edgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Gives up the read in hand; undefined while there is none. */
  inHand: AbortController | undefined;
  /** A read is due, and waits for the page to be seen and online. */
  due: boolean;
  /** The viewer asked for the read in hand. */
  asked: boolean;
  /** Reads in a row that kept the last good files. */
  keptInARow: number;
  /** Reads in a row that gave no good answer, for backing off. */
  failuresInARow: number;
  /** Files newer than this build were met: nothing more is read. */
  stopped: boolean;
  /**
   * What the status files' responses say of the server's time
   * (`serverClockAfter`); undefined until one says it.
   */
  serverClock: ServerClock | undefined;
}

/**
 * Creates the loader. `areaRoot` gives the root of the published area and
 * is called in the browser, when a mission is first opened.
 */
export function createMissionLoader(areaRoot: () => URL): MissionLoader {
  let state = $state.raw<MissionPageState>({ phase: "waiting" });
  let settled = $state(0);
  let run: Run | undefined;
  let listening = false;

  const settle = () => {
    settled = untrack(() => settled) + 1;
  };
  const current = () => untrack(() => state);

  /** Whether a read may be made: the page is seen and the browser online. */
  const mayRead = () =>
    document.visibilityState !== "hidden" && navigator.onLine;

  function start(missionId: string): Run {
    return {
      missionId,
      root: areaRoot(),
      held: undefined,
      timer: undefined,
      edgeTimer: undefined,
      inHand: undefined,
      due: false,
      asked: false,
      keptInARow: 0,
      failuresInARow: 0,
      stopped: false,
      serverClock: undefined,
    };
  }

  /** The present as the page knows it, for a run: see the top of this file. */
  function presentFor(reader: Run | undefined): number {
    return presentShownMs(reader?.serverClock, Date.now());
  }

  /** The published area, for one read: given up with that read. */
  function areaFor(reader: Run, signal: AbortSignal): PublishedArea {
    return {
      read: async (format, publishedPath) => {
        const askedAtMs = Date.now();
        const read = await fetchPublishedFile(
          publishedFileAddress(reader.root, publishedPath),
          format,
          signal,
        );
        if (
          format.kind === "status" &&
          read.outcome === "read" &&
          read.serverTime !== undefined
        ) {
          reader.serverClock = serverClockAfter(reader.serverClock, {
            ...read.serverTime,
            askedAtMs,
            answeredAtMs: Date.now(),
          });
        }
        return read;
      },
    };
  }

  function stop() {
    const stopped = run;
    run = undefined;
    if (stopped === undefined) return;
    clearTimeout(stopped.timer);
    clearTimeout(stopped.edgeTimer);
    stopped.inHand?.abort();
  }

  /**
   * The longest a browser waits on one timer, about 24.8 days; a later edge
   * is waited for in steps.
   */
  const LONGEST_TIMER_MS = 2 ** 31 - 1;

  /**
   * Waits for the mission to enter or leave its live window, and then shows
   * the files held again, so that the stream's link appears and goes at the
   * window's edges rather than at the next read, and sets the next read by
   * the new cadence.
   */
  function watchLiveWindowEdge(watched: Run, files: MissionFiles) {
    clearTimeout(watched.edgeTimer);
    watched.edgeTimer = undefined;
    const presentMs = presentFor(watched);
    const edgeMs = nextLiveWindowEdgeMs(files, presentMs);
    if (edgeMs === undefined) return;
    watched.edgeTimer = setTimeout(
      () => {
        const { held } = watched;
        if (run !== watched || held === undefined) return;
        const now = current();
        show(watched, held, now.phase === "loaded" ? now.tell : undefined);
        if (!watched.due && watched.inHand === undefined) {
          clearTimeout(watched.timer);
          readAgainLater(watched);
        }
      },
      Math.min(Math.max(edgeMs - presentMs, 0), LONGEST_TIMER_MS),
    );
  }

  /**
   * Shows the files held, replacing only what differs from what is shown,
   * and watches for the next edge of the live window.
   */
  function show(shown: Run, files: MissionFiles, tell: HeldFilesNotice) {
    watchLiveWindowEdge(shown, files);
    const before = current();
    const loaded = before.phase === "loaded" ? before : undefined;
    const made = missionFromFiles(files);
    const view =
      loaded !== undefined && equalByValue(loaded.view, made)
        ? loaded.view
        : made;
    const madeNotes = missionNotes(files, presentFor(shown));
    const notes =
      loaded !== undefined && equalByValue(loaded.notes, madeNotes)
        ? loaded.notes
        : madeNotes;
    if (
      loaded?.view === view &&
      loaded.notes === notes &&
      loaded.tell === tell
    ) {
      return;
    }
    state = { phase: "loaded", view, notes, tell };
    if (loaded?.view.show !== view.show) settle();
  }

  function afterLoading(loading: Run, outcome: LoadOutcome) {
    const asked = loading.asked;
    loading.asked = false;
    if (outcome.outcome === "loaded") {
      loading.held = outcome.files;
      loading.keptInARow = 0;
      loading.failuresInARow = 0;
      show(
        loading,
        outcome.files,
        heldFilesNotice(outcome.files, undefined, undefined),
      );
      return;
    }
    loading.failuresInARow += 1;
    // Only a newer copy of the site can read files newer than this one.
    if (outcome.problem.kind === "newer-version") loading.stopped = true;
    const before = current();
    if (
      before.phase === "failed" &&
      equalByValue(before.problem, outcome.problem)
    ) {
      // The same problem: say so only to a viewer who asked.
      if (asked) state = { ...before, trying: false, tried: true };
      return;
    }
    state = {
      phase: "failed",
      problem: outcome.problem,
      trying: false,
      tried: false,
    };
    settle();
  }

  function afterRefreshing(
    refreshed: Run,
    held: MissionFiles,
    outcome: RefreshOutcome,
  ) {
    const before = current();
    const told = before.phase === "loaded" ? before.tell : undefined;
    switch (outcome.outcome) {
      case "unchanged":
        refreshed.keptInARow = 0;
        refreshed.failuresInARow = 0;
        show(refreshed, held, heldFilesNotice(held, undefined, told));
        return;
      case "changed":
        refreshed.held = outcome.files;
        refreshed.keptInARow = 0;
        refreshed.failuresInARow = 0;
        show(
          refreshed,
          outcome.files,
          heldFilesNotice(outcome.files, undefined, told),
        );
        return;
      case "kept":
        refreshed.keptInARow += 1;
        refreshed.failuresInARow += 1;
        if (outcome.why === "newer-version") refreshed.stopped = true;
        show(
          refreshed,
          held,
          heldFilesNotice(
            held,
            { why: outcome.why, inARow: refreshed.keptInARow },
            told,
          ),
        );
        return;
    }
  }

  /**
   * Reads now: loads the mission, or reads the files held again. With a
   * read already in hand, nothing is done, unless `anew`: then that read
   * is given up, and what it brings back is ignored.
   */
  async function read(reader: Run, anew = false): Promise<void> {
    if (reader.stopped) return;
    if (reader.inHand !== undefined) {
      if (!anew) return;
      reader.inHand.abort();
    }
    const attempt = new AbortController();
    reader.inHand = attempt;
    reader.due = false;
    clearTimeout(reader.timer);
    const area = areaFor(reader, attempt.signal);
    // Whether this read is still the one that counts: neither given up for
    // another, nor for another mission.
    const counts = () => run === reader && reader.inHand === attempt;
    const present = () => latestServerPresentMs(reader.serverClock, Date.now());
    try {
      const { held } = reader;
      if (held === undefined) {
        const outcome = await loadMission(area, reader.missionId, present);
        if (counts()) afterLoading(reader, outcome);
      } else {
        const outcome = await refreshMission(area, held, present);
        if (counts()) afterRefreshing(reader, held, outcome);
      }
    } catch (cause) {
      // A read given up rejects, and no longer counts.
      if (!counts()) return;
      // Anything else is a fault in the page, not in the files. A mission
      // on show stays; one still loading must not be left "loading".
      console.error("The mission's files could not be put together.", cause);
      if (reader.held === undefined) {
        afterLoading(reader, {
          outcome: "failed",
          problem: { kind: "inconsistent" },
        });
      }
    } finally {
      if (reader.inHand === attempt) reader.inHand = undefined;
    }
    if (run === reader && reader.inHand === undefined) readAgainLater(reader);
  }

  function readAgainLater(reader: Run) {
    if (reader.stopped) return;
    const usualMs =
      reader.held === undefined
        ? POLL_INTERVAL_MS.otherwise
        : pollIntervalMs(reader.held, presentFor(reader));
    reader.timer = setTimeout(
      () => {
        if (run !== reader) return;
        if (mayRead()) void read(reader);
        else reader.due = true;
      },
      waitBeforeReadingMs(usualMs, reader.failuresInARow, Math.random()),
    );
  }

  /** The page is seen again, or the connection is back. */
  function resume(event: Event) {
    const waiting = run;
    if (waiting === undefined || !mayRead()) return;
    // A connection that returns is the moment to read again at once,
    // whatever was in hand while it was away.
    if (event.type === "online") void read(waiting, true);
    else if (waiting.due) void read(waiting);
  }

  function listen() {
    if (listening) return;
    listening = true;
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
  }

  return {
    get state() {
      return state;
    },
    get settled() {
      return settled;
    },
    open(missionId) {
      if (missionId === undefined) {
        if (run === undefined && current().phase === "no-mission") return;
        stop();
        state = { phase: "no-mission" };
        settle();
        return;
      }
      if (run?.missionId === missionId) return;
      stop();
      listen();
      run = start(missionId);
      state = { phase: "loading" };
      void read(run);
    },
    retry() {
      const now = current();
      if (run === undefined || now.phase !== "failed") return;
      run.asked = true;
      state = { ...now, trying: true, tried: false };
      void read(run, true);
    },
    presentMs() {
      return presentFor(run);
    },
    serverPresent() {
      const clock = run?.serverClock;
      const nowMs = Date.now();
      const latestMs = latestServerPresentMs(clock, nowMs);
      return latestMs === undefined
        ? undefined
        : { presentMs: presentShownMs(clock, nowMs), latestMs };
    },
    close() {
      stop();
      if (!listening) return;
      listening = false;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    },
  };
}
