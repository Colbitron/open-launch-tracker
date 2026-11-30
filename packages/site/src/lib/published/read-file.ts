/**
 * Reads one published file: asks for it, and turns whatever comes back
 * into one of a few outcomes a page can act on. Nothing from the network
 * is trusted. The text is read only by the flight-model library's reader
 * for that kind of file, and a file the reader refuses is never shown, in
 * whole or in part: the reason goes to the console, for whoever looks into
 * it, and the page says only which kind of file it was.
 *
 * A request carries no cookies and no query, so that a cache can answer it,
 * and follows no redirect, so that the published area cannot send the
 * browser to another site.
 *
 * A read is bounded twice over, so that no answer can hold a page up or
 * fill its memory. It has one deadline, from the request to the last byte
 * of the body, so an answer whose body stalls after its headers ends like
 * one that never started. And it takes at most a set number of bytes of
 * each kind of file, counted as they arrive, so a body larger than any
 * file of its kind can be is refused once that many bytes have come,
 * whether or not it declared its length.
 */
import {
  MAX_SOURCES_FILE_BYTES,
  MISSION_FILE_VERSION,
  MISSION_LIST_VERSION,
  parseMissionFile,
  parseMissionList,
  parseSourcesFile,
  parseStatusFile,
  parseTrajectoryFile,
  PUBLISHED_FILE_LIMITS,
  SOURCES_FILE_VERSION,
  STATUS_FILE_VERSION,
  TRAJECTORY_FILE_VERSION,
} from "@open-launch-tracker/flight-model";
import type {
  MissionDescription,
  MissionList,
  MissionStatus,
  MissionTrajectories,
  SourcesState,
} from "@open-launch-tracker/flight-model";

/** The kinds of published file, as a page names them to a viewer. */
export type FileKind =
  "mission" | "status" | "trajectory" | "mission-list" | "sources";

/** One kind of published file: how it is read, and what this build reads. */
export interface FileFormat<T> {
  readonly kind: FileKind;
  /** The flight-model library's reader: returns the model, or throws. */
  readonly parse: (text: string) => T;
  /** The version of the format that reader understands. */
  readonly version: number;
  /**
   * The most bytes of body a file of this kind may be, once any compression
   * is undone. A larger one is refused: unread, when it declares its length,
   * and otherwise as soon as that many bytes have come.
   */
  readonly maxBytes: number;
}

const MEBIBYTE = 1024 * 1024;

/**
 * The byte caps, each sized from the flight-model library's documented
 * limits (its README, "Limits" and "The trajectory file"): what a file of
 * that kind can reach with every limit its reader enforces at once, with
 * room to spare, since the library gives most of them as "about". Only the
 * status file's and the mission list's are numbers the library exports;
 * the others are this site's reading of the library's figures, and change
 * with them.
 */
export const MAX_FILE_BYTES = {
  /** `PUBLISHED_FILE_LIMITS.maxStatusFileBytes`, 8 192, which its reader enforces. */
  status: PUBLISHED_FILE_LIMITS.maxStatusFileBytes,
  /** A mission file at every limit at once is "about 13 MB". */
  mission: 16 * MEBIBYTE,
  /** The most points and labels a trajectory file may hold are "about 80 MB of file". */
  trajectory: 128 * MEBIBYTE,
  /** `PUBLISHED_FILE_LIMITS.maxMissionListBytes`, 4 MiB, which its writer and reader enforce. */
  "mission-list": PUBLISHED_FILE_LIMITS.maxMissionListBytes,
  /** `MAX_SOURCES_FILE_BYTES`, 8 192, which its reader enforces. */
  sources: MAX_SOURCES_FILE_BYTES,
} as const satisfies Record<FileKind, number>;

export const MISSION_FILE: FileFormat<MissionDescription> = {
  kind: "mission",
  parse: parseMissionFile,
  version: MISSION_FILE_VERSION,
  maxBytes: MAX_FILE_BYTES.mission,
};

export const STATUS_FILE: FileFormat<MissionStatus> = {
  kind: "status",
  parse: parseStatusFile,
  version: STATUS_FILE_VERSION,
  maxBytes: MAX_FILE_BYTES.status,
};

export const TRAJECTORY_FILE: FileFormat<MissionTrajectories> = {
  kind: "trajectory",
  parse: parseTrajectoryFile,
  version: TRAJECTORY_FILE_VERSION,
  maxBytes: MAX_FILE_BYTES.trajectory,
};

