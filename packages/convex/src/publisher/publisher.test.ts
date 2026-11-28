// The publisher's rules on invented stored states: revisions, what needs
// writing, what is superseded, and when the maintainer is alerted. The
// publishes themselves are in test/publisher.test.ts and, on Convex's
// local backend, test/real-backend/.
import { describe, expect, test } from "vitest";
import { afterPublish } from "./conditions";
import { listedSha256 } from "./digests";
import { LATE_COMMIT_MS, mayHaveCommitted } from "./limits";
import {
  decideRevisions,
  fencedUntil,
  MAX_POSSIBLY_LANDED,
  possiblyInBucket,
  revisionsToTry,
  startingPoint,
  statusToResend,
  supersededBy,
  SUPERSEDED_TRAJECTORY_KEPT_MS,
  writeBegun,
  writeDecision,
  writeEnded,
  type StoredFile,
} from "./revisions";
import type {
  FileContent,
  StatusNames,
  VehicleBasis,
  VehicleDigest,
  WriteState,
} from "./stored-values";

const AT = Date.parse("2026-11-16T20:00:00Z");
const PATH = "missions/roman/trajectories-1-00000000000001.json";

function stored(
  path: string,
  kind: StoredFile["kind"],
  latest: { sha256: string; revision?: number; state: WriteState },
  confirmed: { sha256: string; revision?: number } | null,
  status?: StatusNames,
  /** Earlier contents that may have landed, beside the latest if it may have. */
  earlier: { sha256: string; revision?: number }[] = [],
): StoredFile {
  const content = (sha256: string, revision?: number): FileContent => ({
    sha256,
    bytes: 1,
    revision: revision ?? null,
    status: status === undefined ? null : { names: status, text: "{}" },
  });
  return {
    path,
    kind,
    missionId: "roman",
    latest: {
      ...content(latest.sha256, latest.revision),
      begunAt: AT,
      state: latest.state,
      earlierAttempt: false,
    },
    confirmed:
      confirmed === null
        ? null
        : { ...content(confirmed.sha256, confirmed.revision), writtenAt: AT },
    maybe: [
      ...earlier,
      ...(latest.state === "begun" || latest.state === "unconfirmed"
        ? [latest]
        : []),
    ].map((one) => ({ ...content(one.sha256, one.revision), begunAt: AT })),
    firstWrittenAt: confirmed === null ? null : AT,
    purgeOwed: false,
    vehicleDigests:
      kind === "trajectoryFile"
        ? [
            { vehicleId: "booster", sha256: "b1" },
            { vehicleId: "ship", sha256: "s1" },
          ]
        : null,
    dataSha256: kind === "trajectoryFile" ? "d1" : null,
    supersededAt: null,
    removableFrom: null,
  };
}

const named = (path: string, revision: number): StatusNames => ({
  trajectoryFile: { path, revision, upgraded: [] },
  missionFileRevision: 1,
});

