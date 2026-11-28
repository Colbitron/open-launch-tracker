// A flown mission's own measured orbit, on the in-memory deployment in
// fake-convex.ts: the CelesTrak job asked once by hand for the launch
// sl-10-42's record names (`celestrak:fetchForMission`), and the
// publisher's second stage of sl-10-42 corrected to it and republished as
// upgraded; Starship Flight 15, whose record names no launch, untouched. No
// network: fetch is a stub, answered with invented first element sets of
// 2026-157, and a bucket that takes every write.
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import type { PublishReport } from "../convex/publisher";
import { FakeConvex } from "./fake-convex";

const R2 = "http://127.0.0.1:9001";
const BUCKET = "olt-test-published";
/** sl-10-42's T-zero, as its record gives it. */
const T_ZERO = Date.parse("2026-07-09T09:25:43Z");
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-19T06:00:00Z");

/**
 * Invented: three Starlink satellites' first sets, 20 hours after
 * sl-10-42's T-zero, near 280 km at 53.16°, in the header and form of
 * CelesTrak's CSV (src/celestrak/real-gp-excerpt.ts). None is a real set.
 */
const INVENTED_FIRST_SETS =
  "OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DDOT,MEAN_MOTION_DOT\r\n" +
  "STARLINK-90001,2026-157A,2026-07-10T05:20:00.000000,15.9700,.00060,53.1600,120.0000,90.0000,270.0000,0,U,900001,999,13,.1E-3,0,.1E-3\r\n" +
  "STARLINK-90002,2026-157B,2026-07-10T05:25:43.000000,15.9750,.00055,53.1580,120.0100,91.0000,269.0000,0,U,900002,999,13,.1E-3,0,.1E-3\r\n" +
  "STARLINK-90003,2026-157C,2026-07-10T05:30:00.000000,15.9800,.00065,53.1620,120.0200,92.0000,268.0000,0,U,900003,999,13,.1E-3,0,.1E-3\r\n";

let convex: FakeConvex;
let objects: Map<string, string>;
let requests: string[];
const read = vi.fn<(name: string) => void>();

