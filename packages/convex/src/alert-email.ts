/**
 * Emailing alerts to the maintainer through Resend's HTTP API (ADR 0006): the
 * settings, which alerts go at once and which wait for the hourly digest,
 * the daily ceiling, what each email says, and what a send's answer means.
 *
 * Pure: the Convex functions in convex/alertEmail.ts store what these
 * return and make the one request.
 */
import {
  LAUNCH_LIBRARY_2_QUERIES,
  launchLibrary2QueryNames,
  type LaunchLibrary2Query,
} from "./launch-library-2/requests";
import { UNCAPPED_ALERT_KINDS, type AlertRowKind } from "./source-state";
import {
  SCHEDULED_PUBLISHER_LINK,
  UPCOMING_PAST_T_ZERO_KEPT_MS,
} from "./publisher/schedule";
import { SOURCES_FILE_PATH } from "./sources-file/rules";
import { spaceXFileNames, type SpaceXFile } from "./spacex/spacex-file";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---- Settings ----

/** Resend's API key. Never logged, stored, or put in a message. */
export const RESEND_API_KEY = "RESEND_API_KEY";
/**
 * The one address alerts are sent to, the maintainer's. With the project's domain
 * verified with Resend it can be any address, not only the Resend account's.
 */
export const ALERT_EMAIL_TO = "ALERT_EMAIL_TO";
/**
 * The address alerts are sent from, on the project's domain verified with
 * Resend, such as `Open Launch Tracker <alerts@openlaunchtracker.org>`.
 */
export const ALERT_EMAIL_FROM = "ALERT_EMAIL_FROM";
/**
 * Optional: the deployment's environment, such as `staging` or
 * `production`, named in every alert email's subject. Unset, a cloud
 * deployment's own name is used instead (see `CONVEX_CLOUD_URL`).
 */
export const ALERT_EMAIL_ENVIRONMENT = "ALERT_EMAIL_ENVIRONMENT";
/**
 * The deployment's address, which Convex gives every deployment. A cloud
 * deployment's is `https://<its name>.convex.cloud`; a local one's is a
 * loopback address, which names no deployment.
 */
export const CONVEX_CLOUD_URL = "CONVEX_CLOUD_URL";
/**
 * Where Resend's API is, for tests: Resend's own origin, the default, or a
 * stand-in on a loopback address. Anything else is refused.
 */
export const RESEND_BASE_URL = "RESEND_BASE_URL";
export const RESEND_ORIGIN = "https://api.resend.com";

export type AlertEmailSettings =
  | {
      enabled: true;
      apiKey: string;
      to: string;
      from: string;
      baseUrl: string;
      /** Named in each subject, or null for a subject as it was before. */
      environment: string | null;
      /** Why `ALERT_EMAIL_ENVIRONMENT` was refused, or null. */
      environmentRefused: string | null;
    }
  | { enabled: false; reason: string };

// An address as Resend takes it: a local part and a domain, nothing else.
const ADDRESS = String.raw`[A-Za-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+`;
const TO = new RegExp(`^${ADDRESS}$`);
const FROM = new RegExp(`^(?:[ -!#-;=?-~]{1,64} <${ADDRESS}>|${ADDRESS})$`);
const API_KEY = /^[\x21-\x7E]{1,200}$/;
// Nothing that could break a subject or pass for part of it.
const ENVIRONMENT = /^[A-Za-z0-9-]{1,24}$/;
const CLOUD_DEPLOYMENT = /^https:\/\/([a-z0-9-]{1,63})\.convex\.cloud\/?$/;
const LOOPBACK_ORIGIN =
  /^https?:\/\/(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])(:\d{1,5})?$/;

/**
 * Reads the email settings. Email is sent only when the API key and both
 * addresses are set and well-formed; otherwise alerts are only stored, and
 * `reason` says why in one line, naming settings but never their values.
 */
export function readAlertEmailSettings(
  env: Readonly<Record<string, string | undefined>>,
): AlertEmailSettings {
  const apiKey = env[RESEND_API_KEY];
  const to = env[ALERT_EMAIL_TO]?.trim();
  const from = env[ALERT_EMAIL_FROM]?.trim();
  const missing = [
    apiKey === undefined || apiKey === "" ? RESEND_API_KEY : null,
    to === undefined || to === "" ? ALERT_EMAIL_TO : null,
    from === undefined || from === "" ? ALERT_EMAIL_FROM : null,
  ].filter((name) => name !== null);
  if (missing.length > 0) {
    return {
      enabled: false,
      reason: `Email delivery is off: ${listOf(missing)} ${missing.length === 1 ? "is" : "are"} not set, so alerts are stored and not emailed.`,
    };
  }
  const off = (problem: string) => ({
    enabled: false as const,
    reason: `Email delivery is off: ${problem}, so alerts are stored and not emailed.`,
  });
  if (apiKey === undefined || !API_KEY.test(apiKey)) {
    return off(
      `${RESEND_API_KEY} is not 1 to 200 printable characters without spaces`,
    );
  }
  if (to === undefined || to.length > 254 || !TO.test(to)) {
    return off(`${ALERT_EMAIL_TO} is not one email address`);
  }
  if (from === undefined || from.length > 320 || !FROM.test(from)) {
    return off(
      `${ALERT_EMAIL_FROM} is not an address, or a name and an address in angle brackets`,
    );
  }
  const baseUrl = (env[RESEND_BASE_URL] ?? RESEND_ORIGIN).replace(/\/+$/, "");
  if (baseUrl !== RESEND_ORIGIN && !LOOPBACK_ORIGIN.test(baseUrl)) {
    return off(
      `${RESEND_BASE_URL} is neither ${RESEND_ORIGIN} nor a loopback address`,
    );
  }
  return { enabled: true, apiKey, to, from, baseUrl, ...environmentOf(env) };
}

