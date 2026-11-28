# Operations

## Architecture

- **Convex** runs the scheduled jobs, fetches from every source, stores everything, computes Predicted trajectories with the flight model, and publishes files.
- **Cloudflare** serves the static site and the published data files. The frequently changing status file is stored in R2 and served through a custom domain from Cloudflare's cache.
- **Browsers** read published files only. They never connect to Convex.
- **Resend** emails alerts to the maintainer, on its free plan; see "Alerts" below.

See [ADR 0001](../adr/0001-viewers-read-published-files-only.md). Convex is kept ready for accounts later; nothing in the MVP signs anyone in.

Status file details that matter:

- Give it a short cache lifetime with `max-age`, plus `stale-while-revalidate`. Avoid `s-maxage`, which disables the latter.
- Add a cache rule making the path eligible for caching; Cloudflare does not cache JSON by default.
- Browsers request the same address every time. A cache-busting query string turns every request into a miss.
- Leave Cloudflare's "Workers Caching" feature off; it bills cached requests.
- The cache lifetime was measured at the start of publishing to staging, on 2026-11-17, at one Cloudflare data center (the [Convex package's README](../../packages/convex/README.md), "The cache measurement"). On the Free plan, under the data host's cache rule, the edge kept a file for the `max-age` it was sent with, at the two measured, 2 seconds for the status file and a year for a trajectory file, and viewers receive `Cache-Control` as sent, with no `Expires`. Cloudflare's documentation read on 2026-11-14 had led the project to expect the Free plan's two-hour minimum instead, and so to rely on clearing the cached file on each write; the lifetime alone in fact keeps the status file within a few seconds of the bucket. Purging a single file by address works on the Free plan, but the edge keeps a copy of a file for each `Origin` a client sends, and a purge clears only the copy for the `Origin` it names, or for none if it names none. The site's page reads the data host from another origin, so its copy is cleared only by a purge that also names the site's `Origin`, which was measured to clear it at once. So the publisher's purge names each site's `Origin`, from the setting `SITE_ORIGINS` (the Convex package's README, "Writing published files to R2"); that purge, its requests sent at once, was run against the edge on 2026-11-17 and cleared both copies by the first request after each of two writes. Without it, a page asking every 5 seconds would get a status file one poll later than a purge gives it, at a data center where it is the only viewer, and the mission file and the mission list, sent with 60 seconds, would arrive up to 60 seconds late, which is inferred from the year-long lifetime measured, not measured at 60 seconds. A 404 is not cached. The viewer's browser is a second cache, which a purge does not reach; at the status file's lifetime and a 5-second poll it never answered. A paid plan needs the maintainer's approval.

## Repository

One repository, all TypeScript:

- the SvelteKit site;
- the Convex functions;
- the flight-model library, with no dependency on the 3D engine or on Convex;
- a data folder holding vehicle profiles, the event-name mapping, launch and landing sites, typical droneship positions, the table of known orbits, the settings file, which the site's own build applies until it stops publishing (the lifecycle overrides live in Convex; see "What is followed" in [product.md](product.md)), and hand corrections such as Flight 15's booster divert.

Folders: `packages/site` (the SvelteKit site), `packages/convex` (the Convex functions), `packages/flight-model` (the flight-model library) and `data`.

The repository was published at milestone 9 as a fresh public repository, `open-launch-tracker`, made from one commit. Licenses are GPL-3.0-only for code and CC BY 4.0 for data we produce; see [ADR 0003](../adr/0003-gpl-3-code-cc-by-data.md).

## Checks

- Every change passes type-checking, linting and automated tests before merging.
- Checks run locally through one command, `pnpm check`. There is no cloud CI.
- Keep tests few and purposeful. Tests written to steer early work are marked temporary and removed at each milestone. The permanent tests are the flight model's acceptance bar; see [flight-model.md](flight-model.md).
- Work lands as small changes, each reviewed by a different model from the one that wrote it.

## Environments and deploys

- Two environments: an unlisted staging site and the public production site. They are the development and production deployments of one Convex project, not two projects; staging work uses a deploy key for the development deployment.
- The staging site is served at an address that is not published and is marked not to be indexed. It is not access-controlled: anyone with the address can open it.
- Staging is where live mode is proven on real launches.
- The staging site's configuration is in `packages/site/wrangler.jsonc` (the [site's README](../../packages/site/README.md)), and the site is deployed at `staging.openlaunchtracker.org`. Staging may be deployed without asking while a deploy costs nothing, as it does on the Workers free plan; anything that would cost money goes to the maintainer first.
- Merged `main` may be pushed to the Convex functions of the development deployment without asking each time, while three things hold: the change has passed review and a second review; the push switches nothing new on; and nothing new runs on a schedule. A new scheduled job, or switching on something new, needs the maintainer's approval first (the [Convex package's README](../../packages/convex/README.md), "Deployments"). This covers pushes to the development deployment only, not the staging site's deploys, above, nor production.
- Production is deployed only when the maintainer says so. It was first deployed on 2026-11-26, at `www.openlaunchtracker.org`, with its data at `data.openlaunchtracker.org`.
- Development goes quiet once production runs: development's scheduled jobs are switched off, and switched on by hand only for a short while to prove a Convex change. The staging site reads production's published files, at `https://data.openlaunchtracker.org/v1/`, with Earth's levels 4 to 6 from the same host, so site changes are still tried against real data, at no cost. Production's `SITE_ORIGINS` names the staging site too, so that its purges clear the copies staging's pages read. The Moon's tiles are in the production bucket for when the site loads them. The staging data host, `staging-data.openlaunchtracker.org`, kept the files development last published there, and no build reads it.

