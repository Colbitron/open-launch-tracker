# Data

The hand-written data the project runs on, and raw third-party snapshots. The flight-model library reads every file here and refuses one it cannot read, naming the path of the first problem, such as `missionRecord.vehicles[2].plannedEndPoint`.

The files are JSON so that the site (through Vite) and Convex (through esbuild) import them with no added dependency. JSON has no comments, so prose goes in fields such as `about`, `note` and `reasoning`.

## Files

| File | Holds |
|---|---|
| [`sites.json`](sites.json) | Launch and landing sites by `id`, with positions, their precision, and other published positions compared under `otherSources`. A pad's `landingZones` lists the landing zones in its area where known |
| [`droneship-positions.json`](droneship-positions.json) | Typical droneship positions: one row per pad, kind of orbit and direction flown, each with its position, uncertainty, basis (`published` or `inferred`) and sources. Rows the sources could not support are not entered |
| [`known-orbits.json`](known-orbits.json) | The table of known orbits, rule 2 of "Launch direction and target orbit" in [flight-model.md](../docs/spec/flight-model.md): a typical orbit for a family of missions from one pad, flown one way, with its booster's return and droneship row |
| [`usual-launch-directions.json`](usual-launch-directions.json) | Each pad's usual launch direction as half of the compass, for rule 3: the heading an Upcoming mission is drawn on when no source gives one |
| [`event-names.json`](event-names.json) | The event-name mapping: each canonical event, the vehicle kinds it concerns, whether a trajectory carries it and whether vehicles separate at it, and every wording seen in SpaceX's (and NASA's) timelines, mapped, ignored or left unmapped |
| [`missions/`](missions) | Mission records written by hand: Starship Flights 15 and 16, Starlink Group 10-42, Roman, NROL-97, Artemis I and Artemis II |
| [`vehicle-profiles/`](vehicle-profiles) | One vehicle profile per rocket and kind of mission: Starship with both stages caught, Falcon 9 to a droneship, Falcon Heavy (to orbit and leaving Earth), SLS Block 1 (to a high Earth orbit and to the Moon) |
| [`tracked-positions/`](tracked-positions) | Tracked positions of a followed payload or capsule: Roman's from NASA/JPL Horizons, Orion's on Artemis I and II from NASA's as-flown data. Written by a command, not by hand |
| [`body-positions/`](body-positions) | The Moon's positions over Artemis I and II, from Horizons. Written by a command |
| [`overlays/`](overlays) | Hand facts laid over a generated record (below) |
| [`settings.json`](settings.json) | The maintainer's lifecycle overrides, which the site's own build applies (below) |
| [`spacex-site-names.json`](spacex-site-names.json) | SpaceX's names for its launch sites, exactly as its mission list writes them, each with the `siteId` it names, and the wordings of a booster's landing that name a landing zone |
| [`launch-library-2-landing-locations.json`](launch-library-2-landing-locations.json) | Launch Library 2's landing locations, each with what it is here: a site, a droneship or an area of ocean |
| [`launch-library-2-timeline-types.json`](launch-library-2-timeline-types.json) | Launch Library 2's timeline entry types, each with its canonical event and how often its times matched SpaceX's, used for a past Falcon 9 whose SpaceX detail has no timeline |
| [`snapshots/`](snapshots) | Files saved from third parties, each folder with a README saying where and when they were fetched |

## How the files relate

- A mission record names its launch site and each fixed end point by a site `id`. A droneship end gives the droneship's `typicalPosition` from a row of `droneship-positions.json`.
- Each event has a `name` from `event-names.json` and the `vehicleIds` it concerns. A vehicle's events have distinct names, so the booster and the ship can each have a `landing-burn-start`. Each event keeps SpaceX's original `wording` and `spacexTime`, and points at the timeline entry it came from (`timeline`, `entryId`) in the snapshot its `source` names.
- A canonical event's `carriedByTrajectory` says whether trajectories carry it: events of a vehicle's motion from liftoff on are carried; moments that only mark the clock, such as propellant loading, are not. Every event, carried or not, is listed on the mission page.
- A canonical event's `separatesVehicles` marks where vehicles that flew together part. A deployment separates nothing: a payload's trajectory begins at its deployment.
- A vehicle profile is for one `rocket.name` flying one kind of mission; a record names the one it flies in `rocket.vehicleProfileId`. The profile gives, for each carried event, its typical time, the motion before it and the state there. The builder places each entry at the record's published time for that event, so one profile serves every mission of its kind.

## Conventions