beforeEach(() => {
  // The publisher's own waits run on the real clock; only its present is set.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({
    CELESTRAK_FETCHING: "on",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET: BUCKET,
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret",
    CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
    CLOUDFLARE_PURGE_TOKEN: "test-token",
    PUBLISHED_FILES_ORIGIN: "https://data.example.org",
    SITE_ORIGINS: "https://site.example.org",
    R2_ENDPOINT: R2,
    CLOUDFLARE_API_BASE_URL: "http://127.0.0.1:9002",
  })) {
    vi.stubEnv(name, value);
  }
  objects = new Map();
  requests = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.startsWith("https://celestrak.org/")) {
      requests.push(url);
      return Promise.resolve(
        new Response(INVENTED_FIRST_SETS, {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=UTF-8" },
        }),
      );
    }
    if (url.startsWith(`${R2}/${BUCKET}/`)) {
      objects.set(
        url.slice(`${R2}/${BUCKET}/`.length),
        new TextDecoder().decode(init.body as Uint8Array),
      );
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ success: true, errors: [] }), {
        status: 200,
      }),
    );
  });
  convex = new FakeConvex();
  read.mockClear();
  const query = convex.query.bind(convex);
  vi.spyOn(convex, "query").mockImplementation((reference, args) => {
    read(getFunctionName(reference as FunctionReference<"query", "internal">));
    return query(reference, args);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const fetchFor = (missionId: string) =>
  convex.action(internal.celestrak.fetchForMission, { missionId }) as Promise<{
    fetched: boolean;
    reason?: string;
    state?: string;
  }>;
const publish = async (missionId: string) =>
  (await convex.action(internal.publisher.publishNow, {
    missionId,
  })) as PublishReport;
const trajectoryKeys = (missionId: string) =>
  [...objects.keys()].filter((key) =>
    key.startsWith(`v1/missions/${missionId}/trajectories-`),
  );
const json = (key: string) => JSON.parse(objects.get(key) ?? "null") as never;

describe("a flown mission's own measured orbit", () => {
  test("asked once by hand for sl-10-42's own launch, it corrects the second stage alone, which is republished as upgraded", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    // Before the measured orbit: the files the site's build makes too, the
    // same trajectory file as packages/site/published-bytes.test.ts pins.
    expect((await publish("sl-10-42")).orbitCorrection).toBeNull();
    expect(trajectoryKeys("sl-10-42")).toEqual([
      "v1/missions/sl-10-42/trajectories-1-04f7bfd40feda8.json",
    ]);
    expect(objects.get("v1/missions/sl-10-42/mission.json")).not.toContain(
      "orbitFromMeasurement",
    );

    // One request, gp-first.php for the record's 2026-157; never again.
    expect(await fetchFor("sl-10-42")).toMatchObject({
      fetched: true,
      state: "haveData",
    });
    expect(requests).toEqual([
      "https://celestrak.org/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
    ]);
    const [document] = convex.db.all("celestrakMeasuredOrbits");
    expect(document).toMatchObject({
      designator: "2026-157",
      launchId: "62d4cd48-ed28-418b-b58c-526781a50a39",
      spacexLink: "sl-10-42",
      name: "Starlink Group 10-42",
      padSiteId: "slc-40",
      tZeroMs: T_ZERO,
      notUsable: null,
      measured: { elementSetCount: 3 },
    });
    vi.setSystemTime(NOW + 3 * HOUR);
    expect(await fetchFor("sl-10-42")).toMatchObject({ fetched: false });
    expect(requests).toHaveLength(1);
    // The backfill makes the same document from the record, not from Launch
    // Library 2's store, which has no such launch.
    expect(
      await convex.mutation(
        internal.celestrakRecords.backfillMeasuredOrbits,
        {},
      ),
    ).toMatchObject({ launches: [{ written: false, notUsable: null }] });

    // The next publish corrects the second stage: a new trajectory file,
    // the second stage alone upgraded, and the page's key.
    const after = await publish("sl-10-42");
    expect(after.orbitCorrection).toMatchObject({
      designator: "2026-157",
      corrected: true,
    });
    const keys = trajectoryKeys("sl-10-42");
    expect(keys).toHaveLength(2);
    const status = json("v1/missions/sl-10-42/status.json") as {
      trajectoryFile: {
        path: string;
        revision: number;
        upgraded: { vehicleId: string; revision: number }[];
      };
    };
    expect(status.trajectoryFile.revision).toBe(2);
    expect(status.trajectoryFile.upgraded).toEqual([
      { vehicleId: "upper-stage", revision: 2 },
    ]);
    expect(
      (json("v1/missions/sl-10-42/mission.json") as Record<string, unknown>)
        .orbitFromMeasurement,
    ).toEqual({ by: "celestrak", epoch: "2026-07-10T05:25:43.000Z" });
    // Nothing changed since: the next publish writes nothing.
    const again = await publish("sl-10-42");
    expect(again.outcome).toBe("unchanged");
  }, 60_000);

  test("Starship Flight 15, whose record names no launch of its own, reads no measured orbit and is published as before", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    // A measured orbit stored for Flight 15's launch, linked to it.
    await convex.db.ctx().db.insert("celestrakMeasuredOrbits", {
      designator: "2026-256",
      launchId: "invented",
      query: "first",
      tZeroMs: Date.parse("2026-11-13T22:47:36Z"),
      spacexLink: "starship-flight-15",
      name: "Starship Flight 15",
      padSiteId: "starbase-pad-2",
      measured: {
        launchDesignator: "2026-256",
        perigeeAltitudeM: 150_000,
        apogeeAltitudeM: 200_000,
        inclinationRad: 0.5,
        ascendingNodeRightAscensionRad: 1,
        epochMs: Date.parse("2026-11-14T12:00:00Z"),
        elementSetCount: 1,
      },
      notUsable: null,
      madeAt: NOW,
    });
    expect(await fetchFor("starship-flight-15")).toMatchObject({
      fetched: false,
    });
    expect(requests).toEqual([]);
    const report = await publish("starship-flight-15");
    expect(report.outcome).toBe("published");
    expect(report.orbitCorrection).toBeNull();
    expect(read.mock.calls.map(([name]) => name)).not.toContain(
      "celestrakRecords:ownMeasuredOrbit",
    );
    expect(trajectoryKeys("starship-flight-15")).toEqual([
      "v1/missions/starship-flight-15/trajectories-1-0f47e55a729069.json",
    ]);
  }, 60_000);
});
