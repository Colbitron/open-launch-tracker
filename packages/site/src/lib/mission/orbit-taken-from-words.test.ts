import { createInstance } from "i18next";
import { expect, test } from "vitest";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import {
  orbitFromMeasurementNote,
  orbitTakenFromNote,
} from "#lib/mission/orbit-taken-from-words.js";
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

test("a mission whose file names the launch its orbit was taken from says so in one line, and no other mission says anything", () => {
  const files = testFiles();
  const shown = (mission: typeof files.mission) => {
    const made = missionFromFiles({ ...files, mission });
    if (made.show !== "mission") throw new Error("not a mission");
    return made.mission;
  };
  const note = orbitTakenFromNote(
    t,
    shown({
      ...files.mission,
      // Late in the UTC day, so that a local date would differ west of UTC.
      orbitTakenFrom: {
        name: "Starlink Group 15-18",
        tZeroMs: Date.parse("2026-10-24T23:30:00Z"),
      },
    }),
  );
  expect(note?.replace(/[⁨⁩]/gu, "")).toBe(
    "Orbit taken from Starlink Group 15-18, launched 2026-10-24.",
  );
  // The file's key is carried only where the file has it.
  expect(shown(files.mission)).not.toHaveProperty("orbitTakenFrom");
  expect(orbitTakenFromNote(t, shown(files.mission))).toBeUndefined();
});

test("a flown mission whose file says its orbit was corrected from its satellites' measured orbit says so in one line, and no other mission says it", () => {
  const files = testFiles();
  const shown = (mission: typeof files.mission) => {
    const made = missionFromFiles({ ...files, mission });
    if (made.show !== "mission") throw new Error("not a mission");
    return made.mission;
  };
  const corrected = shown({
    ...files.mission,
    orbitFromMeasurement: {
      by: "celestrak",
      epochMs: Date.parse("2026-07-10T05:25:43Z"),
    },
  });
  expect(orbitFromMeasurementNote(t, corrected)).toBe(
    "Orbit from its satellites' measured orbit (CelesTrak).",
  );
  expect(orbitTakenFromNote(t, corrected)).toBeUndefined();
  expect(
    orbitFromMeasurementNote(
      t,
      shown({
        ...files.mission,
        orbitFromMeasurement: {
          by: "celestrak",
          figuresBy: "spacex",
          epochMs: Date.parse("2026-12-21T22:15:54Z"),
        },
      }),
    ),
  ).toBe(
    "Orbit from its satellites' orbit after deployment (SpaceX's figures via CelesTrak).",
  );
  expect(shown(files.mission)).not.toHaveProperty("orbitFromMeasurement");
  expect(orbitFromMeasurementNote(t, shown(files.mission))).toBeUndefined();
});
