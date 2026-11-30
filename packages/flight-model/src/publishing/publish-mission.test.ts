// Permanent tests of the product's showcase: Starship Flight 15's published
// files, made from the data folder's own files, and a second mission
// invented here, published by the same code.

import { describe, expect, test, vi } from "vitest";
import sitesJson from "../../../../data/sites.json";
import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "../acceptance/acceptance-bar";
import {
  correctedTrajectoryFacts,
  plannedTrajectoryFacts,
} from "../builder/build-trajectory";
import { crossFileInconsistencies } from "../published-files/cross-file";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { parseMissionList } from "../published-files/mission-list/parse";
import { parseStatusFile } from "../published-files/status-file/parse";
import {
  edited,
  EVENT_CATALOG,
  MISSION_RECORD,
  PLAN,
  PROFILE,
  PROFILE_RECORD,
  readPlan,
  readProfile,
  SITES,
} from "../testing/flight-15";
import { expectRefusal } from "../testing/expect-refusal";
import { MISSION_RECORD as FALCON_HEAVY_RECORD } from "../testing/falcon-heavy";
import {
  MISSION_RECORD as NROL_97_RECORD,
  PROFILE as NROL_97_PROFILE,
} from "../testing/nrol-97";
import { readMissionPlan } from "../plan/read-mission-plan";
import {
  MISSION_RECORD as SL_10_42_RECORD,
  PROFILE as SL_10_42_PROFILE,
} from "../testing/sl-10-42";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { trajectorySpan } from "../trajectory/sample-trajectory";
import type { VehicleProfile } from "../plan/vehicle-profile";
import type { Trajectory, TrajectoryPoint } from "../trajectory/trajectory";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import { lifecycleStateAt } from "./lifecycle";
import { readMissionDisplay } from "./mission-display";
import { missionListEntry, publishMissionList } from "./mission-list";
import type { PublishedMission } from "./publish-mission";
import {
  FIRST_REVISIONS,
  publishMission,
  PublishingError,
  unfinishedTrajectoryViolations,
  vehicleProfileFor,
} from "./publish-mission";

/** The data files, as written, to hold the published files against. */
interface RecordShape {
  readonly mission: { readonly title: string };
  readonly launchSiteId: string;
  readonly vehicles: readonly {
    readonly id: string;
    readonly kind: string;
    readonly name: string;
    readonly shownAt?: { readonly event: string };
  }[];
  readonly events: readonly {
    readonly name: string;
    readonly vehicleIds: readonly string[];
    readonly missionClockSeconds: number;
    readonly wording: string;
  }[];
  readonly flown: {
    readonly handCorrections: readonly {
      readonly eventsNotFlownAsPlanned: readonly {
        readonly name: string;
        readonly vehicleId: string;
        readonly flown: boolean;
      }[];
    }[];
  };
}
const RECORD = MISSION_RECORD as RecordShape;

// Each test that builds Flight 15's trajectories takes 1.5 to 4.6 s alone,
// against vitest's default limit of 5 s, so a machine under load times them out.
vi.setConfig({ testTimeout: 30_000 });

const HOUR_MS = 3_600_000;
/** The ship's catch, Flight 15's last planned event, in mission-clock seconds. */
const SHIP_CATCH_SECONDS = 81154;

function publish(
  record: unknown,
  missionId: string,
  publishedAtMs: number,
  profile: VehicleProfile = PROFILE,
): PublishedMission {
  const plan = readPlan(record);
  return publishMission(
    {
      missionId,
      plan,
      display: readMissionDisplay(record, plan),
      profile,
    },
    { publishedAtMs, revisions: FIRST_REVISIONS },
  );
}

/** Each file read back by its own reader, as a page reads them. */
function readBack(published: PublishedMission) {
  const [trajectoryFile, missionFile, statusFile] = published.files;
  return {
    trajectories: parseTrajectoryFile(trajectoryFile.text),
    mission: parseMissionFile(missionFile.text),
    status: parseStatusFile(statusFile.text),
  };
}

const flight15At = (publishedAtMs: number) =>
  publish(MISSION_RECORD, "starship-flight-15", publishedAtMs);

/** 05:30 UTC on the morning after, when the record's facts were gathered. */
const MORNING_AFTER_MS = Date.parse("2026-11-14T05:30:00Z");
/** The minute the ship's catch is reported at, 21:20 UTC, from its start. */
const SHIP_CATCH_REPORTED_MS = Date.parse("2026-11-14T21:20:00Z");
/** 22:40 UTC, when the record's facts on the ship's return were gathered. */
const AFTER_THE_CATCH_MS = Date.parse("2026-11-14T22:40:00Z");
/** The ship's outcome as its record reports it. */
const SHIP_AS_PLANNED = {
  kind: "vehicle-as-planned",
  reportedBy: "hand-entered-report",
  vehicleId: "ship",
  event: "catch",
  reportedTime: { startMs: SHIP_CATCH_REPORTED_MS, precision: "minute" },
} as const;
const FLIGHT_15 = flight15At(MORNING_AFTER_MS);
const FILES = readBack(FLIGHT_15);

