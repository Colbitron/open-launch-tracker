/**
 * Alerts for the maintainer. They are stored when an answer is recorded, and
 * emailed through Resend when email delivery is set up (alertEmail.ts).
 * Whether or not it is, they can be seen and marked as seen by hand:
 *
 *   pnpm exec convex run alerts:undelivered '{}'
 *   pnpm exec convex run alerts:markDelivered '{"ids": ["..."]}'
 *   pnpm exec convex run alerts:markAllDelivered '{"raisedBefore": 1794700000000}'
 *
 * An alert is marked delivered once Resend accepts the email that carries
 * it; one whose email kept failing stays undelivered, with `emailFailure`.
 */
import { v } from "convex/values";
import {
  alertSeverity,
  capAlert,
  MAX_NEW_ALERTS_PER_DAY,
  type AlertInstruction,
  type AlertRowKind,
} from "../src/source-state";
import type { SpaceXFile } from "../src/spacex";
import { readAlertEmailSettings } from "../src/alert-email";
import { celesTrakFetchingLine } from "../src/celestrak/fetch-settings";
import { horizonsFetchingLine } from "../src/horizons/fetch-settings";
import { launchLibrary2FetchingLine } from "../src/launch-library-2/fetch-settings";
import type { LaunchLibrary2Query } from "../src/launch-library-2/requests";
import { fetchingLine } from "../src/spacex/fetch-settings";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { emailDeliveryLine } from "./alertEmail";

/**
 * Where an alert is about: a file, one mission's detail, or the source.
 * `source` is SpaceX's website files unless it says otherwise; for Launch
 * Library 2, `file` is one of its queries; for the publisher, `link` is the
 * mission whose files it was publishing.
 */
export type AlertSubject =
  | { source?: "spacex"; file: SpaceXFile | null; link: string | null }
  | {
      source: "launchLibrary2";
      file: LaunchLibrary2Query | null;
      link: null;
    }
  /**
   * CelesTrak: the source itself, with `link` `null`, for its stops; or one
   * launch's query, by its launch designator in `link`, such as
   * "2026-157", so that each launch has a daily cap of its own.
   */
  | { source: "celestrak"; file: null; link: string | null }
  /** NASA/JPL Horizons: the source itself, for its stops and its alerts alike. */
  | { source: "horizons"; file: null; link: null }
  /**
   * A mission's published files, by its mission id in `link`; or the
   * sources file, by its path, `sources.json`, which is no mission id
   * (convex/sourcesFile.ts), and which the emails tell apart.
   */
  | { source: "publisher"; file: null; link: string }
  /**
   * The generation job: as a whole, with `link` `null`, so those alerts
   * share one daily cap; or one mission, by its SpaceX link, for a refused
   * mission or one no longer listed, so that each mission has a cap of its
   * own.
   */
  | { source: "generation"; file: null; link: string | null };

/**
 * The parts that identify a subject in its keys. SpaceX's keep the form
 * they had before there was a second source, so a SpaceX repeat still
 * finds its earlier alert; another source's begin with its name.
 */
function subjectParts(subject: AlertSubject): unknown[] {
  return subject.source === "launchLibrary2" ||
    subject.source === "celestrak" ||
    subject.source === "horizons" ||
    subject.source === "publisher" ||
    subject.source === "generation"
    ? [subject.source, subject.file, subject.link]
    : [subject.file, subject.link];
}

/** The key an alert of `subject` with the instruction key `key` is stored under. */
export function alertKeyOf(subject: AlertSubject, key: string): string {
  return JSON.stringify([...subjectParts(subject), key]);
}

/**
 * Stores alerts. A `raise` adds a row. A `repeat` counts another occurrence
 * on the latest row with the same key and offers it for delivery again, or
 * adds a row if there is none. Every row added counts towards the
 * subject's daily cap (`capAlert`), whatever added it. Either way the
 * alert is marked as waiting for an email (`awaitingEmail`), which the next
 * delivery run finds by its index. Nothing else on the email side happens
 * here, so email delivery can never fail the transaction that records a
 * try, a stop or its alert. Returns how many of the instructions were
 * stored, as a new row or a repeat; the daily cap may hold others back.
 */
