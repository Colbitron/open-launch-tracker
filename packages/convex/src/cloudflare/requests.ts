/**
 * What is sent to write a published file to R2 and then purge each cached
 * copy of its address from Cloudflare's cache, and how each answer is read. Pure: the requests
 * themselves are made in convex/cloudflareTarget.ts.
 */
import type { CloudflareSettings } from "./settings";
import { amzDate, encodePath, signRequest, type SigningHashes } from "./sigv4";

/**
 * The four kinds of a mission's published files and the mission list,
 * each with its own cache lifetime, which the publisher's store records.
 */
export type PublishedFileKind =
  "trajectoryFile" | "missionFile" | "statusFile" | "missionList";

/**
 * Every kind of file the client writes: the publisher's four, and the
 * sources file, which has a store of its own (convex/sourcesFile.ts).
 */
export type WrittenFileKind = PublishedFileKind | "sourcesFile";

/**
 * The sources file's `max-age`, in seconds: half the status page's poll of
 * a minute, so that every read the page makes asks the cache again, while
 * every viewer between two reads shares one copy. A purge clears the copies
 * on each write, so the page learns of a write at its next read.
 */
export const SOURCES_FILE_MAX_AGE_S = 30;

/**
 * The status file's `max-age` and `stale-while-revalidate`, in seconds:
 * starting values, to be set from the cache measurement at the start of
 * publishing to staging (operations.md, "Status file details that
 * matter"). Together they are one 5-second poll inside a live window
 * (live-mode.md).
 */
export const STATUS_FILE_MAX_AGE_S = 2;
export const STATUS_FILE_STALE_WHILE_REVALIDATE_S = 3;

/**
 * The `Cache-Control` each kind is written with, as the flight-model
 * README's "Publishing and reading" gives them: a trajectory file never
 * changes at its address; the status file a short `max-age` with
 * `stale-while-revalidate` and no `s-maxage`, which would disable it
 * (operations.md); the mission file and the mission list a minute.
 */
export function cacheControlFor(kind: WrittenFileKind): string {
  switch (kind) {
    case "trajectoryFile":
      return "max-age=31536000, immutable";
    case "statusFile":
      return `max-age=${String(STATUS_FILE_MAX_AGE_S)}, stale-while-revalidate=${String(STATUS_FILE_STALE_WHILE_REVALIDATE_S)}`;
    case "missionFile":
    case "missionList":
      return "max-age=60";
    case "sourcesFile":
      return `max-age=${String(SOURCES_FILE_MAX_AGE_S)}`;
  }
}

/** Every published file is JSON. */
export const PUBLISHED_FILE_CONTENT_TYPE = "application/json";

// Segments of letters, digits, `.`, `_` and `-`, as the publisher's paths
// are (packages/flight-model/src/publishing/paths.ts); at most S3's 1,024
// bytes.
const KEY = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const MAX_KEY_LENGTH = 1024;

/**
 * Why `key` cannot be a published file's key, or null if it can: a path
 * within the published area, with no leading slash and no `.` or `..`
 * segment, so that its address is the published origin and the key.
 */
export function keyRefused(key: string): string | null {
  if (key.length === 0 || key.length > MAX_KEY_LENGTH || !KEY.test(key)) {
    return `"${key.slice(0, 80)}" is not a path of letters, digits, ".", "_" and "-" segments of at most ${String(MAX_KEY_LENGTH)} characters`;
  }
  if (key.split("/").some((segment) => segment === "." || segment === "..")) {
    return `"${key.slice(0, 80)}" has a "." or ".." segment`;
  }
  return null;
}

/** The address viewers read the file at, which the purge names. */
export function publishedAddress(
  settings: CloudflareSettings,
  key: string,
): string {
  return `${settings.publishedFilesOrigin}/${key}`;
}

export interface PreparedRequest {
  method: "PUT" | "POST";
  url: string;
  /** Every header to send. `Host` is left to `fetch`, which sets it from the URL. */
  headers: Record<string, string>;
}

/**
 * An S3 PutObject request for the file, path-style
 * (`<endpoint>/<bucket>/<key>`), signed with SigV4 for region `auto`, as
 * R2 asks. The body's hash is signed too, so a body changed on the way is
 * refused.
 *
 * With `createOnly`, the request carries `If-None-Match: *`, signed with
 * the rest, so that R2 writes the file only if nothing is at its key yet
 * and otherwise answers `412 PreconditionFailed` and writes nothing. R2
 * evaluates it "atomically against the committed bucket state, as part of
 * the same write that commits the object" (R2's "Conditional operations",
 * last updated 2026-11-10).
 */
