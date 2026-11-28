import { expect, test } from "vitest";
import {
  isMissionId,
  missionIdFromAddress,
  missionQuery,
} from "#lib/mission-address.js";
import {
  addressWithMoment,
  momentFromAddress,
} from "#lib/moment-in-address.js";
import {
  isInMissionFolder,
  missionFilePath,
  MISSION_LIST_PATH,
  publishedAreaRoot,
  publishedFileAddress,
  readPublishedFilesAddress,
} from "#lib/published/area.js";

test("the path convention: the area is the setting's folder for version 1, and a mission's file is found from its identity", () => {
  const site = "https://openlaunchtracker.org";
  // On the site's own origin, the default, and on another.
  const own = publishedAreaRoot(readPublishedFilesAddress(undefined), site);
  expect(own.href).toBe("https://openlaunchtracker.org/published/v1/");
  const other = publishedAreaRoot(
    readPublishedFilesAddress("https://data.openlaunchtracker.org"),
    site,
  );
  expect(other.href).toBe("https://data.openlaunchtracker.org/v1/");

  expect(missionFilePath("starship-flight-15")).toBe(
    "missions/starship-flight-15/mission.json",
  );
  expect(
    publishedFileAddress(other, missionFilePath("starship-flight-15")).href,
  ).toBe(
    "https://data.openlaunchtracker.org/v1/missions/starship-flight-15/mission.json",
  );
  expect(publishedFileAddress(own, MISSION_LIST_PATH).href).toBe(
    "https://openlaunchtracker.org/published/v1/missions.json",
  );
  // A path is built only from a mission id.
  expect(() => missionFilePath("../secrets")).toThrow(RangeError);
});

test("a mission's status file and trajectory files lie within its own folder", () => {
  const id = "starship-flight-15";
  for (const inside of [
    "missions/starship-flight-15/status.json",
    "missions/starship-flight-15/trajectories-2.json",
    "missions/starship-flight-15/2026/status.json",
  ]) {
    expect(isInMissionFolder(id, inside), inside).toBe(true);
  }
  for (const outside of [
    // Another mission's, including one whose id starts with this one's.
    "missions/starship-flight-16/status.json",
    "missions/starship-flight-15-rerun/status.json",
    "missions/starship-flight-15",
    "missions/starship-flight-15/",
    "status.json",
    "missions.json",
  ]) {
    expect(isInMissionFolder(id, outside), outside).toBe(false);
  }
});

test("the setting takes a path on the site or an https address, and nothing else", () => {
  expect(readPublishedFilesAddress("  ")).toBe("/published/");
  expect(readPublishedFilesAddress("/data")).toBe("/data/");
  expect(readPublishedFilesAddress("https://data.example.org/olt")).toBe(
    "https://data.example.org/olt/",
  );
  expect(readPublishedFilesAddress("http://127.0.0.1:4174/published/")).toBe(
    "http://127.0.0.1:4174/published/",
  );
  for (const refused of [
    "published",
    "//evil.example/files",
    "/a/../b",
    "http://data.example.org/",
    "https://user:secret@data.example.org/",
    "https://data.example.org/?v=1",
    "javascript:alert(1)",
  ]) {
    expect(() => readPublishedFilesAddress(refused), refused).toThrow(
      "PUBLISHED_FILES_ADDRESS",
    );
  }
});

test("the mission page's address names the mission in its query, beside the moment", () => {
  const address = new URL(
    `https://openlaunchtracker.org/mission/${missionQuery("starship-flight-15")}`,
  );
  expect(address.search).toBe("?id=starship-flight-15");
  expect(missionIdFromAddress(address)).toBe("starship-flight-15");
  // The moment is written and read as before, and the mission is kept.
  const atMoment = addressWithMoment(address, 139);
  expect(atMoment.search).toBe("?id=starship-flight-15&t=00:02:19");
  expect(missionIdFromAddress(atMoment)).toBe("starship-flight-15");
  expect(momentFromAddress(atMoment)).toBe(139);
  expect(missionIdFromAddress(addressWithMoment(atMoment, undefined))).toBe(
    "starship-flight-15",
  );

  // Anything that is not a mission id names no mission.
  for (const query of [
    "",
    "?t=00:02:19",
    "?id=",
    "?id=../x",
    "?id=Flight%2015",
    // More than one, even the same one twice.
    "?id=starship-flight-15&id=crew-13",
    "?id=starship-flight-15&id=starship-flight-15",
    "?id=starship-flight-15&id=",
  ]) {
    expect(
      missionIdFromAddress(new URL(`https://x.org/mission/${query}`)),
    ).toBe(undefined);
  }
  expect(isMissionId("__proto__")).toBe(false);
  expect(() => missionQuery("a&t=1")).toThrow(RangeError);
});
