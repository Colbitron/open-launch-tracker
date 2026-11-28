import { describe, expect, test } from "vitest";
import { differencesOf, edited, readValue } from "../test-support";
import {
  inventedOfficialOrbitData,
  inventedSupplementalOrbitData,
} from "./invented-orbit-data";
import { readCelesTrakOrbitData, type CelesTrakFile } from "./orbit-data";

const readSupplemental = (input: unknown) =>
  readCelesTrakOrbitData(input, "supplementalOrbitData");

describe("the CelesTrak orbit data reader", () => {
  test("reads the invented element sets", () => {
    const [first, second] = readValue(
      readSupplemental(inventedSupplementalOrbitData),
    );
    // 03:25:10.123456 keeps its fraction of a millisecond.
    expect(first?.epochMs).toBeCloseTo(
      Date.UTC(2026, 10, 14, 3, 25, 10) + 123.456,
      6,
    );
    expect(first).toEqual({
      kind: "supplemental",
      name: "INVENTED-SAT 1",
      internationalDesignator: "2026-999A",
      catalogNumber: 123_456,
      epochMs: first?.epochMs,
      meanMotionRevPerDay: 15.5,
      eccentricity: 0.0004,
      inclinationDegrees: 53,
      ascendingNodeRightAscensionDegrees: 120.25,
      argumentOfPericenterDegrees: 90.5,
      meanAnomalyDegrees: 269.75,
      bstarPerEarthRadius: 0.0005,
      dataSource: "INVENTED-SV",
    });
    expect(second).toMatchObject({
      catalogNumber: 123_457,
      epochMs: Date.parse("2026-11-14T03:30:00Z"),
    });
  });

  test("reads official element sets, which have no DATA_SOURCE", () => {
    const elementSets = readValue(
      readCelesTrakOrbitData(inventedOfficialOrbitData, "orbitData"),
    );
    expect(elementSets.map((elementSet) => elementSet.kind)).toEqual([
      "official",
      "official",
    ]);
    for (const elementSet of elementSets) {
      expect(elementSet).not.toHaveProperty("dataSource");
    }
  });

  test("reports supplemental element sets read as official and returns none of them", () => {
    // Both carry DATA_SOURCE, so neither can be shown to be official.
    const result = readCelesTrakOrbitData(
      inventedSupplementalOrbitData,
      "orbitData",
    );
    expect(result).not.toHaveProperty("value");
    expect(differencesOf(result)).toMatchObject([
      {
        pattern: "[*].DATA_SOURCE",
        occurrences: 2,
        found: 'an unexpected key holding the string "INVENTED-SV"',
      },
    ]);
    // Whatever DATA_SOURCE holds, even null, the element set is left out.
    const mixed = edited(inventedOfficialOrbitData, [1], {
      addField: "DATA_SOURCE",
      value: null,
    });
    const partly = readCelesTrakOrbitData(mixed, "orbitData");
    expect(partly).toMatchObject({
      outcome: "partlyRead",
      entriesNotRead: 1,
      differences: [{ firstPath: "[1].DATA_SOURCE" }],
    });
    expect(
      partly.outcome === "partlyRead"
        ? partly.value.map((elementSet) => elementSet.catalogNumber)
        : [],
    ).toEqual([123_456]);
  });

  test("calls a kind other than the two a programming error and reads nothing", () => {
    for (const kind of ["official", "__proto__", "toString", undefined]) {
      const result = readCelesTrakOrbitData(
        inventedOfficialOrbitData,
        kind as CelesTrakFile,
      );
      expect(result).toMatchObject({
        outcome: "unusable",
        reason: expect.stringContaining("programming error") as unknown,
      });
    }
  });

  test("reports a relied-on field that is renamed, removed or of another type", () => {
    const renamed = edited(inventedSupplementalOrbitData, [0, "MEAN_MOTION"], {
      rename: "MEAN_MOTION_REV_PER_DAY",
    });
    expect(
      differencesOf(readSupplemental(renamed), "partlyRead").map(
        (difference) => difference.message,
      ),
    ).toEqual([
      "CelesTrak supplemental orbit data, [0].MEAN_MOTION: expected revolutions a day from 0.0047 to 17.04, the range of an orbit around the Earth above its surface, found nothing (the field is missing).",
    ]);
    // A supplemental element set without DATA_SOURCE must not pass for an
    // official one.
    expect(
      differencesOf(
        readSupplemental(
          edited(inventedSupplementalOrbitData, [1, "DATA_SOURCE"], {
            remove: true,
          }),
        ),
        "partlyRead",
      ),
    ).toMatchObject([{ firstPath: "[1].DATA_SOURCE" }]);
    expect(
      differencesOf(
        readSupplemental(
          edited(inventedSupplementalOrbitData, [0, "NORAD_CAT_ID"], {
            set: "123456",
          }),
        ),
        "partlyRead",
      ),
    ).toMatchObject([{ firstPath: "[0].NORAD_CAT_ID" }]);
  });

  test("reports element sets that describe no orbit", () => {
    const cases: [string, unknown][] = [
      ["ECCENTRICITY", 1],
      ["ECCENTRICITY", -0.0004],
      ["INCLINATION", 180.5],
      ["MEAN_MOTION", 0],
      // Faster than an object above the surface can go round: its perigee
      // would be 39 km below the equator.
      ["MEAN_MOTION", 17.2],
      // A mean motion this small would put the object infinitely far away.
      ["MEAN_MOTION", Number.MIN_VALUE],
      // At 15.5 revolutions a day, a perigee 2 980 km below the surface.
      ["ECCENTRICITY", 0.5],
      ["EPOCH", "2026-02-30T03:25:10.123456"],
      ["EPOCH", "2026-11-14T03:25:10.123456Z"],
    ];
    for (const [field, value] of cases) {
      expect(
        differencesOf(
          readSupplemental(
            edited(inventedSupplementalOrbitData, [0, field], { set: value }),
          ),
          "partlyRead",
        ),
      ).toMatchObject([{ firstPath: `[0].${field}` }]);
    }
  });

  test("reads the good element sets of a list with a bad one", () => {
    const bad = edited(inventedSupplementalOrbitData, [0, "OBJECT_ID"], {
      set: "26999A",
    });
    const result = readSupplemental(bad);
    expect(result).toMatchObject({ outcome: "partlyRead", entriesNotRead: 1 });
    expect(
      result.outcome === "partlyRead"
        ? result.value.map((elementSet) => elementSet.catalogNumber)
        : [],
    ).toEqual([123_457]);
  });

  test("reports an empty list, since CelesTrak's answer for no data is a 404", () => {
    expect(differencesOf(readSupplemental([]))).toMatchObject([
      { expected: "an array of at least one element set" },
    ]);
  });
});
