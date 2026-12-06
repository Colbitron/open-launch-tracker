# Site

The SvelteKit site ([site.md](../../docs/spec/site.md), [ADR 0002](../../docs/adr/0002-sveltekit-for-the-site.md)). It builds to static files: every page is prerendered, and the build fails if one cannot be, since Cloudflare serves the site as static files and browsers never talk to a server of ours ([ADR 0001](../../docs/adr/0001-viewers-read-published-files-only.md)).

Its pages are the home page, which leads with the next launch and loads the 3D view only when asked; the mission page, which holds the 3D view and shows one mission live, in replay or in preview; the Missions page; and the text pages: About, the FAQ, Credits, Privacy and Status.

## Run it

From the repository root:

```sh
pnpm --filter @open-launch-tracker/site dev         # dev server, at http://localhost:5173
pnpm --filter @open-launch-tracker/site build       # static files, in packages/site/build
pnpm --filter @open-launch-tracker/site preview     # serves the last build locally
pnpm --filter @open-launch-tracker/site typecheck   # svelte-check, failing on any warning
pnpm --filter @open-launch-tracker/site test        # Vitest
pnpm --filter @open-launch-tracker/site history -- … # past SpaceX missions to generated records
pnpm --filter @open-launch-tracker/site models      # the vehicles' 3D models, into static/models
pnpm --filter @open-launch-tracker/site tracked-positions -- … # a mission's file of Tracked positions
pnpm --filter @open-launch-tracker/site body-positions -- …    # the Moon's positions over each mission, from Horizons
```

`pnpm check` runs `typecheck`, `test` and `build`. Code that runs in Node (the build plugins, the history runner, the model and position scripts) has its own `tsconfig.node.json`; the browser code sees none of Node's types. Each script prints its usage, or has it at the top of its file.

## Layout