describe("Starship Flight 15's published files", () => {
  test("read back with their readers and agree with each other, the ship's whole planned trajectory held to the acceptance bar", () => {
    expect(crossFileInconsistencies(FILES)).toEqual([]);
    expect(FILES.status.trajectoryFile?.path).toBe(FLIGHT_15.files[0].path);
    expect(FLIGHT_15.files.map(({ path }) => path)).toEqual([
      expect.stringMatching(
        /^missions\/starship-flight-15\/trajectories-1-[0-9a-f]{14}\.json$/,
      ),
      "missions/starship-flight-15/mission.json",
      "missions/starship-flight-15/status.json",
    ]);

    expect(FLIGHT_15.unfinished).toEqual([]);
    const ship = FILES.trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === "ship",
    );
    if (ship === undefined) throw new Error("no ship trajectory");
    expect(trajectorySpan(ship).endMissionClockSeconds).toBe(
      SHIP_CATCH_SECONDS,
    );
    expect(
      plannedTrajectoryViolations(
        ship,
        plannedTrajectoryFacts(PLAN, PROFILE, "ship"),
      ),
    ).toEqual([]);
  });

  test("publish the booster's hand-corrected trajectory, lost where it ends", () => {
    const booster = FILES.trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === "booster",
    );
    if (booster === undefined) throw new Error("no booster trajectory");
    expect(
      correctedTrajectoryViolations(
        booster,
        correctedTrajectoryFacts(PLAN, "booster"),
      ),
    ).toEqual([]);
    expect(FILES.status.outcomes).toEqual([
      {
        kind: "vehicle-lost",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        missionClockSeconds: 397,
      },
    ]);
    // The loss's time is the trajectory's end, not a reported time: the
    // record publishes none. The end is marked approximate, and the mission
    // file gives the catch no time of its own.
    expect(booster.phases.at(-1)?.points.at(-1)?.label.approximate).toBe(true);
    expect(
      FILES.mission.events.find(
        ({ name, vehicleIds }) =>
          name === "catch" && vehicleIds.includes("booster"),
      ),
    ).not.toHaveProperty("missionClockSeconds");
  });

  test("describe the mission and list every event as its record and the sites file give them, the booster's catch not flown and its boostback burn's end and landing burn flown differently", () => {
    const { mission } = FILES;
    expect(mission.name).toBe(RECORD.mission.title);
    expect(mission.launchSite.name).toBe(
      sitesJson.sites.find(({ id }) => id === RECORD.launchSiteId)?.name,
    );
    expect(mission.vehicles).toEqual(
      RECORD.vehicles.map(({ id, kind, name, shownAt }) => ({
        id,
        kind,
        name,
        ...(shownAt === undefined ? {} : { shownAtEvent: shownAt.event }),
      })),
    );
    // The record is the operator's published timeline, written by hand.
    expect(mission.eventTimes).toBe("published");
    expect(mission.generatedFromHistory).toBe(false);
    expect(mission.reviewed).toBe(true);

    // Every event as the record gives it: the booster's catch not flown, its
    // boostback burn's end and its landing burn flown differently.
    const { events } = FILES.mission;
    const notFlown = RECORD.flown.handCorrections.flatMap(
      ({ eventsNotFlownAsPlanned }) => eventsNotFlownAsPlanned,
    );
    expect(notFlown).toEqual([
      expect.objectContaining({
        name: "boostback-burn-end",
        vehicleId: "booster",
        flown: true,
      }),
      expect.objectContaining({
        name: "landing-burn-start",
        vehicleId: "booster",
        flown: true,
      }),
      expect.objectContaining({
        name: "catch",
        vehicleId: "booster",
        flown: false,
      }),
    ]);
    expect(events).toHaveLength(37);
    expect(events).toEqual(
      RECORD.events.map((event, index) => {
        const notFlownEvent = notFlown.find(
          ({ name, vehicleId }) =>
            name === event.name && event.vehicleIds.includes(vehicleId),
        );
        return {
          name: event.name,
          vehicleIds: event.vehicleIds,
          // A time of its own only where no trajectory carries the event.
          ...(PLAN.events[index]?.carried
            ? {}
            : { missionClockSeconds: event.missionClockSeconds }),
          wording: event.wording,
          ...(notFlownEvent === undefined
            ? {}
            : {
                flownState: notFlownEvent.flown
                  ? "flown-differently"
                  : "not-flown",
              }),
        };
      }),
    );
  });

  test("are Active before the ship's last planned event and Ended from it, a hand-corrected vehicle counting to its correction's end", () => {
    const tZeroMs = PLAN.tZeroMs;
    const before = flight15At(tZeroMs + SHIP_CATCH_SECONDS * 1000 - 1).status;
    const at = flight15At(tZeroMs + SHIP_CATCH_SECONDS * 1000).status;
    expect(before.lifecycleState).toBe("Active");
    expect(at.lifecycleState).toBe("Ended");
    for (const status of [before, at]) {
      expect(status).toMatchObject({ tZeroMs, sourcesLastAnsweredMs: {} });
      expect(status).not.toHaveProperty("timingSource");
      expect(status).not.toHaveProperty("hold");
    }
    // Flown facts with T-zero still to come cannot both be true.
    expect(() => flight15At(tZeroMs - 1)).toThrow(PublishingError);

    // Flight 15's booster alone, its correction ending 15 s before its last
    // planned event, the catch, so that the two ends differ. Each vehicle
    // counts until its last planned event or, for one with a hand
    // correction, its correction's end if that is sooner.
    const [correction] = PLAN.handCorrections;
    if (correction === undefined) throw new Error("no hand correction");
    const plan = {
      ...PLAN,
      vehicles: PLAN.vehicles.filter(({ id }) => id === "booster"),
      events: PLAN.events.filter(({ vehicleIds }) =>
        vehicleIds.includes("booster"),
      ),
      handCorrections: [{ ...correction, endMissionClockSeconds: 380 }],
    };
    const boosterAt = (seconds: number) =>
      lifecycleStateAt(plan, plan.tZeroMs + seconds * 1000);
    expect(Math.max(...plan.events.map((e) => e.missionClockSeconds))).toBe(
      395,
    );
    expect(boosterAt(379.999)).toBe("Active");
    expect(boosterAt(380)).toBe("Ended");
  });

  test("need the revisions to publish under", () => {
    const input = {
      missionId: "starship-flight-15",
      plan: PLAN,
      display: readMissionDisplay(MISSION_RECORD, PLAN),
      profile: PROFILE,
    };
    expect(() =>
      // @ts-expect-error: revisions has no default, so a publisher that keeps
      // its history cannot publish revision 1 for ever by leaving it out.
      publishMission(input, { publishedAtMs: MORNING_AFTER_MS }),
    ).toThrow(/no revisions were given/);
  });

  test("throw only a PublishingError, with the library's own as its cause", () => {
    // A plan without max Q, which the profile places a state at: the builder
    // refuses it with a MalformedTrajectoriesError.
    const plan = {
      ...PLAN,
      events: PLAN.events.filter(({ name }) => name !== "max-q"),
    };
    let thrown: unknown;
    try {
      publishMission(
        {
          missionId: "starship-flight-15",
          plan,
          display: {
            ...readMissionDisplay(MISSION_RECORD, PLAN),
            wordings: [],
          },
          profile: PROFILE,
        },
        { publishedAtMs: MORNING_AFTER_MS, revisions: FIRST_REVISIONS },
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PublishingError);
    expect((thrown as Error).cause).toBeInstanceOf(MalformedTrajectoriesError);
  });

  test("are the same for the same inputs, and for a T-zero an hour later but for T-zero", () => {
    const again = flight15At(MORNING_AFTER_MS);
    expect(again.files).toEqual(FLIGHT_15.files);

    // The ship's reported catch moves with it, or it would be before the
    // plan's.
    const laterTZero = publish(
      edited(
        edited(MISSION_RECORD, "tZero.utc", () => "2026-11-13T23:47:36Z"),
        "flown.outcomes[1].plannedEndReached.reportedTime.utc",
        () => "2026-11-14T22:20Z",
      ),
      "starship-flight-15",
      MORNING_AFTER_MS,
    );
    expect(laterTZero.files.slice(0, 2)).toEqual(FLIGHT_15.files.slice(0, 2));
    expect(laterTZero.status).toEqual({
      ...FLIGHT_15.status,
      tZeroMs: PLAN.tZeroMs + HOUR_MS,
    });
  });

  test("carry T-zero's precision from the record to the status file, and nothing else with it", () => {
    expect(FLIGHT_15.files[2].text).toContain('"tZeroPrecision":"second"');
    // Known only to the minute, as Starlink Group 10-42's T-zero is, from
    // Launch Library 2's net.
    const toTheMinute = publish(
      edited(MISSION_RECORD, "tZero.precision", () => "minute"),
      "starship-flight-15",
      MORNING_AFTER_MS,
    );
    const statusText = toTheMinute.files[2].text;
    expect(statusText).toContain('"tZeroPrecision":"minute"');
    expect(parseStatusFile(statusText).tZeroPrecision).toBe("minute");
    expect(toTheMinute.files.slice(0, 2)).toEqual(FLIGHT_15.files.slice(0, 2));
  });
});

