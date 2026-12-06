/**
 * The User-Agent sent on every request, to every source: "Rules for every
 * source" in docs/spec/data-sources.md asks for one that names the
 * project, and its address once the project has one.
 */

/** The project's name as a User-Agent product token. */
export const PROJECT_NAME = "OpenLaunchTracker";
/**
 * The version in the User-Agent. No package is published, so there is no
 * package version to take it from: it is changed by hand when what the
 * jobs request, or how often, changes, so that a source's operator can
 * tell one behavior from another.
 */
export const PROJECT_VERSION = "0.1";
/** The name and version alone, as sent where no address is wanted, such as to Resend. */
export const PRODUCT = `${PROJECT_NAME}/${PROJECT_VERSION}`;

/**
 * The project's public repository, where its issues are: the contact a
 * source that asks for one is sent where `PROJECT_URL` gives none
 * (src/horizons/fetch-settings.ts).
 */
export const PUBLIC_REPOSITORY_URL =
  "https://github.com/Colbitron/open-launch-tracker";

/**
 * Optional: the project's address, such as its website. When set, it is added to the User-Agent as " (+<address>)".
 */
export const PROJECT_URL = "PROJECT_URL";
const MAX_PROJECT_URL_LENGTH = 200;
// https, a host, an optional port with no leading zero, and a path:
// printable ASCII with no space, and no parenthesis or backslash, which
// would end or escape the comment.
const HTTPS_ADDRESS =
  /^https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::([1-9]\d{0,4}))?(?:\/[\x21-\x27\x2A-\x5B\x5D-\x7E]*)?$/;

/**
 * The User-Agent: the name and version, and the project's address when
 * `PROJECT_URL` holds a well-formed https address. A malformed one is
 * refused, with the reason, rather than sending a wrong address.
 */
export function projectUserAgent(
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; userAgent: string } | { ok: false; reason: string } {
  const address = env[PROJECT_URL];
  if (address === undefined || address === "") {
    return { ok: true, userAgent: PRODUCT };
  }
  const port = HTTPS_ADDRESS.exec(address)?.[1];
  if (
    address.length > MAX_PROJECT_URL_LENGTH ||
    !HTTPS_ADDRESS.test(address) ||
    (port !== undefined && (Number(port) < 1 || Number(port) > 65535))
  ) {
    return {
      ok: false,
      reason: `${PROJECT_URL} is not an https address of at most ${String(MAX_PROJECT_URL_LENGTH)} printable ASCII characters, with no space, parenthesis or backslash, such as https://example.org; remove it to send the User-Agent without an address.`,
    };
  }
  return { ok: true, userAgent: `${PRODUCT} (+${address})` };
}
