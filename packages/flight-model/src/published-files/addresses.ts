// Addresses in the published files are data from our own pipeline, which
// copies some of them from third parties, such as an operator's site. These
// readers accept only addresses a page can put in a link or a request
// without further checks of their shape. What a page must still do is in
// docs/published-files.md, under "Addresses".

import { describeValue, fail, readString } from "../trajectory-file/read-json";
import { PUBLISHED_FILE_LIMITS } from "./limits";

function readAddressText(value: unknown, path: string): string {
  const text = readString(value, path);
  if (text.length > PUBLISHED_FILE_LIMITS.maxAddressLength) {
    fail(
      path,
      `is ${String(text.length)} characters long; at most ${String(PUBLISHED_FILE_LIMITS.maxAddressLength)} allowed`,
    );
  }
  return text;
}

/**
 * Segments of lowercase letters, digits, dots, hyphens and underscores,
 * each starting with a letter or digit, joined by single slashes. No
 * segment can be `.` or `..`, nothing can be percent-encoded, and there is
 * no scheme, host, query or leading slash, so the path cannot leave the
 * published area. The segments share no character with their separator, so
 * matching takes time in proportion to the path's length.
 */
const PUBLISHED_PATH = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

/**
 * Reads the address of another published file: a path relative to the root
 * of the published area, such as `missions/starship-flight-15/status.json`.
 */
export function readPublishedPath(value: unknown, path: string): string {
  const text = readAddressText(value, path);
  if (!PUBLISHED_PATH.test(text)) {
    fail(
      path,
      `expected a path within the published area, such as "missions/starship-flight-15/status.json", got ${describeValue(text)}`,
    );
  }
  return text;
}

/**
 * One DNS label in lowercase: letters and digits, with hyphens only inside.
 * Lowercase, because the `URL` parser lowercases a host, and an address
 * must mean to a page exactly what it says.
 */
const HOST_LABEL = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;

/**
 * The last label: letters only. So the host is never an IPv4 address in any
 * form the `URL` parser accepts (`127.0.0.1`, `0x7f.1`, `2130706433`),
 * since the parser reads a host whose last label is a number as one, and
 * never a host the parser refuses, such as `example.123`.
 */
const TOP_LEVEL_LABEL = /^[a-z]+$/;

/** The longest host name DNS allows (RFC 1035, section 2.3.4). */
const MAX_HOST_LENGTH = 253;

/** The longest label DNS allows. */
const MAX_LABEL_LENGTH = 63;

/**
 * Names that never lead to a public site: special-use names (RFC 6761,
 * 6762, 7686, 9476 and ICANN's `internal`) and those in common use on
 * private networks. A host is refused if it is one of these or ends with
 * one, such as `foo.localhost`.
 */
const NON_PUBLIC_NAMES = [
  "alt",
  "arpa",
  "corp",
  "example",
  "example.com",
  "example.net",
  "example.org",
  "home",
  "internal",
  "intranet",
  "invalid",
  "lan",
  "local",
  "localdomain",
  "localhost",
  "onion",
  "test",
] as const;

/**
 * What may follow the host: a path, query and fragment made only of the
 * characters RFC 3986 allows in them unencoded, less the single quote, and
 * percent signs.
 */
const AFTER_HOST = /^[A-Za-z0-9\-._~!$&()*+,;=:@/?#%]*$/;

/** A percent sign not followed by two hexadecimal digits. */
const BAD_PERCENT = /%(?![0-9A-Fa-f]{2})/;

function hostIsValid(host: string): boolean {
  if (host.length > MAX_HOST_LENGTH) return false;
  const labels = host.split(".");
  const last = labels.at(-1) ?? "";
  return (
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length <= MAX_LABEL_LENGTH &&
        HOST_LABEL.test(label) &&
        // Hyphens in the third and fourth places mark an encoded label,
        // such as an internationalized name's `xn--` form (RFC 5891,
        // section 4.2.3.1). Whether the `URL` parser accepts one depends
        // on Unicode tables this library does not carry, so it is refused.
        label.slice(2, 4) !== "--",
    ) &&
    TOP_LEVEL_LABEL.test(last) &&
    !NON_PUBLIC_NAMES.some((name) => host === name || host.endsWith(`.${name}`))
  );
}

/**
 * Reads the address of an external site: an absolute `https` URL with a
 * public DNS host name of at least two lowercase ASCII labels, the last of
 * them letters only, such as
 * `https://www.spacex.com/launches/starship-flight-15`. It refuses any other
 * scheme, such as `javascript:` or `http:`; an IP address, a special-use or
 * private name such as `localhost`, and an internationalized name; a user
 * name or password before the host, which can disguise where a link leads;
 * a port; white space, quotes, angle brackets and backslashes; characters
 * outside ASCII; and a malformed percent sign. The `URL` parser reads every
 * address it accepts with exactly the host it names.
 */
export function readHttpsUrl(value: unknown, path: string): string {
  const text = readAddressText(value, path);
  const scheme = "https://";
  const rest = text.startsWith(scheme) ? text.slice(scheme.length) : undefined;
  const hostEnd = rest?.search(/[/?#]/) ?? -1;
  const host = hostEnd === -1 ? rest : rest?.slice(0, hostEnd);
  const afterHost = hostEnd === -1 ? "" : (rest?.slice(hostEnd) ?? "");
  const fragmentStart = afterHost.indexOf("#");
  if (
    host === undefined ||
    !hostIsValid(host) ||
    !AFTER_HOST.test(afterHost) ||
    BAD_PERCENT.test(afterHost) ||
    (fragmentStart !== -1 && afterHost.includes("#", fragmentStart + 1))
  ) {
    fail(
      path,
      `expected an https address such as "https://www.spacex.com/launches", got ${describeValue(text)}`,
    );
  }
  return text;
}
