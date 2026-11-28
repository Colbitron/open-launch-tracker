import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// The cache measurement (README, "The cache measurement"): what a viewer
// gets from the data host after a file is written again. Run by hand, from
// packages/convex:
//
//   pnpm measure-cache watch <origin> <path> --out <file> [--seconds 80] [--every 0.5] [--bust] [--page-origin <origin>]... [--no-page-origin]
//   pnpm measure-cache checks <origin> <path> --out <file> [--page-origin <origin> | --no-page-origin]
//   pnpm measure-cache browser <page address> <file address> --out <file> --playwright <playwright-core's index.mjs> [--chrome <path>] [--seconds 90] [--every 5]
//   pnpm measure-cache summarize <files>...
//
// <origin> is the data host's origin, such as
// https://staging-data.openlaunchtracker.org, and <path> a file's key
// there, such as probe/probe.json. Only the project's own hosts,
// openlaunchtracker.org and its subdomains, and the loopback address are
// accepted. It makes only GET and HEAD requests (the browser, only the
// page and GETs of the file), follows no redirect, writes nothing there
// and holds no credentials. The probe (`cloudflareProbe:run`) is the
// writer, run separately, its printed result saved to a file. `summarize`
// takes raw files and the probe's results together, in any order, and
// tells them apart by their first line.
//
// Each request is appended as one JSON line to --out, which must be
// outside the repository and new; a short table is printed.
//
// Node runs this file as it is, with its types stripped, so it imports
// nothing but Node's own modules, and playwright-core, for `browser` only,
// from the path it is given.

/** The response headers recorded for every request, lowercase. */
export const RECORDED_HEADERS = [
  "date",
  "age",
  "cache-control",
  "expires",
  "cf-cache-status",
  "etag",
  "last-modified",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "location",
  "content-type",
  "content-length",
  "vary",
  "cf-ray",
] as const;
export type RecordedHeader = (typeof RECORDED_HEADERS)[number];

/**
 * The `Cache-Control` the probe sends with each kind, as
 * `cacheControlFor` in src/cloudflare/requests.ts gives them; the tests
 * check that the two agree.
 */
export const SENT_CACHE_CONTROL = {
  statusFile: "max-age=2, stale-while-revalidate=3",
  trajectoryFile: "max-age=31536000, immutable",
} as const;

/** The offsets after a write, in seconds, that the summary reports on. */
export const REPORTED_OFFSETS_S = [1, 2, 5, 10, 30, 60];

/** The staging site's origin: the `Origin` its page sends to the data host. */
export const STAGING_SITE_ORIGIN = "https://staging.openlaunchtracker.org";
const USER_AGENT = "OpenLaunchTracker/0.1 cache-measurement";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 1_048_576;
/** The query parameter that makes a request's address unique, so that the edge's cache cannot answer it. */
export const BUST_PARAMETER = "olt-measure";
const DEFAULT_CHROME =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** What a request was for. */
export type SampleKind =
  | "plain"
  | "bust"
  | "head"
  | "conditionalEtag"
  | "conditionalDate"
  | "missing"
  | "browser";

/** What Chrome's own network log said of one request for the file, for `browser`. */
export interface NetworkSeen {
  requestId: string;
  /** When Chrome sent it, by this computer's clock. */
  wallTimeMs: number;
  status: number | null;
  fromDiskCache: boolean;
  fromMemoryCache: boolean;
  cfCacheStatus: string | null;
  age: string | null;
  failed: string | null;
}

/** One request and what came back. */
export interface Sample {
  type: "sample";
  kind: SampleKind;
  method: "GET" | "HEAD";
  /** The address requested, query included. */
  url: string;
  /** The `Origin` sent, or null for none. */
  originSent: string | null;
  /** The request headers sent beyond `User-Agent` and `Origin`. */
  sentHeaders: Record<string, string>;
  /** When the request was due, for `watch` and `browser`, by this computer's clock. */
  scheduledAtMs: number | null;
  /** When the request was sent and when its body was in, by this computer's clock. */
  sentAt: string;
  sentAtMs: number;
  receivedAtMs: number;
  status: number | null;
  /** Each of RECORDED_HEADERS, null where the answer had none, or where a page cannot read it. */
  headers: Record<RecordedHeader, string | null>;
  bodyBytes: number | null;
  /** SHA-256 of the body as received, after any content encoding is undone. */
  bodySha256: string | null;
  /** The body's `time`, when it is a JSON object with one, as the probe's file is. */
  bodyTime: string | null;
  /** Why no status came back, when none did. */
  error: string | null;
  /** For `browser`: what Chrome's network log saw while this `fetch` ran. */
  network: NetworkSeen[] | null;
}

/** The first line of every raw file: what was run. */
export interface RunHeader {
  type: "run";
  command: "watch" | "checks" | "browser";
  origin: string;
  path: string;
  startedAt: string;
  startedAtMs: number;
  everyS: number | null;
  seconds: number | null;
  /** How many ticks were due, for `watch` and `browser`. */
  ticks: number | null;
  bust: boolean;
  /** The `Origin` of each plain request at a tick, null for none. */
  pageOrigins: (string | null)[];
  /** For `browser`: the page the file was fetched from. */
  pageAddress: string | null;
  node: string;
}

/** A write, as the probe's printed result gives it. */
export interface ProbeWrite {
  key: string;
  outcomeKind: string;
  fileKind: "statusFile" | "trajectoryFile";
  purge: boolean;
  /** The `Origin` its second purge named, or null. */
  purgeOrigin: string | null;
  /** The instant written in the file. */
  time: string;
  /** When the probe's client returned, by the deployment's clock; `time` for a probe too old to say. */
  answeredAt: string;
  /** Where it came from, for the table. */
  source: string;
}

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];

/** Whether a host name is the project's own: openlaunchtracker.org or one of its subdomains. */
export function isProjectHost(hostname: string): boolean {
  return (
    hostname === "openlaunchtracker.org" ||
    hostname.endsWith(".openlaunchtracker.org")
  );
}

function allowedUrl(url: URL): boolean {
  return (
    url.username === "" &&
    url.password === "" &&
    url.hash === "" &&
    ((url.protocol === "https:" &&
      isProjectHost(url.hostname) &&
      url.port === "") ||
      ((url.protocol === "http:" || url.protocol === "https:") &&
        LOOPBACK.includes(url.hostname)))
  );
}

function parseUrl(text: string): URL {
  try {
    return new URL(text);
  } catch {
    throw new Error(`"${text}" is not an address.`);
  }
}

