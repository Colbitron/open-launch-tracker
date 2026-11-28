// The probe against stand-ins for R2's S3-compatible API and Cloudflare's
// purge API on the loopback address: no network. The client's own tests
// (cloudflare-target.test.ts) check the signing and each answer; these
// check that the probe writes and purges its one key only.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import {
  PROBE_KEY,
  run,
  runProbe,
  withoutSettingValues,
} from "../convex/cloudflareProbe";

interface Received {
  server: "r2" | "purge";
  method: string;
  path: string;
  cacheControl: string | undefined;
  body: string;
}
const received: Received[] = [];

function listen(name: Received["server"], answer: string) {
  return new Promise<{ server: Server; origin: string }>((resolve) => {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push({
          server: name,
          method: request.method ?? "",
          path: request.url ?? "",
          cacheControl: request.headers["cache-control"],
          body: Buffer.concat(chunks).toString("utf8"),
        });
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(answer);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, origin: `http://127.0.0.1:${String(port)}` });
    });
  });
}

let r2: { server: Server; origin: string };
let purge: { server: Server; origin: string };

beforeAll(async () => {
  r2 = await listen("r2", "");
  purge = await listen(
    "purge",
    JSON.stringify({ success: true, errors: [], messages: [], result: {} }),
  );
});

afterAll(() => {
  r2.server.close();
  purge.server.close();
});

beforeEach(() => {
  received.length = 0;
});

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const ZONE = "fedcba9876543210fedcba9876543210";
const SITE = "https://staging.openlaunchtracker.org";

function env(): Record<string, string> {
  return {
    R2_ACCOUNT_ID: ACCOUNT,
    R2_BUCKET: "olt-test-published",
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret-access-key",
    CLOUDFLARE_ZONE_ID: ZONE,
    CLOUDFLARE_PURGE_TOKEN: "test-purge-token",
    PUBLISHED_FILES_ORIGIN: "https://data.example.org",
    SITE_ORIGINS: SITE,
    R2_ENDPOINT: r2.origin,
    CLOUDFLARE_API_BASE_URL: purge.origin,
  };
}

const NOW_MS = Date.UTC(2026, 10, 16, 12, 0, 0);
const TEXT =
  '{"probe":"Open Launch Tracker","time":"2026-11-16T12:00:00.000Z"}';

