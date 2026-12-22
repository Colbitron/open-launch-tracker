import { describe, expect, test } from "vitest";
import { edited, expectRefused } from "../testing/file-text";
import { MISSION } from "../testing/flight-15";
import { readObject, readOneOf } from "../../trajectory-file/read-json";
import type { MissionDescription } from "./mission-description";
import { parseMissionFile } from "./parse";
import { serializeMissionFile } from "./serialize";

const text = serializeMissionFile(MISSION);

/** The mission file with its official stream at an address. */
const withStream = (url: unknown): string =>
  edited(text, "officialStream.url", () => url);

/** A thousand boosters, the most vehicles a mission file may hold. */
const manyVehicles = Array.from({ length: 1_000 }, (_, index) => ({
  id: `v${String(index)}`,
  kind: "booster",
  name: "Booster",
}));

/** The mission file with its status file at an address. */
const withStatusFile = (path: unknown): string =>
  edited(text, "statusFile", () => path);

describe("the mission file", () => {
  test("reads back Starship Flight 15 as written", () => {
    expect(parseMissionFile(text)).toEqual(MISSION);
    expect(serializeMissionFile(parseMissionFile(text))).toBe(text);

    // Optional parts, and a followed payload, survive the round trip too.
    // An illustration of what Roman's file could hold, once we had ended it
    // while NASA still runs it; its names and address are unchecked examples.
    const roman: MissionDescription = {
      missionId: "roman-space-telescope",
      revision: 1,
      name: "Roman Space Telescope",
      launchSite: { name: "Kennedy Space Center LC-39A" },
      vehicles: [
        {
          id: "upper-stage",
          kind: "upper-stage",
          name: "Falcon Heavy second stage",
        },
        { id: "roman", kind: "payload", name: "Roman", followed: true },
      ],
      eventTimes: "typical",
      events: [{ name: "deployment", vehicleIds: ["upper-stage", "roman"] }],
      generatedFromHistory: false,
      reviewed: true,
      stillRunByOperator: {
        operatorSiteUrl:
          "https://science.nasa.gov/mission/roman-space-telescope/",
      },
      statusFile: "missions/roman-space-telescope/status.json",
    };
    expect(parseMissionFile(serializeMissionFile(roman))).toEqual(roman);
    // A generated mission says it has not been reviewed; a reviewed one
    // has no such key, so hand-written missions' files are as before it.
    expect(serializeMissionFile(roman)).not.toContain('"reviewed"');
    const generated = { ...roman, reviewed: false };
    expect(serializeMissionFile(generated)).toContain(
      '"generatedFromHistory":false,"reviewed":false,',
    );
    expect(parseMissionFile(serializeMissionFile(generated))).toEqual(
      generated,
    );
  });

  test("says which earlier launch an Upcoming mission's orbit was taken from, only where it was", () => {
    // An invented Upcoming Starlink whose orbit is copied, as rule 1 does.
    const copied: MissionDescription = {
      ...MISSION,
      orbitTakenFrom: {
        name: "Starlink Group 15-18",
        tZeroMs: Date.parse("2026-10-24T03:14:00Z"),
      },
    };
    const written = serializeMissionFile(copied);
    expect(written).toContain(
      '"orbitTakenFrom":{"name":"Starlink Group 15-18","tZero":"2026-10-24T03:14:00.000Z"},',
    );
    expect(parseMissionFile(written)).toEqual(copied);
    expect(text).not.toContain("orbitTakenFrom");
    expectRefused(parseMissionFile, [
      [
        edited(written, "orbitTakenFrom.tZero", () => "2026-10-24"),
        "file.orbitTakenFrom.tZero",
      ],
    ]);
  });

  test("says a flown mission's orbit was corrected from its own payloads' measured orbit, only where it was, and never beside a similar launch", () => {
    const corrected: MissionDescription = {
      ...MISSION,
      orbitFromMeasurement: {
        by: "celestrak",
        epochMs: Date.parse("2026-07-10T05:25:43Z"),
      },
    };
    const written = serializeMissionFile(corrected);
    expect(written).toContain(
      '"orbitFromMeasurement":{"by":"celestrak","epoch":"2026-07-10T05:25:43.000Z"},',
    );
    expect(parseMissionFile(written)).toEqual(corrected);
    expect(text).not.toContain("orbitFromMeasurement");
    expectRefused(parseMissionFile, [
      [
        edited(written, "orbitFromMeasurement.by", () => "spacex"),
        "file.orbitFromMeasurement.by",
      ],
      [
        edited(written, "orbitFromMeasurement.epoch", () => "2026-07-10"),
        "file.orbitFromMeasurement.epoch",
      ],
      [
        edited(written, "orbitTakenFrom", () => ({
          name: "Starlink Group 10-17",
          tZero: "2026-06-01T00:00:00.000Z",
        })),
        "file.orbitFromMeasurement",
      ],
    ]);
  });

  test("marks SpaceX's figures beside `by`, so that a reader written before the mark still reads the file", () => {
    const fromSpaceX: MissionDescription = {
      ...MISSION,
      orbitFromMeasurement: {
        by: "celestrak",
        figuresBy: "spacex",
        epochMs: Date.parse("2026-12-21T22:15:54Z"),
      },
    };
    const written = serializeMissionFile(fromSpaceX);
    expect(parseMissionFile(written)).toEqual(fromSpaceX);
    // The earlier reader's reading of orbitFromMeasurement, as it was
    // before `figuresBy`: it knows only "celestrak" and ignores the mark.
    const path = "file.orbitFromMeasurement";
    const earlier = readObject(
      (JSON.parse(written) as { orbitFromMeasurement: unknown })
        .orbitFromMeasurement,
      path,
      ["by", "epoch"],
    );
    expect(readOneOf(earlier.by, `${path}.by`, ["celestrak"] as const)).toBe(
      "celestrak",
    );
    expect(earlier).not.toHaveProperty("figuresBy");
    expectRefused(parseMissionFile, [
      [
        edited(written, "orbitFromMeasurement.figuresBy", () => "nasa"),
        "file.orbitFromMeasurement.figuresBy",
      ],
    ]);
  });

  test("carry the extra view centers where a mission offers them, leaving out a name the reader does not know", () => {
    const offering: MissionDescription = {
      ...MISSION,
      viewCenters: ["sun-earth-l2"],
    };
    const written = serializeMissionFile(offering);
    expect(written).toContain('"viewCenters":["sun-earth-l2"],');
    expect(parseMissionFile(written)).toEqual(offering);
    expect(text).not.toContain("viewCenters");
    // A later writer's center is one center fewer.
    expect(
      parseMissionFile(
        edited(written, "viewCenters", () => ["mars", "sun-earth-l2"]),
      ),
    ).toEqual(offering);
    expect(
      parseMissionFile(edited(written, "viewCenters", () => ["mars"])),
    ).toEqual(MISSION);
    expectRefused(parseMissionFile, [
      [
        edited(written, "viewCenters", () => "sun-earth-l2"),
        "file.viewCenters",
      ],
      [edited(written, "viewCenters", () => [""]), "file.viewCenters[0]"],
    ]);
  });

  test("carry a followed payload's arrival where a source states it, and on no other vehicle", () => {
    // An invented followed payload with a made-up arrival.
    const withArrival: MissionDescription = {
      ...MISSION,
      vehicles: [
        ...MISSION.vehicles,
        {
          id: "telescope",
          kind: "payload",
          name: "Telescope",
          followed: true,
          arrivesAtMs: Date.parse("2026-12-01T00:00:00Z"),
        },
      ],
    };
    const written = serializeMissionFile(withArrival);
    expect(written).toContain(
      '"followed":true,"arrivesAt":"2026-12-01T00:00:00.000Z"',
    );
    expect(parseMissionFile(written)).toEqual(withArrival);
    expect(text).not.toContain("arrivesAt");
    expectRefused(parseMissionFile, [
      [written.replace('"followed":true', '"followed":false'), "file.vehicles"],
      [
        edited(written, "vehicles[0]", (vehicle) => ({
          ...(vehicle as object),
          arrivesAt: "2026-12-01T00:00:00.000Z",
        })),
        "file.vehicles[0]",
      ],
    ]);
  });

  test("ignores keys it does not know, without copying them", () => {
    const withUnknownKeys = edited(text, "vehicles[0]", (vehicle) => ({
      ...(vehicle as object),
      serial: "Booster 22",
    }))
      .replace(
        '"wording":"Liftoff"',
        '"wording":"Liftoff","__proto__":{"polluted":true}',
      )
      .replace(
        '{"format"',
        '{"__proto__":{"polluted":true},"rocket":"Starship","format"',
      );
    const parsed = parseMissionFile(withUnknownKeys);
    expect(parsed).toEqual(MISSION);
    expect(parsed.vehicles[0]).not.toHaveProperty("serial");
    expect(parsed).not.toHaveProperty("rocket");
    expect(parsed).not.toHaveProperty("polluted");
    expect(parsed.events[11]).not.toHaveProperty("polluted");
    expect({}).not.toHaveProperty("polluted");

    // Ids that are also names of Object.prototype's keys are plain ids.
    const renamed = new Map([
      ["booster", "__proto__"],
      ["ship", "constructor"],
    ]);
    const rename = (id: string): string => renamed.get(id) ?? id;
    const prototypeIds: MissionDescription = {
      ...MISSION,
      vehicles: MISSION.vehicles.map((vehicle) => ({
        ...vehicle,
        id: rename(vehicle.id),
      })),
      events: MISSION.events.map((event) => ({
        ...event,
        vehicleIds: event.vehicleIds.map(rename),
      })),
    };
    expect(parseMissionFile(serializeMissionFile(prototypeIds))).toEqual(
      prototypeIds,
    );
  });

  test("refuses malformed input, saying where and what is wrong", () => {
    expectRefused(parseMissionFile, [
      [
        edited(text, "format", () => "open-launch-tracker-trajectories"),
        'file.format: expected "open-launch-tracker-mission", got "open-launch-tracker-trajectories"',
      ],
      [
        edited(text, "missionId", () => undefined),
        'file: is missing "missionId"',
      ],
      [
        edited(text, "missionId", () => "Starship Flight 15"),
        'file.missionId: expected lowercase letters and digits joined by single hyphens, such as "starship-flight-15", got "Starship Flight 15"',
      ],
      [
        edited(text, "generatedFromHistory", () => "no"),
        'file.generatedFromHistory: expected true or false, got "no"',
      ],
      [
        edited(text, "reviewed", () => true),
        "file.reviewed: expected false, or no key for a reviewed mission, got true",
      ],
      [
        edited(text, "generatedFromHistory", () => true),
        "file.reviewed: a mission generated from history has not been reviewed, so it must say false",
      ],
      [
        edited(text, "vehicles[0].kind", () => "rocket"),
        'file.vehicles[0].kind: expected "booster" or "upper-stage" or "ship" or "payload" or "payload-batch", got "rocket"',
      ],
      [
        edited(text, "vehicles", () => []),
        "file.vehicles: must hold at least one vehicle",
      ],
      [
        edited(text, "vehicles[1].id", () => "booster"),
        'file.vehicles[1].id: a second vehicle with id "booster"',
      ],
      [
        edited(text, "vehicles[0].followed", () => false),
        'file.vehicles[0]: a booster has no "followed"',
      ],
      [
        edited(text, "vehicles[2].followed", () => false),
        'file.vehicles[2]: a payload-batch has no "followed"',
      ],
      [
        edited(text, "vehicles[2].kind", () => "payload"),
        'file.vehicles[2]: a payload needs "followed"',
      ],
      [
        edited(text, "vehicles[2].shownAtEvent", () => "catch"),
        'file.vehicles[2].shownAtEvent: no event named "catch" concerns vehicle "payload-batch"',
      ],
      [
        edited(text, "events[0].vehicleIds[1]", () => "tower"),
        'file.events[0].vehicleIds[1]: names no vehicle of this mission: "tower"',
      ],
      [
        edited(text, "events[0].vehicleIds[1]", () => "booster"),
        'file.events[0].vehicleIds[1]: names vehicle "booster" twice',
      ],
      [
        edited(text, "events[2].name", () => "lox-load-start"),
        'file.events[2]: vehicle "booster" already has an event named "lox-load-start"',
      ],
      [
        edited(text, "events[18].flownState", () => "scrubbed"),
        'file.events[18].flownState: expected "not-flown" or "flown-differently", got "scrubbed"',
      ],
      [
        edited(text, "revision", () => 0),
        "file.revision: expected a whole number from 1 to 1000000000, got 0",
      ],
      [
        edited(text, "events[0].missionClockSeconds", () => "-00:50:00"),
        'file.events[0].missionClockSeconds: expected a finite number, got "-00:50:00"',
      ],
    ]);
  });

  test("refuses hostile input and unsafe addresses", () => {
    expectRefused(parseMissionFile, [
      [
        edited(text, "events[0].wording", () => "w".repeat(5_000_000)),
        "file.events[0].wording: is 5000000 characters long; at most 500 allowed",
      ],
      [
        edited(text, "name", () => "n".repeat(201)),
        "file.name: is 201 characters long; at most 200 allowed",
      ],
      [
        edited(text, "events", () =>
          Array.from({ length: 10_001 }, () => ({
            name: "e",
            vehicleIds: ["ship"],
          })),
        ),
        "file.events: holds 10001 entries; at most 10000 allowed",
      ],
      [
        edited(text, "vehicles", () => [
          ...manyVehicles,
          { id: "one-more", kind: "booster", name: "Booster" },
        ]),
        "file.vehicles: holds 1001 entries; at most 1000 allowed",
      ],
      [
        edited(text, "events[0].vehicleIds", () =>
          Array.from({ length: 80_000 }, (_, index) => `v${String(index)}`),
        ),
        "file.events[0].vehicleIds: holds 80000 entries; at most 1000 allowed",
      ],
      // Each event may concern up to 1000 vehicles, but all of them
      // together at most 20 000 vehicle ids.
      [
        edited(
          edited(text, "vehicles", () => manyVehicles),
          "events",
          () =>
            Array.from({ length: 21 }, (_, index) => ({
              name: `e${String(index)}`,
              vehicleIds: manyVehicles.map(({ id }) => id),
            })),
        ),
        "file.events[20].vehicleIds: brings the events' vehicle ids to 21000; at most 20000 in all allowed",
      ],
      [
        withStatusFile(`${"a/".repeat(600)}status.json`),
        "file.statusFile: is 1211 characters long; at most 1000 allowed",
      ],
    ]);

    const outsideThePublishedArea = [
      "../status.json",
      "missions/../../status.json",
      "missions/./status.json",
      "/missions/starship-flight-15/status.json",
      "missions//status.json",
      "missions/starship-flight-15/",
      "missions/%2e%2e/status.json",
      "missions\\status.json",
      "missions/.hidden.json",
      "missions/Status.json",
      "missions/status.json?v=2",
      "https://evil.example/status.json",
      "//evil.example/status.json",
      "javascript:alert(1)",
      "",
    ];
    expectRefused(
      parseMissionFile,
      outsideThePublishedArea.map((path) => [
        withStatusFile(path),
        "file.statusFile: expected a path within the published area",
      ]),
    );

    const unsafeLinks = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      " https://www.spacex.com/",
      "data:text/html,<script>alert(1)</script>",
      "http://www.spacex.com/",
      "HTTPS://www.spacex.com/",
      "https:www.spacex.com",
      "https:///www.spacex.com",
      "//www.spacex.com/",
      "/launches/starship-flight-15",
      "https://www.spacex.com@evil.example/",
      "https://www.spacex.com:8443/",
      "https://localhost/",
      "https://www.spacex.com./",
      "https://-spacex.com/",
      "https://www.spacex.com/a b",
      'https://www.spacex.com/"onmouseover="alert(1)',
      "https://www.spacex.com/<script>",
      "https://www.spacex.com\\@evil.example/",
      "https://www.spacex.com/%zz",
      "https://www.spacex.com/#a#b",
      "https://xn--spcex-gra.com/é",
      "https://spacéx.com/",
      "https://www.spacex.com/\n",
      "https://www.spacex.com/it's",
      // Hosts that are IP addresses to the URL parser, that it refuses, or
      // that never lead to a public site.
      "https://127.0.0.1/",
      "https://169.254.169.254/latest/meta-data/",
      "https://0x7f.1/",
      "https://example.123/",
      "https://foo.localhost/",
      "https://a.local/",
      "https://metadata.google.internal/",
      "https://launch.test/",
      "https://www.example.com/",
      "https://WWW.SpaceX.com/",
      "https://xn--spcex-gra.com/",
      `https://${"a".repeat(64)}.com/`,
      `https://${"a.".repeat(125)}coms/`,
    ];
    expectRefused(
      parseMissionFile,
      unsafeLinks.map((url) => [
        withStream(url),
        "file.officialStream.url: expected an https address",
      ]),
    );
    expectRefused(parseMissionFile, [
      [
        edited(text, "stillRunByOperator", () => ({
          operatorSiteUrl: "javascript:void(0)",
        })),
        'file.stillRunByOperator.operatorSiteUrl: expected an https address such as "https://www.spacex.com/launches", got "javascript:void(0)"',
      ],
    ]);

    // Ordinary addresses pass unchanged, and the URL parser, which a page
    // uses, finds in each the host it names.
    const { URL: WhatwgUrl } = globalThis as unknown as {
      URL: new (url: string) => { host: string };
    };
    const longestHost = `${"a.".repeat(125)}com`;
    for (const [url, host] of [
      ["https://x.com/SpaceX/status/1989000000000000000?s=20#top", "x.com"],
      [
        "https://en.wikipedia.org/wiki/Starship_flight_15_(2026)",
        "en.wikipedia.org",
      ],
      ["https://www.youtube.com/watch?v=abc-DEF_123&t=60s", "www.youtube.com"],
      ["https://www.spacex.com/caf%C3%A9", "www.spacex.com"],
      ["https://0x7f.1.com", "0x7f.1.com"],
      [`https://${longestHost}/`, longestHost],
    ] as const) {
      expect(parseMissionFile(withStream(url)).officialStream?.url).toBe(url);
      expect(new WhatwgUrl(url).host).toBe(host);
    }
    expect(longestHost).toHaveLength(253);

    // So does every host the reader accepts among many made of the
    // characters that matter to the URL parser.
    let seed = 1;
    const random = (below: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    let accepted = 0;
    for (let index = 0; index < 5_000; index += 1) {
      const host = Array.from(
        { length: 1 + random(12) },
        () => "ax0.-9f"[random(7)],
      ).join("");
      const url = `https://${host}/`;
      let read: string | undefined;
      try {
        read = parseMissionFile(withStream(url)).officialStream?.url;
      } catch {
        continue;
      }
      accepted += 1;
      expect(read).toBe(url);
      expect(new WhatwgUrl(url).host).toBe(host);
    }
    expect(accepted).toBeGreaterThan(100);
  });
});