describe("revisions", () => {
  test("rise by one only for a file whose content changed, counting a write that may have landed", () => {
    const first = startingPoint({
      missionFile: null,
      statusFile: null,
      trajectoryFiles: [],
    });
    expect(revisionsToTry(first)).toEqual({
      missionFile: 1,
      trajectoryFile: 1,
      upgraded: [],
    });

    const build = {
      missionFileSha256: "m1",
      trajectoryFilePath: PATH,
      vehicleDigests: [
        { vehicleId: "booster", sha256: "b1" },
        { vehicleId: "ship", sha256: "s1" },
      ],
      dataSha256: "d1",
    };
    const published = {
      missionFile: stored(
        "missions/roman/mission.json",
        "missionFile",
        { sha256: "m1", revision: 1, state: "written" },
        { sha256: "m1", revision: 1 },
      ),
      statusFile: stored(
        "missions/roman/status.json",
        "statusFile",
        { sha256: "st", state: "written" },
        { sha256: "st" },
        named(PATH, 1),
      ),
      trajectoryFiles: [
        stored(
          PATH,
          "trajectoryFile",
          { sha256: "t1", revision: 1, state: "written" },
          { sha256: "t1", revision: 1 },
        ),
      ],
    };
    expect(decideRevisions(startingPoint(published), build)).toEqual({
      revisions: { missionFile: 1, trajectoryFile: 1, upgraded: [] },
      missionFileChanged: false,
      trajectoryFileChanged: false,
    });
    expect(
      decideRevisions(startingPoint(published), {
        ...build,
        missionFileSha256: "m2",
      }),
    ).toMatchObject({
      revisions: { missionFile: 2 },
      missionFileChanged: true,
    });

    // Revision 2 was begun and may have landed: a page may hold it, so
    // anything else, the confirmed revision 1's content included, is 3.
    const mayHaveLanded = {
      ...published,
      missionFile: stored(
        "missions/roman/mission.json",
        "missionFile",
        { sha256: "m2", revision: 2, state: "begun" },
        { sha256: "m1", revision: 1 },
      ),
    };
    const start = startingPoint(mayHaveLanded);
    expect(revisionsToTry(start).missionFile).toBe(2);
    expect(
      decideRevisions(start, { ...build, missionFileSha256: "m2" }),
    ).toMatchObject({ revisions: { missionFile: 2 } });
    expect(
      decideRevisions(start, { ...build, missionFileSha256: "m1" }),
    ).toMatchObject({ revisions: { missionFile: 3 } });
    // One R2 refused, with no earlier write that may have landed, never
    // landed, so revision 2 is free again.
    const refused = {
      ...published,
      missionFile: stored(
        "missions/roman/mission.json",
        "missionFile",
        { sha256: "m2", revision: 2, state: "notWritten" },
        { sha256: "m1", revision: 1 },
      ),
    };
    expect(
      decideRevisions(startingPoint(refused), {
        ...build,
        missionFileSha256: "m3",
      }),
    ).toMatchObject({ revisions: { missionFile: 2 } });
    // But a refused revision 3 does not free revision 2 when the content
    // sent at 2 got no answer: that one may still be in the bucket.
    const refusedAfterNoAnswer = {
      ...published,
      missionFile: stored(
        "missions/roman/mission.json",
        "missionFile",
        { sha256: "m3", revision: 3, state: "notWritten" },
        { sha256: "m1", revision: 1 },
        undefined,
        [{ sha256: "m2", revision: 2 }],
      ),
    };
    expect(
      decideRevisions(startingPoint(refusedAfterNoAnswer), {
        ...build,
        missionFileSha256: "m3",
      }),
    ).toMatchObject({ revisions: { missionFile: 3 } });
  });

  test("a changed trajectory file takes the next revision, and upgrades only a trajectory with a better source or a hand correction", () => {
    const predicted: VehicleBasis = {
      tracked: null,
      measuredOrbit: false,
      correction: null,
    };
    const stored2 = stored(
      PATH.replace("-1-", "-2-"),
      "trajectoryFile",
      { sha256: "t2", revision: 2, state: "written" },
      { sha256: "t2", revision: 2 },
    );
    const startStatus = stored(
      "missions/roman/status.json",
      "statusFile",
      { sha256: "st", state: "written" },
      { sha256: "st" },
      {
        trajectoryFile: {
          path: PATH.replace("-1-", "-2-"),
          revision: 2,
          upgraded: [{ vehicleId: "booster", revision: 2 }],
        },
        missionFileRevision: 1,
      },
    );
    const startFrom = (before: VehicleDigest[]) =>
      startingPoint({
        missionFile: null,
        statusFile: startStatus,
        trajectoryFiles: [{ ...stored2, vehicleDigests: before }],
      });
    const start = startFrom([
      { vehicleId: "booster", sha256: "b1", basis: predicted },
      { vehicleId: "ship", sha256: "s1", basis: predicted },
    ]);
    // The ship's trajectory changed, from other data unless said.
    const upgradedWith = (
      ship: VehicleBasis | undefined,
      { from = start, dataSha256 = "d2" } = {},
    ) =>
      decideRevisions(from, {
        missionFileSha256: "m1",
        trajectoryFilePath: PATH.replace("-1-0", "-3-f"),
        vehicleDigests: [
          { vehicleId: "booster", sha256: "b1", basis: predicted },
          {
            vehicleId: "ship",
            sha256: "s2",
            ...(ship === undefined ? {} : { basis: ship }),
          },
        ],
        dataSha256,
      }).revisions;
    const shipUpgraded = {
      missionFile: 1,
      trajectoryFile: 3,
      upgraded: [
        { vehicleId: "booster", revision: 2 },
        { vehicleId: "ship", revision: 3 },
      ],
    };
    const noneUpgraded = {
      missionFile: 1,
      trajectoryFile: 3,
      upgraded: [{ vehicleId: "booster", revision: 2 }],
    };

    // A better source: Tracked where it was Predicted, or Predicted to the
    // payloads' measured orbit where it was not, as sl-10-42's second stage.
    const tracked = { ...predicted, tracked: { fromS: 0, untilS: 600 } };
    expect(upgradedWith(tracked)).toEqual(shipUpgraded);
    expect(upgradedWith({ ...predicted, measuredOrbit: true })).toEqual(
      shipUpgraded,
    );
    // Tracked over a wider span than before, as a new solution brings;
    // over the same span, not.
    const wasTracked = startFrom([
      { vehicleId: "booster", sha256: "b1", basis: predicted },
      { vehicleId: "ship", sha256: "s1", basis: tracked },
    ]);
    expect(
      upgradedWith(
        { ...predicted, tracked: { fromS: 0, untilS: 900 } },
        { from: wasTracked },
      ),
    ).toEqual(shipUpgraded);
    expect(upgradedWith(tracked, { from: wasTracked })).toEqual(noneUpgraded);

    // A hand correction added, or changed; not one removed.
    expect(upgradedWith({ ...predicted, correction: "c1" })).toEqual(
      shipUpgraded,
    );
    const wasCorrected = startFrom([
      { vehicleId: "booster", sha256: "b1", basis: predicted },
      {
        vehicleId: "ship",
        sha256: "s1",
        basis: { ...predicted, correction: "c1" },
      },
    ]);
    expect(
      upgradedWith({ ...predicted, correction: "c2" }, { from: wasCorrected }),
    ).toEqual(shipUpgraded);
    expect(upgradedWith(predicted, { from: wasCorrected })).toEqual(
      noneUpgraded,
    );

    // A profile or an event time changed: other data, the same basis, so
    // redrawn silently.
    expect(upgradedWith(predicted)).toEqual(noneUpgraded);
    // The library alone: the same data, whatever the basis says.
    expect(upgradedWith(tracked, { dataSha256: "d1" })).toEqual(noneUpgraded);
    // An earlier trajectory stored with no basis cannot be told: not upgraded.
    const untold = startFrom([
      { vehicleId: "booster", sha256: "b1" },
      { vehicleId: "ship", sha256: "s1" },
    ]);
    expect(upgradedWith(tracked, { from: untold })).toEqual(noneUpgraded);
    // Nor where the store holds no digests of the file named before at
    // all: no vehicle can be told new, so none is upgraded.
    const noDigests = startingPoint({
      missionFile: null,
      statusFile: startStatus,
      trajectoryFiles: [],
    });
    expect(noDigests.trajectoryFile?.vehicleDigests).toBeNull();
    expect(upgradedWith(tracked, { from: noDigests })).toEqual(noneUpgraded);

    // A vehicle new to the file is upgraded only where it is built from a
    // better source; the ship that lost its trajectory leaves `upgraded`.
    const withStage = (stage: VehicleBasis) =>
      decideRevisions(start, {
        missionFileSha256: "m1",
        trajectoryFilePath: PATH.replace("-1-0", "-3-f"),
        vehicleDigests: [
          { vehicleId: "booster", sha256: "b1", basis: predicted },
          { vehicleId: "stage", sha256: "x1", basis: stage },
        ],
        dataSha256: "d2",
      }).revisions.upgraded;
    expect(withStage(predicted)).toEqual([
      { vehicleId: "booster", revision: 2 },
    ]);
    expect(withStage(tracked)).toEqual([
      { vehicleId: "booster", revision: 2 },
      { vehicleId: "stage", revision: 3 },
    ]);
  });
});