describe("Starship Flight 15's outcomes", () => {
  const BOOSTER_LOST = {
    kind: "vehicle-lost",
    reportedBy: "hand-correction",
    vehicleId: "booster",
    missionClockSeconds: 397,
  } as const;
  const outcomesAt = (
    publishedAtMs: number,
    record: unknown = MISSION_RECORD,
  ) =>
    readBack(publish(record, "starship-flight-15", publishedAtMs)).status
      .outcomes;

  test("once the ship's catch is reported, are exactly the booster lost and the ship as planned at its catch, to the minute", () => {
    const published = flight15At(AFTER_THE_CATCH_MS);
    const files = readBack(published);
    expect(files.status.lifecycleState).toBe("Ended");
    expect(files.status.outcomes).toEqual([BOOSTER_LOST, SHIP_AS_PLANNED]);
    expect(published.files[2].text).toContain(
      '"reportedTime":{"utc":"2026-11-14T21:20Z","precision":"minute"}',
    );
    expect(crossFileInconsistencies(files)).toEqual([]);
  });

  test("are not published before they are reported to have happened", () => {
    // Reported at 21:20 to the minute: published once that minute is over.
    expect(outcomesAt(Date.parse("2026-11-14T21:20:59.999Z"))).toEqual([
      BOOSTER_LOST,
    ]);
    expect(outcomesAt(Date.parse("2026-11-14T21:21:00Z"))).toEqual([
      BOOSTER_LOST,
      SHIP_AS_PLANNED,
    ]);
  });

  test("with no reported time, are published from the end the record places the vehicle at", () => {
    // The ship's from its planned catch.
    const untimed = edited(
      MISSION_RECORD,
      "flown.outcomes[1].plannedEndReached.reportedTime",
      () => undefined,
    );
    const catchMs = PLAN.tZeroMs + SHIP_CATCH_SECONDS * 1000;
    expect(outcomesAt(catchMs - 1, untimed)).toEqual([BOOSTER_LOST]);
    expect(outcomesAt(catchMs, untimed)).toEqual([
      BOOSTER_LOST,
      { ...SHIP_AS_PLANNED, reportedTime: undefined },
    ]);
  });

  test("publish a loss from the end its correction gives it", () => {
    expect(outcomesAt(PLAN.tZeroMs + 394_999)).toEqual([]);
  });

  test("refuse a report of a planned end before its planned time", () => {
    // It cannot be published beside a trajectory that carries the ship to
    // its catch at the planned time: the page would show it still flying.
    // Refused at every instant, even before the report is due: here a
    // minute ending at 21:20:00, before the planned 21:20:10, at 21:18.
    const early = edited(
      MISSION_RECORD,
      "flown.outcomes[1].plannedEndReached.reportedTime.utc",
      () => "2026-11-14T21:19Z",
    );
    expect(() => outcomesAt(Date.parse("2026-11-14T21:18:00Z"), early)).toThrow(
      /reported to reach "catch" by 2026-11-14T21:20:00.000Z, before its planned time/,
    );
  });

  test("publish a genuine early report untimed, from the planned end, once its time is marked not for publishing", () => {
    const early = edited(
      MISSION_RECORD,
      "flown.outcomes[1].plannedEndReached.reportedTime",
      (time) => ({
        ...(time as object),
        utc: "2026-11-14T21:19Z",
        notForPublishing:
          "Earlier than the planned catch, which the trajectory still carries at its planned time.",
      }),
    );
    expect(outcomesAt(AFTER_THE_CATCH_MS, early)).toEqual([
      BOOSTER_LOST,
      { ...SHIP_AS_PLANNED, reportedTime: undefined },
    ]);
  });
});

