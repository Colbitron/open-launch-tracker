/**
 * A probe of the R2 client, run by hand with `convex run cloudflareProbe:run`
 * and scheduled by nothing. It writes one small JSON file under `probe/`,
 * outside the published files' layout, and purges its address, through
 * `publishFile` in cloudflareTarget.ts, as the publisher does: every copy
 * Cloudflare keeps of it, the one for requests with no `Origin` and the
 * one for each site in `SITE_ORIGINS`. Its first run on a deployment is
 * the first proof that HMAC-SHA-256 runs in Convex's runtime, that the R2
 * keys can write to the bucket, and that the purge token can purge.
 *
 * Run with no arguments it writes `probe/probe.json` as a status file and
 * purges it, as it always has. Four optional arguments serve the cache
 * measurement (README, "The cache measurement"): `name` writes
 * `probe/<name>.json` instead, `fileKind` sends it with a trajectory
 * file's cache lifetime instead of a status file's, `purge: false` writes
 * it without asking for the purge, and `purgeOrigin` purges once more
 * after the publisher's purge, the copy for that `Origin` alone, as
 * Cloudflare caches a copy for each `Origin` a client sends: it served the
 * measurement before the publisher's purge named the sites, and still
 * serves one for an origin `SITE_ORIGINS` does not name. No argument can
 * make it write outside `probe/`. An argument it refuses throws before anything is requested;
 * otherwise it makes no request while a setting is missing or malformed,
 * as the client ensures. What it returns holds no secret and, of the
 * settings, only two public kinds of address: the published origin,
 * within the file's address, and, for a purge not taken, the origins of
 * `SITE_ORIGINS` it names.
 */
import { v } from "convex/values";
import { readCloudflareSettings } from "../src/cloudflare";
import { internalAction } from "./_generated/server";
import {
  publishFile,
  purgeAddress,
  writeFileOnly,
  type PublishOutcome,
  type PurgeOutcome,
  type WriteOutcome,
} from "./cloudflareTarget";

/**
 * The probe's folder and its default key. The published files are
 * `missions.json` and everything under `missions/`, inside the version's
 * folder (packages/flight-model/src/publishing/paths.ts), so a key under
 * `probe/` can never be one of theirs.
 */
export const PROBE_FOLDER = "probe/";
export const PROBE_KEY = "probe/probe.json";

/** A name the probe accepts: lowercase words of letters and digits joined by hyphens. */
const PROBE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_PROBE_NAME_LENGTH = 40;
/**
 * An `Origin` the probe's purge may name: a site of the project's own,
 * `https` with no port, or `http` on this computer's loopback address.
 */
const PURGE_ORIGIN =
  /^(https:\/\/([a-z0-9-]+\.)*openlaunchtracker\.org|http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?)$/;

/** The two cache lifetimes the probe can be sent with: the shortest and the longest. */
export type ProbeFileKind = "statusFile" | "trajectoryFile";

/** What the probe is asked to do. Each is optional; none means the probe's first behavior. */
export interface ProbeRequest {
  /** Writes `probe/<name>.json`. Unset: `probe/probe.json`. */
  name?: string;
  /** The kind whose `Cache-Control` the file is sent with. Unset: `statusFile`. */
  fileKind?: ProbeFileKind;
  /** False writes the file and asks for no purge. Unset: true. */
  purge?: boolean;
  /**
   * After the publisher's purge, purges the copy for this `Origin` too, as
   * a browser on that site sends it, in one more request. Unset: the
   * publisher's purge alone. Refused with `purge: false`.
   */
  purgeOrigin?: string;
}

export interface ProbeResult {
  /**
   * What the client returned, with setting values kept out of its reasons:
   * `publishFile`'s outcome, or with `purge: false` `writeFileOnly`'s.
   */
  outcome: PublishOutcome | WriteOutcome;
  /** The key it wrote, or would have written. */
  key: string;
  fileKind: ProbeFileKind;
  purge: boolean;
  /** The `Origin` the extra purge named, or null if there was none. */
  purgeOrigin: string | null;
  /** The file's length in bytes, as UTF-8. */
  bytes: number;
  /** When it was run, as written in the file: an ISO 8601 instant in UTC. */
  time: string;
  /**
   * When the client returned, so when R2's answer and, if one was asked
   * for, Cloudflare's answer to the purge were in, by the deployment's
   * clock: an ISO 8601 instant in UTC. The measurement counts from it.
   */
  answeredAt: string;
}

const encoder = new TextEncoder();

/** The key a probe name writes, or why the name is refused. */
export function probeKey(name: string | undefined): string {
  if (name === undefined) return PROBE_KEY;
  if (name.length > MAX_PROBE_NAME_LENGTH || !PROBE_NAME.test(name)) {
    throw new Error(
      `The probe's name must be lowercase letters and digits, in words joined by single hyphens, at most ${String(MAX_PROBE_NAME_LENGTH)} characters. Nothing was written.`,
    );
  }
  return `${PROBE_FOLDER}${name}.json`;
}

/** The `Origin` a purge may name, or why it is refused. */
export function probePurgeOrigin(
  origin: string | undefined,
  purge: boolean,
): string | null {
  if (origin === undefined) return null;
  if (!purge) {
    throw new Error(
      "purgeOrigin asks for a purge, and purge is false. Nothing was written.",
    );
  }
  if (!PURGE_ORIGIN.test(origin)) {
    throw new Error(
      "purgeOrigin must be an origin of the project's own sites, such as https://staging.openlaunchtracker.org, or http on the loopback address. Nothing was written.",
    );
  }
  return origin;
}

