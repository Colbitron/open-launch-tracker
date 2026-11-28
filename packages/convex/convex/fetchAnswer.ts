/**
 * The one place a source is requested. It defines no Convex function; it
 * lives in convex/ rather than src/ because src/ cannot call `fetch`, by
 * design (see the package README).
 *
 * Every request sends the configured User-Agent, never follows a redirect,
 * gives up after a time limit and reads at most a size limit of body,
 * counted after any decompression. A body is read only from a success: any
 * other answer, a redirect included, is returned as its status and the two
 * headers that describe it, so that it can never reach a reader.
 */

export type Answer =
  /** A success, its whole body read within the limits. */
  | { kind: "body"; status: number; bytes: Uint8Array<ArrayBuffer> }
  /**
   * Not a success. Its body was not read. A redirect the runtime reports
   * only as opaque has status 300 and no location.
   */
  | {
      kind: "status";
      status: number;
      retryAfter: string | null;
      location: string | null;
    }
  /** A success whose body was larger than the limit. */
  | { kind: "tooLarge"; maxBytes: number }
  /** No complete answer. */
  | { kind: "networkFailure"; reason: string };

export interface AnswerLimits {
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
  /** The `Accept` header; JSON unless a source asks for another format. */
  accept?: string;
  /**
   * An `Accept-Encoding` header, for a source that asks for compressed
   * answers. The runtime decompresses what it is sent.
   */
  acceptEncoding?: string;
}

export async function fetchAnswer(
  url: string,
  limits: AnswerLimits,
): Promise<Answer> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timedOut">((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve("timedOut");
    }, limits.timeoutMs);
  });
  try {
    const answer = await Promise.race([
      request(url, limits, controller.signal),
      timedOut,
    ]);
    if (answer === "timedOut") {
      return {
        kind: "networkFailure",
        reason: `no complete answer within ${String(limits.timeoutMs / 1000)} s`,
      };
    }
    return answer;
  } catch (error) {
    return {
      kind: "networkFailure",
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  url: string,
  limits: AnswerLimits,
  signal: AbortSignal,
): Promise<Answer> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": limits.userAgent,
      Accept: limits.accept ?? "application/json",
      ...(limits.acceptEncoding === undefined
        ? {}
        : { "Accept-Encoding": limits.acceptEncoding }),
    },
    // A redirect is recorded, never followed: following it would send the
    // User-Agent, and trust, to an address the maintainer did not set.
    redirect: "manual",
    signal,
  });
  if (response.type === "opaqueredirect") {
    return { kind: "status", status: 300, retryAfter: null, location: null };
  }
  if (response.status < 200 || response.status > 299) {
    await response.body?.cancel();
    return {
      kind: "status",
      status: response.status,
      retryAfter: response.headers.get("Retry-After"),
      location: response.headers.get("Location"),
    };
  }
  const declared = Number(response.headers.get("Content-Length") ?? "0");
  if (declared > limits.maxBytes) {
    await response.body?.cancel();
    return { kind: "tooLarge", maxBytes: limits.maxBytes };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limits.maxBytes) {
        await reader.cancel();
        return { kind: "tooLarge", maxBytes: limits.maxBytes };
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: "body", status: response.status, bytes };
}

/** The SHA-256 of `bytes` in lowercase hexadecimal. */
export async function sha256Hex(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