/**
 * The environment named in each subject: `ALERT_EMAIL_ENVIRONMENT`, else the
 * cloud deployment's own name, else none. A malformed setting is refused,
 * with the reason, and the deployment's name used instead; it never stops
 * an email, as a malformed `PROJECT_URL` never does.
 */
function environmentOf(env: Readonly<Record<string, string | undefined>>): {
  environment: string | null;
  environmentRefused: string | null;
} {
  const deployment =
    CLOUD_DEPLOYMENT.exec(env[CONVEX_CLOUD_URL]?.trim() ?? "")?.[1] ?? null;
  const set = env[ALERT_EMAIL_ENVIRONMENT]?.trim();
  if (set === undefined || set === "") {
    return { environment: deployment, environmentRefused: null };
  }
  if (ENVIRONMENT.test(set)) {
    return { environment: set, environmentRefused: null };
  }
  return {
    environment: deployment,
    environmentRefused: `${ALERT_EMAIL_ENVIRONMENT} is not 1 to 24 letters, digits or hyphens`,
  };
}

function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** `text` with every copy of `secret` removed, for anything that might be stored. */
export function withoutSecret(text: string, secret: string): string {
  return secret === "" ? text : text.split(secret).join("[API key]");
}

// ---- What is sent, and when ----

/**
 * At most this many emails are created per UTC day, the last kept for the
 * notice that more are waiting. Resend's free plan allows 100 a day and
 * 3,000 a month: 30 a day is at most 900 a month, under a third of either,
 * which leaves room for test sends and a retry storm.
 */
export const MAX_ALERT_EMAILS_PER_DAY = 30;
/** Alerts that are not urgent are collected into at most one digest an hour. */
export const DIGEST_INTERVAL_MS = HOUR;
/** A digest lists at most this many alerts; the rest wait for the next. */
export const MAX_DIGEST_ALERTS = 40;
/** A send is tried at most this many times, then recorded as failed. */
export const MAX_SEND_ATTEMPTS = 4;
/** The waits before the second, third and fourth tries. */
export const RETRY_DELAYS_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE] as const;
/** A `Retry-After` from Resend is honored up to this. */
const MAX_RETRY_AFTER_MS = HOUR;
/** A send claimed for longer than this was never recorded, and is tried again. */
export const SEND_LEASE_MS = 2 * MINUTE;
/** A send is given up as a network failure after this. */
export const SEND_TIMEOUT_MS = 15_000;
/** At most this many sends are started by one delivery run... */
export const MAX_SENDS_PER_RUN = 10;
/** ...each this long after the one before: Resend allows 10 requests a second per team. */
export const SEND_SPACING_MS = 250;

/**
 * Whether an alert is emailed at once, one email each: the kinds the daily
 * cap never holds back (blocks, rate limits, the stop after three soft
 * blocks, stalls, and the maintainer's stops and clears). Everything else waits
 * for the hourly digest.
 */
export function isEmailedAtOnce(kind: AlertRowKind): boolean {
  return UNCAPPED_ALERT_KINDS.has(kind);
}

/** How many emails have been created today (UTC). */
export interface EmailDay {
  /** Days since 1970, in UTC. */
  day: number;
  created: number;
  /** Whether today's "more alerts are waiting" notice has been created. */
  heldNoticeCreated: boolean;
}

export interface EmailPlan {
  /** How many of the waiting urgent alerts, oldest first, get an email now. */
  urgent: number;
  /** Whether a digest of the oldest waiting alerts that are not urgent goes now. */
  digest: boolean;
  /** Whether to send today's notice that more alerts are waiting. */
  heldNotice: boolean;
  day: EmailDay;
  lastDigestAt: number | null;
  /** When the next digest falls due, if alerts are waiting for one. */
  digestDueAt: number | null;
  /** Whether alerts wait for tomorrow because today's ceiling is reached. */
  waitingForTomorrow: boolean;
}

/**
 * Decides which emails to create now. Urgent alerts go first, one email
 * each. A digest goes once the oldest alert waiting for one has waited an
 * hour, and no sooner than an hour after the last digest. Every email
 * counts towards the day's ceiling; the last email of the day is kept for
 * the notice that more are waiting, and is sent only if something could
 * not go. Retries of an email do not count again.
 */
export function planAlertEmails(input: {
  nowMs: number;
  day: EmailDay | null;
  lastDigestAt: number | null;
  urgentWaiting: number;
  digestWaiting: number;
  /** When the oldest alert waiting for a digest was last raised. */
  oldestDigestAlertAt: number | null;
}): EmailPlan {
  const today = Math.floor(input.nowMs / DAY);
  const day: EmailDay =
    input.day?.day === today
      ? { ...input.day }
      : { day: today, created: 0, heldNoticeCreated: false };
  const room = () => Math.max(0, MAX_ALERT_EMAILS_PER_DAY - 1 - day.created);

  const urgent = Math.min(input.urgentWaiting, room());
  day.created += urgent;

  let lastDigestAt = input.lastDigestAt;
  const dueAt =
    input.digestWaiting > 0 && input.oldestDigestAlertAt !== null
      ? Math.max(lastDigestAt ?? -Infinity, input.oldestDigestAlertAt) +
        DIGEST_INTERVAL_MS
      : null;
  const digestDue = dueAt !== null && input.nowMs >= dueAt;
  const digest = digestDue && room() > 0;
  if (digest) {
    day.created += 1;
    lastDigestAt = input.nowMs;
  }

  const heldBack = input.urgentWaiting > urgent || (digestDue && !digest);
  const heldNotice = heldBack && !day.heldNoticeCreated;
  if (heldNotice) {
    day.created += 1;
    day.heldNoticeCreated = true;
  }
  const digestLeft = input.digestWaiting - (digest ? MAX_DIGEST_ALERTS : 0) > 0;
  return {
    urgent,
    digest,
    heldNotice,
    day,
    lastDigestAt,
    digestDueAt:
      heldBack || !digestLeft
        ? null
        : digest
          ? input.nowMs + DIGEST_INTERVAL_MS
          : dueAt,
    waitingForTomorrow: heldBack,
  };
}