describe("writes", () => {
  test("only what may not already be in the bucket, and never a trajectory path with other bytes", () => {
    const status = (state: WriteState, latest: string) =>
      stored(
        "missions/roman/status.json",
        "statusFile",
        { sha256: latest, state },
        { sha256: "a" },
      );
    expect(writeDecision(null, "statusFile", "a")).toEqual({ kind: "write" });
    expect(writeDecision(status("written", "a"), "statusFile", "a")).toEqual({
      kind: "unchanged",
    });
    expect(writeDecision(status("written", "a"), "statusFile", "b")).toEqual({
      kind: "write",
    });
    // "b" may have landed over "a": "a" must be written again.
    expect(
      writeDecision(status("unconfirmed", "b"), "statusFile", "a"),
    ).toEqual({ kind: "write" });
    expect(writeDecision(status("notWritten", "b"), "statusFile", "a")).toEqual(
      { kind: "unchanged" },
    );

    const trajectory = stored(
      PATH,
      "trajectoryFile",
      {
        sha256: "t1",
        revision: 1,
        state: "begun",
      },
      null,
    );
    expect(writeDecision(trajectory, "trajectoryFile", "t1")).toEqual({
      kind: "write",
    });
    expect(writeDecision(trajectory, "trajectoryFile", "t2")).toMatchObject({
      kind: "refused",
    });

    // Bytes that may have landed before make a create-only write
    // refused as taken this publisher's own; bytes R2 refused do not.
    const content: FileContent = {
      sha256: "t1",
      bytes: 1,
      revision: 1,
      status: null,
    };
    expect(writeBegun(null, content, AT)).toMatchObject({
      ok: true,
      latest: { state: "begun", earlierAttempt: false },
      maybe: [{ sha256: "t1" }],
    });
    expect(writeBegun(trajectory, content, AT)).toMatchObject({
      latest: { earlierAttempt: true },
    });
    const foreign = stored(
      PATH,
      "trajectoryFile",
      { sha256: "t1", revision: 1, state: "notWritten" },
      null,
    );
    expect(writeBegun(foreign, content, AT)).toMatchObject({
      latest: { earlierAttempt: false },
    });
  });

  test("a write that may have landed is kept until a later write to its path is confirmed, and past it while it may still commit", () => {
    const content = (sha256: string, revision: number): FileContent => ({
      sha256,
      bytes: 1,
      revision,
      status: null,
    });
    const path = "missions/roman/mission.json";
    const start = stored(
      path,
      "missionFile",
      { sha256: "m1", revision: 1, state: "written" },
      { sha256: "m1", revision: 1 },
    );
    const step = (
      file: StoredFile,
      sent: FileContent,
      result: "written" | "notWritten" | "unconfirmed",
      at = AT,
    ): StoredFile => {
      const begun = writeBegun(file, sent, at);
      if (!begun.ok) throw new Error(begun.reason);
      const during = { ...file, latest: begun.latest, maybe: begun.maybe };
      return {
        ...during,
        ...writeEnded(during, result, at, result !== "unconfirmed"),
      };
    };
    const shas = (file: StoredFile) =>
      possiblyInBucket(file).map(({ sha256 }) => sha256);
    // X at 2 gets no answer; Y at 3 is refused: X may still be there.
    const x = step(start, content("x", 2), "unconfirmed");
    const y = step(x, content("y", 3), "notWritten");
    expect(shas(y)).toEqual(["m1", "x"]);
    // Refused again after its own earlier try got no answer: kept.
    const yAgain = step(
      step(y, content("y", 3), "unconfirmed"),
      content("y", 3),
      "notWritten",
    );
    expect(shas(yAgain)).toEqual(["m1", "x", "y"]);
    // Y at 3 written: R2 holds it, but X's request may still commit, so
    // X is kept, the path fenced, and the next publish writes Y again.
    const written = step(y, content("y", 3), "written");
    expect(shas(written)).toEqual(["y", "x"]);
    expect(fencedUntil(written, AT)).toBe(AT + LATE_COMMIT_MS);
    expect(writeDecision(written, "missionFile", "y")).toEqual({
      kind: "write",
    });
    // Once X can no longer commit, the next write of Y leaves Y alone.
    const after = step(
      written,
      content("y", 3),
      "written",
      AT + LATE_COMMIT_MS,
    );
    expect(shas(after)).toEqual(["y"]);
    expect(after.maybe).toEqual([]);
    expect(fencedUntil(after, AT + LATE_COMMIT_MS)).toBeNull();
    // A write whose every request was answered is not fenced at all.
    const clean = step(start, content("z", 2), "written");
    expect(clean.maybe).toEqual([]);

    // At most MAX_POSSIBLY_LANDED contents wait to be known.
    let full = start;
    for (let i = 0; i < MAX_POSSIBLY_LANDED; i++) {
      full = step(full, content(`c${String(i)}`, 2 + i), "unconfirmed");
    }
    expect(writeBegun(full, content("one-more", 99), AT)).toMatchObject({
      ok: false,
    });
  });

  test("a status file whose writes get no answer for an hour, one new a minute, is sent again rather than begun anew, so its path never fills", () => {
    const MINUTE = 60_000;
    const path = "missions/nrol136/status.json";
    const statusOf = (i: number): FileContent => ({
      sha256: `s${String(i)}`,
      bytes: 1,
      revision: null,
      status: {
        names: { trajectoryFile: null, missionFileRevision: 1 },
        text: `{"i":${String(i)}}`,
      },
    });
    const send = (
      file: StoredFile,
      sent: FileContent,
      result: "written" | "unconfirmed",
      at: number,
    ): StoredFile => {
      const begun = writeBegun(file, sent, at);
      if (!begun.ok) throw new Error(begun.reason);
      const during = { ...file, latest: begun.latest, maybe: begun.maybe };
      return {
        ...during,
        ...writeEnded(during, result, at, result === "written"),
      };
    };
    const start = stored(
      path,
      "statusFile",
      { sha256: "s0", state: "written" },
      { sha256: "s0" },
    );
    // Beginning each new content, the path is refused at minute 20.
    let wedged = start;
    let refusedAt: number | null = null;
    for (let i = 1; i <= 30 && refusedAt === null; i++) {
      const begun = writeBegun(wedged, statusOf(i), AT + i * MINUTE);
      if (!begun.ok) refusedAt = i;
      else wedged = send(wedged, statusOf(i), "unconfirmed", AT + i * MINUTE);
    }
    expect(refusedAt).toBe(MAX_POSSIBLY_LANDED + 1);
    // Sending again what is unsettled, it never grows past two.
    let file = start;
    for (let i = 1; i <= 60; i++) {
      const built = statusOf(i);
      const sent = statusToResend(file, built.sha256) ?? built;
      file = send(file, sent, "unconfirmed", AT + i * MINUTE);
      expect(possiblyInBucket(file).length).toBeLessThanOrEqual(2);
    }
    expect(file.latest.sha256).toBe("s1");
    // R2 answers again: the unsettled one is confirmed, then the newest.
    const back = AT + 61 * MINUTE;
    file = send(
      file,
      statusToResend(file, "s61") ?? statusOf(61),
      "written",
      back,
    );
    expect(file.confirmed?.sha256).toBe("s1");
    expect(statusToResend(file, "s62")).toBeNull();
    file = send(file, statusOf(62), "written", back + 5_000);
    expect(file.confirmed?.sha256).toBe("s62");
    // The unsettled content's late commit is guarded for its last 10 minutes.
    expect(possiblyInBucket(file).map(({ sha256 }) => sha256)).toEqual([
      "s62",
      "s1",
    ]);
  });

  test("a superseded trajectory file may be removed an hour and the status file's cache lifetime after", () => {
    expect(SUPERSEDED_TRAJECTORY_KEPT_MS).toBe(3_605_000);
    const files = [
      stored(PATH, "trajectoryFile", { sha256: "t1", state: "written" }, null),
      stored(
        PATH.replace("-1-", "-2-"),
        "trajectoryFile",
        { sha256: "t2", state: "written" },
        null,
      ),
    ];
    expect(supersededBy(files, PATH.replace("-1-", "-2-"), AT)).toEqual([
      { path: PATH, supersededAt: AT, removableFrom: AT + 3_605_000 },
    ]);
  });
});

