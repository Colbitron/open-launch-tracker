import type { PositionLabel } from "@open-launch-tracker/flight-model";
import { createInstance } from "i18next";
import { expect, test } from "vitest";
import { createFormatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import {
  announcementLines,
  changesBetween,
} from "#lib/mission/announcements.js";
import type { ClockReading } from "#lib/mission/announcements.js";
import { lossWords } from "#lib/mission/loss-words.js";
import { BOOSTER, EVENTS, SHIP } from "#lib/mission/test-mission.js";
import { readingsKind, vehicleStatusAt } from "#lib/mission/text-view.js";
import type { VehicleStatus } from "#lib/mission/text-view.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";
import {
  pastEndWords,
  phaseWords,
  roughDistance,
  vehiclesLineWords,
} from "#lib/mission/vehicle-words.js";

const i18n = createInstance();
void i18n.init({
  lng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false },
});
const t: Translator = i18n.getFixedT("en");
const formats = createFormatters("en");

// The booster's trajectory ends at rest on its pad at 200 s; the ship's
// ends still flying at 300 s.
const booster = planVehiclePositions(BOOSTER);
const ship = planVehiclePositions(SHIP);

/** What the text view says of a vehicle with no position, or in its phase's place. */
function textViewSays(status: VehicleStatus): string {
  if (status.state === "past-end") return pastEndWords(t, status);
  if (status.state === "before-start") return t("textView.beforeStart");
  if (status.state === "lost" || status.state === "unknown") return "";
  return phaseWords(t, status, roughDistance(formats, "metric"));
}

/** What is announced as the clock runs from one moment to the next, with live where it is. */
function announced(from: number, to: number, liveSeconds: number): string[] {
  const at = (seconds: number): ClockReading => ({
    seconds,
    mode: "running",
    speed: 1,
    liveSeconds,
  });
  const mission = { events: EVENTS, vehicles: [booster, ship] };
  return announcementLines(changesBetween(mission, at(from), at(to))).flatMap(
    (line) =>
      line.kind === "vehicles"
        ? [
            vehiclesLineWords(t, formats, {
              ...line,
              vehicles: line.vehicleIds,
            }),
          ]
        : [],
  );
}

test("in a preview, a vehicle at or past an end ahead of live is said to be there in the plan, and one past an end behind live as always", () => {
  // Live at 150 s, the moment on show at 250 s: the booster lands at 200 s
  // in the plan, which has not happened.
  expect(textViewSays(vehicleStatusAt(booster, 250, 150))).toBe(
    "In the plan, at rest by this moment",
  );
  expect(announced(199.9, 200.1, 150)).toContain(
    "In the plan: booster: at rest at the end of the trajectory by this moment, Predicted.",
  );
  // Live at 250 s, the moment on show at 350 s: the ship's trajectory ends
  // at 300 s in the plan.
  expect(textViewSays(vehicleStatusAt(ship, 350, 250))).toBe(
    "In the plan, its trajectory has ended by this moment: no position is shown.",
  );
  expect(announced(299.9, 300.1, 250)).toEqual([
    "In the plan: ship: past the end of the trajectory by this moment, no position is shown.",
  ]);

  // Live at 350 s, after both ends; the moment on show at 400 s.
  expect(textViewSays(vehicleStatusAt(booster, 400, 350))).toBe(
    "At rest at the end of its trajectory",
  );
  expect(textViewSays(vehicleStatusAt(ship, 400, 350))).toBe(
    "Past the end of its trajectory: no position is shown.",
  );
  // The clock running past the ends behind live, in a replay.
  expect(announced(199.9, 200.1, 350)).toContain(
    "booster: At rest at the end of its trajectory, Predicted.",
  );
  expect(announced(299.9, 300.1, 350)).toEqual([
    "ship: past the end of the trajectory, no position is shown.",
  ]);
});

