import { expect, test } from "vitest";
import {
  announcementLines,
  announceWhenDue,
  changesBetween,
  keptAnnouncements,
  NOTHING_HELD,
  QUIET_BETWEEN_ANNOUNCEMENTS_MS,
} from "#lib/mission/announcements.js";
import type { Change, ClockReading } from "#lib/mission/announcements.js";
import {
  BOOSTER,
  CATCH,
  EVENTS,
  LIFTOFF,
  SEPARATION,
  SHIP,
} from "#lib/mission/test-mission.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";

const mission = {
  events: EVENTS,
  vehicles: [BOOSTER, SHIP].map((trajectory) =>
    planVehiclePositions(trajectory),
  ),
};
const at = (
  seconds: number,
  mode: ClockReading["mode"] = "running",
  speed = 1,
): ClockReading => ({ seconds, mode, speed });

test("announces an event the clock runs past, and a vehicle's change of phase, but no numbers", () => {
  // Altitude and speed change between these two readings; nothing else does.
  expect(changesBetween(mission, at(50), at(50.2))).toEqual([]);
  const changes = changesBetween(mission, at(99.9), at(100.1));
  expect(changes).toEqual([
    { kind: "events-passed", events: [SEPARATION] },
    expect.objectContaining({ kind: "vehicle", vehicleId: "booster" }),
    expect.objectContaining({ kind: "vehicle", vehicleId: "ship" }),
  ]);
  expect(changes[1]).toHaveProperty("status.phaseName", "fall back");
  // A change in how a position is known, and the end of a trajectory.
  expect(changesBetween(mission, at(199.9), at(200.1))).toEqual([
    { kind: "events-passed", events: [CATCH] },
    expect.objectContaining({ vehicleId: "booster" }),
    expect.objectContaining({ vehicleId: "ship" }),
  ]);
  expect(changesBetween(mission, at(299.9), at(300.1))).toEqual([
    { kind: "vehicle", vehicleId: "ship", status: { state: "past-end" } },
  ]);
});

test("in a preview, what the clock runs past or lands on is announced as planned, never as passed", () => {
  // Live is at 50 s throughout; the clock on show runs past the separation
  // at 100 s.
  const ahead = (seconds: number, mode: ClockReading["mode"] = "running") => ({
    ...at(seconds, mode),
    liveSeconds: 50,
  });
  const changes = changesBetween(mission, ahead(99.9), ahead(100.1));
  expect(changes).toEqual([
    { kind: "events-passed", events: [SEPARATION], planned: true },
    expect.objectContaining({ vehicleId: "booster", planned: true }),
    expect.objectContaining({ vehicleId: "ship", planned: true }),
  ]);
  expect(announcementLines(changes)[0]).toEqual({
    kind: "event-passed",
    event: SEPARATION,
    planned: true,
  });
  // A jump into the preview, and one back to what has happened.
  expect(
    changesBetween(mission, ahead(20, "paused"), ahead(100, "paused")),
  ).toEqual([{ kind: "arrived", events: [SEPARATION], planned: true }]);
  expect(
    changesBetween(mission, ahead(100, "paused"), ahead(0, "paused")),
  ).toEqual([{ kind: "arrived", events: [LIFTOFF] }]);
  // Held together, planned events are never counted with those that passed.
  const { say } = announceWhenDue(
    NOTHING_HELD,
    [
      { kind: "events-passed", events: [LIFTOFF] },
      { kind: "events-passed", events: [SEPARATION], planned: true },
    ],
    0,
  );
  expect(say).toHaveLength(2);
});

test("a jump announces only the event it lands on", () => {
  // Paused, or further than a running replay moves between two readings.
  expect(
    changesBetween(mission, at(-600, "paused"), at(100, "paused")),
  ).toEqual([{ kind: "arrived", events: [SEPARATION] }]);
  expect(changesBetween(mission, at(-10), at(150))).toEqual([]);
  expect(changesBetween(mission, at(150), at(0))).toEqual([
    { kind: "arrived", events: [LIFTOFF] },
  ]);
  // At ten minutes a second a quarter of a second covers 150 s: it ran on.
  expect(
    changesBetween(mission, at(-10, "running", 600), at(120, "running", 600)),
  ).toEqual([
    { kind: "events-passed", events: [LIFTOFF, SEPARATION] },
    expect.objectContaining({ vehicleId: "booster" }),
    expect.objectContaining({ vehicleId: "ship" }),
  ]);
  // Live shows the present however long the page was hidden.
  expect(changesBetween(mission, at(-10, "live"), at(50, "live"))).toEqual([
    { kind: "events-passed", events: [LIFTOFF] },
    expect.objectContaining({ vehicleId: "booster" }),
    expect.objectContaining({ vehicleId: "ship" }),
  ]);
});

