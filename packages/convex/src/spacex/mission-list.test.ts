import { describe, expect, test } from "vitest";
import entry from "../../../../data/snapshots/spacex/starship-flight-15/mission-list-entry.json";
import { readMissionList } from "./mission-list";
import { differencesOf, edited, readValue } from "../test-support";

// The snapshot keeps only Flight 15's entry from the list, so the tests put
// it back in a list.
const list = [entry];

describe("the mission list reader", () => {
  test("reads Flight 15's entry from the snapshot", () => {
    expect(readValue(readMissionList(list))).toEqual([
      {
        link: "starship-flight-15",
        title: "Starship Flight 15",
        vehicle: "Starship",
        launchSite: "Pad 2, Starbase",
        launchDate: null,
        launchTime: null,
        missionStatus: "upcoming",
        correlationId:
          "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC",
        returnSite: "Mechazilla",
      },
    ]);
  });

  test("reports a relied-on field that is renamed, removed or of another type", () => {
    expect(
      differencesOf(
        readMissionList(edited(list, [0, "launchSite"], { rename: "site" })),
      ).map((difference) => difference.message),
    ).toEqual([
      "SpaceX mission list, [0].launchSite: expected a string of at most 2000 characters of well-formed Unicode, or null, found nothing (the field is missing).",
    ]);
    expect(
      differencesOf(
        readMissionList(edited(list, [0, "link"], { remove: true })),
      ),
    ).toMatchObject([{ firstPath: "[0].link" }]);
    expect(
      differencesOf(readMissionList(edited(list, [0, "title"], { set: 15 }))),
    ).toMatchObject([{ firstPath: "[0].title", found: "the number 15" }]);
  });

  test("reads the good entries of a list with a bad one, and reports the bad one", () => {
    // SpaceX's real list has this link, trailing space included.
    const spaced = edited(entry, ["link"], { set: "echostar105-ses11 " });
    const bad = edited(entry, ["link"], { set: "starship-flight-15\n" });
    const result = readMissionList([spaced, bad, entry]);
    expect(result).toMatchObject({
      outcome: "partlyRead",
      entriesNotRead: 1,
      differences: [{ firstPath: "[1].link" }],
    });
    expect(
      result.outcome === "partlyRead"
        ? result.value.map((mission) => mission.link)
        : [],
    ).toEqual(["echostar105-ses11 ", "starship-flight-15"]);
  });

  test("reports an empty list, which would replace every mission with none", () => {
    expect(
      differencesOf(readMissionList([])).map(
        (difference) => difference.message,
      ),
    ).toEqual([
      "SpaceX mission list, the top level: expected an array of at least one mission, found an array of 0 items.",
    ]);
  });

  test("groups one difference repeated across entries", () => {
    const renamed = edited(list, [0, "correlationId"], { rename: "id" });
    const three = [renamed, renamed, renamed].flat();
    expect(differencesOf(readMissionList(three))).toMatchObject([
      {
        pattern: "[*].correlationId",
        firstPath: "[0].correlationId",
        occurrences: 3,
      },
    ]);
  });
});
