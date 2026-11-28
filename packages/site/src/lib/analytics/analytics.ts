/**
 * Analytics, once a visitor allows them (docs/spec/site.md, "Analytics and
 * privacy"): PostHog, loaded only then, and sent only what the site names.
 *
 * - Only on the site's own origin. A page served from anywhere else, such
 *   as a fork's copy of the build, is as a build without a key: nothing is
 *   asked, and nothing starts, whatever answer that browser keeps.
 * - Nothing before an answer. posthog-js is a chunk of its own, imported
 *   when analytics start and never before, so a visitor who has not allowed
 *   them, or who never answers, asks PostHog for nothing and keeps nothing
 *   of its in the browser.
 * - Three things are sent, and nothing else: a page view, for the page on
 *   which analytics start and for each move within the site after it;
 *   `mission opened`, with the mission's id; and `replay control used`,
 *   with which control. `site_environment` goes with each where the build
 *   names one, and posthog-js's standard properties go with each, as it
 *   gives them.
 * - The bundle is posthog-js's slim one with no external scripts: it holds
 *   none of autocapture, heatmaps, session recording, web vitals, surveys or
 *   exception capture, and it loads no script from PostHog. The options say
 *   the same, so that a change of bundle cannot turn any of them on, and they
 *   stop the requests for feature flags and remote configuration, which
 *   would let the project's settings switch features on.
 * - Off again, PostHog's own opt-out is called, so that nothing more is
 *   captured, and what PostHog kept in the browser is removed.
 */
// The slim bundle declares its own types, which the full one's do not match.
import type {
  PostHog,
  PostHogConfig,
} from "posthog-js/dist/module.slim.no-external.js";

/** What the site sends, with each one's properties. */
export interface AnalyticsEvents {
  "mission opened": { mission_id: string };
  "replay control used": { control: ReplayControlName };
}

/** The replay controls, by the names `replay control used` gives them. */
export type ReplayControlName =
  | "timeline"
  | "timeline-scale"
  | "previous-event"
  | "next-event"
  | "play"
  | "pause"
  | "speed"
  | "go-live";

/** The part of posthog-js the site uses. */
export type PostHogClient = Pick<
  PostHog,
  | "init"
  | "capture"
  | "register"
  | "opt_in_capturing"
  | "opt_out_capturing"
  | "reset"
>;

export interface Analytics {
  /**
   * Whether analytics may start on this page: the build has a key, and the
   * page is served from the site's own origin. In the browser only.
   */
  allowedHere(): boolean;
  /**
   * Loads PostHog, if it is not loaded, and sends a page view for this page;
   * nothing where analytics are not allowed here.
   */
  start(): void;
  /** Stops sending, and removes what PostHog kept in the browser. */
  stop(): void;
  /** A move within the site, to the page now on show. */
  pageView(): void;
  send<Name extends keyof AnalyticsEvents>(
    name: Name,
    properties: AnalyticsEvents[Name],
  ): void;
}

export interface AnalyticsSettings {
  /** The project API key; "" for a build without analytics. */
  key: string;
  /** Where events are sent, an https origin. */
  host: string;
  /** "staging" or "production", or "" for none. */
  environment: string;
  /** The origin the site is served from; "" for a build without analytics. */
  siteOrigin: string;
  /** Imports posthog-js. */
  load: () => Promise<PostHogClient>;
}

/**
 * The options posthog-js is started with. Each one that is not about where
 * or how events are kept switches something off.
 */
