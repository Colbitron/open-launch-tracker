import { describe, expect, test } from "vitest";
import {
  BOOSTER,
  MISSION,
  withPhase,
  withPoint,
} from "../testing/synthetic-mission";
import { LIMITS } from "../trajectory/limits";
import type { MissionTrajectories } from "../trajectory/trajectory";
import { endsAtRest } from "../trajectory/trajectory";
import {
  assertWellFormed,
  MalformedTrajectoriesError,
} from "../trajectory/well-formed";
import { parseTrajectoryFile } from "./parse";
import { serializeTrajectoryFile } from "./serialize";

/** Every number replaced by a matcher allowing the file's rounding. */
function withinRounding(value: unknown): unknown {
  if (typeof value === "number") return expect.closeTo(value, 1);
  if (Array.isArray(value)) return value.map(withinRounding);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, withinRounding(entry)]),
    );
  }
  return value;
}

// The synthetic mission, with one Tracked position so both labels are kept.
const mission: MissionTrajectories = {
  ...MISSION,
  trajectories: [
    withPhase(BOOSTER, 2, (phase) =>
      withPoint(phase, -1, (point) => ({
        ...point,
        label: {
          kind: "Tracked",
          approximate: true,
          lastMeasurementMs: Date.parse("2026-11-13T22:54:11.250Z"),
        },
      })),
    ),
    ...MISSION.trajectories.slice(1),
  ],
};
const text = serializeTrajectoryFile(mission);

/**
 * The file with the value at a path, written as error messages write it but
 * without the leading `file.`, changed.
 */
function edited(path: string, change: (value: unknown) => unknown): string {
  const keys = path.match(/[^.[\]]+/g) ?? [];
  const copy = JSON.parse(text) as Record<string, unknown>;
  let parent = copy;
  for (const key of keys.slice(0, -1)) {
    parent = parent[key] as Record<string, unknown>;
  }
  const last = keys.at(-1) ?? "";
  parent[last] = change(parent[last]);
  return JSON.stringify(copy);
}

