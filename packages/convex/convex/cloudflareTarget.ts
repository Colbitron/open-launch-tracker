/**
 * The one place R2 and Cloudflare's purge API are requested, as
 * fetchAnswer.ts is for sources. It defines no Convex function; the probe,
 * the publisher and the sources file's write call it. The decisions
 * (settings, signing, the requests' shapes, cache lifetimes, reading the
 * answers) are in src/cloudflare/.
 *
 * `publishFile` writes one published file with S3 PutObject, and only once
 * R2 has answered with a success purges its address from Cloudflare's
 * cache: every copy Cloudflare keeps of it, the one for requests with no
 * `Origin` and the one for each site in `SITE_ORIGINS`, one request each,
 * all sent at once, so that a purge takes at most one time limit.
 * A file sent `createOnly` is written only if nothing is at its key
 * yet, as a trajectory file must be, never overwritten. `purgeAddress`
 * asks for the purge alone, to retry one that was not taken without
 * writing the file again, and again of every copy. `writeFileOnly`, for
 * the probe alone, writes and asks for no purge. While any setting is missing or malformed none of
 * them makes a request at all. No redirect is followed,
 * each request gives up after a time limit, and an answer's body is read
 * only up to a small limit, and only when it is needed. Neither secret is
 * ever put in what they return.
 */
import {
  isPreconditionFailed,
  keyRefused,
  publishedAddress,
  purgeAccepted,
  purgedCopies,
  purgeRequest,
  putObjectRequest,
  readCloudflareSettings,
  s3ErrorCode,
  type CloudflareSettings,
  type PreparedRequest,
  type SigningHashes,
  type WrittenFileKind,
} from "../src/cloudflare";
import { PRODUCT } from "../src/user-agent";
import { sha256Hex } from "./fetchAnswer";

/**
 * A published file: its key in the bucket, its kind and its text. With
 * `createOnly`, R2 is asked to write it only if nothing is at its key yet
 * (`If-None-Match: *`).
 */
export interface FileToPublish {
  key: string;
  kind: WrittenFileKind;
  text: string;
  createOnly?: boolean;
}

/** Why a request did not succeed. */
export type RequestFailure =
  | { kind: "status"; status: number; errorCode: string | number | null }
  | { kind: "networkFailure"; reason: string };

/** Why nothing was requested. */
export type NothingRequested =
  /** A setting is missing or malformed. */
  | { kind: "off"; reason: string }
  /** The key cannot be a published file's. */
  | { kind: "refused"; reason: string };

export type PublishOutcome =
  | NothingRequested
  /**
   * R2 answered with a status other than a success: it did not take the
   * file, so no purge was asked for.
   */
  | {
      kind: "notWritten";
      failure: { kind: "status"; status: number; errorCode: string | null };
    }
  /**
   * A `createOnly` write that R2 refused with `412 PreconditionFailed`: an
   * object is already at the key, so nothing was written and nothing was
   * purged. Whose object it is, R2 does not say; the caller knows from
   * what it wrote before.
   */
  | { kind: "alreadyThere" }
  /**
   * No status came back, such as at the time limit: R2 may or may not have
   * stored the file, so no purge was asked for. Retry the whole
   * `publishFile`; a PUT of the same bytes to the same key is idempotent.
   */
  | { kind: "writeUnconfirmed"; reason: string }
  /**
   * R2 took the file, but Cloudflare did not take the purge of one copy
   * or more: retry `purgeAddress`, which purges every copy again.
   */
  | ({ kind: "writtenNotPurged"; address: string } & CopiesNotPurged)
  /** R2 took the file and Cloudflare took the purge of every copy of its address. */
  | { kind: "written"; address: string };

/**
 * Which copies' purges Cloudflare did not take, at least one: for each,
 * the `Origin` it was cached for, null for the copy with none, and why it
 * was not, in the order `purgedCopies` gives them, the copy with none
 * first.
 */
export interface CopiesNotPurged {
  notTaken: CopyNotPurged[];
}

export interface CopyNotPurged {
  origin: string | null;
  failure: RequestFailure;
}

export type PurgeOutcome =
  | NothingRequested
  | ({ kind: "notPurged"; address: string } & CopiesNotPurged)
  /** Cloudflare took the purge of every copy asked for. */
  | { kind: "purged"; address: string };

