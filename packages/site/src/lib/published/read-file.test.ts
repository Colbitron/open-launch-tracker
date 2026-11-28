import {
  parseStatusFile,
  serializeStatusFile,
  STATUS_FILE_VERSION,
} from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  fetchPublishedFile,
  MAX_FILE_BYTES,
  parsePublishedFile,
  READ_WITHIN_MS,
  responseOutcome,
  serverTimeOf,
  STATUS_FILE,
} from "#lib/published/read-file.js";

afterEach(() => {
  vi.restoreAllMocks();
});

test("a response is the file, no such file, or no answer; what it says of the server's time is its Date and Age", () => {
  expect([200, 404, 410, 403, 500, 304].map(responseOutcome)).toEqual([
    "found",
    "not-found",
    "not-found",
    "unreachable",
    "unreachable",
    "unreachable",
  ]);
  const date = "Sat, 14 Nov 2026 05:29:56 GMT";
  const dateMs = Date.UTC(2026, 10, 14, 5, 29, 56);
  expect(serverTimeOf(new Headers({ date }))).toEqual({
    dateMs,
    ageSeconds: 0,
  });
  // Date is not moved by the Age: a cache may have made Date the time of
  // its answer, as Cloudflare does, and one response cannot say whether it
  // did (server-time.ts).
  expect(serverTimeOf(new Headers({ date, age: "3" }))).toEqual({
    dateMs,
    ageSeconds: 3,
  });
  expect(serverTimeOf(new Headers({ date, age: "soon" }))).toEqual({
    dateMs,
    ageSeconds: 0,
  });
  // Another origin that does not expose the headers.
  expect(serverTimeOf(new Headers())).toBeUndefined();
});

test("a refused file is malformed, unless only its version is a later one", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const status = {
    format: "open-launch-tracker-status",
    version: STATUS_FILE_VERSION,
    lifecycleState: "Upcoming",
    missionFileRevision: 1,
    timingSource: "none",
    outcomes: [],
    sourcesLastAnswered: {},
  };
  const read = (file: object) =>
    parsePublishedFile(STATUS_FILE, JSON.stringify(file)).outcome;
  expect(parsePublishedFile(STATUS_FILE, JSON.stringify(status))).toMatchObject(
    {
      outcome: "read",
      value: parseStatusFile(JSON.stringify(status)),
    },
  );
  expect(read({ ...status, version: 2 })).toBe("newer-version");
  expect(read({ ...status, version: "2" })).toBe("malformed");
  expect(read({ ...status, format: "something-else", version: 2 })).toBe(
    "malformed",
  );
  expect(read({ ...status, lifecycleState: "Flying" })).toBe("malformed");
  expect(parsePublishedFile(STATUS_FILE, "not json").outcome).toBe("malformed");
});

/** A status file as a publisher writes it. */
const STATUS_TEXT = serializeStatusFile({
  lifecycleState: "Upcoming",
  missionFileRevision: 1,
  timingSource: "none",
  outcomes: [],
  sourcesLastAnsweredMs: {},
});
const ADDRESS = new URL("https://data.example.org/v1/missions/x/status.json");

/**
 * A body that sends `chunks` and then, unless `ends`, nothing more, as a
 * stalled connection does; it notes each chunk asked for and whether it
 * was canceled.
 */
function body(chunks: readonly Uint8Array[], ends: boolean) {
  const seen = { pulled: 0, canceled: false };
  let next = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        seen.pulled += 1;
        const chunk = chunks[next];
        next += 1;
        if (chunk !== undefined) controller.enqueue(chunk);
        else if (ends) controller.close();
        // Otherwise the pull is left waiting, for ever.
        else return new Promise<void>(() => undefined);
        return undefined;
      },
      cancel() {
        seen.canceled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, seen };
}

/** Stubs `fetch` to answer every request with `answer`, and notes each request. */
function answering(answer: (init: RequestInit) => Promise<Response>) {
  const requests: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_address: URL, init: RequestInit) => {
      requests.push(init);
      return answer(init);
    }),
  );
  return requests;
}

