# Flight model

The library that turns a mission's plan into Predicted trajectories, and writes and reads every published file. What it must do is in [flight-model.md](../../docs/spec/flight-model.md); the files it writes are in [docs/published-files.md](../../docs/published-files.md).

It depends on neither CesiumJS nor Convex. A lint rule in the root `eslint.config.js` rejects an import of either, and `package.json` lists neither, so with pnpm's strict `node_modules` no import of them can resolve. It has no runtime dependencies, and its source uses no browser or Node API, since it runs in the site, in the site's build and in Convex.

## Run and test

From the repository root:

```sh
pnpm --filter @open-launch-tracker/flight-model test        # Vitest
pnpm --filter @open-launch-tracker/flight-model typecheck   # tsc
```

`pnpm check` runs both. There is no build step: `exports` points at `src/index.ts`, and both consumers compile TypeScript themselves (the site through Vite, Convex through esbuild). So the package cannot be used from plain JavaScript or published to npm as it is.

## Layout

| Folder | What it holds |
|---|---|
| `src/trajectory/` | The model: `MissionTrajectories`, `Trajectory`, `Phase`, `TrajectoryPoint`, `PositionLabel`; the well-formedness rules (`assertWellFormed`) and the limits; `sampleTrajectory`, the one interpolation every consumer uses |
| `src/geometry/` | WGS 84, the two frames, geodesy, osculating orbits, the Sun-Earth L2 and Earth-Moon frames |
| `src/math/` | The library's own `sin`, `cos`, `atan2`, `exp`, `log` and the rest (below) |
| `src/plan/` | Readers for the data folder: the event-name mapping, sites, droneship positions, known orbits, usual launch directions, vehicle profiles and mission records (`readMissionPlan`) |
| `src/builder/` | The trajectory builder: `buildPlannedTrajectory`, `buildCorrectedTrajectory` (from a hand correction) and `buildTrajectoryUntilSeparation` |
| `src/acceptance/` | The acceptance bar: `plannedTrajectoryViolations` and `correctedTrajectoryViolations`, each returning a list of violations, empty when accepted |
| `src/horizons/` | Reading NASA/JPL Horizons' vector tables and NASA's ephemeris messages, and turning them into Tracked trajectories and the Moon's positions |
| `src/generating/` | Making a mission record from SpaceX's and Launch Library 2's data: `generateEvents`, `assembleMissionRecord`, `applyOverlay`, `addLaunchLibrary2Outcomes`, and laying in a launch direction and target orbit |
| `src/publishing/` | `publishMission`: a mission record in, its published files out, with their paths and revisions |
| `src/trajectory-file/`, `src/published-files/` | The writers and readers of every published file, and `crossFileInconsistencies` |
| `src/testing/` | Missions and rockets shared by the tests |

Every reader takes a parsed value as `unknown` and returns plain read-only data, or throws a `MalformedTrajectoriesError` whose path names the first problem, such as `missionRecord.vehicles[2].plannedEndPoint`. Every writer reads its own output back before returning it, so it can never publish a file the reader refuses.

## The model, briefly

- Numbers are SI, and a number that crosses the API carries its unit in its name (`altitudeM`, `missionClockSeconds`, `latitudeRad`).
- Every time is on the mission clock. Nothing in the model stores T-zero, so moving T-zero changes no trajectory.
- Powered flight and flight in the atmosphere are in the Earth-fixed frame; unpowered flight above the atmosphere, such as an orbit or a coast, is in the inertial frame, whose axes are Earth's at T-zero ([docs/published-files.md](../../docs/published-files.md), "Common rules").
- A phase boundary is the only place a trajectory carries an event. The event-name mapping says which events a trajectory carries (`carriedByTrajectory`).
- Vehicles that fly together share points until they separate; `coincidenceViolations` checks it.
- Ascent, boostback and landing are smooth curves through known states, not a simulation of thrust and mass. There is no lift, wind or terrain.

A trajectory is built from the data folder like this:

```ts
const eventCatalog = readEventCatalog(eventNamesJson); // data/event-names.json
const sites = readSites(sitesJson); // data/sites.json
const plan = readMissionPlan(missionRecordJson, { eventCatalog, sites }); // data/missions/…
const profile = readVehicleProfile(profileJson, eventCatalog); // data/vehicle-profiles/…

const booster = buildPlannedTrajectory(plan, profile, "booster");
plannedTrajectoryViolations(booster, plannedTrajectoryFacts(plan, profile, "booster")); // []
```

In practice callers use `publishMission`, which does all of this for every vehicle, runs the acceptance bar, and returns the files to publish.

## Same bytes in every runtime

The same inputs give the same published bytes in Node, where the tests and the site's build run, and in Convex's runtime, where the publisher runs. ECMAScript fixes the result of `+`, `-`, `*`, `/` and `Math.sqrt`, but leaves `Math.sin`, `Math.cos`, `**` and the other elementary functions to each engine, and those once differed by a bit between Node and Convex. So ([ADR 0007](../../docs/adr/0007-same-bytes-in-every-runtime.md)):

- `src/math/math.ts` is a line-by-line port of [FDLIBM](https://netlib.org/fdlibm/) 5.3 (with one `atan2` fix from FreeBSD's msun), built only from exactly specified operations. It keeps FDLIBM's license notices as a legal comment, which the site's build keeps in every browser chunk that holds the port and checks word for word (`packages/site/third-party-notices.ts`).
- A lint rule in `eslint.config.js` refuses, in `src/` outside the tests, every `Math` function ECMAScript leaves to the engine, `Math.random`, and `**`.
- Every published number is an integer or is rounded to at most three decimals, so `JSON.stringify` writes it the same everywhere.
- `math-golden.test.ts` holds the port to FDLIBM's own results bit for bit; the site's `published-bytes.test.ts` pins the SHA-256 of every file the data folder's missions publish, and the Convex package's real-backend test pins the same bytes in Convex's runtime.

When a change is meant to change the published bytes, `published-bytes.test.ts` prints the new table to paste in the same commit.

## Where to read next

- [docs/spec/flight-model.md](../../docs/spec/flight-model.md): what the model must do, vehicle profiles, launch direction, the acceptance bar.
- [docs/published-files.md](../../docs/published-files.md): the files it writes.
- [data/README.md](../../data/README.md): the data folder it reads, and how to add a mission.
