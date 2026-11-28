// Every item the site keeps in the browser's storage, for the privacy page,
// which lists them by these names. stored-keys.test.ts fails if the site's
// code names a key this list does not, or this list one the code does not,
// so that the page cannot fall behind a new choice. A key is the site's own
// name and is never translated; what it holds is a message.

/**
 * Kept in local storage until the viewer clears the site's data. Each is
 * written when the viewer makes a choice, but the timeline's hint, written
 * when it is first shown, which the page says of the last: keep it last.
 */
export const LOCAL_KEYS = [
  { key: "open-launch-tracker:units", holds: "privacy.kept.holds.units" },
  {
    key: "open-launch-tracker:night-imagery",
    holds: "privacy.kept.holds.nightImagery",
  },
  {
    key: "open-launch-tracker:data-saver",
    holds: "privacy.kept.holds.dataSaver",
  },
  {
    key: "open-launch-tracker:vehicle-markers",
    holds: "privacy.kept.holds.vehicleMarkers",
  },
  {
    key: "open-launch-tracker:vehicle-models",
    holds: "privacy.kept.holds.vehicleModels",
  },
  {
    key: "open-launch-tracker:vehicle-model-size",
    holds: "privacy.kept.holds.vehicleModelSize",
  },
  {
    key: "open-launch-tracker:vehicle-lighting",
    holds: "privacy.kept.holds.vehicleLighting",
  },
  {
    key: "open-launch-tracker:timeline-scale",
    holds: "privacy.kept.holds.timelineScale",
  },
  {
    key: "open-launch-tracker:timeline-hint",
    holds: "privacy.kept.holds.timelineHint",
  },
] as const;

/**
 * Kept in local storage, in a build with analytics alone: the visitor's
 * answer about them, written when they answer
 * (src/lib/analytics/analytics-choice.svelte.ts).
 */
export const ANALYTICS_KEY = "open-launch-tracker:analytics";

/**
 * Written and taken away at once when the settings open (Settings.svelte),
 * and, in a build with analytics, when a page is first opened, to learn
 * whether an answer about them could be kept.
 */
export const PROBE_KEY = "open-launch-tracker:storage-probe";

/** Kept in session storage, for the tab only (src/lib/mission/place-left.ts). */
export const SESSION_KEY = "open-launch-tracker:places-left";
