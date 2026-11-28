// Permanent tests of the settings file's lifecycle overrides
// (docs/spec/product.md, "Mission lifecycle"): the rule with and without
// an entry, a mission ended early, Roman kept Active, and the repository's
// own settings file, which must read.

import { describe, expect, test } from "vitest";
import settingsJson from "../../../../data/settings.json";
import { readSettings } from "../plan/settings";
import { expectRefusal } from "../testing/expect-refusal";
import {
  MISSION_RECORD as FLIGHT_15_RECORD,
  PLAN as FLIGHT_15,
} from "../testing/flight-15";
import { PLAN as ROMAN } from "../testing/roman";
import { flightsEndMissionClockSeconds, lifecycleStateAt } from "./lifecycle";
import { readMissionDisplay } from "./mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  PublishingError,
} from "./publish-mission";

const YEAR_MS = 365 * 86_400_000;

/** The moment the rule alone ends a plan, in UTC milliseconds. */
const flightsEndMs = (plan: typeof FLIGHT_15) =>
  plan.tZeroMs + flightsEndMissionClockSeconds(plan) * 1000;

describe("A mission's lifecycle with the settings file", () => {
  test("follows the rule alone without an entry, and stays Active while kept Active", () => {
    const end = flightsEndMs(FLIGHT_15);
    expect(lifecycleStateAt(FLIGHT_15, end - 1)).toBe("Active");
    expect(lifecycleStateAt(FLIGHT_15, end)).toBe("Ended");

    const kept = { kind: "keep-active" } as const;
    expect(lifecycleStateAt(FLIGHT_15, FLIGHT_15.tZeroMs - 1, kept)).toBe(
      "Upcoming",
    );
    expect(lifecycleStateAt(FLIGHT_15, end, kept)).toBe("Active");
    expect(lifecycleStateAt(FLIGHT_15, end + 10 * YEAR_MS, kept)).toBe(
      "Active",
    );
  });

  test("is Ended from the stated moment, before the rule's end or after it, and never before T-zero", () => {
    const early = FLIGHT_15.tZeroMs + 600_000;
    const ended = { kind: "end", endsAtMs: early } as const;
    expect(lifecycleStateAt(FLIGHT_15, early - 1, ended)).toBe("Active");
    expect(lifecycleStateAt(FLIGHT_15, early, ended)).toBe("Ended");

    const late = flightsEndMs(FLIGHT_15) + YEAR_MS;
    const endedLate = { kind: "end", endsAtMs: late } as const;
    expect(lifecycleStateAt(FLIGHT_15, late - 1, endedLate)).toBe("Active");
    expect(lifecycleStateAt(FLIGHT_15, late, endedLate)).toBe("Ended");

    expect(() =>
      publishMission(
        {
          missionId: "starship-flight-15",
          plan: FLIGHT_15,
          display: readMissionDisplay(FLIGHT_15_RECORD, FLIGHT_15),
          lifecycleOverride: { kind: "end", endsAtMs: FLIGHT_15.tZeroMs - 1 },
        },
        { publishedAtMs: early, revisions: FIRST_REVISIONS },
      ),
    ).toThrow(PublishingError);
  });

  test("keeps Roman Active after its second stage's last event, and the repository's settings file reads", () => {
    // The file is the maintainer's to change, so only that it reads is held here;
    // the site's test holds Roman's published state to whatever it says.
    expect(() => readSettings(settingsJson)).not.toThrow();
    const kept = { kind: "keep-active" } as const;
    const afterDeployment = flightsEndMs(ROMAN) + 86_400_000;
    expect(lifecycleStateAt(ROMAN, afterDeployment)).toBe("Ended");
    expect(lifecycleStateAt(ROMAN, afterDeployment, kept)).toBe("Active");
  });

  test("refuses an entry that does not say how, when or who", () => {
    const entry = {
      missionId: "roman",
      lifecycle: "end",
      endsAt: "2026-12-08T00:00:00Z",
      decided: { by: "maintainer", on: "2026-12-08", words: "End it" },
    };
    const read = (missions: unknown[]) => () => readSettings({ missions });
    expect(read([entry])().get("roman")?.lifecycle).toEqual({
      kind: "end",
      endsAtMs: Date.parse("2026-12-08T00:00:00Z"),
    });
    expectRefusal(
      read([{ ...entry, endsAt: undefined }]),
      "settings.missions[0]",
      /endsAt/,
    );
    expectRefusal(
      read([{ ...entry, decided: { by: "maintainer", on: "2026-12-08" } }]),
      "settings.missions[0].decided",
      /words/,
    );
    expectRefusal(
      read([entry, entry]),
      "settings.missions[1].missionId",
      /twice/,
    );
  });
});