describe("a vehicle whose profile is not yet written", () => {
  // Flight 15's record with an invented profile: the same, but for the
  // ship, whose events after hot staging it lists as not yet written, as a
  // new rocket type's profile starts.
  const shipEvents = RECORD.events
    .filter(
      ({ name, vehicleIds, missionClockSeconds }) =>
        vehicleIds.includes("ship") &&
        missionClockSeconds > 141 &&
        PLAN.events.some((event) => event.name === name && event.carried),
    )
    .map(({ name }) => name);
  const unwritten = readProfile(
    edited(PROFILE_RECORD, "afterSeparation.ship", () => ({
      events: [],
      notYetWritten: { events: [...new Set(shipEvents)] },
    })),
  );
  // Without the ship's report that it reached its catch, which a
  // trajectory cut at hot staging cannot be published beside.
  const unreported = edited(
    MISSION_RECORD,
    "flown.outcomes[1].plannedEndReached",
    () => undefined,
  );
  const PUBLISHED = publish(
    unreported,
    "starship-flight-15",
    MORNING_AFTER_MS,
    unwritten,
  );
  const PUBLISHED_FILES = readBack(PUBLISHED);

  test("refuses it reported at its planned end, even before that report is due", () => {
    // In the morning the ship's catch is not yet due, and its outcome would
    // be left out; the record is refused all the same, at every instant.
    expect(() =>
      publish(
        MISSION_RECORD,
        "starship-flight-15",
        MORNING_AFTER_MS,
        unwritten,
      ),
    ).toThrow(
      /"ship" is reported to reach its planned end, "catch", but its published trajectory runs to 141 s/,
    );
  });

  test("publishes the vehicle only to its separation, listed as unfinished", () => {
    expect(PUBLISHED.unfinished).toEqual([
      expect.objectContaining({
        vehicleId: "ship",
        endsAtEvent: "hot-staging",
      }),
    ]);
    const ship = PUBLISHED_FILES.trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === "ship",
    );
    expect(ship && trajectorySpan(ship).endMissionClockSeconds).toBe(141);
  });

  test("holds it, published only to its separation, to the acceptance bar's conditions that still apply", () => {
    const [booster, ship] = ["booster", "ship"].map((id) => {
      const trajectory = PUBLISHED_FILES.trajectories.trajectories.find(
        ({ vehicleId }) => vehicleId === id,
      );
      if (trajectory === undefined) throw new Error(`no ${id} trajectory`);
      return trajectory;
    });
    const hotStaging = PLAN.events.find(({ name }) => name === "hot-staging");
    if (!booster || !ship || !hotStaging) throw new Error("not in the plan");
    const kinds = (trajectory: Trajectory) =>
      unfinishedTrajectoryViolations(PLAN, trajectory, hotStaging, [
        booster,
      ]).map(({ kind }) => kind);
    const moved = (
      change: (point: TrajectoryPoint) => TrajectoryPoint,
    ): Trajectory => ({
      ...ship,
      phases: ship.phases.map((phase) => ({
        ...phase,
        points: phase.points.map(change),
      })),
    });

    expect(kinds(ship)).toEqual([]);
    // Two seconds late: its events off their published times, and apart
    // from the booster it flies with.
    expect(
      kinds(
        moved((point) => ({
          ...point,
          missionClockSeconds: point.missionClockSeconds + 2,
        })),
      ),
    ).toEqual(expect.arrayContaining(["event-time", "not-coincident"]));
    // A kilometer along Earth's axis: not on the pad, nor with the booster.
    expect(
      kinds(
        moved((point) => {
          const [x, y, z] = point.positionM;
          return { ...point, positionM: [x, y, z + 1000] };
        }),
      ),
    ).toEqual(expect.arrayContaining(["start-position", "not-coincident"]));
  });
});

