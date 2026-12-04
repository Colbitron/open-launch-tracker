# Operations

## Architecture

- **Convex** runs the scheduled jobs, fetches from every source, stores everything, computes Predicted trajectories with the flight model, and publishes files.
- **Cloudflare** serves the static site and the published data files. The frequently changing status file is stored in R2 and served through a custom domain from Cloudflare's cache.
- **Browsers** read published files only. They never connect to Convex.
- **Resend** emails alerts to the maintainer, on its free plan; see "Alerts" below.

See [ADR 0001](../adr/0001-viewers-read-published-files-only.md) and [ADR 0008](../adr/0008-convex-as-the-backend.md). Convex is kept ready for accounts later; nothing in the MVP signs anyone in.

Status file details that matter:

- Give it a short cache lifetime with `max-age`, plus `stale-while-revalidate`. Avoid `s-maxage`, which disables the latter.
- Add a cache rule making the path eligible for caching; Cloudflare does not cache JSON by default.
- Browsers request the same address every time. A cache-busting query string turns every request into a miss.
- Leave Cloudflare's "Workers Caching" feature off; it bills cached requests.
- The edge keeps each file for the `max-age` it is sent with, and keeps a separate copy for each `Origin` a request sends. A purge clears only the copy for the `Origin` it names, so the publisher's purge names each site's origin (`SITE_ORIGINS`) as well as none. A 404 is not cached. The viewer's browser is a second cache, which a purge does not reach.
- Cloudflare's Free plan is enough for all of this. A paid plan needs the maintainer's approval.

## Repository

One repository, all TypeScript:

- the SvelteKit site;
- the Convex functions;
- the flight-model library, with no dependency on the 3D engine or on Convex;
- a data folder holding vehicle profiles, the event-name mapping, launch and landing sites, typical droneship positions, the table of known orbits, the settings file, which the site's own build applies until it stops publishing (the lifecycle overrides live in Convex; see "What is followed" in [product.md](product.md)), and hand corrections such as Flight 15's booster divert.

Folders: `packages/site` (the SvelteKit site), `packages/convex` (the Convex functions), `packages/flight-model` (the flight-model library) and `data`.

Licenses are GPL-3.0-only for code and CC BY 4.0 for data we produce; see [ADR 0003](../adr/0003-gpl-3-code-cc-by-data.md).

## Checks

- Every change passes type-checking, linting and automated tests before merging.
- Checks run through one command, `pnpm check`, locally before every push. GitHub Actions also runs it on every pull request and push to main.
- Keep tests few and purposeful. Tests written to steer early work are marked temporary and removed at each milestone. The permanent tests are the flight model's acceptance bar; see [flight-model.md](flight-model.md).
- Work lands as small changes, each reviewed by a different model from the one that wrote it.

## Environments and deploys

- Two environments: an unlisted staging site and the public production site. They are the development and production deployments of one Convex project, not two projects; staging work uses a deploy key for the development deployment.
- The staging site is served at an address that is not published and is marked not to be indexed. It is not access-controlled: anyone with the address can open it.
- Staging is where live mode is proven on real launches.
- The staging site's configuration is in `packages/site/wrangler.jsonc`, and the site is deployed at `staging.openlaunchtracker.org`. Staging may be deployed without asking while a deploy costs nothing, as it does on the Workers free plan; anything that would cost money goes to the maintainer first.
- Merged `main` may be pushed to the Convex functions of the development deployment without asking each time, while three things hold: the change has passed review and a second review; the push switches nothing new on; and nothing new runs on a schedule. A new scheduled job, or switching on something new, needs the maintainer's approval first. This covers pushes to the development deployment only, not the staging site's deploys, above, nor production.
- Production is deployed only when the maintainer says so. It is at `www.openlaunchtracker.org`, with its data at `data.openlaunchtracker.org`.
- Development goes quiet once production runs: development's scheduled jobs are switched off, and switched on by hand only for a short while to prove a Convex change. The staging site reads production's published files, at `https://data.openlaunchtracker.org/v1/`, with Earth's levels 4 to 6 from the same host, so site changes are still tried against real data, at no cost. Production's `SITE_ORIGINS` names the staging site too, so that its purges clear the copies staging's pages read. The Moon's tiles are in the production bucket for when the site loads them.

## Costs

Stay on free tiers. The domain is the one accepted cost. Anything else that would cost money, including a design that only becomes paid at scale, goes to the maintainer for approval before it is built.

Where each free plan binds:

- **Convex:** the deployment's team must stay on the free plan, which never bills; a deployment that stays over its limits may return errors instead. The tightest limits are database I/O (1 GB a month) and function calls (1,000,000 a month), so the scheduled jobs read only rows they can change and write only when a result changed. Check the dashboard's usage after switching anything on.
- **Cloudflare:** the site is static assets on the Workers free plan, with no Worker code, so requests cost nothing; R2 and single-file purges stay within the free allowance. "Workers Caching" stays off.
- **Resend:** one account on the free plan for both deployments, with a daily ceiling of alert emails for each.
- **PostHog:** the free plan's 1 million events a month, opt-in only, with no card on file.

## Secrets

Secrets live in Convex's environment settings and are entered by the maintainer. The Space-Track login is personal to the maintainer and is never shared, committed, or placed in browser code. So is the Resend API key that sends alerts, and the maintainer's address it sends them to.

## Alerts

With nobody at a console, the pipeline alerts the maintainer when a source fails, blocks us, or changes shape, and when an event description cannot be mapped. The same state is shown publicly; see "Source state" in [live-mode.md](live-mode.md).

Alerts reach the maintainer by email through Resend's free plan, sent from `Open Launch Tracker <alerts@openlaunchtracker.org>`, an address on the project's domain, which is verified with Resend: a stop or a stall within minutes, everything else in at most one digest an hour, and a ceiling of emails a day for each deployment, the development and production deployments together inside the free allowance of the one Resend account they share. Each deployment names its environment in the alert subjects (`ALERT_EMAIL_ENVIRONMENT`, `staging` on the development deployment and `production` on production), so that a subject begins, for example, `[Open Launch Tracker staging]`. See [ADR 0006](../adr/0006-alerts-reach-the-maintainer-by-email-through-resend.md), and the [Convex package's README](../../packages/convex/README.md) for the settings.

## Maintainer steps

- Register the Space-Track account and enter its login as a Convex secret.
- Ask SpaceX for permission to read its webcast, after the MVP.
- Switch on GitHub's private vulnerability reporting in the public repository (Settings → Security), which [SECURITY.md](../../SECURITY.md) relies on.

Done, and needed again for any new deployment: Cloudflare's free "Always Use HTTPS" for the `openlaunchtracker.org` zone, so that plain `http://` is redirected and the site's `Strict-Transport-Security` header applies from the first visit; Cloudflare Web Analytics disabled for the zone's hostnames, since its automatic setup injects a beacon into every page; the Cloudflare account with R2, a bucket for each environment (the staging bucket and the production bucket) on a custom domain of the zone (`staging-data.openlaunchtracker.org` and `data.openlaunchtracker.org`) with its CORS policy and a cache rule for its hostname, an account-owned cache purge token, and the R2 client's eight settings on the deployment (the [Convex package's README](../../packages/convex/README.md), "Deployments"); the domain, `openlaunchtracker.org`, bought through Cloudflare Registrar, so it is a zone on the Cloudflare account, which caching the status file from R2 needs; and the Resend account, with `openlaunchtracker.org` verified, an API key with Sending access only, the maintainer's address and the sender entered as Convex settings on each deployment, followed by a test send.