- **Units.** SI, with the unit in the key: `altitudeM`. Angles in degrees, with `Deg` in the key: `latitudeDeg`. Latitude positive north, longitude positive east, on WGS 84. Azimuths clockwise from north.
- **Times.** Event times are `missionClockSeconds`, negative before T-zero. Instants are ISO 8601 UTC. An instant known only to the minute is written without seconds (`"2026-11-14T21:20Z"`) with `"precision": "minute"` beside it. `tZero.utc` is always written to the second, with `tZero.precision` beside it.
- **A source beside every number.** An object holding numbers has a `source` covering every number directly in it: a URL; a path to a file in `data/snapshots/` with the field in `sourceField` or `entryId`; or `"estimate"`, with the reasoning in `reasoning`. `quote` or `quotes` holds the words relied on; a worked-out number carries a `derivation`; anything unconfirmed carries `notConfirmed`. Other sources for the same figure go in `otherSources`.
- **Never invent a value.** Where no source gives one, the file says so (`"published": false`) and gives the value to assume, with the reasoning.
- **Plan and as flown.** A record's top level is the plan. What is known as flown goes under `flown`, so the plan is never overwritten.
- **Identity.** A SpaceX mission's identity is `mission.spacexLink`, SpaceX's own link for it; a mission that is not SpaceX's carries `mission.id` instead. Either is lowercase letters and digits joined by single hyphens, and the record's file is named after it.
- **Wordings** are recorded exactly as published, trailing spaces and all. A canonical name names the kind of event, not a vehicle, place or mission; recurring events are numbered, with SpaceX's number where it gives one (`second-engine-start-1`).
- **No lifecycle state in a record.** It comes from the rule in [product.md](../docs/spec/product.md), "Mission lifecycle", and the maintainer's overrides.

Fields not described here (departure orbits, roles, view centers, a capsule's splashdown, a stretch marked approximate, webcast observations) follow the existing records, and their `about` keys say what each means.

## Adding a mission

This is the likeliest outside contribution. Open an issue first if the rocket or kind of mission has no vehicle profile.

1. Save the files the mission comes from under `data/snapshots/`, in a folder of their own with a README that says where and when each was fetched, as `snapshots/spacex/starship-flight-15/` does.
2. Add any site it uses to `sites.json`.
3. Write `missions/<mission id>.json`, following `missions/starship-flight-15.json`: identity, T-zero, launch site, launch direction, target orbit, vehicles with their planned end points (or, for a payload batch, `shownAt`), and every timeline entry, either as an event (`name`, `vehicleIds`, `missionClockSeconds`, exact `wording`, `spacexTime`, `timeline`, `entryId`) or under `ignoredTimelineEntries`. A hand-written record has no `generated` key; one that no person has checked whole yet says `"reviewed": false`.
4. Map every wording the mission uses in `event-names.json` (below).
5. Put what is known as flown under `flown`. Where a vehicle reached its planned end, say so in its outcome's `plannedEndReached`, with sources, and leave its events at their published times. Where it missed its planned end, add a hand correction: whether it was lost (`vehicleLost`), the event at which it `departsFromPlan` (its boostback or landing burn's start), its `endPoint` and `endTime`, and `eventsNotFlownAsPlanned`, which must list the planned end's event with `flown: false`. Every point after the departure is marked approximate. Flight 15's booster is the worked example.
6. Check that a vehicle profile exists for the rocket and kind of mission. To add one, follow `vehicle-profiles/starship-both-stages-caught.json`: an entry for every carried event, in order, each with its typical time and source, the phase before it and its state, each estimate with its reasoning.
7. Run `pnpm check`. The site's `published-bytes.test.ts` will print the new mission's file digests to paste in.

**A wording.** Add it to `wordings` exactly as published, with `event` (or `ignored` and the reason), the `vehicleKinds` it concerned and the mission in `seenIn`, and add the mission's file to `wordingSources`. Before mapping a wording that names no vehicle or number, such as "Landing burn start", read the entries around it; the existing entry's `note` says what it has meant so far. If it cannot honestly be mapped, put it in `unmappedWordings` with the reason. A new canonical event needs `vehicleKinds`, `carriedByTrajectory` (with `carriedReason` when not obvious), `separatesVehicles` and a `description`.

## The settings file

`settings.json` holds the maintainer's lifecycle overrides for the site's own build: `keep-active` keeps a mission Active after its last planned event until the entry is removed; `end` with `endsAt` ends it then. Each entry says who decided, on what day and in their words (`decided`). Before T-zero a mission is Upcoming whatever its entry says. The deployed site's overrides live in Convex's table of mission settings instead, seeded from this file.

## Tracked positions and the Moon

Tracked positions are written by the site's `tracked-positions` command from files saved by hand outside the repository, each with `<name>.url` (the address fetched) and `<name>.meta` (`fetched <instant>`) beside it:

```sh
pnpm --filter @open-launch-tracker/site tracked-positions -- <table.txt> [<table.txt> …]          # Roman, from Horizons' tables
pnpm --filter @open-launch-tracker/site tracked-positions -- artemis-ii <NASA's file>              # Orion, from NASA's as-flown file
```

Each file keeps only the states its published trajectory holds, with Earth's orientation at T-zero, the source's address, fetch time and SHA-256, its credit and terms.

The Moon's positions over every mission written by hand, `body-positions/<mission id>.json`, are written by the site's `body-positions` command, which asks NASA/JPL Horizons for them itself:

```sh
pnpm --filter @open-launch-tracker/site body-positions -- [<mission id> …] [--force] [--dry-run] [--horizons-job-off]
```

