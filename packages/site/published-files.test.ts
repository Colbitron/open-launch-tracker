// The build's own publishing of the data folder, from the real data/: that
// Roman's published lifecycle state is the one its entry in the settings
// file gives, whatever that entry is, so that an entry the build does not
// apply, such as one whose mission id is misspelled, cannot leave Roman
// Ended in silence.
//
// And that the build writes its own copy of the published files exactly
// when the site's setting leaves it reading them there, so that a build
// reading the data host, as staging's does, never carries a stale copy,
// and the default build never lacks one.

import { readFileSync } from "node:fs";
import {
  lifecycleStateAt,
  readEventCatalog,
  readMissionPlan,
  readSettings,
  readSites,
} from "@open-launch-tracker/flight-model";
import type { LifecycleState } from "@open-launch-tracker/flight-model";
import { expect, test, vi } from "vitest";
import {
  DEFAULT_PUBLISHED_FILES_ADDRESS,
  readPublishedFilesAddress,
} from "#lib/published/area.js";
import { publishDataFolder, readsOwnPublishedArea } from "./published-files.js";

const data = (file: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../data/${file}`, import.meta.url), "utf8"),
  );

// Publishing builds every mission's trajectories, Flight 15's among them.
const PUBLISHING_TIMEOUT_MS = 60_000;

test(
  "Roman publishes in the lifecycle state its settings entry gives",
  async () => {
    vi.stubEnv("SOURCE_DATE_EPOCH", "");
    vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
    try {
      const area = await publishDataFolder();
      const roman = area.missions.find(
        ({ missionId }) => missionId === "roman",
      );
      if (roman === undefined) throw new Error("Roman was not published");

      const at = area.publishedAtMs;
      const entry = readSettings(data("settings.json")).get("roman")?.lifecycle;
      const plan = readMissionPlan(data("missions/roman.json"), {
        eventCatalog: readEventCatalog(data("event-names.json")),
        sites: readSites(data("sites.json")),
      });
      // What the entry says, read from it here, not from the rule.
      const expected: LifecycleState =
        entry === undefined
          ? lifecycleStateAt(plan, at)
          : entry.kind === "keep-active"
            ? "Active"
            : at >= entry.endsAtMs
              ? "Ended"
              : "Active";
      expect(roman.status.lifecycleState).toBe(expected);
      expect(area.settingsNotApplied).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  },
  PUBLISHING_TIMEOUT_MS,
);

test("the build writes its own copy exactly where the setting reads it", () => {
  for (const value of [
    undefined,
    "",
    "  ",
    "/published",
    "/published/",
    " /published/ ",
    "/published/v1/",
    "/data/",
    "http://localhost:8787/",
    "https://staging-data.openlaunchtracker.org/",
  ]) {
    expect(readsOwnPublishedArea(value), String(value)).toBe(
      readPublishedFilesAddress(value) === DEFAULT_PUBLISHED_FILES_ADDRESS,
    );
  }
});
