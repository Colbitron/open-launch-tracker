/**
 * Emails alerts to the maintainer through Resend's HTTP API (ADR 0006), apart
 * from fetching: nothing here runs inside a fetch job or in the
 * transaction that records a try, so a failure to send can never stop,
 * delay or fail a fetch, a record or a stop. Recording an alert only marks
 * it `awaitingEmail`; the next run finds it by that index. The rules are
 * in src/alert-email.ts.
 *
 * - `tick`, run by a cron job every five minutes and when a retry falls
 *   due, creates the emails that are due (one per urgent alert, an hourly
 *   digest for the rest, within the daily ceiling) and starts a `send` for
 *   each email due to be tried.
 * - `send` makes the one request, with the email's idempotency key.
 * - `recordSend` marks its alerts delivered once Resend accepted it, or
 *   schedules a retry, or records the failure on the email and its alerts.
 *
 * Nothing is emailed while a setting is missing; alerts are stored as
 * before, and `alerts:undelivered` says why.
 */
import { v } from "convex/values";
import {
  afterSend,
  alertEmailContent,
  classifySendAnswer,
  digestEmailContent,
  heldNoticeContent,
  isEmailedAtOnce,
  MAX_ALERT_EMAILS_PER_DAY,
  MAX_DIGEST_ALERTS,
  MAX_SEND_ATTEMPTS,
  MAX_SENDS_PER_RUN,
  planAlertEmails,
  readAlertEmailSettings,
  SEND_LEASE_MS,
  SEND_SPACING_MS,
  SEND_TIMEOUT_MS,
  withoutSecret,
  type AlertEmailSettings,
  type SendResult,
} from "../src/alert-email";
import { PRODUCT } from "../src/user-agent";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "./_generated/server";

/**
 * The User-Agent sent to Resend, which refuses a request without one: the
 * project's name and version, with no address, so that a malformed
 * PROJECT_URL never stops an alert.
 */
const USER_AGENT = PRODUCT;
/** At most this many waiting alerts, the oldest, are read when composing. */
const ALERTS_READ_WHEN_COMPOSING = 200;

async function emailState(ctx: MutationCtx): Promise<Doc<"alertEmailState">> {
  const existing = await ctx.db.query("alertEmailState").first();
  if (existing) return existing;
  const id = await ctx.db.insert("alertEmailState", {
    day: 0,
    created: 0,
    heldNoticeCreated: false,
    waitingForTomorrow: false,
    lastDigestAt: null,
    digestDueAt: null,
  });
  const created = await ctx.db.get(id);
  if (!created) throw new Error("The email state just inserted is missing.");
  return created;
}

/** One line on email delivery, for `alerts:undelivered`. */
export function emailDeliveryLine(
  settings: AlertEmailSettings,
  state: Doc<"alertEmailState"> | null,
  nowMs: number,
): string {
  if (!settings.enabled) return settings.reason;
  const today = Math.floor(nowMs / 86_400_000);
  const created = state?.day === today ? state.created : 0;
  const named =
    settings.environment === null
      ? "no environment"
      : `the environment ${settings.environment}`;
  // Said only when there is something to say, so the line is as before
  // where neither the setting nor a cloud deployment's name is there.
  const environment =
    settings.environmentRefused !== null
      ? ` ${settings.environmentRefused}, so it is not used, and subjects name ${named} instead.`
      : settings.environment !== null
        ? ` Subjects name ${named}.`
        : "";
  return `Email delivery is on: ${String(created)} emails created today (UTC), of at most ${String(MAX_ALERT_EMAILS_PER_DAY)}. An alert whose email kept failing shows emailFailure.${environment}`;
}

/** Composes the emails now due, then starts a send for each email due to be tried. */
export const tick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const settings = readAlertEmailSettings(process.env);
    if (!settings.enabled)
      return { delivering: false, reason: settings.reason };
    const state = await emailState(ctx);
    const today = Math.floor(nowMs / 86_400_000);
    // Composing reads the alerts waiting for an email, so it happens only
    // when one waits, and not at all once today's ceiling is reached.
    const ceilingReached = state.waitingForTomorrow && state.day === today;
    const anyWaiting =
      (await ctx.db
        .query("alerts")
        .withIndex("by_awaiting_email_and_time", (q) =>
          q.eq("awaitingEmail", true),
        )
        .first()) !== null;
    const composed =
      !ceilingReached && anyWaiting
        ? await compose(ctx, state, nowMs, settings.environment)
        : 0;
    const started = await startSends(ctx, nowMs);
    return { delivering: true, composed, started };
  },
});