describe("cloudflareProbe", () => {
  test("with no arguments, writes exactly its key and purges exactly its address, as the publisher does", async () => {
    const result = await runProbe(
      env(),
      NOW_MS,
      {},
      { clock: () => NOW_MS + 250 },
    );
    const address = `https://data.example.org/${PROBE_KEY}`;
    expect(result).toEqual({
      outcome: { kind: "written", address },
      key: "probe/probe.json",
      fileKind: "statusFile",
      purge: true,
      purgeOrigin: null,
      bytes: 65,
      time: "2026-11-16T12:00:00.000Z",
      answeredAt: "2026-11-16T12:00:00.250Z",
    });
    expect(received).toEqual([
      {
        server: "r2",
        method: "PUT",
        path: "/olt-test-published/probe/probe.json",
        cacheControl: "max-age=2, stale-while-revalidate=3",
        body: TEXT,
      },
      {
        server: "purge",
        method: "POST",
        path: `/client/v4/zones/${ZONE}/purge_cache`,
        cacheControl: undefined,
        body: JSON.stringify({ files: [address] }),
      },
      {
        server: "purge",
        method: "POST",
        path: `/client/v4/zones/${ZONE}/purge_cache`,
        cacheControl: undefined,
        body: JSON.stringify({
          files: [{ url: address, headers: { Origin: SITE } }],
        }),
      },
    ]);
    // Convex rejects any argument the validator does not name. The
    // registered function's `exportArgs` is not in its public type.
    const registered = run as unknown as { exportArgs(): string };
    expect(
      Object.keys(
        (JSON.parse(registered.exportArgs()) as { value: object }).value,
      ),
    ).toEqual(["name", "fileKind", "purge", "purgeOrigin"]);
  });

  // For the cache measurement (README, "The cache measurement"): kept for as
  // long as the probe keeps these options.
  test("for the measurement, writes probe/<name>.json with a trajectory file's lifetime and no purge", async () => {
    const result = await runProbe(
      env(),
      NOW_MS,
      { name: "m-trajectory-1", fileKind: "trajectoryFile", purge: false },
      { clock: () => NOW_MS },
    );
    expect(result).toMatchObject({
      outcome: {
        kind: "writtenNoPurgeAsked",
        address: "https://data.example.org/probe/m-trajectory-1.json",
      },
      key: "probe/m-trajectory-1.json",
      fileKind: "trajectoryFile",
      purge: false,
    });
    expect(received).toEqual([
      {
        server: "r2",
        method: "PUT",
        path: "/olt-test-published/probe/m-trajectory-1.json",
        cacheControl: "max-age=31536000, immutable",
        body: TEXT,
      },
    ]);
    // A name that could leave probe/ is refused before any request.
    for (const name of ["../missions", "a/b", "A", "", "x".repeat(41)]) {
      await expect(runProbe(env(), NOW_MS, { name })).rejects.toThrow(
        "Nothing was written",
      );
    }
    expect(received).toHaveLength(1);
  });

  // Kept as the test above is.
  test("for the measurement, purges as the publisher does and then once more naming an Origin, as Cloudflare's API reference gives it", async () => {
    // An origin SITE_ORIGINS does not name, which the publisher's purge
    // would leave.
    const origin = "https://preview.openlaunchtracker.org";
    const result = await runProbe(env(), NOW_MS, {
      name: "m-origin",
      purgeOrigin: origin,
    });
    const address = "https://data.example.org/probe/m-origin.json";
    expect(result).toMatchObject({
      outcome: { kind: "written", address },
      purge: true,
      purgeOrigin: origin,
    });
    expect(
      received.map(({ server, method, body }) => [server, method, body]),
    ).toEqual([
      ["r2", "PUT", TEXT],
      ["purge", "POST", JSON.stringify({ files: [address] })],
      [
        "purge",
        "POST",
        JSON.stringify({
          files: [{ url: address, headers: { Origin: SITE } }],
        }),
      ],
      [
        "purge",
        "POST",
        JSON.stringify({
          files: [{ url: address, headers: { Origin: origin } }],
        }),
      ],
    ]);
    for (const purgeOrigin of [
      "https://staging.openlaunchtracker.org/",
      "https://staging.openlaunchtracker.org.evil.example",
      "https://example.org",
      "http://staging.openlaunchtracker.org",
    ]) {
      await expect(
        runProbe(env(), NOW_MS, { purgeOrigin }),
        purgeOrigin,
      ).rejects.toThrow("Nothing was written");
    }
    await expect(
      runProbe(env(), NOW_MS, { purgeOrigin: origin, purge: false }),
    ).rejects.toThrow("purge is false");
    expect(received).toHaveLength(4);
  });

  test("makes no request while a setting is missing", async () => {
    const missing = env();
    delete missing.CLOUDFLARE_PURGE_TOKEN;
    expect(await runProbe(missing, NOW_MS)).toMatchObject({
      outcome: {
        kind: "off",
        reason:
          "Publishing is off: CLOUDFLARE_PURGE_TOKEN is not set, so nothing is written.",
      },
      key: PROBE_KEY,
    });
    expect(await runProbe({}, NOW_MS)).toMatchObject({
      outcome: { kind: "off" },
    });
    expect(await runProbe(missing, NOW_MS, { purge: false })).toMatchObject({
      outcome: { kind: "off" },
    });
    expect(received).toEqual([]);
  });

  test("keeps setting values out of a failure's reason", () => {
    const reason = `error sending request for url (https://${ACCOUNT}.r2.cloudflarestorage.com/olt-test-published/probe/probe.json), zone ${ZONE}`;
    expect(
      withoutSettingValues(
        { kind: "writeUnconfirmed", reason },
        { ...env(), R2_ENDPOINT: "" },
      ),
    ).toEqual({
      kind: "writeUnconfirmed",
      reason:
        "error sending request for url ([R2_ENDPOINT]/[R2_BUCKET]/probe/probe.json), zone [CLOUDFLARE_ZONE_ID]",
    });
    // A purge's, as the publisher's alert prints it, for each copy.
    const address = `https://data.example.org/${PROBE_KEY}`;
    expect(
      withoutSettingValues(
        {
          kind: "notPurged",
          address,
          notTaken: [
            { origin: SITE, failure: { kind: "networkFailure", reason } },
          ],
        },
        { ...env(), R2_ENDPOINT: "" },
      ),
    ).toEqual({
      kind: "notPurged",
      address,
      notTaken: [
        {
          origin: SITE,
          failure: {
            kind: "networkFailure",
            reason:
              "error sending request for url ([R2_ENDPOINT]/[R2_BUCKET]/probe/probe.json), zone [CLOUDFLARE_ZONE_ID]",
          },
        },
      ],
    });
  });

  // Permanent, not a steering test: what the probe returns is printed
  // where anyone running it can read it, so no setting's value may reach it.
  // In Node a refused connection's reason is only "fetch failed", so this
  // guards the result as a whole, not the scrub itself; the test above
  // covers the scrub.
  test("returns no setting's value when R2 cannot be reached", async () => {
    const closed = await new Promise<string>((resolve) => {
      const server = createServer();
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => {
          resolve(`http://127.0.0.1:${String(port)}`);
        });
      });
    });
    const settings = { ...env(), R2_ENDPOINT: closed };
    const result = await runProbe(settings, NOW_MS);
    expect(result.outcome.kind).toBe("writeUnconfirmed");
    const returned = JSON.stringify(result);
    for (const [name, value] of Object.entries(settings)) {
      expect(returned, name).not.toContain(value);
    }
    expect(received).toEqual([]);
  });
});
