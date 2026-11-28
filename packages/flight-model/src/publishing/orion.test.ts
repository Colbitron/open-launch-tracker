// Permanent tests of Orion on Artemis I and Artemis II (packages/
// flight-model/README.md, "Orion's Tracked positions" and "Orion's entry"):
// the data folder's files of its Tracked positions, and what publishing each
// mission with them gives: Orion Followed, Tracked from its deployment,
// where the upper stage is, to its last measured state, and Predicted from
// there through entry interface to its splashdown, every event at its
// record's time.

import { describe, expect, test } from "vitest";
import trackedArtemisIJson from "../../../../data/tracked-positions/artemis-i.json";
import trackedArtemisIiJson from "../../../../data/tracked-positions/artemis-ii.json";
import { followedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { earthFixedStateOf } from "../acceptance/earth-fixed-state";
import {
  earthFixedFromGeodetic,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import { earthFixedFromInertial } from "../geometry/frames";
import { distance, length } from "../geometry/vector";
import { inertialFromIcrf } from "../horizons/icrf";
import { PUBLISHED_EPHEMERIS_TOLERANCE_M } from "../horizons/select-points";
import {
  readTrackedPositions,
  trackedTrajectory,
} from "../horizons/tracked-positions";
import type {
  TrackedBasis,
  TrackedPositions,
} from "../horizons/tracked-positions";
import { carriedEventsOf } from "../plan/mission-plan";
import { ARTEMIS_I, ARTEMIS_II } from "../testing/artemis";
import { readPlan } from "../testing/flight-15";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import type { PositionLabel } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { lifecycleStateAt } from "./lifecycle";
import { readMissionDisplay } from "./mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  PublishingError,
} from "./publish-mission";

// After both missions ended.
const PUBLISHED_AT_MS = Date.UTC(2026, 10, 18);

/** NASA's entry interface, 400,000 feet, in meters. */
const ENTRY_INTERFACE_ALTITUDE_M = 121_920;

const MISSIONS = [
  {
    mission: ARTEMIS_I,
    trackedJson: trackedArtemisIJson as unknown,
    lastMeasured: "2022-12-11T17:19:52.617Z",
    // The drogue parachutes: NASA's plan had them open at 17:36:06 UTC.
    droguesOpen: { from: "2022-12-11T17:35:36Z", to: "2022-12-11T17:36:36Z" },
    // The skip NASA describes: down into the air, and up again by this much.
    risesAtLeastM: 30_000,
  },
  {
    mission: ARTEMIS_II,
    trackedJson: trackedArtemisIiJson as unknown,
    lastMeasured: "2026-04-10T23:53:24.643Z",
    // NASA's post has them open under 8:03 p.m. EDT, 00:03 UTC.
    droguesOpen: { from: "2026-04-11T00:03:00Z", to: "2026-04-11T00:04:00Z" },
    risesAtLeastM: 10_000,
  },
] as const;

describe.each(MISSIONS)(
  "Orion on $mission.id",
  ({ mission, trackedJson, lastMeasured, droguesOpen, risesAtLeastM }) => {
    const plan = readPlan(mission.record);
    const display = readMissionDisplay(mission.record, plan);
    const tracked = readTrackedPositions(trackedJson);
    const publish = (
      trackedPositions: TrackedPositions | "none" = tracked,
      profile = mission.profile,
      publishedAtMs = PUBLISHED_AT_MS,
    ) =>
      publishMission(
        {
          missionId: mission.id,
          plan,
          display,
          profile,
          ...(trackedPositions === "none" ? {} : { trackedPositions }),
        },
        { publishedAtMs, revisions: FIRST_REVISIONS },
      );
    const seconds = (utc: string) => (Date.parse(utc) - plan.tZeroMs) / 1000;
    const eventSeconds = (name: string) =>
      carriedEventsOf(plan, "orion").find((event) => event.name === name)
        ?.missionClockSeconds ?? Number.NaN;

    test("has as-flown positions from NASA, turned by the record's own axes, starting at the state the upper stage is aimed at", () => {
      expect(tracked).toMatchObject({
        missionId: mission.id,
        vehicleId: "orion",
        asFlownSource: "NASA",
      });
      expect(tracked).not.toHaveProperty("lastMeasurementMs");
      // Digit for digit, so that Orion and the stage meet.
      expect(tracked.orientationAtTZero).toEqual(plan.earthOrientationAtTZero);
      expect(tracked.states[0]?.instantMs).toBe(
        plan.tZeroMs + Math.round(eventSeconds("deployment") * 1000),
      );
      expect(tracked.states.at(-1)?.instantMs).toBe(Date.parse(lastMeasured));
      // A phase starts where the crew module leaves the service module.
      expect(
        tracked.phases?.some(
          ({ startsAtMs }) =>
            startsAtMs ===
            plan.tZeroMs +
              Math.round(eventSeconds("service-module-jettison") * 1000),
        ),
      ).toBe(true);
    });

    test("is published Followed: Tracked from the upper stage's state at its deployment, Predicted from its last measured state through entry interface to its splashdown, every event at its record's time", () => {
      const published = publish();
      expect(published.mission.vehicles.at(-1)).toEqual({
        id: "orion",
        kind: "payload",
        name: "Orion",
        followed: true,
      });
      expect(published.status.lifecycleState).toBe("Ended");

      // Judged as a page reads it: after the file.
      const [{ text: file }] = published.files;
      const back = parseTrajectoryFile(file);
      const orion = back.trajectories.find(
        ({ vehicleId }) => vehicleId === "orion",
      );
      const stage = back.trajectories.find(
        ({ vehicleId }) => vehicleId === "upper-stage",
      );
      if (orion === undefined || stage === undefined) {
        throw new Error("no trajectory");
      }

      // The curve, as published, passes within the published tolerance of
      // every state the data file keeps. The states NASA's files hold and
      // the data file leaves out are not in the repository; the curve was
      // measured against them on 2026-11-18 (docs/spec/flight-model.md).
      const furthestM = Math.max(
        ...tracked.states.map((state) => {
          const time = (state.instantMs - plan.tZeroMs) / 1000;
          const measured = earthFixedFromInertial(
            inertialFromIcrf(state, tracked.orientationAtTZero),
            time,
          );
          const drawn = sampleTrajectory(orion, time)?.earthFixed;
          return drawn === undefined
            ? Number.POSITIVE_INFINITY
            : distance(drawn.positionM, measured.positionM);
        }),
      );
      expect(furthestM).toBeLessThan(PUBLISHED_EPHEMERIS_TOLERANCE_M);

      // The label: NASA's as-flown data named, and no date.
      expect(JSON.parse(file)).toMatchObject({
        labels: expect.arrayContaining([
          { kind: "Tracked", approximate: false, asFlownSource: "NASA" },
        ]) as unknown,
      });
      expect(file).not.toContain("lastMeasurement");

      // The acceptance bar for a followed payload: its events at their
      // times, its start at the state the stage is aimed at, a plausible
      // entry, and its end at the splashdown point.
      const aimedAt = plan.departureOrbit?.passesThrough;
      const splashdown = plan.vehicles.find(
        ({ id }) => id === "orion",
      )?.splashdown;
      if (aimedAt === undefined || splashdown === undefined) {
        throw new Error("the record gives no aim or no splashdown");
      }
      const events = carriedEventsOf(plan, "orion").filter(
        ({ missionClockSeconds }) =>
          missionClockSeconds >= eventSeconds("deployment"),
      );
      expect(events.map(({ name }) => name)).toEqual([
        "deployment",
        "service-module-jettison",
        "entry",
        "splashdown",
      ]);
      expect(
        followedTrajectoryViolations(orion, {
          events,
          start: aimedAt,
          splashdown: {
            position: splashdown.position,
            missionClockSeconds: eventSeconds("splashdown"),
          },
        }),
      ).toEqual([]);

      // Orion's first point is the upper stage's at the deployment, far
      // within the bar's 10 m and 1 m/s.
      const at = (seconds_: number) => ({
        orion: sampleTrajectory(orion, seconds_)?.earthFixed,
        stage: sampleTrajectory(stage, seconds_)?.earthFixed,
      });
      const together = at(eventSeconds("deployment"));
      if (together.orion === undefined || together.stage === undefined) {
        throw new Error("no position at the deployment");
      }
      expect(
        distance(together.orion.positionM, together.stage.positionM),
      ).toBeLessThan(0.2);
      expect(
        distance(together.orion.velocityMPerS, together.stage.velocityMPerS),
      ).toBeLessThan(0.002);

      // Tracked to the last measured state, Predicted after it, and
      // approximate only after entry interface.
      const points = orion.phases.flatMap((phase) =>
        phase.points.map((point) => ({ point, phase })),
      );
      const lastMeasuredSeconds = seconds(lastMeasured);
      for (const { point, phase } of points) {
        const { missionClockSeconds: time, label } = point;
        const predictedPhase = phase.points.at(-1)?.label.kind === "Predicted";
        if (time < lastMeasuredSeconds || !predictedPhase) {
          expect(label).toEqual({
            kind: "Tracked",
            approximate: false,
            asFlownSource: "NASA",
          });
        } else {
          expect(label).toEqual({
            kind: "Predicted",
            approximate: time > eventSeconds("entry"),
          });
        }
      }

      // Entry interface is where NASA puts it, 400,000 feet up, to the
      // whole second entered.
      const altitudeAt = (seconds_: number) =>
        geodeticFromEarthFixed(
          sampleTrajectory(orion, seconds_)?.earthFixed.positionM ?? [0, 0, 0],
        ).altitudeM;
      expect(
        Math.abs(
          altitudeAt(eventSeconds("entry")) - ENTRY_INTERFACE_ALTITUDE_M,
        ),
      ).toBeLessThan(600);

      // The entry dips into the air and rises again before it comes down:
      // the skip NASA describes, as a constant bank draws it.
      const entry = points
        .filter(({ point }) => point.missionClockSeconds >= lastMeasuredSeconds)
        .map(({ point, phase }) => ({
          time: point.missionClockSeconds,
          altitudeM: geodeticFromEarthFixed(
            earthFixedStateOf(point, phase).positionM,
          ).altitudeM,
        }));
      // The lowest it comes in its first five minutes in the air, and the
      // highest it is after that.
      const firstFiveMinutes = entry.filter(
        ({ time }) => time < eventSeconds("entry") + 300,
      );
      const dip = firstFiveMinutes.reduce((lowest, here) =>
        here.altitudeM < lowest.altitudeM ? here : lowest,
      );
      const peakM = Math.max(
        ...entry
          .filter(({ time }) => time > dip.time)
          .map(({ altitudeM }) => altitudeM),
      );
      expect(dip.altitudeM).toBeGreaterThan(50_000);
      expect(dip.altitudeM).toBeLessThan(65_000);
      expect(peakM - dip.altitudeM).toBeGreaterThan(risesAtLeastM);

      // The descent under parachutes starts when NASA has the drogues open.
      const descent = orion.phases.find(({ name }) => name === "descent");
      const opened = descent?.points[0]?.missionClockSeconds ?? Number.NaN;
      expect(opened).toBeGreaterThanOrEqual(seconds(droguesOpen.from));
      expect(opened).toBeLessThan(seconds(droguesOpen.to));

      // It ends on the sea at the record's point, falling as under
      // parachutes.
      const last = points.at(-1);
      if (last === undefined) throw new Error("no last point");
      expect(last.phase.endEvent).toBe("splashdown");
      expect(
        distance(
          last.point.positionM,
          earthFixedFromGeodetic(splashdown.position),
        ),
      ).toBeLessThan(2);
      const fallingMPerS = length(last.point.velocityMPerS);
      expect(fallingMPerS).toBeGreaterThan(5);
      expect(fallingMPerS).toBeLessThan(25);
    });

    test("is refused with positions turned by other axes, with no positions, or with no figures for the capsule", () => {
      const refusal = (run: () => unknown, message: RegExp) => {
        expect(run).toThrow(PublishingError);
        expect(run).toThrow(message);
      };
      const { xAxis, yAxis } = tracked.orientationAtTZero;
      refusal(
        () =>
          publish({
            ...tracked,
            orientationAtTZero: {
              ...tracked.orientationAtTZero,
              xAxis: yAxis,
              yAxis: [-xAxis[0], -xAxis[1], -xAxis[2]],
            },
          }),
        /turned by other axes than the record's own/,
      );
      // As-flown states have no date apart from their own: none may be later
      // than the instant of publishing.
      refusal(
        () => publish(tracked, mission.profile, Date.parse(lastMeasured) - 1),
        /give a measured state at .*, after the instant of publishing/,
      );
      refusal(
        () => publish("none"),
        /a splashdown, but no Tracked positions of it were given/,
      );
      const { id, rocket, beforeSeparation, roles, afterSeparation } =
        mission.profile;
      const withoutCapsule = {
        id,
        rocket,
        beforeSeparation,
        roles,
        afterSeparation,
      };
      refusal(
        () => publish(tracked, withoutCapsule),
        /no vehicle profile with a capsule's entry figures/,
      );
    });

    test("reads one basis, known phase names and a first phase at the first state, and draws no phase at no state", () => {
      const file = trackedJson as {
        readonly asFlown: unknown;
        readonly ephemeris: {
          readonly phases: readonly { name: string; startsAt: string }[];
          readonly states: readonly (readonly unknown[])[];
        };
      };
      const refused = (json: unknown, message: RegExp) => {
        expect(() => readTrackedPositions(json)).toThrow(message);
      };
      const { asFlown, ...neither } = file;
      const oneBasis = /"lastMeasurement".*or "asFlown".*and not both/;
      refused(neither, oneBasis);
      refused(
        { ...file, asFlown, lastMeasurement: { utc: lastMeasured } },
        oneBasis,
      );
      const withPhases = (
        change: (
          phases: { name: string; startsAt: string }[],
        ) => { name: string; startsAt: string }[],
      ) => ({
        ...file,
        ephemeris: {
          ...file.ephemeris,
          phases: change([...file.ephemeris.phases]),
        },
      });
      refused(
        withPhases(([firstPhase, ...rest]) => [
          { name: "glide", startsAt: firstPhase?.startsAt ?? "" },
          ...rest,
        ]),
        /phases\[0\]\.name.*expected one of coast, burn, got "glide"/,
      );
      refused(
        withPhases(([firstPhase, ...rest]) => [
          {
            name: firstPhase?.name ?? "",
            startsAt: String(file.ephemeris.states[1]?.[0]),
          },
          ...rest,
        ]),
        /the first phase must start at the first state/,
      );

      // A phase given to the trajectory at no state is refused, not drawn
      // from the wrong point (the fix of 2026-11-18).
      const [firstPhase, ...rest] = tracked.phases ?? [];
      const firstMs = tracked.states[0]?.instantMs ?? Number.NaN;
      if (firstPhase === undefined) throw new Error("no phase");
      expect(() =>
        trackedTrajectory({
          ...tracked,
          phases: [
            firstPhase,
            { name: "coast", startsAtMs: firstMs + 1 },
            ...rest,
          ],
        }),
      ).toThrow(/A phase starts at .*, which is not the instant of a state/);
    });

    test("ends, by the rule, at Orion's splashdown", () => {
      const splashdownMs =
        plan.tZeroMs + Math.round(eventSeconds("splashdown") * 1000);
      expect(lifecycleStateAt(plan, splashdownMs - 1)).toBe("Active");
      expect(lifecycleStateAt(plan, splashdownMs)).toBe("Ended");
    });
  },
);

test("a label or a basis gives a last measurement or an as-flown source, never both, as a type error", () => {
  const both = {
    kind: "Tracked",
    approximate: false,
    lastMeasurementMs: 0,
    asFlownSource: "NASA",
  } as const;
  // @ts-expect-error A Tracked label has one of the two keys.
  const label: PositionLabel = both;
  // @ts-expect-error So has the basis of Tracked positions.
  const basis: TrackedBasis = both;
  expect([label, basis]).toHaveLength(2);
});