/**
 * A data host's or site's origin: `https` on openlaunchtracker.org or one
 * of its subdomains with no path, or the loopback address for a stand-in.
 * Anything else is refused, so that a mistyped origin cannot send
 * thousands of requests to someone else.
 */
export function parseOrigin(text: string): string {
  const url = parseUrl(text);
  if (
    !allowedUrl(url) ||
    url.pathname !== "/" ||
    url.search !== "" ||
    text.endsWith("/")
  ) {
    throw new Error(
      `"${text}" must be an origin alone of the project's own, such as https://staging-data.openlaunchtracker.org: https on openlaunchtracker.org or a subdomain, no port, no path, no slash at the end; or the loopback address.`,
    );
  }
  return url.origin;
}

/** A file's key at the data host: segments of letters, digits, ".", "_" and "-", with no leading slash. */
export function parseKey(text: string): string {
  if (
    !/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(text) ||
    text.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error(
      `"${text}" must be a file's key, such as probe/probe.json, with no leading slash and no query.`,
    );
  }
  return text;
}

/** A page's address for `browser`: on the same hosts as an origin, any path, no query. */
export function parsePageAddress(text: string): URL {
  const url = parseUrl(text);
  if (!allowedUrl(url) || url.search !== "") {
    throw new Error(
      `"${text}" must be a page of the project's own, such as https://staging.openlaunchtracker.org/, or on the loopback address, with no query.`,
    );
  }
  return url;
}

/** A file's full address for `browser`: an origin as above and a key. */
export function parseFileAddress(text: string): {
  origin: string;
  key: string;
} {
  const url = parseUrl(text);
  if (url.search !== "" || url.hash !== "") {
    throw new Error(`"${text}" must have no query.`);
  }
  return {
    origin: parseOrigin(url.origin),
    key: parseKey(url.pathname.slice(1)),
  };
}

/** The repository's root, which no raw file may be written inside. */
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * Refuses an output file inside the repository, by its real path, so that
 * a symbolic link or a different letter case (this disk ignores case)
 * cannot get round it, or one that is already there.
 */
export function parseOutFile(
  text: string,
  repositoryRoot = REPOSITORY_ROOT,
): string {
  const resolved = path.resolve(text);
  let folder: string;
  try {
    folder = realpathSync.native(path.dirname(resolved));
  } catch {
    throw new Error(`${path.dirname(resolved)} does not exist; make it first.`);
  }
  const real = path.join(folder, path.basename(resolved));
  const root = realpathSync.native(repositoryRoot);
  const relative = path.relative(root.toLowerCase(), real.toLowerCase());
  // Outside means a first segment of "..", not a name that starts with
  // "..", such as a folder in the repository named "..raw".
  const outside =
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative);
  if (!outside) {
    throw new Error(
      `${resolved} is inside the repository; write the raw measurements outside it.`,
    );
  }
  if (existsSync(real)) {
    throw new Error(`${resolved} already exists; give a new file.`);
  }
  return real;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The body's `time`, when it is a JSON object with a string one. */
export function bodyTimeOf(bytes: Uint8Array): string | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed === "object" && parsed !== null && "time" in parsed) {
      const { time } = parsed;
      return typeof time === "string" ? time : null;
    }
  } catch {
    // Not JSON: no time.
  }
  return null;
}

async function bodyAtMost(response: Response): Promise<Uint8Array> {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined =
    response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total >= MAX_BODY_BYTES) {
      await reader.cancel();
      break;
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

function emptyHeaders(): Record<RecordedHeader, string | null> {
  return Object.fromEntries(
    RECORDED_HEADERS.map((name) => [name, null]),
  ) as Record<RecordedHeader, string | null>;
}

export interface RequestOptions {
  origin: string;
  key: string;
  kind: SampleKind;
  method?: "GET" | "HEAD";
  /** A query string to add, without its "?". */
  query?: string;
  headers?: Record<string, string>;
  /** The `Origin` to send; null sends none. Unset: the staging site's. */
  originHeader?: string | null;
  scheduledAtMs?: number;
}

/** Makes one GET or HEAD request to the origin and records what came back. It follows no redirect. */
export async function measureOnce(options: RequestOptions): Promise<Sample> {
  const method = options.method ?? "GET";
  const url = `${options.origin}/${options.key}${options.query === undefined ? "" : `?${options.query}`}`;
  const sentHeaders = options.headers ?? {};
  const originSent =
    options.originHeader === undefined
      ? STAGING_SITE_ORIGIN
      : options.originHeader;
  const sentAtMs = Date.now();
  const sample: Sample = {
    type: "sample",
    kind: options.kind,
    method,
    url,
    originSent,
    sentHeaders,
    scheduledAtMs: options.scheduledAtMs ?? null,
    sentAt: new Date(sentAtMs).toISOString(),
    sentAtMs,
    receivedAtMs: sentAtMs,
    status: null,
    headers: emptyHeaders(),
    bodyBytes: null,
    bodySha256: null,
    bodyTime: null,
    error: null,
    network: null,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        ...sentHeaders,
        "User-Agent": USER_AGENT,
        ...(originSent === null ? {} : { Origin: originSent }),
      },
      redirect: "manual",
      signal: controller.signal,
    });
    sample.status = response.type === "opaqueredirect" ? 300 : response.status;
    for (const name of RECORDED_HEADERS) {
      sample.headers[name] = response.headers.get(name);
    }
    const bytes = await bodyAtMost(response);
    if (method === "GET") {
      sample.bodyBytes = bytes.byteLength;
      sample.bodySha256 = sha256Hex(bytes);
      sample.bodyTime = bodyTimeOf(bytes);
    }
  } catch (error) {
    sample.status = null;
    sample.error = controller.signal.aborted
      ? `no complete answer within ${String(REQUEST_TIMEOUT_MS / 1000)} s`
      : error instanceof Error
        ? `${error.message}${error.cause instanceof Error ? `: ${error.cause.message}` : ""}`
        : String(error);
  } finally {
    clearTimeout(timer);
    sample.receivedAtMs = Date.now();
  }
  return sample;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

let bustCount = 0;
function bustQuery(): string {
  bustCount += 1;
  return `${BUST_PARAMETER}=${String(Date.now())}-${String(bustCount)}`;
}

/** How many ticks a run of `seconds` every `everyS` has. */
export function tickCount(seconds: number, everyS: number): number {
  return Math.floor(seconds / everyS + 1e-9) + 1;
}

