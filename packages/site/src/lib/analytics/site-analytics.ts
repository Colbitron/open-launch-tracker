// The site's analytics, as this build's settings make them (src/env.ts):
// none without a key and the site's origin, and none on a page served from
// any other origin (analytics.ts). posthog-js is imported here alone, and only when
// analytics start, so it is a chunk of its own that no page loads before a
// visitor allows analytics (analytics.ts).
import {
  POSTHOG_ENVIRONMENT,
  POSTHOG_HOST,
  POSTHOG_KEY,
  SITE_ORIGIN,
} from "$app/env/public";
import { createAnalytics } from "#lib/analytics/analytics.js";

/**
 * Whether this build has analytics, and so asks about them where the page
 * is served from the site's origin (analytics-choice.svelte.ts).
 */
export const analyticsOffered = POSTHOG_KEY !== "" && SITE_ORIGIN !== "";

/** Where this build sends analytics, by host name alone, for the privacy page. */
export const analyticsHost = new URL(POSTHOG_HOST).host;

export const siteAnalytics = createAnalytics({
  key: POSTHOG_KEY,
  host: POSTHOG_HOST,
  environment: POSTHOG_ENVIRONMENT,
  siteOrigin: SITE_ORIGIN,
  load: () =>
    import("posthog-js/dist/module.slim.no-external.js").then(
      (module) => module.posthog,
    ),
});