/** Creates the emails due now, within the daily ceiling. Returns how many. */
async function compose(
  ctx: MutationCtx,
  state: Doc<"alertEmailState">,
  nowMs: number,
  /** Named in each subject, which is fixed here, so a retry resends it. */
  environment: string | null,
): Promise<number> {
  // Oldest first, so that none waits behind newer ones for ever.
  const waiting = await ctx.db
    .query("alerts")
    .withIndex("by_awaiting_email_and_time", (q) => q.eq("awaitingEmail", true))
    .take(ALERTS_READ_WHEN_COMPOSING);
  const urgent = waiting.filter((a) => isEmailedAtOnce(a.kind));
  const later = waiting.filter((a) => !isEmailedAtOnce(a.kind));
  const plan = planAlertEmails({
    nowMs,
    day: state,
    lastDigestAt: state.lastDigestAt,
    urgentWaiting: urgent.length,
    digestWaiting: later.length,
    oldestDigestAlertAt: later[0]?.lastRaisedAt ?? null,
  });

  let created = 0;
  const create = async (
    kind: Doc<"alertEmails">["kind"],
    alerts: readonly Doc<"alerts">[],
    content: { subject: string; text: string },
  ) => {
    const id = await ctx.db.insert("alertEmails", {
      kind,
      alerts: alerts.map((a) => ({ id: a._id, occurrences: a.occurrences })),
      ...content,
      createdAt: nowMs,
      state: "pending",
      attempts: 0,
      nextTryAt: nowMs,
      lastError: null,
      sentAt: null,
      resendId: null,
    });
    for (const alert of alerts) {
      await ctx.db.patch(alert._id, { awaitingEmail: false, emailId: id });
    }
    created += 1;
  };
  for (const alert of urgent.slice(0, plan.urgent)) {
    await create("alert", [alert], alertEmailContent(alert, environment));
  }
  if (plan.digest) {
    const batch = later.slice(0, MAX_DIGEST_ALERTS);
    await create(
      "digest",
      batch,
      digestEmailContent(batch, later.length - batch.length, environment),
    );
  }
  if (plan.heldNotice) {
    await create("heldNotice", [], heldNoticeContent(nowMs, environment));
  }

  await ctx.db.patch(state._id, {
    ...plan.day,
    waitingForTomorrow: plan.waitingForTomorrow,
    lastDigestAt: plan.lastDigestAt,
    digestDueAt: plan.digestDueAt,
  });
  return created;
}

/**
 * Claims the emails due to be tried, pending ones and those whose try died
 * without being recorded, and starts a send for each, spaced apart. A
 * claim counts as a try, so an email whose sends keep dying still fails
 * after `MAX_SEND_ATTEMPTS`.
 */
async function startSends(ctx: MutationCtx, nowMs: number): Promise<number> {
  const due: Doc<"alertEmails">[] = [];
  for (const state of ["pending", "sending"] as const) {
    due.push(
      ...(await ctx.db
        .query("alertEmails")
        .withIndex("by_state_and_next_try", (q) =>
          q.eq("state", state).lte("nextTryAt", nowMs),
        )
        .take(MAX_SENDS_PER_RUN - due.length)),
    );
  }
  let started = 0;
  for (const email of due) {
    if (email.attempts >= MAX_SEND_ATTEMPTS) {
      await failEmail(
        ctx,
        email,
        `its last try was never recorded${email.lastError === null ? "" : `; before that: ${email.lastError}`}`,
        nowMs,
      );
      continue;
    }
    const attempt = email.attempts + 1;
    await ctx.db.patch(email._id, {
      state: "sending",
      attempts: attempt,
      nextTryAt: nowMs + SEND_LEASE_MS,
    });
    await ctx.scheduler.runAfter(
      started * SEND_SPACING_MS,
      internal.alertEmail.send,
      { emailId: email._id, attempt, subject: email.subject, text: email.text },
    );
    started += 1;
  }
  return started;
}