// ---- What each email says ----

/** An alert as an email needs it. */
export interface AlertForEmail {
  kind: AlertRowKind;
  source: AlertSource;
  /** A SpaceX file or a Launch Library 2 query, as `source` says; `null` for the publisher's. */
  file: SpaceXFile | LaunchLibrary2Query | null;
  /**
   * A SpaceX mission's `link`; for the publisher's, the mission id, or
   * the sources file's path, `sources.json`, for its alerts.
   */
  link: string | null;
  message: string;
  raisedAt: number;
  lastRaisedAt: number;
  occurrences: number;
}

export interface EmailContent {
  subject: string;
  text: string;
}

/**
 * Who alerts are about: SpaceX's files, Launch Library 2, CelesTrak, the
 * publisher writing a mission's published files, or the generation job
 * reading what the fetch jobs stored.
 */
export type AlertSource =
  | "spacex"
  | "launchLibrary2"
  | "celestrak"
  | "horizons"
  | "publisher"
  | "generation";

const PRODUCT = "Open Launch Tracker";
const LIST_UNDELIVERED = `pnpm exec convex run alerts:undelivered '{}'`;

/** How each source is named for the maintainer, and the commands that act on it. */
const SOURCES: Readonly<
  Record<
    AlertSource,
    {
      name: string;
      /** Whose answers, as the footer says it: "SpaceX's". */
      possessive: string;
      answers: string;
      showStop: string;
      clearStop: string;
      stop: string;
      fetchingOff: string;
    }
  >
> = {
  spacex: {
    name: "SpaceX",
    possessive: "SpaceX's",
    answers: "SpaceX's files",
    showStop: `pnpm exec convex run sourceStops:current '{"source": "spacex"}'`,
    clearStop: `pnpm exec convex run sourceStops:clear '{"source": "spacex"}'`,
    stop: `pnpm exec convex run sourceStops:stop '{"source": "spacex", "reason": "..."}'`,
    fetchingOff: "pnpm exec convex env remove SPACEX_FETCHING",
  },
  launchLibrary2: {
    name: "Launch Library 2",
    possessive: "Launch Library 2's",
    answers: "Launch Library 2's answers",
    showStop: `pnpm exec convex run sourceStops:current '{"source": "launchLibrary2"}'`,
    clearStop: `pnpm exec convex run sourceStops:clear '{"source": "launchLibrary2"}'`,
    stop: `pnpm exec convex run sourceStops:stop '{"source": "launchLibrary2", "reason": "..."}'`,
    fetchingOff: "pnpm exec convex env remove LAUNCH_LIBRARY_2_FETCHING",
  },
  celestrak: {
    name: "CelesTrak",
    possessive: "CelesTrak's",
    answers: "CelesTrak's answers",
    showStop: `pnpm exec convex run sourceStops:current '{"source": "celestrak"}'`,
    clearStop: `pnpm exec convex run sourceStops:clear '{"source": "celestrak"}'`,
    stop: `pnpm exec convex run sourceStops:stop '{"source": "celestrak", "reason": "..."}'`,
    fetchingOff: "pnpm exec convex env remove CELESTRAK_FETCHING",
  },
  horizons: {
    name: "Horizons",
    possessive: "Horizons'",
    answers: "Horizons' answers",
    showStop: `pnpm exec convex run sourceStops:current '{"source": "horizons"}'`,
    clearStop: `pnpm exec convex run sourceStops:clear '{"source": "horizons"}'`,
    stop: `pnpm exec convex run sourceStops:stop '{"source": "horizons", "reason": "..."}'`,
    fetchingOff: "pnpm exec convex env remove HORIZONS_FETCHING",
  },
  // Nothing fetches or stops here: the publisher writes to R2 and purges
  // through Cloudflare, and its emails have their own steps (`nextSteps`).
  publisher: {
    name: "The publisher",
    possessive: "R2's and Cloudflare's",
    answers: "the published files",
    showStop: "",
    clearStop: "",
    stop: "",
    fetchingOff: "",
  },
  // Nothing fetches or stops here either: the generation job, run by hand,
  // reads what the fetch jobs stored, and its emails have their own steps.
  generation: {
    name: "The generation job",
    possessive: "SpaceX's and Launch Library 2's",
    answers: "the generated missions",
    showStop: "",
    clearStop: "",
    stop: "",
    fetchingOff: "",
  },
};

/** The command that runs the generation job again, for its emails. */
const GENERATE_AGAIN = "pnpm exec convex run generation:run '{}'";

/** The generation job's kinds about one mission, raised when its state changes rather than once. */
const MISSION_KINDS: ReadonlySet<AlertRowKind> = new Set([
  "missionRefused",
  "missionNotListed",
]);