## Costs

Stay on free tiers. The domain is the one accepted cost. Anything else that would cost money, including a design that only becomes paid at scale, goes to the maintainer for approval before it is built.

## Secrets

Secrets live in Convex's environment settings and are entered by the maintainer. The Space-Track login is personal to the maintainer and is never shared, committed, or placed in browser code. So is the Resend API key that sends alerts, and the maintainer's address it sends them to.

## Alerts

With nobody at a console, the pipeline alerts the maintainer when a source fails, blocks us, or changes shape, and when an event description cannot be mapped. The same state is shown publicly; see "Source state" in [live-mode.md](live-mode.md).

Alerts reach the maintainer by email through Resend's free plan, sent from `Open Launch Tracker <alerts@openlaunchtracker.org>`, an address on the project's domain, which is verified with Resend: a stop or a stall within minutes, everything else in at most one digest an hour, and a ceiling of emails a day for each deployment, the development and production deployments together inside the free allowance of the one Resend account they share. Each deployment names its environment in the alert subjects (`ALERT_EMAIL_ENVIRONMENT`, `staging` on the development deployment and `production` on production), so that a subject begins, for example, `[Open Launch Tracker staging]`. A failure drill on the development deployment, on 2026-11-17, stopped the SpaceX source by hand: its alert was emailed 3 minutes later, no request was made while it was stopped, and clearing it raised and emailed `stopCleared` and reading resumed. A shape change was not drilled on the cloud; the tests on Convex's local backend cover it. See [ADR 0006](../adr/0006-alerts-reach-the-maintainer-by-email-through-resend.md), and the Convex package's README for the rules and settings.

## Maintainer steps

- Register the Space-Track account and enter its login as a Convex secret.
- Send the courtesy note to CelesTrak's maintainer; see [data-sources.md](data-sources.md), "CelesTrak".
- Ask SpaceX for permission to read its webcast, after the MVP.
- Switch on GitHub's private vulnerability reporting in the public repository (Settings → Security), which [SECURITY.md](../../SECURITY.md) relies on.

Done, and needed again for any new deployment: Cloudflare's free "Always Use HTTPS" for the `openlaunchtracker.org` zone, so that plain `http://` is redirected and the site's `Strict-Transport-Security` header applies from the first visit; Cloudflare Web Analytics disabled for the zone's hostnames, since its automatic setup injects a beacon into every page; the Cloudflare account with R2, a bucket for each environment (the staging bucket and the production bucket) on a custom domain of the zone (`staging-data.openlaunchtracker.org` and `data.openlaunchtracker.org`) with its CORS policy and a cache rule for its hostname, an account-owned cache purge token, and the R2 client's eight settings on the deployment (among them `R2_BUCKET`, `PUBLISHED_FILES_ORIGIN` and `SITE_ORIGINS`; the [Convex package's README](../../packages/convex/README.md), "Writing published files to R2"); the domain, `openlaunchtracker.org`, bought through Cloudflare Registrar, so it is a zone on the Cloudflare account, which caching the status file from R2 needs; and the Resend account, with `openlaunchtracker.org` verified, an API key with Sending access only, the maintainer's address and the sender entered as Convex settings on each deployment, followed by a test send.

