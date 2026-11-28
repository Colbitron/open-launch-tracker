import { describe, expect, test } from "vitest";
import detail from "../../../../data/snapshots/spacex/starship-flight-15/mission-detail.json";
import { readMissionDetail } from "./mission-detail";
import { differencesOf, edited, readValue } from "../test-support";

describe("the mission detail reader", () => {
  test("reads Flight 15's timelines, webcast and tracker switch from the snapshot", () => {
    const {
      preLaunchTimeline,
      postLaunchTimeline,
      webcasts,
      vehicleTrackerEnabled,
    } = readValue(readMissionDetail(detail));
    const pre = preLaunchTimeline ?? [];
    const post = postLaunchTimeline ?? [];

    expect(pre).toHaveLength(12);
    // "00:50:00" before T-zero, down to "00:00:00".
    expect(pre[0]).toEqual({
      id: 44133,
      time: "00:50:00",
      missionClockSeconds: -3000,
      description:
        "SpaceX Flight Director conducts poll and verifies GO for propellant load",
    });
    expect(Object.is(pre.at(-1)?.missionClockSeconds, 0)).toBe(true);

    expect(post).toHaveLength(26);
    expect(post[0]).toEqual({
      id: 44481,
      time: "00:00:00",
      missionClockSeconds: 0,
      description: "Liftoff",
    });
    expect(post[2]).toEqual({
      id: 44483,
      time: "00:02:19",
      missionClockSeconds: 139,
      description: "Super Heavy MECO (most engines cut off)",
    });
    expect(post.at(-1)).toEqual({
      id: 44506,
      time: "22:32:34",
      missionClockSeconds: 22 * 3600 + 32 * 60 + 34,
      description: "Starship landing burn shutdown and catch",
    });

    expect(webcasts).toEqual([
      { videoId: "2brajgZlOKRMka", streamingVideoType: "x-live-studio" },
    ]);
    expect(vehicleTrackerEnabled).toBe(false);
  });

  test("reports a relied-on field that is renamed, removed or of another type", () => {
    expect(
      differencesOf(
        readMissionDetail(
          edited(detail, ["postLaunchTimeline", "timelineEntries"], {
            rename: "entries",
          }),
        ),
      ).map((difference) => difference.message),
    ).toEqual([
      "SpaceX mission detail, postLaunchTimeline.timelineEntries: expected an array, found nothing (the field is missing).",
    ]);
    expect(
      differencesOf(
        readMissionDetail(
          edited(detail, ["webcasts", 0, "videoId"], { remove: true }),
        ),
      ),
    ).toMatchObject([{ firstPath: "webcasts[0].videoId" }]);
    expect(
      differencesOf(
        readMissionDetail(
          edited(
            detail,
            ["preLaunchTimeline", "timelineEntries", 1, "description"],
            {
              set: ["Booster LOX load underway"],
            },
          ),
        ),
      ),
    ).toMatchObject([
      {
        firstPath: "preLaunchTimeline.timelineEntries[1].description",
        found: "an array of 1 items",
      },
    ]);
  });

  test("reads every time form SpaceX writes, keeping it as written, and reports any other", () => {
    // Invented entries, one per form. `null` is a time that must be reported.
    const forms: [
      timeline: "preLaunchTimeline" | "postLaunchTimeline",
      time: unknown,
      missionClockSeconds: number | null,
    ][] = [
      ["postLaunchTimeline", "00:02:31", 151],
      ["postLaunchTimeline", "0:54:39", 3279],
      ["postLaunchTimeline", "100:00:00", 360_000],
      ["postLaunchTimeline", "01:02:06 ", 3726],
      ["postLaunchTimeline", "0:54:39\t\t", 3279],
      ["postLaunchTimeline", `00:02:31${" ".repeat(64)}`, 151],
      ["preLaunchTimeline", "00:53:00", -3180],
      ["preLaunchTimeline", "- 00:53:00", -3180],
      ["preLaunchTimeline", "- 00:00:00", 0],
      ["preLaunchTimeline", "-00:53:00", null],
      ["preLaunchTimeline", "+ 00:53:00", null],
      ["preLaunchTimeline", "-  00:53:00", null],
      ["postLaunchTimeline", "- 00:53:00", null],
      ["postLaunchTimeline", " 00:02:31", null],
      ["postLaunchTimeline", `00:02:31${" ".repeat(65)}`, null],
      ["postLaunchTimeline", "00:02:31\n", null],
      ["postLaunchTimeline", "00:54:444", null],
      ["postLaunchTimeline", "2:19", null],
      ["postLaunchTimeline", "1000:00:00", null],
      ["postLaunchTimeline", "00:61:00", null],
      ["postLaunchTimeline", "00:02:19.5", null],
      ["postLaunchTimeline", "6:44 p.m. ET", null],
      ["postLaunchTimeline", "", null],
      ["postLaunchTimeline", 139, null],
      ["postLaunchTimeline", null, null],
    ];
    for (const [timeline, time, missionClockSeconds] of forms) {
      const entry = { id: 7, time, description: "Invented event" };
      const invented = {
        webcasts: [{ videoId: "1234567\t", streamingVideoType: "x" }],
        vehicleTrackerEnabled: null,
        preLaunchTimeline: null,
        postLaunchTimeline: null,
        [timeline]: { timelineEntries: [entry] },
      };
      const result = readMissionDetail(invented);
      if (missionClockSeconds === null) {
        expect(result.outcome, JSON.stringify(time)).toBe("shapeChanged");
        expect(differencesOf(result), JSON.stringify(time)).toMatchObject([
          { firstPath: `${timeline}.timelineEntries[0].time` },
        ]);
        continue;
      }
      const value = readValue(result);
      expect(value[timeline], JSON.stringify(time)).toEqual([
        { ...entry, missionClockSeconds },
      ]);
      // A webcast's id is kept without the white space at its ends.
      expect(value.webcasts).toEqual([
        { videoId: "1234567", streamingVideoType: "x" },
      ]);
    }

    // An entry's id must be there, and a positive whole number: one row for
    // each part of that rule.
    for (const id of [undefined, 0, 1.5, "7"]) {
      const entry = { id, time: "00:02:31", description: "Invented event" };
      const result = readMissionDetail({
        webcasts: [],
        vehicleTrackerEnabled: null,
        preLaunchTimeline: null,
        postLaunchTimeline: { timelineEntries: [entry] },
      });
      expect(differencesOf(result), String(id)).toMatchObject([
        { firstPath: "postLaunchTimeline.timelineEntries[0].id" },
      ]);
    }
  });
});