export interface WatchOptions {
  origin: string;
  key: string;
  /** Seconds between ticks. */
  everyS: number;
  /** How long to watch, in seconds. */
  seconds: number;
  /** Also send a cache-busting request at each tick, with the first of `pageOrigins`. */
  bust: boolean;
  /**
   * At each tick, one plain request for each, in this order: the `Origin`
   * to send, or null for none. Cloudflare keeps a copy of the file for
   * each `Origin` it is asked with. Unset: the staging site's alone.
   */
  pageOrigins?: (string | null)[];
}

/**
 * At each tick, every `everyS` seconds for `seconds` seconds, requests the
 * file once for each of `pageOrigins` and, with `bust`, once with a unique
 * query too. A tick that falls due while an earlier one is still waiting
 * for its answers is skipped, not queued; each request records when it
 * was due, and the summary reports the gaps.
 */
export async function watch(
  options: WatchOptions,
  onSample: (sample: Sample) => void,
): Promise<Sample[]> {
  const samples: Sample[] = [];
  const start = Date.now();
  const ticks = tickCount(options.seconds, options.everyS);
  const origins = options.pageOrigins ?? [STAGING_SITE_ORIGIN];
  const take = async (request: RequestOptions) => {
    const sample = await measureOnce(request);
    samples.push(sample);
    onSample(sample);
  };
  for (let tick = 0; tick < ticks; tick += 1) {
    const due = start + tick * options.everyS * 1000;
    if (Date.now() > due + options.everyS * 1000) continue;
    await wait(due - Date.now());
    for (const originHeader of origins) {
      await take({
        origin: options.origin,
        key: options.key,
        kind: "plain",
        originHeader,
        scheduledAtMs: due,
      });
    }
    if (options.bust) {
      await take({
        origin: options.origin,
        key: options.key,
        kind: "bust",
        query: bustQuery(),
        originHeader: origins[0] ?? null,
        scheduledAtMs: due,
      });
    }
  }
  return samples;
}

/**
 * One request of each kind the measurement needs besides watching: a
 * HEAD; three GETs a second apart, to see whether they land on a cached
 * copy and how `Age` runs; a cache-busting GET; a GET with `If-None-Match`
 * and one with `If-Modified-Since`, from the last GET's answer; and two
 * GETs a second apart for a key beside the file that is not there, to see
 * a 404 and whether it is cached.
 */
export async function checks(
  options: { origin: string; key: string; originHeader?: string | null },
  onSample: (sample: Sample) => void,
): Promise<Sample[]> {
  const samples: Sample[] = [];
  const take = async (request: Omit<RequestOptions, "origin">) => {
    const sample = await measureOnce({
      origin: options.origin,
      ...(options.originHeader === undefined
        ? {}
        : { originHeader: options.originHeader }),
      ...request,
    });
    samples.push(sample);
    onSample(sample);
    return sample;
  };
  await take({ key: options.key, kind: "head", method: "HEAD" });
  let last: Sample | undefined;
  for (let index = 0; index < 3; index += 1) {
    if (index > 0) await wait(1000);
    last = await take({ key: options.key, kind: "plain" });
  }
  await take({ key: options.key, kind: "bust", query: bustQuery() });
  const etag = last?.headers.etag ?? null;
  if (etag !== null) {
    await take({
      key: options.key,
      kind: "conditionalEtag",
      headers: { "If-None-Match": etag },
    });
  }
  const lastModified = last?.headers["last-modified"] ?? null;
  if (lastModified !== null) {
    await take({
      key: options.key,
      kind: "conditionalDate",
      headers: { "If-Modified-Since": lastModified },
    });
  }
  const folder = options.key.includes("/")
    ? options.key.slice(0, options.key.lastIndexOf("/") + 1)
    : "";
  const absent = `${folder}olt-measure-absent-${String(Date.now())}.json`;
  await take({ key: absent, kind: "missing" });
  await wait(1000);
  await take({ key: absent, kind: "missing" });
  return samples;
}

/**
 * Gives each browser sample the requests Chrome's network log saw for the
 * file while its `fetch` ran, within `slackMs` either side, and returns
 * those it saw at no `fetch`, such as a revalidation in the background.
 */
export function attachNetwork(
  samples: Sample[],
  seen: readonly NetworkSeen[],
  slackMs = 50,
): NetworkSeen[] {
  const unmatched: NetworkSeen[] = [];
  for (const event of seen) {
    const sample = samples.find(
      (candidate) =>
        event.wallTimeMs >= candidate.sentAtMs - slackMs &&
        event.wallTimeMs <= candidate.receivedAtMs + slackMs,
    );
    if (sample === undefined) unmatched.push(event);
    else (sample.network ??= []).push(event);
  }
  for (const sample of samples) {
    sample.network ??= [];
    // Chrome's log holds every header, where the page can read only those
    // exposed to it.
    const answered = sample.network.find((event) => event.status !== null);
    if (answered) {
      sample.headers["cf-cache-status"] ??= answered.cfCacheStatus;
      sample.headers.age ??= answered.age;
    }
  }
  return unmatched;
}

/**
 * Whether a browser sample was answered from the browser's own cache, by
 * Chrome's network log: its first answer came from the disk or memory
 * cache. Under `stale-while-revalidate` Chrome may answer from its cache
 * and ask the network again in the background at the same moment; that
 * second request is `revalidatedInBackground`.
 */
export function fromBrowserCache(sample: Sample): boolean | null {
  const [first] = answeredInOrder(sample);
  if (first === undefined) return null;
  return first.fromDiskCache || first.fromMemoryCache;
}

/** Whether, besides an answer from the browser's cache, Chrome asked the network during the same fetch. */
export function revalidatedInBackground(sample: Sample): boolean {
  const [first, ...rest] = answeredInOrder(sample);
  return (
    first !== undefined &&
    (first.fromDiskCache || first.fromMemoryCache) &&
    rest.some((event) => !event.fromDiskCache && !event.fromMemoryCache)
  );
}

function answeredInOrder(sample: Sample): NetworkSeen[] {
  return (sample.network ?? [])
    .filter((event) => event.status !== null)
    .sort((a, b) => a.wallTimeMs - b.wallTimeMs);
}

/** Reads a raw file: its run header and its samples. */
export function readRaw(text: string): { run: RunHeader; samples: Sample[] } {
  const lines = text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as RunHeader | Sample);
  const [run, ...rest] = lines;
  if (run?.type !== "run") throw new Error("A raw file starts with its run.");
  return {
    run,
    samples: rest.filter((line): line is Sample => line.type === "sample"),
  };
}

