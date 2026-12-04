# Open Launch Tracker

A free, open-source site showing where launch vehicles and spacecraft are, live and in replay. It is at [www.openlaunchtracker.org](https://www.openlaunchtracker.org).

The project is not affiliated with or endorsed by SpaceX, NASA or any other organization whose missions or data it shows.

## Run the site

You need Git and Node 24 (`.nvmrc` names it). pnpm's version is pinned by the `packageManager` field in `package.json`, and Corepack, which comes with Node 24, fetches that version for you.

```sh
git clone https://github.com/Colbitron/open-launch-tracker.git
cd open-launch-tracker
corepack enable
pnpm install
pnpm --filter @open-launch-tracker/site dev
```

The dev server is at http://localhost:5173. It needs no account, key or Convex deployment: it publishes the hand-written missions in `data/missions/` itself, on the site's own origin, so you see the home page listing those missions, each with its globe and replay, and the text pages. The live site's other missions, generated from SpaceX's and Launch Library 2's data, come from the files the Convex backend publishes, which the dev server does not read.

To try the built static files instead, with the same missions, at http://localhost:4173:

```sh
pnpm --filter @open-launch-tracker/site build
pnpm --filter @open-launch-tracker/site preview
```

The site package's [README](packages/site/README.md) has its other commands, and how the staging and production sites are built and deployed.

## Check a change

```sh
pnpm check
```

`pnpm check` runs the formatting check, linting, type-checking, tests and production builds for the whole workspace, and fails if any of them fails. It takes about 10 minutes or more on an ordinary laptop. Run it before every push. GitHub Actions also runs it on every pull request and push to main. `pnpm format` fixes formatting.

## Layout

| Folder | What it holds |
|---|---|
| `packages/convex` | The Convex functions, which fetch from every source, store everything, compute Predicted trajectories with the flight model and publish files ([README](packages/convex/README.md)) |
| `packages/flight-model` | The flight-model library, which turns a mission's plan into Predicted trajectories ([README](packages/flight-model/README.md)) |
| `packages/site` | The SvelteKit site, which builds to static files ([README](packages/site/README.md)) |
| `data` | Hand-written data the project runs on, and raw third-party snapshots ([README](data/README.md)) |
| `docs` | The spec ([docs/spec](docs/spec/README.md)), the decision records ([docs/adr](docs/adr)) and the format of the published files ([docs/published-files.md](docs/published-files.md)) |

Each package under `packages/` has the scripts `pnpm check` runs by name, where it needs them: `typecheck`, `test`, `build` and `generate`. The words the project uses are defined in [GLOSSARY.md](GLOSSARY.md).

## Licenses

Copyright (C) 2026 Colby Hill.

Most of this project's code and text was written by AI coding assistants (Anthropic's Claude) under the maintainer's direction and review. This note is information only and does not change the license terms.

- **Code** is licensed under the GNU General Public License, version 3 only: see [LICENSE](LICENSE).
- **Data the project produces**, such as Predicted trajectories, compiled mission records and vehicle profiles ([published files](docs/published-files.md)), is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): see [LICENSE-DATA](LICENSE-DATA), which also lists what it does not cover.
- **The project's own 3D model files** (`packages/site/static/models/*.glb`) are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the data; the script that makes them is code, under GPL-3.0-only.
- **Source data from others**, such as SpaceX's and NASA's, keeps its own terms. The copies in `data/snapshots`, some raw and some extracts (each folder's README says which), are not covered by either license above.
- **NASA's imagery** under `packages/site/static/imagery` keeps its own terms; each folder's note is the statement of them.

The reasons are in [ADR 0003](docs/adr/0003-gpl-3-code-cc-by-data.md).

## Contributing and security

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability privately, see [SECURITY.md](SECURITY.md).
