// A generated Starship's in-flight upgrade, end to end on the in-memory
// deployment in fake-convex.ts: Flight 16's record as the generation job
// stores it, drawn only to hot staging; the cron's ask of CelesTrak's
// supplemental index, then of the file it names; the publisher's full
// course while the mission is Active, credited to SpaceX's figures; Launch
// Library 2's report of the ship's loss and its withdrawal; another
// launch's official sets, under the number the figures carry, changing
// nothing; and the next Starship taking Flight 16's orbit. No network:
// fetch is a stub. The index page is CelesTrak's, trimmed; the figures are
// invented, in the form of CelesTrak's file, and carry the provisional
// number 2026-292B, which here belongs to another stored launch. Flight 16
// has a hand-written record, which the publisher would take instead, so
// the generated record is kept under another link.
import {
  drawAscentToStaging,
  layLaunchDirectionAndOrbit,
  readMissionPlan,
  type GeneratedMissionRecord,
} from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  FLIGHTS,
  REFERENCES,
  upcomingFlight,
} from "../../flight-model/src/testing/starship-flights";
import { internal } from "../convex/_generated/api";
import type { PublishReport } from "../convex/publisher";
import {
  launchWithMeasuredOrbitOf,
  type MeasuredOrbitForRule1,
} from "../src/celestrak/measured-orbit";
import { FakeConvex } from "./fake-convex";

const R2 = "http://127.0.0.1:9001";
const BUCKET = "olt-test-published";
const LINK = "starship-flight-16-generated";
const LAUNCH_ID = "82873f6f-dc68-46bd-a3cb-456a3871ed27";
const OTHER_LAUNCH_ID = "00000000-0000-4000-8000-000000000292";
const T_ZERO = Date.parse(FLIGHTS[16].tZeroUtc);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** CelesTrak's supplemental index page, as saved on 2026-12-22, trimmed to three rows. */
const INDEX = `<table class="center outline striped" cellpadding=3 style="max-width: 600px;">
	<thead>
	  <tr class=header>
	    <th>Supplemental GP Data</th>
	  </tr>
  </thead>
  <tbody>
	  <tr>
	    <td class=center>Starlink <a title="SupGP (CSV) Data" href="sup-gp.php?FILE=starlink&FORMAT=csv"><i class="fas fa-file-alt"></i></a></td>
	  </tr>
  		  <tr>
	    <td class=center><a target=spacex title="SpaceX Launches" href="https://spacex.com/launches/sl-31-3">Starlink G31-3 Post-Deployment</a> <a title="SupGP (CSV) Data" href="sup-gp.php?FILE=starlink-g31-3&FORMAT=csv"><i class="fas fa-file-alt"></i></a> <a title="Table" href="table.php?FILE=starlink-g31-3&FORMAT=csv"><i class="fas fa-table"></i></a><br>Derived from a post-deployment Starlink-G31-3 state vector, provided by SpaceX.
SupGP data is provided for the entire stack, as well as one for a single satellite.<br>
Deploy: 2026-12-21 22:15:53.810 UTC.
</td>
	  </tr>
	  <tr>
	    <td class=center><a target=spacex title="SpaceX Launches" href="https://spacex.com/launches/sl-15-21">Starlink G15-21 Pre-Launch</a> <a title="SupGP (CSV) Data" href="sup-gp.php?FILE=starlink-g15-21&FORMAT=csv"><i class="fas fa-file-alt"></i></a>
</td>
	  </tr>
  </tbody>
</table>`;

/** Invented figures in the form of CelesTrak's supplemental CSV, about 262 by 276 km at 30.6°. */
const FIGURES =
  "OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT,RMS,DATA_SOURCE\r\n" +
  "STARLINK-G31-3 SINGLE,2026-292B,2026-12-21T22:10:00.000000,16.01800000,.0011000,30.6000,188.9000,12.0000,340.0000,0,C,79001,0,1,.1E-2,.6E-2,0,0.2,INVENTED-SV\r\n";