export const MISSION_LIST: FileFormat<MissionList> = {
  kind: "mission-list",
  parse: parseMissionList,
  version: MISSION_LIST_VERSION,
  maxBytes: MAX_FILE_BYTES["mission-list"],
};

export const SOURCES_FILE: FileFormat<SourcesState> = {
  kind: "sources",
  parse: parseSourcesFile,
  version: SOURCES_FILE_VERSION,
  maxBytes: MAX_FILE_BYTES.sources,
};

/** What came of reading one published file. */
export type FileRead<T> =
  | {
      readonly outcome: "read";
      readonly value: T;
      /**
       * What the response says of the server's time; undefined when it does
       * not say, or the page may not read it (see {@link serverTimeOf}).
       */
      readonly serverTime: ServerTime | undefined;
    }
  /** The published area has no file at that address. */
  | { readonly outcome: "not-found" }
  /**
   * No answer, or one that is neither the file nor "not found": no answer
   * within the deadline, a redirect, a status other than 200, 404 or 410,
   * or a body cut off.
   */
  | { readonly outcome: "unreachable" }
  /** The reader refused the file, or it is larger than a file of its kind can be. */
  | { readonly outcome: "malformed" }
  /** The file's version is newer than this build's reader understands. */
  | { readonly outcome: "newer-version" };

/**
 * How long a read has, from the request to the last byte of the body, in
 * milliseconds. One deadline for the whole read: a body that stalls after
 * its headers is given up at the same moment as an answer that never
 * started. The trajectory file is the largest: Starship Flight 15's, with
 * the booster's whole flight and the ship's ascent, is 18 KB written. A
 * mission's whole trajectories will be larger, and whether a slow
 * connection reads them within the deadline is yet to be measured.
 */
export const READ_WITHIN_MS = 20_000;

/**
 * What a response's status means: the file is there, the area has no such
 * file, or neither. Only 404 and 410 say that a file does not exist; a
 * host that answers a missing file with anything else, such as 403 or a
 * page of its own with 200, cannot tell a page that a mission does not
 * exist.
 */
export function responseOutcome(
  status: number,
): "found" | "not-found" | "unreachable" {
  if (status === 200) return "found";
  if (status === 404 || status === 410) return "not-found";
  return "unreachable";
}

/** What a response says of the server's time. */
export interface ServerTime {
  /** Its `Date`, in milliseconds since the Unix epoch: whole seconds. */
  readonly dateMs: number;
  /** Its `Age`, in seconds; 0 where it has none, or none that can be read. */
  readonly ageSeconds: number;
}

/**
 * What a response says of the server's time: its `Date`, and its `Age`
 * where a cache added one. Undefined when there is no readable `Date`.
 * Neither is the present alone: a cache may give the time of its answer
 * as `Date`, or keep the origin's and give the copy's age as `Age`, and
 * one response cannot say which (`server-time.ts` in `mission-page` works
 * the present out from several). A published area on another origin than
 * the site must send `Access-Control-Expose-Headers: Date, Age`, or the
 * browser shows the page neither.
 */
export function serverTimeOf(
  headers: Pick<Headers, "get">,
): ServerTime | undefined {
  const dateMs = Date.parse(headers.get("date") ?? "");
  if (Number.isNaN(dateMs)) return undefined;
  const age = Number(headers.get("age") ?? "");
  return { dateMs, ageSeconds: Number.isFinite(age) && age > 0 ? age : 0 };
}

/**
 * Reads a published file's text with the library's reader. A file the
 * reader refuses is malformed, unless what it refused is the version and
 * the file's version is a later one than the reader's: then the file is
 * newer than this build, which is no fault of the file.
 */
export function parsePublishedFile<T>(
  format: FileFormat<T>,
  text: string,
): FileRead<T> {
  try {
    return {
      outcome: "read",
      value: format.parse(text),
      serverTime: undefined,
    };
  } catch (cause) {
    // For whoever looks into it. The reason names a path and quotes at
    // most a short value; the page shows neither.
    console.warn(`A published ${format.kind} file could not be read.`, cause);
    return {
      outcome: isNewerVersion(format, text, cause)
        ? "newer-version"
        : "malformed",
    };
  }
}

/**
 * Whether the reader refused a file for its version alone, and that
 * version is a later one. The readers check a file's format before its
 * version, so a refusal at `file.version` is of a file of the right kind.
 */