/** Whether a file is a raw file, which starts with its run, rather than a probe's result. */
export function isRaw(text: string): boolean {
  return text.startsWith('{"type":"run"');
}

function isIsoInstant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  );
}

/**
 * The write in what `convex run cloudflareProbe:run` printed: the JSON
 * object, alone or with lines around it.
 */
export function parseProbeResult(text: string, source: string): ProbeWrite {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to < from) {
    throw new Error(`${source} holds no probe result.`);
  }
  const parsed = JSON.parse(text.slice(from, to + 1)) as Record<
    string,
    unknown
  >;
  const outcome = parsed.outcome as Record<string, unknown> | undefined;
  if (
    typeof parsed.key !== "string" ||
    !isIsoInstant(parsed.time) ||
    typeof outcome?.kind !== "string"
  ) {
    throw new Error(`${source} is not a probe result.`);
  }
  return {
    key: parsed.key,
    outcomeKind: outcome.kind,
    fileKind:
      parsed.fileKind === "trajectoryFile" ? "trajectoryFile" : "statusFile",
    purge: parsed.purge !== false,
    purgeOrigin:
      typeof parsed.purgeOrigin === "string" ? parsed.purgeOrigin : null,
    time: parsed.time,
    answeredAt: isIsoInstant(parsed.answeredAt)
      ? parsed.answeredAt
      : parsed.time,
    source,
  };
}

/** What a sample served, against a write. */
export type Served =
  | "fresh"
  | "stale"
  | "missing"
  | "notModified"
  | "redirect"
  | "other"
  | "error";

/**
 * Whether a sample served the write's body or a later one (`fresh`), an
 * earlier body or a 404 (`stale`, or `missing` with no write to compare),
 * a redirect, something else, or no answer at all (`error`).
 */
export function served(sample: Sample, write?: ProbeWrite): Served {
  if (sample.status === null) return "error";
  if (sample.status >= 300 && sample.status <= 399) {
    return sample.status === 304 ? "notModified" : "redirect";
  }
  if (sample.status === 404 || sample.status === 410) {
    return write === undefined ? "missing" : "stale";
  }
  if (sample.status !== 200 || sample.bodyTime === null) return "other";
  if (write === undefined) return "other";
  return sample.bodyTime >= write.time ? "fresh" : "stale";
}

/** The series a sample belongs to in the summary: what asked, and with which `Origin`. */
export function seriesOf(sample: Sample): string {
  if (sample.kind === "browser") return "browser";
  if (sample.kind !== "plain") return sample.kind;
  return sample.originSent === null
    ? "no Origin"
    : `Origin ${sample.originSent}`;
}

function addressKey(url: string): string {
  return new URL(url).pathname.slice(1);
}

/** What was served at one offset after a write. */
export interface AtOffset {
  offsetS: number;
  /** The first answered sample sent at or after the offset, within 2 s of it. */
  sample: Sample | null;
  served: Served | null;
}

/** How one write was served afterwards, to one series of requests. */
export interface WriteSummary {
  write: ProbeWrite;
  series: string;
  /** Requests of the series sent from the write's answer to the next write's, or the end. */
  requests: number;
  /** Of those, the ones no status came back for, left out of everything below. */
  errors: number;
  /** Seconds from the write's answer to the first fresh answer, or null if none was. */
  firstFreshS: number | null;
  /** Seconds from the write's answer to the last answer that was not fresh, or null if every one was. */
  lastNotFreshS: number | null;
  /** Seconds to the first fresh cache-busting answer. */
  firstFreshBustS: number | null;
  maxAge: number | null;
  /** Seconds covered after the write. */
  coveredS: number;
  atOffsets: AtOffset[];
  /** Each distinct `Cache-Control` the series' answers of 200 carried. */
  cacheControlSeen: string[];
  /** Whether that is what the probe sent, and nothing else. */
  cacheControlAsSent: boolean;
  /** For `browser`: how many answers came from the browser's own cache, by Chrome's log. */
  fromBrowserCache: number | null;
}

/** The series measured after a write: plain requests by `Origin`, and the browser. */
function isMeasured(sample: Sample): boolean {
  return sample.kind === "plain" || sample.kind === "browser";
}

/**
 * How the samples after one write were served, measured from the write's
 * answer, one summary for each series that has samples then.
 */
export function summarizeWrite(
  samples: readonly Sample[],
  write: ProbeWrite,
  untilMs: number = Number.POSITIVE_INFINITY,
  offsetsS: readonly number[] = REPORTED_OFFSETS_S,
): WriteSummary[] {
  const fromMs = Date.parse(write.answeredAt);
  const after = samples.filter(
    (sample) =>
      addressKey(sample.url) === write.key &&
      sample.sentAtMs >= fromMs &&
      sample.sentAtMs < untilMs,
  );
  const offset = (sample: Sample) => (sample.sentAtMs - fromMs) / 1000;
  const firstFreshBust = after.find(
    (sample) => sample.kind === "bust" && served(sample, write) === "fresh",
  );
  const seriesNames = [
    ...new Set(after.filter(isMeasured).map((sample) => seriesOf(sample))),
  ];
  return seriesNames.map((series) => {
    const all = after.filter(
      (sample) => isMeasured(sample) && seriesOf(sample) === series,
    );
    const answered = all.filter((sample) => sample.status !== null);
    const firstFresh = answered.find(
      (sample) => served(sample, write) === "fresh",
    );
    const lastNotFresh = answered
      .filter((sample) => served(sample, write) !== "fresh")
      .at(-1);
    const ages = answered
      .map((sample) => Number(sample.headers.age ?? Number.NaN))
      .filter((age) => Number.isFinite(age));
    const cacheControlSeen = [
      ...new Set(
        answered
          .filter((sample) => sample.status === 200)
          .map((sample) => sample.headers["cache-control"] ?? "(none)"),
      ),
    ];
    const last = answered.at(-1);
    return {
      write,
      series,
      requests: all.length,
      errors: all.length - answered.length,
      firstFreshS: firstFresh === undefined ? null : offset(firstFresh),
      lastNotFreshS: lastNotFresh === undefined ? null : offset(lastNotFresh),
      firstFreshBustS:
        firstFreshBust === undefined ? null : offset(firstFreshBust),
      maxAge: ages.length === 0 ? null : Math.max(...ages),
      coveredS: last === undefined ? 0 : offset(last),
      atOffsets: offsetsS.map((offsetS) => {
        const sample =
          answered.find(
            (candidate) =>
              offset(candidate) >= offsetS && offset(candidate) <= offsetS + 2,
          ) ?? null;
        return {
          offsetS,
          sample,
          served: sample === null ? null : served(sample, write),
        };
      }),
      cacheControlSeen,
      cacheControlAsSent:
        cacheControlSeen.length > 0 &&
        cacheControlSeen.every(
          (seen) => seen === SENT_CACHE_CONTROL[write.fileKind],
        ),
      fromBrowserCache:
        series === "browser"
          ? answered.filter((sample) => fromBrowserCache(sample) === true)
              .length
          : null,
    };
  });
}