describe("a second mission, invented here", () => {
  // Flight 15's plan under another name and T-zero, with nothing yet known
  // as flown.
  const tZero = "2027-03-01T12:00:00Z";
  let record = edited(MISSION_RECORD, "mission.title", () => "Invented Flight");
  record = edited(record, "tZero.utc", () => tZero);
  record = edited(record, "vehicles[0].name", () => "First stage");
  record = edited(record, "flown", () => undefined);

  test("publishes from the same code, by the same rules", () => {
    const upcoming = readBack(
      publish(record, "invented-flight", Date.parse(tZero) - 1),
    );
    expect(upcoming.status).toMatchObject({
      lifecycleState: "Upcoming",
      timingSource: "none",
      outcomes: [],
    });
    expect(upcoming.status).not.toHaveProperty("tZeroMs");

    const active = publish(record, "invented-flight", Date.parse(tZero) + 1);
    const files = readBack(active);
    expect(crossFileInconsistencies(files)).toEqual([]);
    expect(files.status).toMatchObject({
      lifecycleState: "Active",
      outcomes: [],
    });
    expect(files.mission.name).toBe("Invented Flight");
    expect(files.mission.vehicles[0]).toEqual({
      id: "booster",
      kind: "booster",
      name: "First stage",
    });
    expect(files.mission.events.some(({ flownState }) => flownState)).toBe(
      false,
    );
    expect(files.mission).not.toHaveProperty("stillRunByOperator");
    expect(
      readBack(
        publish(
          record,
          "invented-flight",
          Date.parse(tZero) + SHIP_CATCH_SECONDS * 1000,
        ),
      ).status.lifecycleState,
    ).toBe("Ended");

    const list = parseMissionList(publishMissionList([active, FLIGHT_15]).text);
    expect(list.missions).toEqual([
      {
        missionId: "invented-flight",
        name: "Invented Flight",
        lifecycleState: "Active",
        tZeroMs: Date.parse(tZero),
        liveWindowEndMissionClockSeconds: SHIP_CATCH_SECONDS,
        missionFile: "missions/invented-flight/mission.json",
        rocket: { name: "Starship" },
        launchSite: { name: "Starbase Pad 2" },
        reviewed: true,
      },
      {
        missionId: "starship-flight-15",
        name: "Starship Flight 15",
        lifecycleState: "Active",
        tZeroMs: PLAN.tZeroMs,
        liveWindowEndMissionClockSeconds: SHIP_CATCH_SECONDS,
        missionFile: "missions/starship-flight-15/mission.json",
        rocket: { name: "Starship" },
        launchSite: { name: "Starbase Pad 2" },
        reviewed: true,
      },
    ]);
  });
});

