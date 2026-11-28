import { afterEach, expect, test, vi } from "vitest";
import {
  createAnalytics,
  type PostHogClient,
} from "#lib/analytics/analytics.js";
import {
  createAnalyticsChoice,
  privacySwitch,
} from "#lib/analytics/analytics-choice.svelte.js";
import { readPosthogKey } from "#lib/analytics/settings.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A storage that keeps items in a map, as localStorage does. */
function storage(items: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(items));
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
    clear: () => {
      map.clear();
    },
  };
}

/** posthog-js as the site uses it, recording each call. */
function fakePosthog() {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const client = {
    init: record("init"),
    capture: record("capture"),
    register: record("register"),
    opt_in_capturing: record("opt_in_capturing"),
    opt_out_capturing: record("opt_out_capturing"),
    reset: record("reset"),
  } as unknown as PostHogClient;
  return { client, calls, names: () => calls.map(([name]) => name) };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The page on show, as the browser has it. */
function showPage(href: string, title: string) {
  vi.stubGlobal("location", new URL(href));
  vi.stubGlobal("document", { title });
}

test("nothing of PostHog's is loaded or sent before analytics start, nor after they stop", async () => {
  const posthog = fakePosthog();
  const load = vi.fn(() => Promise.resolve(posthog.client));
  const analytics = createAnalytics({
    key: "phc_test",
    host: "https://us.i.posthog.com",
    environment: "staging",
    siteOrigin: "https://www.example.org",
    load,
  });

  showPage("https://www.example.org/mission/?id=crs33&utm_source=x", "CRS-33");
  // Before an answer, or after "Don't allow": nothing is imported.
  analytics.pageView();
  analytics.send("mission opened", { mission_id: "crs33" });
  analytics.stop();
  await settled();
  expect(load).not.toHaveBeenCalled();

  analytics.start();
  analytics.send("mission opened", { mission_id: "crs33" });
  // A move before PostHog has loaded: each event keeps its own page.
  showPage("https://www.example.org/about/", "About");
  analytics.pageView();
  await settled();
  expect(load).toHaveBeenCalledTimes(1);
  const mission = {
    $current_url: "https://www.example.org/mission/?id=crs33&utm_source=x",
    $host: "www.example.org",
    $pathname: "/mission/",
  };
  expect(posthog.calls).toEqual([
    ["init", "phc_test", expect.objectContaining({ autocapture: false })],
    ["opt_in_capturing", { captureEventName: false }],
    ["register", { site_environment: "staging" }],
    ["capture", "$pageview", { ...mission, olt_title_at_send: "CRS-33" }],
    ["capture", "mission opened", { ...mission, mission_id: "crs33" }],
    [
      "capture",
      "$pageview",
      {
        $current_url: "https://www.example.org/about/",
        $host: "www.example.org",
        $pathname: "/about/",
        olt_title_at_send: "About",
      },
    ],
  ]);

  // Switched off: opted out and forgotten, and nothing more is sent.
  vi.stubGlobal(
    "localStorage",
    storage({
      ph_phc_test_posthog: "{}",
      __ph_opt_in_out_phc_test: "0",
      "open-launch-tracker:analytics": "off",
    }),
  );
  vi.stubGlobal("sessionStorage", storage({ ph_phc_test_window_id: "1" }));
  analytics.stop();
  analytics.pageView();
  analytics.send("replay control used", { control: "play" });
  await settled();
  expect(posthog.calls.slice(6)).toEqual([
    ["opt_out_capturing"],
    // New ids, the device's too.
    ["reset", true],
  ]);
  expect(localStorage.length).toBe(1);
  expect(localStorage.getItem("open-launch-tracker:analytics")).toBe("off");
  expect(sessionStorage.length).toBe(0);
});

test("the options switch off everything but the events the site sends", async () => {
  showPage("https://www.example.org/", "Missions");
  const posthog = fakePosthog();
  createAnalytics({
    key: "phc_test",
    host: "https://us.i.posthog.com",
    environment: "",
    siteOrigin: "https://www.example.org",
    load: () => Promise.resolve(posthog.client),
  }).start();
  await settled();
  const [, , options] = posthog.calls[0] ?? [];
  expect(options).toMatchObject({
    api_host: "https://us.i.posthog.com",
    capture_pageview: false,
    capture_pageleave: false,
    autocapture: false,
    capture_heatmaps: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    person_profiles: "never",
    opt_out_capturing_by_default: true,
  });
  // No environment named, none registered.
  expect(posthog.names()).not.toContain("register");
});

/** A window whose storage events a test can send, as another tab would. */
function windowWithStorageEvents() {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  return (key: string) => {
    target.dispatchEvent(Object.assign(new Event("storage"), { key }));
  };
}

// What the root layout's effect runs, once and untracked, is `mount`; the
// test runs it as the effect would.
test("the choice follows the visitor's answer in every state of storage, and across tabs", () => {
  const analytics = {
    allowedHere: () => true,
    start: vi.fn(),
    stop: vi.fn(),
    pageView: vi.fn(),
    send: vi.fn(),
  };
  const refuse = () => {
    throw new DOMException("refused", "SecurityError");
  };
  const otherTab = windowWithStorageEvents();

  // Storage refused altogether: nothing asked, the switch still works.
  vi.stubGlobal("localStorage", {
    getItem: refuse,
    setItem: refuse,
    removeItem: refuse,
  });
  const refused = createAnalyticsChoice(analytics, true);
  const unmountRefused = refused.mount();
  expect(refused.kept).toBe(false);
  expect(refused.answer).toBeUndefined();
  refused.choose("on");
  expect(refused.answer).toBe("on");
  expect(analytics.start).toHaveBeenCalledTimes(1);
  refused.choose("off");
  expect(refused.answer).toBe("off");
  expect(privacySwitch(refused)).toEqual({
    value: "off",
    says: "privacy.analytics.stateOffNow",
  });
  unmountRefused();

  // "on" kept, and writes refused: off stays off, and "on" is taken away so
  // that it cannot come back on the next load.
  vi.clearAllMocks();
  const kept = storage({ "open-launch-tracker:analytics": "on" });
  vi.stubGlobal(
    "localStorage",
    Object.assign(Object.create(kept) as Storage, { setItem: refuse }),
  );
  const onBefore = createAnalyticsChoice(analytics, true);
  const unmount = onBefore.mount();
  expect(analytics.start).toHaveBeenCalledTimes(1);
  expect(privacySwitch(onBefore).value).toBe("on");
  onBefore.choose("off");
  expect(onBefore.answer).toBe("off");
  expect(analytics.stop).toHaveBeenCalledTimes(1);
  expect(analytics.start).toHaveBeenCalledTimes(1);
  expect(kept.getItem("open-launch-tracker:analytics")).toBeNull();

  // Another tab switches on, then off: this one follows.
  kept.setItem("open-launch-tracker:analytics", "on");
  otherTab("open-launch-tracker:analytics");
  expect(onBefore.answer).toBe("on");
  expect(analytics.start).toHaveBeenCalledTimes(2);
  kept.setItem("open-launch-tracker:analytics", "off");
  otherTab("open-launch-tracker:analytics");
  expect(onBefore.answer).toBe("off");
  expect(analytics.stop).toHaveBeenCalledTimes(2);
  otherTab("open-launch-tracker:units");
  expect(analytics.stop).toHaveBeenCalledTimes(2);
  unmount();

  // No answer kept: anything PostHog left is cleared on load.
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", storage());
  createAnalyticsChoice(analytics, true).mount();
  expect(analytics.stop).toHaveBeenCalledTimes(1);
  expect(analytics.start).not.toHaveBeenCalled();

  // A build without analytics keeps nothing and starts nothing.
  createAnalyticsChoice(analytics, false).choose("on");
  expect(localStorage.length).toBe(0);
  expect(analytics.start).not.toHaveBeenCalled();
});

test("analytics are offered on the site's own origin alone, whatever answer the browser keeps", async () => {
  const servedFrom = async (href: string) => {
    showPage(href, "Missions");
    vi.stubGlobal(
      "localStorage",
      storage({ "open-launch-tracker:analytics": "on" }),
    );
    vi.stubGlobal("sessionStorage", storage());
    windowWithStorageEvents();
    const load = vi.fn(() => Promise.resolve(fakePosthog().client));
    const choice = createAnalyticsChoice(
      createAnalytics({
        key: "phc_test",
        host: "https://us.i.posthog.com",
        environment: "production",
        siteOrigin: "https://www.example.org",
        load,
      }),
      true,
    );
    choice.mount();
    await settled();
    return { choice, load };
  };

  const own = await servedFrom("https://www.example.org/");
  expect(own.choice.offered).toBe(true);
  expect(own.load).toHaveBeenCalledTimes(1);

  // The same build served by a fork, or on localhost: not offered, so
  // nothing is asked, and the "on" kept there loads nothing.
  for (const elsewhere of [
    "https://launches.example.net/",
    "http://localhost:4173/",
  ]) {
    const { choice, load } = await servedFrom(elsewhere);
    expect(choice.offered).toBe(false);
    expect(choice.read).toBe(false);
    choice.choose("on");
    await settled();
    expect(load).not.toHaveBeenCalled();
  }
});

test("only a project key may be built into the site", () => {
  expect(readPosthogKey(undefined)).toBe("");
  expect(readPosthogKey(" phc_abc123 ")).toBe("phc_abc123");
  // A personal API key reads and changes the project: never in a page.
  expect(() => readPosthogKey("phx_secret")).toThrow(/POSTHOG_KEY/);
});