test("spaces announcements out, and gathers what is held meanwhile", () => {
  const liftoff = changesBetween(mission, at(-0.1), at(0.1));
  const first = announceWhenDue(NOTHING_HELD, liftoff, 10_000);
  expect(first.say).toEqual(liftoff);
  expect(first.waitMs).toBeUndefined();

  // One second later: held, until the quiet time is up.
  const separation = changesBetween(mission, at(99.9), at(100.1));
  const second = announceWhenDue(first.next, separation, 11_000);
  expect(second.say).toEqual([]);
  expect(second.waitMs).toBe(QUIET_BETWEEN_ANNOUNCEMENTS_MS - 1000);

  // More arrives while it is held: events are gathered into one list, and
  // each vehicle keeps only its latest change.
  const third = announceWhenDue(
    second.next,
    changesBetween(mission, at(199.9), at(200.1)),
    12_000,
  );
  expect(third.say).toEqual([]);
  const due = announceWhenDue(third.next, [], 13_000);
  expect(due.say).toEqual([
    { kind: "events-passed", events: [SEPARATION, CATCH] },
    expect.objectContaining({
      vehicleId: "booster",
      status: {
        state: "at-rest",
        phaseName: undefined,
        label: expect.anything() as unknown,
        altitudeM: expect.anything() as unknown,
        fromEarthCenterM: expect.anything() as unknown,
        speedMPerS: 0,
        measuredFrom: "ground",
      },
    }),
    expect.objectContaining({ vehicleId: "ship" }),
  ]);
  expect(due.next.held).toEqual([]);

  // A jump leaves behind whatever was held, and is announced at once: the
  // viewer asked for it.
  const held = announceWhenDue(due.next, separation, 13_500);
  expect(held.say).toEqual([]);
  const jump = changesBetween(mission, at(150, "paused"), at(0, "paused"));
  const jumped = announceWhenDue(held.next, jump, 13_600);
  expect(jumped.say).toEqual(jump);
  expect(jumped.next.held).toEqual([]);
});

test("a batch is announced whole, however long, in as few lines as keep it clear, with many events passed counting only those flown and naming those not flown as planned apart", () => {
  const at = (name: string, seconds: number) => ({
    ...SEPARATION,
    name,
    missionClockSeconds: seconds,
  });
  const differently = {
    ...at("landing", 300),
    flownState: "flown-differently" as const,
  };
  const events = [
    LIFTOFF,
    at("max-q", 60),
    SEPARATION,
    CATCH,
    at("entry", 250),
    differently,
  ];
  expect(announcementLines([{ kind: "events-passed", events }])).toEqual([
    { kind: "events-passed", count: 4, last: events[4] },
    { kind: "events-not-as-planned", events: [CATCH, differently] },
  ]);
  // A few are named one by one, each saying how it was flown.
  expect(
    announcementLines([{ kind: "events-passed", events: [SEPARATION, CATCH] }]),
  ).toEqual([
    { kind: "event-passed", event: SEPARATION },
    { kind: "event-passed", event: CATCH },
  ]);

  const status = (phaseName: string) => ({
    state: "flying" as const,
    phaseName,
    label: { kind: "Predicted" as const, approximate: false },
    altitudeM: 1,
    fromEarthCenterM: 6_378_138,
    speedMPerS: 1,
    measuredFrom: "ground" as const,
  });
  // Ten vehicles change phase with an event: four to one phase, six each
  // to its own.
  const changes: Change[] = [
    { kind: "events-passed", events: [SEPARATION] },
    ...Array.from({ length: 10 }, (_, index) => ({
      kind: "vehicle" as const,
      vehicleId: `vehicle-${String(index)}`,
      status: status(index < 4 ? "boostback" : `phase ${String(index)}`),
    })),
  ];
  const lines = announcementLines(changes);
  expect(lines).toHaveLength(8);
  expect(lines[1]).toEqual({
    kind: "vehicles",
    vehicleIds: ["vehicle-0", "vehicle-1", "vehicle-2", "vehicle-3"],
    status: status("boostback"),
  });
  // Kept whole in a log of six, though longer: only older lines go.
  const said = lines.map((_, index) => `line ${String(index)}`);
  expect(keptAnnouncements(["a", "b", "c"], said, 6)).toEqual(said);
  expect(keptAnnouncements(["a", "b", "c"], ["d", "e"], 4)).toEqual([
    "b",
    "c",
    "d",
    "e",
  ]);
});

test("a vehicle reported lost is announced as the running clock passes the loss", () => {
  const loss = {
    vehicleId: "booster",
    missionClockSeconds: 200,
    reportedBy: { otherSource: "A newspaper" },
  } as const;
  const lostBooster = {
    events: [],
    vehicles: [planVehiclePositions(BOOSTER, loss)],
  };
  expect(changesBetween(lostBooster, at(199.9), at(200.1))).toEqual([
    { kind: "vehicle", vehicleId: "booster", status: { state: "lost", loss } },
  ]);
  expect(
    announcementLines(changesBetween(lostBooster, at(199.9), at(200.1))),
  ).toEqual([
    {
      kind: "vehicles",
      vehicleIds: ["booster"],
      status: { state: "lost", loss },
    },
  ]);
  // Nothing more once it is lost.
  expect(changesBetween(lostBooster, at(200.1), at(300))).toEqual([]);
});

test("a T-zero moved earlier while live announces none of the events live is moved past", () => {
  // Live at 50 s; T-zero is moved 150 s earlier, so live is at 200 s on
  // the mission clock, past the separation and the catch.
  const live = (seconds: number, tZeroMs: number): ClockReading => ({
    ...at(seconds, "live"),
    liveSeconds: seconds,
    tZeroMs,
  });
  expect(
    changesBetween(mission, live(50, 1e12), live(200, 1e12 - 150e3)),
  ).toEqual([]);
  // With T-zero where it was, live running on past them announces them.
  expect(
    changesBetween(mission, live(99.9, 1e12), live(100.1, 1e12)),
  ).toContainEqual({
    kind: "events-passed",
    events: [SEPARATION],
  });
});