describe("a generated record", () => {
  // Flight 15's events under another name, as a generator writes a record
  // for a rocket with no vehicle profile yet: no planned end points, so no
  // trajectory to build, and nothing known as flown.
  let handWritten = edited(
    MISSION_RECORD,
    "mission.title",
    () => "Generated Flight",
  );
  handWritten = edited(handWritten, "flown", () => undefined);
  handWritten = edited(handWritten, "vehicles", (vehicles) =>
    (vehicles as object[]).map((vehicle) => ({
      ...vehicle,
      plannedEndPoint: undefined,
    })),
  );
  const generated = edited(handWritten, "generated", () => ({
    fromHistory: true,
    eventTimes: "typical",
    generatorVersion: "not read",
  }));
  const publishedWithoutProfile = (record: unknown, publishedAtMs: number) => {
    const plan = readPlan(record);
    return publishMission(
      {
        missionId: "generated-flight",
        plan,
        display: readMissionDisplay(record, plan),
      },
      { publishedAtMs, revisions: FIRST_REVISIONS },
    );
  };
  const afterTheCatchMs = PLAN.tZeroMs + SHIP_CATCH_SECONDS * 1000;

  test("carries its marker to the mission file, and changes nothing else; a record without one publishes as written by hand", () => {
    const fromGenerated = publishedWithoutProfile(generated, afterTheCatchMs);
    const fromHandWritten = publishedWithoutProfile(
      handWritten,
      afterTheCatchMs,
    );
    expect(fromGenerated.mission).toMatchObject({
      generatedFromHistory: true,
      reviewed: false,
      eventTimes: "typical",
    });
    expect(fromHandWritten.mission).toMatchObject({
      generatedFromHistory: false,
      reviewed: true,
      eventTimes: "published",
    });
    const [trajectoryFile, missionFile, statusFile] = fromHandWritten.files;
    expect(fromGenerated.files).toEqual([
      trajectoryFile,
      {
        path: missionFile.path,
        text: missionFile.text
          .replace('"eventTimes":"published"', '"eventTimes":"typical"')
          .replace(
            '"generatedFromHistory":false',
            '"generatedFromHistory":true,"reviewed":false',
          ),
      },
      statusFile,
    ]);
    // The mission list says so too, so that it can be filtered by it.
    expect(missionListEntry(fromGenerated).reviewed).toBe(false);

    // A marker that does not say where its times come from is refused,
    // never read as a hand-written record's.
    expectRefusal(
      () =>
        readMissionDisplay(
          edited(generated, "generated.eventTimes", () => undefined),
          readPlan(generated),
        ),
      "missionRecord.generated.eventTimes",
      /expected "published" or "typical" or "launch-library-2", got undefined/,
    );
  });

  test("with no planned end points, publishes its events alone, with no profile, and ends at its last planned event", () => {
    const published = publishedWithoutProfile(generated, afterTheCatchMs);
    const files = readBack(published);
    expect(files.trajectories.trajectories).toEqual([]);
    expect(crossFileInconsistencies(files)).toEqual([]);
    expect(published.withoutTrajectory).toEqual(["booster", "ship"]);
    expect(published.unfinished).toEqual([]);
    expect(published.liveWindowEndMissionClockSeconds).toBe(SHIP_CATCH_SECONDS);
    expect(files.status.lifecycleState).toBe("Ended");
    expect(
      publishedWithoutProfile(generated, afterTheCatchMs - 1).status
        .lifecycleState,
    ).toBe("Active");

    // A vehicle with a planned end point still needs its profile.
    expect(() =>
      publishMission(
        {
          missionId: "starship-flight-15",
          plan: PLAN,
          display: readMissionDisplay(MISSION_RECORD, PLAN),
        },
        { publishedAtMs: MORNING_AFTER_MS, revisions: FIRST_REVISIONS },
      ),
    ).toThrow(/"booster" has a planned end point.*no vehicle profile/);
  });
});

describe("a payload", () => {
  // Flight 15 with an invented satellite deployed from nothing that has a
  // trajectory, as a generated record gives each single payload its own
  // deployment.
  let record = edited(MISSION_RECORD, "mission.title", () => "Payload Flight");
  record = edited(record, "vehicles", (vehicles) => [
    ...(vehicles as unknown[]),
    { id: "payload-1", kind: "payload", name: "Invented satellite" },
  ]);
  record = edited(record, "events", (events) => [
    ...(events as unknown[]).slice(0, 23),
    {
      name: "deployment",
      vehicleIds: ["payload-1"],
      missionClockSeconds: 3000,
      wording: "Invented satellite deploys",
    },
    ...(events as unknown[]).slice(23),
  ]);

  test("is published not followed, with no trajectory, and the files agree", () => {
    const published = publish(record, "payload-flight", AFTER_THE_CATCH_MS);
    const files = readBack(published);
    expect(crossFileInconsistencies(files)).toEqual([]);
    expect(files.mission.vehicles.at(-1)).toEqual({
      id: "payload-1",
      kind: "payload",
      name: "Invented satellite",
      followed: false,
    });
    expect(
      files.trajectories.trajectories.map(({ vehicleId }) => vehicleId),
    ).toEqual(["booster", "ship"]);
    expect(published.withoutTrajectory).toEqual([]);
  });

  test("is refused with a trajectory to build, or with no deployment", () => {
    const withEnd = edited(record, "vehicles[3].plannedEndPoint", () => ({
      kind: "orbit",
      event: "deployment",
    }));
    expect(() =>
      publish(withEnd, "payload-flight", AFTER_THE_CATCH_MS),
    ).toThrow(
      /"payload-1" is a payload, whose trajectory is never built from a plan, but the record gives it a planned end point/,
    );
    const undeployed = edited(record, "events", (events) =>
      (events as unknown[]).filter((_, index) => index !== 23),
    );
    expect(() =>
      publish(undeployed, "payload-flight", AFTER_THE_CATCH_MS),
    ).toThrow(/no "deployment" event concerns it/);
    const shared = edited(record, "events[23].vehicleIds", () => [
      "payload-1",
      "payload-batch",
    ]);
    expect(() => publish(shared, "payload-flight", AFTER_THE_CATCH_MS)).toThrow(
      /"payload-1" is a payload, and its "deployment" also concerns "payload-batch"/,
    );
  });
});

