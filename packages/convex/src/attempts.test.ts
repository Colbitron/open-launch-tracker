import { describe, expect, test } from "vitest";
import {
  finishStore,
  recordAttempt,
  storeStillWanted,
  unfinishedStore,
  UNFINISHED_STORE_MS,
  type Attempt,
  type AttemptState,
} from "./attempts";
import { NO_ALERT_STATE, type TryOutcome } from "./source-state";

const SUBJECT = "SpaceX countdown file";
const NOW = Date.parse("2026-11-14T12:00:00Z");
const read: TryOutcome = { kind: "read" };
const rateLimited: TryOutcome = {
  kind: "rateLimited",
  status: 429,
  retryAfterSeconds: null,
};

const EMPTY: AttemptState = {
  lastTriedAt: null,
  contentTriedAt: null,
  lastOutcome: null,
  lastGoodAt: null,
  storedFetchedAt: null,
  storedVersion: null,
  storedSha256: null,
  lastAnswerSha256: null,
  pendingStore: null,
  batchInProgress: null,
  lastStaleAt: null,
  consecutiveBadTries: 0,
  notBefore: null,
  alertState: NO_ALERT_STATE,
};

/** A try started at `triedAt`, answered a second later. */
function attempt(
  triedAt: number,
  outcome: TryOutcome,
  sha256: string | null,
  options: Partial<Attempt> = {},
): Attempt {
  return {
    triedAt,
    answeredAt: triedAt + 1000,
    outcome,
    content: sha256 === null ? null : { sha256, haveValue: true },
    recordFailure: null,
    subject: SUBJECT,
    sourceStopped: false,
    ...options,
  };
}

const finish = (state: AttemptState, triedAt: number) =>
  finishStore(state, {
    triedAt,
    at: triedAt + 2000,
    outcome: { kind: "read" },
    result: { stored: true },
    subject: SUBJECT,
  });

describe("recording a try", () => {
  test("a 429 recorded after a newer good try still stops the source and alerts once", () => {
    const good = recordAttempt(EMPTY, attempt(NOW + 1000, read, "x"));
    const late = recordAttempt(good.state, attempt(NOW, rateLimited, null));
    expect(late.stale).toBe(true);
    expect(late.stop).not.toBeNull();
    expect(late.alerts.map((alert) => alert.kind)).toEqual(["rateLimited"]);
    // The newer try stays the latest; the stale one changes nothing else.
    expect(late.state.lastTriedAt).toBe(NOW + 1000);
    // Any other stale outcome counts for nothing.
    const staleFailure = recordAttempt(
      good.state,
      attempt(
        NOW,
        { kind: "serverError", status: 503, retryAfterSeconds: 60 },
        null,
      ),
    );
    expect(staleFailure.alerts).toEqual([]);
    expect(staleFailure.state.consecutiveBadTries).toBe(0);
    // Its Retry-After still counts (item 2).
    expect(staleFailure.state.notBefore).toBe(NOW + 1000 + 60_000);
  });

  test("when recording with the raw answer failed, the retry keeps the original refusal and its stop", () => {
    const retried = recordAttempt(
      EMPTY,
      attempt(NOW, rateLimited, null, {
        recordFailure: "the body could not be stored",
      }),
    );
    expect(retried.stop).not.toBeNull();
    // Item 7: with no content, a failed record is not a failure to store.
    expect(retried.alerts.map((alert) => alert.kind)).toEqual(["rateLimited"]);
    expect(retried.state.lastOutcome).toEqual(rateLimited);
    // Nor with content already stored: it ends as read, not notStored.
    const stored = finish(
      recordAttempt(EMPTY, attempt(NOW, read, "x")).state,
      NOW,
    );
    const unchangedRetry = recordAttempt(
      stored?.state ?? EMPTY,
      attempt(NOW + 60_000, read, "x", {
        recordFailure: "the body could not be stored",
      }),
    );
    expect(unchangedRetry.state.lastOutcome).toEqual(read);
  });
});

describe("storing what a try gave", () => {
  test("a job stopped between recording and storing: the next identical answer stores it, and the watchdog alerts", () => {
    const first = recordAttempt(EMPTY, attempt(NOW, read, "x"));
    expect(first.store).toBe(true);
    // The content does not count as read or stored until the store completes.
    expect(first.state.storedSha256).toBeNull();
    expect(first.state.lastGoodAt).toBeNull();
    // The job is stopped here: no finishStore.
    expect(unfinishedStore(first.state, NOW + 60_000, SUBJECT)).toBeNull();
    const givenUp = unfinishedStore(
      first.state,
      NOW + UNFINISHED_STORE_MS + 2000,
      SUBJECT,
    );
    expect(givenUp?.alerts.map((alert) => alert.kind)).toEqual(["notStored"]);
    expect(givenUp?.state.pendingStore).toBeNull();
    // The same content again is read and stored, and the failure recovers.
    const again = recordAttempt(
      givenUp?.state ?? EMPTY,
      attempt(NOW + UNFINISHED_STORE_MS + 60_000, read, "x"),
    );
    expect(again.store).toBe(true);
    const done = finish(again.state, NOW + UNFINISHED_STORE_MS + 60_000);
    expect(done?.state.storedSha256).toBe("x");
    expect(done?.alerts.map((alert) => alert.kind)).toEqual(["recovered"]);
    // Without the watchdog, the next identical answer stores it too.
    expect(
      recordAttempt(first.state, attempt(NOW + 60_000, read, "x")).store,
    ).toBe(true);
  });

  test("an older try's store overtaken by a newer try of the same content: the newer one stores it", () => {
    const older = recordAttempt(EMPTY, attempt(NOW, read, "x"));
    const newer = recordAttempt(older.state, attempt(NOW + 1000, read, "x"));
    expect(newer.store).toBe(true);
    expect(storeStillWanted(newer.state, NOW)).toBe(false);
    expect(finish(newer.state, NOW)).toBeNull();
    const done = finish(newer.state, NOW + 1000);
    expect(done?.state.storedSha256).toBe("x");
    expect(done?.state.lastOutcome).toEqual(read);
    // Content already stored is not stored again.
    const repeat = recordAttempt(
      done?.state ?? EMPTY,
      attempt(NOW + 60_000, read, "x"),
    );
    expect(repeat.store).toBe(false);
    expect(repeat.state.lastGoodAt).toBe(NOW + 61_000);
  });

  test("a newer failure does not stop the newest content from storing, and stays the latest outcome", () => {
    const content = recordAttempt(EMPTY, attempt(NOW, read, "x"));
    const failure: TryOutcome = { kind: "networkFailure", reason: "10 s" };
    const failed = recordAttempt(
      content.state,
      attempt(NOW + 500, failure, null),
    );
    expect(storeStillWanted(failed.state, NOW)).toBe(true);
    const done = finish(failed.state, NOW);
    expect(done?.state.storedSha256).toBe("x");
    expect(done?.state.lastOutcome).toEqual(failure);
    // Older content than the newest recorded is stale and stores nothing.
    expect(
      recordAttempt(done?.state ?? EMPTY, attempt(NOW - 500, read, "y")).store,
    ).toBe(false);
  });
});
