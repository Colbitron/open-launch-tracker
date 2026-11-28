/**
 * When a publish alerts the maintainer, pure, in the manner of a source's
 * alerts ("Alerts" in the package README): a condition raises an alert
 * when it opens, or when it differs from the one of its kind already open;
 * it is closed, with a `recovered` alert, by a publish that put every file
 * of the mission in the bucket; and one that returns within 6 hours of
 * closing counts again on its earlier alert instead of raising a new one.
 * The daily cap of each subject applies where the alerts are stored
 * (`applyAlerts` in convex/alerts.ts).
 */
import { REOPEN_WINDOW_MS } from "../source-state";
import type { PublisherAlertKind, PublisherConditions } from "./stored-values";

/** Something a publish found wrong. */
export interface PublisherCondition {
  kind: PublisherAlertKind;
  /** The alert's text, which also identifies the condition unless `signature` is given: it holds nothing volatile, such as a time. */
  message: string;
  /**
   * Which condition of its kind this is, where a kind can have several
   * open at once, as the status composer's notices can; the kind itself
   * where absent.
   */
  key?: string;
  /**
   * What identifies the condition, where its message holds something
   * volatile, such as an instant the composer names: a condition whose
   * signature is the one open raises nothing more, whatever its message.
   */
  signature?: string;
}

const keyOf = (condition: { kind: PublisherAlertKind; key?: string }) =>
  condition.key ?? condition.kind;

/** An alert to store, as `applyAlerts` takes it. */
export interface PublisherAlert {
  op: "raise" | "repeat";
  key: string;
  kind: PublisherAlertKind | "recovered";
  message: string;
}

/**
 * The conditions and alerts after a publish that found `found`. `clean`
 * says whether it put every file of the mission in the bucket, purged: only
 * then are the conditions it did not find closed. A publish that stopped
 * early, or did not get that far, closes nothing.
 */
export function afterPublish(
  state: PublisherConditions,
  found: readonly PublisherCondition[],
  clean: boolean,
  at: number,
): { state: PublisherConditions; alerts: PublisherAlert[] } {
  const alerts: PublisherAlert[] = [];
  const recentlyClosed = state.recentlyClosed.filter(
    ({ closedAt }) => at - closedAt < REOPEN_WINDOW_MS,
  );
  const open: PublisherConditions["open"] = [];
  const byKey = new Map(
    found.map((condition) => [keyOf(condition), condition]),
  );
  for (const [key, condition] of byKey) {
    const signature = condition.signature ?? condition.message;
    const already = state.open.find((candidate) => keyOf(candidate) === key);
    if (already?.signature === signature) {
      open.push(already);
      continue;
    }
    const returning = recentlyClosed.some((closed) => keyOf(closed) === key);
    alerts.push({
      op: returning ? "repeat" : "raise",
      key,
      kind: condition.kind,
      message: condition.message,
    });
    open.push({
      kind: condition.kind,
      ...(condition.key === undefined ? {} : { key: condition.key }),
      signature,
      since: at,
    });
  }
  for (const condition of state.open) {
    const key = keyOf(condition);
    if (byKey.has(key)) continue;
    if (!clean) {
      open.push(condition);
      continue;
    }
    alerts.push({
      op: "repeat",
      key: `recovered:${key}`,
      kind: "recovered",
      message: `Recovered: ${condition.signature}`,
    });
    recentlyClosed.push({
      kind: condition.kind,
      ...(condition.key === undefined ? {} : { key: condition.key }),
      closedAt: at,
    });
  }
  return {
    state: {
      open,
      recentlyClosed: recentlyClosed.filter(
        (closed) =>
          !open.some((condition) => keyOf(condition) === keyOf(closed)),
      ),
    },
    alerts,
  };
}
