import { describe, expect, test } from "vitest";
import type { LaunchLibrary2Launch } from "./launch-library-2";
import { matchLaunchesToMissions, missionLinkOf } from "./launch-matching";
import type { MissionListEntry } from "./spacex";

// Hand-made launches and missions: only the links and ids matter here.
function launch(
  id: string,
  spaceXInfoUrls: string[],
  spaceXUpdateUrls: string[] = [],
): LaunchLibrary2Launch {
  return {
    id,
    name: `Launch ${id}`,
    status: { id: 3, name: "Launch Successful" },
    lastUpdatedMs: 0,
    scheduledTZeroMs: 0,
    scheduledTZeroPrecision: null,
    launchWindow: { openMs: 0, closeMs: 0 },
    pad: null,
    rocketName: "Falcon 9",
    mission: null,
    spaceXInfoUrls,
    spaceXUpdateUrls,
    failReason: null,
    stages: [],
  };
}

function mission(link: string): MissionListEntry {
  return {
    link,
    title: `Mission ${link}`,
    vehicle: "Falcon 9",
    launchSite: null,
    launchDate: null,
    launchTime: null,
    missionStatus: "final",
    correlationId: null,
    returnSite: null,
  };
}

describe("matching launches to SpaceX missions", () => {
  test("matches a launch to the mission whose SpaceX page it names, in each form seen", () => {
    const missions = [
      mission("crs33"),
      mission("tracers"),
      mission("echostar105-ses11 "),
    ];
    const launches = [
      launch(
        "a",
        ["https://www.spacex.com/launches/crs33"],
        [
          "https://spacex.com/launches/crs33",
          "https://www.spacex.com/launches/crs-33",
        ],
      ),
      launch(
        "b",
        [],
        ["https://www.spacex.com/launches/mission/?missionId=tracers"],
      ),
      launch("c", ["https://www.spacex.com/launches/echostar105-ses11%20"]),
    ];
    const result = matchLaunchesToMissions(launches, missions);
    expect(
      result.matches.map(
        ({ launch, mission, addresses, addressesNamingNoMission }) => ({
          id: launch.id,
          link: mission.link,
          addresses,
          addressesNamingNoMission,
        }),
      ),
    ).toEqual([
      {
        id: "a",
        link: "crs33",
        addresses: [
          "https://www.spacex.com/launches/crs33",
          "https://spacex.com/launches/crs33",
        ],
        // Named, but on no mission: carried with the match, not dropped.
        addressesNamingNoMission: ["https://www.spacex.com/launches/crs-33"],
      },
      {
        id: "b",
        link: "tracers",
        addresses: [
          "https://www.spacex.com/launches/mission/?missionId=tracers",
        ],
        addressesNamingNoMission: [],
      },
      {
        id: "c",
        link: "echostar105-ses11 ",
        addresses: ["https://www.spacex.com/launches/echostar105-ses11%20"],
        addressesNamingNoMission: [],
      },
    ]);
    expect(result.unmatchedLaunches).toEqual([]);
    expect(result.unmatchedMissions).toEqual([]);
  });

  test("leaves a launch with no SpaceX page for a listed mission unmatched, and never guesses", () => {
    const missions = [mission("sl-10-56"), mission("crs34")];
    const launches = [
      launch("none", []),
      launch("other pages", [
        "https://www.spacex.com/vehicles/falcon-9",
        // Not the address SpaceX wrote: no slash or case is forgiven.
        "https://www.spacex.com/launches/crs34/",
        "https://www.spacex.com/launches/CRS34",
      ]),
      launch("unlisted", ["https://www.spacex.com/launches/starlinkg10-56"]),
    ];
    const result = matchLaunchesToMissions(launches, missions);
    expect(result.matches).toEqual([]);
    expect(
      result.unmatchedLaunches.map(({ launch, reason }) => [launch.id, reason]),
    ).toEqual([
      ["none", { kind: "noMissionAddress" }],
      ["other pages", { kind: "noMissionWithLink", links: ["CRS34"] }],
      ["unlisted", { kind: "noMissionWithLink", links: ["starlinkg10-56"] }],
    ]);
    expect(
      result.unmatchedMissions.map(({ mission, reason }) => [
        mission.link,
        reason,
      ]),
    ).toEqual([
      ["sl-10-56", { kind: "noLaunch" }],
      ["crs34", { kind: "noLaunch" }],
    ]);
  });

  test("picks nothing when the pages are ambiguous, and says why on both sides", () => {
    const missions = [
      mission("shared"),
      mission("first"),
      mission("second"),
      mission("twice"),
      mission("twice"),
      mission("alone"),
      mission("once"),
      mission("clean"),
    ];
    // One launch given twice: two entries name "once".
    const twiceGiven = launch("u", ["https://www.spacex.com/launches/once"]);
    const launches = [
      // Two launches name one mission.
      launch("p", ["https://www.spacex.com/launches/shared"]),
      launch("q", [], ["https://www.spacex.com/launches/shared"]),
      // One launch names two missions, and takes "alone" from "s".
      launch("r", [
        "https://www.spacex.com/launches/first",
        "https://www.spacex.com/launches/second",
        "https://www.spacex.com/launches/alone",
      ]),
      launch("s", ["https://www.spacex.com/launches/alone"]),
      // A link on two of the missions given.
      launch("t", ["https://www.spacex.com/launches/twice"]),
      twiceGiven,
      twiceGiven,
      // The one launch that is not ambiguous.
      launch("v", ["https://www.spacex.com/launches/clean"]),
    ];
    const result = matchLaunchesToMissions(launches, missions);
    const pairs = (matching: typeof result) =>
      matching.matches.map(({ launch, mission }) => [launch.id, mission.link]);
    expect(pairs(result)).toEqual([["v", "clean"]]);
    // The order the launches and missions are given in changes nothing.
    expect(
      pairs(
        matchLaunchesToMissions(
          [...launches].reverse(),
          [...missions].reverse(),
        ),
      ),
    ).toEqual([["v", "clean"]]);
    expect(
      result.unmatchedLaunches.map(({ launch, reason }) => [launch.id, reason]),
    ).toEqual([
      [
        "p",
        {
          kind: "missionNamedByOtherLaunches",
          link: "shared",
          launchIds: ["q"],
        },
      ],
      [
        "q",
        {
          kind: "missionNamedByOtherLaunches",
          link: "shared",
          launchIds: ["p"],
        },
      ],
      ["r", { kind: "severalMissions", links: ["first", "second", "alone"] }],
      [
        "s",
        {
          kind: "missionNamedByOtherLaunches",
          link: "alone",
          launchIds: ["r"],
        },
      ],
      ["t", { kind: "linkOnSeveralMissions", link: "twice", missions: 2 }],
      [
        "u",
        { kind: "missionNamedByOtherLaunches", link: "once", launchIds: ["u"] },
      ],
      [
        "u",
        { kind: "missionNamedByOtherLaunches", link: "once", launchIds: ["u"] },
      ],
    ]);
    expect(
      result.unmatchedMissions.map(({ mission, reason }) => [
        mission.link,
        reason,
      ]),
    ).toEqual([
      ["shared", { kind: "severalLaunches", launchIds: ["p", "q"] }],
      [
        "first",
        {
          kind: "launchNamesOtherMissions",
          launchId: "r",
          links: ["second", "alone"],
        },
      ],
      [
        "second",
        {
          kind: "launchNamesOtherMissions",
          launchId: "r",
          links: ["first", "alone"],
        },
      ],
      [
        "twice",
        { kind: "linkOnSeveralMissions", missions: 2, launchIds: ["t"] },
      ],
      [
        "twice",
        { kind: "linkOnSeveralMissions", missions: 2, launchIds: ["t"] },
      ],
      ["alone", { kind: "severalLaunches", launchIds: ["r", "s"] }],
      ["once", { kind: "severalLaunches", launchIds: ["u", "u"] }],
    ]);
  });

  test("reads a mission's link only from SpaceX's own page address, exactly", () => {
    const cases: [string, string | undefined][] = [
      ["https://www.spacex.com/launches/crs34", "crs34"],
      ["HTTPS://WWW.SPACEX.COM/launches/crs34", "crs34"],
      ["https://notspacex.com/launches/crs34", undefined],
      ["https://spacex.com.evil.example/launches/crs34", undefined],
      ["https://content.spacex.com/launches/crs34", undefined],
      ["https://www.spacex.com:443/launches/crs34", undefined],
      ["https://someone@www.spacex.com/launches/crs34", undefined],
      ["https://www.spacex.com/launches/crs%zz", undefined],
      ["https://www.spacex.com/launches/crs34?ref=x", undefined],
      ["https://www.spacex.com/launches/mission/?missionId=crs34", "crs34"],
      [
        "https://www.spacex.com/launches/mission/?missionId=crs34&utm_source=x",
        undefined,
      ],
      [
        "https://www.spacex.com/launches/mission/?missionId=crs34#top",
        undefined,
      ],
    ];
    expect(cases.map(([address]) => [address, missionLinkOf(address)])).toEqual(
      cases,
    );
    // A link is the whole of what the address names, never a prefix of it.
    const { matches, unmatchedLaunches } = matchLaunchesToMissions(
      [launch("a", ["https://www.spacex.com/launches/crs34"])],
      [mission("crs3")],
    );
    expect(matches).toEqual([]);
    expect(unmatchedLaunches.map(({ reason }) => reason)).toEqual([
      { kind: "noMissionWithLink", links: ["crs34"] },
    ]);
  });
});