With no mission id it writes a file for every record of `missions/`. Each holds the Moon from Earth's center every six hours, from 14 days before T-zero to 14 days past the mission's end, with Earth's orientation at T-zero: the record's, the Tracked positions', or, where neither gives it, worked out from the Moon's positions at T-zero as Roman's was. A file already of the record's T-zero, span and Earth orientation is left alone, so after a launch slips only that mission is asked for again; `--force` asks for the whole table again and writes it anyway, and `--dry-run` prints the addresses and asks nothing. The command keeps Horizons' terms of use: one request at a time, 5 s apart, under its own User-Agent, stopping at the first error, and every answer kept in a cache folder (`--cache <folder>`) so that no address is asked twice but the table with `--force`. A file that only falls short of its span, as Roman's does while its path grows, is carried on: only the rest is asked for, from two steps before its end, and the states fetched again must match the file's. For Roman the Horizons job in production keeps the Moon's table 14 days past the path it publishes ([data-sources.md](../docs/spec/data-sources.md), "JPL Horizons"), and this file is the fallback. The command asks Horizons for nothing, for any mission, without `--horizons-job-off`, so that it and the job never send requests at the same time: without it, it says what it would ask and stops. To use it, switch the job's `HORIZONS_FETCHING` off, wait for any run it started to finish (a run holds the job for at most 9 minutes), run the command with `--horizons-job-off`, and switch `HORIZONS_FETCHING` back on after.

## Overlays

A generated record is never edited by hand: the history runner writes it outside the repository, and writes it again whenever it runs. Facts a person adds or corrects go in `overlays/<mission id>.json`, which the runner lays over the record each time. Each item has a `kind`, the fact, `replaces` (what the generated record holds there, `null` for nothing) and a source in the usual form.

| `kind` | Where it goes |
|---|---|
| `mission-name`, `t-zero`, `launch-direction`, `target-orbit`, `vehicle-profile` | The record's field of that name |
| `planned-end-point`, `hand-correction`, `outcome` | That vehicle's, as a hand-written record gives them |
| `event-repair`, `event-removal`, `time-reading` | One timeline entry's event, keyed by `timeline` and `entryId` |

Event items are laid before the generator's checks, so a repair can mend a fault in SpaceX's timeline that would otherwise hold the mission back. An item applies only while the record still holds exactly what `replaces` says; otherwise the mission is held, with the item reported, until a person looks again. Nothing is dropped silently.

**Adopting a generated mission** as hand-written is a copy: the runner's record, with its overlay laid over it, copied to `missions/<mission id>.json`, its `generated` key removed, its `about` saying who checked it and when, and the overlay deleted in the same change. The person adopting it checks the whole record, as for a mission added by hand.

## Outcomes and events from Launch Library 2

For a generated past mission, the history runner takes each booster's outcome from its Launch Library 2 launch ([data-sources.md](../docs/spec/data-sources.md)): a landing attempted and successful at the planned place is as planned, successful elsewhere is not as planned, unsuccessful is lost. The planned place is SpaceX's return site (`plannedReturn`): any droneship counts for SpaceX's "Droneship", LZ-4 for a Vandenberg "Landing Zone", and a splashdown for Starship's "Expended". Anything else is reported and given no outcome. Outcomes while a mission is Active are entered by hand; a landing or launch reported as failed only shortens what is drawn ([live-mode.md](../docs/spec/live-mode.md)).

Where SpaceX's detail for a past Falcon 9 has no timeline at all, the runner takes its events from Launch Library 2's timeline through `launch-library-2-timeline-types.json`, and the page says so.

**A generator must check** the entries around a few wordings: an event needs a vehicle of its kind in the mission; an unnumbered `2nd stage engine starts` is the first start only after stage separation; `Landing burn start` is the ship's only after the ship's entry; a `Boostback burn` listed once is its start only if no entry for its end follows.

## License

The project's own data, here and in the files the site publishes, is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with credit to Open Launch Tracker ([LICENSE-DATA](../LICENSE-DATA)). That covers the compilation and arrangement of the records, the canonical event names, the values entered or worked out, and the project's own prose.

It does not cover what the files quote:

- **SpaceX's event wordings** in `event-names.json`, each a short functional phrase kept as a matching key so the generators can recognize SpaceX's timeline entries, quoted once with one example mission. Passages from SpaceX's files, news sites and Wikipedia ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)) are quoted beside the values they support so each can be checked. All remain their owners' material.
- **NASA/JPL Horizons' data** in `tracked-positions/` and `body-positions/` keeps its own terms and is credited to JPL Horizons.
- **Launch Library 2's** site coordinates and droneship distances are credited to [The Space Devs](https://thespacedevs.com) wherever used.
- **OpenStreetMap's** values in `sites.json` (SLC-4E's position and a few cross-checks, each named by its address) are © OpenStreetMap contributors under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The project reads them as an insubstantial extract under the OpenStreetMap Foundation's [Substantial guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline) and caps them at 50 features ever taken; a change past that goes to the maintainer first. That reading is the project's, not legal advice.
- Wikidata's points are under CC0; the droneship centers are from SpaceX's FCC filings, public records.

`data/snapshots/` holds files saved from third parties, each kept exactly as received unless its folder's README says it is an extract. They remain their owners' material, outside CC BY 4.0.