export function posthogOptions(host: string): Partial<PostHogConfig> {
  return {
    api_host: host,
    // Only what the site sends: no page views of PostHog's own, no page
    // leaves, no clicks, rage clicks or dead clicks, no heatmaps, no
    // exceptions, no web vitals or network timing, no recording.
    capture_pageview: false,
    capture_pageleave: false,
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_session_recording: true,
    // No surveys, product tours, chat or experiments, and no script loaded
    // from PostHog for any of them, or for its toolbar.
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_toolbar_metrics: true,
    // No request for feature flags or remote configuration: the site uses
    // none, and remote configuration is how the project's settings would
    // switch on what the lines above switch off.
    advanced_disable_flags: true,
    // Anonymous: no person profiles, and `identify` is never called.
    person_profiles: "never",
    // posthog-js's own properties are left as they are: the page and the
    // one before it, how far it was scrolled and how long it was open, the
    // browser, system, device and screen, language and time zone, and where
    // the visitor came from, campaign tags and search words included.
    // Only the page an event belongs to is the one on show when the site
    // sent it (`here`), not when PostHog had loaded.
    before_send: (event) => {
      const { [TITLE_AT_SEND]: title, ...properties } = event.properties;
      event.properties = properties;
      if (typeof title === "string" && event.event === "$pageview") {
        event.properties.title = title;
      }
      return event;
    },
    // Kept in local storage alone, with no cookie, and nothing kept, nor
    // captured, until `opt_in_capturing` in `start`; after `opt_out_capturing`
    // its own storage is removed, and a visitor whose consent item is gone is
    // opted out, not in.
    persistence: "localStorage",
    cross_subdomain_cookie: false,
    opt_out_capturing_by_default: true,
    opt_out_persistence_by_default: true,
    opt_out_capturing_persistence_type: "localStorage",
  };
}

/** Carries a page view's title from `here` to `before_send`; never sent. */
const TITLE_AT_SEND = "olt_title_at_send";

/**
 * The page on show, for an event sent now and delivered once PostHog has
 * loaded, in the properties posthog-js would give it.
 */
function here(): Record<string, string> {
  return {
    $current_url: location.href,
    $host: location.host,
    $pathname: location.pathname,
  };
}

/** Whether a storage item is one of PostHog's: `ph_…` or `__ph_…`. */
export function isPosthogItem(key: string): boolean {
  return key.startsWith("ph_") || key.startsWith("__ph_");
}

/** Removes PostHog's items from local and session storage. */
export function removePosthogItems(): void {
  for (const storage of [localStorageOrNone(), sessionStorageOrNone()]) {
    if (storage === undefined) continue;
    try {
      const keys = Array.from({ length: storage.length }, (_, index) =>
        storage.key(index),
      );
      for (const key of keys) {
        if (key !== null && isPosthogItem(key)) storage.removeItem(key);
      }
    } catch {
      // Storage refused: PostHog could keep nothing there either.
    }
  }
}

function localStorageOrNone(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

function sessionStorageOrNone(): Storage | undefined {
  try {
    return sessionStorage;
  } catch {
    return undefined;
  }
}

export function createAnalytics(settings: AnalyticsSettings): Analytics {
  const { key, host, environment, siteOrigin, load } = settings;
  let on = false;

  const allowedHere = () =>
    key !== "" && siteOrigin !== "" && location.origin === siteOrigin;
  let client: Promise<PostHogClient | undefined> | undefined;

  const loaded = () => {
    client ??= load().then(
      (posthog) => {
        posthog.init(key, posthogOptions(host));
        return posthog;
      },
      () => {
        // Not loaded, as when the network failed: tried again next time.
        client = undefined;
        return undefined;
      },
    );
    return client;
  };

  /** Acts once PostHog is loaded, if analytics are still on by then. */
  const whenOn = (act: (posthog: PostHogClient) => void) => {
    if (!on) return;
    void loaded().then((posthog) => {
      if (on && posthog !== undefined) act(posthog);
    });
  };

  return {
    allowedHere,
    start() {
      if (on || !allowedHere()) return;
      on = true;
      const page = { ...here(), [TITLE_AT_SEND]: document.title };
      whenOn((posthog) => {
        posthog.opt_in_capturing({ captureEventName: false });
        if (environment !== "") {
          posthog.register({ site_environment: environment });
        }
        posthog.capture("$pageview", page);
      });
    },
    stop() {
      if (!on) {
        removePosthogItems();
        return;
      }
      on = false;
      void loaded().then((posthog) => {
        // Turned on again meanwhile: start has opted in once more.
        if (on) return;
        posthog?.opt_out_capturing();
        // New ids, the device's too, so that nothing before and after links.
        posthog?.reset(true);
        removePosthogItems();
      });
    },
    pageView() {
      if (!on) return;
      const page = { ...here(), [TITLE_AT_SEND]: document.title };
      whenOn((posthog) => {
        posthog.capture("$pageview", page);
      });
    },
    send(name, properties) {
      if (!on) return;
      const event = { ...here(), ...properties };
      whenOn((posthog) => {
        posthog.capture(name, event);
      });
    },
  };
}
