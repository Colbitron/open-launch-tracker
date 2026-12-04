import { describe, expect, test } from "vitest";
import excerpt from "../../../../data/snapshots/launch-library-2/starship-flight-15/launches-detailed-excerpt.json";
import { differencesOf, edited, readValue } from "../test-support";
import { isSpaceXAddress } from "./kept-fields";
import { readLaunchLibrary2Launches } from "./launches";
import {
  flight15Page as response,
  INVENTED_PERSONAL_TEXT,
  INVENTED_SPACEX_PAGE,
  inventedPageWithPersonalFields,
} from "./test-launches";

const launch = response.results[0];
const tZeroMs = Date.parse("2026-11-13T22:47:36Z");
const boosterPath = ["results", 0, "rocket", "launcher_stage", 0];

/** The launches of a result that must have read only parts of its launches. */
function partlyReadLaunches(
  result: ReturnType<typeof readLaunchLibrary2Launches>,
) {
  expect(result).toMatchObject({ outcome: "partlyRead", entriesNotRead: 0 });
  return result.outcome === "partlyRead" ? result.value.launches : [];
}

describe("the Launch Library 2 launches reader", () => {
  test("reads Flight 15 from the excerpt, with the fields it leaves out added", () => {
    expect(readValue(readLaunchLibrary2Launches(response))).toEqual({
      isLastPage: true,
      launches: [
        {
          id: "0f867f0c-5422-4d44-93b8-d7faaae7019b",
          name: "Starship | Starlink Group 31-2 (Starship Flight 15)",
          status: { id: 9, name: "Payload Deployed" },
          lastUpdatedMs: Date.parse("2026-11-14T02:11:54Z"),
          scheduledTZeroMs: tZeroMs,
          scheduledTZeroPrecision: { id: 0, name: "Second" },
          launchWindow: {
            openMs: Date.parse("2026-11-13T22:45:00Z"),
            closeMs: Date.parse("2026-11-14T00:00:00Z"),
          },
          pad: {
            id: 235,
            name: "Orbital Launch Pad 2",
            latitudeDegrees: 25.99677,
            longitudeDegrees: -97.15799,
          },
          rocketName: "Starship",
          mission: {
            name: "Starlink Group 31-2 (Starship Flight 15)",
            orbit: { id: 8, name: "Low Earth Orbit", abbrev: "LEO" },
            type: "Communications",
          },
          spaceXInfoUrls: [
            "https://www.spacex.com/launches/starship-flight-15",
          ],
          spaceXUpdateUrls: [
            "https://www.spacex.com/launches/starship-flight-15",
          ],
          failReason: null,
          launchDesignator: null,
          stages: [
            {
              stageKind: "launcherStage",
              serialNumber: "Booster 22",
              landing: {
                attempted: true,
                succeeded: false,
                description:
                  "The Super Heavy Booster 22 did not attempt a return back to the launch site at Starbase and splashed down in the Gulf of Mexico instead, due to an abort triggered before landing burn.",
                location: {
                  id: 53,
                  name: "Orbital Launch Mount B",
                  abbrev: "OLM-B",
                  latitudeDegrees: 25.996603,
                  longitudeDegrees: -97.158251,
                },
                type: { id: 2, name: "Return to Launch Site", abbrev: "RTLS" },
                downrangeDistanceKm: 0,
              },
            },
            {
              stageKind: "spacecraftStage",
              serialNumber: "S42",
              landing: {
                attempted: true,
                succeeded: null,
                description:
                  "Ship 42 will attempt to return to its launch site at Starbase.",
                location: {
                  id: 53,
                  name: "Orbital Launch Mount B",
                  abbrev: "OLM-B",
                  latitudeDegrees: 25.996603,
                  longitudeDegrees: -97.158251,
                },
                type: { id: 2, name: "Return to Launch Site", abbrev: "RTLS" },
                downrangeDistanceKm: 0,
              },
            },
          ],
        },
      ],
    });
  });

  test("reports a relied-on field that is renamed, removed or of another type", () => {
    expect(
      differencesOf(
        readLaunchLibrary2Launches(
          edited(response, ["results", 0, "net"], { rename: "net_time" }),
        ),
      ).map((difference) => difference.message),
    ).toEqual([
      "Launch Library 2 launches response, results[0].net: expected a UTC time written like 2026-11-13T22:47:36Z, between 1957 and 2099, found nothing (the field is missing).",
    ]);
    const withoutSuccess = readLaunchLibrary2Launches(
      edited(response, [...boosterPath, "landing", "success"], {
        remove: true,
      }),
    );
    expect(differencesOf(withoutSuccess, "partlyRead")).toMatchObject([
      { firstPath: "results[0].rocket.launcher_stage[0].landing.success" },
    ]);
    expect(partlyReadLaunches(withoutSuccess)[0]?.stages[0]).toEqual({
      stageKind: "launcherStage",
      serialNumber: "Booster 22",
      landing: null,
    });
    const padAsText = readLaunchLibrary2Launches(
      edited(response, ["results", 0, "pad", "latitude"], {
        set: "25.99677",
      }),
    );
    expect(differencesOf(padAsText, "partlyRead")).toMatchObject([
      { firstPath: "results[0].pad.latitude", found: 'the string "25.99677"' },
    ]);
    expect(partlyReadLaunches(padAsText)[0]?.pad).toBeNull();
  });

  test("keeps the scheduled time when a landing, net_precision or a booster's serial number is null, and reports the rest when a stage or net_precision has another shape", () => {
    let nulls = edited(response, [...boosterPath, "landing"], { set: null });
    nulls = edited(nulls, ["results", 0, "net_precision"], { set: null });
    nulls = edited(nulls, [...boosterPath, "launcher", "serial_number"], {
      set: null,
    });
    nulls = edited(nulls, ["results", 0, "failreason"], { set: null });
    const [read] = readValue(readLaunchLibrary2Launches(nulls)).launches;
    expect(read, "with nulls").toMatchObject({
      scheduledTZeroMs: tZeroMs,
      scheduledTZeroPrecision: null,
      failReason: null,
      stages: [{ serialNumber: null, landing: null }, { serialNumber: "S42" }],
    });

    let changed = edited(response, ["results", 0, "rocket", "launcher_stage"], {
      set: ["Booster 22"],
    });
    changed = edited(changed, ["results", 0, "net_precision"], { set: 0 });
    changed = edited(changed, ["results", 0, "failreason"], {
      remove: true,
    });
    const result = readLaunchLibrary2Launches(changed);
    expect(
      differencesOf(result, "partlyRead").map(({ firstPath }) => firstPath),
      "with other shapes",
    ).toEqual([
      "results[0].net_precision",
      "results[0].failreason",
      "results[0].rocket.launcher_stage[0]",
    ]);
    expect(partlyReadLaunches(result)[0], "with other shapes").toMatchObject({
      scheduledTZeroMs: tZeroMs,
      scheduledTZeroPrecision: null,
      failReason: null,
      stages: [{ stageKind: "spacecraftStage", serialNumber: "S42" }],
    });
  });

  test("says whether the page is the last", () => {
    const notLast = edited(response, ["next"], {
      set: "https://ll.thespacedevs.com/2.3.0/launches/?limit=1&offset=1",
    });
    expect(readValue(readLaunchLibrary2Launches(notLast)).isLastPage).toBe(
      false,
    );
    // Without next, a page could pass for the whole answer.
    expect(
      differencesOf(
        readLaunchLibrary2Launches(
          edited(response, ["next"], { remove: true }),
        ),
      ),
    ).toMatchObject([{ firstPath: "next" }]);
  });

  test("reads the good launches of a page with a bad one, and reports the bad one", () => {
    const later = edited(launch, ["id"], {
      set: "00000000-0000-4000-8000-000000000000",
    });
    // 30 February does not exist, though Date.parse would accept it.
    const bad = edited(launch, ["net"], { set: "2026-02-30T22:47:36Z" });
    const result = readLaunchLibrary2Launches({
      ...response,
      results: [launch, bad, later],
    });
    expect(result).toMatchObject({
      outcome: "partlyRead",
      entriesNotRead: 1,
      differences: [{ firstPath: "results[1].net" }],
    });
    expect(
      result.outcome === "partlyRead"
        ? result.value.launches.map((read) => read.id)
        : [],
    ).toEqual([
      "0f867f0c-5422-4d44-93b8-d7faaae7019b",
      "00000000-0000-4000-8000-000000000000",
    ]);
  });

  test("reads a page with no launches as none, and a response without results as a shape change", () => {
    expect(
      readValue(readLaunchLibrary2Launches({ ...response, results: [] }))
        .launches,
    ).toEqual([]);
    expect(
      differencesOf(
        readLaunchLibrary2Launches(
          edited(response, ["results"], { rename: "launches" }),
        ),
      ),
    ).toMatchObject([{ firstPath: "results" }]);
  });

  test("reads the fields the match needs, each on its own, and leaves out a part that does not read", () => {
    // The excerpt as committed leaves them out: the launch and its
    // T-zero are kept, and each missing part is reported.
    const fromExcerpt = readLaunchLibrary2Launches(excerpt);
    expect(
      differencesOf(fromExcerpt, "partlyRead").map(
        ({ firstPath }) => firstPath,
      ),
    ).toEqual([
      "results[0].rocket.configuration",
      "results[0].rocket.launcher_stage[0].landing.landing_location.id",
      "results[0].rocket.launcher_stage[0].landing.landing_location.abbrev",
      "results[0].rocket.launcher_stage[0].landing.downrange_distance",
      "results[0].rocket.spacecraft_stage[0].landing.landing_location.id",
      "results[0].rocket.spacecraft_stage[0].landing.landing_location.abbrev",
      "results[0].rocket.spacecraft_stage[0].landing.downrange_distance",
      "results[0].mission.name",
      "results[0].info_urls",
      "results[0].updates",
    ]);
    expect(partlyReadLaunches(fromExcerpt)[0]).toMatchObject({
      scheduledTZeroMs: tZeroMs,
      rocketName: null,
      mission: null,
      spaceXInfoUrls: [],
      spaceXUpdateUrls: [],
      stages: [
        { landing: { location: null, downrangeDistanceKm: null } },
        { landing: { location: null, downrangeDistanceKm: null } },
      ],
    });

    // A droneship has no coordinates, and a mission may have no orbit yet.
    let nulls = edited(
      response,
      [...boosterPath, "landing", "landing_location", "latitude"],
      { set: null },
    );
    nulls = edited(
      nulls,
      [...boosterPath, "landing", "landing_location", "longitude"],
      { set: null },
    );
    nulls = edited(nulls, ["results", 0, "mission", "orbit"], { set: null });
    const [read] = readValue(readLaunchLibrary2Launches(nulls)).launches;
    expect(read?.stages[0]?.landing?.location).toMatchObject({
      latitudeDegrees: null,
      longitudeDegrees: null,
    });
    expect(read?.mission?.orbit).toBeNull();

    // One bad URL is left out alone.
    const badUrl = readLaunchLibrary2Launches(
      edited(response, ["results", 0, "info_urls"], {
        set: [{ url: 7 }, { url: "https://www.spacex.com/launches/x" }],
      }),
    );
    expect(differencesOf(badUrl, "partlyRead")).toMatchObject([
      { firstPath: "results[0].info_urls[0].url" },
    ]);
    expect(partlyReadLaunches(badUrl)[0]?.spaceXInfoUrls).toEqual([
      "https://www.spacex.com/launches/x",
    ]);
  });

  test("reads the launch designator CelesTrak is asked by, and reports one of another form", () => {
    const designatorOf = (value: unknown) =>
      readLaunchLibrary2Launches(
        edited(response, ["results", 0, "launch_designator"], { set: value }),
      );
    expect(
      readValue(designatorOf("2026-157")).launches[0]?.launchDesignator,
    ).toBe("2026-157");
    // Not yet given, or given as empty: none, as normal. The excerpt, which
    // lacks the field, reads it as none with no difference (the test above).
    for (const absent of [null, ""]) {
      expect(
        readValue(designatorOf(absent)).launches[0]?.launchDesignator,
      ).toBeNull();
    }
    expect(
      partlyReadLaunches(readLaunchLibrary2Launches(excerpt))[0]
        ?.launchDesignator,
    ).toBeNull();
    // Of another form, such as one value seen in a saved answer, or with a piece.
    for (const odd of ["1026-U03", "2026-157A", 2026]) {
      const result = designatorOf(odd);
      expect(differencesOf(result, "partlyRead")).toMatchObject([
        { firstPath: "results[0].launch_designator" },
      ]);
      expect(partlyReadLaunches(result)[0]?.launchDesignator).toBeNull();
    }
  });

  test("reads no name of a person, and of the links only SpaceX's own", () => {
    const result = readLaunchLibrary2Launches(inventedPageWithPersonalFields);
    const [read] = readValue(result).launches;
    // A social media link and an update with no link are left out, without
    // a difference.
    expect(read?.spaceXInfoUrls).toEqual([INVENTED_SPACEX_PAGE]);
    expect(read?.spaceXUpdateUrls).toEqual([INVENTED_SPACEX_PAGE]);
    const text = JSON.stringify(result);
    for (const personal of INVENTED_PERSONAL_TEXT) {
      expect(text).not.toContain(personal);
    }
  });

  test("takes for SpaceX's own only a link whose host is spacex.com or a subdomain", () => {
    for (const link of [
      "https://www.spacex.com/launches/crew11",
      "https://spacex.com/launches/mission/?missionId=crew11",
      "http://content.SpaceX.com:443/x",
      "https://www.spacex.com",
    ]) {
      expect(isSpaceXAddress(link), link).toBe(true);
    }
    for (const link of [
      "https://x.com/spacex/status/1",
      "https://www.spacex.com.example.org/launches/crew11",
      "https://spacex.com@example.org/",
      "https://notspacex.com/",
      "https://sxcontent9668.azureedge.us/cms-assets/x.mp4",
      "ftp://www.spacex.com/",
      "www.spacex.com/launches/crew11",
    ]) {
      expect(isSpaceXAddress(link), link).toBe(false);
    }
  });
});