test("in a preview, a Tracked position's readings are projected from its last measurement, not the plan's", () => {
  // The ship's positions are Tracked from 200 s on. Live at 150 s, the
  // clock on show runs past 200 s.
  expect(announced(199.9, 200.1, 150)).toContain(
    "Projected from the last measurement: ship: Coast, Tracked.",
  );
  const { label } = vehicleStatusAt(ship, 250, 150) as { label: PositionLabel };
  expect(readingsKind(true, label)).toBe("projected");
  // A Predicted one in a preview is the plan's, and either, live or in a
  // replay, is as the data has it.
  expect(readingsKind(true, { kind: "Predicted" })).toBe("planned");
  expect(readingsKind(false, label)).toBe("as-known");
});

test("a loss entered by a hand correction credits the reports with the loss alone, and says its time as where the trajectory ends", () => {
  // Starship Flight 15's booster: lost by a hand correction,
  // whose time is the corrected trajectory's end, not the reports'.
  const byCorrection = {
    vehicleId: "booster",
    missionClockSeconds: 397,
    reportedBy: "hand-correction",
  } as const;
  const plain = (text: string) => text.replace(/[\u2068\u2069]/gu, "");
  expect(plain(lossWords(t, formats, byCorrection))).toBe(
    "Lost, according to published reports. Its trajectory ends at about T+00:06:37. The time and the place are approximate, and no position is shown after it.",
  );
  expect(
    plain(
      vehiclesLineWords(t, formats, {
        vehicles: ["Super Heavy"],
        status: { state: "lost", loss: byCorrection },
      }),
    ),
  ).toBe(
    "Super Heavy: lost, according to published reports. The trajectory ends at about T+00:06:37. The time and the place are approximate.",
  );
  // Any other reporter keeps the time beside it, since it may be theirs.
  const bySource = { ...byCorrection, reportedBy: "launch-library-2" } as const;
  expect(plain(lossWords(t, formats, bySource))).toBe(
    "Lost, according to Launch Library 2, at about T+00:06:37. Its trajectory ends there. The time and the place are approximate, and no position is shown after it.",
  );
  expect(
    plain(
      vehiclesLineWords(t, formats, {
        vehicles: ["Super Heavy"],
        status: { state: "lost", loss: bySource },
      }),
    ),
  ).toBe(
    "Super Heavy: lost, according to Launch Library 2, at about T+00:06:37. The time and the place are approximate.",
  );
});

test("a vehicle stays at its last point as its trajectory's end says, by the old guess only in a file with no end, and on a droneship is said to be", () => {
  // The booster ends at rest on its pad at 200 s, and has no end of its
  // own: in a file that gives none, the guess keeps it there.
  expect(textViewSays(vehicleStatusAt(booster, 250))).toBe(
    "At rest at the end of its trajectory",
  );
  // In a file that gives ends, one with none does not end at rest.
  expect(
    vehicleStatusAt(planVehiclePositions(BOOSTER, undefined, true), 250),
  ).toEqual({ state: "past-end" });
  // Nor does one whose end is of a kind this reader does not know.
  expect(
    vehicleStatusAt(
      planVehiclePositions({ ...BOOSTER, end: { kind: "other" } }),
      250,
    ),
  ).toEqual({ state: "past-end" });
  const onDroneship = planVehiclePositions({
    ...BOOSTER,
    end: { kind: "droneship", uncertaintyRadiusM: 75_000, basis: "published" },
  });
  // Within the distance its end publishes, said roughly in the viewer's
  // units.
  expect(textViewSays(vehicleStatusAt(onDroneship, 250))).toBe(
    "At rest on a droneship at the end of its trajectory, within about 75 km of where it is shown",
  );
  expect(textViewSays(vehicleStatusAt(onDroneship, 250, 150))).toBe(
    "In the plan, at rest on a droneship by this moment, within about 75 km of where it is shown",
  );
  const atRest = vehicleStatusAt(onDroneship, 250);
  if (atRest.state !== "at-rest") throw new Error("Not at rest.");
  expect(phaseWords(t, atRest, roughDistance(formats, "imperial"))).toContain(
    "within about 47 mi of",
  );
});