/**
 * Whether an alert is the generation job's about one mission: a mission
 * kind, or the `tooMany` row of a mission's own subject, which has a link
 * where the job's own has none.
 */
function isMissionAlert(
  alert: Pick<AlertForEmail, "source" | "kind" | "link">,
): boolean {
  return (
    alert.source === "generation" &&
    (MISSION_KINDS.has(alert.kind) ||
      (alert.kind === "tooMany" && alert.link !== null))
  );
}

/** The command that shows what the generation job keeps of a mission, every reason with it. */
function generatedOf(link: string | null): string {
  return `pnpm exec convex run generationRecords:generated '{"link": "${link === null ? "<link>" : printable(link, 40)}"}'`;
}

/** How long past its T-zero the scheduled publisher refreshes a generated mission still Upcoming, in words. */
const UPCOMING_KEPT = `${String(UPCOMING_PAST_T_ZERO_KEPT_MS / 86_400_000)} days`;

/**
 * Who publishes a mission refused or no longer listed from here on: true
 * whether or not the scheduled publisher is on. The status composer
 * refuses a mission no longer listed (compose-status.ts, "not-listed").
 */
const MISSION_PUBLISHED = `While PUBLISHER_SCHEDULED is on, the scheduled publisher goes on publishing a refused mission from its last record, if it has one, until the mission is Ended or still Upcoming ${UPCOMING_KEPT} past its T-zero; otherwise nothing publishes it by itself. A mission no longer listed is not published again, as the status composer refuses it; what was published of it stays as it was.`;

/** What the generation job did about missions refused or no longer listed, and what to do. */
const MISSION_STEPS = {
  /** For a digest, which may name several. */
  did: `it kept each mission's last record, if it had one, and went on with the others. ${MISSION_PUBLISHED} A mission is not raised again while nothing changes: only if it is refused for other reasons, refused again after any other result, or listed again and then dropped.`,
  /** For one alert's own email, which nothing sends today: these kinds go in the digest. */
  didForOne: `The generation job kept the mission's last record, if it had one, and went on with every other mission. ${MISSION_PUBLISHED}`,
  /** Added for a mission past its daily cap. */
  capped:
    "Past a mission's 10 alerts in a UTC day, its later changes that day are dropped, not raised later; what the job keeps of it shows its latest result.",
  next: "What to do next, if you want to look: see what the job keeps of each, with every reason; once a cause is put right and the functions pushed, run the job again.",
};

/**
 * Whether an alert is the sources file's: raised in the publisher's name,
 * with the file's path, not a mission id, as its `link`
 * (convex/sourcesFile.ts).
 */
function isSourcesFileAlert(
  alert: Pick<AlertForEmail, "source" | "link">,
): boolean {
  return alert.source === "publisher" && alert.link === SOURCES_FILE_PATH;
}

/** What the sources file's write did, and what to do next, for its emails. */
const SOURCES_FILE_STEPS = {
  did: "it tried the write again 1, 2, 5 and 10 minutes after each failure, and not at all after a refusal. It now writes only when a source's next answer asks for it, once each time and with no retries, until a write succeeds, which is told. Meanwhile the status page shows the file's last copy, its sources aging on. Nothing about any mission's files has changed.",
  next: [
    "See what it last did, and each source's record:",
    "  pnpm exec convex run sourcesFile:status '{}'",
    "Once the cause is dealt with, write it now:",
    "  pnpm exec convex run sourcesFile:write '{}'",
  ],
} as const;

/**
 * Whether an alert is the scheduled publisher's own, raised after its links
 * end short several times in a row: in the publisher's name, with
 * `SCHEDULED_PUBLISHER_LINK`, not a mission id, as its `link`
 * (convex/publisherSchedule.ts).
 */
function isScheduledPublisherAlert(
  alert: Pick<AlertForEmail, "source" | "link">,
): boolean {
  return (
    alert.source === "publisher" && alert.link === SCHEDULED_PUBLISHER_LINK
  );
}

/** What the scheduled publisher did about its short links, and what to do next, for its emails. */
const SCHEDULED_PUBLISHER_STEPS = {
  /** For a digest, after "What the scheduled publisher did: ". */
  did: "it goes on, each link handing on to the next no sooner than 10 seconds later. It is told again only after a link runs its length and three more end short in a row. A mission whose publish failed has an alert of its own.",
  /** For the alert's own email, which nothing sends today: its kind goes in the digest. */
  didForOne:
    "The scheduled publisher goes on, each link handing on to the next no sooner than 10 seconds later. It is told again only after a link runs its length and three more end short in a row. A mission whose publish failed has an alert of its own.",
  next: [
    "See the schedule's state, and each mission's last success:",
    "  pnpm exec convex run publisherSchedule:status '{}'",
    "To stop the scheduled publisher, unset PUBLISHER_SCHEDULED in the deployment's settings.",
  ],
} as const;

/**
 * The missions the scheduled publisher checks again by itself: not a
 * history mission, which it never publishes, nor a generated one it no
 * longer refreshes (convex/publisherSchedule.ts, `missionSet`, and
 * src/publisher/schedule.ts, `checkDue`).
 */
const SCHEDULED_MISSIONS = `every hand-written mission, and each the generation job keeps a record of until it is Ended or still Upcoming ${UPCOMING_KEPT} past its T-zero, but no history mission`;

/**
 * Who publishes a mission again after a publish of it failed, for the
 * publisher's emails: true whether or not the scheduled publisher is on.
 */