/**
 * Writes the probe file and, unless asked not to, purges its address,
 * reading the settings from `env`, the deployment's environment variables.
 * An argument it refuses throws before anything is requested.
 */
export async function runProbe(
  env: Readonly<Record<string, string | undefined>>,
  nowMs: number,
  request: ProbeRequest = {},
  options: { timeoutMs?: number; clock?: () => number } = {},
): Promise<ProbeResult> {
  const key = probeKey(request.name);
  const fileKind = request.fileKind ?? "statusFile";
  const purge = request.purge ?? true;
  const purgeOrigin = probePurgeOrigin(request.purgeOrigin, purge);
  const time = new Date(nowMs).toISOString();
  const text = JSON.stringify({ probe: "Open Launch Tracker", time });
  // Sent as a status file by default: its kind has the shortest cache
  // lifetime, 2 seconds with 3 more stale, so a cached probe file is soon
  // gone even if the purge was not taken; and it is how the status file
  // will be sent.
  const file = { key, kind: fileKind, text };
  const clientOptions = {
    nowMs,
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
  };
  const outcome =
    purgeOrigin !== null
      ? await publishAndPurgeOrigin(env, file, clientOptions, purgeOrigin)
      : purge
        ? await publishFile(env, file, clientOptions)
        : await writeFileOnly(env, file, clientOptions);
  const answeredAt = new Date((options.clock ?? Date.now)()).toISOString();
  return {
    outcome: withoutSettingValues(outcome, env),
    key,
    fileKind,
    purge,
    purgeOrigin,
    bytes: encoder.encode(text).byteLength,
    time,
    answeredAt,
  };
}

/**
 * Writes the file and purges it as `publishFile` does, then purges the
 * copy for the `Origin` once more: `written` only if Cloudflare took every
 * purge, otherwise `writtenNotPurged` naming each copy it did not take.
 */
async function publishAndPurgeOrigin(
  env: Readonly<Record<string, string | undefined>>,
  file: { key: string; kind: ProbeFileKind; text: string },
  options: { nowMs: number; timeoutMs?: number },
  originHeader: string,
): Promise<PublishOutcome> {
  const published = await publishFile(env, file, options);
  if (published.kind !== "written" && published.kind !== "writtenNotPurged") {
    return published;
  }
  const extra = await purgeAddress(env, file.key, {
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
    originHeader,
  });
  if (extra.kind === "purged") return published;
  if (extra.kind !== "notPurged") return extra;
  return {
    kind: "writtenNotPurged",
    address: extra.address,
    notTaken: [
      ...(published.kind === "writtenNotPurged" ? published.notTaken : []),
      ...extra.notTaken,
    ],
  };
}

/**
 * The outcome with the values of every setting but the published origin
 * and the site origins, which are public addresses, replaced by their
 * names in a failure's reason, as an error from `fetch`
 * may name the URL it was given. `publishFile` already keeps both secrets
 * out.
 */
export function withoutSettingValues(
  outcome: PublishOutcome,
  env: Readonly<Record<string, string | undefined>>,
): PublishOutcome;
export function withoutSettingValues(
  outcome: PurgeOutcome,
  env: Readonly<Record<string, string | undefined>>,
): PurgeOutcome;
export function withoutSettingValues(
  outcome: PublishOutcome | WriteOutcome,
  env: Readonly<Record<string, string | undefined>>,
): PublishOutcome | WriteOutcome;
export function withoutSettingValues(
  outcome: PublishOutcome | WriteOutcome | PurgeOutcome,
  env: Readonly<Record<string, string | undefined>>,
): PublishOutcome | WriteOutcome | PurgeOutcome {
  const read = readCloudflareSettings(env);
  if (!read.enabled) return outcome;
  const { settings } = read;
  const values: [string, string][] = (
    [
      [settings.r2Endpoint, "R2_ENDPOINT"],
      [settings.accountId, "R2_ACCOUNT_ID"],
      [settings.zoneId, "CLOUDFLARE_ZONE_ID"],
      [settings.accessKeyId, "R2_ACCESS_KEY_ID"],
      [settings.bucket, "R2_BUCKET"],
    ] satisfies [string, string][]
  ).sort(([a], [b]) => b.length - a.length);
  const scrub = (reason: string) =>
    values.reduce(
      (text, [value, name]) => text.split(value).join(`[${name}]`),
      reason,
    );
  switch (outcome.kind) {
    case "writeUnconfirmed":
      return { ...outcome, reason: scrub(outcome.reason) };
    case "writtenNotPurged":
    case "notPurged":
      return {
        ...outcome,
        notTaken: outcome.notTaken.map((copy) =>
          copy.failure.kind === "networkFailure"
            ? {
                ...copy,
                failure: {
                  ...copy.failure,
                  reason: scrub(copy.failure.reason),
                },
              }
            : copy,
        ),
      };
    default:
      return outcome;
  }
}

/**
 * Writes the probe file and, unless `purge` is false, purges its address.
 * Run by hand only.
 */
export const run = internalAction({
  args: {
    name: v.optional(v.string()),
    fileKind: v.optional(
      v.union(v.literal("statusFile"), v.literal("trajectoryFile")),
    ),
    purge: v.optional(v.boolean()),
    purgeOrigin: v.optional(v.string()),
  },
  handler: (_ctx, args): Promise<ProbeResult> =>
    runProbe(process.env, Date.now(), {
      ...(args.name === undefined ? {} : { name: args.name }),
      ...(args.fileKind === undefined ? {} : { fileKind: args.fileKind }),
      ...(args.purge === undefined ? {} : { purge: args.purge }),
      ...(args.purgeOrigin === undefined
        ? {}
        : { purgeOrigin: args.purgeOrigin }),
    }),
});