describe("the trajectory file", () => {
  test("reads back what was written, to the file's rounding", () => {
    const parsed = parseTrajectoryFile(text);
    expect(parsed).toEqual(withinRounding(mission));
    expect(serializeTrajectoryFile(parsed)).toBe(text);
  });

  test("ignores keys it does not know, without copying them", () => {
    const withUnknownKeys = edited("trajectories[0].phases[1]", (phase) => ({
      ...(phase as object),
      startEvnt: "Stage separation",
      futureKey: { nested: true },
    })).replace('{"format"', '{"__proto__":{"polluted":true},"format"');
    const parsed = parseTrajectoryFile(withUnknownKeys);
    expect(parsed).toEqual(parseTrajectoryFile(text));
    expect(parsed.trajectories[0]?.phases[1]).not.toHaveProperty("startEvnt");
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(parsed).not.toHaveProperty("polluted");
  });

  test("carries a body where one is placed, leaving out one it does not know", () => {
    // The Moon a quarter of a turn round in six hours, as if circling.
    const withMoon: MissionTrajectories = {
      ...mission,
      bodies: {
        inertialAxesInIcrf: [
          [0, 1, 0],
          [-1, 0, 0],
          [0, 0, 1],
        ],
        paths: [
          {
            bodyId: "moon",
            points: [
              {
                missionClockSeconds: -3600,
                positionM: [3.844e8, 0, 0],
                velocityMPerS: [0, 1022, 0],
              },
              {
                missionClockSeconds: 18_000,
                positionM: [3.7e8, 1.03e8, 0],
                velocityMPerS: [-284, 982, 0],
              },
            ],
          },
        ],
      },
    };
    const written = serializeTrajectoryFile(withMoon);
    expect(parseTrajectoryFile(written)).toEqual(withinRounding(withMoon));
    // A mission that places none has no such key.
    expect(text).not.toContain("bodies");
    const json = JSON.parse(written) as {
      bodies: { paths: { bodyId: string; points: unknown }[] };
    };
    const [moon] = json.bodies.paths;
    if (moon !== undefined)
      json.bodies.paths.push({ ...moon, bodyId: "phobos" });
    expect(parseTrajectoryFile(JSON.stringify(json))).toEqual(
      parseTrajectoryFile(written),
    );
    const askew = written.replace("[[0,1,0],", "[[0,0.9,0],");
    expect(() => parseTrajectoryFile(askew)).toThrow(
      "file.bodies.inertialAxesInIcrf: must be three unit vectors",
    );
  });

  test("carries how a trajectory ends, and reads a kind it does not know as not at rest", () => {
    const [booster, ...others] = mission.trajectories;
    if (booster === undefined) throw new Error("No booster.");
    const ending: MissionTrajectories = {
      ...mission,
      trajectories: [
        {
          ...booster,
          end: {
            kind: "droneship",
            uncertaintyRadiusM: 75_000,
            basis: "published",
          },
        },
        ...others,
      ],
    };
    const written = serializeTrajectoryFile(ending);
    expect(written).toContain(
      '"end":{"kind":"droneship","uncertaintyRadiusM":75000,"basis":"published"}',
    );
    expect(parseTrajectoryFile(written)).toEqual(withinRounding(ending));
    // A trajectory with no end has no such key.
    expect(text).not.toContain('"end"');
    const unknown = parseTrajectoryFile(
      written.replace('"kind":"droneship"', '"kind":"floating-pad","x":1'),
    );
    expect(unknown.trajectories[0]?.end).toEqual({ kind: "other" });
    expect(endsAtRest(unknown.trajectories[0]?.end)).toBe(false);
    expect(() => parseTrajectoryFile(written.replace("75000", "-1"))).toThrow(
      "file.trajectories[0].end.uncertaintyRadiusM: must be above 0",
    );
  });

  test("rejects malformed input, saying where and what is wrong", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["{", "file: is not valid JSON"],
      [
        edited("version", () => 2),
        "file.version: this reader understands version 1 only, got 2",
      ],
      [
        edited("trajectories[0].phases[0].points[1][2]", () => "east"),
        'file.trajectories[0].phases[0].points[1][2]: expected a finite number, got "east"',
      ],
      [
        edited("format", () => "open-launch-tracker-status"),
        'file.format: expected "open-launch-tracker-trajectories", got "open-launch-tracker-status"',
      ],
      [
        edited("trajectories[0].phases[1]", () => ({ name: "coast" })),
        'file.trajectories[0].phases[1]: is missing "frame"',
      ],
      [
        edited("trajectories[0].phases[0].points[1][0]", () => 0),
        "file.trajectories[0].phases[0].points[1]: is at 0 s, not after the point before it at 0 s",
      ],
      [
        edited("trajectories[0].phases[1].points", (points) =>
          (points as unknown[]).slice(1),
        ),
        "file.trajectories[0].phases[1].points[0]: begins at 110 s, but the phase before it ends at 100 s",
      ],
      [
        edited("trajectories[1].phases[0].endEvent", () => "Landing"),
        'file.trajectories[1].phases[0].endEvent: no event named "Landing" concerns vehicle "ship"',
      ],
      [
        edited("trajectories[0].phases[0].points[0][7]", () => 9),
        "file.trajectories[0].phases[0].points[0][7]: expected the index of one of the 2 labels, got 9",
      ],
      [
        edited("labels[1].lastMeasurement", () => "2026-11-13 22:54"),
        'file.labels[1].lastMeasurement: expected a UTC date-time such as "2026-11-14T03:00:00.000Z", got "2026-11-13 22:54"',
      ],
      // A Tracked label says when it was last measured or whose as-flown
      // data it is, and never both.
      [
        edited("labels[1].asFlownSource", () => "NASA"),
        'file.labels[1]: a Tracked label has "lastMeasurement" or "asFlownSource", not both',
      ],
      [
        edited("labels[0].asFlownSource", () => "NASA"),
        'file.labels[0]: a Predicted label has no "asFlownSource"',
      ],
    ];
    for (const [input, message] of cases) {
      expect(() => parseTrajectoryFile(input)).toThrow(
        MalformedTrajectoriesError,
      );
      expect(() => parseTrajectoryFile(input)).toThrow(message);
    }
  });

  test("rejects hostile input by its size, in linear time", () => {
    const cases: readonly (readonly [string, string])[] = [
      [
        edited("trajectories[0].phases[0].points[1][1]", () => 1e300),
        "file.trajectories[0].phases[0].points[1][1]: is 1e+300; at most 10000000000 either way allowed",
      ],
      [
        edited("events[0].missionClockSeconds", () => -1e300),
        "file.events[0].missionClockSeconds: is -1e+300; at most 1000000000 either way allowed",
      ],
      [
        edited("trajectories[0].vehicleId", () => "b".repeat(5_000_000)),
        "file.trajectories[0].vehicleId: is 5000000 characters long; at most 200 allowed",
      ],
      [
        edited("events[0].vehicleIds", () =>
          Array.from({ length: 80_000 }, (_, index) => `v${String(index)}`),
        ),
        "file.events[0].vehicleIds: holds 80000 entries; at most 1000 allowed",
      ],
    ];
    for (const [input, message] of cases) {
      expect(() => parseTrajectoryFile(input)).toThrow(message);
    }

    // As-flown data's label keeps its source through the file, with no
    // last measurement, and is refused without a name for the source.
    const asFlown = (asFlownSource: string) =>
      withPhase(BOOSTER, 0, (phase) =>
        withPoint(phase, 0, (point) => ({
          ...point,
          label: { kind: "Tracked", approximate: false, asFlownSource },
        })),
      );
    const written = serializeTrajectoryFile({
      ...MISSION,
      trajectories: [asFlown("NASA")],
    });
    expect((JSON.parse(written) as { labels: unknown }).labels).toContainEqual({
      kind: "Tracked",
      approximate: false,
      asFlownSource: "NASA",
    });
    expect(
      parseTrajectoryFile(written).trajectories[0]?.phases[0]?.points[0]?.label,
    ).toEqual({ kind: "Tracked", approximate: false, asFlownSource: "NASA" });
    expect(() =>
      serializeTrajectoryFile({ ...MISSION, trajectories: [asFlown("")] }),
    ).toThrow("label.asFlownSource");

    // A last measurement a Date cannot hold, or a fraction of a millisecond,
    // is refused before it reaches the file.
    for (const lastMeasurementMs of [1e20, 1.5]) {
      const tracked = withPhase(BOOSTER, 0, (phase) =>
        withPoint(phase, 0, (point) => ({
          ...point,
          label: { kind: "Tracked", approximate: false, lastMeasurementMs },
        })),
      );
      expect(() =>
        serializeTrajectoryFile({ ...MISSION, trajectories: [tracked] }),
      ).toThrow("must be a whole number of milliseconds");
    }

    // Checking an event's vehicles reads each id once, not once per pair:
    // the reads are counted, so the test does not depend on the machine.
    const ids = Array.from(
      { length: LIMITS.maxVehicleIdsPerEvent },
      (_, index) => `payload ${String(index)}`,
    );
    let reads = 0;
    const countedIds = new Proxy(ids, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    assertWellFormed({
      events: [
        {
          name: "Deployment",
          missionClockSeconds: 600,
          vehicleIds: countedIds,
        },
      ],
      trajectories: [],
    });
    expect(reads).toBeLessThanOrEqual(2 * ids.length);
  });

  test("refuses points that rounding to the millisecond would merge", () => {
    // Everything the reader accepts can be written back, so it refuses
    // points 0.5 ms apart at 0.0996 s and 0.1001 s, which both round to 0.1 s.
    const times = [0.0996, 0.1001];
    const merging = edited("trajectories[0].phases[0].points", (points) =>
      (points as number[][]).map((point, index) => [
        times[index] ?? point[0] ?? Number.NaN,
        ...point.slice(1),
      ]),
    );
    expect(() => parseTrajectoryFile(merging)).toThrow(
      /^file\.trajectories\[0\]\.phases\[0\]\.points\[1\]: is 0\.000\d+ s after the point before it, 0 s with times rounded to the millisecond; at least 0\.001 s needed$/,
    );

    // The writer refuses them too: points 0.8 ms apart, which both round to
    // 50 s.
    const tooClose = withPhase(BOOSTER, 0, (phase) => ({
      ...phase,
      points: phase.points.flatMap((point) =>
        point.missionClockSeconds === 50
          ? [
              { ...point, missionClockSeconds: 49.9996 },
              { ...point, missionClockSeconds: 50.0004 },
            ]
          : [point],
      ),
    }));
    expect(() =>
      serializeTrajectoryFile({
        events: MISSION.events,
        trajectories: [tooClose],
      }),
    ).toThrow(
      /^trajectories\[0\]\.phases\[0\]\.points\[6\]: is 0\.000\d+ s after the point before it, 0 s with times rounded to the millisecond/,
    );
  });
});