let convex: FakeConvex;
let objects: Map<string, string>;
let requests: string[];
/** What CelesTrak answers the supplemental file with. */
let fileStatus: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T_ZERO + 30 * MINUTE);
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
  fileStatus = 200;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.startsWith("https://celestrak.org/")) {
      requests.push(url);
      const file = url.includes("sup-gp.php");
      return Promise.resolve(
        new Response(file ? FIGURES : INDEX, {
          status: file ? fileStatus : 200,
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Flight 16's record as the generation job makes it before launch: no earlier flight matches, so rule 3 draws it to hot staging. */
function generatedRecordText(): string {
  const { record } = upcomingFlight(16);
  const relinked = {
    ...record,
    mission: { ...(record.mission as object), spacexLink: LINK },
    tZero: {
      ...(record.tZero as object),
      source: `https://ll.thespacedevs.com/2.3.0/launches/${LAUNCH_ID}/`,
    },
  } as GeneratedMissionRecord;
  const plan = readMissionPlan(relinked, REFERENCES);
  const laid = layLaunchDirectionAndOrbit(
    { record: relinked, plan },
    {
      launchesWithMeasuredOrbits: [],
      starship: { returnSite: "Mechazilla", starlinkGroup: 31 },
    },
    REFERENCES,
  );
  if (laid.refused) throw new Error("Refused.");
  const staged = drawAscentToStaging(
    laid,
    { launchId: LAUNCH_ID, orbitType: "LEO" },
    REFERENCES,
  );
  if (staged.refused || !staged.drawn) throw new Error("Not drawn.");
  const kept = {
    ...staged.record,
    generated: {
      ...(staged.record.generated as Record<string, unknown>),
      fromHistory: false,
    },
  };
  return `${JSON.stringify(kept, null, 2)}\n`;
}

/** A launch as the Launch Library 2 job stores it. */
function storedLaunch(
  overrides: Record<string, unknown>,
  shipLanded: boolean | null,
) {
  return {
    id: LAUNCH_ID,
    name: "Starship | Starlink Group 31-3 (Starship Flight 16)",
    status: { id: 9, name: "Payload Deployed" },
    lastUpdatedMs: T_ZERO,
    scheduledTZeroMs: T_ZERO + 1000,
    scheduledTZeroPrecision: { id: 0, name: "Second" },
    launchWindow: { openMs: T_ZERO - 14 * MINUTE, closeMs: T_ZERO + HOUR },
    pad: {
      id: 235,
      name: "Orbital Launch Pad 2",
      latitudeDegrees: 25.99677,
      longitudeDegrees: -97.15799,
    },
    rocketName: "Starship",
    mission: {
      name: "Starlink Group 31-3 (Starship Flight 16)",
      orbit: { id: 8, name: "Low Earth Orbit", abbrev: "LEO" },
      type: "Communications",
    },
    spaceXInfoUrls: [`https://www.spacex.com/launches/${LINK}`],
    spaceXUpdateUrls: [],
    failReason: null,
    stages: [
      {
        stageKind: "launcherStage",
        serialNumber: null,
        landing: null,
      },
      {
        stageKind: "spacecraftStage",
        serialNumber: null,
        landing: {
          attempted: true,
          succeeded: shipLanded,
          description: "",
          location: null,
          type: null,
          downrangeDistanceKm: null,
        },
      },
    ],
    launchDesignator: "2026-291",
    ...overrides,
  };
}

/** Publishes the mission, Launch Library 2's launches read just before. */
const publish = async () => {
  await convex.db.transaction(async () => {
    const { db } = convex.db.ctx();
    for (const state of convex.db.all("launchLibrary2QueryStates")) {
      await db.patch(state._id, { storedFetchedAt: Date.now() - MINUTE });
    }
  });
  return (await convex.action(internal.publisher.publishNow, {
    missionId: LINK,
  })) as PublishReport;
};
const missionFile = () =>
  JSON.parse(objects.get(`v1/missions/${LINK}/mission.json`) ?? "null") as {
    drawnOnlyToStaging?: true;
    reportedNotSuccessful?: { vehicleId: string }[];
    orbitFromMeasurement?: Record<string, unknown>;
  };
const lifecycle = () =>
  (
    JSON.parse(objects.get(`v1/missions/${LINK}/status.json`) ?? "null") as {
      lifecycleState: string;
    }
  ).lifecycleState;
const ask = () => convex.action(internal.celestrak.fetchPostDeployment, {});
/** Whose orbit the publisher would lay in: SpaceX's figures, or official first sets. A publish would say the same, some seconds later. */
const orbitUsed = async () =>
  (
    (await convex.query(internal.celestrakRecords.ownPostDeploymentOrbit, {
      missionId: LINK,
      padSiteId: "starbase-pad-2",
      tZeroMs: T_ZERO,
    })) as { query: string } | null
  )?.query;

/** Stores Flight 16's generated record and its Launch Library 2 launch, whose id it gives. */
async function storeFlight16() {
  const { db } = convex.db.ctx();
  await convex.mutation(internal.missionSettings.seedFromFile, {});
  const text = generatedRecordText();
  const inputs = {
    listEntry: null,
    detail: null,
    countdown: null,
    launch: { launchId: LAUNCH_ID, changedAt: 0, sha256: "0".repeat(64) },
    overlay: null,
    data: [],
    matchesHeld: false,
    fetchedAt: { list: null, countdown: null },
  };
  const timing = {
    source: "launchLibrary2" as const,
    tZeroUtc: FLIGHTS[16].tZeroUtc,
    precision: "second",
    pastStatedTZero: false,
    why: [],
  };
  await db.insert("generatedMissions", {
    link: LINK,
    latest: {
      runId: "run-1",
      at: T_ZERO - HOUR,
      presentMs: T_ZERO - HOUR,
      outcome: "generated",
      timing,
      reports: [],
      reportsLeftOut: 0,
      inputs,
    },
    record: {
      text,
      sha256: "0".repeat(64),
      runId: "run-1",
      firstMadeAt: T_ZERO - HOUR,
      lastMadeAt: T_ZERO - HOUR,
      timing,
      inputs,
    },
    notConsidered: null,
    firstSeenAt: T_ZERO - 30 * 24 * HOUR,
  });
  return await db.insert("launchLibrary2Launches", {
    launchId: LAUNCH_ID,
    launch: storedLaunch({}, null),
    changedIn: "previous",
    changedByTriedAt: 0,
    firstSeenAt: 0,
    changedAt: 0,
  });
}

test("a generated Starship drawn to hot staging gets its own orbit from SpaceX's figures in flight, under its own launch, and the next flight matches it", async () => {
  const { db } = convex.db.ctx();
  const flight16 = await storeFlight16();
  // The launch whose designator is the number the figures carry: a Falcon 9
  // from Cape Canaveral, five hours later.
  await db.insert("launchLibrary2Launches", {
    launchId: OTHER_LAUNCH_ID,
    launch: storedLaunch(
      {
        id: OTHER_LAUNCH_ID,
        name: "Falcon 9 Block 5 | Starlink Group 10-50",
        scheduledTZeroMs: T_ZERO + 5 * HOUR,
        rocketName: "Falcon 9",
        mission: { name: "Starlink Group 10-50", orbit: null, type: null },
        spaceXInfoUrls: ["https://www.spacex.com/launches/sl-10-50"],
        launchDesignator: "2026-292",
      },
      null,
    ),
    changedIn: "previous",
    changedByTriedAt: 0,
    firstSeenAt: 0,
    changedAt: 0,
  });
  // Launch Library 2's answer that stored the launches, read after liftoff.
  await db.insert("launchLibrary2QueryStates", {
    query: "previous",
    lastScheduledAt: null,
    lastTriedAt: T_ZERO + 20 * MINUTE,
    contentTriedAt: T_ZERO + 20 * MINUTE,
    lastOutcome: null,
    lastGoodAt: T_ZERO + 20 * MINUTE,
    storedFetchedAt: T_ZERO + 20 * MINUTE,
    storedVersion: 1,
    storedSha256: null,
    pendingStore: null,
  });
  await db.insert("spacexMissionList", {
    link: LINK,
    occurrence: 0,
    correlationId: null,
    entry: { returnSite: "Mechazilla" },
    listed: true,
  });

  // Before the figures: Active, drawn only to hot staging.
  expect((await publish()).outcome).toBe("published");
  expect(lifecycle()).toBe("Active");
  expect(missionFile().drawnOnlyToStaging).toBe(true);
  expect(missionFile()).not.toHaveProperty("orbitFromMeasurement");

  // Before its planned deployment ends nothing is asked; after it, the
  // index, then at the next run the file it names; then nothing more.
  expect(await ask()).toMatchObject({ fetched: false });
  vi.setSystemTime(T_ZERO + 2 * HOUR);
  expect(await ask()).toMatchObject({ fetched: true });
  vi.setSystemTime(T_ZERO + 2 * HOUR + 15 * MINUTE);
  expect(await ask()).toMatchObject({ fetched: true });
  vi.setSystemTime(T_ZERO + 2 * HOUR + 30 * MINUTE);
  expect(await ask()).toMatchObject({ fetched: false });
  expect(requests).toEqual([
    "https://celestrak.org/NORAD/elements/supplemental/",
    "https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink-g31-3&FORMAT=csv",
  ]);
  // Kept under Launch Library 2's launch and designator, not 2026-292.
  expect(convex.db.all("celestrakStarshipOrbits")).toMatchObject([
    {
      launchId: LAUNCH_ID,
      designator: "2026-291",
      spacexLink: LINK,
      measured: { launchDesignator: "2026-291" },
    },
  ]);

  // The publisher lays the full course in while Active, credited to
  // SpaceX's figures in a key earlier readers ignore.
  const upgraded = await publish();
  expect(upgraded.orbitCorrection).toMatchObject({
    designator: "2026-291",
    corrected: true,
  });
  expect(lifecycle()).toBe("Active");
  expect(missionFile()).not.toHaveProperty("drawnOnlyToStaging");
  expect(missionFile().orbitFromMeasurement).toEqual({
    by: "celestrak",
    epoch: "2026-12-21T22:10:00.000Z",
    figuresBy: "spacex",
  });

  // Launch Library 2 reports the ship lost: drawn only to staging; the
  // report withdrawn: the full course again.
  await db.patch(flight16, { launch: storedLaunch({}, false) });
  await publish();
  expect(missionFile()).toMatchObject({
    drawnOnlyToStaging: true,
    reportedNotSuccessful: [{ vehicleId: "ship" }],
  });
  await db.patch(flight16, { launch: storedLaunch({}, null) });
  await publish();
  expect(missionFile()).not.toHaveProperty("drawnOnlyToStaging");
  expect(missionFile().orbitFromMeasurement).toMatchObject({
    figuresBy: "spacex",
  });

  // The other launch's official first sets, under 2026-292: nothing changes.
  await db.insert("celestrakMeasuredOrbits", {
    designator: "2026-292",
    launchId: OTHER_LAUNCH_ID,
    query: "first",
    tZeroMs: T_ZERO + 5 * HOUR,
    spacexLink: "sl-10-50",
    name: "Starlink Group 10-50",
    padSiteId: "slc-40",
    measured: {
      launchDesignator: "2026-292",
      perigeeAltitudeM: 350_000,
      apogeeAltitudeM: 360_000,
      inclinationRad: (53.16 * Math.PI) / 180,
      ascendingNodeRightAscensionRad: 1,
      epochMs: T_ZERO + 20 * HOUR,
      elementSetCount: 20,
    },
    notUsable: null,
    madeAt: T_ZERO + 21 * HOUR,
  });
  expect(await orbitUsed()).toBe("supplemental");
  // Nor do its own launch's, where their plane is 7° from the pad's pass.
  const [kept] = convex.db.all("celestrakStarshipOrbits") as unknown as {
    launchId: string;
    spacexLink: string;
    padSiteId: string;
    measured: { ascendingNodeRightAscensionRad: number };
  }[];
  if (kept === undefined) throw new Error("no orbit was kept");
  await db.insert("celestrakMeasuredOrbits", {
    designator: "2026-291",
    launchId: kept.launchId,
    query: "first",
    tZeroMs: T_ZERO,
    spacexLink: kept.spacexLink,
    name: "Flight 16",
    padSiteId: kept.padSiteId,
    measured: {
      ...kept.measured,
      ascendingNodeRightAscensionRad:
        kept.measured.ascendingNodeRightAscensionRad + (7 * Math.PI) / 180,
    },
    notUsable: null,
    madeAt: T_ZERO + 21 * HOUR,
  });
  expect(await orbitUsed()).toBe("supplemental");

  // The next Starship, a month later, matches Flight 16's stored orbit, as
  // the generation job reads it.
  const next = upcomingFlight(16);
  const later = {
    ...next.record,
    mission: { ...(next.record.mission as object), spacexLink: "flight-17" },
    tZero: {
      ...(next.record.tZero as object),
      utc: new Date(T_ZERO + 30 * 24 * HOUR)
        .toISOString()
        .replace(".000Z", "Z"),
    },
  } as GeneratedMissionRecord;
  const documents = (await convex.query(
    internal.celestrakRecords.starshipOrbitsFrom,
    { padSiteIds: ["starbase-pad-2"], fromMs: T_ZERO - 24 * HOUR },
  )) as MeasuredOrbitForRule1[];
  const matched = layLaunchDirectionAndOrbit(
    { record: later, plan: readMissionPlan(later, REFERENCES) },
    {
      launchesWithMeasuredOrbits: documents.flatMap((document) => {
        const usable = launchWithMeasuredOrbitOf(document);
        return usable === undefined ? [] : [usable];
      }),
      starship: { returnSite: "Mechazilla", starlinkGroup: 31 },
    },
    REFERENCES,
  );
  expect(!matched.refused && matched.laid).toBe(true);
  expect(matched.refused ? null : matched.similarLaunch).toMatchObject({
    spacexLink: LINK,
    launchDesignator: "2026-291",
  });

  // Had Launch Library 2 reported Flight 16's launch failed, its orbit
  // would be no source.
  await db.patch(flight16, {
    launch: storedLaunch({ status: { id: 4, name: "Launch Failure" } }, null),
  });
  expect(
    await convex.query(internal.celestrakRecords.starshipOrbitsFrom, {
      padSiteIds: ["starbase-pad-2"],
      fromMs: T_ZERO - 24 * HOUR,
    }),
  ).toEqual([]);
}, 300_000);

test("a file the index names that answers 404 ends the asks for that mission alone, and the maintainer is told; any other error stops CelesTrak", async () => {
  await storeFlight16();
  const openStops = () =>
    convex.db.all("sourceStops").filter((stop) => stop.clearedAt === null);
  const askAt = (sinceTZero: number) => {
    vi.setSystemTime(T_ZERO + sinceTZero);
    return ask();
  };
  fileStatus = 404;
  expect(await askAt(2 * HOUR)).toMatchObject({ fetched: true });
  expect(await askAt(2 * HOUR + 15 * MINUTE)).toMatchObject({
    fetched: true,
    stopped: false,
  });
  expect(openStops()).toEqual([]);
  expect(convex.db.all("alerts")).toMatchObject([
    { source: "celestrak", kind: "noData", link: LINK },
  ]);
  // Neither the file nor the index again, which would name it again.
  expect(await askAt(5 * HOUR)).toMatchObject({ fetched: false });
  expect(requests).toHaveLength(2);

  const [asked] = convex.db.all("celestrakPostDeploymentAsks");
  if (asked === undefined) throw new Error("No ask was kept.");
  await convex.db.ctx().db.delete(asked._id);
  fileStatus = 403;
  expect(await askAt(8 * HOUR)).toMatchObject({ fetched: true });
  expect(await askAt(8 * HOUR + 15 * MINUTE)).toMatchObject({ stopped: true });
  expect(openStops()).toHaveLength(1);
});