describe("reading a published file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const read = () =>
    fetchPublishedFile(ADDRESS, STATUS_FILE, new AbortController().signal);

  test("reads the file, with the server's time, asking for no cookies and no redirect", async () => {
    const date = "Sat, 14 Nov 2026 05:29:56 GMT";
    const requests = answering(() =>
      Promise.resolve(new Response(STATUS_TEXT, { headers: { date } })),
    );
    expect(await read()).toEqual({
      outcome: "read",
      value: parseStatusFile(STATUS_TEXT),
      serverTime: { dateMs: Date.UTC(2026, 10, 14, 5, 29, 56), ageSeconds: 0 },
    });
    expect(requests).toMatchObject([
      { credentials: "omit", redirect: "error" },
    ]);
  });

  test("says what came back when it is not the file", async () => {
    const cases: [string, () => Promise<Response>, string][] = [
      [
        "not found",
        () => Promise.resolve(new Response("", { status: 404 })),
        "not-found",
      ],
      [
        "gone",
        () => Promise.resolve(new Response("", { status: 410 })),
        "not-found",
      ],
      [
        "refused",
        () => Promise.resolve(new Response("", { status: 403 })),
        "unreachable",
      ],
      [
        "a server's error",
        () => Promise.resolve(new Response("", { status: 503 })),
        "unreachable",
      ],
      [
        "no network",
        () => Promise.reject(new TypeError("Failed to fetch")),
        "unreachable",
      ],
      [
        "a page of the host's own",
        () => Promise.resolve(new Response("<!doctype html>")),
        "malformed",
      ],
    ];
    for (const [what, answer, outcome] of cases) {
      answering(answer);
      expect((await read()).outcome, what).toBe(outcome);
    }
  });

  test("follows no redirect", async () => {
    // A browser asked for no redirect fails the request when one comes.
    answering((init) =>
      init.redirect === "error"
        ? Promise.reject(new TypeError("unexpected redirect"))
        : Promise.resolve(new Response(STATUS_TEXT)),
    );
    expect((await read()).outcome).toBe("unreachable");
    // And a response that followed one anyway is not the file asked for.
    answering(() => {
      const response = new Response(STATUS_TEXT);
      Object.defineProperty(response, "redirected", { value: true });
      return Promise.resolve(response);
    });
    expect((await read()).outcome).toBe("unreachable");
  });

  test("gives up a body that stalls after its headers when the one deadline passes", async () => {
    const half = new TextEncoder().encode(STATUS_TEXT.slice(0, 100));
    const { stream, seen } = body([half], false);
    answering(() => Promise.resolve(new Response(stream)));
    let outcome: string | undefined;
    void read().then((done) => (outcome = done.outcome));
    await vi.advanceTimersByTimeAsync(READ_WITHIN_MS - 1);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe("unreachable");
    expect(seen.canceled).toBe(true);
  });

  test("refuses a body larger than a file of its kind can be, as it arrives", async () => {
    // Endless kilobytes, with no length declared: read until the cap, no further.
    const kilobyte = new Uint8Array(1024).fill(32);
    const endless = body(Array<Uint8Array>(1000).fill(kilobyte), false);
    answering(() => Promise.resolve(new Response(endless.stream)));
    expect((await read()).outcome).toBe("malformed");
    expect(endless.seen.pulled).toBe(MAX_FILE_BYTES.status / 1024 + 1);
    expect(endless.seen.canceled).toBe(true);

    // A declared length over the cap is refused unread.
    const declared = body([kilobyte], true);
    answering(() =>
      Promise.resolve(
        new Response(declared.stream, {
          headers: { "content-length": String(MAX_FILE_BYTES.status + 1) },
        }),
      ),
    );
    expect((await read()).outcome).toBe("malformed");
    expect(declared.seen.pulled).toBe(0);

    // A file of exactly the cap is read.
    const padded = STATUS_TEXT.padEnd(MAX_FILE_BYTES.status, " ");
    answering(() => Promise.resolve(new Response(padded)));
    expect((await read()).outcome).toBe("read");
  });

  test("a read given up rejects at once, even while its body stalls, and lets the body go", async () => {
    const { stream, seen } = body([], false);
    answering(() => Promise.resolve(new Response(stream)));
    const givenUp = new AbortController();
    const reading = fetchPublishedFile(ADDRESS, STATUS_FILE, givenUp.signal);
    await vi.advanceTimersByTimeAsync(1000);
    givenUp.abort(new Error("left the page"));
    await expect(reading).rejects.toThrow("left the page");
    expect(seen.canceled).toBe(true);
  });
});