describe("the vehicle profile", () => {
  const other: VehicleProfile = { ...PROFILE, id: "starship-other" };

  test("is the one the record names, and with none named the rocket's only one", () => {
    expect(vehicleProfileFor(PLAN, [PROFILE])).toBe(PROFILE);
    const named = readPlan(
      edited(MISSION_RECORD, "rocket.vehicleProfileId", () => "starship-other"),
    );
    expect(vehicleProfileFor(named, [PROFILE, other])).toBe(other);
    expect(() => vehicleProfileFor(named, [PROFILE])).toThrow(
      /no vehicle profiles have the id "starship-other"/,
    );
    expect(() =>
      vehicleProfileFor(named, [PROFILE, { ...other, rocket: "Falcon 9" }]),
    ).toThrow(/"starship-other".*is for "Falcon 9", not "Starship"/);

    // The publisher holds the profile it is given to the one named.
    expect(() =>
      publishMission(
        {
          missionId: "starship-flight-15",
          plan: named,
          display: readMissionDisplay(MISSION_RECORD, named),
          profile: PROFILE,
        },
        { publishedAtMs: MORNING_AFTER_MS, revisions: FIRST_REVISIONS },
      ),
    ).toThrow(
      /names vehicle profile "starship-other" in rocket.vehicleProfileId, but it was given "starship-both-stages-caught"/,
    );
  });

  test("is refused for a rocket with two when the record names none, saying how to name one", () => {
    expect(() => vehicleProfileFor(PLAN, [PROFILE, other])).toThrow(
      new PublishingError(
        '2 vehicle profiles are for "Starship" ("starship-both-stages-caught", "starship-other"), and the record of Starship Flight 15 does not say which it flies: name one by its id in the record\'s rocket.vehicleProfileId',
      ),
    );
  });
});

describe("a hand correction", () => {
  // Invented records: Flight 15 under another name, its booster's
  // correction saying only whether the booster was lost.
  const correction = "flown.handCorrections[0]";
  const invented = (vehicleLost: unknown) => {
    const record = edited(
      MISSION_RECORD,
      "mission.title",
      () => "Invented Diversion",
    );
    return edited(record, `${correction}.vehicleLost`, () => vehicleLost);
  };
  const boosterOf = (published: PublishedMission) => {
    const booster = readBack(published).trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === "booster",
    );
    if (booster === undefined) throw new Error("no booster trajectory");
    return booster;
  };

  test("whose vehicle was lost publishes the loss, at the corrected trajectory's end", () => {
    const published = publish(
      invented({ lost: true }),
      "invented-diversion",
      MORNING_AFTER_MS,
    );
    expect(readBack(published).status.outcomes).toEqual([
      {
        kind: "vehicle-lost",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        missionClockSeconds: trajectorySpan(boosterOf(published))
          .endMissionClockSeconds,
      },
    ]);
  });

  test("that is a changed plan publishes the corrected trajectory, approximate, and the vehicle not as planned", () => {
    const published = publish(
      invented({
        lost: false,
        sources: [{ source: "https://operator.invented.org/landed" }],
      }),
      "invented-diversion",
      AFTER_THE_CATCH_MS,
    );
    const files = readBack(published);
    expect(files.status.outcomes).toEqual([
      {
        kind: "vehicle-not-as-planned",
        reportedBy: "hand-correction",
        vehicleId: "booster",
      },
      SHIP_AS_PLANNED,
    ]);
    expect(crossFileInconsistencies(files)).toEqual([]);
    const booster = boosterOf(published);
    expect(
      correctedTrajectoryViolations(
        booster,
        correctedTrajectoryFacts(PLAN, "booster"),
      ),
    ).toEqual([]);
    expect(booster).toEqual(
      FILES.trajectories.trajectories.find(
        ({ vehicleId }) => vehicleId === "booster",
      ),
    );
  });

  test("that does not say whether its vehicle was lost is refused", () => {
    const read = (record: unknown) =>
      readMissionDisplay(record, readPlan(record));
    expectRefusal(
      () => read(invented(undefined)),
      `missionRecord.${correction}`,
      /missing "vehicleLost"/,
    );
    expectRefusal(
      () => read(invented({ lost: "yes" })),
      `missionRecord.${correction}.vehicleLost.lost`,
      /true or false/,
    );
    expectRefusal(
      () => read(invented({ lost: true, sources: [] })),
      `missionRecord.${correction}.vehicleLost.sources`,
      /at least one source/,
    );
  });
});