/** Every write's summaries, and the writes no watch or browser run measured. */
export interface WritesSummary {
  summaries: WriteSummary[];
  /** Writes with no sample from a `watch` or `browser` run before the next write of their key, such as the one that makes a file before its checks. */
  notMeasured: ProbeWrite[];
}

/** Every write's summaries over every raw file, each write measured until the next write of its key. */
export function summarizeWrites(
  raws: readonly { run: RunHeader; samples: Sample[] }[],
  writes: readonly ProbeWrite[],
  offsetsS: readonly number[] = REPORTED_OFFSETS_S,
): WritesSummary {
  const samples = raws
    .filter((raw) => raw.run.command !== "checks")
    .flatMap((raw) => raw.samples);
  const ordered = [...writes].sort((a, b) =>
    a.answeredAt.localeCompare(b.answeredAt),
  );
  const summaries: WriteSummary[] = [];
  const notMeasured: ProbeWrite[] = [];
  ordered.forEach((write, index) => {
    const next = ordered
      .slice(index + 1)
      .find((later) => later.key === write.key);
    const found = summarizeWrite(
      samples,
      write,
      next === undefined
        ? Number.POSITIVE_INFINITY
        : Date.parse(next.answeredAt),
      offsetsS,
    );
    if (found.length === 0) notMeasured.push(write);
    else summaries.push(...found);
  });
  return { summaries, notMeasured };
}

/** A whole raw file in a few numbers. */
export interface RunSummary {
  run: RunHeader;
  /** Requests by series, then by status ("error" for none) and `CF-Cache-Status` ("-" for none). */
  counts: Record<string, Record<string, number>>;
  maxAge: number | null;
  redirects: number;
  errors: number;
  /** For `watch` and `browser`: ticks due, ticks at which a request was sent, the longest gap between sent ticks and the latest a request was sent after it was due, in seconds. */
  ticks: {
    due: number;
    sent: number;
    longestGapS: number;
    latestS: number;
  } | null;
  cacheControlSeen: string[];
  expiresSeen: string[];
  allowOriginSeen: string[];
  exposeHeadersSeen: string[];
  /** Each distinct body of a 200, in the order first seen. */
  bodies: {
    sha256: string;
    time: string | null;
    firstS: number;
    lastS: number;
    count: number;
  }[];
  /**
   * This computer's clock minus the data host's `Date`, in ms, over the
   * answers with an `Age` (from a cache) and over those without. With both
   * clocks right, an answer whose `Date` is the time it was sent lies
   * between 0 and the request's time plus a second, as `Date` is in whole
   * seconds; one whose `Date` is kept from when it was cached lies about
   * its `Age` later. Cloudflare's pages read for this do not say which a
   * cache hit carries.
   */
  clockMinusDateMs: {
    withAge: { min: number; max: number } | null;
    withoutAge: { min: number; max: number } | null;
  };
}

function distinct(values: (string | null)[]): string[] {
  return [...new Set(values.map((value) => value ?? "(none)"))];
}

function range(values: number[]): { min: number; max: number } | null {
  return values.length === 0
    ? null
    : { min: Math.min(...values), max: Math.max(...values) };
}

export function summarizeRun(
  run: RunHeader,
  samples: readonly Sample[],
): RunSummary {
  const counts: Record<string, Record<string, number>> = {};
  for (const sample of samples) {
    const bySeries = (counts[seriesOf(sample)] ??= {});
    const label = `${sample.status === null ? "error" : String(sample.status)} ${sample.headers["cf-cache-status"] ?? "-"}`;
    bySeries[label] = (bySeries[label] ?? 0) + 1;
  }
  const ages = samples
    .map((sample) => Number(sample.headers.age ?? Number.NaN))
    .filter((age) => Number.isFinite(age));
  const bodies: RunSummary["bodies"] = [];
  for (const sample of samples) {
    if (sample.status !== 200 || sample.bodySha256 === null) continue;
    const at = (sample.sentAtMs - run.startedAtMs) / 1000;
    const known = bodies.find((body) => body.sha256 === sample.bodySha256);
    if (known) {
      known.lastS = at;
      known.count += 1;
    } else {
      bodies.push({
        sha256: sample.bodySha256,
        time: sample.bodyTime,
        firstS: at,
        lastS: at,
        count: 1,
      });
    }
  }
  const skew = (withAge: boolean) =>
    range(
      samples
        .filter(
          (sample) =>
            sample.headers.date !== null &&
            (sample.headers.age !== null) === withAge,
        )
        .map(
          (sample) =>
            sample.receivedAtMs - Date.parse(sample.headers.date ?? "invalid"),
        )
        .filter((value) => Number.isFinite(value)),
    );
  const answered = samples.filter((sample) => sample.status !== null);
  let ticks: RunSummary["ticks"] = null;
  if (run.ticks !== null) {
    const due = [
      ...new Set(
        samples
          .map((sample) => sample.scheduledAtMs)
          .filter((value): value is number => value !== null),
      ),
    ].sort((a, b) => a - b);
    const gaps = due.slice(1).map((value, index) => value - (due[index] ?? 0));
    const late = samples
      .filter((sample) => sample.scheduledAtMs !== null)
      .map((sample) => sample.sentAtMs - (sample.scheduledAtMs ?? 0));
    ticks = {
      due: run.ticks,
      sent: due.length,
      longestGapS: gaps.length === 0 ? 0 : Math.max(...gaps) / 1000,
      latestS: late.length === 0 ? 0 : Math.max(...late) / 1000,
    };
  }
  return {
    run,
    counts,
    maxAge: ages.length === 0 ? null : Math.max(...ages),
    redirects: samples.filter((sample) => served(sample) === "redirect").length,
    errors: samples.filter((sample) => sample.status === null).length,
    ticks,
    cacheControlSeen: distinct(
      answered.map((sample) => sample.headers["cache-control"]),
    ),
    expiresSeen: distinct(answered.map((sample) => sample.headers.expires)),
    allowOriginSeen: distinct(
      answered.map((sample) => sample.headers["access-control-allow-origin"]),
    ),
    exposeHeadersSeen: distinct(
      answered.map((sample) => sample.headers["access-control-expose-headers"]),
    ),
    bodies,
    clockMinusDateMs: { withAge: skew(true), withoutAge: skew(false) },
  };
}

