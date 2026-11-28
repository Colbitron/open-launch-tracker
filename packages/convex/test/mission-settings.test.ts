// The table of mission settings: missionSettings's real handlers on the
// in-memory deployment in fake-convex.ts. The publisher's use of it is in
// publisher.test.ts, and on the local backend in
// test/real-backend/publisher.real.ts.
import { beforeEach, describe, expect, test } from "vitest";
import settingsFile from "../../../data/settings.json";
import { internal } from "../convex/_generated/api";
import { FakeConvex } from "./fake-convex";

let convex: FakeConvex;

beforeEach(() => {
  convex = new FakeConvex();
});

const maintainer = {
  by: "maintainer",
  on: "2026-12-08",
  words: "End Roman now",
};

const change = (args: Record<string, unknown>) =>
  convex.mutation(internal.missionSettings.change, {
    missionId: "roman",
    decided: maintainer,
    ...args,
  });

const history = async () =>
  (await convex.query(internal.missionSettings.history, {
    missionId: "roman",
  })) as { lifecycle: { kind: string }; decided: typeof maintainer }[];

describe("missionSettings:change", () => {
  test("refuses a mission data/missions/ has no record of, an end that is no real instant or is before T-zero, and an empty who, when or words, and records nothing", async () => {
    const refused: [Record<string, unknown>, RegExp][] = [
      [
        { missionId: "romans", lifecycle: "keep-active" },
        /no record of "romans"/,
      ],
      [{ lifecycle: "end" }, /missing "endsAt"/],
      [{ lifecycle: "end", endsAt: "2026-12-08" }, /real UTC date-time/],
      [
        { lifecycle: "end", endsAt: "2026-02-30T00:00:00Z" },
        /real UTC date-time/,
      ],
      [
        { lifecycle: "end", endsAt: "2020-01-01T00:00:00Z" },
        /before its T-zero/,
      ],
      [
        { lifecycle: "keep-active", endsAt: "2026-12-08T00:00:00Z" },
        /has no end/,
      ],
      [
        { lifecycle: "clear", endsAt: "2026-12-08T00:00:00Z" },
        /has no "endsAt"/,
      ],
      [
        { lifecycle: "keep-active", decided: { ...maintainer, by: " " } },
        /change\.decided\.by/,
      ],
      [
        { lifecycle: "keep-active", decided: { ...maintainer, on: "" } },
        /change\.decided\.on/,
      ],
      [
        { lifecycle: "keep-active", decided: { ...maintainer, words: "\n" } },
        /change\.decided\.words/,
      ],
      // Clearing a mission the table was never seeded with, while the file
      // has an entry for it: seed first, so the clear follows it.
      [{ lifecycle: "clear" }, /run missionSettings:seedFromFile first/],
    ];
    for (const [args, reason] of refused) {
      await expect(change(args), JSON.stringify(args)).rejects.toThrow(reason);
    }
    expect(convex.db.all("missionSettingsChanges")).toEqual([]);
  });

  test("keeps every change, oldest first, and the latest is the mission's entry", async () => {
    await change({ lifecycle: "keep-active" });
    await change({ lifecycle: "end", endsAt: "2026-12-08T00:00:00Z" });
    const asFirstRecorded = structuredClone(
      convex.db.all("missionSettingsChanges"),
    );
    const cleared = (await change({
      lifecycle: "clear",
      decided: { ...maintainer, words: "Let the rule decide" },
    })) as { entry: string; before: string };
    expect(cleared.before).toBe("end at 2026-12-08T00:00:00Z");
    expect(cleared.entry).toBe("no entry, so the lifecycle rule alone");
    await expect(change({ lifecycle: "clear" })).rejects.toThrow(
      /cleared already/,
    );
    expect((await history()).map(({ lifecycle }) => lifecycle.kind)).toEqual([
      "keep-active",
      "end",
      "clear",
    ]);
    // Nothing recorded before was changed.
    expect(convex.db.all("missionSettingsChanges").slice(0, 2)).toEqual(
      asFirstRecorded,
    );
    const current = (await convex.query(internal.missionSettings.current, {
      missionId: "roman",
    })) as { lifecycle: { kind: string }; decided: typeof maintainer };
    expect(current.lifecycle).toEqual({ kind: "clear" });
    expect(current.decided.words).toBe("Let the rule decide");
  });
});

describe("missionSettings:seedFromFile", () => {
  test("records Roman's entry from data/settings.json with the decision's words, day and question, and the entry verbatim, once", async () => {
    const [fileEntry] = settingsFile.missions;
    expect(
      await convex.mutation(internal.missionSettings.seedFromFile, {}),
    ).toEqual({
      seeded: [{ missionId: "roman", entry: "keep-active" }],
      skipped: [],
    });
    const [seeded] = (await convex.query(internal.missionSettings.history, {
      missionId: "roman",
    })) as Record<string, unknown>[];
    expect(seeded).toMatchObject({
      lifecycle: { kind: "keep-active" },
      decided: {
        by: "maintainer",
        on: "2026-11-16",
        words: "Keep Roman Active until it is ended by hand",
      },
      asked: fileEntry?.decided.asked,
      note: fileEntry?.note,
      from: "settingsFile",
    });
    expect(JSON.parse(String(seeded?.settingsFileEntry))).toEqual(fileEntry);

    // Again: the table is the truth for a mission it knows.
    const again = (await convex.mutation(
      internal.missionSettings.seedFromFile,
      {},
    )) as { seeded: unknown[]; skipped: { missionId: string }[] };
    expect(again.seeded).toEqual([]);
    expect(again.skipped.map(({ missionId }) => missionId)).toEqual(["roman"]);
    expect(convex.db.all("missionSettingsChanges")).toHaveLength(1);
  });
});

describe("missionSettings:checkFile", () => {
  test("fails while the table and the settings file give a mission different lifecycles, and passes when they agree", async () => {
    const check = (file?: unknown) =>
      convex.query(
        internal.missionSettings.checkFile,
        file === undefined ? {} : { file },
      );
    await expect(check()).rejects.toThrow(
      /roman: the table says no entry, so the lifecycle rule alone \(it has never had an entry for it; run missionSettings:seedFromFile\), the file says keep-active/,
    );
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    await expect(check()).resolves.toMatchObject({ agree: true });

    const ended = (await change({
      lifecycle: "end",
      endsAt: "2026-12-08T00:00:00Z",
    })) as { settingsFile: { agrees: boolean; reason: string } };
    // The command says so at once.
    expect(ended.settingsFile.agrees).toBe(false);
    expect(ended.settingsFile.reason).toContain("data/settings.json");
    await expect(check()).rejects.toThrow(
      /roman: the table says end at 2026-12-08T00:00:00Z, the file says keep-active/,
    );
    // The repository's file, once edited to the same entry, agrees.
    const [roman] = settingsFile.missions;
    await expect(
      check({
        missions: [
          {
            ...roman,
            lifecycle: "end",
            endsAt: "2026-12-08T00:00:00Z",
            decided: maintainer,
          },
        ],
      }),
    ).resolves.toMatchObject({ agree: true });
  });
});