const PUBLISHED_AGAIN = {
  did: `While PUBLISHER_SCHEDULED is on, the scheduled publisher tries again at its next check if the mission is one it publishes: ${SCHEDULED_MISSIONS}. Otherwise nothing publishes it again by itself.`,
  /** Followed by the command that publishes it. */
  next: "while PUBLISHER_SCHEDULED is on, the scheduled publisher publishes it again by itself if the mission is one it publishes. Otherwise, or to publish it at once:",
  /** For a digest, which may name several. */
  didForEach: `what was published before of each of these missions stays as it was. While PUBLISHER_SCHEDULED is on, the scheduled publisher tries again at its next check each one it publishes: ${SCHEDULED_MISSIONS}. Otherwise nothing publishes a mission again by itself.`,
  /** For a digest, followed by the commands that publish each. */
  nextForEach:
    "What to do next, once the cause is dealt with: while PUBLISHER_SCHEDULED is on, the scheduled publisher publishes again by itself each mission it publishes. Otherwise, or to publish one at once:",
};

/** The command that publishes a mission again, for the publisher's emails. */
function publishAgain(missionId: string | null): string {
  return `pnpm exec convex run publisher:publishNow '{"missionId": "${missionId === null ? "<mission id>" : printable(missionId, 40)}"}'`;
}

/**
 * Text that may hold what a source sent, as a short, bounded, printable
 * summary: anything but printable ASCII becomes "?", and it is cut to `max`.
 */
export function printable(text: string, max: number): string {
  const safe = text.replace(/…/g, "...").replace(/[^\x20-\x7E]/g, "?");
  return safe.length > max ? `${safe.slice(0, max - 3)}...` : safe;
}

/** What an alert is about, such as "SpaceX countdown file". */
function aboutOf(
  alert: Pick<AlertForEmail, "source" | "file" | "link">,
): string {
  if (isSourcesFileAlert(alert)) return "The sources file";
  if (isScheduledPublisherAlert(alert)) return "The scheduled publisher";
  if (alert.source === "publisher") {
    return alert.link === null
      ? "Published files"
      : `Published files of "${printable(alert.link, 40)}"`;
  }
  if (alert.source === "generation") {
    return alert.link === null
      ? "Generation job"
      : `Generation job for "${printable(alert.link, 40)}"`;
  }
  if (alert.source === "celestrak") {
    // `link` holds the launch designator asked about, if the alert is about one.
    return alert.link === null
      ? "CelesTrak source"
      : `CelesTrak's GP data for launch "${printable(alert.link, 40)}"`;
  }
  if (alert.file === null) return `${SOURCES[alert.source].name} source`;
  const name =
    alert.file === "upcoming" || alert.file === "previous"
      ? launchLibrary2QueryNames[alert.file]
      : spaceXFileNames[alert.file];
  return alert.link === null
    ? name
    : `${name} for "${printable(alert.link, 40)}"`;
}

/** What happened, for a subject; a block or rate limit names who did it. */
function whatHappened(kind: AlertRowKind, source: AlertSource): string {
  if (kind === "blocked") return `blocked by ${SOURCES[source].name}`;
  if (kind === "rateLimited") return `rate-limited by ${SOURCES[source].name}`;
  return WHAT_HAPPENED[kind];
}

const WHAT_HAPPENED: Readonly<Record<AlertRowKind, string>> = {
  blocked: "blocked",
  rateLimited: "rate-limited",
  softBlocked: "stopped after three soft blocks",
  stalled: "fetching has stalled",
  stopped: "stopped by the maintainer",
  stopCleared: "stop cleared",
  failing: "failing",
  shapeChanged: "changed shape",
  partlyRead: "read only partly",
  unusable: "unusable answers",
  notStored: "not stored",
  recovered: "recovered",
  tooMany: "too many alerts today",
  liveWindowClamped: "live window clamped",
  rawBudget: "raw answers budget",
  publishRefused: "not published",
  notWritten: "not written",
  notPurged: "not purged",
  statusNotice: "a status composer notice",
  unmappedWording: "an event wording not mapped",
  matchNeedsAPerson: "a launch match needs a person",
  missionRefused: "mission refused",
  missionNotListed: "mission no longer listed",
  stoppedOnAnswer: "stopped on an answer other than a 200",
  noData: "no data for a launch",
};

/**
 * What the jobs did about a Launch Library 2 stall, naming the queries its
 * message names (`findStall` in src/launch-library-2/stall.ts). Its end is
 * told by the stall watch, once each has been tried again.
 */
function launchLibrary2StallDid(message: string): string {
  const late = LAUNCH_LIBRARY_2_QUERIES.map(
    (query) => launchLibrary2QueryNames[query],
  ).filter((name) => message.includes(name));
  const what =
    late.length === 0
      ? "A Launch Library 2 query is late: it has not been tried within its limit."
      : late.length === 1
        ? `${listOf(late)} is late: it has not been tried within its limit.`
        : `${listOf(late)} are late: they have not been tried within their limits.`;
  return `${what} Fetching is still switched on and the last good data is kept. The stall watch tells you once ${late.length > 1 ? "each has" : "it has"} been tried again.`;
}

