import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Plans the SpaceX reads. It plans nothing, records only that it ran, and
// says why in its result, while fetching is off (SPACEX_FETCHING) or the
// source is stopped. The reads in
// the last three seconds before T-zero are scheduled ahead by this planner,
// not by a faster cron job.
crons.interval(
  "plan SpaceX reads",
  { minutes: 1 },
  internal.spacexSchedule.plan,
  {},
);

// Alerts the maintainer if the planner stops completing runs, or no file is
// tried, while fetching is on.
crons.interval(
  "watch the SpaceX planner",
  { minutes: 5 },
  internal.spacexSchedule.watch,
  {},
);

// Plans the Launch Library 2 reads: each query twice a day between missions and twice an
// hour inside a live window, never more than the hourly limit allows. It does nothing,
// touching nothing, while fetching is off (LAUNCH_LIBRARY_2_FETCHING), and nothing while
// the source is stopped.
crons.interval(
  "plan Launch Library 2 reads",
  { minutes: 5 },
  internal.launchLibrary2Schedule.plan,
  {},
);

// Tells the maintainer, once per stall, when a Launch Library 2 query has gone
// untried for 13 hours between missions or 45 minutes inside a live window
// while fetching is on. It does nothing, touching nothing, while fetching is
// off (LAUNCH_LIBRARY_2_FETCHING).
crons.interval(
  "watch Launch Library 2 reads",
  { minutes: 5 },
  internal.launchLibrary2Schedule.watch,
  {},
);

// Runs the CelesTrak job twice a day, at 09:17 and 21:17 UTC, clear of 00:00
// to 06:00 UTC. Each run makes at most one request to CelesTrak, and does
// nothing, touching nothing, while fetching is off (CELESTRAK_FETCHING); run
// by hand it does the same.
crons.cron(
  "ask CelesTrak for orbit data",
  "17 9,21 * * *",
  internal.celestrak.fetchOrbitData,
  {},
);

// Runs the CelesTrak in-flight upgrade every 15 minutes: for a Starship
// past its planned deployment and less than 48 hours after T-zero, at most
// one request a run, the supplemental index at most every 2 hours 10
// minutes for a mission, then its file; nothing while fetching is off
// (CELESTRAK_FETCHING) or no such flight is stored from Launch Library 2.
crons.interval(
  "ask CelesTrak for a flying Starship's post-deployment figures",
  { minutes: 15 },
  internal.celestrak.fetchPostDeployment,
  {},
);

// Runs the Horizons job once a day at 07:23 UTC, a minute off the hour and
// clear of 00:00 to 06:00 UTC. Each run makes at most 5 requests to
// Horizons, the fifth for the Moon, 1 when nothing changed, asks nothing while Roman is not Active,
// and does nothing, touching nothing, while fetching is off
// (HORIZONS_FETCHING); run by hand it does the same.
crons.cron(
  "refresh Roman's Tracked positions from Horizons",
  "23 7 * * *",
  internal.horizons.refreshTrackedPositions,
  {},
);

// Runs the generation job only when an input it reads was stored with new
// content, at most once in 2 hours, or when a T-zero has come, and at least
// every 6 hours (src/generation/trigger.ts). It reads nothing and runs
// nothing unless GENERATION_SCHEDULED is "on".
crons.interval(
  "run the generation job when its inputs change",
  { minutes: 5 },
  internal.generation.tick,
  {},
);

// Emails alerts to the maintainer through Resend, when email delivery is set up:
// urgent ones at the next run, the rest in at most one digest an hour.
// It does nothing, and says so, while a setting is missing.
crons.interval(
  "email alerts to the maintainer",
  { minutes: 5 },
  internal.alertEmail.tick,
  {},
);

// The scheduled publisher's slow path and its stall watch: checks the
// missions due outside their live windows, and starts the chain of links
// that publishes every 5 seconds inside one. It does nothing, and says so,
// while PUBLISHER_SCHEDULED is not "on" or an R2 setting is missing.
crons.interval(
  "publish missions on a schedule",
  { minutes: 30 },
  internal.publisherSchedule.tick,
  {},
);

export default crons;