function isNewerVersion(
  format: FileFormat<unknown>,
  text: string,
  cause: unknown,
): boolean {
  if (
    typeof cause !== "object" ||
    cause === null ||
    !("path" in cause) ||
    cause.path !== "file.version"
  ) {
    return false;
  }
  try {
    const file: unknown = JSON.parse(text);
    if (typeof file !== "object" || file === null || !("version" in file)) {
      return false;
    }
    const { version } = file;
    return (
      typeof version === "number" &&
      Number.isInteger(version) &&
      version > format.version
    );
  } catch {
    return false;
  }
}

/**
 * Asks for the published file at an address and reads it.
 *
 * It resolves with an outcome for everything the network or the file can
 * do, within {@link READ_WITHIN_MS} of being called, and rejects only when
 * `signal` is aborted, with the signal's reason: the caller gave the read
 * up, and has nothing to do with its result. Either way, once it settles
 * the request is over: nothing more is read, and the body, if any, is
 * canceled.
 */
export async function fetchPublishedFile<T>(
  address: URL,
  format: FileFormat<T>,
  signal: AbortSignal,
): Promise<FileRead<T>> {
  signal.throwIfAborted();
  // One controller for the request and its body: aborted by the caller, or
  // when the deadline for the whole read passes.
  const request = new AbortController();
  const giveUp = () => {
    request.abort();
  };
  signal.addEventListener("abort", giveUp);
  const deadline = setTimeout(giveUp, READ_WITHIN_MS);
  try {
    // A browser's fetch rejects once its signal is aborted; the race makes
    // sure of it, whatever `fetch` is.
    const response = await Promise.race([
      fetch(address, {
        signal: request.signal,
        credentials: "omit",
        redirect: "error",
      }),
      untilAborted(request.signal),
    ]);
    // A redirect makes the request fail, as `redirect: "error"` asks; a
    // response that says it followed one anyway is not the file asked for.
    const found = response.redirected
      ? "unreachable"
      : responseOutcome(response.status);
    if (found !== "found") {
      cancelBody(response);
      return { outcome: found };
    }
    const declared = Number(response.headers.get("content-length") ?? "");
    const text =
      declared > format.maxBytes
        ? undefined
        : await bodyText(response, format.maxBytes, request.signal);
    if (text === undefined) {
      cancelBody(response);
      console.warn(
        `A published ${format.kind} file is larger than one may be.`,
      );
      return { outcome: "malformed" };
    }
    const read = parsePublishedFile(format, text);
    return read.outcome === "read"
      ? { ...read, serverTime: serverTimeOf(response.headers) }
      : read;
  } catch {
    // The caller gave up, the deadline passed, or the network failed.
    signal.throwIfAborted();
    return { outcome: "unreachable" };
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", giveUp);
    // Whatever is still in hand, such as a body left unread, is let go.
    request.abort();
  }
}

/** A promise that rejects when `signal` is aborted, and never resolves. */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener(
      "abort",
      () => {
        reject(new DOMException("The read was given up.", "AbortError"));
      },
      { once: true },
    );
  });
}

/** Lets go of a response's body without reading it. */
function cancelBody(response: Response): void {
  if (response.body === null || response.bodyUsed) return;
  response.body.cancel().catch(() => undefined);
}

/**
 * A response's body as text, read as it arrives: undefined once more than
 * `maxBytes` have come, and rejecting as soon as `signal` is aborted, even
 * while waiting on a body that sends nothing more. The text is decoded as
 * UTF-8, as `Response.text` decodes it.
 */
async function bodyText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | undefined> {
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  // A browser errors the body when its request is aborted; a body from
  // anywhere else is canceled here, which ends a read that waits on it.
  const stop = () => {
    reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener("abort", stop);
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      // A canceled body reads as ended; that is no whole file.
      signal.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        reader.cancel().catch(() => undefined);
        return undefined;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  } finally {
    signal.removeEventListener("abort", stop);
    reader.releaseLock();
  }
}

/** Somewhere published files are read from, by their published paths. */
export interface PublishedArea {
  /**
   * Reads the file at a published path. It rejects only when the read was
   * given up, as {@link fetchPublishedFile} does.
   */
  read<T>(format: FileFormat<T>, publishedPath: string): Promise<FileRead<T>>;
}
