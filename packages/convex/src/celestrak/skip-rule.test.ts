// The skip rule over real launches: the name, mission name, mission type
// and orbit Launch Library 2 gave each in the answers saved on 2026-11-15,
// quoted. Classified launches are skipped; a wrong skip loses a launch's
// data, so everything not clearly classified or suborbital must be asked
// about.
import { describe, expect, test } from "vitest";
import { skipReason, type LaunchToJudge } from "./skip-rule";

const LEO = { name: "Low Earth Orbit", abbrev: "LEO" };
const PO = { name: "Polar Orbit", abbrev: "PO" };
const SSO = { name: "Sun-Synchronous Orbit", abbrev: "SSO" };
const MEO = { name: "Medium Earth Orbit", abbrev: "MEO" };
const GTO = { name: "Geostationary Transfer Orbit", abbrev: "GTO" };
const SUBORBITAL = { name: "Suborbital", abbrev: "Sub" };
const UNKNOWN = { name: "Unknown", abbrev: "N/A" };

/** A launch as stored: Launch Library 2's name is the rocket, then the mission's name. */
const launch = (
  rocket: string,
  mission: string,
  type: string | null | undefined,
  orbit: { name: string; abbrev: string } | null,
): LaunchToJudge => ({
  name: `${rocket} | ${mission}`,
  mission:
    type === undefined
      ? { name: mission, orbit }
      : { name: mission, orbit, type },
});

const SECRET = "Government/Top Secret";

describe("the skip rule", () => {
  test.each([
    // Classified national security launches: the next two due on the
    // development deployment on 2026-11-17, and NROL-97, which answered 404.
    [
      "USSF-627",
      launch("Falcon 9 Block 5", "USSF-627", SECRET, LEO),
      "classified",
    ],
    [
      "USSF-432",
      launch("Falcon 9 Block 5", "USSF-432", SECRET, LEO),
      "classified",
    ],
    [
      "NROL-97",
      launch("Falcon Heavy", "NROL-97", SECRET, UNKNOWN),
      "classified",
    ],
    [
      "OTV-8",
      launch("Falcon 9 Block 5", "OTV-8 (X-37B) (USSF-36)", SECRET, LEO),
      "classified",
    ],
    // Stored before the mission type was kept: the name alone.
    [
      "USSF-481, no type stored",
      launch("Falcon 9 Block 5", "USSF-481", undefined, PO),
      "classified",
    ],
    [
      "NROL-48, type null",
      launch("Falcon 9 Block 5", "NROL-48", null, LEO),
      "classified",
    ],
    // Suborbital: Starship's test flights 10 to 13, which had no designator.
    [
      "Starship Flight 13",
      launch("Starship", "Flight 13", "Test Flight", SUBORBITAL),
      "suborbital",
    ],
    [
      "Starship Flight 10",
      launch("Starship", "Flight 10", "Test Flight", SUBORBITAL),
      "suborbital",
    ],
  ] as const)("skips %s", (_, judged, kind) => {
    expect(skipReason(judged)?.kind).toBe(kind);
  });

  test.each([
    [
      "Starlink",
      launch("Falcon 9 Block 5", "Starlink Group 15-25", "Communications", LEO),
    ],
    // Starship flights that Launch Library 2 gives an orbit: Flight 14 had
    // designator 2026-225, so its objects were cataloged.
    [
      "Starship Flight 14",
      launch(
        "Starship",
        "Starlink Group 31-1 (Starship Flight 14)",
        "Communications",
        LEO,
      ),
    ],
    [
      "Starship Flight 15",
      launch(
        "Starship",
        "Starlink Group 31-2 (Starship Flight 15)",
        "Communications",
        LEO,
      ),
    ],
    [
      "Transporter",
      launch(
        "Falcon 9 Block 5",
        "Transporter 18 (Dedicated SSO Rideshare)",
        "Dedicated Rideshare",
        SSO,
      ),
    ],
    [
      "Bandwagon",
      launch(
        "Falcon 9 Block 5",
        "Bandwagon 5 (Dedicated Mid-Inclination Rideshare)",
        "Dedicated Rideshare",
        LEO,
      ),
    ],
    [
      "a commercial payload",
      launch("Falcon 9 Block 5", "Sirius SXM-11", "Communications", GTO),
    ],
    [
      "NASA's cargo",
      launch("Falcon 9 Block 5", "Dragon CRS-2 SpX-35", "Resupply", LEO),
    ],
    [
      "NASA's crew",
      launch("Falcon 9 Block 5", "Crew-13", "Human Exploration", LEO),
    ],
    [
      "NASA's science",
      launch(
        "Falcon Heavy",
        "Nancy Grace Roman Space Telescope",
        "Astrophysics",
        { name: "Sun-Earth L2", abbrev: "L2" },
      ),
    ],
    // The US Space Force's, not classified.
    ["GPS III", launch("Falcon 9 Block 5", "GPS III SV10", "Navigation", MEO)],
    // "Government/Top Secret" without a classified name.
    [
      "the Space Development Agency's",
      launch("Falcon 9 Block 5", "SDA Tranche 1 Transport Layer A", SECRET, PO),
    ],
    ["NAOS", launch("Falcon 9 Block 5", "NAOS", SECRET, SSO)],
    // Invented: such a name with a known type of another kind.
    [
      "a USSF name of another type",
      launch("Falcon 9 Block 5", "USSF-999", "Navigation", MEO),
    ],
    ["no mission", { name: "Falcon 9 Block 5 | TBD", mission: null }],
  ] as const)("asks about %s", (_, judged) => {
    expect(skipReason(judged)).toBeNull();
  });
});