export async function applyAlerts(
  ctx: MutationCtx,
  subject: AlertSubject,
  instructions: readonly (Omit<AlertInstruction, "kind"> & {
    kind: AlertRowKind;
  })[],
  at: number,
): Promise<number> {
  let stored = 0;
  const parts = subjectParts(subject);
  const subjectKey = JSON.stringify(parts);
  for (const instruction of instructions) {
    const alertKey = alertKeyOf(subject, instruction.key);
    if (instruction.op === "repeat") {
      const latest = await ctx.db
        .query("alerts")
        .withIndex("by_alert_key", (q) => q.eq("alertKey", alertKey))
        .order("desc")
        .first();
      if (latest) {
        await ctx.db.patch(latest._id, {
          occurrences: latest.occurrences + 1,
          lastRaisedAt: at,
          message: instruction.message,
          deliveredAt: null,
          awaitingEmail: true,
          emailId: null,
          emailFailure: null,
        });
        stored += 1;
        continue;
      }
    }
    const counter = await ctx.db
      .query("alertDays")
      .withIndex("by_subject", (q) => q.eq("subject", subjectKey))
      .first();
    const cap = capAlert(counter, instruction.kind, at);
    if (counter) await ctx.db.patch(counter._id, cap.day);
    else await ctx.db.insert("alertDays", { subject: subjectKey, ...cap.day });
    if (cap.create === "nothing") continue;
    if (cap.create === "alert") stored += 1;
    const row =
      cap.create === "alert"
        ? { ...instruction, alertKey }
        : {
            kind: "tooMany" as const,
            alertKey: JSON.stringify([
              ...parts,
              `tooMany:${String(cap.day.day)}`,
            ]),
            message: `More than ${String(MAX_NEW_ALERTS_PER_DAY)} alerts today (UTC) for ${subject.source === "publisher" ? "the published files of" : subject.source === "generation" ? (subject.link === null ? "the generation job" : "the generation job's mission") : subject.source === "celestrak" ? (subject.link === null ? "the CelesTrak source" : "CelesTrak's GP data for launch") : subject.source === "horizons" ? "the Horizons source" : (subject.file ?? "the source")}${subject.link === null ? "" : ` ${JSON.stringify(subject.link)}`}; later ones today are not listed. Its state shows the latest outcome.`,
          };
    await ctx.db.insert("alerts", {
      source: subject.source ?? "spacex",
      file: subject.file,
      link: subject.link,
      kind: row.kind,
      severity: alertSeverity(row.kind),
      alertKey: row.alertKey,
      message: row.message,
      raisedAt: at,
      lastRaisedAt: at,
      occurrences: 1,
      deliveredAt: null,
      awaitingEmail: true,
      emailId: null,
      emailFailure: null,
    });
  }
  return stored;
}

/**
 * Alerts not yet delivered: the most urgent first (blocks, rate limits,
 * soft-block stops and stalls), and within each, the most recently raised
 * first. `limit` defaults to 20; `more` says whether there are others.
 * `emailDelivery` says in one line whether alerts are being emailed, and
 * if not, which setting is missing; `fetching` says the same of fetching
 * from SpaceX, and which files the planner schedules,
 * `launchLibrary2Fetching` of fetching from Launch Library 2,
 * `celesTrakFetching` of fetching from CelesTrak, and `horizonsFetching`
 * of fetching from Horizons.
 */
export const undelivered = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const wanted = Math.min(Math.max(limit ?? 20, 1), 1000);
    const alerts: Doc<"alerts">[] = [];
    for (const severity of [0, 1, 2]) {
      if (alerts.length > wanted) break;
      alerts.push(
        ...(await ctx.db
          .query("alerts")
          .withIndex("by_delivered_severity_and_time", (q) =>
            q.eq("deliveredAt", null).eq("severity", severity),
          )
          .order("desc")
          .take(wanted + 1 - alerts.length)),
      );
    }
    return {
      fetching: fetchingLine(process.env),
      launchLibrary2Fetching: launchLibrary2FetchingLine(process.env),
      celesTrakFetching: celesTrakFetchingLine(process.env),
      horizonsFetching: horizonsFetchingLine(process.env),
      emailDelivery: emailDeliveryLine(
        readAlertEmailSettings(process.env),
        await ctx.db.query("alertEmailState").first(),
        Date.now(),
      ),
      alerts: alerts.slice(0, wanted),
      more: alerts.length > wanted,
    };
  },
});

/** Records that these alerts reached the maintainer. */
export const markDelivered = internalMutation({
  args: { ids: v.array(v.id("alerts")) },
  handler: async (ctx, { ids }) => {
    const now = Date.now();
    for (const id of ids) {
      const alert = await ctx.db.get(id);
      if (alert?.deliveredAt === null) {
        await ctx.db.patch(id, { deliveredAt: now, awaitingEmail: false });
      }
    }
  },
});

/**
 * For checking by hand: marks up to 1,000 undelivered alerts last raised
 * before `raisedBefore` as seen. Call again while `more` is true.
 */
export const markAllDelivered = internalMutation({
  args: { raisedBefore: v.number() },
  handler: async (ctx, { raisedBefore }) => {
    const now = Date.now();
    let marked = 0;
    for (const severity of [0, 1, 2]) {
      const alerts = await ctx.db
        .query("alerts")
        .withIndex("by_delivered_severity_and_time", (q) =>
          q
            .eq("deliveredAt", null)
            .eq("severity", severity)
            .lt("lastRaisedAt", raisedBefore),
        )
        .take(1000 - marked);
      for (const alert of alerts) {
        await ctx.db.patch(alert._id, {
          deliveredAt: now,
          awaitingEmail: false,
        });
      }
      marked += alerts.length;
      if (marked >= 1000) break;
    }
    return { marked, more: marked >= 1000 };
  },
});