test("a planned end reached is read for Flight 15's ship, and refused for the wrong event, a hand-corrected vehicle, no source or an end at a separation", () => {
  const read = (record: unknown) =>
    readMissionDisplay(record, readPlan(record));
  expect(read(MISSION_RECORD).plannedEndsReached).toEqual(
    new Map([
      [
        "ship",
        {
          event: "catch",
          reportedTime: {
            startMs: SHIP_CATCH_REPORTED_MS,
            precision: "minute",
          },
          reportedBy: "hand-entered-report",
        },
      ],
    ]),
  );
  const ship = "flown.outcomes[1]";
  expectRefusal(
    () =>
      read(
        edited(
          MISSION_RECORD,
          `${ship}.plannedEndReached.event`,
          () => "entry",
        ),
      ),
    `missionRecord.${ship}.plannedEndReached.event`,
    /must be "catch"/,
  );
  expectRefusal(
    () => read(edited(MISSION_RECORD, `${ship}.vehicleId`, () => "booster")),
    `missionRecord.${ship}.plannedEndReached`,
    /has a hand correction/,
  );
  expectRefusal(
    () =>
      read(
        edited(MISSION_RECORD, `${ship}.plannedEndReached.sources`, () => []),
      ),
    `missionRecord.${ship}.plannedEndReached.sources`,
    /at least one source/,
  );
  // Falcon Heavy's center core ends at stage separation, where its sources
  // stop, which is no end it can be reported to have reached.
  expectRefusal(
    () =>
      read({
        ...FALCON_HEAVY_RECORD,
        flown: {
          outcomes: [
            {
              vehicleId: "center-core",
              plannedEndReached: {
                event: "stage-separation",
                sources: [{ source: "invented for the test" }],
              },
            },
          ],
        },
      }),
    "missionRecord.flown.outcomes[0].plannedEndReached",
    /its last separation, where its sources stop following it/,
  );
});

test("NROL-97's mission file says its launch direction is known only as the northeast quadrant, from the record's estimate range, and the reader takes no other word for it", () => {
  const published = publish(
    NROL_97_RECORD,
    "nrol97",
    Date.parse("2026-11-16T00:00:00Z"),
    NROL_97_PROFILE,
  );
  const text = published.files[1].text;
  expect(JSON.parse(text)).toMatchObject({
    launchDirectionKnownOnlyAs: "northeast",
  });
  expect(parseMissionFile(text).launchDirectionKnownOnlyAs).toBe("northeast");
  expectRefusal(
    () => parseMissionFile(text.replace('"northeast"', '"north-easterly"')),
    "file.launchDirectionKnownOnlyAs",
    /"northeast" or "southeast" or "southwest" or "northwest"/,
  );
  // The word follows from the range alone: a range that is not a whole
  // quadrant has none, so nothing is published for it, as for a heading a
  // source gives, such as Flight 15's.
  const narrower = edited(
    NROL_97_RECORD,
    "launchDirection.estimateRange.fromDeg",
    () => 30,
  );
  expect(readPlan(narrower).launchDirection?.estimateRange).toEqual({
    fromRad: Math.PI / 6,
    toRad: Math.PI / 2,
  });
  expect(readPlan().launchDirection).not.toHaveProperty("estimateRange");
});

test("a trajectory built to end at rest says so in the file: Starlink 10-42's booster on a droneship, Flight 15's ship at its tower; its corrected booster and every other end say nothing", () => {
  const plan = readMissionPlan(SL_10_42_RECORD, {
    eventCatalog: EVENT_CATALOG,
    sites: SITES,
  });
  const starlink = publishMission(
    {
      missionId: "sl-10-42",
      plan,
      display: readMissionDisplay(SL_10_42_RECORD, plan),
      profile: SL_10_42_PROFILE,
    },
    {
      publishedAtMs: plan.tZeroMs + 5 * 24 * HOUR_MS,
      revisions: FIRST_REVISIONS,
    },
  );
  const endsOf = (published: PublishedMission) =>
    Object.fromEntries(
      readBack(published).trajectories.trajectories.map(
        ({ vehicleId, end }) => [vehicleId, end],
      ),
    );
  expect(endsOf(starlink)).toEqual({
    booster: {
      kind: "droneship",
      uncertaintyRadiusM: 75_000,
      basis: "published",
    },
    "upper-stage": undefined,
  });
  expect(
    endsOf(publish(MISSION_RECORD, "starship-flight-15", MORNING_AFTER_MS)),
  ).toEqual({
    booster: undefined,
    ship: { kind: "fixed-site" },
  });
});
