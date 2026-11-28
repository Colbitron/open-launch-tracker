// publishFile against stand-ins for R2's S3-compatible API and Cloudflare's
// purge API on the loopback address: no network. The R2 stand-in checks
// each request's SigV4 signature and body hash itself, as R2 would.
import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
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
  publishFile,
  purgeAddress,
  webCryptoHashes,
} from "../convex/cloudflareTarget";
import {
  readCloudflareSettings,
  signRequest,
  type PublishedFileKind,
} from "../src/cloudflare";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const ZONE = "fedcba9876543210fedcba9876543210";
const SECRET = "test-secret-access-key";
const TOKEN = "test-purge-token";
const SITE = "https://site.example.org";

interface Received {
  server: "r2" | "purge";
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
  signatureValid?: boolean;
}
const received: Received[] = [];

function listen(
  name: Received["server"],
  handle: (request: Received, response: ServerResponse) => Promise<void>,
) {
  return new Promise<{ server: Server; origin: string }>((resolve) => {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const one: Received = {
          server: name,
          method: request.method ?? "",
          path: request.url ?? "",
          headers: request.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        received.push(one);
        void handle(one, response);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, origin: `http://127.0.0.1:${String(port)}` });
    });
  });
}

/** Recomputes the request's signature from what arrived, as R2 would. */
async function signatureValid(request: Received): Promise<boolean> {
  const authorization = request.headers.authorization ?? "";
  const match =
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/auto\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(
      authorization,
    );
  if (!match) return false;
  const [, accessKeyId = "", , signedHeaders = "", signature] = match;
  const bodyHash = createHash("sha256").update(request.body).digest("hex");
  if (request.headers["x-amz-content-sha256"] !== bodyHash) return false;
  const headers = Object.fromEntries(
    signedHeaders
      .split(";")
      .map((name) => [name, String(request.headers[name] ?? "")]),
  );
  const expected = await signRequest(
    {
      method: request.method,
      encodedPath: request.path,
      headers,
      payloadSha256Hex: bodyHash,
    },
    {
      accessKeyId,
      secretAccessKey: SECRET,
      region: "auto",
      service: "s3",
    },
    webCryptoHashes,
  );
  return expected.signature === signature;
}

let r2: { server: Server; origin: string };
let purge: { server: Server; origin: string };

beforeAll(async () => {
  r2 = await listen("r2", async (request, response) => {
    request.signatureValid = await signatureValid(request);
    if (!request.signatureValid || request.path.includes("refused")) {
      response.writeHead(403, { "Content-Type": "application/xml" });
      response.end(
        "<?xml version='1.0' encoding='UTF-8'?><Error><Code>SignatureDoesNotMatch</Code><Message>no</Message></Error>",
      );
      return;
    }
    // A create-only write to a key that is taken, as R2 answers it.
    if (
      request.headers["if-none-match"] === "*" &&
      request.path.includes("taken")
    ) {
      response.writeHead(412, { "Content-Type": "application/xml" });
      response.end(
        "<?xml version='1.0' encoding='UTF-8'?><Error><Code>PreconditionFailed</Code><Message>At least one of the pre-conditions you specified did not hold.</Message></Error>",
      );
      return;
    }
    // Never answers: the client's time limit ends the request.
    if (request.path.includes("silent")) return;
    // A success whose body breaks off: the file is stored all the same.
    if (request.path.includes("cut")) {
      response.writeHead(200, { "Content-Length": "1000" });
      response.write("x");
      setTimeout(() => response.destroy(), 50);
      return;
    }
    response.writeHead(200, { ETag: '"x"' });
    response.end();
  });
  purge = await listen("purge", (request, response) => {
    // Never answers a purge of a file under `silent/`, unless it names an
    // origin it refuses: the client's time limit ends the request.
    if (
      request.body.includes("/silent/") &&
      !request.body.includes("unpurgeable")
    ) {
      return Promise.resolve();
    }
    const allowed =
      request.headers.authorization === `Bearer ${TOKEN}` &&
      !request.body.includes("unpurgeable");
    response.writeHead(allowed ? 200 : 400, {
      "Content-Type": "application/json",
    });
    response.end(
      JSON.stringify(
        allowed
          ? { success: true, errors: [], messages: [], result: { id: ZONE } }
          : {
              success: false,
              errors: [
                {
                  code: 1012,
                  message:
                    'Request must contain one of "purge_everything", "files", "tags", "hosts" or "prefixes"',
                },
              ],
              messages: [],
              result: null,
            },
      ),
    );
    return Promise.resolve();
  });
});