/** Sends one email. The API key is read here, never passed in arguments. */
export const send = internalAction({
  args: {
    emailId: v.id("alertEmails"),
    attempt: v.number(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, { emailId, attempt, subject, text }) => {
    const settings = readAlertEmailSettings(process.env);
    const result: SendResult = settings.enabled
      ? await postEmail(settings, {
          subject,
          text,
          idempotencyKey: `alert-email/${emailId}`,
        })
      : { kind: "notSent", reason: settings.reason };
    await ctx.runMutation(internal.alertEmail.recordSend, {
      emailId,
      attempt,
      result,
    });
    return { result: result.kind };
  },
});

/**
 * The one request to Resend. Its answer is reduced to a `SendResult`, in
 * which nothing can hold the API key.
 */
async function postEmail(
  settings: Extract<AlertEmailSettings, { enabled: true }>,
  email: { subject: string; text: string; idempotencyKey: string },
): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, SEND_TIMEOUT_MS);
  try {
    const response = await fetch(`${settings.baseUrl}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        "Idempotency-Key": email.idempotencyKey,
      },
      body: JSON.stringify({
        from: settings.from,
        to: [settings.to],
        subject: email.subject,
        text: email.text,
      }),
      redirect: "manual",
      signal: controller.signal,
    });
    const body = await boundedJson(response);
    return classifySendAnswer(
      response.type === "opaqueredirect" ? 300 : response.status,
      response.headers.get("Retry-After"),
      body,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      kind: "retry",
      reason: `no answer: ${withoutSecret(message, settings.apiKey)
        .replace(/[^\x20-\x7E]/g, "?")
        .slice(0, 200)}`,
      retryAfterSeconds: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resend's answer as JSON, if it is at most 16 KiB of it: checked against
 * `Content-Length`, and again while the body streams in, as the SpaceX
 * requests do, so an answer without that header is bounded too.
 */
async function boundedJson(response: Response): Promise<unknown> {
  const limit = 16_384;
  const declared = Number(response.headers.get("Content-Length") ?? "0");
  if (declared > limit) {
    await response.body?.cancel();
    return null;
  }
  try {
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

const sendResultValidator = v.union(
  v.object({
    kind: v.literal("accepted"),
    resendId: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal("retry"),
    reason: v.string(),
    retryAfterSeconds: v.union(v.number(), v.null()),
  }),
  v.object({ kind: v.literal("failed"), reason: v.string() }),
  v.object({ kind: v.literal("notSent"), reason: v.string() }),
);

/**
 * Records one try. Only the try under way counts: a late record of an
 * earlier try, whose lease ran out and was claimed again, is ignored.
 */
export const recordSend = internalMutation({
  args: {
    emailId: v.id("alertEmails"),
    attempt: v.number(),
    result: sendResultValidator,
  },
  handler: async (ctx, { emailId, attempt, result }) => {
    const nowMs = Date.now();
    const email = await ctx.db.get(emailId);
    if (email?.state !== "sending" || email.attempts !== attempt) {
      return { recorded: false };
    }
    const after = afterSend(attempt, result, nowMs);
    switch (after.state) {
      case "sent":
        await ctx.db.patch(emailId, {
          state: "sent",
          sentAt: nowMs,
          resendId: result.kind === "accepted" ? result.resendId : null,
        });
        for (const carried of email.alerts) {
          const alert = await ctx.db.get(carried.id);
          if (alert?.emailId !== emailId) continue;
          // An alert raised again since the email was written is offered again.
          const delivered =
            alert.occurrences === carried.occurrences &&
            alert.deliveredAt === null;
          await ctx.db.patch(alert._id, {
            emailId: null,
            ...(delivered ? { deliveredAt: nowMs } : {}),
          });
        }
        break;
      case "pending":
        await ctx.db.patch(emailId, {
          state: "pending",
          attempts: after.attempts,
          nextTryAt: after.nextTryAt,
          lastError: result.kind === "accepted" ? null : result.reason,
        });
        await ctx.scheduler.runAt(
          after.nextTryAt,
          internal.alertEmail.tick,
          {},
        );
        break;
      case "failed":
        await failEmail(ctx, email, after.error, nowMs);
        break;
    }
    return { recorded: true, state: after.state };
  },
});

/** Records that an email failed for good, on it and on each alert it carried. */
async function failEmail(
  ctx: MutationCtx,
  email: Doc<"alertEmails">,
  error: string,
  nowMs: number,
): Promise<void> {
  await ctx.db.patch(email._id, { state: "failed", lastError: error });
  const failure = `Its email failed after ${String(email.attempts)} tries, the last at ${new Date(nowMs).toISOString()}: ${error}. It is emailed again only if it is raised again.`;
  for (const carried of email.alerts) {
    const alert = await ctx.db.get(carried.id);
    if (alert?.emailId !== email._id) continue;
    await ctx.db.patch(alert._id, {
      awaitingEmail: false,
      emailId: null,
      emailFailure: failure,
    });
  }
}
