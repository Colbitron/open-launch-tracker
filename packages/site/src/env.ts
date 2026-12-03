// The site's settings, each fixed when the site is built. SvelteKit reads
// this file, checks each value as the build starts, and makes them
// importable from `$app/env/public`.
import { defineEnvVars } from "@sveltejs/kit/env";
import {
  readPosthogEnvironment,
  readPosthogHost,
  readPosthogKey,
  readSiteOrigin,
} from "#lib/analytics/settings.js";
import { readPublishedFilesAddress } from "#lib/published/area.js";

export const variables = defineEnvVars({
  PUBLISHED_FILES_ADDRESS: {
    public: true,
    static: true,
    schema: readPublishedFilesAddress,
    description:
      'Where the published files are served: a path on the site\'s own origin, such as "/published/" (the default), or an https address. See src/lib/published/area.ts.',
  },
  POSTHOG_KEY: {
    public: true,
    static: true,
    schema: readPosthogKey,
    description:
      "The PostHog project API key (phc_…) that analytics, once a visitor allows them, are sent with; unset, the site has no analytics and asks nothing. See src/lib/analytics/settings.ts.",
  },
  POSTHOG_HOST: {
    public: true,
    static: true,
    schema: readPosthogHost,
    description:
      'Where analytics are sent: an https origin, "https://us.i.posthog.com" (PostHog\'s US Cloud) by default.',
  },
  POSTHOG_ENVIRONMENT: {
    public: true,
    static: true,
    schema: readPosthogEnvironment,
    description:
      'Sent with every analytics event as site_environment, "staging" or "production", so that staging\'s events can be told apart; unset, nothing.',
  },
  SITE_ORIGIN: {
    public: true,
    static: true,
    schema: readSiteOrigin,
    description:
      "The origin the site is served from, such as https://www.openlaunchtracker.org: analytics are offered only on a page served from it, so a copy of the build served elsewhere sends nothing; unset, no analytics. It also makes the full address of the preview image every page names for when a link to it is shared (src/routes/+layout.svelte). See src/lib/analytics/settings.ts.",
  },
});