afterAll(() => {
  r2.server.closeAllConnections();
  purge.server.closeAllConnections();
  r2.server.close();
  purge.server.close();
});

beforeEach(() => {
  received.length = 0;
});

function env(): Record<string, string> {
  return {
    R2_ACCOUNT_ID: ACCOUNT,
    R2_BUCKET: "olt-test-published",
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: SECRET,
    CLOUDFLARE_ZONE_ID: ZONE,
    CLOUDFLARE_PURGE_TOKEN: TOKEN,
    PUBLISHED_FILES_ORIGIN: "https://data.example.org",
    SITE_ORIGINS: SITE,
    R2_ENDPOINT: r2.origin,
    CLOUDFLARE_API_BASE_URL: purge.origin,
  };
}

const STATUS = {
  key: "v1/missions/starship-flight-15/status.json",
  kind: "statusFile",
  text: '{"format":"status"}',
} as const;

describe("publishFile", () => {
  test("writes each kind with its headers and a valid signature, then purges its address with no Origin and with the site's", async () => {
    const cases: [PublishedFileKind, string, string][] = [
      ["statusFile", STATUS.key, "max-age=2, stale-while-revalidate=3"],
      [
        "trajectoryFile",
        "v1/missions/starship-flight-15/trajectories-1-0123456789abcd.json",
        "max-age=31536000, immutable",
      ],
      [
        "missionFile",
        "v1/missions/starship-flight-15/mission.json",
        "max-age=60",
      ],
      ["missionList", "v1/missions.json", "max-age=60"],
    ];
    for (const [kind, key, cacheControl] of cases) {
      received.length = 0;
      const outcome = await publishFile(env(), {
        key,
        kind,
        text: '{"a":"é"}',
      });
      expect(outcome).toEqual({
        kind: "written",
        address: `https://data.example.org/${key}`,
      });
      const [put, purged, purgedForSite] = received;
      expect(received).toHaveLength(3);
      expect(put).toMatchObject({
        server: "r2",
        method: "PUT",
        path: `/olt-test-published/${key}`,
        body: '{"a":"é"}',
        signatureValid: true,
      });
      expect(put?.headers["content-type"]).toBe("application/json");
      expect(put?.headers["cache-control"]).toBe(cacheControl);
      expect(put?.headers.authorization).toContain(
        "SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date,",
      );
      for (const one of [purged, purgedForSite]) {
        expect(one).toMatchObject({
          server: "purge",
          method: "POST",
          path: `/client/v4/zones/${ZONE}/purge_cache`,
        });
      }
      expect(JSON.parse(purged?.body ?? "")).toEqual({
        files: [`https://data.example.org/${key}`],
      });
      expect(JSON.parse(purgedForSite?.body ?? "")).toEqual({
        files: [
          {
            url: `https://data.example.org/${key}`,
            headers: { Origin: SITE },
          },
        ],
      });
    }
  });

  test("with two sites, purges the copy with no Origin and then each site's, one request each", async () => {
    const two = {
      ...env(),
      SITE_ORIGINS:
        " https://Site.Example.org, https://other.example.org,https://site.example.org",
    };
    expect(await publishFile(two, STATUS)).toMatchObject({ kind: "written" });
    const address = `https://data.example.org/${STATUS.key}`;
    expect(
      received.slice(1).map((one) => JSON.parse(one.body) as unknown),
    ).toEqual([
      { files: [address] },
      { files: [{ url: address, headers: { Origin: SITE } }] },
      {
        files: [
          { url: address, headers: { Origin: "https://other.example.org" } },
        ],
      },
    ]);

    received.length = 0;
    expect(await purgeAddress(two, STATUS.key)).toEqual({
      kind: "purged",
      address,
    });
    expect(received.map((one) => one.server)).toEqual([
      "purge",
      "purge",
      "purge",
    ]);
  });

  test("makes no request while a setting is missing or malformed", async () => {
    const missing = env();
    delete missing.R2_SECRET_ACCESS_KEY;
    delete missing.PUBLISHED_FILES_ORIGIN;
    expect(await publishFile(missing, STATUS)).toEqual({
      kind: "off",
      reason:
        "Publishing is off: R2_SECRET_ACCESS_KEY and PUBLISHED_FILES_ORIGIN are not set, so nothing is written.",
    });
    expect(await publishFile({}, STATUS)).toMatchObject({ kind: "off" });
    const noSites = env();
    delete noSites.SITE_ORIGINS;
    expect(await publishFile(noSites, STATUS)).toEqual({
      kind: "off",
      reason:
        "Publishing is off: SITE_ORIGINS is not set, so nothing is written. SITE_ORIGINS names the origins of the sites whose pages read the published files, such as https://staging.openlaunchtracker.org; without it a purge could not clear the copy Cloudflare keeps for each of them.",
    });
    for (const sites of [
      "https://site.example.org/",
      "https://site.example.org/app",
      "http://site.example.org",
      "https://site.example.org:8443",
      "https://site.example.org,,https://other.example.org",
      "https://a.example.org,https://b.example.org,https://c.example.org,https://d.example.org,https://e.example.org,https://f.example.org",
    ]) {
      expect(
        await publishFile({ ...env(), SITE_ORIGINS: sites }, STATUS),
      ).toEqual({
        kind: "off",
        reason:
          "Publishing is off: SITE_ORIGINS is not a comma-separated list of 1 to 5 https origins with no port or path, such as https://staging.openlaunchtracker.org, so nothing is written.",
      });
    }
    expect(
      await publishFile(
        { ...env(), R2_ENDPOINT: "https://example.org" },
        STATUS,
      ),
    ).toEqual({
      kind: "off",
      reason:
        "Publishing is off: R2_ENDPOINT is neither the account's own endpoint nor a loopback address, so nothing is written.",
    });
    expect(
      await publishFile(env(), { ...STATUS, key: "v1/../secret.json" }),
    ).toMatchObject({ kind: "refused" });
    expect(await purgeAddress({}, STATUS.key)).toMatchObject({ kind: "off" });
    expect(received).toEqual([]);
  });

  test("reads empty test origins as unset, and lowercases the published origin", () => {
    const read = readCloudflareSettings({
      ...env(),
      R2_ENDPOINT: "",
      CLOUDFLARE_API_BASE_URL: "",
      PUBLISHED_FILES_ORIGIN: "https://Data.Example.ORG/",
    });
    expect(read).toMatchObject({
      enabled: true,
      settings: {
        r2Endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
        apiOrigin: "https://api.cloudflare.com",
        publishedFilesOrigin: "https://data.example.org",
      },
    });
  });

  test("calls a PUT with no status unconfirmed, and a success whose body breaks written", async () => {
    expect(
      await publishFile(
        env(),
        { ...STATUS, key: "v1/missions/silent/status.json" },
        { timeoutMs: 200 },
      ),
    ).toEqual({
      kind: "writeUnconfirmed",
      reason: "no complete answer within 0.2 s",
    });
    expect(received.map((one) => one.server)).toEqual(["r2"]);

    received.length = 0;
    expect(
      await publishFile(env(), {
        ...STATUS,
        key: "v1/missions/cut/status.json",
      }),
    ).toEqual({
      kind: "written",
      address: "https://data.example.org/v1/missions/cut/status.json",
    });
    expect(received.map((one) => one.server)).toEqual(["r2", "purge", "purge"]);
  });

  test("purges nothing when R2 refuses the file", async () => {
    const outcome = await publishFile(env(), {
      ...STATUS,
      key: "v1/missions/refused/status.json",
    });
    expect(outcome).toEqual({
      kind: "notWritten",
      failure: {
        kind: "status",
        status: 403,
        errorCode: "SignatureDoesNotMatch",
      },
    });
    expect(received.map((one) => one.server)).toEqual(["r2"]);

    received.length = 0;
    const wrongSecret = { ...env(), R2_SECRET_ACCESS_KEY: "another-secret" };
    expect(await publishFile(wrongSecret, STATUS)).toMatchObject({
      kind: "notWritten",
    });
    expect(received.map((one) => [one.server, one.signatureValid])).toEqual([
      ["r2", false],
    ]);
  });

  test("sends a create-only write signed with If-None-Match, and reads R2's 412 as a key already taken", async () => {
    const key =
      "v1/missions/starship-flight-15/trajectories-2-0123456789abcd.json";
    const file = { key, kind: "trajectoryFile", text: "{}" } as const;
    expect(await publishFile(env(), { ...file, createOnly: true })).toEqual({
      kind: "written",
      address: `https://data.example.org/${key}`,
    });
    const [put] = received;
    expect(put?.signatureValid).toBe(true);
    expect(put?.headers["if-none-match"]).toBe("*");
    expect(put?.headers.authorization).toContain(
      "SignedHeaders=cache-control;content-type;host;if-none-match;x-amz-content-sha256;x-amz-date,",
    );

    received.length = 0;
    const taken = { ...file, key: key.replace("15", "taken") };
    expect(await publishFile(env(), { ...taken, createOnly: true })).toEqual({
      kind: "alreadyThere",
    });
    expect(received.map((one) => one.server)).toEqual(["r2"]);

    // Without createOnly the header is not sent, so nothing is refused.
    received.length = 0;
    expect(await publishFile(env(), taken)).toMatchObject({
      kind: "written",
    });
    expect(received[0]?.headers["if-none-match"]).toBeUndefined();
  });

  test("reports a purge Cloudflare did not take, which can be retried alone", async () => {
    const outcome = await publishFile(env(), {
      ...STATUS,
      key: "v1/missions/unpurgeable/status.json",
    });
    expect(outcome).toEqual({
      kind: "writtenNotPurged",
      address: "https://data.example.org/v1/missions/unpurgeable/status.json",
      notTaken: [null, SITE].map((origin) => ({
        origin,
        failure: { kind: "status", status: 400, errorCode: 1012 },
      })),
    });
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
    expect(JSON.stringify(outcome)).not.toContain(SECRET);

    received.length = 0;
    expect(await purgeAddress(env(), STATUS.key)).toEqual({
      kind: "purged",
      address: `https://data.example.org/${STATUS.key}`,
    });
    expect(received.map((one) => one.server)).toEqual(["purge", "purge"]);
  });

  test("a site's purge refused while the others are taken is not purged, and every copy is still asked for", async () => {
    const sites = {
      ...env(),
      SITE_ORIGINS: `https://unpurgeable.example.org,${SITE}`,
    };
    const outcome = await publishFile(sites, STATUS);
    expect(outcome).toEqual({
      kind: "writtenNotPurged",
      address: `https://data.example.org/${STATUS.key}`,
      notTaken: [
        {
          origin: "https://unpurgeable.example.org",
          failure: { kind: "status", status: 400, errorCode: 1012 },
        },
      ],
    });
    expect(received.map((one) => one.server)).toEqual([
      "r2",
      "purge",
      "purge",
      "purge",
    ]);
    expect(await purgeAddress(sites, STATUS.key)).toMatchObject({
      kind: "notPurged",
      notTaken: [{ origin: "https://unpurgeable.example.org" }],
    });
  });

  test("sends a purge's copies at once, so an API that never answers costs one time limit, and gives each copy its own failure", async () => {
    const sites = {
      ...env(),
      SITE_ORIGINS: `https://unpurgeable.example.org,${SITE}`,
    };
    const startedAt = performance.now();
    const outcome = await purgeAddress(
      sites,
      "v1/missions/silent/status.json",
      {
        timeoutMs: 1_000,
      },
    );
    const elapsedMs = performance.now() - startedAt;
    const hung = {
      kind: "networkFailure",
      reason: "no complete answer within 1 s",
    };
    // In the order of the setting, the copy with no Origin first, though
    // the refusal came back before either time limit ran out.
    expect(outcome).toEqual({
      kind: "notPurged",
      address: "https://data.example.org/v1/missions/silent/status.json",
      notTaken: [
        { origin: null, failure: hung },
        {
          origin: "https://unpurgeable.example.org",
          failure: { kind: "status", status: 400, errorCode: 1012 },
        },
        { origin: SITE, failure: hung },
      ],
    });
    expect(received.map((one) => one.server)).toEqual([
      "purge",
      "purge",
      "purge",
    ]);
    // One time limit, not one for each of the two that hung: sent one
    // after the other they would take at least two, 2 s. The upper bound
    // leaves most of a second for load from checks run in parallel.
    expect(elapsedMs).toBeGreaterThanOrEqual(990);
    expect(elapsedMs).toBeLessThan(1_900);
  });
});
