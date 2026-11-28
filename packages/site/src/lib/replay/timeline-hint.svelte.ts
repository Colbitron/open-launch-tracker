/**
 * The hint for the timeline: a note above the replay controls that says
 * what a pointer does with the timeline, shown the first time a viewer
 * sees a mission on the site (TimelineHint.svelte draws it).
 *
 * It is once for each viewer, not for each mission or each tab, so the
 * browser remembers that it has been shown, and remembers it at the moment
 * it is shown: a viewer who leaves the first mission without closing the
 * note does not meet it again on the next. While it is in the page it
 * stays until the viewer closes it or uses the timeline.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:timeline-hint", whose value is the word "shown". It
 * is written when the hint is first shown, stays on the viewer's device, is
 * sent nowhere and says nothing about who they are. It is a setting, not
 * analytics, so it needs no consent.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * hint is shown once each time the site is opened, and nothing else
 * changes.
 */

const STORAGE_KEY = "open-launch-tracker:timeline-hint";

/**
 * Whether the hint has been shown since the page was loaded: what a
 * browser that refuses storage has to go by, so that a second mission
 * opened without leaving the site does not show it again.
 */
let shownSinceLoad = false;

/**
 * Whether the browser remembers that the hint has been shown. False when
 * nothing is stored and when the browser refuses its storage.
 */
export function timelineHintWasShown(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Remembers that the hint has been shown, where the browser allows it. */
export function rememberTimelineHintShown(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "shown");
  } catch {
    // No storage: it is shown again the next time the site is opened.
  }
}

export interface TimelineHint {
  /** Whether the hint is in the page now. */
  readonly shown: boolean;
  /** Takes the hint out of the page: the viewer closed it, or used the timeline. */
  close(): void;
}

/**
 * The hint, for the replay controls. Call it while the component
 * initializes. The hint is not shown until `ready` says the timeline can
 * be used and is laid out, and the page is in front of the viewer, and
 * then only if the browser does not remember it; the read is in an
 * effect, so a prerendered page and the browser's first render agree,
 * with no hint in either.
 *
 * A page opened in a background tab waits until the tab comes forward,
 * so that the hint is not spent before anyone could see it.
 */
export function createTimelineHint(ready: () => boolean): TimelineHint {
  let state = $state<"waiting" | "shown" | "closed">("waiting");
  let visible = $state(false);

  $effect(() => {
    const look = () => {
      visible = document.visibilityState === "visible";
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
    };
  });

  $effect(() => {
    if (state !== "waiting" || !visible || !ready()) return;
    if (shownSinceLoad || timelineHintWasShown()) {
      state = "closed";
      return;
    }
    shownSinceLoad = true;
    rememberTimelineHintShown();
    state = "shown";
  });

  return {
    get shown() {
      return state === "shown";
    },
    close() {
      if (state === "shown") state = "closed";
    },
  };
}
