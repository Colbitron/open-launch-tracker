# Convex functions

The backend: Convex functions that fetch from every source on a schedule, store what they read, build Predicted trajectories with the flight-model library, and publish the files the site reads to Cloudflare R2 ([operations.md](../../docs/spec/operations.md), "Architecture"; [docs/published-files.md](../../docs/published-files.md)).

Every function is internal (`internalQuery`, `internalMutation`, `internalAction`), and a lint rule makes importing the public builders an error. Browsers never connect to Convex ([ADR 0001](../../docs/adr/0001-viewers-read-published-files-only.md)), and no other package imports this one.

## What runs

Each job does nothing until its switch, an environment variable on the deployment, is `on`. A change takes effect at the job's next run, with no push.

| Job | Switch | What it does |
|---|---|---|
| SpaceX fetch jobs | `SPACEX_FETCHING` | A planner every minute schedules reads of SpaceX's countdown file, mission list, mission details and vehicle tracker, faster in a live window; a watchdog every 5 minutes raises a stall |
| Launch Library 2 job | `LAUNCH_LIBRARY_2_FETCHING` | Reads upcoming and previous launches within the free tier's hourly limit, with its own stall watch |
| CelesTrak job | `CELESTRAK_FETCHING` | Twice a day, asks once for a past launch's element sets by its designator, skipping launches whose payloads are unlikely to be public |
| Horizons job | `HORIZONS_FETCHING` | Once a day, refreshes Roman's Tracked positions from NASA/JPL Horizons while its mission is Active, and the Moon's positions over it when they no longer run 14 days past its path |
| Generation job | `GENERATION_SCHEDULED` | Every 5 minutes, when its inputs changed, makes records for Upcoming SpaceX missions from what the fetch jobs stored |
| Scheduled publisher | `PUBLISHER_SCHEDULED` | Publishes every mission's files on live mode's cadence, composing each generated mission's status file from the stores |
| Sources file | `SOURCES_FILE_PUBLISHING` | Writes `sources.json` for the site's status page when a source's state changes |
| Alert emails | the three email settings | Emails the maintainer through Resend: a stop or stall at once, everything else in an hourly digest |

Run by hand only: `publisher:publishNow` (one mission), `publisher:dryRun` (builds without writing), `historyRecords:publish` (past missions from the history runner), `missionSettings:change` (keep a mission Active or end it), and `cloudflareProbe:run` (one test write and purge).

When a source answers in a shape the reader does not expect, the job keeps the last good data and alerts the maintainer ([data-sources.md](../../docs/spec/data-sources.md), "Rules for every source"). A block or rate limit stops the source until the maintainer clears it by hand; Launch Library 2 stops only at the third rate limit in a row, and asks again at the next eligible planner run before then.

## Run it locally without an account

From this folder:

```sh
pnpm dev
```

This starts a local Convex backend at `http://127.0.0.1:3210` with no account (`CONVEX_AGENT_MODE=anonymous`), pushes the functions and regenerates `convex/_generated/` as files change. The first run downloads the backend binary. If the CLI ever asks a question or offers cloud projects, stop with Ctrl-C and open an issue. Then, from another terminal:

```sh
pnpm exec convex run missionClock:seconds '{"instantMs": 1794610218500, "tZeroMs": 1794610056000}'   # 162.5
```

A local deployment fetches nothing until a switch is set. To try the SpaceX jobs, point `SPACEX_BASE_URL` at a server on `127.0.0.1` serving [data/snapshots/spacex/starship-flight-15](../../data/snapshots/spacex/starship-flight-15) at SpaceX's paths, never at SpaceX itself.

## Test

| Command | What it runs |
|---|---|
| `pnpm test` | Unit tests and handler sequences on an in-memory stand-in for Convex; part of `pnpm check` |
| `pnpm test:real-backend` | The handler sequences, the publisher and the scheduled jobs on Convex's local backend, against stand-ins for every source, Resend, R2 and Cloudflare on the loopback address; about two and a half minutes, not part of `pnpm check`. Needs the backend binary from a first `pnpm dev`; uses no account and leaves nothing behind. `-t "the publisher"` runs one group |
| `pnpm typecheck` | The functions, `src/`, the tests and the scripts |
| `pnpm codegen` | Regenerates `convex/_generated/` once. Commit it with the change that caused it; `pnpm check` type-checks against the committed copy |

## Layout

