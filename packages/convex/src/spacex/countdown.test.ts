import { describe, expect, test } from "vitest";
import countdown from "../../../../data/snapshots/spacex/starship-flight-15/countdown.json";
import { readCountdown } from "./countdown";
import { differencesOf, edited, readValue } from "../test-support";

const FLIGHT_15 =
  "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC";
const NEXT = "434F4D14C1EB231306B51AAA160C021B63670AC6CA67FB8E403F4500983DD1E4";

describe("the countdown file reader", () => {
  test("reads Flight 15's T-zero and the other missions' windows from the snapshot", () => {
    const entries = readValue(readCountdown(countdown));
    expect(entries).toHaveLength(4);
    expect(entries[0]).toEqual({
      correlationId: FLIGHT_15,
      tZeroMs: Date.parse("2026-11-13T22:47:36Z"),
      tZeroPaused: false,
      tZeroStale: null,
      launchWindow: null,
      tZeroValue: -3496,
    });
    // No T-zero yet is a normal state, not a shape change.
    expect(entries[1]).toEqual({
      correlationId: NEXT,
      tZeroMs: null,
      tZeroPaused: null,
      tZeroStale: null,
      launchWindow: {
        openMs: 1_794_971_640_000,
        closeMs: 1_794_986_040_000,
      },
      tZeroValue: null,
    });
  });

  test("reports a relied-on field that is renamed, removed or of another type, and still reads the other entries", () => {
    const renamed = readCountdown(
      edited(countdown, [FLIGHT_15, "TZeroLaunchDate"], { rename: "TZero" }),
    );
    expect(
      differencesOf(renamed, "partlyRead").map(
        (difference) => difference.message,
      ),
    ).toEqual([
      'SpaceX countdown file, ["7123D367E354BAEFC7131376"…].TZeroLaunchDate: expected an object or null, found nothing (the field is missing).',
    ]);
    expect(renamed).toMatchObject({ entriesNotRead: 1 });
    if (renamed.outcome === "partlyRead") {
      expect(renamed.value.map((entry) => entry.correlationId)).not.toContain(
        FLIGHT_15,
      );
      expect(renamed.value).toHaveLength(3);
    }
    expect(
      differencesOf(
        readCountdown(
          edited(countdown, [FLIGHT_15, "TZeroLaunchDate", "Seconds"], {
            set: "1794610056",
          }),
        ),
        "partlyRead",
      ),
    ).toMatchObject([{ pattern: "[*].TZeroLaunchDate.Seconds" }]);
    expect(
      differencesOf(
        readCountdown(
          edited(countdown, [NEXT, "PrimaryLaunchWindow", "Close"], {
            remove: true,
          }),
        ),
        "partlyRead",
      ),
    ).toMatchObject([{ pattern: "[*].PrimaryLaunchWindow.Close" }]);
    // A TZeroValue that is neither a number nor null.
    expect(
      differencesOf(
        readCountdown(
          edited(countdown, [FLIGHT_15, "TZeroValue"], { set: "T-58:16" }),
        ),
        "partlyRead",
      ),
    ).toMatchObject([
      { pattern: "[*].TZeroValue", found: 'the string "T-58:16"' },
    ]);
  });
});
