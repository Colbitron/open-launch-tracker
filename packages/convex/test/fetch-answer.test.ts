// fetchAnswer against small servers on the loopback address: no network.
// Node's fetch stands in for Convex's runtime, which the README's local run
// exercised against the stand-in.
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fetchAnswer } from "../convex/fetchAnswer";

const USER_AGENT =
  "OpenLaunchTracker/0.1 test (+https://openlaunchtracker.org)";
const limits = { userAgent: USER_AGENT, timeoutMs: 1000, maxBytes: 1000 };

/** Requests each server received, by its port. */
const received = new Map<
  number,
  { path: string; userAgent: string | undefined }[]
>();

function listen(handle: (path: string, response: ServerResponse) => void) {
  return new Promise<{ server: Server; port: number }>((resolve) => {
    const server = createServer((request, response) => {
      const { port } = server.address() as AddressInfo;
      received.get(port)?.push({
        path: request.url ?? "",
        userAgent: request.headers["user-agent"],
      });
      handle(request.url ?? "", response);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      received.set(port, []);
      resolve({ server, port });
    });
  });
}

let source: { server: Server; port: number };
let elsewhere: { server: Server; port: number };

beforeAll(async () => {
  elsewhere = await listen((_path, response) => {
    response.end("{}");
  });
  source = await listen((path, response) => {
    const status = /^\/status\/(\d{3})$/.exec(path)?.[1];
    if (status !== undefined) {
      response.writeHead(Number(status), { "Retry-After": "120" });
      response.end("not for a reader");
      return;
    }
    switch (path) {
      case "/ok":
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end('{"ok":true}');
        return;
      case "/redirect":
        response.writeHead(302, {
          Location: `http://127.0.0.1:${String(elsewhere.port)}/stolen`,
        });
        response.end();
        return;
      case "/slow":
        setTimeout(() => response.end("{}"), 3000);
        return;
      case "/declared-large":
        response.writeHead(200, { "Content-Length": "5000" });
        response.end("x".repeat(5000));
        return;
      case "/streamed-large":
        response.writeHead(200);
        for (let index = 0; index < 50; index += 1)
          response.write("x".repeat(100));
        response.end();
        return;
      case "/gzip-bomb": {
        const compressed = gzipSync(Buffer.from("x".repeat(100_000)));
        response.writeHead(200, {
          "Content-Encoding": "gzip",
          "Content-Length": String(compressed.byteLength),
        });
        response.end(compressed);
        return;
      }
      default:
        response.writeHead(404);
        response.end();
    }
  });
});

afterAll(() => {
  source.server.close();
  elsewhere.server.close();
});

const at = (path: string) => `http://127.0.0.1:${String(source.port)}${path}`;

describe("fetchAnswer", () => {
  test("reads a success and sends the User-Agent", async () => {
    const answer = await fetchAnswer(at("/ok"), limits);
    expect(answer.kind).toBe("body");
    if (answer.kind === "body") {
      expect(new TextDecoder().decode(answer.bytes)).toBe('{"ok":true}');
    }
    expect(received.get(source.port)?.at(-1)).toEqual({
      path: "/ok",
      userAgent: USER_AGENT,
    });
  });

  test("returns every other status class with its headers, never its body", async () => {
    for (const status of [404, 429, 403, 503, 400]) {
      const answer = await fetchAnswer(at(`/status/${String(status)}`), limits);
      expect(answer).toEqual({
        kind: "status",
        status,
        retryAfter: "120",
        location: null,
      });
    }
  });

  test("never follows a redirect: the other server receives nothing", async () => {
    const answer = await fetchAnswer(at("/redirect"), limits);
    expect(answer).toEqual({
      kind: "status",
      status: 302,
      retryAfter: null,
      location: `http://127.0.0.1:${String(elsewhere.port)}/stolen`,
    });
    expect(received.get(elsewhere.port)).toEqual([]);
  });

  test("gives up at its time limit", async () => {
    const started = Date.now();
    const answer = await fetchAnswer(at("/slow"), {
      ...limits,
      timeoutMs: 200,
    });
    expect(answer).toEqual({
      kind: "networkFailure",
      reason: "no complete answer within 0.2 s",
    });
    expect(Date.now() - started).toBeLessThan(2500);
  });

  test("stops at its size limit, declared, streamed, or after decompression", async () => {
    for (const path of ["/declared-large", "/streamed-large", "/gzip-bomb"]) {
      expect(await fetchAnswer(at(path), limits)).toEqual({
        kind: "tooLarge",
        maxBytes: 1000,
      });
    }
  });
});