| Path | What it holds |
|---|---|
| `src/routes/` | The home page (`+page.svelte`), `missions/`, `(globe)/mission/` (the mission page) and `(text)/` (the text pages). `+layout.svelte` holds what every page shares: the styles, the translator and the viewer's settings |
| `src/lib/mission-page/` | Loading a mission's published files (`mission-loader.svelte.ts`), refreshing them in its live window, the server's time, and the notes and source states above a mission |
| `src/lib/mission/` | Showing a mission: the text view, the timeline and the vehicles' positions, used by any route |
| `src/lib/replay/` | The replay controls, the timeline and the clock that runs live, in replay or in preview |
| `src/lib/3d-view/` | The CesiumJS view: drawing trajectories, vehicle models, view centers, Earth and Moon imagery |
| `src/lib/published/` | Where the published files are, and the only code that builds their addresses |
| `src/lib/home/`, `missions-page/`, `status-page/`, `site/` | The other pages, and the header, footer and text-page pieces |
| `src/lib/analytics/` | Opt-in analytics (below) |
| `src/lib/messages/en.json` | Every word the interface shows. Components hold no text of their own |
| `src/app.css` | The visual identity's tokens: colors with their contrast ratios, type sizes, spacing |
| `static/` | The 3D models ([vehicle-models.md](vehicle-models.md)), the imagery's levels 0 to 3 and each set's license note (`static/imagery/*/README.md`), the font, icons |
| `*.ts` at the top | Vite plugins and Node scripts: `published-files.ts` (publishes the data folder's missions into a build), `cesium-assets.ts`, `staging-marker.ts` (marks and checks staging and production builds), `third-party-notices.ts`, `history-runner.ts` |

Import anything in `src/lib` through the `#lib` alias with the built extension, such as `#lib/i18n.js` for `src/lib/i18n.ts`. SvelteKit's configuration is in `vite.config.ts`; there is no `svelte.config.js`. The build-time settings are declared in `src/env.ts`, and `.env.example` lists them.

## Where the published files are

`PUBLISHED_FILES_ADDRESS`, fixed at build time, says where the site reads the published files: unset (or `/published/`) means `/published/v1/` on the site's own origin; `https://data.openlaunchtracker.org/` means `https://data.openlaunchtracker.org/v1/`. `http` is accepted only for `localhost`, `127.0.0.1` and `[::1]`.

The dev server and the plain build publish the missions in `data/missions/` themselves, into `/published/v1/` (`published-files.ts`, through the flight-model library's `publishMission`). The staging and production builds carry no published area and read the production data host, which Convex's publisher writes. The layout, and what a host of the files must do, are in [docs/published-files.md](../../docs/published-files.md).

## Analytics

Opt-in only, through PostHog's US Cloud ([site.md](../../docs/spec/site.md), "Analytics and privacy"), in `src/lib/analytics/`.

- **Settings:** `POSTHOG_KEY` (a project API key, `phc_…`, public by design), `POSTHOG_HOST`, `POSTHOG_ENVIRONMENT` (`staging` or `production`) and `SITE_ORIGIN`. They are written once, in `package.json`'s `build:staging` and `build:production`. **A fork serving its own copy should remove or replace `POSTHOG_KEY` there.** Without a key or an origin, as in `dev` and the plain build, there are no analytics, and the privacy page says nothing is collected.
- **Only on the site's own address:** analytics start only on a page served from the build's `SITE_ORIGIN`, so a copy served anywhere else collects nothing.
- **Nothing before an answer:** PostHog's code is a chunk of its own, loaded only after the visitor allows analytics, or on a later visit whose stored answer is `on` (`open-launch-tracker:analytics` in local storage).
- **What is sent:** page views, `mission opened` with the mission id, and `replay control used` with the control's name, the first time each control is used per mission; no autocapture, session recording, feature flags or person profiles. The PostHog project discards client IP data.
- **Switching off** on the privacy page opts out, resets PostHog's ids and removes every `ph_…` item from the browser.

## Deploying

The staging site (`staging.openlaunchtracker.org`, unlisted and not indexed) and the production site (`www.openlaunchtracker.org`) are Cloudflare Workers projects with static assets only, configured in `wrangler.jsonc`.

```sh
pnpm --filter @open-launch-tracker/site run deploy:staging
CONFIRM_PRODUCTION_DEPLOY=yes pnpm --filter @open-launch-tracker/site run deploy:production  # with the maintainer's approval only
```

- Each deploy makes its build and checks it (`node staging-marker.ts`) before Wrangler uploads anything. The staging build carries `X-Robots-Tag` and a disallowing `robots.txt`; the production check fails on any staging mark, and the production build adds a sitemap of the fixed pages.
- Every build's `_headers` sets the security headers and the imagery's cache lifetime.
- Wrangler is not a dependency: the scripts run a pinned `pnpm dlx wrangler@…`. A dry run: add `--dry-run` to the `wrangler deploy` command.
- Staging may be deployed while a deploy costs nothing; production only when the maintainer says so ([operations.md](../../docs/spec/operations.md), "Environments and deploys"). `openlaunchtracker.org` redirects to `www` by a Cloudflare Redirect Rule, outside the repository.
- Earth's sharper imagery (levels 4 to 6) and the Moon's tiles are served from the data host, not the build; each set's note under `static/imagery/` says where it lives and how it was cut.

## Generating past missions

The history runner (`history-runner.ts`, run with `history`) turns saved SpaceX mission details and Launch Library 2 launches into generated mission records and a report. Its inputs are saved outside the repository, and it refuses to write inside it. The deployed site gets past missions from Convex: the output is imported with the Convex package's `import-history` and published as Ended. To see them in a local build, set `GENERATED_MISSIONS_FOLDER` to the output folder's absolute path.

## Translation

English is the only language so far. `interfaceLanguage()` in `src/lib/i18n.ts` decides a page's language, through i18next. A second language needs a message file beside `en.json` with the same keys, an entry in `resources` in `src/lib/i18n.ts`, and a way to choose each page's language, such as a prefix in the address with every page prerendered once per language.

## Where to read next

- [docs/spec/site.md](../../docs/spec/site.md), [3d-view.md](../../docs/spec/3d-view.md) and [live-mode.md](../../docs/spec/live-mode.md): what the pages, the 3D view and live mode must do.
- [vehicle-models.md](vehicle-models.md): the 3D models and their sources.
- [docs/published-files.md](../../docs/published-files.md): what the site reads.
