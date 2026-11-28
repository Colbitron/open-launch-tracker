/**
 * The visitor's answer about analytics (docs/spec/site.md, "Analytics and
 * privacy"): asked on the first visit by the question over every page but
 * the privacy page (AnalyticsQuestion.svelte), and changed at any time with
 * the privacy page's switch.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:analytics", whose value is "on" or "off", written
 * when the visitor answers. It is read once the root layout is mounted,
 * never while prerendering. While it is "on", analytics are started on
 * every page load (analytics.ts); until then nothing of PostHog's is
 * loaded.
 *
 * On a page served from anywhere but the site's own origin, as a fork's
 * copy of the build, the choice is as a build without analytics: once
 * mounted it is not offered, nothing is asked, and a stored "on" starts
 * nothing. The prerendered pages are the site's own, as they are served
 * from its origin.
 *
 * Where the browser refuses storage, nothing is asked, since an answer
 * could not be kept and the question would come back on every page load,
 * and nothing is collected; the privacy page's switch still works for the
 * visit.
 */
import { createContext, untrack } from "svelte";
import type { Analytics } from "#lib/analytics/analytics.js";
import { PROBE_KEY } from "#lib/site/stored-keys.js";

const STORAGE_KEY = "open-launch-tracker:analytics";

export type AnalyticsAnswer = "on" | "off";

export interface AnalyticsChoice {
  /**
   * Whether analytics are offered: the build has them (without a key, it
   * has none), and, once mounted, the page is served from the site's own
   * origin.
   */
  readonly offered: boolean;
  /** Whether the browser's storage has been read, once the layout is mounted. */
  readonly read: boolean;
  /** The visitor's answer, or undefined while they have given none. */
  readonly answer: AnalyticsAnswer | undefined;
  /** Whether the browser keeps the answer; false where storage is refused. */
  readonly kept: boolean;
  /** Whether analytics were on in this visit and have been switched off. */
  readonly switchedOff: boolean;
  /** Takes the visitor's answer: keeps it, and starts or stops analytics. */
  choose(answer: AnalyticsAnswer): void;
}

/**
 * What the privacy page's switch shows for a choice, and the sentence under
 * it: "Off" until the visitor has said "on", since nothing is collected
 * until then.
 */
export function privacySwitch(
  choice: Pick<AnalyticsChoice, "answer" | "switchedOff">,
): {
  value: AnalyticsAnswer;
  says:
    | "privacy.analytics.stateOn"
    | "privacy.analytics.stateOff"
    | "privacy.analytics.stateOffNow";
} {
  if (choice.answer === "on") {
    return { value: "on", says: "privacy.analytics.stateOn" };
  }
  return {
    value: "off",
    says: choice.switchedOff
      ? "privacy.analytics.stateOffNow"
      : "privacy.analytics.stateOff",
  };
}

/** The stored answer, or undefined: nothing stored, another value, or no storage. */
export function rememberedAnalyticsAnswer(): AnalyticsAnswer | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "on" || stored === "off" ? stored : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the browser keeps what the site writes. A read is not enough:
 * some browsers let a page read its storage and refuse every write.
 */
export function browserKeepsItems(): boolean {
  try {
    localStorage.setItem(PROBE_KEY, "1");
    localStorage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * The visitor's choice. Call it while a component initializes; the stored
 * answer is read once the component is mounted (`mount`, run untracked by
 * an effect, so that no later change of state runs it again).
 */
export function createAnalyticsChoice(
  analytics: Analytics,
  offered: boolean,
): AnalyticsChoice & {
  /** Reads the stored answer and follows it; returns what undoes it. */
  mount(): () => void;
} {
  let offeredHere = $state(offered);
  let read = $state(false);
  let answer = $state<AnalyticsAnswer>();
  let kept = $state(true);
  let switchedOff = $state(false);

  /** Starts or stops analytics as an answer says, and keeps it on show. */
  function follow(chosen: AnalyticsAnswer | undefined) {
    if (chosen === "off" && answer === "on") switchedOff = true;
    if (chosen === "on") switchedOff = false;
    answer = chosen;
    if (chosen === "on") analytics.start();
    // Off, or no answer: stopped, and anything PostHog kept removed, such
    // as items left by a switch made before PostHog had loaded.
    else analytics.stop();
  }

  function mount() {
    if (offered && !analytics.allowedHere()) offeredHere = false;
    if (!offeredHere) return () => undefined;
    kept = browserKeepsItems();
    follow(rememberedAnalyticsAnswer());
    read = true;
    // An answer given in another tab of this site: followed here too.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      follow(rememberedAnalyticsAnswer());
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }

  $effect(() => untrack(mount));

  return {
    get offered() {
      return offeredHere;
    },
    get read() {
      return read;
    },
    get answer() {
      return answer;
    },
    get kept() {
      return kept;
    },
    get switchedOff() {
      return switchedOff;
    },
    mount,
    choose(chosen) {
      if (!offeredHere) return;
      try {
        localStorage.setItem(STORAGE_KEY, chosen);
      } catch {
        // No storage: the answer lasts while the page does. An "on" kept
        // before must not come back on the next load.
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // Refused altogether: nothing was kept.
        }
      }
      follow(chosen);
    },
  };
}

const [getContext, setContext] = createContext<AnalyticsChoice>();

/** For the root layout: makes the visitor's choice readable below it. */
export function provideAnalyticsChoice(
  analytics: Analytics,
  offered: boolean,
): AnalyticsChoice {
  return setContext(createAnalyticsChoice(analytics, offered));
}

/** The visitor's choice. Call it while a component initializes. */
export function getAnalyticsChoice(): AnalyticsChoice {
  return getContext();
}
