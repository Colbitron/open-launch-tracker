import { describe, expect, test } from "vitest";
import {
  addressWithMoment,
  decodeMoment,
  encodeMoment,
  momentFromAddress,
} from "#lib/moment-in-address.js";

const PAGE = "https://example.org/missions/starship-flight-15";

describe("the moment in the address", () => {
  test("is written as the mission clock reads, with a sign only before T-zero", () => {
    expect(encodeMoment(139)).toBe("00:02:19");
    expect(encodeMoment(-600)).toBe("-00:10:00");
    expect(encodeMoment(0)).toBe("00:00:00");
    expect(encodeMoment(14 * 86_400 + 4 * 3600 + 12 * 60 + 5)).toBe(
      "14:04:12:05",
    );
  });

  test("round-trips through an address, keeping other parameters and its colons", () => {
    for (const seconds of [-600, -1, 0, 139, 3 * 7 * 86_400 + 1]) {
      const address = addressWithMoment(new URL(`${PAGE}?lang=de`), seconds);
      expect(momentFromAddress(address)).toBe(seconds);
    }
    expect(addressWithMoment(new URL(`${PAGE}?lang=de&t=1`), -600).href).toBe(
      `${PAGE}?lang=de&t=-00:10:00`,
    );
    expect(addressWithMoment(new URL(`${PAGE}?t=1`), undefined).href).toBe(
      PAGE,
    );
  });

  test("reads anything with a query to get from, such as SvelteKit's page address", () => {
    const query = new URLSearchParams("t=-00:10:00");
    const readOnly = {
      searchParams: { get: (name: string) => query.get(name) },
    };
    expect(momentFromAddress(readOnly)).toBe(-600);
  });

  test("accepts hand-edited forms, including a literal plus, and treats anything else as no moment, without throwing", () => {
    // Through an address, where a literal plus reads as a space.
    expect(momentFromAddress(new URL(`${PAGE}?t=+00:02:19`)), "+").toBe(139);
    expect(momentFromAddress(new URL(`${PAGE}?t=%2B00:02:19`)), "%2B").toBe(
      139,
    );
    const accepted: [string, number][] = [
      ["139", 139],
      ["2:19", 139],
      ["90:00", 5400],
      ["-0:00", 0],
    ];
    const refused = [
      null,
      undefined,
      "",
      " ",
      "-",
      "abc",
      "1e3",
      "0x10",
      "--1",
      "1.5",
      "00:75:00",
      "1:24:00:00",
      "1:2:3:4:5",
      ":10",
      "10:",
      "٢:١٩",
      "9".repeat(30),
    ].map((value): [string | null | undefined, undefined] => [
      value,
      undefined,
    ]);
    for (const [value, expected] of [...accepted, ...refused]) {
      expect(
        decodeMoment(value),
        `for ${value === undefined ? "undefined" : JSON.stringify(value)}`,
      ).toBe(expected);
    }
  });
});