describe("answers", () => {
  test("only a 4xx other than 408 proves a write did not commit", () => {
    expect([null, 408, 500, 502, 503, 504, 599].map(mayHaveCommitted)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect([400, 403, 404, 412, 429].map(mayHaveCommitted)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("alerts", () => {
  test("raise when a condition opens or changes, recover on a clean publish, and count again within 6 hours", () => {
    const refused = { kind: "publishRefused" as const, message: "refused: x" };
    const opened = afterPublish(
      { open: [], recentlyClosed: [] },
      [refused],
      false,
      AT,
    );
    expect(opened.alerts).toEqual([
      {
        op: "raise",
        key: "publishRefused",
        kind: "publishRefused",
        message: "refused: x",
      },
    ]);
    // The same again raises nothing; a publish that is not clean closes nothing.
    expect(afterPublish(opened.state, [refused], false, AT).alerts).toEqual([]);
    expect(afterPublish(opened.state, [], false, AT).state).toEqual(
      opened.state,
    );
    const recovered = afterPublish(opened.state, [], true, AT + 1);
    expect(recovered.alerts).toMatchObject([
      { op: "repeat", kind: "recovered", key: "recovered:publishRefused" },
    ]);
    expect(recovered.state.open).toEqual([]);
    // Back within 6 hours: counted on its earlier alert.
    expect(
      afterPublish(recovered.state, [refused], false, AT + 3_600_000).alerts,
    ).toMatchObject([{ op: "repeat", kind: "publishRefused" }]);
    expect(
      afterPublish(recovered.state, [refused], false, AT + 7 * 3_600_000)
        .alerts,
    ).toMatchObject([{ op: "raise", kind: "publishRefused" }]);
  });
});

describe("what a mission list lists", () => {
  test("its digest is the same whatever order the entries come in, and another for another state", async () => {
    const sha256 = (text: string) => Promise.resolve(text);
    const a = { missionId: "a", lifecycleState: "Ended" as const };
    const b = { missionId: "b", lifecycleState: "Upcoming" as const };
    expect(await listedSha256([b, a], sha256)).toBe(
      await listedSha256([a, b], sha256),
    );
    expect(
      await listedSha256([a, { ...b, lifecycleState: "Active" }], sha256),
    ).not.toBe(await listedSha256([a, b], sha256));
  });
});