export async function putObjectRequest(
  input: {
    settings: CloudflareSettings;
    key: string;
    kind: WrittenFileKind;
    payloadSha256Hex: string;
    nowMs: number;
    userAgent: string;
    createOnly?: boolean;
  },
  hashes: SigningHashes,
): Promise<PreparedRequest> {
  const { settings } = input;
  const encodedPath = encodePath(`/${settings.bucket}/${input.key}`);
  const signed: Record<string, string> = {
    host: settings.r2Endpoint.replace(/^https?:\/\//, ""),
    "x-amz-date": amzDate(input.nowMs),
    "x-amz-content-sha256": input.payloadSha256Hex,
    "content-type": PUBLISHED_FILE_CONTENT_TYPE,
    "cache-control": cacheControlFor(input.kind),
    ...(input.createOnly === true ? { "if-none-match": "*" } : {}),
  };
  const { authorization } = await signRequest(
    {
      method: "PUT",
      encodedPath,
      headers: signed,
      payloadSha256Hex: input.payloadSha256Hex,
    },
    {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
      region: "auto",
      service: "s3",
    },
    hashes,
  );
  return {
    method: "PUT",
    url: `${settings.r2Endpoint}${encodedPath}`,
    headers: {
      "x-amz-date": amzDate(input.nowMs),
      "x-amz-content-sha256": input.payloadSha256Hex,
      "Content-Type": PUBLISHED_FILE_CONTENT_TYPE,
      "Cache-Control": cacheControlFor(input.kind),
      ...(input.createOnly === true ? { "If-None-Match": "*" } : {}),
      Authorization: authorization,
      "User-Agent": input.userAgent,
    },
  };
}

/** Whether R2 refused a create-only write because an object is at its key. */
export function isPreconditionFailed(
  status: number,
  errorCode: string | null,
): boolean {
  return status === 412 && errorCode === "PreconditionFailed";
}

/**
 * A purge by address of one cached copy of the one file, through
 * Cloudflare's zone API. Cloudflare keeps a copy for each `Origin` a
 * request sends and one for requests with none ("Cache keys"). Unset,
 * `originHeader` names the copy with none, with the file as a string, the
 * form the publisher sent alone until the cache measurement of 2026-11-17;
 * set, the copy for that `Origin`, with the file as `{ url, headers }`,
 * the form Cloudflare's API reference gives for a copy cached for a
 * request's headers, which the measurement's probe sent. Each request is
 * of one form only, as the reference gives `files` as an array of strings
 * or an array of objects, not both.
 */
export function purgeRequest(input: {
  settings: CloudflareSettings;
  key: string;
  userAgent: string;
  originHeader?: string;
}): PreparedRequest & { body: string } {
  const { settings } = input;
  const address = publishedAddress(settings, input.key);
  return {
    method: "POST",
    url: `${settings.apiOrigin}/client/v4/zones/${settings.zoneId}/purge_cache`,
    headers: {
      Authorization: `Bearer ${settings.purgeToken}`,
      "Content-Type": "application/json",
      "User-Agent": input.userAgent,
    },
    body: JSON.stringify({
      files: [
        input.originHeader === undefined
          ? address
          : { url: address, headers: { Origin: input.originHeader } },
      ],
    }),
  };
}

/**
 * The `Origin` of each copy a purge of a published file must clear: null
 * for the copy kept for requests with no `Origin`, then each site's, as
 * `SITE_ORIGINS` gives them.
 */
export function purgedCopies(settings: CloudflareSettings): (string | null)[] {
  return [null, ...settings.siteOrigins];
}

/** The `Code` of an S3 error answer, such as `SignatureDoesNotMatch`, or null. */
export function s3ErrorCode(body: string): string | null {
  return /<Code>([A-Za-z0-9]{1,64})<\/Code>/.exec(body)?.[1] ?? null;
}

/**
 * Whether Cloudflare accepted a purge: a success status and `success: true`.
 * Its answer "does not confirm that any content was cached or removed", as
 * Cloudflare's purge page says, only that the purge was taken. Otherwise
 * the first error's numeric `code`, if it gave one.
 */
export function purgeAccepted(
  status: number,
  answer: unknown,
): { accepted: true } | { accepted: false; errorCode: number | null } {
  const record =
    typeof answer === "object" && answer !== null
      ? (answer as Record<string, unknown>)
      : {};
  if (status >= 200 && status <= 299 && record.success === true) {
    return { accepted: true };
  }
  const errors = Array.isArray(record.errors) ? record.errors : [];
  const first: unknown = errors[0];
  const code =
    typeof first === "object" && first !== null
      ? (first as Record<string, unknown>).code
      : undefined;
  return {
    accepted: false,
    errorCode: typeof code === "number" && Number.isInteger(code) ? code : null,
  };
}
