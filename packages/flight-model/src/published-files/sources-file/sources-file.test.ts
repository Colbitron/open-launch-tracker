import { describe, expect, test } from "vitest";
import { edited, expectRefused } from "../testing/file-text";
import { parseSourcesFile } from "./parse";
import { serializeSourcesFile } from "./serialize";
import type { SourcesState } from "./sources-state";

const NOW_MS = Date.parse("2026-11-20T23:50:04.123Z");

const state: SourcesState = {
  sources: {
    "jpl-horizons": { lastAnsweredMs: NOW_MS - 16 * 3_600_000 },
    "spacex-countdown": { lastAnsweredMs: NOW_MS - 4_000 },
    "spacex-mission-list": {
      lastAnsweredMs: NOW_MS - 2 * 3_600_000,
      shapeChanged: true,
    },
    celestrak: {
      lastAnsweredMs: NOW_MS - 2 * 86_400_000,
      lastNothingToAskMs: NOW_MS - 3 * 3_600_000,
    },
  },
};

describe("the sources file", () => {
  test("is written in the library's order of sources, and read back as it was", () => {
    const text = serializeSourcesFile(state);
    expect(text).toBe(
      '{"format":"open-launch-tracker-sources","version":1,"sources":{' +
        '"spacex-countdown":{"lastAnswered":"2026-11-20T23:50:00.123Z"},' +
        '"spacex-mission-list":{"lastAnswered":"2026-11-20T21:50:04.123Z","shapeChanged":true},' +
        '"celestrak":{"lastAnswered":"2026-11-18T23:50:04.123Z","lastNothingToAsk":"2026-11-20T20:50:04.123Z"},' +
        '"jpl-horizons":{"lastAnswered":"2026-11-20T07:50:04.123Z"}}}',
    );
    expect(parseSourcesFile(text)).toEqual(state);
    // A record with nothing in it is no entry, so the bytes tell a change.
    expect(
      serializeSourcesFile({
        sources: { ...state.sources, "launch-library-2": {} },
      }),
    ).toBe(text);
  });

  test("ignores a source it does not know, and refuses an entry it cannot read", () => {
    const text = serializeSourcesFile(state);
    expect(
      parseSourcesFile(
        edited(text, "sources.space-track", () => ({ lastAnswered: 1 })),
      ),
    ).toEqual(state);
    expectRefused(parseSourcesFile, [
      [
        edited(text, "sources.celestrak.lastAnswered", () => "yesterday"),
        "file.sources.celestrak.lastAnswered",
      ],
      [
        edited(text, "sources.spacex-countdown", () => ({})),
        'needs "lastAnswered", "lastNothingToAsk" or "shapeChanged"',
      ],
      [
        edited(text, "sources.spacex-mission-list.shapeChanged", () => false),
        "is true where present",
      ],
      [edited(text, "version", () => 2), "file.version"],
      [`${text}${" ".repeat(8192)}`, "at most 8192 allowed"],
    ]);
  });
});
