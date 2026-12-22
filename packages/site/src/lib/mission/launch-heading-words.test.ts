import { createInstance } from "i18next";
import { expect, test } from "vitest";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import { launchHeadingNote } from "#lib/mission/launch-heading-words.js";
import { missionFromFiles } from "#lib/mission-page/mission-from-files.js";
import { testFiles } from "#lib/mission-page/test-files.js";

const i18n = createInstance();
void i18n.init({
  lng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false },
});
const t: Translator = i18n.getFixedT("en");

test("a mission whose file says its heading is known only as a quadrant, or estimated only as a half, or that it is drawn only to staging, says so in one line, and no other mission says anything", () => {
  const files = testFiles();
  const shown = (mission: typeof files.mission) => {
    const made = missionFromFiles({ ...files, mission });
    if (made.show !== "mission") throw new Error("not a mission");
    return made.mission;
  };
  expect(
    launchHeadingNote(
      t,
      shown({ ...files.mission, launchDirectionKnownOnlyAs: "northeast" }),
    ),
  ).toEqual({
    words: "Heading known only as northeasterly.",
    approximate: true,
  });
  // An Upcoming mission drawn only as far as staging on a heading
  // estimated from its pad's usual half of the compass, as USSF-317's.
  expect(
    launchHeadingNote(
      t,
      shown({
        ...files.mission,
        launchDirectionEstimatedAs: "south",
        drawnOnlyToStaging: true,
      }),
    ),
  ).toEqual({
    words:
      "Drawn only as far as staging, on a heading estimated only as southward; the rest of the flight is not drawn.",
    approximate: true,
  });
  // A vehicle Launch Library 2 reports did not get to its planned end:
  // what was reported, by whom, and nothing more.
  const [vehicle] = files.mission.vehicles;
  if (vehicle === undefined) throw new Error("no vehicle");
  expect(
    launchHeadingNote(
      t,
      shown({
        ...files.mission,
        drawnOnlyToStaging: true,
        reportedNotSuccessful: [
          {
            vehicleId: vehicle.id,
            reported: "landing-not-successful",
            reportedBy: "launch-library-2",
          },
        ],
      }),
    ),
  ).toEqual({
    words: `\u2068${vehicle.name}\u2069: landing reported not successful, according to Launch Library 2, so it is drawn only as far as staging.`,
    approximate: false,
  });
  // The file's keys are carried only where the file has them, so that a
  // mission without them stays equal by value to what was on show.
  for (const key of [
    "launchDirectionKnownOnlyAs",
    "launchDirectionEstimatedAs",
    "drawnOnlyToStaging",
    "reportedNotSuccessful",
  ]) {
    expect(shown(files.mission)).not.toHaveProperty(key);
  }
  expect(launchHeadingNote(t, shown(files.mission))).toBeUndefined();
});
