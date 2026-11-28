// The CelesTrak job on Convex's local backend: celestrak:fetchOrbitData
// through the real functions, against a stand-in for CelesTrak on the
// loopback address, over a launch put in the table the Launch Library 2 job
// stores. The answers are the real excerpt of 2026-11-17, sent compressed
// when the request asks for it, and CelesTrak's real "no data" body. Run
// with `pnpm test:real-backend`; see the package README.
import { gzipSync } from "node:zlib";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  test,
} from "vitest";
import { internal } from "../../convex/_generated/api";
import {
  REAL_NO_DATA_BODY,
  realGpExcerpt2026157,
} from "../../src/celestrak/real-gp-excerpt";
import { readLaunchLibrary2Launches } from "../../src/launch-library-2";
import { flight15Page } from "../../src/launch-library-2/test-launches";
import { Deployment } from "./deployment";
import { StandIn } from "./stand-ins";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const celestrak = new StandIn();
const DAY = 24 * 3600 * 1000;
const path = (designator: string) =>
  `/NORAD/elements/gp-first.php?INTDES=${designator}&FORMAT=CSV`;

const flight15 = (() => {
  const result = readLaunchLibrary2Launches(flight15Page);
  if (result.outcome !== "read") throw new Error("Flight 15 does not read.");
  const [launch] = result.value.launches;
  if (!launch) throw new Error("No Flight 15 launch.");
  return launch;
})();

/** A launch as the Launch Library 2 job would have stored it, its mission named `missionName` if given. */
async function storeLaunch(
  designator: string,
  tZeroAgoMs: number,
  missionName?: string,
) {
  const id = `00000000-0000-4000-8000-${designator.replace("-", "").padStart(12, "0")}`;
  if (!flight15.mission) throw new Error("Flight 15 has no mission.");
  await deployment.insert("launchLibrary2Launches", [
    {
      launchId: id,
      launch: {
        ...flight15,
        id,
        name: `Falcon 9 Block 5 | ${missionName ?? `Invented launch ${designator}`}`,
        scheduledTZeroMs: Date.now() - tZeroAgoMs,
        launchDesignator: designator,
        mission:
          missionName === undefined
            ? flight15.mission
            : {
                ...flight15.mission,
                name: missionName,
                type: "Government/Top Secret",
              },
      },
      changedIn: "previous",
      changedByTriedAt: 1,
      firstSeenAt: 1,
      changedAt: 1,
    },
  ]);
}
const run = () => deployment.action(internal.celestrak.fetchOrbitData, {});

beforeAll(async () => {
  await celestrak.listen();
});

afterAll(async () => {
  await deployment.setEnv({
    CELESTRAK_FETCHING: null,
    CELESTRAK_BASE_URL: null,
  });
  await celestrak.close();
});

beforeEach(async () => {
  // The base address first, so no setting below can reach the real host.
  await deployment.setEnv({ CELESTRAK_BASE_URL: celestrak.origin });
  await deployment.setEnv({ CELESTRAK_FETCHING: "on" });
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  celestrak.reset();
});

afterEach(() => {
  expect(celestrak.unexpected.map((request) => request.path)).toEqual([]);
});

describe("the CelesTrak job", () => {
  test("one run asks for one launch's GP data compressed, reads it, stores it, and the next asks nothing; a classified launch is recorded as skipped and never asked", async () => {
    await storeLaunch("2026-157", 4 * DAY);
    await storeLaunch("2026-160", 3.5 * DAY, "USSF-627");
    celestrak.queue(path("2026-157"), () => ({
      status: 200,
      body: gzipSync(realGpExcerpt2026157),
      headers: {
        "Content-Type": "text/plain; charset=UTF-8",
        "Content-Encoding": "gzip",
      },
    }));
    expect(await run()).toMatchObject({
      fetched: true,
      designator: "2026-157",
      outcome: "read",
      state: "haveData",
      elementSetsStored: 2,
      stopped: false,
    });
    const [request] = celestrak.requestsFor(path("2026-157"));
    expect(request?.headers["accept-encoding"]).toContain("gzip");
    expect(request?.headers["user-agent"]).toBe("OpenLaunchTracker/0.1");
    expect(await deployment.all("celestrakRawAnswers")).toMatchObject([
      {
        designator: "2026-157",
        status: 200,
        bytes: realGpExcerpt2026157.length,
      },
    ]);
    expect(await deployment.all("celestrakElementSets")).toMatchObject([
      { launchDesignator: "2026-157", elementSet: { catalogNumber: 69943 } },
      { launchDesignator: "2026-157", elementSet: { catalogNumber: 69944 } },
    ]);
    expect(await deployment.all("alerts")).toEqual([]);
    expect(await deployment.all("celestrakLaunchQueries")).toMatchObject([
      {
        designator: "2026-160",
        state: "skipped",
        lastTriedAt: null,
        skip: { kind: "classified" },
      },
      { designator: "2026-157", state: "haveData" },
    ]);
    expect(await run()).toMatchObject({ fetched: false });
    expect(celestrak.received).toHaveLength(1);
  });

  test("a 404 stops the source with an urgent alert, and nothing more is asked until the maintainer clears it", async () => {
    await storeLaunch("2026-228", 4 * DAY);
    celestrak.queue(path("2026-228"), () => ({
      status: 404,
      body: REAL_NO_DATA_BODY,
      headers: { "Content-Type": "text/plain; charset=UTF-8" },
    }));
    expect(await run()).toMatchObject({
      outcome: "notFound",
      state: "noData",
      stopped: true,
    });
    expect(await deployment.all("alerts")).toMatchObject([
      { source: "celestrak", kind: "stoppedOnAnswer", severity: 0 },
    ]);
    expect(
      (await deployment.all("sourceStops")).filter(
        (stop) => stop.clearedAt === null,
      ),
    ).toMatchObject([{ source: "celestrak" }]);
    expect(await run()).toMatchObject({ fetched: false });
    expect(celestrak.received).toHaveLength(1);
  });
});