| Path | What it holds |
|---|---|
| `convex/` | The functions. A file's name is part of each function's path (`publisher:publishNow`), so files are camelCase. `schema.ts` is the tables; `crons.ts` the schedule |
| `convex/fetchAnswer.ts`, `alertEmail.ts`, `cloudflareTarget.ts` | The only places a source, Resend, and R2 with Cloudflare's purge API are requested |
| `src/` | Plain TypeScript the functions import: the source readers (`spacex/`, `launch-library-2/`, `celestrak/`), live timing, launch matching, the generation job's and the status composer's rules, the publisher's decisions, the R2 client's signing. Its `tsconfig.json` has no DOM or Node types, so a stray `fetch` fails to type-check |
| `scripts/` | `import-history.ts`, which imports the history runner's records; `compose-status.ts`, which runs the generation and status rules over tables exported from a deployment, to debug the live pipeline offline |
| `test/`, `test/real-backend/` | The tests above |

## Deployments

The Convex project has two cloud deployments: production, and development, which serves staging work. Production has every switch on; development has them all unset and is switched on by hand only briefly, to prove a change. The staging site reads production's published files ([operations.md](../../docs/spec/operations.md), "Environments and deploys").

**Pushing.** From this folder, once `pnpm check` passes, with the deployment's deploy key in `CONVEX_DEPLOY_KEY`: `pnpm exec convex dev --once`. Without a key the CLI uses the deployment `.env.local` names, which `pnpm dev` sets to the local backend. A production deploy needs the maintainer's explicit approval. Convex refuses a push whose schema rejects a stored document, so check a narrowed field against the deployment's tables first. A push brings `crons.ts`, whose jobs return at once while their switches are unset.

**Settings.** Secrets are entered by the maintainer in the Convex dashboard and never committed ([operations.md](../../docs/spec/operations.md), "Secrets").

| Setting | Value |
|---|---|
| `SPACEX_BASE_URL` | `https://content.spacex.com`; `http` only for a loopback stand-in. No default |
| `SPACEX_SCHEDULED_FILES` | Which SpaceX files to schedule, from `countdown`, `missionList`, `missionDetail`, `vehicleTracker`; production uses the first three |
| `PROJECT_URL` | Optional: the project's address, added to the User-Agent |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | The bucket and an R2 API token with "Object Read & Write" on that bucket only |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_PURGE_TOKEN` | The zone of the bucket's custom domain, and an account-owned token with `Cache Purge` |
| `PUBLISHED_FILES_ORIGIN` | Where viewers read the files, such as `https://data.openlaunchtracker.org` |
| `SITE_ORIGINS` | 1 to 5 comma-separated origins of the sites that read the files. Cloudflare keeps a cached copy for each `Origin` a request sends, so every purge names each site's origin as well as none |
| `ALERT_EMAIL_TO`, `ALERT_EMAIL_FROM`, `RESEND_API_KEY` | Alert email; unset, alerts are only stored |
| `ALERT_EMAIL_ENVIRONMENT` | `staging` or `production`, put in each alert's subject |

Without all eight R2 and Cloudflare settings nothing is written. `*_BASE_URL` for the other sources, `R2_ENDPOINT` and `CLOUDFLARE_API_BASE_URL` exist for tests and accept only loopback addresses.

**A data host** is an R2 bucket with a custom domain on the project's zone (minimum TLS 1.2); a CORS policy allowing any origin, `GET` and `HEAD`, exposing `Date` and `Age`, max age 3600; and a cache rule on that hostname: eligible for cache, edge TTL from the origin's `Cache-Control`, browser TTL respecting the origin. `cloudflareProbe:run` proves the signing, the R2 keys and the purge token together.

## Operating it

```sh
pnpm exec convex run alerts:undelivered '{}'                       # what is on, and the alerts nobody has seen
pnpm exec convex run alerts:markAllDelivered '{"raisedBefore": <ms>}'
pnpm exec convex run sourceStops:current '{"source": "spacex"}'    # spacex, launchLibrary2, celestrak, horizons
pnpm exec convex run sourceStops:clear '{"source": "spacex"}'
pnpm exec convex run publisher:publishNow '{"missionId": "roman"}'
pnpm exec convex run publisherSchedule:status '{}'
pnpm exec convex run missionSettings:change '{"missionId": "roman", "lifecycle": "end", "endsAt": "…", "decided": {…}}'
pnpm import-history -- <the history runner's output folder>        # then historyRecords:publish '{"batch": 20}'
```

A new deployment's table of mission settings is seeded once with `missionSettings:seedFromFile '{}'`. Scheduled fetching from SpaceX follows the conditions in [data-sources.md](../../docs/spec/data-sources.md); switch a source on only once alert email works on that deployment. The deployment's team must stay on Convex's free plan ([operations.md](../../docs/spec/operations.md), "Costs").

## Where to read next

- [docs/spec/operations.md](../../docs/spec/operations.md): architecture, environments, alerts.
- [docs/spec/data-sources.md](../../docs/spec/data-sources.md) and [live-mode.md](../../docs/spec/live-mode.md): what each source is read for, and the cadence.
- [docs/published-files.md](../../docs/published-files.md): what the publisher writes.