/** What the jobs did about an alert, and the commands to run next. */
function nextSteps(
  kind: AlertRowKind,
  source: AlertSource,
  link: string | null = null,
  message = "",
): { did: string; next: string[] } {
  if (isSourcesFileAlert({ source, link })) {
    return kind === "recovered"
      ? { did: "The sources file is written again.", next: [] }
      : { did: SOURCES_FILE_STEPS.did, next: [...SOURCES_FILE_STEPS.next] };
  }
  if (isScheduledPublisherAlert({ source, link })) {
    return {
      did: SCHEDULED_PUBLISHER_STEPS.didForOne,
      next: [...SCHEDULED_PUBLISHER_STEPS.next],
    };
  }
  if (source === "publisher") {
    if (kind === "stalled") {
      return {
        did: "Inside the mission's live window, no publish of it has succeeded for over a minute; the status file in the bucket stands meanwhile, and the scheduled publisher keeps trying. A stall after this one within the hour, or after the day's third, is not emailed.",
        next: [
          "See the schedule's state, and each mission's last success:",
          "  pnpm exec convex run publisherSchedule:status '{}'",
          "To stop the scheduled publisher, unset PUBLISHER_SCHEDULED in the deployment's settings, or publish once by hand:",
          `  ${publishAgain(link)}`,
        ],
      };
    }
    if (kind === "statusNotice") {
      return {
        did: "The scheduled publisher went on publishing what the status composer gives; this notice is told once while it lasts.",
        next: [
          "See what the composer gives the mission now, with how each field was decided:",
          `  pnpm exec convex run statusComposer:compose '{"missionId": ${JSON.stringify(link ?? "")}}'`,
        ],
      };
    }
    return kind === "recovered"
      ? { did: "The mission's files are all published.", next: [] }
      : {
          did: `Nothing more of this mission was written in this publish; what was published before stays as it was. ${PUBLISHED_AGAIN.did}`,
          next: [
            `Once the cause is dealt with: ${PUBLISHED_AGAIN.next}`,
            `  ${publishAgain(link)}`,
          ],
        };
  }
  if (isMissionAlert({ source, kind, link })) {
    return {
      did:
        kind === "tooMany"
          ? `${MISSION_STEPS.didForOne} ${MISSION_STEPS.capped}`
          : MISSION_STEPS.didForOne,
      next: [
        "If you want to look, see what the job keeps of the mission, with every reason:",
        `  ${generatedOf(link)}`,
        "Once a cause is put right and the functions pushed, run the job again:",
        `  ${GENERATE_AGAIN}`,
      ],
    };
  }
  if (source === "generation") {
    return {
      did: "The generation job went on with every other mission, and with this one as far as it could; the job itself publishes nothing, and the alert is not raised again for the same condition.",
      next: [
        "Once data/event-names.json, or Launch Library 2's addresses, are put right, and the functions pushed, run the job again:",
        `  ${GENERATE_AGAIN}`,
      ],
    };
  }
  const { name, showStop, clearStop, stop, fetchingOff } = SOURCES[source];
  switch (kind) {
    case "blocked":
    case "rateLimited":
    case "softBlocked":
    case "stopped":
    case "stoppedOnAnswer":
      return {
        did: `Fetching from ${name} has stopped until you clear the stop. Nothing is requested from ${name} meanwhile.`,
        next: [
          "See the stop in place:",
          `  ${showStop}`,
          "Once the cause is dealt with, clear it:",
          `  ${clearStop}`,
        ],
      };
    case "stalled":
      return {
        did:
          source === "launchLibrary2"
            ? launchLibrary2StallDid(message)
            : `Nothing is being read from ${name}. Fetching is still switched on and the jobs keep running; you are told again when reading resumes.`,
        next: [
          "Read the deployment's logs in the Convex dashboard. To switch fetching off:",
          `  ${fetchingOff}`,
        ],
      };
    case "stopCleared":
      return {
        did:
          source === "celestrak"
            ? `Fetching from ${name} resumes at the job's next run, at 09:17 or 21:17 UTC, or by hand.`
            : source === "horizons"
              ? `Fetching from ${name} resumes at the job's next run, at 07:23 UTC, or by hand.`
              : `Fetching from ${name} resumes at the planner's next run.`,
        next: [],
      };
    default:
      return {
        did:
          source === "celestrak"
            ? CELESTRAK_DID
            : source === "horizons"
              ? HORIZONS_DID
              : "The last good data is kept, and fetching continues.",
        next: [`To stop fetching from ${name} yourself:`, `  ${stop}`],
      };
  }
}

/**
 * What the CelesTrak job did about a launch's answer that went in the
 * digest: there is no last good data to keep, as each launch is asked
 * about until it answers (src/celestrak/orbit-data-job.ts).
 */
const CELESTRAK_DID =
  "Fetching from CelesTrak continues. A launch CelesTrak has no data for, or whose answer did not read or read only partly, is not asked about again unless you ask for it (celestrakRecords:askAgain); one that got no answer is asked again no sooner than two hours later, at most three times in all.";

/**
 * What the Horizons job did about an answer that went in the digest: a
 * request with no answer, or tables whose header changed during the run.
 */
const HORIZONS_DID =
  "The last good positions are kept, and nothing was stored. The job's next run asks Horizons again.";

