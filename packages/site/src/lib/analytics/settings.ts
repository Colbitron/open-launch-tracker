/**
 * The analytics settings, each fixed when the site is built (src/env.ts),
 * and how each is read. A build with no key has no analytics: no question
 * is asked, and the privacy page says that nothing is collected.
 *
 *     POSTHOG_KEY           the PostHog project's API key, such as phc_…;
 *                           unset, no analytics
 *     POSTHOG_HOST          where events are sent; unset, PostHog's US
 *                           Cloud, https://us.i.posthog.com
 *     POSTHOG_ENVIRONMENT   "staging" or "production", sent with every
 *                           event as `site_environment`, so that staging's
 *                           events can be told apart; unset, nothing
 *     SITE_ORIGIN           the origin the site is served from, such as
 *                           https://www.openlaunchtracker.org; analytics
 *                           start only on a page served from it, so that
 *                           a copy of the build served anywhere else, as
 *                           by a fork, sends nothing; unset, no analytics
 *
 * The key is public by design: PostHog's project API key can only send
 * events, and it is in every page that loads PostHog.
 */

/** PostHog's US Cloud, where events are sent unless the build says otherwise. */
export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/** The environments a build may name, for the `site_environment` property. */
export const SITE_ENVIRONMENTS = ["staging", "production"] as const;

const PROJECT_KEY = /^phc_[A-Za-z0-9_-]+$/;

/**
 * The project key, or "" for a build without analytics.
 *
 * @throws {Error} naming the setting, for a value that is not a PostHog
 *   project key, such as a personal API key (phx_…), which must never be
 *   built into a page.
 */
export function readPosthogKey(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (text === "" || PROJECT_KEY.test(text)) return text;
  throw new Error(
    `POSTHOG_KEY must be a PostHog project API key, starting phc_, or unset for no analytics: "${text}"`,
  );
}

/**
 * The host's origin, such as https://us.i.posthog.com, with no path.
 *
 * @throws {Error} naming the setting, for anything but an https origin.
 */
export function readPosthogHost(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (text === "") return DEFAULT_POSTHOG_HOST;
  let address: URL | undefined;
  try {
    address = new URL(text);
  } catch {
    address = undefined;
  }
  if (
    address?.protocol !== "https:" ||
    address.origin !== text.replace(/\/$/, "")
  ) {
    throw new Error(
      `POSTHOG_HOST must be an https origin with no path, such as ${DEFAULT_POSTHOG_HOST}: "${text}"`,
    );
  }
  return address.origin;
}

/**
 * "staging", "production", or "" when the build names none.
 *
 * @throws {Error} naming the setting, for any other value.
 */
export function readPosthogEnvironment(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (text === "" || (SITE_ENVIRONMENTS as readonly string[]).includes(text)) {
    return text;
  }
  throw new Error(
    `POSTHOG_ENVIRONMENT must be ${SITE_ENVIRONMENTS.join(" or ")}, or unset: "${text}"`,
  );
}

/**
 * The site's own origin, such as https://www.openlaunchtracker.org, or ""
 * for a build without analytics.
 *
 * @throws {Error} naming the setting, for anything but an http or https
 *   origin with no path.
 */
export function readSiteOrigin(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (text === "") return "";
  let address: URL | undefined;
  try {
    address = new URL(text);
  } catch {
    address = undefined;
  }
  if (
    (address?.protocol !== "https:" && address?.protocol !== "http:") ||
    address.origin !== text.replace(/\/$/, "")
  ) {
    throw new Error(
      `SITE_ORIGIN must be an origin with no path, such as https://www.openlaunchtracker.org, or unset for no analytics: "${text}"`,
    );
  }
  return address.origin;
}