/** Each request gives up after this long. */
export const REQUEST_TIMEOUT_MS = 15_000;
/** At most this much of an answer's body is read. */
const MAX_ANSWER_BYTES = 16_384;
/** Sent to R2 and Cloudflare, as to Resend: the name and version alone. */
const USER_AGENT = PRODUCT;

const encoder = new TextEncoder();

/** SHA-256 and HMAC-SHA-256 from Web Crypto, which Convex's runtime provides. */
export const webCryptoHashes: SigningHashes = {
  sha256Hex: (text) => sha256Hex(encoder.encode(text)),
  async hmacSha256(key, text) {
    const raw =
      typeof key === "string" ? encoder.encode(key) : new Uint8Array(key);
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      raw,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return new Uint8Array(
      await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(text)),
    );
  },
};

/**
 * Writes the file to R2 and purges its address, reading the settings from
 * `env`, the deployment's environment variables.
 */
export async function publishFile(
  env: Readonly<Record<string, string | undefined>>,
  file: FileToPublish,
  options: { nowMs?: number; timeoutMs?: number } = {},
): Promise<PublishOutcome> {
  const stored = await writeFile(env, file, options);
  if (stored.kind !== "stored") return stored;
  const purged = await purge(
    stored.settings,
    file.key,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  return purged.kind === "purged"
    ? { kind: "written", address: purged.address }
    : {
        kind: "writtenNotPurged",
        address: purged.address,
        notTaken: purged.notTaken,
      };
}

/** What `writeFileOnly` returns: a `publishFile` outcome short of the purge. */
export type WriteOutcome =
  | Exclude<PublishOutcome, { kind: "written" | "writtenNotPurged" }>
  /** R2 took the file, and no purge was asked for. */
  | { kind: "writtenNoPurgeAsked"; address: string };

/**
 * Writes the file to R2 and asks for no purge: for the probe alone, to
 * measure what the cache serves after a write that is not followed by a
 * purge (README, "The cache measurement"). It reads the same settings as
 * `publishFile` and, like it, makes no request while any is missing.
 */
export async function writeFileOnly(
  env: Readonly<Record<string, string | undefined>>,
  file: FileToPublish,
  options: { nowMs?: number; timeoutMs?: number } = {},
): Promise<WriteOutcome> {
  const stored = await writeFile(env, file, options);
  return stored.kind === "stored"
    ? {
        kind: "writtenNoPurgeAsked",
        address: publishedAddress(stored.settings, file.key),
      }
    : stored;
}

/** The PUT that both of the above begin with. */
async function writeFile(
  env: Readonly<Record<string, string | undefined>>,
  file: FileToPublish,
  options: { nowMs?: number; timeoutMs?: number },
): Promise<
  | Exclude<WriteOutcome, { kind: "writtenNoPurgeAsked" }>
  | { kind: "stored"; settings: CloudflareSettings }
> {
  const read = readCloudflareSettings(env);
  if (!read.enabled) return { kind: "off", reason: read.reason };
  const refused = keyRefused(file.key);
  if (refused !== null) return { kind: "refused", reason: refused };
  const { settings } = read;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const body = encoder.encode(file.text);
  const put = await putObjectRequest(
    {
      settings,
      key: file.key,
      kind: file.kind,
      payloadSha256Hex: await sha256Hex(body),
      nowMs: options.nowMs ?? Date.now(),
      userAgent: USER_AGENT,
      ...(file.createOnly === true ? { createOnly: true } : {}),
    },
    webCryptoHashes,
  );
  // A success status is enough: R2 has stored the file once it sends one,
  // so its body is never read.
  const written = await send(put, body, timeoutMs, settings, {
    readBody: (status) => !isSuccess(status),
  });
  if (written.kind !== "answer") {
    return { kind: "writeUnconfirmed", reason: written.reason };
  }
  if (!isSuccess(written.status)) {
    const errorCode = s3ErrorCode(written.text ?? "");
    if (
      file.createOnly === true &&
      isPreconditionFailed(written.status, errorCode)
    ) {
      return { kind: "alreadyThere" };
    }
    return {
      kind: "notWritten",
      failure: { kind: "status", status: written.status, errorCode },
    };
  }
  return { kind: "stored", settings };
}

/**
 * Purges every copy of the address of the file at `key` from Cloudflare's
 * cache, as `publishFile` does, without writing it: to retry the purge of
 * a `writtenNotPurged`, whole, whichever copies were taken before. With
 * `originHeader`, for the probe alone, it purges only the copy cached for
 * requests that sent that `Origin` (README, "The probe").
 */
export async function purgeAddress(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
  options: { timeoutMs?: number; originHeader?: string } = {},
): Promise<PurgeOutcome> {
  const read = readCloudflareSettings(env);
  if (!read.enabled) return { kind: "off", reason: read.reason };
  const refused = keyRefused(key);
  if (refused !== null) return { kind: "refused", reason: refused };
  return await purge(
    read.settings,
    key,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    options.originHeader,
  );
}

/**
 * Purges the copies of the address, one request each, all sent at once,
 * so that the purge waits at most one time limit, and every one of them
 * sent whatever the others' answers: `purged` only if Cloudflare took all
 * of them. Unset, `only` means every copy (`purgedCopies`).
 */
async function purge(
  settings: CloudflareSettings,
  key: string,
  timeoutMs: number,
  only?: string,
): Promise<Exclude<PurgeOutcome, NothingRequested>> {
  const address = publishedAddress(settings, key);
  const copies = only === undefined ? purgedCopies(settings) : [only];
  const answers = await Promise.all(
    copies.map(async (origin) => ({
      origin,
      failure: await purgeCopy(settings, key, timeoutMs, origin),
    })),
  );
  const notTaken = answers.filter(
    (answer): answer is CopyNotPurged => answer.failure !== null,
  );
  return notTaken.length === 0
    ? { kind: "purged", address }
    : { kind: "notPurged", address, notTaken };
}

/** Purges one copy of the address; null if Cloudflare took it, otherwise why not. */
async function purgeCopy(
  settings: CloudflareSettings,
  key: string,
  timeoutMs: number,
  origin: string | null,
): Promise<RequestFailure | null> {
  const request = purgeRequest({
    settings,
    key,
    userAgent: USER_AGENT,
    ...(origin === null ? {} : { originHeader: origin }),
  });
  const sent = await send(request, request.body, timeoutMs, settings, {
    readBody: () => true,
  });
  if (sent.kind !== "answer") return sent;
  if (sent.text === null) {
    return {
      kind: "networkFailure",
      reason: `the purge's answer, status ${String(sent.status)}, ended before its body was read`,
    };
  }
  const accepted = purgeAccepted(sent.status, parsed(sent.text));
  return accepted.accepted
    ? null
    : { kind: "status", status: sent.status, errorCode: accepted.errorCode };
}

function isSuccess(status: number): boolean {
  return status >= 200 && status <= 299;
}

type Sent =
  /**
   * A status came back. `text` is the body as far as it was read: empty
   * when it was not wanted, null when it was but did not arrive whole.
   */
  | { kind: "answer"; status: number; text: string | null }
  /** No status came back. */
  | { kind: "networkFailure"; reason: string };

async function send(
  request: PreparedRequest,
  body: Uint8Array<ArrayBuffer> | string,
  timeoutMs: number,
  settings: CloudflareSettings,
  options: { readBody: (status: number) => boolean },
): Promise<Sent> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body,
      // Following a redirect would send the signed request, or the purge
      // token, to an address the maintainer did not set.
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.type === "opaqueredirect") {
      return { kind: "answer", status: 300, text: "" };
    }
    if (!options.readBody(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      return { kind: "answer", status: response.status, text: "" };
    }
    // Once the status is in, a body that fails to arrive loses only the body.
    const text = await textAtMost(response, MAX_ANSWER_BYTES).catch(() => null);
    return { kind: "answer", status: response.status, text };
  } catch (error) {
    const reason = controller.signal.aborted
      ? `no complete answer within ${String(timeoutMs / 1000)} s`
      : error instanceof Error
        ? error.message
        : String(error);
    return { kind: "networkFailure", reason: withoutSecrets(reason, settings) };
  } finally {
    clearTimeout(timer);
  }
}

/** The body's first `maxBytes` bytes as text; the rest is never read. */
async function textAtMost(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - total;
    text += decoder.decode(value.subarray(0, room), { stream: true });
    total += value.byteLength;
    if (total >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  return text + decoder.decode();
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function withoutSecrets(text: string, settings: CloudflareSettings): string {
  return [settings.secretAccessKey, settings.purgeToken].reduce(
    (scrubbed, secret) => scrubbed.split(secret).join("[secret]"),
    text,
  );
}