/**
 * A seconds figure with its uncertainty: the offsets are this computer's
 * send times minus Convex's `answeredAt`, and the offset between those two
 * clocks is not known finer than a second.
 */
function seconds(value: number | null): string {
  return value === null ? "-" : `${value.toFixed(2)} s ±1`;
}

function table(rows: string[][]): string {
  const widths = rows[0]?.map((_, column) =>
    Math.max(...rows.map((row) => (row[column] ?? "").length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths?.[column] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

function msRange(value: { min: number; max: number } | null): string {
  return value === null
    ? "-"
    : `${String(value.min)} to ${String(value.max)} ms`;
}

export function formatRun(summary: RunSummary): string {
  const { run } = summary;
  const at = (value: number) => `${value.toFixed(2)} s`;
  const lines = [
    `${run.command} ${run.origin}/${run.path}${run.pageAddress === null ? "" : ` from the page ${run.pageAddress}`}, from ${run.startedAt}`,
    table([
      ["series", "status cf-cache-status", "count"],
      ...Object.entries(summary.counts).flatMap(([series, byLabel]) =>
        Object.entries(byLabel).map(([label, count]) => [
          series,
          label,
          String(count),
        ]),
      ),
    ]),
    `highest Age: ${summary.maxAge === null ? "-" : String(summary.maxAge)}; redirects: ${String(summary.redirects)}; no answer: ${String(summary.errors)}`,
    ...(summary.ticks === null
      ? []
      : [
          `ticks: ${String(summary.ticks.due)} due, ${String(summary.ticks.sent)} sent; longest gap between ticks sent ${at(summary.ticks.longestGapS)}; a request sent at most ${at(summary.ticks.latestS)} after it was due`,
        ]),
    `Cache-Control seen: ${summary.cacheControlSeen.join(" | ")}`,
    `Expires seen: ${summary.expiresSeen.join(" | ")}`,
    `Access-Control-Allow-Origin seen: ${summary.allowOriginSeen.join(" | ")}`,
    `Access-Control-Expose-Headers seen: ${summary.exposeHeadersSeen.join(" | ")}`,
    `this clock minus Date: answers with an Age ${msRange(summary.clockMinusDateMs.withAge)}; without ${msRange(summary.clockMinusDateMs.withoutAge)}`,
    table([
      ["body sha256", "time in body", "first", "last", "count"],
      ...summary.bodies.map((body) => [
        body.sha256.slice(0, 12),
        body.time ?? "-",
        at(body.firstS),
        at(body.lastS),
        String(body.count),
      ]),
    ]),
  ];
  return lines.join("\n");
}

function describe(at: AtOffset): string {
  if (at.sample === null || at.served === null) return "no sample";
  const status = at.sample.headers["cf-cache-status"] ?? "-";
  const age = at.sample.headers.age;
  const browser =
    at.sample.kind === "browser" && fromBrowserCache(at.sample) === true
      ? revalidatedInBackground(at.sample)
        ? " browser cache, revalidating"
        : " browser cache"
      : "";
  return `${at.served} ${String(at.sample.status)} ${status}${age === null ? "" : ` age ${age}`}${browser}`;
}

export function formatWrites(summary: WritesSummary): string {
  const lines: string[] = [];
  if (summary.summaries.length === 0) {
    lines.push("No write was measured by a watch or browser run.");
  } else {
    const offsets =
      summary.summaries[0]?.atOffsets.map((at) => at.offsetS) ?? [];
    lines.push(
      "Seconds (±1) are this computer's send times minus the probe's answeredAt by Convex's clock; the offset between the two clocks is not known finer than a second. A body is fresh or stale by its content, whatever the clocks. The first fresh answer came after the answer before it in its series, up to one tick earlier. Requests with no answer are counted under errors and left out of the rest.",
      table([
        [
          "write",
          "kind",
          "purge",
          "outcome",
          "series",
          "requests",
          "errors",
          "first fresh",
          "last not fresh",
          "first fresh (bust)",
          "max Age",
          "covered",
          "Cache-Control as sent",
          "from browser cache",
          ...offsets.map((offset) => `at ${String(offset)} s`),
        ],
        ...summary.summaries.map((row) => [
          `${row.write.key} ${row.write.answeredAt}`,
          row.write.fileKind,
          row.write.purge
            ? row.write.purgeOrigin === null
              ? "address"
              : `address, and Origin ${row.write.purgeOrigin}`
            : "no",
          row.write.outcomeKind,
          row.series,
          String(row.requests),
          String(row.errors),
          seconds(row.firstFreshS),
          seconds(row.lastNotFreshS),
          seconds(row.firstFreshBustS),
          row.maxAge === null ? "-" : String(row.maxAge),
          seconds(row.coveredS),
          row.cacheControlAsSent
            ? "yes"
            : `no: ${row.cacheControlSeen.join(" | ")}`,
          row.fromBrowserCache === null
            ? "-"
            : `${String(row.fromBrowserCache)} of ${String(row.requests - row.errors)}`,
          ...row.atOffsets.map(describe),
        ]),
      ]),
    );
  }
  if (summary.notMeasured.length > 0) {
    lines.push(
      `Not measured, as no watch or browser run followed before the next write: ${summary.notMeasured.map((write) => write.source).join(", ")}`,
    );
  }
  return lines.join("\n");
}

function changeLine(sample: Sample, startMs: number): string {
  const at = ((sample.sentAtMs - startMs) / 1000).toFixed(2);
  return `+${at} s ${seriesOf(sample)} ${sample.method} ${String(sample.status ?? sample.error)} ${sample.headers["cf-cache-status"] ?? "-"} age ${sample.headers.age ?? "-"} body ${sample.bodySha256?.slice(0, 12) ?? "-"} ${sample.bodyTime ?? ""}`.trimEnd();
}

// The few pieces of playwright-core that `browser` uses, as the module is
// loaded from a path outside the repository and has no types here.
interface PlaywrightPage {
  goto(
    url: string,
    options: { waitUntil: "domcontentloaded" },
  ): Promise<unknown>;
  url(): string;
  evaluate<R, A>(fn: (arg: A) => Promise<R>, arg: A): Promise<R>;
}
interface PlaywrightCdp {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (params: Record<string, unknown>) => void): void;
}
interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>;
  newCDPSession(page: PlaywrightPage): Promise<PlaywrightCdp>;
}
interface Playwright {
  chromium: {
    launch(options: {
      executablePath: string;
      headless: boolean;
      args: string[];
    }): Promise<{
      newContext(): Promise<PlaywrightContext>;
      close(): Promise<void>;
    }>;
  };
}

/** What the page's `fetch` returns to Node. */
interface PageFetch {
  sentAtMs: number;
  receivedAtMs: number;
  status: number | null;
  headers: Record<string, string | null>;
  text: string | null;
  error: string | null;
}

export interface BrowserOptions {
  playwright: string;
  chrome: string;
  page: URL;
  origin: string;
  key: string;
  everyS: number;
  seconds: number;
}

/**
 * Chrome's rule that makes every host but the page's and the file's fail
 * to resolve, so that the page reaches nothing else. A loopback address
 * is never looked up, so it needs no rule. Playwright's own routing would
 * do the same, but its documentation says routing turns off the HTTP
 * cache, which is what this measures.
 */
export function hostResolverRules(hosts: readonly string[]): string {
  return ["MAP * ~NOTFOUND", ...hosts.map((host) => `EXCLUDE ${host}`)].join(
    ", ",
  );
}

/**
 * Opens the page in a fresh headless Chrome, with every other host made
 * to fail to resolve and no proxy, and from the page
 * calls `fetch` on the file every `everyS` seconds for `seconds` seconds,
 * as the site's page does (`credentials: "omit"`, `redirect: "error"`, the
 * default cache mode), recording what the page sees and what Chrome's
 * network log saw, including whether its own cache answered.
 */
export async function runBrowser(
  options: BrowserOptions,
  onSample: (sample: Sample) => void,
): Promise<{ samples: Sample[]; unmatched: NetworkSeen[] }> {
  const playwright = (await import(
    pathToFileURL(options.playwright).href
  )) as Playwright;
  const fileUrl = `${options.origin}/${options.key}`;
  const pageUrl = options.page.href;
  const browser = await playwright.chromium.launch({
    executablePath: options.chrome,
    headless: true,
    args: [
      `--host-resolver-rules=${hostResolverRules([
        options.page.hostname,
        new URL(options.origin).hostname,
      ])}`,
      // A system proxy would resolve hosts itself, past the rule above.
      "--no-proxy-server",
    ],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    const seen = new Map<string, NetworkSeen>();
    cdp.on("Network.requestWillBeSent", (event) => {
      const request = event.request as { url?: unknown } | undefined;
      if (request?.url !== fileUrl) return;
      seen.set(String(event.requestId), {
        requestId: String(event.requestId),
        wallTimeMs: Number(event.wallTime) * 1000,
        status: null,
        fromDiskCache: false,
        fromMemoryCache: false,
        cfCacheStatus: null,
        age: null,
        failed: null,
      });
    });
    cdp.on("Network.requestServedFromCache", (event) => {
      const entry = seen.get(String(event.requestId));
      if (entry) entry.fromMemoryCache = true;
    });
    cdp.on("Network.responseReceived", (event) => {
      const entry = seen.get(String(event.requestId));
      const response = event.response as
        | {
            status?: unknown;
            headers?: Record<string, unknown>;
            fromDiskCache?: unknown;
          }
        | undefined;
      if (!entry || !response) return;
      const headers = Object.fromEntries(
        Object.entries(response.headers ?? {}).map(([name, value]) => [
          name.toLowerCase(),
          String(value),
        ]),
      );
      entry.status = Number(response.status);
      entry.fromDiskCache = response.fromDiskCache === true;
      entry.cfCacheStatus = headers["cf-cache-status"] ?? null;
      entry.age = headers.age ?? null;
    });
    cdp.on("Network.loadingFailed", (event) => {
      const entry = seen.get(String(event.requestId));
      if (entry) entry.failed = String(event.errorText);
    });
    await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
    if (page.url() !== pageUrl) {
      throw new Error(
        `The page was redirected to ${page.url()}; nothing was measured.`,
      );
    }
    const samples: Sample[] = [];
    const start = Date.now();
    const ticks = tickCount(options.seconds, options.everyS);
    for (let tick = 0; tick < ticks; tick += 1) {
      const due = start + tick * options.everyS * 1000;
      if (Date.now() > due + options.everyS * 1000) continue;
      await wait(due - Date.now());
      const fetched = await page.evaluate<PageFetch, string>(
        async (url: string): Promise<PageFetch> => {
          const sentAtMs = Date.now();
          try {
            const response = await fetch(url, {
              credentials: "omit",
              redirect: "error",
            });
            const text = await response.text();
            const names = [
              "date",
              "age",
              "cache-control",
              "expires",
              "etag",
              "last-modified",
              "content-type",
              "content-length",
            ];
            return {
              sentAtMs,
              receivedAtMs: Date.now(),
              status: response.status,
              headers: Object.fromEntries(
                names.map((name) => [name, response.headers.get(name)]),
              ),
              text,
              error: null,
            } satisfies PageFetch;
          } catch (error) {
            return {
              sentAtMs,
              receivedAtMs: Date.now(),
              status: null,
              headers: {},
              text: null,
              error: String(error),
            } satisfies PageFetch;
          }
        },
        fileUrl,
      );
      const bytes =
        fetched.text === null ? null : new TextEncoder().encode(fetched.text);
      const headers = emptyHeaders();
      for (const name of RECORDED_HEADERS) {
        headers[name] = fetched.headers[name] ?? null;
      }
      const sample: Sample = {
        type: "sample",
        kind: "browser",
        method: "GET",
        url: fileUrl,
        originSent: options.page.origin,
        sentHeaders: {},
        scheduledAtMs: due,
        sentAt: new Date(fetched.sentAtMs).toISOString(),
        sentAtMs: fetched.sentAtMs,
        receivedAtMs: fetched.receivedAtMs,
        status: fetched.status,
        headers,
        bodyBytes: bytes?.byteLength ?? null,
        bodySha256: bytes === null ? null : sha256Hex(bytes),
        bodyTime: bytes === null ? null : bodyTimeOf(bytes),
        error: fetched.error,
        network: null,
      };
      samples.push(sample);
    }
    await wait(1000);
    const unmatched = attachNetwork(samples, [...seen.values()]);
    for (const sample of samples) onSample(sample);
    return { samples, unmatched };
  } finally {
    await browser.close();
  }
}

const USAGE = `usage, from packages/convex:
  pnpm measure-cache watch <origin> <path> --out <file> [--seconds 80] [--every 0.5] [--bust] [--page-origin <origin>]... [--no-page-origin]
  pnpm measure-cache checks <origin> <path> --out <file> [--page-origin <origin> | --no-page-origin]
  pnpm measure-cache browser <page address> <file address> --out <file> --playwright <playwright-core's index.mjs> [--chrome <path>] [--seconds 90] [--every 5]
  pnpm measure-cache summarize <raw files and probe results>...`;

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      seconds: { type: "string" },
      every: { type: "string" },
      bust: { type: "boolean", default: false },
      "page-origin": { type: "string", multiple: true, default: [] },
      "no-page-origin": { type: "boolean", default: false },
      playwright: { type: "string" },
      chrome: { type: "string", default: DEFAULT_CHROME },
    },
  });
  const [command, ...rest] = positionals;
  if (command === "summarize") {
    if (rest.length === 0) throw new Error(USAGE);
    const raws: ReturnType<typeof readRaw>[] = [];
    const writes: ProbeWrite[] = [];
    for (const file of rest) {
      const text = readFileSync(file, "utf8");
      if (isRaw(text)) raws.push(readRaw(text));
      else writes.push(parseProbeResult(text, path.basename(file)));
    }
    for (const raw of raws) {
      console.log(formatRun(summarizeRun(raw.run, raw.samples)));
      console.log("");
    }
    console.log(formatWrites(summarizeWrites(raws, writes)));
    return;
  }
  if (command !== "watch" && command !== "checks" && command !== "browser") {
    throw new Error(USAGE);
  }
  const [first, second] = rest;
  if (first === undefined || second === undefined || values.out === undefined) {
    throw new Error(USAGE);
  }
  const browserPage = command === "browser" ? parsePageAddress(first) : null;
  const { origin, key } =
    command === "browser"
      ? parseFileAddress(second)
      : { origin: parseOrigin(first), key: parseKey(second) };
  const pageOrigins: (string | null)[] =
    command === "browser"
      ? [browserPage?.origin ?? null]
      : [
          ...values["page-origin"].map((text) => parseOrigin(text)),
          ...(values["no-page-origin"] ? [null] : []),
        ];
  if (pageOrigins.length === 0) pageOrigins.push(STAGING_SITE_ORIGIN);
  if (command === "checks" && pageOrigins.length > 1) {
    throw new Error("checks takes one --page-origin, or --no-page-origin.");
  }
  if (command === "browser" && values.playwright === undefined) {
    throw new Error(
      "browser needs --playwright, the path of playwright-core's index.mjs.",
    );
  }
  const out = parseOutFile(values.out);
  const everyS = Number(values.every ?? (command === "browser" ? "5" : "0.5"));
  const totalS = Number(
    values.seconds ?? (command === "browser" ? "90" : "80"),
  );
  if (!(everyS >= 0.1) || !(totalS > 0) || totalS > 3600) {
    throw new Error(
      "--every must be at least 0.1 and --seconds from 0 to 3600.",
    );
  }
  const timed = command !== "checks";
  const startedAtMs = Date.now();
  const run: RunHeader = {
    type: "run",
    command,
    origin,
    path: key,
    startedAt: new Date(startedAtMs).toISOString(),
    startedAtMs,
    everyS: timed ? everyS : null,
    seconds: timed ? totalS : null,
    ticks: timed ? tickCount(totalS, everyS) : null,
    bust: command === "watch" ? values.bust : command === "checks",
    pageOrigins,
    pageAddress: browserPage?.href ?? null,
    node: process.version,
  };
  appendFileSync(out, `${JSON.stringify(run)}\n`, { flag: "wx" });
  const previous = new Map<string, string>();
  const record = (sample: Sample) => {
    appendFileSync(out, `${JSON.stringify(sample)}\n`);
    const series = seriesOf(sample);
    const shape = `${String(sample.status)} ${sample.headers["cf-cache-status"] ?? ""} ${sample.bodySha256 ?? ""}`;
    if (
      command === "checks" ||
      (isMeasured(sample) && previous.get(series) !== shape)
    ) {
      console.log(changeLine(sample, startedAtMs));
    }
    previous.set(series, shape);
  };
  let samples: Sample[];
  if (command === "browser") {
    console.log(
      `Fetching ${origin}/${key} from the page ${browserPage?.href ?? ""} in headless Chrome for ${String(totalS)} s, every ${String(everyS)} s. Run the writes as the procedure says; lines are printed at the end.`,
    );
    const result = await runBrowser(
      {
        playwright: values.playwright ?? "",
        chrome: values.chrome,
        page: browserPage ?? new URL(origin),
        origin,
        key,
        everyS,
        seconds: totalS,
      },
      record,
    );
    samples = result.samples;
    console.log(
      `Requests for the file in Chrome's log at no fetch, such as a revalidation in the background: ${String(result.unmatched.length)}`,
    );
  } else if (command === "watch") {
    console.log(
      `Watching ${origin}/${key} for ${String(totalS)} s, every ${String(everyS)} s, with ${pageOrigins.map((value) => (value === null ? "no Origin" : `Origin ${value}`)).join(" and ")}${values.bust ? ", and a cache-busting request at each tick" : ""}. Run the write within the first 15 s, so that 60 s or more are watched after it; a line is printed whenever an answer changes.`,
    );
    samples = await watch(
      {
        origin,
        key,
        everyS,
        seconds: totalS,
        bust: values.bust,
        pageOrigins,
      },
      record,
    );
  } else {
    samples = await checks(
      { origin, key, originHeader: pageOrigins[0] ?? null },
      record,
    );
  }
  console.log("");
  console.log(formatRun(summarizeRun(run, samples)));
  console.log(`\nRaw measurements: ${out}`);
}

// Run as a command, not when imported by the tests. `import.meta.main`
// would say so, but only from Node 24.2, and the engines range allows 24.0.
const invoked = process.argv[1];
if (
  invoked !== undefined &&
  (() => {
    try {
      return (
        realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url))
      );
    } catch {
      return false;
    }
  })()
) {
  // pnpm hands on a "--" written before the command's own arguments.
  const argv = process.argv.slice(2);
  main(argv[0] === "--" ? argv.slice(1) : argv).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