function utc(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function whenLine(alert: AlertForEmail): string {
  return alert.occurrences > 1
    ? `${utc(alert.lastRaisedAt)} (first ${utc(alert.raisedAt)}, ${String(alert.occurrences)} times)`
    : utc(alert.lastRaisedAt);
}

/**
 * The end of every email, naming the sources whose text it may quote:
 * "Text from SpaceX's answers" for SpaceX alone, as before there was a
 * second source, so SpaceX's emails are unchanged.
 */
function footer(sources: readonly AlertSource[]): string[] {
  const whose = sources
    .map((source) => SOURCES[source].possessive)
    .join(" and ");
  return [
    "",
    "Alerts not yet delivered are listed by:",
    `  ${LIST_UNDELIVERED}`,
    "",
    "--",
    `Sent by the ${PRODUCT}'s jobs. Text from ${whose} answers appears only as a short summary, cut short and limited to printable characters.`,
  ];
}

/** The bracket each subject begins with, naming the environment if known. */
function subjectTag(environment: string | null): string {
  return environment === null ? `[${PRODUCT}]` : `[${PRODUCT} ${environment}]`;
}

/** One urgent alert's email. */
export function alertEmailContent(
  alert: AlertForEmail,
  environment: string | null,
): EmailContent {
  const steps = nextSteps(alert.kind, alert.source, alert.link, alert.message);
  return {
    subject: printable(
      `${subjectTag(environment)} ${aboutOf(alert)}: ${whatHappened(alert.kind, alert.source)}`,
      150,
    ),
    text: [
      printable(alert.message, 600),
      "",
      `When: ${whenLine(alert)}`,
      `About: ${aboutOf(alert)}`,
      "",
      `What the jobs did: ${steps.did}`,
      ...(steps.next.length > 0 ? ["", "What to do next:", ...steps.next] : []),
      ...footer([alert.source]),
    ].join("\n"),
  };
}

/** A digest of alerts that are not urgent; `waiting` more are left for the next. */
export function digestEmailContent(
  alerts: readonly AlertForEmail[],
  waiting: number,
  environment: string | null,
): EmailContent {
  const kinds = [
    ...new Set(alerts.map((alert) => whatHappened(alert.kind, alert.source))),
  ];
  const count = `${String(alerts.length)} alert${alerts.length === 1 ? "" : "s"}`;
  const sources = [...new Set(alerts.map((alert) => alert.source))];
  const [only] = sources;
  const about =
    sources.length === 1 && only !== undefined
      ? SOURCES[only].answers
      : "the sources' answers";
  return {
    subject: printable(
      `${subjectTag(environment)} ${count} about ${about}: ${kinds.join(", ")}`,
      150,
    ),
    text: [
      `${count} that need no action at once, oldest first:`,
      "",
      ...alerts.flatMap((alert) => [
        `- ${aboutOf(alert)}: ${whatHappened(alert.kind, alert.source)}, ${whenLine(alert)}`,
        `  ${printable(alert.message, 600)}`,
      ]),
      ...(waiting > 0
        ? [
            "",
            `${String(waiting)} more wait for the next digest, an hour from now.`,
          ]
        : []),
      ...digestSteps(alerts, sources),
      ...footer(sources),
    ].join("\n"),
  };
}

/**
 * What a digest says was done and what to do next. A digest of the
 * sources' alerts alone says what it always did; the publisher's alerts
 * add their own lines.
 */
function digestSteps(
  alerts: readonly AlertForEmail[],
  sources: readonly AlertSource[],
): string[] {
  const fetched = sources.filter(
    (source) => source !== "publisher" && source !== "generation",
  );
  // CelesTrak's alerts are about launches that never had data, so they
  // get a line of their own; the other sources' digests read as before.
  const keptData = fetched.filter(
    (source) => source !== "celestrak" && source !== "horizons",
  );
  // The sources file's alerts are the publisher's too, but name no
  // mission: they get lines of their own.
  const sourcesFileAlerts = alerts.filter(isSourcesFileAlert);
  // So do the scheduled publisher's own, about its links.
  const scheduledPublisherAlerts = alerts.filter(isScheduledPublisherAlert);
  const missionsPublished = alerts.filter(
    (alert) =>
      alert.source === "publisher" &&
      !isSourcesFileAlert(alert) &&
      !isScheduledPublisherAlert(alert),
  );
  // A status composer notice is not a failed publish: the publisher went
  // on publishing, so it names no mission to publish again.
  const missions = [
    ...new Set(
      missionsPublished
        .filter(({ kind }) => kind !== "recovered" && kind !== "statusNotice")
        .map(({ link }) => link),
    ),
  ];
  const noticed = missionsPublished.some(({ kind }) => kind === "statusNotice");
  const publisherDid = [
    ...(missions.length > 0 ? [PUBLISHED_AGAIN.didForEach] : []),
    ...(noticed
      ? [
          `${missions.length > 0 ? "Where" : "where"} the status composer gave a notice, the publisher went on publishing what it gives; each notice is told once while it lasts.`,
        ]
      : []),
  ];
  const missionAlerts = alerts.filter(isMissionAlert);
  const generatedMissions = [...new Set(missionAlerts.map(({ link }) => link))];
  return [
    ...(keptData.length > 0
      ? [
          "",
          "What the jobs did: none of these stops fetching. The last good data is kept, and fetching continues.",
        ]
      : []),
    ...(fetched.includes("celestrak")
      ? ["", `What the CelesTrak job did: ${CELESTRAK_DID}`]
      : []),
    ...(fetched.includes("horizons")
      ? ["", `What the Horizons job did: ${HORIZONS_DID}`]
      : []),
    ...(fetched.length > 0
      ? [
          "",
          "What to do next, if you want fetching to stop:",
          ...fetched.map((source) => `  ${SOURCES[source].stop}`),
        ]
      : []),
    ...(sourcesFileAlerts.some(({ kind }) => kind !== "recovered")
      ? [
          "",
          `What the sources file's write did: ${SOURCES_FILE_STEPS.did}`,
          "",
          "What to do next:",
          ...SOURCES_FILE_STEPS.next,
        ]
      : []),
    ...(scheduledPublisherAlerts.length > 0
      ? [
          "",
          `What the scheduled publisher did: ${SCHEDULED_PUBLISHER_STEPS.did}`,
          "",
          "What to do next:",
          ...SCHEDULED_PUBLISHER_STEPS.next,
        ]
      : []),
    ...(publisherDid.length > 0
      ? [
          "",
          `What the publisher did: ${publisherDid.join(" ")}`,
          ...(missions.length > 0
            ? [
                "",
                PUBLISHED_AGAIN.nextForEach,
                ...missions.map((missionId) => `  ${publishAgain(missionId)}`),
              ]
            : []),
        ]
      : []),
    ...(alerts.some(
      (alert) => alert.source === "generation" && !isMissionAlert(alert),
    )
      ? [
          "",
          "What the generation job did: it went on with every other mission, published nothing, and raises each of these once.",
          "",
          "What to do next, once the cause is dealt with and the functions pushed: run it again.",
          `  ${GENERATE_AGAIN}`,
        ]
      : []),
    ...(generatedMissions.length > 0
      ? [
          "",
          `What the generation job did about the missions refused or no longer listed: ${MISSION_STEPS.did}${missionAlerts.some(({ kind }) => kind === "tooMany") ? ` ${MISSION_STEPS.capped}` : ""}`,
          "",
          MISSION_STEPS.next,
          ...generatedMissions.map((link) => `  ${generatedOf(link)}`),
          `  ${GENERATE_AGAIN}`,
        ]
      : []),
  ];
}

/** The notice that today's ceiling is reached. */
export function heldNoticeContent(
  nowMs: number,
  environment: string | null,
): EmailContent {
  return {
    subject: printable(
      `${subjectTag(environment)} More alerts are waiting; delivery resumes tomorrow`,
      150,
    ),
    text: [
      `This is alert email ${String(MAX_ALERT_EMAILS_PER_DAY)} of today (UTC), the most a day allows, at ${utc(nowMs)}.`,
      "",
      "More alerts are waiting in the store. Delivery resumes after 00:00 UTC, urgent alerts first.",
      "",
      "What the jobs did: nothing more. Fetching carries on as before; any stop stays in place until you clear it.",
      "",
      "What to do next: see the waiting alerts now with",
      `  ${LIST_UNDELIVERED}`,
      // It quotes no source, and keeps the form it had with SpaceX alone.
      ...footer(["spacex"]).slice(3),
    ].join("\n"),
  };
}

// ---- A send's answer ----

/** What one try to send an email gave. */
export type SendResult =
  /** Resend accepted it. */
  | { kind: "accepted"; resendId: string | null }
  /** Worth trying again: a 429, a 5xx, a 409 for a concurrent try, or no answer. */
  | { kind: "retry"; reason: string; retryAfterSeconds: number | null }
  /** Not worth trying again, such as a refused key or an invalid address. */
  | { kind: "failed"; reason: string }
  /** No request was made: the settings were removed after it was claimed. */
  | { kind: "notSent"; reason: string };

/**
 * What Resend's answer means. Only its status, the error's `name`, the
 * email's `id` and `Retry-After` are kept, each bounded; never its message.
 */
export function classifySendAnswer(
  status: number,
  retryAfter: string | null,
  body: unknown,
): SendResult {
  const field = (name: string, pattern: RegExp) => {
    const value =
      typeof body === "object" && body !== null && name in body
        ? (body as Record<string, unknown>)[name]
        : undefined;
    return typeof value === "string" && pattern.test(value) ? value : null;
  };
  if (status >= 200 && status < 300) {
    return { kind: "accepted", resendId: field("id", /^[A-Za-z0-9-]{1,64}$/) };
  }
  const errorName = field("name", /^[a-z_]{1,64}$/);
  const reason = `HTTP ${String(status)}${errorName === null ? "" : ` ${errorName}`}`;
  if (
    status === 429 ||
    status >= 500 ||
    (status === 409 && errorName === "concurrent_idempotent_requests")
  ) {
    const seconds = retryAfter?.trim() ?? "";
    return {
      kind: "retry",
      reason,
      retryAfterSeconds: /^\d{1,7}$/.test(seconds) ? Number(seconds) : null,
    };
  }
  return { kind: "failed", reason };
}

/**
 * An email's state after one try, its `attempts` counting that try. A
 * retry waits 1, 5 and then 15 minutes, or as long as a `Retry-After` asks
 * up to an hour; after `MAX_SEND_ATTEMPTS` tries the email has failed.
 */
export function afterSend(
  attempts: number,
  result: SendResult,
  nowMs: number,
):
  | { state: "sent" }
  | { state: "pending"; nextTryAt: number; attempts: number }
  | { state: "failed"; error: string } {
  switch (result.kind) {
    case "accepted":
      return { state: "sent" };
    case "notSent":
      return {
        state: "pending",
        nextTryAt: nowMs + 5 * MINUTE,
        attempts: Math.max(0, attempts - 1),
      };
    case "failed":
      return { state: "failed", error: result.reason };
    case "retry": {
      if (attempts >= MAX_SEND_ATTEMPTS) {
        return { state: "failed", error: result.reason };
      }
      const delay =
        RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1] ??
        MINUTE;
      const asked =
        result.retryAfterSeconds === null
          ? 0
          : Math.min(result.retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS);
      return {
        state: "pending",
        nextTryAt: nowMs + Math.max(delay, asked),
        attempts,
      };
    }
  }
}
