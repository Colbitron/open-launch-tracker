# Convex functions

The Convex functions, which run the scheduled jobs, fetch from every source, store everything, compute Predicted trajectories with the flight model and publish files; see "Architecture" in [operations.md](../../docs/spec/operations.md). The package holds:

- **The source readers** in `src/`, for SpaceX's website files, Launch Library 2 and CelesTrak ("Source readers"), and the matching of a Launch Library 2 launch to a SpaceX mission ("Matching a launch to a SpaceX mission").
- **Live timing**, the rules that turn the stored countdown file and Launch Library 2's launch into live mode's timing, which the status composer and the publisher call ("Live timing: `src/live-timing/`").
- **The SpaceX fetch jobs**, with their schedule, storage, source state and alerts ("The SpaceX fetch jobs").
- **The Launch Library 2 fetch job**, built in their manner ("The Launch Library 2 fetch job").
- **The CelesTrak job**, which asks CelesTrak for a past launch's orbit data once by its launch designator, never about a launch whose payloads are unlikely to have public element sets, twice a day at 09:17 and 21:17 UTC and by hand ("The CelesTrak job").
- **The Horizons job**, which refreshes Roman's Tracked positions from NASA/JPL Horizons while its mission is Active, once a day at 07:23 UTC and by hand ("The Horizons job").
- **The alert emails** to the maintainer through Resend ("Email to the maintainer").
- **The R2 client**, which writes a published file to Cloudflare R2 and purges its address from Cloudflare's cache, called by a probe run by hand and by the publisher ("Writing published files to R2").
- **The publisher**, which makes a mission's published files from its record in the data folder with the flight-model library, writes those that changed, and keeps a store of what it published ("The publisher").
- **The table of mission settings**, which keeps a mission Active or ends it, read by the publisher, with the command that changes it ("The table of mission settings").
- **The generation job**, which makes the records of Upcoming missions from what the fetch jobs store, run every 5 minutes by a trigger that runs it only when its inputs change, while `GENERATION_SCHEDULED` is `on` ("The generation job").
- **The status composer**, which works out a generated mission's status file from the stores ("The status composer").
- **The scheduled publisher**, which publishes every mission's files on live-mode.md's cadence, the generated Upcoming missions included, while `PUBLISHER_SCHEDULED` is `on` ("The scheduled publisher").
- **The sources file**, `v1/sources.json`, when each source last answered, for the site's status page, while `SOURCES_FILE_PUBLISHING` is `on` ("The sources file").
- **The history records**, the history runner's records of past missions, imported and published by commands run by hand, each once, as Ended ("History records").
- **`missionClock:seconds`**, one internal query that places an instant on the mission clock with the flight-model library, which proves that Convex's bundler accepts the library's TypeScript source.

Which jobs are switched on in which deployment is in "Deployments", at the end.

Every function is internal (`internalQuery`, `internalMutation`, `internalAction`); a lint rule in `eslint.config.js` makes it an error for any module in `convex/` or `src/` to import the public builders, whether from the generated server module or as the generic builders from `convex/server`. Browsers never connect to Convex; they read published files only ([ADR 0001](../../docs/adr/0001-viewers-read-published-files-only.md)). For the same reason no other package imports this one, and `package.json` exports nothing.

## Run, test, deploy

From this folder:

| Command | What it does |
|---|---|
| `pnpm dev` | Starts a local Convex backend with no account, pushes the functions to it and regenerates `convex/_generated/` as files change ("Run it locally without an account") |
| `pnpm test` | The unit tests, on an in-memory stand-in for Convex; part of the root `pnpm check` |
| `pnpm test:real-backend` | The handler sequences on Convex's local backend, about two and a half minutes; not part of `pnpm check` ("Run the tests against a local backend") |
| `pnpm codegen` | Regenerates `convex/_generated/` once ("Regenerate `convex/_generated/`") |
| `pnpm typecheck` | Type-checks the functions, `src/`, the tests and the scripts |
| `pnpm run-generation`, `compose-status`, `import-history`, `measure-cache`, `check-launch-matching`, `interpret-countdown-export` | Scripts run by hand in Node, each described with what it serves |

**Which deployment.** The Convex CLI pushes to the deployment its deploy key names when `CONVEX_DEPLOY_KEY` is set, and otherwise to the one `CONVEX_DEPLOYMENT` in `.env.local` names, which `pnpm dev` sets to the local backend. A push to a cloud deployment is `pnpm exec convex dev --once` with that deployment's deploy key, once `pnpm check` passes. A production deploy needs the maintainer's explicit approval. What each deployment runs, and the rest of pushing, are in "Deployments", at the end.

## Layout

| Path | What it holds |
|---|---|
| `convex/` | The functions. A file's name becomes part of each function's path, such as `missionClock:seconds`, so files are named in camelCase |
| `convex/schema.ts` | The tables the jobs store, described in "What is stored" below |
| `convex/crons.ts` | The cron jobs: the SpaceX planner every minute; its watchdog, the Launch Library 2 planner, its stall watch, the generation job's trigger and the alert emails every five; the scheduled publisher every thirty; the CelesTrak job twice a day, at 09:17 and 21:17 UTC; and the Horizons job once a day, at 07:23 UTC |
| `convex/fetchAnswer.ts` | The one place a source is requested. It defines no function; it is in `convex/` because `src/` cannot call `fetch` |
| `convex/alertEmail.ts` | The alert emails, and the one place Resend's API is requested |
| `convex/cloudflareTarget.ts` | The one place R2 and Cloudflare's purge API are requested. It defines no function; the probe and the publisher call it |
| `convex/cloudflareProbe.ts` | `cloudflareProbe:run`, run by hand only, which writes one probe file through the R2 client and purges its address |
| `convex/horizons.ts`, `convex/horizonsRecords.ts` | The Horizons job: `horizons:refreshTrackedPositions`, run by a cron job once a day and by hand, what it records, and what the publisher reads of it; see "The Horizons job" |
| `convex/publisher.ts` | `publisher:publishNow` and `publisher:dryRun`, run by hand, the publish of one mission the scheduled publisher uses too, and the queries of what was published; see "The publisher" |
| `convex/publisherSchedule.ts` | The scheduled publisher: the cron's `publisherSchedule:tick`, the chain's links, and its state; see "The scheduled publisher" |
| `convex/publisherInputs.ts` | What a generated mission's status is composed from, and its countdown reads kept compact |
| `convex/publisherRecords.ts` | What a publish reads and records, each step in a transaction of its own |
| `convex/historyRecords.ts` | `historyRecords:importRecords`, which the import command calls, and `historyRecords:publish`, run by hand only, with the queries of the table of history records; see "History records" |
| `convex/sourcesFile.ts`, `convex/sourcesNotes.ts` | The sources file: its write, its steps and its status, and the note each fetch job makes of its source; see "The sources file" |
| `convex/generation.ts` | `generation:run` and `generation:dryRun`, run by hand, and `generation:tick`, which a cron job calls every 5 minutes; see "The generation job" |
| `convex/generationRecords.ts` | What a run of the generation job reads and keeps, and the queries of what it kept |
| `convex/generationSchedule.ts` | What the generation job's tick reads to decide and keeps between runs; see "On a schedule: the trigger" |
| `convex/statusComposer.ts` | `statusComposer:compose`, run by hand, and the queries it reads with; see "The status composer". The scheduled publisher calls the same `composeStatus` |
| `convex/missionSettings.ts` | `missionSettings:change`, run by hand only, which changes a mission's settings, and the seed, the check and the queries of the table; see "The table of mission settings" |
| `convex/process-env.d.ts` | Declares `process.env` for the functions. Convex does not push it, as its name has two dots |
| `convex/_generated/` | Code Convex generates from the functions. It is committed, as Convex recommends, so the functions type-check without a running backend. Never edit it by hand |
| `convex/tsconfig.json` | The TypeScript settings Convex type-checks with before each push, which `pnpm typecheck` also uses |
| `convex.json` | Convex project settings. It turns off the CLI's offer to write AI-assistant files into the repository |
| `src/` | Plain TypeScript modules the functions import, such as the source readers. See below |
| `tsconfig.json` | The TypeScript settings for `src/`, which `pnpm typecheck` and ESLint use |
| `scripts/` | Commands run by hand in Node, with their own `tsconfig.json`: `check-launch-matching.ts`, which runs the matching over saved answers ("Matching a launch to a SpaceX mission"), `interpret-countdown-export.ts`, which runs the live timing rules over exported tables ("Live timing: `src/live-timing/`"), `run-generation.ts`, which runs the generation job's rules over exported tables ("Run over the exported tables" under "The generation job"), `compose-status.ts`, which runs the status composer over exported tables ("Run over the exported tables" under "The status composer"), `measure-cache.ts`, which measures what the data host serves after a write ("The cache measurement"), and `import-history.ts`, which imports the history runner's records ("History records") |
| `test/` | Tests that need Node, with their own `tsconfig.json`: `fetchAnswer` against servers on the loopback address, the handlers in sequences on an in-memory stand-in for Convex, the alert emails against a stand-in for Resend's API on the loopback address, the R2 client against stand-ins for R2 and the purge API on the loopback address, its SigV4 signing against AWS's published examples, the cache measurement's script against a stand-in cache, and the publisher on the in-memory stand-in with `fetch` stubbed as a bucket |
| `test/real-backend/` | The handler sequences on Convex's local backend, with stand-ins for SpaceX, Launch Library 2, CelesTrak, Horizons, Resend, and R2 with Cloudflare's purge API, on the loopback address. Run with `pnpm test:real-backend`, not by `pnpm test` or `pnpm check`; see "Run the tests against a local backend" |

## Modules that are not functions: `src/`

Convex treats every `.ts` file in `convex/` whose name has one dot as a module of functions, and pushes it. Code that defines no functions lives in `src/` instead, which Convex never scans; a function uses it with a relative import, such as `../src/spacex`, and Convex's bundler includes it. `src/` has its own `tsconfig.json`, with no DOM and no Node types, so that a call to `fetch` or to Node's file functions there fails to type-check. That guard is on types only: it catches an accidental call, not code that reaches those functions some other way, which review must catch. `pnpm check` type-checks, lints and tests it like the rest of the repository. Its file names are in kebab-case like the flight model's, since they never become part of a function's path.

### Source readers

One reader for each file of a source in [data-sources.md](../../docs/spec/data-sources.md) that is read so far: SpaceX's website files in `src/spacex/`, Launch Library 2's launches response in `src/launch-library-2/` and CelesTrak's orbit data in `src/celestrak/`. Each takes the file's parsed JSON as `unknown`, never throws, and returns a `ReadResult`. Every outcome carries `file`, the source's name for the file it is about (a `SpaceXFile`, `LaunchLibrary2File` or `CelesTrakFile`), and every message begins with the file's name for the maintainer, such as "SpaceX mission list". "Rules for every source" in data-sources.md says that when a response changes shape we keep the last good data and alert the maintainer; what the caller does for each outcome follows from that:

| `outcome` | Means | The caller |
|---|---|---|
| `read` | The file has the shape we rely on. `value` holds the typed record | Stores `value` as the new last good data |
| `partlyRead` | Some of the file's entries, or some parts of its entries, did not read, but at least one entry did and nothing outside the entries is wrong. `value` holds only the entries that read, each without the parts that did not; `entriesNotRead` counts the entries left out (0 when only parts were) and `differences` describes what was left out | Stores the entries in `value`, keeps the last good data for every other entry rather than treating it as gone (the field that failed may be the one that identifies it), and alerts the maintainer with `differences`. A part left out reads as `null`, or as a stage missing from a launch, like a normal empty state; only `differences` tells the two apart |
| `shapeChanged` | The file is JSON, but something we rely on is missing, has another type or holds a value we cannot interpret, either outside the entries or in every entry. There is no `value` | Keeps all the last good data and alerts the maintainer with `differences` |
| `unusable` | The input is not a parsed JSON value at all, such as `undefined` from an empty body, so there is no shape to compare; or, for CelesTrak, the reader was asked for a kind of data it does not know, a programming error. `reason` says why | Keeps all the last good data and alerts the maintainer with `reason` |

The three sources share the checking in `src/read-result.ts`: the outcomes, the grouping and wording of differences, the rules for single values and `readSourceFile`, which runs a reader and turns what it found into an outcome. Each source calls it with its own name for the file and the name its messages use; `src/spacex/spacex-file.ts` does that for SpaceX's files, and holds the rule for a `correlationId`, which only they use. `src/utc-time.ts` reads ISO 8601 times for Launch Library 2 and CelesTrak, checking each field against the calendar, since `Date.parse` turns 30 February into 2 March. `src/test-support.ts` holds the tests' helpers, and `src/hostile-input.test.ts` gives every reader hostile input.

Only parts of a file that stand on their own are entries: the mission list's missions, the countdown file's per-mission entries, the vehicle tracker's vehicles, Launch Library 2's launches and CelesTrak's element sets. An entry with any difference is left out whole, so a vehicle with one bad sample is left out with all its samples. The exception is Launch Library 2's launches, whose parts the spec uses for different purposes: a launch is left out only when what gives its fallback T-zero does not read, and any other part that does not read is left out of the launch alone (below). Everything else is all or nothing: a mission detail with one bad timeline entry is `shapeChanged`, since a plan with a hole in it is worse than no plan, and so is a file of the wrong type at the top level or one missing a wrapper we rely on, such as the vehicle tracker's `metadata`.

Each difference gives the path of the field (and a pattern with every index and key written `[*]`), what was expected and what was found, and a one-line `message` for an alert. A difference repeated across entries, such as a field renamed in every mission, is one difference with a count. Messages quote at most 24 characters of what the file held, counted after escaping.

The checks are written by hand rather than with a validation library: telling a normal empty state from a shape change, grouping repeated differences and keeping messages bounded would need the same code on top of a library, and the package gains no runtime dependency.

#### SpaceX's website files: `src/spacex/`

An empty mission list is a shape change: SpaceX lists every mission it has flown, so storing a list with none would replace every mission with none. Three other empty states read without a difference. Each is an assumption, to be revisited if it proves wrong:

- An empty countdown file, `{}`, reads as no entries. It may be normal when SpaceX has nothing upcoming, though it has not been seen.
- A mission detail timeline that is `null`, or has no entries, reads as no timeline. SpaceX publishes no event timeline for missions before 2025-07-18 (see [product.md](../../docs/spec/product.md)); how those detail files show it has not been checked.
- The vehicle tracker's empty object, `{}`, reads as switched off, as in the Flight 15 snapshot.

A reader looks only at the fields it extracts, so a field it does not use may appear, disappear or change without a shape change. Free text is limited to 2000 characters and must be well-formed Unicode: JSON can carry a lone surrogate as an escape such as `\udc00`, which no Unicode text holds and Convex refuses to store, so it is a shape difference. Identifiers SpaceX chose, such as a mission's `link`, a webcast's `streamingVideoType` and a vehicle's key, are kept verbatim and need only be non-empty, at most 128 characters, well-formed Unicode and free of control characters: the real list has a `link` of `"echostar105-ses11 "`, trailing space included, and it is the key SpaceX itself uses in that mission's detail address. A `link` is therefore not safe to put in an address as it is; whoever fetches the mission detail must encode it, as `encodeURIComponent` does. A `correlationId` must be 64 uppercase hexadecimal digits, as all 210 in the list of 2026-11-14 are. Arrays and keyed objects are limited to sizes far above what the files hold, so a runaway file is reported rather than stored. Keyed objects become arrays, so a key such as `__proto__` is ordinary data. A webcast's `videoId` is the one identifier kept without the white space at its ends, which is no part of the id; any white space JavaScript's `trim` removes is taken off, line breaks and no-break spaces as well as spaces and tabs: of the 208 details swept on 2026-11-14 (see "Where the wordings came from" in [data/README.md](../../data/README.md)), one ends in a tab, one in a space and one begins with a space. What is left must pass the rule for identifiers.

| Reader | `value` when read |
|---|---|
| `readMissionList` | One `MissionListEntry` per mission: `link`, `title`, `vehicle`, `launchSite`, `launchDate`, `launchTime`, `missionStatus`, `correlationId` and `returnSite`, as SpaceX wrote them. Every one but `link`, `title` and `missionStatus` may be `null`, as unset fields are in this CMS. `missionStatus` lags and is free text |
| `readMissionDetail` | The `preLaunchTimeline` and `postLaunchTimeline` entries, each with SpaceX's `id` for it, a whole number; its `time` exactly as SpaceX wrote it, white space and sign included; that time on the mission clock in seconds, `missionClockSeconds`, negative before T-zero ("00:50:00" on the pre-launch timeline is -3000); and its description kept verbatim. A timeline is `null` when SpaceX gives none. Plus each webcast's `videoId` and `streamingVideoType`, and `vehicleTrackerEnabled`, which says when to read the vehicle tracker, since the tracker file names no mission (`true`, `false`, or `null` if SpaceX leaves it unset). A time reads in the forms SpaceX writes, as "Where the wordings came from" in [data/README.md](../../data/README.md) lists them: HH:MM:SS with one, two or three hour digits (`0:54:39`, `00:02:31`), followed by at most 64 spaces and tabs (`01:02:06 `), on either timeline, though data/README.md has seen the one-digit hour and the trailing white space only on the post-launch one; on the pre-launch timeline alone it may also be signed with a minus and a space (`- 00:53:00`), which is the same time as `00:53:00`. Any other time is a shape change, such as a sign without its space or on the post-launch timeline, leading white space, a malformed time such as `00:54:444`, or a time of day such as Crew-11's; so is a missing time or `id`. No time is guessed or stood in for, and like any bad timeline entry it makes the whole detail a shape change (above). So the latest event a timeline can hold is 999:59:59, nearly 42 days after T-zero |
| `readCountdown` | One `CountdownEntry` per key: the `correlationId`, T-zero as UTC milliseconds or `null` before SpaceX sets one, `TZeroPaused` and `TZeroStale` as given (each may be `null`), the launch window when given, and `TZeroValue` carried untouched because its meaning is unknown. A `TZeroValue` that is neither a number nor `null` is a shape change, since the rules for holds may come to rely on it |
| `readVehicleTracker` | `{ state: "off" }` for the empty object SpaceX serves when the tracker is switched off. Otherwise `state: "on"`, the generation time, the coordinate frame, the sample period, and per vehicle a `current` sample with speed and a `trajectory` of samples, whose meaning is not yet known (see `TrackerVehicle`). Times are converted from GPS seconds to UTC milliseconds. Each sample gives its place twice: geodetic latitude, longitude and height above the WGS 84 ellipsoid in meters, and `r_ecef` in meters in the Earth-fixed frame `metadata.coordinate_frame` names. Any frame other than "ECEF" is a shape change, and so is a sample whose two places lie more than 10 m apart (or a millionth of its distance from Earth's center, where that is more), converting `r_ecef` with the flight model's `geodeticFromEarthFixed`; every sample in the Internet Archive copy agrees within 5 cm. So a change of units or frame cannot pass unnoticed |

These fields are present in the SpaceX files seen and not yet read, so they can change without a shape change:

- Mission list: `id`, `documentId`, `shortTitle`, `endDate`, `endTime`, `callToAction`, `missionType`, `directToCell`, `isLive`, `returnDateTime`, `showLaunchTimeInsteadOfWindow`, `override`, and the images and videos (`imageDesktop`, `imageMobile`, `ongoingMissionImageDesktop`, `ongoingMissionImageMobile`, `videoDesktop`, `videoMobile`).
- Mission detail: `id`, `documentId`, `correlationId`, `missionId`, `title`, `callToAction`, `endDate`, `followDragonEnabled`, `returnFromIssEnabled`, `toTheIssEnabled`, `toTheIssTense`, `astronauts`, `paragraphs`, `carousel`, `media`, and the images, videos and infographics. In each timeline, everything but `timelineEntries`, such as `title`, `disclaimer` and `timeHeader`. In each webcast, `id`, `title`, `date`, `isFeatured` and the images.
- Countdown: `Id`, `CorrelationId` (the same as the key), `MissionNumber`, `Name`, `VehicleName`, `PrimaryLaunchDate`, `LaunchSite`, `LandingSites`, `TZeroChanged`, `IsPrimaryLaunchTimeGiven` and `Order`.
- Vehicle tracker: `current.mission_time` and `metadata.trajectory_version`.

GPS time runs ahead of UTC by the leap seconds inserted since 1980. `src/spacex/gps-time.ts` subtracts a constant 18 seconds, which is correct from 2017-01-01 on, per [IERS Bulletin C](https://hpiers.obspm.fr/eoppc/bul/bulc/bulletinc.dat); the reader reports a GPS time before 2017 as a shape change, since the offset differed then. The constant does not follow leap seconds by itself: if IERS inserts another, every Tracked time read after it will be one second off, with no difference reported, until the constant is changed. So this is to be watched. IERS announces each leap second about six months ahead in Bulletin C; when one is announced, add the new offset from its date.

#### Launch Library 2

`readLaunchLibrary2Launches` reads a launches response in detailed mode (`mode=detailed`), which alone lists the stages and their landings; in another mode the stage lists are missing, which is reported. Its `value` is one page: the `launches` that read, and `isLastPage`, which is `true` only when the response's `next` is `null`. When it is `false` the query matches more launches than the page holds, so whoever fetches must not take the page for the whole answer. A `next` that is missing or of another type is a shape change, for the same reason. Per launch the reader keeps what the spec uses this source for ("Launch Library 2" in data-sources.md, and "Timing sources, in order" and "Holds, scrubs and failures" in [live-mode.md](../../docs/spec/live-mode.md)):

- its `id` (a UUID) and `name`;
- `status`, its `id` and `name` as given. They are not mapped to the project's mission states here. The Flight 15 response shows one status, id 9, "Payload Deployed";
- `last_updated` as `lastUpdatedMs`, when Launch Library 2's editors last changed the record. live-mode.md says this source's status "can lag by minutes", so it says how old the status and the landings' outcomes may be;
- `net` as `scheduledTZeroMs`, the fallback T-zero, and the launch window from `window_start` and `window_end`. A window that closes before it opens is a shape change;
- `net_precision`'s `id` and `name` as `scheduledTZeroPrecision` (id 0, "Second", in the Flight 15 response);
- the pad's `id`, `name`, `latitude` and `longitude`;
- `failreason` as `failReason`;
- `launch_designator` as `launchDesignator`, the launch's international designator without a piece, such as "2026-157", by which the CelesTrak job asks for the launch's orbit data. `null`, `""` or a missing field read as `null` with no difference, since Launch Library 2 gives one only days after liftoff and never for a launch with no cataloged objects; a value of another form, such as the "1026-U03" one launch had on 2026-11-15, reads as `null` with a difference;
- `rocket.configuration.name` as `rocketName`, such as "Falcon 9" or "Starship";
- `mission`'s `name`, such as "Starlink Group 10-41", its `orbit`'s `id`, `name` and `abbrev`, a category with no numbers, and its `type`, such as "Communications" or "Government/Top Secret", which the CelesTrak job's skip rule reads ("The skip rule" under "The CelesTrak job"). A `type` that is `null`, `""` or missing reads as `null` with no difference, as for `launch_designator`, since the saved Flight 15 excerpt lacks it; one of another type reads as `null` with a difference;
- of the `url` of each of `info_urls` and the `info_url` of each of the editors' `updates`, only those on SpaceX's own site, `spacex.com` or a subdomain of it (`isSpaceXAddress` in `src/launch-library-2/kept-fields.ts`), verbatim, as `spaceXInfoUrls` and `spaceXUpdateUrls`. Launch Library 2's editors put SpaceX's own page for the mission there, such as `https://www.spacex.com/launches/starship-flight-15`, which is what will let a launch be matched to a SpaceX mission against a key SpaceX itself wrote, and all the match needs. Every other link is left out without a difference: in the answers of 2026-11-15 a review counted 499 links to 31 social media accounts among them, which may be people's. An update whose `info_url` is `null` or empty, as 2 of the 2,338 of 2026-11-15 are, is left out the same way. Nothing else of an update is read;
- for each stage in `rocket.launcher_stage` (boosters and first stages) and then `rocket.spacecraft_stage` (spacecraft that land themselves, such as Starship's ship), its `stageKind`, which says which of the two lists it is in, the `serial_number` of its `launcher` or `spacecraft`, and its landing's `attempt`, `success`, `description`, `landing_location` (`id`, `name`, `abbrev`, `latitude` and `longitude`; the `id` is what the generator's outcomes look a location up by, in `data/launch-library-2-landing-locations.json`), `type` (`id`, `name` and `abbrev`, such as "RTLS" or "ASDS") and `downrange_distance` in kilometers.

The matching of a launch to a SpaceX mission is in `src/launch-matching.ts` ("Matching a launch to a SpaceX mission" below). The fields above are those the match and the generator were found to need, over 206 past missions.

**No field that names a person is read.** Launch Library 2's answers name people in many places: each update carries its editor's username (`created_by`) and picture (`profile_image`); a crewed launch lists its crew with each person's name, age, date of birth, biography and social media; crew members' names recur in webcasts' titles and descriptions (`vid_urls`); agencies' `administrator` names their heads; an image's `credit` can be a photographer; and the links include social media accounts. The reader looks at none of those fields and keeps only SpaceX's own links. The fetch job keeps nothing of an answer but the fields the reader reads, by an allow-list, before it hashes, reads or stores it (see "The Launch Library 2 fetch job").

The spec uses these parts for different purposes, so they are read separately. The identity, the status with `last_updated`, and the scheduled time and window, which together give the fallback T-zero, must read for the launch to be kept. Every other part is read on its own: `net_precision`, the pad, `failreason`, `rocket`, its `configuration`, each stage list, each stage, a stage's serial number, its landing and the landing's location, type and downrange distance, `mission` and its `orbit`, the `info_urls` list and each entry, and the `updates` list and each entry. A part with another shape is left out of the launch, as `null` or, for a stage, missing from `stages`, and reported, so the outcome is `partlyRead` with the launch, and its T-zero, kept. A booster's serial number or a landing therefore cannot cost the fallback T-zero.

Some `null`s read as `null` without a difference, because `null` there is plausibly a normal state. Each is an assumption, since only one response, the Flight 15 one, has been seen, and in it only Ship 42's landing `success` is `null`; revisit any that proves wrong:

- A landing's `success` that is `null` means not reported yet, as for Ship 42.
- A stage's `landing` that is `null` means no landing is planned or recorded, as for a stage that is not recovered.
- `net_precision` and `failreason` that are `null` mean nothing reported yet, as for an Upcoming launch. An empty `failreason`, as in the Flight 15 response, reads as `null` too.
- A stage's `launcher` or `spacecraft`, or its `serial_number`, that is `null` means none assigned yet; `serialNumber` is then `null`.
- A landing's `landing_location` or `type`, or the location's `latitude` and `longitude`, that is `null` means none given: on 2026-11-15 only land sites had coordinates (31 of 227 locations), and no droneship or ocean did. A `downrange_distance` that is `null` means none given, as for 24 of 228 landings then.
- A `mission` or its `orbit` that is `null` means none known yet, as may be so for a launch far ahead. Every one of the 207 launches of 2026-11-15 had both.

Every other field read must be present and not `null`; a `null` pad, for example, is reported. An empty stage list reads as no stages. A page with no launches reads as none: a page is not the whole database, so whoever stores what is read keeps every launch a page does not mention.

**The landing flags are editors' judgments.** `attempted` and `succeeded` are what Launch Library 2's editors recorded, not measurements, and they can mislead. In the Flight 15 response Booster 22's landing is `attempt: true` and `success: false`, while its description says the booster "did not attempt a return back to the launch site at Starbase and splashed down in the Gulf of Mexico instead". So `succeeded: false` does not mean the vehicle was lost; `succeeded: null` means not reported, and may be stale (compare `lastUpdatedMs`); and the description, kept verbatim, is the only place such nuance appears. `StageLanding` says the same.

These fields are present in the saved excerpt and not read, so they can change without a shape change: the response's `count` and `previous`; in each launch, `response_mode` and `probability`; `abbrev` in `status` and `net_precision`; and the ship's `name`. A full detailed response holds many more fields the reader never looks at, such as the launch's images, its own event timeline, webcast links (`vid_urls`), launch counts, everything of an update but its `info_url`, and the crew.

The excerpt was saved before the reader read `rocket.configuration`, `mission.name`, `info_urls`, `updates`, and a landing location's `id`, `abbrev` and `downrange_distance`, so it lacks them, and read as it is it reads only partly, with the launch and its T-zero kept. It is left as it is. The tests add those fields in `src/launch-library-2/test-launches.ts`, with the values the main service gave for the same launch on 2026-11-15 (short quotations), and the same file holds an invented answer whose updates and crew name invented people, to show that none of them is read or stored.

#### CelesTrak

`readCelesTrakOrbitData(input, file)` reads orbit data in CelesTrak's JSON format, a list of element sets. The caller says which kind it asked for: `"orbitData"` for official element sets or `"supplementalOrbitData"` for data built from operators' own figures, such as SpaceX's for a Starlink payload batch. The kind is carried in what the reader returns, both in its type and in each element set's `kind`: an official read gives `OfficialElementSet`s (`kind: "official"`) and a supplemental one `SupplementalElementSet`s (`kind: "supplemental"`, with `dataSource`), and TypeScript does not let one pass for the other. Per element set it keeps the identity (`OBJECT_NAME`, `OBJECT_ID`, the international designator, and `NORAD_CAT_ID`, the catalog number, which may have more than five digits), `EPOCH` as a UTC instant in milliseconds with its fraction of a millisecond kept, and the elements that place an object: `MEAN_MOTION`, `ECCENTRICITY`, `INCLINATION`, `RA_OF_ASC_NODE`, `ARG_OF_PERICENTER`, `MEAN_ANOMALY` and `BSTAR`, in CelesTrak's units, named in each field.

- The publishing rule depends on the kind. CelesTrak states no redistribution terms for SpaceX's figures, so only positions derived from them may be published, never the elements. A function that publishes elements should accept `OfficialElementSet` alone, so that a supplemental element set handed to it is a type error. Treat every supplemental element set as an operator's figures, whatever its `DATA_SOURCE` says.
- In supplemental data `DATA_SOURCE` is required and kept as `dataSource`, so that a supplemental element set whose `DATA_SOURCE` is renamed or missing is reported rather than read. In official data an element set that has a `DATA_SOURCE`, whatever it holds, is reported and left out: it cannot be shown to be official, so the reader fails closed.
- Any other value of `file`, which the types rule out, is a programming error: the result is `unusable`, its `reason` says so, and nothing is read.
- Physical validity is part of the shape: an eccentricity from 0 up to but not including 1, an inclination from 0 to 180 degrees, the three angles from 0 to 360 degrees, a mean motion from about 0.0047 to about 17.04 revolutions a day, and an epoch that is a real time, written without a zone designator as CelesTrak writes it, in UTC. The fastest mean motion is that of a circular orbit at WGS 84's equatorial radius, since an object whose orbit stays above the surface cannot go round faster; the slowest is that of an orbit as wide as the Earth's Hill sphere, about 1.5 million km, beyond which nothing orbits the Earth. `src/celestrak/apsis-altitudes.ts` derives both. An element set whose two-body perigee would lie below the surface, closer to Earth's center than the equatorial radius, is reported too.
- `epochMs` keeps the epoch's fraction of a millisecond, so keep it as a number. Passing it through a `Date`, or storing it in a column of whole milliseconds, drops up to a millisecond, which is about 7.7 m along the orbit of an object in low Earth orbit.
- In supplemental data, a five-digit catalog number is temporary: it does not identify the object across the two kinds, so an official element set for the same object may carry another number.
- An empty list is a shape change, since CelesTrak's answer for no data is not a list (below).
- CelesTrak's usage policy asks for CSV rather than JSON. `csvRecords` (`src/celestrak/csv.ts`) turns a CSV answer into the records the JSON gives, with the columns the JSON gives as numbers made numbers, so that this one reader reads both; a test reads CelesTrak's real CSV both ways.

These fields are present in the supplemental record seen and not read: `EPHEMERIS_TYPE`, `CLASSIFICATION_TYPE`, `ELEMENT_SET_NO`, `REV_AT_EPOCH`, `MEAN_MOTION_DOT`, `MEAN_MOTION_DDOT` and `RMS` (a string, not a number). No official element set has been seen; the reader assumes the same fields without `RMS` and `DATA_SOURCE`. If official data turns out to carry `DATA_SOURCE`, every official element set will be reported and none read, which fails safe, and the reader must then be changed.

`twoBodyApsisAltitudesM(elementSet)` derives perigee and apogee altitude from the mean motion and eccentricity by the two-body method: a = (GM / n²)^(1/3) with WGS 84's GM, then a(1 − e) and a(1 + e) less the WGS 84 equatorial radius. It is the method [data/missions/starship-flight-15.json](../../data/missions/starship-flight-15.json) used for its target orbit and the convention of the flight model's `osculatingOrbit`, so the values compare like with like. Within the ranges the reader accepts it always gives finite altitudes; for anything outside them it returns `undefined`. The SGP4 propagator's own conversion, which corrects the mean motion for Earth's oblateness and uses WGS 72's constants, gives different altitudes, and the sign of the difference depends on the inclination: below about 54.7° SGP4's are higher (about 4 km at 270 km and 30.5°), above it they are lower (about 2 km at 270 km and 70°). It matters only for propagating with SGP4, which nothing here does.

The tests read the saved Flight 15 files in [data/snapshots/spacex/starship-flight-15](../../data/snapshots/spacex/starship-flight-15) and [data/snapshots/launch-library-2/starship-flight-15](../../data/snapshots/launch-library-2/starship-flight-15) where they are, and use no network. Launch Library 2's tests read an excerpt of the Flight 15 response, not the response itself (its README says why), with the fields it leaves out added (above). CelesTrak's tests use `src/celestrak/invented-orbit-data.ts`, whose values are invented, since no figure from CelesTrak's supplemental data may be committed; its official copy is the same element sets without `RMS` and `DATA_SOURCE`. They also use `src/celestrak/real-gp-excerpt.ts`, two official element sets of a real answer in CSV ("The real queries, 2026-11-17" under "The CelesTrak job"). The Convex functions that fetch SpaceX's files and call these readers are described in "The SpaceX fetch jobs" below, the one that fetches Launch Library 2 in "The Launch Library 2 fetch job", and CelesTrak's in "The CelesTrak job".

#### What a fetcher must do with an answer that is not a success

One rule for every source: an answer that is not a success, such as not found, throttled, blocked or a server error, is never handed to a reader, and the last good data stays as it is. A reader given such an answer's body would report a changed shape, a false alarm: Launch Library 2's answer when it throttles a caller, for example, is a JSON object without `results`. "Rules for every source" in data-sources.md says what to do instead: stop on a block, a rate-limit response or a request to stop, and alert the maintainer.

CelesTrak answers a query with no data with an HTTP 404 whose body is the text `No GP data found` (seen on 2026-11-17), and blocks a caller's address after 50 error responses in two hours (data-sources.md). Its usage policy, rewritten on 2026-11-16, asks a program to stop on any answer but a 200 and report it to a person, a 404 included, so the CelesTrak job stops the source on a 404 too, never hands it to the reader, and never asks that launch again; it asks only for launches expected to have data ([ADR 0004](../../docs/adr/0004-upper-stages-and-ships-stay-predicted.md)). See "The CelesTrak job".

### Matching a launch to a SpaceX mission: `src/launch-matching.ts`

The site's missions come from SpaceX's mission list, and Launch Library 2 supplies what SpaceX's files do not: a fallback T-zero, outcomes and landing places. `matchLaunchesToMissions(launches, missions)` says which Launch Library 2 launch is which SpaceX mission. It takes the launches as the reader keeps them (`LaunchLibrary2Launch`, the `launch` of each `launchLibrary2Launches` document) and the missions as the mission-list reader keeps them (`MissionListEntry`, the `entry` of each `spacexMissionList` document), and returns `matches`, each a launch with its mission, and `unmatchedLaunches` and `unmatchedMissions`, each with a reason. It is pure: it changes no table and schedules nothing. The generation job, which builds the records of Upcoming missions from what the jobs store, calls it ("The generation job").

**The rule is the key the reader keeps for it.** SpaceX's own page for the mission, which Launch Library 2's editors put among a launch's `spaceXInfoUrls` and `spaceXUpdateUrls`, ends in the mission's `link`, a key SpaceX itself wrote. `missionLinkOf` reads that `link` from an address in the two forms the editors were seen to write in the answers of 2026-11-15, and in no other:

- `https://www.spacex.com/launches/<link>`, also on `spacex.com` without `www.`, and over `http`;
- `https://www.spacex.com/launches/mission/?missionId=<link>`, an older form of SpaceX's page.

The scheme and host are compared without regard to case, as in any address, and the rest exactly: a trailing slash, a query, a fragment or another letter case names no mission. None was seen in those answers. The `link` is decoded as it was encoded to be put in the address, so `echostar105-ses11%20` names SpaceX's `"echostar105-ses11 "`. Nothing else is compared, no name, date, pad or rocket, and nothing is guessed: a launch with no such address stays unmatched.

**A launch matches a mission when, and only when,** its addresses name exactly one `link` that is on the missions given, that `link` is on exactly one mission given, and no other launch given names it. Otherwise nothing is picked, and both sides say why:

| Case | The launch's reason | The mission's reason |
|---|---|---|
| The launch has no SpaceX mission page | `noMissionAddress` | |
| Its pages name only `link`s on no mission given | `noMissionWithLink`, with those `link`s | |
| No launch names the mission | | `noLaunch` |
| One launch names two or more missions | `severalMissions`, with their `link`s; it matches none of them | `launchNamesOtherMissions`, for a mission only it names |
| Two or more launches name one mission | `missionNamedByOtherLaunches`, with the others' ids, for each; none matches it | `severalLaunches`, with their ids |
| The `link` a launch names is on two or more missions, as `globalstarfm15` is | `linkOnSeveralMissions` | `linkOnSeveralMissions`, for each |

A launch that names two missions also contests each of them: another launch naming one of them does not match it either. A `link` on no mission given is no candidate, so it does not make a launch ambiguous; a match carries such addresses in `addressesNamingNoMission`, so that they are reported rather than dropped.

**Checked against the audited pairs.** `scripts/check-launch-matching.ts` runs the matching over saved files, reading each answer as the fetch job does (`keptAnswer`, then the reader), and compares it with a CSV of pairs checked by hand. It fetches nothing, writes nothing, and takes every input as an argument, so nothing saved enters the repository:

```sh
pnpm --filter @open-launch-tracker/convex check-launch-matching -- \
  --launches <folder of launches answers> --mission-list <file> [--pairs <CSV>]
```

Run over three answers saved on 2026-11-15 (207 launches, all read in full), the mission list as fetched on 2026-11-14 (743 missions) and 206 pairs audited by hand with no wrong pairing:

- **202 of the 206 pairs are reproduced**, and none is paired differently. One more launch matches, Starship Flight 15 with `starship-flight-15`, which the pairs leave out because the mission list gives it no date. Of the 203 matches, 3 name their mission only in the older form (`sl-17-3`, `mpower-d` and `tracers`, the three earliest), and 3 carry an address on `spacex.com` without `www.`. One, `sda-t1tl-a`, also names `sdat1a`, which is on no mission, in `addressesNamingNoMission`.
- **4 pairs are missed, each because the editors' address is not SpaceX's key**: the launches name `starlinkg10-56`, `crs-34`, `transporter-15` and `transporter-16`, and SpaceX's `link`s are `sl-10-56`, `crs34`, `transporter15` and `transporter16`. Each launch is unmatched with `noMissionWithLink`, and each mission with `noLaunch`. The earlier pass had paired the first by name and the other three by comparing the `link`s with only their letters and digits kept, which this rule does not do; the audit found those pairs right. So these four get no T-zero or outcome from Launch Library 2 under this rule.
- **No ambiguity** of any kind occurs: no launch names two missions on the list, no mission is named by two launches, and the one `link` on two missions, `globalstarfm15`, is of a mission before the launches saved.
- **Missions unmatched**: 540. Besides the 4 above, `nrol136`, `ussf266` and `ussf317`, Upcoming when the list was fetched, since the answers saved are of launches already flown; the other 533 are dated before the earliest launch saved.

**Left to the generation job** (the job that builds Upcoming missions' records and calls this module; "The generation job" says how it does each):

- Pass every stored launch and the whole stored mission list, unlisted entries included, every time. A mission or launch left out cannot contest a match, so a launch naming two missions, one of them left out, would match the other.
- Hold the matches from a run whose mission list was read only partly (`partlyRead`): an entry the reader left out cannot contest a match, so a launch naming it and another mission could match the other. Keep the last matches instead until the list reads in full.
- Otherwise match afresh on each run, and keep no match from one run to the next: editors add and change links, and a launch's `spaceXUpdateUrls` grow as they write updates. An Upcoming mission is normally unmatched until the editors add SpaceX's page.
- Decide what to tell the maintainer. The reasons are data, with no wording; an unmatched Upcoming mission is normal for a while, while an ambiguity, or a launch naming a `link` on no mission, wants a person. A match's `addressesNamingNoMission` too.
- A launch read only partly may have lost addresses, when its `info_urls` or `updates` did not read; it is matched on those that read, or not at all.
- The site's history runner reads its own CSV of pairs (`--matches`, in the site's README); this module does not feed it.

### Live timing: `src/live-timing/`

`interpretTiming(input)` turns what the jobs store into live mode's timing for one mission: T-zero and its precision, whether the clock is held and at what value, the scrubs the countdown file shows and whether one concerns the current T-zero, whether liftoff has happened, and the timing source, `spacex-countdown`, else `launch-library-2`, else `none`, in the order of "Timing sources, in order" in [live-mode.md](../../docs/spec/live-mode.md). It is pure: no Convex function, no table and nothing scheduled of its own. The status composer calls it, and so the publisher does, by hand and on a schedule ("The status composer", "The scheduled publisher").

**These are version 1 of the rules: guesses the project wrote before any launch was recorded, so that the composer could be built, to be rewritten from a recording.** One liftoff has been recorded since, USSF-317's of 2026-11-21, and none of the rules for a hold or a scrub has been checked against a real one; what the liftoff showed, and the rule chosen after it (option E), are in "Detection rules, version 1" in live-mode.md. They rest on the fields' names and on the one copy saved after a liftoff, Flight 15's ([data/snapshots/spacex/starship-flight-15](../../data/snapshots/spacex/starship-flight-15)), which hours after liftoff still gave its T-zero, `TZeroPaused` `false` and `TZeroValue` -3496, and whose README says "The files themselves do not show that liftoff happened". Each rule, what a recording would have to show to settle it, the project's choices among them and the worst outcomes, including those that fail toward a wrong clock rather than toward no timing, are in "Detection rules, version 1" in live-mode.md; this section gives the code's names for them.

**What it takes** (`TimingInput`):

| Field | From | Note |
|---|---|---|
| `presentMs` | the caller | The only clock it reads. A try started after it is ignored |
| `countdown.stored` | the mission's `spacexCountdown` document: `entry` and `listed` | Used when the newest read is not resolved |
| `countdown.sightings` | `spacexCountdownSightings`: `triedAt`, `outcomeKind`, and `entry`, the mission's entry in that try's raw answer, or `null` when the answer has none | A sighting holds no entries, only its raw answer, so `entry` is the caller's to resolve, with `readCountdown`, once for each distinct raw answer; it is left out when not resolved. Tries are ordered by `triedAt`, when the request was started; `answeredAt` and `stale` are not read. Two resolved tries started at the same millisecond with different entries cannot be ordered and are not recognized (`simultaneous-reads-disagree`). Pass every try from at least an hour before the earliest T-zero the mission has had: holds, scrubs and liftoff are read from the history |
| `launchLibrary2` | the launch `matchLaunchesToMissions` matched, and `lastReadAtMs`, its query's `storedFetchedAt` | `null` when none is matched |

**What it gives** (`TimingState`):

| Field | Holds |
|---|---|
| `status` | `StatusTiming`: `{ timingSource: "spacex-countdown", tZeroMs, tZeroPrecision: "second", hold? }`, `{ timingSource: "launch-library-2", tZeroMs, tZeroPrecision: "minute" }` or `{ timingSource: "none" }`. Each is the status file's own fields, so the composer spreads it into a `MissionStatus` unchanged. A hold is only ever beside the countdown file, as the writer requires. Every member is valid for an Upcoming mission; for an Active one the writer refuses `"none"`, which the interpreter can still give (below) |
| `scrubs` | The status file's scrub outcomes, `{ kind: "scrub", reportedBy, canceledTZeroMs }`, one per canceled T-zero, oldest first, for `outcomes` while the mission is Upcoming |
| `scrubOfCurrentTZero` | Whether a scrub's `canceledTZeroMs` is `status.tZeroMs`, compared at `status`'s precision: exactly for the countdown file's T-zero, and in the same UTC minute for Launch Library 2's, so a scrub of 10:00:30 is of `net` 10:00:00 but not of 10:01:00. The attempt was scrubbed and no new T-zero is out yet. A new attempt in the same minute as a scrubbed one would be taken for it, which fails toward live timing unavailable; and a launch Launch Library 2 reports in that same minute (after a false scrub from a blank read at T-zero, or a recycle that goes ahead at the same time) now stays Upcoming with the alert `launchReportedAgainstAScrub` where it went Active before, which fails the same way. A scrub and `net` within a minute but across a minute's end are not matched, so `net` is counted down to. Same minute rather than within 60 seconds is the project's choice, matching the mission page's own rule and the library's treatment of a time known to the minute |
| `liftoff` | `notYet`, `unconfirmed` (T-zero passed and no answer yet bears on liftoff; the clock runs on T-zero), `passed` (taken so: from the countdown file, a read a minute after T-zero still gave it unpaused and unchanged, which shows only that nothing in the file said otherwise; from Launch Library 2, a launched status, with the countdown file's T-zero or its own) or `unknown` (no timing source). Whether a liftoff is reported is in `rules`: `launch-library-2-liftoff-reported` |
| `tZeroChange` | The latest change of the countdown file's T-zero, from one T-zero to another or to none. One set where there was none is not a change |
| `rules` | The rules that gave the state, below |
| `sourcesNotUsed` | Each source tried and not used, with a reason and a sentence of detail |
| `notRecognized` | Set when the state is the safe one because a combination was not recognized: the source, a reason and the values found, for the composer to alert on and record. The state is then `timingSource` `"none"`, no scrubs and `liftoff` `"unknown"`; that the countdown file's unrecognized states do not fall back to Launch Library 2 is the project's choice (live-mode.md) |

The tests write each state with the flight-model library's `serializeStatusFile` and read it back, as Upcoming, or Active where liftoff has passed.

**The rules, by the names the code gives them.** The countdown file's current entry is the newest read's, a `read`, or a `partlyRead` whose resolved answer holds the entry; where that read is not resolved, it is the stored entry. Every limit is a starting value or a guess.

| Name | Reads | Concludes |
|---|---|---|
| `no-read`, `no-entry`, `entry-not-listed`, `not-in-newest-read` | the reads and the stored document | Not a timing source |
| `stale-flag` | `TZeroStale` true | Not a timing source |
| `read-too-old` | the newest read's `triedAt`, against `countdownReadDeadline`: 21 minutes (`COUNTDOWN_READ_AGE_LIMIT_MS`), and 3 minutes (`COUNTDOWN_LIVE_READ_AGE_LIMIT_MS`) from the later of the read and an hour before T-zero. The age of our request, not of the content | Not a timing source |
| `no-t-zero` | `TZeroLaunchDate`, `TZeroPaused` and `TZeroValue` `null` | Not a timing source; Launch Library 2 is tried |
| `countdown-counting` | `TZeroLaunchDate` set, `TZeroPaused` false, at a T-zero no earlier read gave beside `TZeroPaused` true, moved away from or cleared, and first given before it | T-zero to the second, any fraction of a millisecond dropped |
| `countdown-hold` | `TZeroPaused` true, `TZeroValue` from −172 800 (`maxHoldBeforeTZeroSeconds`) to 0 | `hold: { missionClockSeconds: TZeroValue }`, T-zero kept |
| `countdown-liftoff-unconfirmed` | counting, the present past T-zero by at most `LIFTOFF_READ_DELAY_MS` (1 minute) and 3 minutes | `liftoff: "unconfirmed"` |
| `countdown-liftoff-assumed` | a read started at least 1 minute after T-zero giving it, `TZeroPaused` false, at a T-zero first given by a read started before it (`firstSeenAt`), never held, never scrubbed, and never moved away from or cleared (`leftTZeros`) | `liftoff: "passed"`; the countdown file stays the source whatever the reads' age, since T-zero, taken as the actual moment, no longer changes |
| `launch-library-2-liftoff-reported`, beside the countdown file (option E) | counting and unpaused past T-zero (`countdown-liftoff-assumed`, or `countdown-liftoff-unconfirmed` in its first minutes), and the matched launch at a launched status with `net` not still to come and either less than a minute from the file's T-zero, either way (`launchReportedAt` and `LIFTOFF_REPORT_TOLERANCE_MS` in `launch-library-2-rules.ts`; the project's choice, not the same UTC minute, which would refuse a liftoff at 12:15:58 reported at a `net` of 12:16:00 to the minute), or with the file's T-zero inside the launch's window or less than a minute outside it (`LIFTOFF_REPORT_WINDOW_MARGIN_MS`), for a window of 6 hours or less (`LIFTOFF_REPORT_WINDOW_LIMIT_MS`; the project's choice, because NROL-136's `net` was 12:16:00 to the minute, its window 12:16 to 12:46, and the countdown file's T-zero 12:23:56), whatever the read's age. Also after `changed-after-liftoff`, a pause or a T-zero cleared with no other T-zero given since, at the liftoff's T-zero (the project's choice) | `liftoff: "passed"`, reported; the countdown file stays the source, at its T-zero to the second. A hold or a T-zero still to come is never given this |
| `countdown-t-zero-changed` | successive reads' T-zeros | `tZeroChange` |
| `countdown-scrub-t-zero-cleared` | a read in the hour before T-zero X giving X, then one started before X giving no T-zero, `TZeroPaused` and `TZeroValue` `null` | a scrub of X |
| `countdown-scrub-t-zero-past-window` | such a read giving X beside a `PrimaryLaunchWindow` holding X, then one started before X giving a T-zero after its close | a scrub of X |
| `launch-library-2-scheduled`, `launch-library-2-liftoff-unconfirmed`, `launch-library-2-liftoff-reported` | the launch's status, `net` and `net_precision`, read within `LAUNCH_LIBRARY_2_READ_AGE_LIMIT_MS` (24 hours 5 minutes) or `LAUNCH_LIBRARY_2_LIVE_READ_AGE_LIMIT_MS` (65 minutes, from an hour before `net`), or, from 3 hours after `net`, where the job asks hourly, `LAUNCH_LIBRARY_2_HOURLY_READ_AGE_LIMIT_MS` (2 hours 5 minutes) | T-zero `net`, to the minute; unconfirmed for `LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS` (10 minutes) after it; a launched status only with `net` at or before the present |
| `neither-source` | both sources not used | `timingSource` `"none"` |

Not recognized, from the countdown file: `paused-unset-with-t-zero`, `fields-without-t-zero`, `held-value-missing`, `held-value-out-of-range` (a value that is not a finite number too, which the stored validator allows), `t-zero-out-of-range` (a T-zero that is not finite or outside the files' instants), `simultaneous-reads-disagree`, `hold-ended-without-new-t-zero` (`TZeroPaused` false again at a T-zero an earlier read gave beside a hold; one paused read is enough), `t-zero-given-again` (a T-zero a later read had moved away from or cleared, given again, as by one old copy; the T-zero that replaced it is then left too, so it lasts until the file gives a T-zero not given before), `t-zero-first-given-after-itself` (counting at a T-zero first given by a read started at or after it; this also leaves a mission whose kept reads begin after its T-zero, because the fetch job was down, not recognized), `t-zero-cleared-after-t-zero` and `t-zero-moved-past-window-after-t-zero` (what would be a scrub, from a read started at or after T-zero: a scrub, or a launch that left; in force until the T-zero changes again), `no-read-after-t-zero` (4 minutes after T-zero), `scrubbed-t-zero-returned` and `changed-after-liftoff`. Each lasts until the countdown file gives another T-zero, and while it lasts Launch Library 2 is not tried: through a launch and after it, a hold that ended with the same T-zero, or a blank read in the last hour that was restored, leaves the mission with live timing unavailable, the animation stopped, and Launch Library 2's report of the launch unused (live-mode.md, "Detection rules, version 1"). From Launch Library 2: `net-out-of-range`, `launched-with-net-ahead`, and `status-not-recognized`, for every status but "Go for Launch" (id 1), "To Be Determined" (2), "Launch Successful" (3), "Launch Failure" (4), "Launch in Flight" (6) and "Payload Deployed" (9), matched by id and name. "Launch in Flight" and "Launch Failure" are recognized since 2026-11-21, each from a saved answer: USSF-317's stored launch a minute after its liftoff, and saved answers of Starship Flights 7 to 9. Its `net_precision` must be id 0, "Second", or id 1, "Minute"; any other, such as "Month", is not a timing source (`precision-not-usable`).

**Where the status file's types forced a choice:**

- **Who reports a scrub read from the countdown file.** The library's reporters are Launch Library 2, SpaceX's mission list, a hand correction and a hand-entered report. The scrub is written as another source, `{ otherSource: "spacex-countdown" }` (`COUNTDOWN_SCRUB_REPORTER`), which a page shows by that text. Making it a known reporter is the library's to do, and whether a scrub inferred from a moved T-zero counts as a report is an open question.
- **Launch Library 2's precision.** The status file knows two, the second and the minute. `net` is given to the minute whatever `net_precision` says, the project's finding for `net` ("T-zero and its precision" in the flight-model README), and a coarser precision is no timing at all.
- **A hold from Launch Library 2.** A hold needs the countdown file, the only source of a held clock value, so a Launch Library 2 status for a hold could never be shown as one. It is not recognized.
- **No timing after liftoff.** An Active or Ended mission's `timingSource` is never `"none"`, and the writer refuses it. After liftoff is taken the countdown file stays the source, but a later read with another T-zero, a pause or cleared fields (`changed-after-liftoff`), or two reads that disagree, gives the safe `"none"`, unless, for a pause or cleared fields, Launch Library 2 reports the launch at the liftoff's T-zero (`launch-library-2-liftoff-reported`). A liftoff once published is kept by the composer whatever the interpreter gives later.

**Left to the composer:**

- Resolve the sightings' entries; pass the sightings and the matched launch's read time.
- Remove the scrubs at liftoff, and set the lifecycle state from `liftoff`.
- **Never write `"none"` for a mission it has made Active.** When the interpreter gives `"none"` or `liftoff` other than `passed` for such a mission, keep publishing the T-zero it last published, which the writer accepts, and alert the maintainer. Whether a mission ever goes back to Upcoming on its own, as the status file allows for a liftoff reported in error, is an open question.
- **A scrub wins over `liftoff: "unconfirmed"`.** After a T-zero cleared in its last hour, Launch Library 2's `net` can still be the canceled T-zero, so the state gives both a scrub of the current T-zero (`scrubOfCurrentTZero`) and, once `net` has passed, `unconfirmed`. The composer must keep the mission Upcoming then, and never take `unconfirmed` toward Active while `scrubOfCurrentTZero` is true.
- **Alert on `notRecognized` and record it,** and nothing does either today. Before it emails, mind the noise: Launch Library 2 is tried for every mission whose countdown entry has no T-zero, which is every mission days ahead, and an ordinary status the rules do not know is not recognized. The saved answers have shown "Go for Launch", "To Be Determined" and "Launch Successful" (the development deployment's tables of 2026-11-17), "Payload Deployed" (the Flight 15 snapshot), "Launch in Flight" (USSF-317, 2026-11-21), "Launch Failure" (Starship Flights 7 to 9) and "To Be Confirmed" (id 8, not recognized). "On Hold" and a partial failure are known from memory only, and "To Be Confirmed" is common for launches days ahead. So "To Be Confirmed" and the like must not email the maintainer on every upcoming mission: alert once per status, or only inside a live window.
- Publish nothing it cannot write.

**Running it over stored data.** `scripts/interpret-countdown-export.ts` runs the interpreter over tables exported with `convex data <table> --format jsonLines`, one file per table, and prints what it concludes for each countdown entry. It fetches nothing and writes nothing, and the export stays outside the repository:

```sh
pnpm --filter @open-launch-tracker/convex interpret-countdown-export -- <folder> [--present <ISO 8601 instant>]
```

An export holds no raw answers' bodies, so the script resolves a sighting only when it points to the stored content's raw answer (the countdown file's state names the request whose content is stored).

### What to record at a launch

**When the countdown file is read closely.** It is read every minute only from an hour before a T-zero it gives itself (`TZeroLaunchDate`), so until SpaceX sets one it is read every 10 minutes, and the minutes before it is set are not recorded closely. A live window closes at the last event of the mission detail's post-launch timeline, or 3 hours after T-zero for a mission whose detail has none ("Cadence").

**What each kind of launch would settle:**

- **A launch with no hold:** how long before T-zero `TZeroLaunchDate` is set; whether `TZeroPaused` is false throughout and what `TZeroValue` does while counting; whether `PrimaryLaunchWindow` stays beside a T-zero; whether the three reads in the last three seconds differ; what the entry gives after liftoff, how soon, and how long it stays; what `TZeroChanged` holds; and Launch Library 2's statuses through the launch and how far they lag.
- **A hold:** whether `TZeroPaused` turns true, and whether `TZeroValue` is then the held clock, in seconds; whether a short hold between two minute reads can be seen at all; and how the new T-zero is given when the count resumes, before, at or after `TZeroPaused` turns false. Also whether `TZeroPaused` is ever true as a placeholder before the count starts, turning false with the T-zero unchanged: version 1 takes any paused read for a hold, so such a mission would show live timing unavailable for the rest of its live window.
- **Launch windows, at every launch:** whether a `PrimaryLaunchWindow` beside a T-zero ever opens and closes at the same instant. A hold that ends with a later T-zero, the commonest sequence, is then past the window's close, so version 1 reports a scrub of the attempt at the old T-zero beside the count to the new one, and the page says an earlier attempt was scrubbed while its clock counts down to the new T-zero.
- **A scrub:** whether T-zero is cleared, moved past the window, moved inside it or left as it was, and whether paused; what `PrimaryLaunchWindow` does; and what Launch Library 2's status and `net` and the mission list's `missionStatus` say afterwards.

**Three gaps to close first.** No export tool is built here; one needs the following.

- **The table export holds no raw bodies.** `spacexCountdownSightings` points to `spacexRawAnswers`, which keeps each distinct content of the countdown file once, with its body in Convex file storage (`storageId`). Every distinct content is kept, within the countdown file's raw budget of 300 MB, alerted at 80%; once it is reached new contents are recorded without a body, and nothing kept is deleted, since no retention rule exists yet ("Raw budgets" and "Still to come"). At about 2 KB a content that is room for well over 100,000 contents. `convex data` exports the tables only, so without the bodies neither `TZeroChanged`, which the reader drops, nor a replay of the file read by read can be had. An export tool must read each distinct raw answer's body from file storage, once, and keep it beside the sightings that point to it.
- **Only the latest Launch Library 2 answer is kept.** `launchLibrary2RawAnswers` holds each query's latest successful answer, and `launchLibrary2Launches` each launch as last read, so the sequence of statuses and `net`s through a launch is overwritten read by read. Unless something stores each answer during the launch, or an export is taken after every read (twice an hour inside the live window), it is lost.
- **An export limit of 2,000 rows truncates the sightings.** The 2026-11-17 export used `--limit 2000`, listed newest first, so it keeps the newest 2,000. The countdown file is read 144 times a day between live windows, once a minute inside one, and three more times in a T-zero's last three seconds: 2,000 rows is under 14 days without a launch, and each Falcon 9 live window here adds about 240. After a few launches the earliest are cut off. An export tool must page through every sighting from a stated start, and say how many it read.

## The SpaceX fetch jobs

Jobs fetch SpaceX's four website files on the cadence below. Each answer is checked with its reader. The jobs store what reads, keep each file's state, and record an alert for the maintainer when a file fails, blocks us, changes shape, cannot be stored or stalls. Launch Library 2 has a job of its own, built in the same manner ("The Launch Library 2 fetch job"). The generation job makes Upcoming missions' records from what they store, and the scheduled publisher publishes those records with the data folder's ("The generation job", "The scheduled publisher").

Which files each deployment fetches is in "Deployments". The vehicle tracker is scheduled on neither.

### Functions

Every function is internal. Run one with `pnpm exec convex run <name> '<arguments>'`.

| Function | What it does |
|---|---|
| `spacex:fetchMissionList`, `spacex:fetchMissionDetail` (`{"link": ...}`), `spacex:fetchCountdown` (`{"finalRead": ...}` optional), `spacex:fetchVehicleTracker` | The jobs, one internal action per file. Each makes at most one request and reports either `{fetched: true, outcome, summary}` or `{fetched: false, reason}`. It makes no request, and says why, when fetching is off, the source is stopped, the file's not-before time (from `Retry-After`) has not come, or a read meant for the last three seconds is no longer wanted. The gate is `jobGate`, checked when the job runs, not when it was scheduled |
| `spacexSchedule:plan` | The planner, run by a cron job every minute. It records every run it completes, in its own document and in its minute's slot for the watchdog, works out which reads are due, and schedules them |
| `spacexSchedule:watch` | The watchdog, run by a cron job every five minutes. It alerts when reading has stalled, and gives up, with an alert, any store that was begun and never finished (see "Alerts"). Its cron job fires at the same instant as the planner's, so it reads nothing a planner run that overlaps it writes: only the slots of minutes that run cannot be in (`settledPlannerRuns` in `src/spacex/cadence.ts`). An overlapping run that lasts less than about a minute started within the minute before or after the watchdog did, and only a run of about a minute or longer could reach a slot it reads; that planner runs are that short rests on what a run does, a few small reads and writes, and Convex's own time limit for a mutation was not checked. It reads its open stalls from a document of its own, which the planner never reads. Nothing watches the watchdog itself |
| `spacexRecords:beforeFetch`, `recordAttempt`, `recordRefusal` (the fallback when a try cannot be recorded), `finishStore`, and the store steps `storeCountdown`, `storeMissionDetail`, `storeMissionListBatch`, `unlistMissingMissions`, `storedTrajectories`, `storeTrackerChunks`, `finishTracker` | What a job reads before its request and records after it (see "Each try") |
| `spacexData:countdown`, `spacexData:missionList` (paginated), `spacexData:missionDetail` (`{"link": ...}`), `spacexData:vehicleTracker`, `spacexData:trackerTrajectory` (`{"key": ...}`) | What later changes read: each returns only a record whose rows all come from one finished store, with that store's `version`, or `{complete: false}` (see "Reading what is stored") |
| `sourceStops:stop`, `sourceStops:clear`, `sourceStops:current` | Stopping a source, clearing a stop, and showing the stop in place |
| `alerts:undelivered` (`{"limit": ...}`), `alerts:markDelivered` (`{"ids": [...]}`), `alerts:markAllDelivered` (`{"raisedBefore": ...}`) | Listing alerts not yet delivered, most urgent and most recent first, with a line saying whether alerts are being emailed and if not why; and marking alerts as delivered or seen |
| `alertEmail:tick`, `alertEmail:send`, `alertEmail:recordSend` | Emailing alerts to the maintainer (see "Email to the maintainer") |

The decisions are pure functions in `src/`, so tests can run them without a backend:

| File | What it decides |
|---|---|
| `src/source-state.ts` | What each HTTP status means, the gate before a request, back-off, the alert and stop rules (the soft-block count among them), the alert cap and each alert's urgency |
| `src/attempts.ts` | What recording a try, finishing its store, and giving up a store that never finished do to a file's state |
| `src/spacex/cadence.ts` | The cadence, the clamp on the live window, and what counts as a stall |
| `src/spacex/storing.ts` | What is stored from each answer, how each record is split to fit Convex's limits, how a vehicle's trajectory is written, and the raw budgets |
| `src/spacex/fetch-settings.ts` | The settings |
| `src/user-agent.ts` | The User-Agent: the project's name and version, and its address when `PROJECT_URL` gives one |
| `src/alert-email.ts` | The email settings, which alerts are emailed at once and which wait for the digest, the daily ceiling, what each email says, and what Resend's answer means |
| `src/spacex/requests.ts` | The addresses, the time and size limits, and the refusal of a `link` that would name another path |
| `src/spacex/stored-values.ts` | The Convex validators. A type check keeps each one in step with the type it stores |

A few files sit in `convex/` without defining functions:

- `convex/fetchAnswer.ts` is the one place a source is requested, and `convex/alertEmail.ts` the one place Resend is. They are in `convex/` because `src/` cannot call `fetch`.
- `convex/process-env.d.ts` declares `process.env`, the only part of `process` that Convex's runtime gives functions. Convex does not push it, as its name has two dots.
- `test/` holds the tests that need Node: `fetchAnswer` against servers on the loopback address, and the alert emails against a stand-in for Resend's API there; and in `test/real-backend/` the handler sequences on Convex's local backend. It has its own `tsconfig.json`, the only place `@types/node` is allowed.

### Settings: switching fetching on

> **Before switching fetching on, read this.**
>
> - **Conditions.** Scheduled fetching from SpaceX is switched on only on the conditions under "Conditions for fetching from SpaceX".
> - **Alerts reach the maintainer only once email is set up.** Alerts are emailed through Resend once its three settings are set (see "Email to the maintainer"); until then they are stored and seen only by someone who looks. Either way, to look, run this on the deployment. It says in one line each whether fetching is on (and which files the planner schedules, or which setting stops it) and whether alerts are being emailed (and if not which setting is missing), then lists the 20 most urgent undelivered alerts first (blocks, rate limits, soft-block stops and stalls), each group newest first, and says whether there are more; pass a larger `limit`, up to 1,000, to see more:
>
>   ```sh
>   pnpm exec convex run alerts:undelivered '{}'
>   pnpm exec convex run alerts:undelivered '{"limit": 200}'
>   ```
>
>   To mark alerts as seen once read, pass their ids, or mark every alert last raised before a time (milliseconds since 1970); call it again while it reports `more`:
>
>   ```sh
>   pnpm exec convex run alerts:markDelivered '{"ids": ["<id>", "<id>"]}'
>   pnpm exec convex run alerts:markAllDelivered '{"raisedBefore": 1794700000000}'
>   ```
>
>   So fetching should not be switched on for a cloud deployment until alert email works there (see "Email to the maintainer"); the other conditions are under "Conditions for fetching from SpaceX".
> - **The free plan.** The deployment's Convex team must be on the free plan. The paid Starter plan bills usage beyond the free allowance, which the project's rules forbid without the maintainer's approval. On the free plan, exceeding the allowance does not bill: per [Convex's pricing FAQ](https://www.convex.dev/pricing/faq), the deployment "may return HTTP errors" if it stays over its limits for an extended time.

Fetching is controlled by two environment variables on the deployment, `SPACEX_FETCHING` and `SPACEX_BASE_URL`; two more, `PROJECT_URL` and `SPACEX_SCHEDULED_FILES`, are optional. Each job and each planning run reads them afresh, so a change takes effect within a minute, with no deploy. If either of the two is missing or invalid, or `PROJECT_URL` is set but malformed, nothing is fetched and the job's result says which.

| Variable | Value |
|---|---|
| `SPACEX_FETCHING` | `on` switches fetching on. Unset, or any other value, means off. A fresh deployment, a local one included, has it unset and makes no request. |
| `SPACEX_BASE_URL` | The origin to fetch from: `https://content.spacex.com` for SpaceX itself. It must be `https` with no path. `http` is allowed only for a loopback address (`127.x.x.x`, `localhost` or `[::1]`), so a local stand-in works. A port, if given, must be from 1 to 65535. There is no default. The host requests go to is whatever is set here and nothing else: redirects are never followed, and a `link` that would name another path is refused. Each file's path is added to it: `/api/spacex-website/launches-page-tiles`, `/api/spacex-website/missions/{link}`, `/cms-assets/future_missions.json` and `/cms-assets/starship_tracker_public.json`. |
| `PROJECT_URL` | Optional: the project's address, added to the User-Agent. Unset, the User-Agent is the project's name and version alone, `OpenLaunchTracker/0.1`. Set, it must be an `https` address of at most 200 printable ASCII characters with no space, parenthesis or backslash, and a port, if given, from 1 to 65535 written without a leading zero (`:00080` is refused, not normalized, as the address is sent as written), and the User-Agent becomes `OpenLaunchTracker/0.1 (+<address>)`; a malformed one is refused, with the reason, and nothing is fetched, rather than send a wrong address. |
| `SPACEX_SCHEDULED_FILES` | Optional: the files the planner schedules, separated by commas, from `missionList`, `missionDetail`, `countdown` and `vehicleTracker`. Unset means all four. `countdown,missionList` starts fetching with those two only, as the conditions require (see "Conditions for fetching from SpaceX"); a file left out is never scheduled, and without mission details the live window is taken to close 3 hours after T-zero and the vehicle tracker is never read. A value naming anything else, or set but blank, is refused: the planner schedules nothing, and both its result and the `fetching` line of `alerts:undelivered` say why. While the countdown file is left out, no reads for the last three seconds are scheduled or recorded as scheduled, so adding it back before T-zero still makes them. A read run by hand is not limited by it. |

**The User-Agent** is built by the code (`src/user-agent.ts`), not set: "Rules for every source" in data-sources.md asks for an honest one that names the project, and its address once the project has one. It is the project's name and a version, `OpenLaunchTracker/0.1`, followed by ` (+<address>)` only when `PROJECT_URL` holds one. The version is a constant in `src/user-agent.ts`, not a package version, since no package is published: it is changed by hand when what the jobs request, or how often, changes, so that a source's operator can tell one behavior from another. `FETCH_USER_AGENT`, which once had to hold the whole User-Agent, is no longer read; it is not kept as an override, because the User-Agent must name the project, and an override is a way to send one that does not. A deployment that still has it can drop it with `pnpm exec convex env remove FETCH_USER_AGENT`. Resend is sent the name and version alone, so a malformed `PROJECT_URL` never stops an alert.

Once the conditions under "Conditions for fetching from SpaceX" are met, fetching is switched on, for the mission list and the countdown file only, with:

```sh
pnpm exec convex env set SPACEX_SCHEDULED_FILES countdown,missionList
pnpm exec convex env set SPACEX_BASE_URL https://content.spacex.com
pnpm exec convex env set SPACEX_FETCHING on
```

and the project's address is added to the User-Agent with `pnpm exec convex env set PROJECT_URL https://<the address>`. The same settings can be set in the Convex dashboard, under the deployment's environment variables. To switch fetching off again:

```sh
pnpm exec convex env remove SPACEX_FETCHING
```

### Each try

1. **The gate.** The job reads the settings and asks `spacexRecords:beforeFetch` whether the source is stopped. If fetching is off or the source is stopped, it returns without a request. A read meant for the last three seconds also returns without one if its mission's T-zero has changed, a hold has begun, or the file is failing.
2. **The link.** A mission's `link` is kept exactly as SpaceX gives it and is encoded with `encodeURIComponent` only where it enters the address, so `"echostar105-ses11 "` is fetched as `.../missions/echostar105-ses11%20`. A `link` of `.` or `..` is left unchanged by that encoding and would name another path on the host. Such a link is recorded as a shape difference, and no request is made.
3. **The request.** The job sends the User-Agent (see "Settings: switching fetching on") and never follows a redirect. Every request has a time limit and a size limit (`src/spacex/requests.ts`). The size is checked against `Content-Length`, and again while the body streams in, after any decompression. If no complete answer arrives in time, the try is a network failure. A success larger than its limit is not read, and is unusable. Convex's 64 MiB of memory per action bounds the largest limit.

   | File | Time limit | Size limit | Size seen on 2026-11-14 |
   |---|---|---|---|
   | Mission list | 30 s | 8 MiB | 2,849,666 bytes, 743 missions |
   | Mission detail | 15 s | 1 MiB | 16,520 bytes for Flight 15 |
   | Countdown file | 10 s | 1 MiB | 2,081 bytes, four missions |
   | Vehicle tracker | 15 s | 8 MiB | 2 bytes when off; 2.8 KB in the one copy with data |

4. **Answers that are not a success.** They are classified by their status and two headers alone. Their bodies are never read, and never handed to a reader:

   | Status | Outcome |
   |---|---|
   | 2xx | Read on (below) |
   | 3xx | `redirected`, with the `Location` kept, cut to 200 printable characters. Not followed, and not retried at the other address |
   | 404, 410 | `notFound` |
   | 429 | `rateLimited`. The source stops |
   | 401, 403, 451 | `blocked`. The source stops |
   | 5xx | `serverError` |
   | any other, such as 400 | `otherStatus` |
   | no complete answer: a refused connection, a timeout or a broken body | `networkFailure` |

   `Retry-After` is kept only as a whole number of seconds, from either form the header allows, at most 30 days. A value of any other form is dropped.
5. **Reading a success.** The job takes the SHA-256 of the body.
   - If the content is the same as the previous answer and that answer read, it is not read again; only the times are recorded.
   - Otherwise the body is decoded as UTF-8 and parsed as JSON. If either step fails, the answer is `unusable`. A body that is not JSON and begins with `<` (after any byte-order mark and white space) is `unusable` with the cause `html`: an HTML page, a soft block (see "Cadence" and "Stop and clear").
   - Otherwise it goes to the file's reader, whose outcome is the try's: `read`, `partlyRead`, `shapeChanged` or `unusable`.
6. **Recording the try** (`recordAttempt`, with its rules in `src/attempts.ts`), in one transaction:
   - the outcome, the alerts, the failure count and back-off, and any stop;
   - the raw body, written to file storage together with the row that points to it, so no stored file is ever left that nothing points to;
   - for the countdown file, the sighting;
   - for content to store, a pending store. The content does not yet count as read, and its hash is not yet the stored content's.

   **Order of answers.** Answers can arrive out of order: the three reads in the last three seconds overlap, and so can a minute read and a run by hand.
   - A block or a rate-limit answer always stops the source and alerts, in whatever order it arrives.
   - Soft blocks are counted for the source by when each request was started, not by when its answer was recorded, so the third in a row stops the source in whatever order they arrive (see "Stop and clear").
   - Any other outcome counts only if no newer try has been recorded, except a `Retry-After`: a stale 5xx or 429 that asks to wait still counts, and the later of the stored not-before time and the one it asks for is kept, under the same 30-minute ceiling.
   - Content older than the newest content recorded is stale and stores nothing; it keeps its raw body and sighting.
   - A newer answer with content replaces a pending store, so the newest request's content wins. A newer failure does not.

   **If recording fails**, as storing the raw body might, the try is recorded again without its body. The original outcome still counts, and a block or a rate-limit answer still stops the source. If the answer had content that was not already stored, that content is not stored this time and the maintainer is alerted with `notStored`. An answer without content, or whose content is already stored, raises no `notStored`, and keeps its own outcome. If even the second record fails, a block or a rate-limit answer is still written, from the outcome alone (`recordRefusal`): the stop and its alert, and the file's tried time, bad-try count and any not-before time its `Retry-After` asks for. A soft block is written the same way, and counts towards the source's soft blocks in a row, so the third stops the source even then; a successful read still resets that count. Only then does the job fail.
7. **Storing what it gave.** Whether an answer needs storing is decided when it is recorded, against what is stored then, not by the job before its request. A job that took the content for unchanged, and so did not read it, reads it when told to store it. The store steps write the records, split so that every write is within Convex's limits (see "What is stored"). Each step first checks that its store is still the pending one, and stops if a newer answer with content has replaced it. Every step marks the record as being written (`batchInProgress`) before it writes. `finishStore` then completes the store and clears the mark. Only then does the answer count as read, its hash as the stored content, and its time as `lastGoodAt`.

   **When a store does not complete:**
   - A store that fails is an outcome of its own, `notStored`, alerted like any other, and the last good data stays.
   - A store that never finishes, because Convex runs an action at most once and never retries it, stays pending. The watchdog gives it up after 10 minutes with a `notStored` alert.
   - Either way the stored content's hash is unchanged, so the next try of that content reads it and stores it, and the maintainer is told it recovered.
   - The stored hash always describes what the records hold. A store of a file that read only partly clears it, because the records then hold no whole answer's content. So the next readable answer is stored, even one equal to what was stored before.
   - The mark stays set as well. The next answer stores its content even if that content is the stored content: the records may since have been partly overwritten. So a record returns to complete with whichever readable content comes next, one that reads in full or partly; an answer that does not read stores nothing and leaves it incomplete.

Which records an answer stores follows the table in "Source readers" above:

- A file that reads replaces the last good data.
- A file that partly reads adds or updates the entries that read, and keeps every other one.
- Any other outcome leaves the last good data as it is.

A stored entry is never deleted. When a file that reads in full no longer has an entry, the entry is marked `listed: false`.

The mission list repeats a `link` (`globalstarfm15` on 2026-11-14), so an entry is keyed by its `link` together with its occurrence: 0 for the first entry with that link, 1 for the second. Both entries are kept, and the mission detail is fetched once per link.

### Cadence

`planFetches` in `src/spacex/cadence.ts` decides the cadence, and its tests cover each edge. The planner runs every minute and records each run it completes. After planning, it skips runs until the next time anything can fall due. That time is reset when an answer is recorded or a stop is cleared. A stored next time more than an hour ahead is not believed, since every cadence is shorter, and the planner plans anyway.

| File | Cadence | Why |
|---|---|---|
| Countdown file | Every 10 minutes. Every minute from one hour before T-zero until the live window closes. Once a second in the last 3 seconds. Every minute during a hold | As data-sources.md requires. The fastest cadence any mission in the file needs applies |
| Mission detail, per mission in the countdown file | Hourly. Every 5 minutes inside the mission's live window | An Upcoming mission's detail changes rarely. Inside the live window, SpaceX may switch the vehicle tracker on, and only the detail says so |
| Mission list | Hourly. Every 10 minutes while the countdown file names a mission the stored list lacks | It joins a countdown entry (`correlationId`) to its `link`. A mission appears in the countdown file days before T-zero, and `missionStatus` lags by hours anyway |
| Vehicle tracker | Every minute while a mission is Active inside its live window and its detail says `vehicleTrackerEnabled: true`. Otherwise never | The tracker file names no mission. Its samples are 60 seconds apart |

**The live window.**
- It opens one hour before T-zero.
- It closes at the latest event on the mission detail's post-launch timeline, which stands in for the last planned event of the boosters, stages and ships until the flight model names them. For Flight 15 that is T+22:32:34.
- With no post-launch timeline, it is taken to close 3 hours after T-zero.
- It is clamped at 48 hours after T-zero, comfortably above Flight 15's 22.5 hours. A detail whose timeline reaches further raises one `liveWindowClamped` alert for that value. Without the clamp, a timeline entry at 999:59:59, which reads cleanly, would hold the one-minute cadence for 41.7 days.

**The last three seconds.**
- They are not covered by a cron job that runs every second all month.
- The planning run that first finds T-zero less than 2 minutes ahead schedules three reads with `ctx.scheduler.runAt`, at T-zero minus 3, 2 and 1 seconds. It records that T-zero so later runs do not schedule them again; a new T-zero gets its own three.
- Each read checks at run time that the mission still has that T-zero, with no hold and no failing file, and otherwise makes no request.
- None are scheduled during a hold, or while the countdown file is backing off, and none for a moment before the file's not-before time.
- In the local run's tests they reach the stand-in about 3, 2 and 1 seconds before T-zero (2983, 1990 and 993 ms).

**A hold**, meaning `TZeroPaused` is `true` inside the live window, keeps the minute cadence. During a hold the tracker is not read.

**No T-zero known:** every 10 minutes, and no reads for the last three seconds.

**Back-off.** It applies to the file, or the mission's detail, that failed:
- After the third try in a row with no usable answer, the interval is at least 2 minutes, then 4, then 8, at most 10. Every outcome but `read`, `partlyRead` and `notStored` counts, so a storm of server errors or timeouts counts, and so does an HTML block page sent with status 200.
- Inside a live window the ceiling is 2 minutes, not 10. There the countdown file is the timing source and a hold reaches viewers up to a minute late anyway; two minutes still cuts a failing server's load in half, and Launch Library 2 is the fallback for timing.
- A `Retry-After` on a 5xx or a 429 that asks for longer is honored up to 30 minutes. It sets the file's not-before time, before which no request of any kind is made for it. One rule holds for every try, in whatever order tries are recorded: only a successful read (`read` or `partlyRead`) moves a not-before time earlier; any other try keeps the later of the stored time and the one it asks for. Meanwhile, for that file: the planner schedules nothing earlier, the reads in the last three seconds included, and the job's gate refuses any request, one run by hand included.
- The first good answer returns the file to its normal cadence.
- **A soft block.** An HTML page sent with status 200, or a redirect, may be a block that does not say so. Each counts as a bad try and is alerted for its file (`unusable` once, `failing` after three), and backed off. The third in a row across the source's files stops the source (see "Stop and clear"), so a stray error page is ridden out and a real challenge page ends fetching within a few minutes, rather than being read again every 2 minutes inside a live window for as long as it lasts.
- So a storm of 503s moves the countdown file from every minute to every 2 minutes after the third; a `Retry-After: 300` holds the next try back for 5 minutes; and the first good answer restores the minute cadence. The local run's tests show each of these.

**The clock.** If the clock jumps back, the planner corrects what it stored:
- A file whose last scheduled time is in the future is due at once, and scheduling it corrects the time.
- A not-before time more than 31 minutes ahead cannot have come from a `Retry-After`: that is the 30-minute ceiling, plus a minute's allowance for a difference between the clocks of the function that wrote it and the one that reads it. It is ignored by the planner and the gate alike, and the planner clears it.

**The caps:**
- The planner considers every listed countdown entry, up to the reader's 1,000, and plans for the 50 whose T-zero is nearest to now, past or future; those without a T-zero come last.
- Of those, it plans the mission details of at most 10 missions per run, nearest T-zero first.
- A read in the last three seconds looks up its own mission by `correlationId`.

### Alerts

The rules are `afterTry` and `afterStore` in `src/source-state.ts`. Each file keeps its own alert state, and each mission's detail keeps one.

**Conditions:**
- **Refusal.** A `rateLimited` or `blocked` outcome raises an alert and stops the source, in whatever order answers arrive. If the source is already stopped, it raises nothing more; that happens to a try that was under way when another file was refused.
- **Soft blocks.** The third soft block in a row across the source's files raises one `softBlocked` alert, for the file that gave the third, and stops the source (see "Stop and clear"). If the source is already stopped, it raises nothing.
- **Answer.** A `shapeChanged`, `partlyRead` or `unusable` outcome raises an alert when the condition differs from the one already open. The condition is its kind together with the fields that differ, or, for an unusable answer, the cause: not UTF-8, not JSON, too large, or not a JSON value. Counts, sizes and what a field held are not part of it, so an answer whose length varies on every try is one condition.
- **Failure.** Each `notFound`, `redirected`, `serverError`, `otherStatus` or `networkFailure` outcome counts. The third in a row raises one `failing` alert.
- **Store.** A failure to store raises `notStored`, and so does a store the watchdog gives up after it was begun and never finished, or a try whose raw answer could not be recorded. It ends only when a store succeeds.

**How conditions behave:**
- **Recovery.** The first `read` closes every open condition but a store failure, and raises `recovered` for each.
- **Kept apart.** The four classes are kept apart: a file can be failing while its last answer's shape change is still open, and the two are separate alerts.
- **Returning conditions.** A condition that returns within 6 hours of closing does not raise a new alert. Its earlier alert counts one more occurrence (`occurrences`, `lastRaisedAt`) and is offered for delivery again, and so does its earlier `recovered`. A shape that changes and recovers ten times in an afternoon is therefore two alerts, each counted ten times.
- **Daily cap.** At most 10 alert rows are created per subject per UTC day. A subject is a file, one mission's detail, or the source itself. The cap holds wherever a row is created (`applyAlerts` with `capAlert`): a first alert, a repeat that finds no earlier row, a recovery, a clamped live window, a raw budget and a stall. The next creates one `tooMany` row, and nothing else that day; the file's state still shows its latest outcome. Three groups of kinds are always created, and counted (`UNCAPPED_ALERT_KINDS`):
  - Blocks, rate limits and the stop after three soft blocks (`softBlocked`). Each needs a stop cleared by hand before it can happen again.
  - Stops and clears made by hand.
  - Stalls. A stall means nothing is being read, so it must never hide behind the cap. The watchdog raises one only when a stall starts, and runs every 5 minutes, so there are at most 288 a day for each of its two kinds. Its recoveries stay capped.

  So these too are bounded.

**Alerts about the source as a whole:**
- **Stalls.** The watchdog raises `stalled` when fetching is on and the source is not stopped, and either the planner had not completed a run in the 5 minutes before the start of the previous minute (cron runs may be skipped, or the planner may fail on every run; the watchdog does not read later runs, which a planner run overlapping it may be writing, so this is judged 1 to 2 minutes back and its alert can come one watchdog run later), or no file has been tried in over 45 minutes, longer than the slowest cadence, its back-off and the longest `Retry-After` honored. It raises `recovered` when the stall ends. Nothing watches the watchdog: if its own cron runs stop, no stall is reported.
- **Raw budgets.** A file's raw answers raise `rawBudget` once at 80% of its budget, and once when the budget is reached (see "What is stored").
- **Stops made by hand.** `sourceStops:stop` and `sourceStops:clear` raise `stopped` and `stopCleared`.

Alerts are stored in `alerts` with `deliveredAt: null`, and emailed to the maintainer as described in "Email to the maintainer". An alert is marked delivered only once Resend accepts its email, or when it is marked seen by hand.

`alerts:undelivered` lists the most urgent first, and within each level the most recently raised first:

| Level | Kinds |
|---|---|
| 0 | `blocked`, `rateLimited`, `softBlocked`, `stalled` |
| 1 | Anything to look at |
| 2 | `recovered` and `stopCleared` |

So a block is shown ahead of any number of older alerts. Checking by hand is described under "Settings".

**Nothing prunes the alerts table yet.** Its growth is bounded by the cap. Each subject creates at most 11 rows a day: 10 alerts and one `tooMany`, plus its blocks and rate limits and the stops and clears made by hand, each of which needs a person. The subjects are the three files, each mission detail read that day (at most 10 a planning run, about 5 in practice), and the source itself. At about 10 subjects that is at most 110 rows a day, about 40,000 a year at about 0.6 KB each, or 24 MB, if every subject reached its cap every day. A repeat updates its row and adds none. `alertDays` keeps one small row per subject.

### Email to the maintainer

Alerts reach the maintainer by email through Resend's HTTP API, on Resend's free plan ([ADR 0006](../../docs/adr/0006-alerts-reach-the-maintainer-by-email-through-resend.md)). Delivery runs apart from fetching, in `convex/alertEmail.ts`, with its rules in `src/alert-email.ts`. A failure to send cannot stop, delay or fail a fetch, the record of a try, or a stop: no fetch job waits on an email, and nothing on the email side runs in the transaction that records a try. Recording an alert only marks its own row as waiting for an email (`awaitingEmail`), and the next delivery run finds it by that index.

**What Resend offers**, as Resend's own pages gave it on 2026-11-14:

- Pricing, <https://resend.com/pricing>: the free plan is limited to 100 emails a day and 3,000 a month.
- Daily quota and rate limit, <https://resend.com/docs/api-reference/rate-limit>: the daily quota applies only to the free plan and is counted per UTC calendar day; the default rate limit is 10 requests a second per team, and past it the answer is a `429`, with `retry-after`.
- A verified domain, <https://resend.com/docs/dashboard/domains/introduction>: without one, Resend sends only test emails, from `onboarding@resend.dev` to the account's own address. The project's domain, `openlaunchtracker.org`, is verified with Resend, and alerts are sent from an address on it.
- The endpoint, <https://resend.com/docs/api-reference/emails/send-email>: `POST https://api.resend.com/emails`, with `from`, `to` and `subject` required and `text` optional, authenticated with `Authorization: Bearer <key>` and a `User-Agent` header (<https://resend.com/docs/api-reference/introduction>).
- Idempotency, <https://resend.com/docs/dashboard/emails/idempotency-keys>: an `Idempotency-Key` header of up to 256 characters, kept for 24 hours; a repeat with the same key and payload gets the same response without sending the email again, and one with a different payload a `409`.

The request is made with plain `fetch`, not the Convex Resend component (`@convex-dev/resend`). The component would add a dependency and a component with its own tables and queue, and the policy needed here (urgent alerts at once, an hourly digest, a daily ceiling, a failure recorded on the alert) would still have to be written on top of it; one `POST` is about 60 lines. With no dependency added, the workspace's release-age rule does not arise.

**Settings.** The first three are needed together; with any missing or malformed nothing is sent, alerts are stored as before, and `alerts:undelivered` says which in its `emailDelivery` line. The fourth, `ALERT_EMAIL_ENVIRONMENT`, is optional and never stops an email. Each delivery run reads them afresh, so a change needs no deploy.

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | A Resend API key, 1 to 200 printable characters without spaces. A key with "Sending access" only is enough. It is read only inside the action that sends, never passed in a function's arguments, and never written to a log line, an alert, an error or a stored document: an error is kept as its HTTP status and Resend's error `name` alone. |
| `ALERT_EMAIL_TO` | The one address alerts go to. |
| `ALERT_EMAIL_FROM` | The sender: an address, or a name and an address in angle brackets, on the project's domain, verified with Resend: `Open Launch Tracker <alerts@openlaunchtracker.org>`, the form both deployments use, or the address alone, `alerts@openlaunchtracker.org`. Both forms are accepted. |
| `ALERT_EMAIL_ENVIRONMENT` | Optional: the deployment's environment, named in every alert email's subject so that the development and production deployments' alerts can be told apart in one inbox: `staging` on the development deployment and `production` on the production one. It must be 1 to 24 letters, digits or hyphens, so that it cannot break a subject or pass for part of one. Unset, a cloud deployment's own name is used instead, taken from `CONVEX_CLOUD_URL`, the deployment's address, which Convex gives every deployment (for `https://example-deployment-123.convex.cloud` the name is `example-deployment-123`); a local deployment's address names none, and its subjects name no environment. A malformed value is refused, not used, and the deployment's name used instead; the `emailDelivery` line of `alerts:undelivered` says so. It never stops an email, as a malformed `PROJECT_URL` never stops an alert. |
| `RESEND_BASE_URL` | Optional, for tests: where Resend's API is. Unset means `https://api.resend.com`. Trailing slashes are stripped. Anything other than that origin or a loopback address (`127.x.x.x`, `localhost` or `[::1]`, `http` or `https`) is refused, and nothing is sent. |

They are set like the fetching settings, for example `pnpm exec convex env set ALERT_EMAIL_TO <address>`; see "Switching email on" below.

**What is sent, and when.**

- **At once, one email each:** the kinds the daily cap never holds back (`UNCAPPED_ALERT_KINDS`): `blocked`, `rateLimited`, `softBlocked`, `stalled`, `stopped` and `stopCleared`. Each goes at the next delivery run, within 5 minutes. A stop is already in place when its alert is raised, so waiting for the run loses nothing, and a run every minute would read the waiting alerts five times as often.
- **In a digest, at most one an hour:** everything else (`shapeChanged`, `partlyRead`, `unusable`, `failing`, `notStored`, `recovered`, `tooMany`, `liveWindowClamped`, `rawBudget`). A digest goes once the oldest alert waiting for one has waited an hour, and no sooner than an hour after the last digest; with nothing waiting, none goes. It lists at most 40 alerts, oldest first; the rest wait for the next.
- **A daily ceiling of 30 emails** per UTC day, retries not counted again. Resend allows 100 a day and 3,000 a month on the free plan; 30 a day is at most 900 a month, under a third of either, which leaves room for test sends and for retries, and keeps the monthly total safe even if every day reached the ceiling. The ceiling is counted per deployment: each keeps its count in its own database (`alertEmailState`) and cannot see another's. The development and production deployments send through one Resend free account, so at their ceilings the two send at most 60 a day and 1,800 a month, inside the free plan's 100 a day and 3,000 a month. In a normal day there are a handful: each urgent kind needs the maintainer, or a watchdog stall, before it can recur, and the digest is at most 24. The 30th email of the day is kept for one notice, "More alerts are waiting; delivery resumes tomorrow", sent only when something could not go; everything else waits in the store, and is sent from 00:00 UTC, urgent alerts first.
- **Each email** is plain text. The subject says which deployment sent it, what happened and to which file, mission detail or the source. It begins with a bracket holding the product's name and the environment, `[Open Launch Tracker staging]`: the environment is `ALERT_EMAIL_ENVIRONMENT`, or else the cloud deployment's own name, and where neither is there, as on a local deployment, the bracket is `[Open Launch Tracker]` alone. Its three forms, with `staging`: an urgent alert's, `[Open Launch Tracker staging] SpaceX countdown file: blocked by SpaceX`; a digest's, `[Open Launch Tracker staging] 2 alerts about SpaceX's files: unusable answers`; and the notice that the day's ceiling is reached, `[Open Launch Tracker staging] More alerts are waiting; delivery resumes tomorrow`. A subject is cut to 150 characters in all. It is fixed when the email is created, so a retry resends the same subject, and an email created before the setting changed keeps the one it had. The body gives the alert's message, when it was raised in UTC (and how many times, if more than once), what the jobs did about it (such as "Fetching from SpaceX has stopped until you clear the stop."), and the exact command to run next, from this README: `sourceStops:current` and `sourceStops:clear` for a stop, `pnpm exec convex env remove SPACEX_FETCHING` for a stall, `sourceStops:stop` for anything that is not urgent, and `alerts:undelivered` always. Each command begins `pnpm exec convex`, run from this folder, so the CLI is the version the repository's lockfile pins. An email's text is fixed when it is created, so an email created before a push keeps the commands it had. A message can quote what SpaceX sent (a few characters of a changed field, a `Location`, a mission's `link`); in an email every such text is cut to a bounded length (600 characters for a message, 40 for a `link`) and anything but printable ASCII becomes `?`. No body or header from SpaceX is put in an email otherwise.

**Delivery state.**

- An email is created once, its content fixed, in `alertEmails`, and the alerts it carries are marked with it (`emailId`) and no longer wait (`awaitingEmail`). A delivery run tries at most 10 emails, 250 ms apart, within Resend's 10 requests a second.
- An alert is marked delivered (`deliveredAt`) only after Resend accepts its email. An alert raised again while its email was on the way is not marked; it is offered again.
- A `429`, a `5xx`, a `409` for a concurrent request with the same key, or no answer within 15 seconds is retried after 1, 5 and then 15 minutes (or as long as `Retry-After` asks, up to an hour), at most 4 tries in all. Any other answer, such as a refused key, is not retried. An email that fails is recorded as `failed` with its last error, and each alert it carried gets `emailFailure`, which `alerts:undelivered` shows: the listing remains the fallback. Such an alert is not emailed again unless it is raised again, so nothing loops.
- **Sending twice is avoided** by Resend's idempotency key, `alert-email/<the email's id>`, the same on every try of one email. If a send succeeds but recording it fails, or the action dies, the email stays claimed until its 2-minute lease runs out; the next run tries it again with the same key, and Resend, which keeps keys for 24 hours, answers as before without sending it again. A claim counts as a try, so an email whose sends keep dying still ends as `failed` after 4.
- The listing's `emailDelivery` line says whether delivery is on, and how many emails were created today; when delivery is on, it also says which environment subjects name, if any, and whether `ALERT_EMAIL_ENVIRONMENT` was refused.

**Cost.** The cron job starts a delivery run every 5 minutes, 8,640 calls a month, and an idle run reads one small document and three short index ranges. Each try of an email costs an action, a mutation and, for a retry, one more run: at the ceiling, with every email tried 4 times, at most 30 × 4 × 3 calls a day, about 11,000 a month more. So a normal month costs under 10,000 calls, 1% of the free 1,000,000, and the worst about 20,000. Composing reads only the alerts waiting for an email (`by_awaiting_email_and_time`), at most 200, only while one waits, and not at all once the day's ceiling is reached; most of the time none waits, and a run reads one index entry to find that out.

**Switching email on.** Both deployments have email switched on, with the environment named in their subjects. For a new deployment:

1. With a Resend account on the free plan (<https://resend.com>, no card), add the project's domain, `openlaunchtracker.org`, in Resend's dashboard and verify it as the dashboard directs.
2. In Resend's dashboard, under API keys, create a key with "Sending access" only. Copy it once; Resend shows it only then.
3. Before setting the key, mark the alerts already stored as seen, if they are not wanted by email. Alerts raised since this version of the functions was deployed are marked as waiting for an email even while the settings are unset, so otherwise up to 29 of the oldest urgent ones go out at the first delivery run, and the rest in digests. Alerts stored by an earlier version have no such mark and are never emailed: they stay in `alerts:undelivered` until marked seen. Use the current time in milliseconds, and repeat while it reports `more`:

   ```sh
   pnpm exec convex run alerts:markAllDelivered '{"raisedBefore": 1794700000000}'
   ```

4. Set the three settings on each deployment that is to send alerts. The key is best pasted into the Convex dashboard, under the deployment's environment variables, so that it stays out of the shell's history; the command works too:

   ```sh
   pnpm exec convex env set ALERT_EMAIL_TO '<the address alerts should go to>'
   pnpm exec convex env set ALERT_EMAIL_FROM 'Open Launch Tracker <alerts@openlaunchtracker.org>'
   pnpm exec convex env set RESEND_API_KEY '<the key>'
   ```

5. Name each deployment's environment for the subjects, `staging` on the development deployment and `production` on the production one, in the Convex dashboard or with:

   ```sh
   pnpm exec convex env set ALERT_EMAIL_ENVIRONMENT staging
   ```

   Unset, the subjects name the deployment by its own name instead, which also tells the two apart.

6. Send a test: a stop run by hand and its clear are each emailed at the next delivery run. With SpaceX fetching off this changes nothing else:

   ```sh
   pnpm exec convex run sourceStops:stop '{"source": "spacex", "reason": "test of alert email"}'
   pnpm exec convex run sourceStops:clear '{"source": "spacex"}'
   ```

   Two emails should arrive within five minutes. Then check that `pnpm exec convex run alerts:undelivered '{}'` reports email delivery as on, and lists neither alert. If one shows `emailFailure`, its error says why (`HTTP 403 validation_error`, for example, if Resend refuses the address).

To switch email off, remove the key: `pnpm exec convex env remove RESEND_API_KEY`. Alerts are then stored as before.

### Stop and clear

"Stop on a block, a rate-limit response or a request to stop" stops the whole SpaceX source, all four files. They share one host and one operator, so a refusal of one file is taken as a refusal of all four.

- **How a stop is stored.** A stop is a document in `sourceStops` with `clearedAt: null`. It is written in the same transaction as the try that saw the 429, 401, 403 or 451, or the third soft block in a row. It can also be written by hand with `pnpm exec convex run sourceStops:stop '{"source": "spacex", "reason": "..."}'`, for example when SpaceX asks by email for fetching to stop.
- **Three soft blocks in a row.** A soft block is a redirect, or an HTML page sent with status 200 (`isSoftBlock`). Three in a row, across the source's files and with no successful read between them, stop the source exactly as a 429 or a 403 does: a stop only a clear by hand ends, and one `softBlocked` alert that the daily cap never holds back. A successful read (`read` or `partlyRead`) of any of the source's files resets the count; a network failure, a 5xx or any other outcome neither counts nor resets it.
  - **Where the count lives.** It is per source, not per file (`afterSourceTry` in `src/source-state.ts`). A read writes only its own file's state, in the patch that records the try anyway: `lastReadTriedAt`, the request time of the newest read of that file. The source's `sourceSoftBlocks` document, one per source, is written only when a soft block counts, in the same transaction as that try, and when a stop is cleared. It holds `countFrom`, the request time of the latest clear (or of the newest read as seen when a soft block was last counted), and the request times of the newest soft blocks, at most three. When a soft block arrives, the newest `lastReadTriedAt` of any file is looked up by its index, and the count is the number of soft blocks requested after both it and `countFrom`. So repeated reads, and the ten mission-detail jobs a planning run can start at once, never write that one document.
  - **In whatever order.** Because both are request times, the count is the same in whatever order answers are recorded: a read requested before newer soft blocks does not reset them, and a soft block requested before a newer read does not count. A count reached before a slower, older read is recorded still stops the source; once stopped, only a clear by hand ends it.
  - **When a try cannot be recorded.** The fallback (`recordRefusal`) counts a soft block, and notes a read's request time on its file's state, from its outcome alone, so the third still stops the source and a read still resets the count.
- **What a stop does.** While a stop is in place, the planner schedules nothing and every job returns without a request. Both say so in their result.
- **How a stop is cleared.** A stop is cleared only by hand, once the cause is dealt with:

  ```sh
  pnpm exec convex run sourceStops:current '{"source": "spacex"}'
  pnpm exec convex run sourceStops:clear '{"source": "spacex"}'
  ```

  Clearing sets `clearedAt`, raises a `stopCleared` alert, resets the soft-block count, and makes the planner plan at its next run. The stop document stays as history. A `Retry-After` from the source is shown in the stop's reason, but nothing clears a stop automatically.

### What is stored

Every record is split so that no document, array, argument or write can exceed Convex's limits, whatever a reader accepts. The limits come from the [Limits](https://docs.convex.dev/production/state/limits) page:

- 1 MiB per document;
- 8,192 items per array;
- 16 MiB of arguments per function;
- 16 MiB written per mutation;
- strings must be well-formed Unicode.

The readers reject text that is not well-formed Unicode as a shape difference. Messages that quote a file, such as differences and reasons, have any lone surrogate replaced before they are stored.

| Record | How it is stored | Why it fits |
|---|---|---|
| Countdown file | One `spacexCountdown` document per mission entry, all written in one mutation | At most 1,000 small entries (the reader's cap) |
| Mission list | One `spacexMissionList` document per mission, written in batches of at most 1,000 missions and 4 MiB. Each is stamped with the try that listed it, and a last step unlists, 1,000 at a time, those the answer lacked | An entry is at most nine fields of at most 2,000 characters, about 54 KB. The reader's 20,000 missions take 20 batches or more |
| Mission detail | A `spacexMissionDetails` head (webcasts, tracker switch, timeline lengths, a hash of the whole detail), and the timelines in `spacexMissionDetailTimelines`, 100 entries a document, written together in one mutation | An entry's description is at most 2,000 characters, at most 6,000 bytes, and its time at most 75, so a chunk is under 700 KB. An answer is at most 1 MiB (its size limit), and what is stored from it is no larger, so one mutation writes at most about 1 MiB |
| Vehicle tracker | A `spacexVehicleTracker` document for its state, which keeps the last "on" header when it goes off. A `spacexTrackerVehicles` document per vehicle with its `current` sample, stored apart from its trajectory, so a new current sample never rewrites the trajectory. The trajectory is in `spacexTrackerSampleChunks`, at most 1,000 samples a document, under a generation (`planTrajectoryWrite`). It is unchanged when its hash is the same. When the stored samples are the unchanged start of the new ones and the new ones are later in time, only those are appended, as new chunks of the same generation. Otherwise it is rewritten under a new generation. Chunks are written in batches of 4 MiB and then pointed to | A sample is about 200 bytes, so a chunk is at most about 200 KB. Chunks of earlier generations are deleted, 20 at a time, and a chunk left by an append that never finished is replaced, not duplicated |
| Raw answers | `spacexRawAnswers`, each distinct content once, with its body in file storage | File storage has no per-file limit; a body is at most 8 MiB |

| Table | What it holds |
|---|---|
| `spacexFileStates` | One document per file, and one per mission for the mission detail. It records when the file was last scheduled and last tried (`lastTriedAt`, and `contentTriedAt` for the newest answer with content), and what the last try gave (`lastOutcome`), with at most 20 groups of differences. `pendingStore` is a store begun and not finished; `storedSha256` and `storedVersion` are the content and request whose store last completed; `batchInProgress` marks a store in several steps under way. `lastGoodAt` is when an answer last read in full and was stored. `storedFetchedAt` and `storedChangedAt` are when the stored data was last fetched and last changed, and `lastStaleAt` when a stale answer last arrived. It also holds the last answer's SHA-256, the bad tries in a row, `notBefore` from `Retry-After`, and the alert state. A mission detail's document also holds what the cadence needs from it. The countdown file's document holds the T-zeros whose final reads are scheduled |
| `spacexMissionList` | The latest good mission list, one document per entry |
| `spacexMissionDetails`, `spacexMissionDetailTimelines` | The latest good detail of each mission, by its exact `link`. Each timeline entry holds `id`, `time` as SpaceX wrote it, `missionClockSeconds` and `description`. Every deployed version has required both, so no stored entry lacks `id` or `time` |
| `spacexCountdown` | The latest good countdown file, one document per mission entry |
| `spacexVehicleTracker`, `spacexTrackerVehicles`, `spacexTrackerSampleChunks` | The tracker's state and each vehicle's latest sample and trajectory |
| `spacexRawAnswers`, `spacexRawBudgets` | Raw successful answers, with first and last time seen and how often; and the bytes kept per file |
| `spacexCountdownSightings` | Every try of the countdown file, in order: when it was tried and answered, its outcome, its raw answer, whether it was a read in the last three seconds, and whether it was stale |
| `sourceStops`, `sourceSoftBlocks`, `alerts`, `alertDays`, `spacexPlanner`, `spacexPlannerRuns`, `spacexWatchdog` | Stops; each source's soft blocks in a row; alerts with their counts and urgency; the alert rows each subject created today; the planner's next time, its last completed run and since when fetching has been on (its `stallsOpen` is no longer written); the planner's runs, one document for each of 8 slots, the one for the minute each run was in; and the watchdog's open stalls |

### Reading what is stored

A store written in several steps can be read half done: the mission list is written in batches and then unlisted, and a tracker's trajectory is written in chunks before its vehicle points to them. The rule for anything that reads what is stored is:

- **A record is complete** when a store of it has finished (`storedVersion` is set), none is pending (`pendingStore` is `null`), and no store has written rows that its `finishStore` has not confirmed (`batchInProgress` is `null`). Then every row returned comes from the store named by `version`.
- **The same rule for every kind.** It holds for the countdown file and mission details, which one mutation writes, as much as for the mission list and the tracker. Every store step sets `batchInProgress` before it writes, and only a finished store clears it.
- **A store that failed, or was stopped part-way,** leaves `batchInProgress` set until a later store of that file finishes. Meanwhile the record reads as incomplete, even after the watchdog gives up the pending store. The next answer stores again, even content already stored, so the record comes back.

That rule is code, in `convex/spacexData.ts`. Each of its internal queries returns a complete record, or `{complete: false}`, so the change that computes and publishes never deals with batches or generations:

| Query | Returns |
|---|---|
| `spacexData:countdown` | The listed countdown entries |
| `spacexData:missionList` | One page of the listed missions (`paginationOpts`, as Convex's `paginate` takes). Every page carries `version`, the request whose content is stored; a caller reading every page checks that it is the same on each, and starts again if not |
| `spacexData:missionDetail` | One mission's detail, timelines joined |
| `spacexData:vehicleTracker` | The tracker's state and its listed vehicles' current samples |
| `spacexData:trackerTrajectory` | One vehicle's whole stored trajectory, only the chunks its vehicle points to |

"Stores everything" in operations.md is taken to mean the following for raw answers (`rawRetention` and `rawBudgets` in `src/spacex/storing.ts`):

- **Countdown file: every distinct content, and every time it was seen.** The spec's first open risk is that how the file behaves through a hold, a scrub and a liftoff has not been observed. Each distinct answer is kept once, and each try is a row in `spacexCountdownSightings` that points to it, so the file can be replayed as it was seen.
- **Mission detail: every distinct content.** A mission's plan as published, small and rarely changed.
- **Vehicle tracker: every distinct content.** Its samples are the only Tracked positions SpaceX gives, and whether the latest answer holds everything earlier ones did is unknown.
- **Mission list: only the latest content.** At 2,849,666 bytes, a copy for every change would use 1 GB in a year if the list changed daily. Its records are kept in `spacexMissionList`.

A raw answer that did not read is kept like any other, so the maintainer can see what changed.

**Raw budgets.** These are bytes of file storage per file, measured from what is kept. They total 720 MB of the free plan's 1 GB, leaving room for the other sources. Convex counts backups in the same file storage figure ("Includes user files and backups" on the Limits page). The budgets do not count backups, so any backup kept must fit in what is left:

| File | Budget |
|---|---|
| Countdown file | 300 MB |
| Mission detail | 100 MB |
| Vehicle tracker | 300 MB |
| Mission list | 20 MB |

At 80% the maintainer is alerted once. When a budget is reached, new raw copies of that file are no longer kept and the maintainer is alerted. Each content is still recorded once as a row, with its hash and times, but without a body, and records are still read and stored. Nothing kept is ever deleted to make room: the countdown file's copies are what the hold and scrub study needs, and only the maintainer decides what goes.

### The free plan

These are the free-plan limits designed against, as read on 2026-11-14:

- From [Limits](https://docs.convex.dev/production/state/limits):
  - 1,000,000 function calls a month. Scheduled executions count as function calls.
  - 20 GB-hours of action compute a month.
  - 0.5 GB of database storage.
  - 1 GB of database I/O a month.
  - 1 GB of file storage.
  - 1 GB of data egress a month, defined as "serving user files, accessing user files inside functions, and generating and restoring backups". The bytes an action receives from `fetch` are not named in it.
  - 64 MiB of memory per action in the Convex runtime.
- From the [pricing FAQ](https://www.convex.dev/pricing/faq): the free plan does not bill, but a deployment that stays over its limits "may return HTTP errors". The Starter plan bills beyond the same allowance, so the free plan must be the one in use, and it is.

**Function calls**, for a month with a launch every 3 days. The real `planFetches` was run once a minute over 30 days, with 10 launches. Each mission is in the countdown file from 10 days before T-zero until 1 day after, and has a T-zero from 3 days before. Each read costs three calls: the action, `beforeFetch` and `recordAttempt`. An answer whose content changed costs more:

| File | Extra calls | Which |
|---|---|---|
| Countdown file, mission detail | 2 | A store step and `finishStore` |
| Mission list | 3 or more | One batch per 1,000 missions, the unlisting step and `finishStore` |
| Vehicle tracker | 4 | `storedTrajectories`, a chunk batch, `finishTracker` and `finishStore` |

The planner costs 43,200 calls a month and the watchdog 8,640. Email delivery adds under 10,000 in a normal month, and at most about 20,000 (see "Email to the maintainer"). Computed from the three scheduled jobs' intervals, the scheduled jobs alone come to 60,480 calls a month, 6.0% of the 1,000,000: the planner's 43,200, the watchdog's 8,640 and the delivery run's 8,640. The Launch Library 2 planner's cron job adds 8,640 more, on or off, and its requests about 1,300 while it is on, about 1,600 at SpaceX's recent pace ("Its cost on the free plan" under "The Launch Library 2 fetch job"). Its stall watch adds 8,640, on or off ("Its stall watch"); the generation job's trigger about 19,700 while `GENERATION_SCHEDULED` is `on`, at most about 21,600, and 8,640 while it is off ("On a schedule: the trigger" under "The generation job"). While SpaceX fetching is on, Convex can still retry the watchdog's try in a slot where a planner run that plans, or a job's recording, writes a file's state at the same moment (see "Known limits"). Retried once in every slot, that would be 8,640 more, 69,120 in all, 6.9%; in the slots where the planner plans, at the share of runs that plan in the simulated month, 20,873 of 43,200, it is about 4,200 more, about 64,700 in all, 6.5%.

| Missions like | Reads | Calls, unchanged answers | Calls if every answer changed | Share of 1,000,000 |
|---|---|---|---|---|
| Falcon 9: last event T+1 h, tracker off | 8,614 (5,400 countdown, 30 in the last three seconds, 720 list, 2,464 detail) | 77,682 | 95,630 | 7.8–9.6% |
| No post-launch timeline (3 h live window), tracker off | 9,914 | 81,582 | 102,130 | 8.2–10.2% |
| Flight 15: last event T+22:32:34, tracker on for every mission | 36,144 (17,030 countdown, 30 final, 720 list, 4,834 detail, 13,530 tracker) | 160,272 | 260,340 | 16–26% |

**Database I/O** (1 GB a month). The figures below are estimates of document sizes, not measurements.

| Part | Arithmetic | Total |
|---|---|---|
| Planner runs that plan | 20,873 × 8 KB | 167 MB |
| Planner runs that stop early, each reading and writing two documents, its own and its minute's slot | 22,327 × 0.6 KB | 13 MB |
| Watchdog runs | 8,640 × 2 KB | 17 MB |
| Tries | 36,144 × 4 KB | 145 MB |
| Mission list changes, if the list changes 5 times a day | 150 × about 0.6 MB (an index read and a write per mission) | 90 MB |

That is about 430 MB of the 1 GB for the worst row, before the vehicle tracker. Two more jobs add about 17 MB for the Launch Library 2 stall watch ("Its stall watch") and, for the generation job's trigger with stage 2 on, about 0.19 GB expected and about 0.29 GB at most, growing each month with the launches and the list it reads ("On a schedule: the trigger" under "The generation job"): about 0.64 GB expected and about 0.74 GB at most in all, before the vehicle tracker.

**The vehicle tracker's database traffic is an estimate, and the largest unknown.** The real trajectory length, and whether one answer's trajectory is the start of the next, are unknown until a tracker file is captured during a mission. The one copy with data, the Internet Archive's, is from a ship that had already come down.

| Case | Per answer | Per 22.5-hour live window (1,350 answers) |
|---|---|---|
| The trajectory grows by appending, one sample a minute: its current sample is rewritten, one small chunk is added, and the vehicle and state documents are read and written | About 5 KB for each vehicle | About 7 MB a vehicle; the worst row's 13,530 tracker reads make about 70 MB a month |
| The trajectory is rewritten on every answer, because its earlier samples change: at about 1,350 samples of about 200 bytes, 270 KB is written, and as much of the old generation is read to delete it | About 0.55 MB for each vehicle | About 0.74 GB a vehicle, more than half the month's 1 GB |

In the second case, one mission with the tracker on would use most of the free database traffic. So the first captured tracker file is to be looked at before fetching is switched on for a mission with the tracker enabled.

**Storage over a year:**

| Store | What | A year |
|---|---|---|
| Database | Countdown sightings | 51 MB at the worst row's 17,060 tries a month × about 250 bytes |
| Database | Mission list records | About 0.3 MB |
| Database | Mission details, with their timeline chunks | About 0.7 MB |
| Database | Everything together | Under 60 MB of the 0.5 GB |
| File storage | Mission list, latest only | 2.85 MB |
| File storage | Mission details | About 17 KB × 5 versions × 120 missions = 10 MB |
| File storage | Countdown file, if its content changes about 20 times a launch | 5 MB |
| File storage | Countdown file, at worst (every try distinct) | 430 MB, held to its 300 MB budget |
| File storage | Vehicle tracker | Unknown, and held to its 300 MB budget |

**Action compute.** How Convex meters the Convex runtime is not stated for the free plan. At 64 MiB times wall-clock time, with each read under a second, the worst row uses about 0.6 GB-hours of the 20. If every read waited out its full time limit, it would use about 3 GB-hours.

The scheduled publisher's own figures, and the total with every job, are in "Its cost on the free plan" under "The scheduled publisher": about 0.23 GB of database I/O a month expected, 0.33 GB at most; with the other jobs about 0.88 GB expected and about 1.08 GB with every figure at its most, over the 1 GB.

### Defaults that can be changed

Each of these is a default, open to change:

| Decision | Default |
|---|---|
| Whether the countdown file is read every minute for the whole of a long live window, such as Flight 15's 22.5 hours after T-zero | Yes, as data-sources.md says, up to the 48-hour clamp. The alternative is a shorter cap after T-zero, such as 3 hours, after which the 10-minute cadence applies |
| What a hold that outlasts the live window does | The cadence falls back to every 10 minutes once the live window, measured from the held T-zero, closes. A hold normally ends with a new T-zero, which opens a new live window. The alternative is to keep the minute cadence for as long as `TZeroPaused` is `true` |
| The raw retention budget | 300 MB for the countdown file, 100 MB for mission details, 300 MB for the vehicle tracker and 20 MB for the mission list. Past a budget, raw copies stop and nothing is deleted |
| Whether a mission with the vehicle tracker on is fetched before a captured tracker file shows its trajectory's size and how it changes | Only `SPACEX_SCHEDULED_FILES` prevents it, by leaving the vehicle tracker out, as fetching starts (see "Conditions for fetching from SpaceX"). See "The free plan": if the trajectory is rewritten on every answer, one such mission uses most of the month's database traffic |
| Whether an empty countdown file, or a much shorter mission list, may replace what is stored | It does today. An empty countdown file reads as no entries, and every stored entry is unlisted. A mission list that reads in full with fewer missions unlists the rest; only an empty list is a shape change. Nothing is deleted, and the raw answer is kept. The alternative: treat a countdown file that suddenly empties, or a list that loses more than a set share of its missions, as a shape change, keeping what is stored and alerting the maintainer |

### Conditions for fetching from SpaceX

- **When scheduled fetching may be switched on.** Only once all of these hold: the deployment exists; the handler-sequence tests have run against a real Convex backend, for which Convex's free local backend counts (see "Run the tests against a local backend"), except the seven sequences in which a job stops part-way through a store, or a try or the email state cannot be written, which run on the in-memory stand-in only, since a real backend does not refuse those writes; alert delivery works there (see "Email to the maintainer"); and the recording of SpaceX's files made during Flight 15's return on 2026-11-14 has been read for how the files behave. All of these hold.
- **In stages.** Fetching starts with the mission list and the countdown file only (stage 1, `SPACEX_SCHEDULED_FILES` set to `countdown,missionList`), and adds the mission details (stage 2, `countdown,missionList,missionDetail`) once those run cleanly. The vehicle tracker stays off until a captured tracker file shows its trajectory's size and how it changes ("The free plan"). What each deployment runs is in "Deployments".
- **Soft blocks.** An HTML page sent with status 200, or a redirect, may be a site's way of refusing without saying so. Three in a row, across the source's files and with no successful read between them, stop the source exactly as a 429 or a 403 does; one is ridden out. See "Stop and clear".
- **The User-Agent** names the project and a version, `OpenLaunchTracker/0.1`, built by the code, and adds the project's address, ` (+<address>)`, only when `PROJECT_URL` provides a well-formed `https` one. No domain is written into the code. See "Settings".
- **Alerts** reach the maintainer by email through Resend's free plan, from `Open Launch Tracker <alerts@openlaunchtracker.org>` on the project's verified domain, with a key with "Sending access" only: urgent alerts within 5 minutes, the rest in at most one digest an hour, at most 30 emails a day for each deployment. Both deployments' alerts reach one inbox, so each subject names the deployment that sent it, inside the subject's bracket after the product's name, `[Open Launch Tracker staging]`, from `ALERT_EMAIL_ENVIRONMENT` or else the cloud deployment's own name. See "Email to the maintainer" and [ADR 0006](../../docs/adr/0006-alerts-reach-the-maintainer-by-email-through-resend.md).

### Known limits

- **The soft-block count can be off by one when answers arrive out of order.** It is kept by request time so that it does not depend on the order answers are recorded, which has a cost the review measured. If two soft blocks are counted and then a third arrives before a read that was requested between them has been recorded, the source stops with only two in a row in request order. If a read is recorded before an older third soft block, that soft block does not count, and a stop that request order would give is missed until the next soft block. A recording mutation that committed but whose reply was lost is recorded again without its body, and can count one soft block twice.

- **A superseded store raises no alert of its own.** A store begun and cut short (by a job stopped part-way, say) can be superseded by a newer answer whose content was already stored. That newer content wins and is stored, so nothing is lost, but the maintainer is not told that the earlier store was cut short.
- **Each tracker append is its own small chunk.** A trajectory that grows by one sample a minute becomes about 1,350 chunk documents per vehicle over a 22.5-hour live window. Reading a whole trajectory then reads that many documents. The read cost has not been measured.
- **Orphaned chunks.** Chunks a rewrite wrote under a newer generation, in a tracker store that never finished, are never read, but they are not deleted either.
- **While fetching is on, the watchdog can still conflict with a planner run that plans.** Both cron jobs fire at the same instant, and Convex retries a mutation that read a document a concurrent mutation wrote. So the watchdog reads neither the planner's document, `spacexPlanner`, once a planner run sits in the slots it reads (see below), nor a slot a planner run overlapping it can be writing, and keeps its open stalls in `spacexWatchdog`; a planner run that does not plan, every run while fetching is off, never conflicts with it. `test/handler-sequences.test.ts` checks this, and `test/real-backend/` checks it on Convex's local backend. But a planner run that plans also writes files' states (`lastScheduledAt` and the countdown file's `finalReadsScheduledFor`), and so does a job that records a try, and the watchdog reads every file's state. That matters only in a watchdog run that itself changes something: Convex retries only a transaction that writes, and a patch that leaves a document as it was is no write. On the local backend, in a slot where the planner schedules a read, a watchdog run that changed nothing was never retried in 100 rounds, and one that closed a stall each round was retried 54 to 63 times in each of ten such runs (the test asserts only that it was retried at least once). A watchdog run changes something only when a stall starts or ends, or it gives up a store, so this is rare. The planner itself can be retried by a job recording a try at the same moment, and in rare cases a planner or watchdog run gives up with `OptimisticConcurrencyControlFailure` after Convex's own retries; that costs one cron run, not data. Nothing is lost, but it costs calls (see "Function calls" under "The free plan"). Removing it would take the planner's fields out of the files' states, into documents of the planner's own.
- **The watchdog reads the planner's document whenever no planner run sits in the slots it reads,** those of 2 to 6 minutes back, not only just after the tables were added, as the code's comment says: on a fresh deployment, in the first minutes after the planner's runs start, and during a planner stall. On a fresh deployment and in those first minutes, a watchdog run that writes something, as it does when a stall starts, can be retried when an overlapping planner run writes that document; during a stall no planner run writes it. This is an observation from a trial run while the real-backend suite was written, and no test checks it: before the suite put planner runs in those slots, every planner run in a fresh test fell in the current minute, and the one watchdog retry seen on the planner's document came from that. It costs a call in those minutes only.
- **The handler tests have run on Convex's local backend, not on a cloud deployment, and not all of them.** The handler-sequence tests in `test/` drive the real handlers on an in-memory stand-in (`test/fake-convex.ts`), which follows the schema's indexes and undoes a mutation that throws, but does not check argument validators, document sizes or write counts, and runs functions one after another. On 2026-11-16 the sequences ran through the real functions on Convex's local backend (`test/real-backend/`, "Run the tests against a local backend"), and all 26 tests passed. The sequences in which a job dies part-way, or a try or the email state cannot be written, are still run on the stand-in only: on a real backend a mutation can be made to fail only by changing the code. The cloud's own limits and scheduler were not exercised, and the cron jobs were left out of that run, so that the tests start every planner and watchdog run themselves.
- **A partly read answer is stored again on every identical answer.** A partly read store clears the stored hash, so the same partly read content is read and written again each time it is fetched, until a whole answer reads. The cost is a store per try for that file.

### Still to come

- The other sources' jobs: GCAT and Space-Track; and CelesTrak's second phase, for a followed payload in its first hours ("What it does not do yet" under "The CelesTrak job").
- Removing superseded trajectory files from the bucket, which needs a delete in the R2 client ("Retention" under "The publisher").
- The rules for holds, scrubs and liftoff checked against recorded launches. Version 1 is written and has seen one liftoff ("Live timing: `src/live-timing/`").
- A retention rule for raw answers once real sizes are known.
- Removing `data/settings.json` once no build publishes missions ("The table and `data/settings.json`" under "The table of mission settings").

## The Launch Library 2 fetch job

One job asks Launch Library 2 for SpaceX's launches, upcoming and previous, checks each answer with its reader, and stores what reads, in the manner of the SpaceX fetch jobs above: the same rules for each try, the same alerts, stops and soft-block count, and the same User-Agent, for Launch Library 2 as a source of its own. The data-sources spec ("Launch Library 2" in [data-sources.md](../../docs/spec/data-sources.md)) gives what the source is used for.

It fetches from the main service, `https://ll.thespacedevs.com`, not the development mirror. Which deployment fetches is in "Deployments".

**Who reads what it stores.** Its planner reads the stored launches' scheduled T-zeros to tell whether a live window is open (see "Cadence, and the hourly limit"). The generation job reads the stored launches, matches each to a SpaceX mission ("Matching a launch to a SpaceX mission" under "Modules that are not functions") and takes a fallback T-zero from a matched launch ("The generation job"); the status composer, and through it the publisher, takes Launch Library 2's timing through the countdown interpreter ("The status composer"); and the CelesTrak job reads each stored launch's designator, and for its skip rule the launch's name, mission name, type and orbit, to choose what to ask ("The CelesTrak job"). Taking outcomes from a launch is a later change. Nothing reads the raw answers below.

### Its functions

| Function | What it does |
|---|---|
| `launchLibrary2:fetchLaunches` (`{"query": "upcoming"}` or `{"query": "previous"}`) | The job: one request for one query, reporting `{fetched: true, outcome, summary}` or `{fetched: false, reason}`, as a SpaceX job does. It makes no request, and says why, when fetching is off, the source is stopped, the query's not-before time (from `Retry-After`) has not come, or the deployment has made its most requests in the last hour |
| `launchLibrary2Schedule:plan` | The planner, run by a cron job every five minutes. While fetching is off it returns at once without touching the database. Otherwise it gives up any store begun and never finished, with a `notStored` alert, as the SpaceX watchdog does, and schedules the queries that are due: twice an hour each while a stored launch's T-zero puts now inside a live window, twice a day each otherwise |
| `launchLibrary2Schedule:watch` | The stall watch, run every 5 minutes by a cron job, and by hand. It raises `stalled` once when a query has gone untried for longer than its limit while fetching is on and the source is not stopped, and `recovered` once when the queries are tried again (see "Its stall watch"). While fetching is off it returns at once without touching the database, and while the source is stopped it writes nothing |
| `launchLibrary2Records:beforeFetch`, `recordAttempt`, `recordRefusal`, `storeLaunches`, `finishStore` | The gate with the hourly count, then what the job records after its request, as `spacexRecords` does for SpaceX (see "Each try" above) |

Run one by hand as for SpaceX, such as `pnpm exec convex run launchLibrary2:fetchLaunches '{"query": "upcoming"}'`; a run by hand counts towards the hourly limit like any other request.

The decisions are pure functions in `src/launch-library-2/`: `fetch-settings.ts` (the settings), `requests.ts` (the queries, their addresses and the time and size limits), `cadence.ts` (the cadence and the hourly limit), `stall.ts` (what counts as a stall), `kept-fields.ts` (the allow-list of what is kept of an answer, and which links are SpaceX's own) and `stored-values.ts` (the Convex validators). Recording a try and storing what it gave use the same `src/attempts.ts` and `src/source-state.ts` as the SpaceX jobs.

### Its settings

| Variable | Value |
|---|---|
| `LAUNCH_LIBRARY_2_FETCHING` | `on` switches fetching on. Unset, or any other value, means off, as for `SPACEX_FETCHING`. A fresh deployment, a local one included, has it unset and makes no request. |
| `LAUNCH_LIBRARY_2_BASE_URL` | Optional: the origin to fetch from. Unset (or empty) means the main service, `https://ll.thespacedevs.com`. Set it to `https://lldev.thespacedevs.com` to point a deployment at the development mirror, which The Space Devs say has "no rate limits and a limited, stale data set" and "should be used during development and testing, but never in production"; its record of Starship Flight 15 was stale on 2026-11-15. The same rules as `SPACEX_BASE_URL` apply: `https` with no path, `http` only for a loopback address, redirects never followed. A value that breaks them is refused, and nothing is fetched. |
| `PROJECT_URL` | Shared with SpaceX: the User-Agent is the one the code builds (`src/user-agent.ts`), `OpenLaunchTracker/0.1`, with ` (+<address>)` when `PROJECT_URL` holds one. The Space Devs suggest `<AppName>/<Version> (<ContactInfoOrWebsite>)`, so their staff can reach the project; `PROJECT_URL` gives the address. |

Each job and each planning run reads them afresh, so a change takes effect within five minutes, with no deploy. `alerts:undelivered` says in its `launchLibrary2Fetching` line whether fetching is on, from where, and at what cadence, or which setting stops it.

### Cadence, and the hourly limit

The Space Devs' FAQ allows "up to 15 API calls per hour (per IP)" without an account. The job stays well inside that:

| | As coded | Where |
|---|---|---|
| The queries | `launches/upcoming/` and `launches/previous/` of API 2.3.0, each with `lsp__name=SpaceX&mode=detailed&limit=10` and `ordering=net` (upcoming) or `ordering=-net` (previous), and `format=json` | `requests.ts` |
| Cadence | Between missions, each query every 12 hours, so 4 requests a day. Inside a live window, each query every 30 minutes, so 4 requests an hour, at slots anchored to T-zero: T-zero + 2 minutes + a whole number of 30 minutes, from an hour before T-zero (below). From 3 hours after a stored launch's T-zero with no final status yet, each query hourly, 2 requests an hour, until a final status or 24 hours after T-zero. The second of a pair is scheduled 30 seconds after the first | `QUERY_INTERVAL_MS`, `LIVE_QUERY_INTERVAL_MS`, `LIVE_SLOT_AFTER_T_ZERO_MS`, `liveSlotAnchor`, `liveSlotAtOrBefore`, `HOURLY_QUERY_INTERVAL_MS`, `queryIntervalMs`, `launchCadence`, `REQUEST_SPACING_MS` in `cadence.ts` |
| The live window | From one hour before a stored launch's scheduled T-zero until its status is final ("Launch Successful" or "Launch Failure", `isFinalStatus` in `src/live-timing`), or 3 hours after T-zero, whichever comes first. Before T-zero a final status is not read | `isInsideLiveWindow` and `launchCadence` in `cadence.ts` |
| Hourly limit | At most **6** requests in any 60 minutes, per deployment, whoever starts them | `MAX_REQUESTS_PER_HOUR` in `cadence.ts` |
| Time and size limits | 30 seconds; 4 MiB | `requests.ts` |

**The hourly count is enforced in code before every request.** `launchLibrary2Records:beforeFetch` counts the deployment's requests started in the last 60 minutes, from `launchLibrary2Requests`, and, if fewer than 6, writes a row for this request in the same transaction, before the request is made; at 6 it refuses, and the job makes no request and says until when. Because the count and the row are one transaction, two jobs at once cannot both pass the limit. Every request counts, whatever it gives, a failure or a refusal included; a run by hand counts. The planner schedules no more than the limit leaves, and the gate checks again when the job runs. A request time ahead of the clock, which only a clock that jumped back can leave, counts too, which holds requests back rather than letting more through. Rows older than an hour are deleted, 20 at a time, as requests are made.

**Why 6.** The planner needs 4 an hour inside a live window: each of the two queries every 30 minutes. A fifth can count when a request made 60 minutes before is still, by a fraction of a second, inside the hour: requests are about 30 minutes apart, not exactly, as runs start a little early or late. A month simulated with the real `planLaunchLibrary2Fetches` (below, "Its cost on the free plan") agreed: never more than 4 in any 60 minutes with runs exactly five minutes apart, and 5 with each run and request moved by up to 0.4 seconds. 6 leaves room for runs by hand and for a retry, and keeps the development and production deployments, if both were switched on, at 12 of the 15 together.

**What else may share the address.** The limit is per IP, and the count is per deployment: neither deployment can see the other's requests, and nothing in this code can see requests from anyone else. Requests from Convex's cloud leave from addresses Convex chooses; whether other Convex customers' deployments share them is not stated in anything the project has read, and has not been checked. If anyone else's requests from the same address use up the 15, Launch Library 2 answers 429, and the job stops the source and alerts the maintainer (below), which is the safe outcome. No other job of this project calls Launch Library 2.

**Why this cadence.** The spec allows reading this source at most once every 5 minutes inside a live window and once an hour otherwise. The job reads by condition instead, twice a day between missions and twice an hour during a mission, taken as inside a live window: that is enough for a fallback T-zero and outcomes, at about 262 to 312 requests a month against the 1,440 of an hourly cadence ("Its cost on the free plan").

**What "inside a live window" means here.** The live window opens as the glossary's does, an hour before T-zero. The T-zero is the `scheduledTZeroMs` of the launches this job has stored in `launchLibrary2Launches`, from either query's answers, so telling a window takes no request. The planner does not match a stored launch to a SpaceX mission, so its last planned event is unknown: the window closes at the stored launch's final status, or 3 hours after T-zero, whichever comes first (`launchCadence`), and hourly turns follow while no status is final, to 24 hours after T-zero. Any SpaceX launch the job has stored opens a window, Starlink included, since the MVP has every SpaceX mission. Each planning run reads, by the index `by_scheduled_t_zero`, at most 10 stored launches whose T-zero is from 24 hours back to an hour ahead, each with whether its status is final, and asks each query every 30 minutes if one is in its window, hourly if one is in its hourly turns, and every 12 hours otherwise, and so with no launch stored at all. The stall watch reads only those from 3 hours back, which can hold a window open. A query is due 5 seconds before its interval has fully passed, so a planning run a few seconds early does not push a request five minutes later.

**After a launch.** Each query is read every 30 minutes after T-zero until a final status, then twice a day again; with no final status by 3 hours after T-zero, hourly until one comes, giving up 24 hours after T-zero. On a normal launch that makes fewer requests than a fixed window would. A final status is "Launch Successful" or "Launch Failure", by id and name; "Payload Deployed" and "Launch in Flight" are not final; a partial failure is in no saved answer, so its id and name are not known and it is not taken as final, and a launch that ends with one is read hourly to 24 hours after T-zero, at most 42 requests more. The hourly limit of 6 and its gate hold: the hourly turns and another launch's window together ask at most 6 an hour (`cadence.test.ts` plans two days every 5 minutes and checks it). USSF-317's night on 2026-11-21 showed it: reads every 30 minutes from 03:23 to 06:53 UTC, "Launch in Flight" read at 04:23:31, "Launch Successful" at 06:53:30, then every 12 hours.

**The live reads are anchored to T-zero.** Inside a live window each query is due at the slots of the launch that anchors them: T-zero + 2 minutes + a whole number of 30 minutes, from an hour before T-zero, so T-0:58, T-0:28, T+0:02, T+0:32 and on to the window's close (`LIVE_SLOT_AFTER_T_ZERO_MS`, `liveSlotAtOrBefore`). Without the anchor the first read after T-zero would land anywhere from 0 to 30 minutes after it, by the phase of the twice-a-day turns. The planner runs on the five-minute marks, so the read after T-zero is started 2 to 7 minutes after it, whatever T-zero's second: for NROL-136's T-zero of 12:16:00 on 2026-11-22, at 12:20:00 and 12:20:30. The 2 minutes leave Launch Library 2's editors time to report the liftoff (USSF-317's "Launch in Flight" was written 56 seconds after it). Where several launches are inside their windows, the one with the latest T-zero anchors the slots (`liveSlotAnchor`). A query last scheduled before the anchor's window opened, at the twice-a-day turns or on another launch's slots, waits a full 30 minutes from then, so the window's first slot is skipped when that read was less than 30 minutes before it; inside the window, a slot is skipped only when the query was scheduled less than 10 minutes before it, as after a T-zero moved, which keeps the gap under the stall watch's live limit of 45 minutes. The hourly turns after 3 hours, and the end at 24 hours, stay 60 minutes after the last schedule. The 2 minutes, the anchor and the 10 are the project's choices. **No more requests.** `cadence.test.ts` runs the planner every 5 minutes over 37 hours for one launch, at T-zeros on 4 seconds across the planner's five minutes, the twice-a-day turns at each quarter hour of their 12 hours, and a final status at T+1 h, T+2:05 or never: 576 runs, each with the same number of requests as 30 minutes after the last schedule gave, or fewer, never more than 6 in any hour, and a read 2 to 7 minutes after T-zero.

**Back-off.** A query that fails is asked again at its next turn, 30 minutes or 12 hours later. A `Retry-After` on a 5xx or a 429 sets its not-before time, up to 30 minutes, as for SpaceX, and nothing is requested for it before then.

### Each try, and what is kept of an answer

A try runs as a SpaceX file's does ("Each try" above), with these differences:

1. **The gate** is the settings, then `beforeFetch` (the stop, the not-before time and the hourly count). With fetching off the job returns before touching the database.
2. **The request** sends the User-Agent, never follows a redirect, and has the time and size limits above. An answer that is not a success is classified by its status alone, as in the SpaceX table, and never read.
3. **Only the fields the project uses are kept.** A successful body is decoded as UTF-8 and parsed as JSON, and `keptAnswer` keeps of it only the fields on an allow-list (`kept-fields.ts`): the page's `count`, `next` and `previous`, and of each launch exactly the fields the reader reads ("Launch Library 2" under "Source readers"), which are those the match, the fallback T-zero and the outcomes are to use. Of `info_urls` and `updates` it keeps only entries whose link is SpaceX's own, and of each only that link: no comment, no editor. Everything else is left out, at any depth, whatever Launch Library 2 adds: among it the editors' usernames and pictures, the crew, the webcasts' titles and descriptions, agencies' `administrator` and images' `credit`. A kept field holding a value of another type than expected keeps its type but not its contents (a string becomes `""`, an object `{}`, a list `[]`), so the reader still reports the change. The kept answer is written out again as JSON, and it alone is hashed, read and stored: the body as received is never stored. A body that is not JSON cannot be reduced, so it is not kept; only its hash, size and times are recorded. An HTML page sent as a success is a soft block, as for SpaceX.

   Run over three answers saved on 2026-11-15, the kept answers hold none of the 12 crew members' names, none of the 7 editors' usernames, none of the 16 `administrator` values and no `credit` field; the 5 of the 22 credit values that still appear as text are organizations' names (SpaceX, X, USSF, Amazon, Amazon Leo) within launch and mission names and in Launch Library 2's own page addresses. The only hosts left in them are `spacex.com`, `www.spacex.com` and, in `next` and `previous`, `ll.thespacedevs.com`. All 207 launches still read in full.
4. **Recording and storing** follow `src/attempts.ts` exactly as for SpaceX: the try is recorded with its outcome, alerts, back-off and any stop, then the launches are stored, then the store is finished. A store that fails or never finishes is `notStored`, alerted, and the next try of that content stores it again.

### What is stored

| Table | What it holds |
|---|---|
| `launchLibrary2QueryStates` | One document per query, with the same fields for recording and storing as `spacexFileStates` (`src/attempts.ts`), its last scheduled time and its alert state |
| `launchLibrary2Launches` | One document per launch any answer has given, keyed by Launch Library 2's id, holding the reader's value ("Launch Library 2" under "Source readers"), which holds no field that names a person. A page is not the whole database, so a launch a later answer leaves out is kept as it was; nothing is unlisted or deleted. A launch is written only when it changed, and never by an answer requested before the one that last changed it |
| `launchLibrary2RawAnswers` | Each query's latest distinct answer, reduced to the fields kept (above), with its body in file storage, kept as the SpaceX mission list's is ("latest only": every older content of the query is deleted when a new one is kept), with first and last time seen and how often. An answer requested before a try already recorded does not replace it |
| `launchLibrary2Requests` | One row per request in the last hour, for the hourly limit |
| `launchLibrary2Watchdog` | One document, the stall watch's own: since when it has seen fetching on, its latest run that saw it on, since when its runs have seen a live window open (`liveWindowSeenSince`, absent between missions, and optional so documents written before it match), and the stall it has raised and not yet seen end. Only the watch writes it, and only on a run that finds fetching on and the source not stopped; the planner and the job never read it |

A launch is stored whole in one document. As read from the three answers of 2026-11-15, a launch is about 1.3 KB of JSON on average and 2.0 KB at most, and an answer of 10 launches reduced to the fields kept is about 15 KB, against about 0.55 MB as received. A launch larger than Convex's 1 MiB per document fails its store, which is alerted as `notStored`, and the last good data stays.

**No raw budget.** With two queries, the latest answer of each, and a size limit of 4 MiB, file storage holds at most 8 MiB, and about 30 KB at the answers' expected size.

### Alerts, stops and soft blocks

Launch Library 2 is a source of its own, `launchLibrary2`, beside `spacex`, in `sourceStops`, `sourceSoftBlocks` and `alerts`. Everything under "Alerts" and "Stop and clear" above applies to it as to SpaceX, with its two queries in place of SpaceX's files:

- A 429, or a 401, 403 or 451, stops the source, with an alert, until it is cleared by hand; so do three soft blocks in a row across its two queries. A stop of one source does not stop the other.
- Its alerts carry `source: "launchLibrary2"` and the query as `file`, are capped per query and per source as SpaceX's are per file, and are emailed as SpaceX's are. Their subjects name the query and the source, such as `[Open Launch Tracker staging] Launch Library 2 previous SpaceX launches: rate-limited by Launch Library 2`, and their bodies give its own commands.
- It is stopped and cleared by hand with:

  ```sh
  pnpm exec convex run sourceStops:stop '{"source": "launchLibrary2", "reason": "..."}'
  pnpm exec convex run sourceStops:current '{"source": "launchLibrary2"}'
  pnpm exec convex run sourceStops:clear '{"source": "launchLibrary2"}'
  ```

SpaceX's alert keys and daily counts are unchanged, so a SpaceX alert raised before this change is still found by its repeats.

### Its stall watch

`launchLibrary2Schedule:watch` tells the maintainer when the job has stopped trying, as the SpaceX watchdog does for SpaceX ("Alerts" above). **A cron job runs it every 5 minutes**, so what it raises is emailed with no one running it.

**What it watches.** A query has stalled when it has not been tried, by any request whose try was recorded, failing or not, for longer than its limit, while fetching is on and the source is not stopped (`findStall` in `src/launch-library-2/stall.ts`). A failing try is not a stall: it raises its own alert, as under "Alerts". The limits are the project's starting values, each one turn missed with room for what can delay a turn when nothing is wrong:

| | Limit | Why |
|---|---|---|
| Between missions | **13 hours** without a try (`STALL_MS`) | Each query is asked every 12 hours. A `Retry-After`, at most 30 minutes from its try, ends long before the next turn; the planner runs every 5 minutes and spaces the two requests 30 seconds apart; and the hourly limit, filled by runs by hand, can hold a due query back for up to an hour. The hour covers all but that last: with runs by hand filling the hourly limit, the planner's period and the 30-second spacing come on top of its hour, so the worst case is about 13 hours 5 minutes, past the limit, and such runs can raise a stall ("Its known limits"). The countdown interpreter (`src/live-timing/`, which the status composer calls) takes a Launch Library 2 read as too old only after 24 hours 5 minutes, so a stall is raised hours before a page could treat the read as too old |
| Inside a live window | **45 minutes** without a try, counted from the latest of the last try, the window's opening, and the watch's first run that saw the window open (`LIVE_STALL_MS`) | Each query is asked every 30 minutes. A `Retry-After` of the most honored, 30 minutes, ends at most 31 minutes after the try, and the planner's next run, up to 5 minutes on, asks it, with the second request 30 seconds later: about 36 minutes. 45 leaves room for one planner run late or skipped as well. The interpreter takes the read as too old at 65 minutes inside a live window, so a stall is raised before a page treats it as too old, when the last try read. Counting from the opening means a query last asked hours before, between missions, has not stalled the moment the window opens. Counting from the watch's first run that saw it open does the same for a window learned late: an answer that stores a launch brought forward, or one the stored data missed, can show a window that opened over 45 minutes ago, and the other query, asked at the planner's next run, has not stalled meanwhile. It costs up to one of the watch's periods, 5 minutes once scheduled, before a stall inside a window is raised |

The live window is the planner's, told from the same stored launches by the same index (`liveWindowOpenedAt`, from `liveWindow` in `src/spacex/cadence.ts`). Since when the watch has seen one open is kept with its own time (`watchTimeAfter`, below): it ends at a run that sees none, and starts again with that time. The launch's `changedAt` is not used: an upcoming answer keeps changing it, so a stalled previous query would never be caught. A query whose not-before time is still ahead waits for its `Retry-After`, and has not stalled; a not-before time further ahead than any `Retry-After` honored, which only a clock that jumped back leaves, does not hold it. Fetching off, or a stop in place, is never a stall.

A limit of 70 minutes inside a live window would tell the maintainer no sooner than the page shows the read as too old. 45 is used instead: the interpreter's 65 minutes allow a turn missed, and inside a live window the maintainer gains most from hearing of a stall before a page does. The cost is that one try lost, such as a job stopped by a deploy before it recorded anything, raises a stall, which the next turn, 30 minutes on, closes.

**How it tells a stall from fetching having been off.** The planner records nothing while fetching is off, so the watch judges only over time it has seen itself (`watchTimeAfter`). It keeps, in `launchLibrary2Watchdog`, since when it has seen fetching on, with no stop, at runs at most 15 minutes apart (`MAX_WATCH_GAP_MS`, three runs of its five-minute cron job); after a longer gap it starts that time again, since fetching may have been off meanwhile. It calls nothing a stall until it has seen fetching on for 10 minutes (`SETTLE_MS`), counted from that time or from when the source's last stop was cleared, whichever is later: once fetching comes on or a stop is cleared, the planner's next run, within 5 minutes, asks every query that is due. So switching fetching on, or clearing a stop, after a long time raises nothing, and a planner that never runs afterwards is reported 10 minutes after the watch first sees fetching on.

**Once per stall.** It raises `stalled`, for the source as a whole (`{source: "launchLibrary2", file: null}`), when a stall starts, naming each query and the limit it passed, and nothing more while that stall lasts; a query that stalls meanwhile joins it. It raises `recovered` once nothing is stalled and every query it named has been tried since it was raised. While fetching is off or the source is stopped it writes nothing, and a stall it raised stays open until fetching is on again and the queries are tried. These are the existing kinds, emailed as any other: `stalled` at once, in an email of its own, and `recovered` in the hourly digest. With the environment `staging`, the stall's email reads:

```text
Subject: [Open Launch Tracker staging] Launch Library 2 source: fetching has stalled

Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches have not been tried in over 13 hours, while fetching is on and the source is not stopped. The planner may not be running, or the job may fail before it records a try: see the deployment's logs.

When: 2026-11-15 01:05:00 UTC
About: Launch Library 2 source

What the jobs did: Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches are late: they have not been tried within their limits. Fetching is still switched on and the last good data is kept. The stall watch tells you once each has been tried again.

What to do next:
Read the deployment's logs in the Convex dashboard. To switch fetching off:
  pnpm exec convex env remove LAUNCH_LIBRARY_2_FETCHING
```

With one query late, the line names it alone: `Launch Library 2 previous SpaceX launches is late: it has not been tried within its limit. ... The stall watch tells you once it has been tried again.` SpaceX's stall emails keep their own text. The recovery is a digest line, `Launch Library 2 source: recovered`, with the message `Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches are tried again.` Both texts are checked in `test/launch-library-2-job.test.ts`.

**Run it by hand** on a deployment, from this folder:

```sh
pnpm exec convex run launchLibrary2Schedule:watch '{}'
```

It answers `{watched: false, reason}` while fetching is off or the source is stopped, and otherwise `{watched: true, finding, reason, stallOpen, alerted}`, where `finding` is `fine`, `stalled`, or `settling` when a query is past its limit but the watch cannot yet call it a stall: it has not yet seen fetching on for 10 minutes, or, inside a live window, the 45 minutes are passed only when counted from before its first run that saw the window open. Run by hand, a first run, or one more than 15 minutes after the one before, starts its time again, so between missions a stall older than that is reported only by a second run 10 to 15 minutes after the first. Inside a live window it takes longer: the first run that sees the window starts its count of the 45 minutes, so a stall is reported only by runs at most 15 minutes apart that span more than 45 minutes, and until then a run answers `settling` for a query untried for over 45 minutes inside the window, its reason naming the query, when the watch first saw the window open, and the time before which nothing is called a stall. A stall it raises is emailed at the next delivery run, as any urgent alert is.

**Scheduled.** `crons.ts` has the entry "watch Launch Library 2 reads", every 5 minutes, which runs on every deployment the functions are pushed to; on one where `LAUNCH_LIBRARY_2_FETCHING` is not `on`, each run returns at once and touches nothing. **To stop it quickly,** remove the line from `crons.ts` and push; or remove `LAUNCH_LIBRARY_2_FETCHING`, which stops it at once with no push, and stops fetching from Launch Library 2 with it (`pnpm exec convex env remove LAUNCH_LIBRARY_2_FETCHING`).

Its cost: 288 runs a day, 8,640 function calls a month, 0.9% of the free plan's 1,000,000, on or off; while fetching is off a run reads nothing. While fetching is on, a run reads the two query states (about 0.76 KB each), the source's stop and its last cleared stop by index (about 0.3 KB each while there are any), its own document (about 0.15 KB), and inside a live window the stored launches near now (about 1.55 KB each, one as a rule), and writes its own document at every run, as `lastWatchedAt` moves: about 1.8 KB read and 0.15 KB written a run between missions, about 17 MB a month of the 1 GB, and under 1 MB more for 10 live windows; an estimate from those sizes, not a measurement on Convex. It makes no request. Its writes are its own document and its alerts, which the planner and the job read only when they raise an alert of their own; it reads the query states, which the planner and the job write, so a run that writes can be retried by Convex when one of them writes at the same moment, at the cost of a call.

**Worst-case emails a day, scheduled.** A stall that names a query must close before another can name it, and closes only once that query has been tried after the stall was raised; a new stall then needs it untried for more than its limit again. So stalls naming one query are more than its limit apart:

- Between missions, more than 13 hours apart: at most 2 a UTC day per query (24 / 13 = 1.8), so at most 4 urgent emails a day for the two queries, and at most 4 recoveries, which go in the hourly digest, at most 24 digests a day for everything.
- In one live window of 4 hours, from T-1:00 to T+3:00: the first no sooner than 45 minutes after it opens, then more than 45 minutes apart, so at most 5 per query (just after 45, 90, 135, 180 and 225 minutes), at most 10 urgent emails and 10 recoveries for the two. The two queries are asked together, 30 seconds apart, so a stall of the job or the planner names both at once, and a launch day's figure is at most about 5, plus a stall between missions.
- If every hour of a day were inside a live window, at most 32 a day per query (1,440 / 45), 64 for the two: the daily ceiling of 30 emails per deployment ("Email to the maintainer") holds it to 29 and the notice that more are waiting.

A real stall that is fixed gives one urgent email and one line in a digest.

### Switching it on

Before it: alert email works on the deployment; the deployment's Convex team is on the free plan; and the deployment runs the code with this cadence. If two deployments fetch, together they may ask 12 an hour of the address's 15. Then:

```sh
pnpm exec convex env set LAUNCH_LIBRARY_2_FETCHING on
```

To fetch from the development mirror instead, also `pnpm exec convex env set LAUNCH_LIBRARY_2_BASE_URL https://lldev.thespacedevs.com`. To switch it off, `pnpm exec convex env remove LAUNCH_LIBRARY_2_FETCHING`.

### Its cost on the free plan

- **Requests.** Between missions, 2 queries twice a day for 30 days make 120 requests. A live window of 4 hours asks each query 8 times, at T-0:58 to T+2:32, or from T-0:28 when the last twice-a-day read was less than 30 minutes before T-0:58, so 16 or 14; the 12-hour turns then restart from the window's last request, so a window adds about 14 to 15 to the 120. A window closes at the launch's final status: USSF-317's came at our read of T+2:33, so 16; one at T+1:00 makes 10. A launch with no final status by T+3 h adds 2 an hour to T+24 h, at most 42 more, which only a partial failure or an editor's delay leaves. A month with a launch every 3 days (10 windows) makes about 120 + 10 × 14.2 = 262, and one at SpaceX's pace from 2025-07-17 to 2026-11-13, a launch every 2.34 days (13 windows), about 120 + 13 × 14.8 = 312; at most, with every launch of the month left without a final status, about 640 to 810 a month. The hourly cadence this replaced would make 1,440. These figures come from simulations, not kept in the repository, that called the real `planLaunchLibrary2Fetches` every five minutes over 30 days, with launches every 3 or 2.34 days at four times of day, and counted the requests: 260 to 262 with a launch every 3 days and 298 to 312 at SpaceX's pace, at most 5 in any hour. The script behind the SpaceX figures under "The free plan" is not in the repository either.
- **Function calls.** The stall watch adds 8,640 calls a month, on or off ("Its stall watch"). The planner's cron job costs 8,640 calls a month, on or off; while off, each run reads nothing. While on, each request costs about 5 calls (the action, `beforeFetch`, `recordAttempt`, and when the answer changed `storeLaunches` and `finishStore`): about 1,310 calls a month with a launch every 3 days, and about 1,560 at SpaceX's pace. The planner and its requests together about 10,000 a month (9,950 to 10,200), 1.0% of the 1,000,000, and about 18,600 to 18,800, 1.9%, with the stall watch. At worst, if every hour of the month were inside a live window, the planner would ask at most 5 an hour: about 3,600 requests and 18,000 calls a month, 1.8% of the 1,000,000, or 2.7% with the cron job's 8,640. The hourly limit itself allows 6 an hour, 4,320 requests and 21,600 calls, 2.2%, before the cron job.
- **Database I/O.** An estimate from the launches' sizes as read, not a measurement on Convex: a store reads 10 launches of about 1.3 KB and writes those that changed, at most about 30 KB a store; if every answer changed, at 312 a month, about 9 MB a month of the 1 GB, and less as most answers change few launches. Each planning run while on also reads the stored launches from 24 hours back to an hour ahead, about 1.3 KB each, about 0.43 launch a run at SpaceX's pace, about 4 MB a month over the planner's 8,640 runs; the stall watch reads only the 3 hours back. A launch left without a final status adds at most 42 stores, about 1.3 MB.
- **Storage.** About 150 SpaceX launches a year (148 in the year to 2026-11-14) at about 1.3 KB, under 1 MB a year in the database; about 30 KB of file storage for the two latest answers, and at most 8 MiB.

### Its choices

- **The cadence:** each query twice a day between missions, every 12 hours, and twice an hour inside a live window ("Cadence, and the hourly limit").
- **Which launches open a live window:** any SpaceX launch the job has stored, since the MVP has every SpaceX mission, Starlink included.
- **The hourly limit:** 6 requests in any 60 minutes per deployment, for a cadence that needs 4 inside a live window.
- **The stall watch's limits:** 13 hours between missions and 45 minutes inside a live window, the project's starting values ("Its stall watch"). Inside a live window one lost try, such as a deploy stopping a job before it records anything, sends an urgent email, which the next turn, 30 minutes on, closes.
- **The User-Agent's version** is left at `0.1`, though "Settings" above says the version is changed by hand when what the jobs request changes, and this job adds requests. Changing it to `0.2` would let The Space Devs tell this job's behavior from the one backfill of three requests made by hand on 2026-11-15.

### Its known limits

- **Nothing watches the stall watch,** as nothing watches the SpaceX watchdog: a watch that failed at every run would show only in the deployment's logs.
- **The stall watch judges only over time it has seen.** It writes nothing while fetching is off, so a time fetching was off between two of its runs at most 15 minutes apart is not seen; fetching switched off and on again within that, around a query's turn, can raise a stall. Runs by hand that fill the hourly limit can hold a query back past its limit and raise one too. Run by hand after a gap, it reports a stall only at a second run 10 to 15 minutes after the first.
- **Checked only against the saved answers.** The reader, run on three answers of 2026-11-15 from the main service, read all 207 launches in full, with no difference. Those were all `launches/previous/` answers; `launches/upcoming/` answers, with `ordering=net`, have read without failure since 2026-11-16. Whether that query lists a launch that has just flown has not been seen.
- **The live window closes by 3 hours after T-zero.** The planner does not match a stored launch to a SpaceX mission, so its last planned event is unknown, and a mission whose last event is later, such as Starship Flight 15's catch at T+22:32:34, is read at most hourly from T+3 hours.
- **A stored T-zero can be 12 hours old between missions.** A launch brought forward between two answers can have its live window open late, or missed. One moved later opens a window at the old time, and the next answer, 30 minutes on, moves it. A T-zero that Launch Library 2 gives only to the day or the month (`net_precision`) opens a window at that time all the same, at a cost of 16 requests. So does a launch that leaves the answers, dropped off the page of 10 or removed by Launch Library 2's editors: it is kept as it was, with its old T-zero, and when that time comes it opens one window, of 16 requests, after which its T-zero is past and it opens no other.
- **Free text is kept as written.** The allow-list keeps no field whose purpose is a person, but the free text it keeps (launch and mission names, landing descriptions, `failreason`) is stored as Launch Library 2's editors wrote it, and is not searched for names. In the three saved answers it named none of the crew, editors or agency heads.

## The CelesTrak job

One job asks CelesTrak for the official orbit data, CelesTrak's GP data, of one past SpaceX launch at a time, each object's first element set ("First element sets"), by the launch designator Launch Library 2 gives the launch, and stores what it gives: the raw answer, and the element sets as the reader reads them. It waits for the designator and asks once. The data-sources spec ("CelesTrak" in [data-sources.md](../../docs/spec/data-sources.md)) gives what the source is for, and [ADR 0004](../../docs/adr/0004-upper-stages-and-ships-stay-predicted.md) why the job must not keep asking for what never receives data.

**Terms.** CelesTrak is used on the condition that the job keeps to CelesTrak's terms of service: its usage policy, quoted below with how each rule is kept.

A cron job, "ask CelesTrak for orbit data", runs it twice a day, at 09:17 and 21:17 UTC, on every deployment the functions are pushed to ("On a schedule", below), and it can be run by hand. It makes a request only where `CELESTRAK_FETCHING` is `on` ("Deployments").

### Its functions

| Function | What it does |
|---|---|
| `celestrak:fetchOrbitData` (`{}`) | The job: at most one request, about the next launch due, reporting `{fetched: true, designator, outcome, state, elementSetsStored, stopped, summary, skipped}` or `{fetched: false, reason, skipped}`, where `skipped` names each launch the run recorded as skipped, with why ("The skip rule"). It makes no request, and says why, when fetching is off, the source is stopped, the deployment's recent requests forbid one, or no launch is due |
| `celestrakRecords:due` (`{}`) | Run by hand: what the next run would ask about, or why nothing, whether fetching and the gate allow it, and `skipped`: each launch in the window the job skips, with its `kind`, `reason`, and whether it is `recorded` yet. It makes no request and changes nothing |
| `celestrakRecords:askAgain` (`{"designator": "2026-157"}`) | Run by hand: has a launch already asked about, or skipped, asked again, as if never asked, no sooner than two hours after its last try, with `gp-first.php`, even if its T-zero is more than 30 days ago (never sooner than 72 hours after it). For one answered "No GP data found" whose objects have since been cataloged, one the skip rule skipped in error, or one whose latest sets were stored, asked with `gp.php`, to have its first sets |
| `celestrakRecords:backfillMeasuredOrbits` (`{}`) | Run by hand, once on a new deployment and again whenever a launch's document should be made again: makes each launch's measured orbit document from the rows already stored, for every launch whose query has data, writing only those new or changed, and returns, for each, what it holds, whether it was written, its sets' epoch less its T-zero in days, and its pass at launch ("Measured orbits"). It makes no request; run again with nothing changed, it writes nothing, and it repairs a document left `notUsable` by an entry or link stored later ("Measured orbits") |
| `celestrakRecords:beforeFetch`, `recordAnswer`, `recordFailure` | The gate, which picks the launch and records the request before it is made; what the job records after it, a launch's measured orbit among it; and the stop recorded when a try cannot be recorded at all |
| `celestrakRecords:measuredOrbitsFrom` | What the generation job reads for rule 1: the measured orbits of launches from the pads given, since a moment, by index |
| `celestrak:fetchForMission` (`{"missionId": "sl-10-42"}`) | By hand only, never scheduled: at most one request, `gp-first.php` for the launch a hand-written record names as its own (`flown.launchDesignator`), which the job never finds in Launch Library 2's store, under every rule of the job's; reports as `fetchOrbitData` does ("A flown mission's own measured orbit") |
| `celestrakRecords:beforeFetchForMission`, `ownMeasuredOrbit` | Its gate, which records the request before it is made; and what the publisher reads to correct a flown mission's second stage from its own payloads' measured orbit |

Run by hand:

```sh
pnpm exec convex run celestrakRecords:due '{}'
pnpm exec convex run celestrak:fetchOrbitData '{}'
pnpm exec convex run celestrakRecords:backfillMeasuredOrbits '{}'
pnpm exec convex run celestrak:fetchForMission '{"missionId": "sl-10-42"}'
```

The rules are pure functions in `src/celestrak/`: `requests.ts` (the query, its address, headers and every limit, each naming the rule it keeps), `fetch-settings.ts` (the settings), `csv.ts` (CelesTrak's CSV as the records its JSON gives), and `orbit-data-job.ts` (which launch is asked about, the deployment's gate, how an answer is read, and what follows from it).

### Its settings

| Variable | Value |
|---|---|
| `CELESTRAK_FETCHING` | `on` switches fetching on. Unset, or any other value, means off, as for the other sources. A fresh deployment, a local one included, makes no request |
| `CELESTRAK_BASE_URL` | For tests only. Unset means `https://celestrak.org`, the one address used. Any other address on the open Internet is refused, `www.celestrak.org` and `celestrak.com` included, since CelesTrak answers those with a 301 (below); only a loopback address, for a stand-in, may replace it |
| `PROJECT_URL` | Shared with the other sources: the User-Agent is the one the code builds (`src/user-agent.ts`), `OpenLaunchTracker/0.1`, with ` (+<address>)` when `PROJECT_URL` holds the project's address. It never holds a person's name or email address. CelesTrak's pages ask for no User-Agent and no contact |

`alerts:undelivered` says in its `celesTrakFetching` line whether fetching is on and from where, or which setting stops it.

### On a schedule

**Why twice a day.** The job makes about 13 requests to CelesTrak a month however often it runs; only the database reads change with the schedule: about 2 MB a month of database I/O twice a day, against about 4 MB every 6 hours and about 13 MB every 2 hours. Twice a day is the cheapest, and a launch's data arriving up to 12 hours after it first can matters for nothing built.

So `crons.ts` has the entry "ask CelesTrak for orbit data", which calls `celestrak:fetchOrbitData` at 09:17 and 21:17 UTC (`17 9,21 * * *`). The two times are the project's choice: fixed, off the hour, and clear of 00:00 to 06:00 UTC. The function is the one run by hand, already internal, so the cron job calls it as it is, and both behave the same.

- **Gated on `CELESTRAK_FETCHING` alone.** While it is not `on`, as on a fresh deployment, a run makes no request, reads and writes nothing, and returns why (`{fetched: false, reason}`).
- **A scheduled run is a run by hand.** While fetching is on, a scheduled run makes at most one request, about the launch "What it asks, and which launch" picks, within the same limits, the same skip rule, and the same stops ("Each try, and what follows"). A stop holds the scheduled runs too, until it is cleared by hand.
- **What the schedule changes.** Not the requests: each launch is still asked once, about 13 a month. Only how soon after its 72 hours a launch is asked, usually at most 12 hours later (a second launch due in the same 12 hours waits for the next run, since a run asks one), and the database reads ("Its cost on the free plan").

### First element sets

**Why first sets.** The job can ask only once Launch Library 2 gives the launch its designator, days after liftoff, so a launch's latest sets were fetched 19 to 29 days after launch, after the Starlink satellites had started raising their orbits. The measured orbits that the generation job copies to Upcoming missions need altitudes near insertion, so the job asks for each object's first set instead, still with one request per launch.

CelesTrak's GP documentation, read on 2026-11-17: "There are also queries to show the first or last GP data available.", with the example `gp-first.php?INTDES=2024-149&FORMAT=JSON-PRETTY`, and "This type of query is also useful for getting the first data for objects in a debris event, which might take days or even months to get cataloged".

So `gpQueryPath` (`src/celestrak/requests.ts`) asks `gp-first.php`, with one request per launch, the same headers, which launch is asked and when, the limits, the gate, the skip rule, and every status handled as for the latest sets (any answer but a 200 stops the source; a 404 marks the launch as having no data). The test request of 2026-11-18 ("The test request, 2026-11-18", below) answered in the same CSV, with the same header row, so the same reader reads it.

- **First and latest told apart.** Each element set the job stores says which query gave it, `query`: `first` (`gp-first.php`) or `latest` (`gp.php`); each launch's record says which its last try asked. Every row stored before 2026-11-18 was asked with `gp.php` and has no `query`, which reads as `latest` (`queryOrLatest`): an optional field, so no stored row is rewritten. Each raw answer's `path` names the query asked.
- **First sets are kept beside the latest.** An element set is stored once per catalog number and epoch, and nothing stored is deleted: a launch's first sets, asked after its latest ones, have earlier epochs and are stored beside them. A set a first answer gives that is already stored, the same object at the same epoch, which is then its only one, is marked `first`.
- **Asking again.** `celestrakRecords:askAgain` records when (`askedAgainAt`), and a launch so marked is asked with `gp-first.php` even if its T-zero is by then more than 30 days ago; never sooner than 72 hours after it. Once answered, none is asked again on its own. The four launches first stored with their latest sets, Starlink Groups 15-18 (`2026-246`), 15-16 (`2026-244`), 15-15 (`2026-242`) and Bandwagon 5 (`2026-237`), were asked again this way.

### What it asks, and which launch

One request: `https://celestrak.org/NORAD/elements/gp-first.php?INTDES=<yyyy-nnn>&FORMAT=CSV`, the GP query by launch for the first element sets, which gives every cataloged object of that launch (payloads, and a rocket body or debris if cataloged) in one answer, each with its first official element set ("First element sets", above). The headers are the User-Agent, `Accept: text/csv, text/plain;q=0.9` and `Accept-Encoding: gzip`. Not brotli, which CelesTrak also offers: on the local backend Convex's runtime decoded a gzip answer but not a brotli one, which would have read as "not UTF-8 text", spending the launch's one request and leaving it unreadable. A redirect is never followed.

A launch is asked about when all of these hold:

- It is a launch the Launch Library 2 job has stored, so a SpaceX launch (a launch a hand-written record names as its own is asked only by hand, with `celestrak:fetchForMission`: "A flown mission's own measured orbit"), and its `launch_designator` is of the form `yyyy-nnn`. Launch Library 2 gives one only once the US catalog has the launch's objects, days after liftoff: in the answers saved on 2026-11-15, 199 of 207 had one, the 3 most recent (2, 3 and 8 days old) and the suborbital Starship flights none, and one value, `1026-U03`, is of another form and read as none, with a difference. Matching the launch to a SpaceX mission is not needed for this.
- Its T-zero is from 72 hours to 30 days ago. Not sooner: official element sets appear 10 to 65 hours after liftoff (data-sources.md), and a query asked before they exist gets the 404 that stops the source. Not later: the 30 days bound how many are asked about when the job is first switched on. A launch asked again by hand (`celestrakRecords:askAgain`) is asked however long ago its T-zero was; one not asked again is not, whatever its state.
- It has never been asked about, or was asked without an answer (a network failure, or a status that stopped the source and was then cleared) at least 2 hours 10 minutes ago and fewer than 3 times.
- No other stored launch has the same designator.
- It has been asked about before, or the skip rule does not skip it ("The skip rule" below).

The latest T-zero goes first. A launch whose query answered, with data, with "No GP data found", or with a 200 that did not read, is never asked about again by the job; only `celestrakRecords:askAgain` has it asked again. A launch tried 3 times without an answer is given up.

### The skip rule

**Why a skip rule.** Any answer but a 200 stops the source, as CelesTrak's policy requires, and a classified launch almost certainly answers 404 (NROL-97 did on 2026-11-17). So rather than stop on each, the job skips launches unlikely to have public orbit data.

`skipReason` (`src/celestrak/skip-rule.ts`) decides from the stored Launch Library 2 launch alone whether its payloads are unlikely to have public GP data, and the job never asks about one it skips. A skipped launch loses its data, while a launch asked about in error costs one stop, cleared by hand; so the rule skips only what is clearly classified or clearly suborbital, and asks about everything else. It reads four fields of the stored launch:

| It skips | When | Real examples, from the answers saved on 2026-11-15 |
|---|---|---|
| A suborbital flight (`suborbital`) | `mission.orbit`'s `abbrev` is "Sub" or its `name` "Suborbital" | Starship's Flights 10 to 13, "Test Flight", "Suborbital" |
| A classified national security launch (`classified`) | `name` or `mission.name` holds "NROL-" or "USSF-" and a number, or "National Reconnaissance Office"; and `mission.type` is "Government/Top Secret", or not known (`null`, or missing on a launch stored before the type was kept) | USSF-627, USSF-432, USSF-481, NROL-97 (which answered 404 on 2026-11-17), NROL-48, "OTV-8 (X-37B) (USSF-36)"; 15 of the 207 launches saved |

It asks about, among others: Starlink launches ("Communications", "Low Earth Orbit"), the Transporter and Bandwagon rideshares ("Dedicated Rideshare"), commercial payloads such as Sirius SXM-11, NASA's missions (Dragon CRS-2 SpX-35, Crew-13, the Nancy Grace Roman Space Telescope), GPS III SV10 ("Navigation", the US Space Force's), and Starship's Flights 14 and 15, which Launch Library 2 gives as "Communications" in "Low Earth Orbit", not suborbital: Flight 14 had the designator `2026-225`, so its objects were cataloged. "Government/Top Secret" alone is not enough: Launch Library 2 gives it to every military launch, among them the Space Development Agency's Transport Layer launches and Luxembourg's NAOS, which are not clearly classified, so they are asked about. The test, `src/celestrak/skip-rule.test.ts`, is a table of these launches.

**Starship flights are asked about.** The skip rule does not catch them, and Flight 14 was cataloged, so a Starship flight with a designator is asked about once; one without data, as Flight 15 answered 404 about 94 hours after liftoff, costs a stop that is cleared by hand, perhaps once every month or two.

- **Only a launch with no record is judged.** One already asked keeps its state: Flight 15's 404 stays `noData`. The rule never asks about it again, nor turns it into a skip.
- **A skip is recorded.** The first run with fetching on that finds a launch skipped, whether or not the source is stopped or the gate is shut, since a record asks nothing of CelesTrak, stores it in `celestrakLaunchQueries` with state `skipped`, no try, and `skip`: its `kind`, the rule's `reason` and when. `celestrakRecords:due` lists it before it is recorded, and after.
- **A wrong skip can be undone.** `celestrakRecords:askAgain` with its designator has it asked at the next run, and the rule is not applied to it again.
- **What it costs.** Nothing: no request, a document of about 0.5 KB per skipped launch (an estimate from sizes), and the reads the job already makes.
- **What it loses.** A launch skipped in error, such as a USSF launch whose payloads are in the public catalog after all, is never asked about unless it is asked for by hand.

### Each try, and what follows

| What CelesTrak sent | What the job does |
|---|---|
| 200, CSV that reads | Keeps the raw answer and the element sets of the launch asked about; the launch has data and is never asked again. One that reads only partly is the same, with a digest alert, `partlyRead` |
| 200 that is CSV of another shape, not CSV, not UTF-8, too large, or holding none of the launch's element sets | Keeps the raw answer (its hash and size only if too large), stores no element set, and raises a digest alert (`shapeChanged` or `unusable`); the launch is not asked again |
| 200 that is an HTML page | Stops the source, urgently (`stoppedOnAnswer`): a page sent as a success may be a refusal that does not say so |
| 404, CelesTrak's "No GP data found" | Stops the source, urgently (`stoppedOnAnswer`); the launch is marked as having no data and is never asked again by the job |
| 403, 401 or 451 | Stops the source, urgently (`blocked`) |
| 429 | Stops the source, urgently (`rateLimited`) |
| Any other status: a redirect (3xx), 500, 503, a 2xx other than 200 | Stops the source, urgently (`stoppedOnAnswer`), the message naming the status, and for a redirect where it pointed |
| No complete answer: a refused connection or a timeout | Does not stop the source, since CelesTrak sent nothing; a digest alert (`failing`); the launch may be asked again no sooner than 2 hours 10 minutes later, at most 3 tries in all |

Every stop lasts until it is cleared by hand (`pnpm exec convex run sourceStops:clear '{"source": "celestrak"}'`), and a stop's alert is emailed at once, like the other sources' blocks. CelesTrak's alerts are of the source itself for a stop, and of one launch, its designator in the alert's `link`, for the digest, so each launch has its own daily cap. Every request is recorded before it is made; when CelesTrak answers with any status but 200, the request is counted as an error.

### CelesTrak's rules, and how each is kept

From these pages, as read on 2026-11-17:

- the usage policy, https://celestrak.org/usage-policy.php, "Updated 2026 Nov 16";
- the GP documentation, https://celestrak.org/NORAD/documentation/gp-data-formats.php, "Updated 2026 Jun 23", with its FAQ addendum "Updated 2026 Mar 26".

The usage policy was rewritten on 2026-11-16 and asks a program to stop on any answer but a 200. Neither page asks for an account, a key, registration or payment, or forbids automated use; both describe and expect it, and the GP documentation says of a process set up as it advises, "if you are a software developer testing your code, the process is still only going to download the data only once every 2 hours (at most)". The pages invite donations; none is a condition of use.

| CelesTrak's rule (quoted) | Where | How the job keeps it | Test |
|---|---|---|---|
| "Ensure you are using queries in line with our documentation and examples", where the query is `gp.php?{QUERY}=VALUE[&FORMAT=VALUE]`, `{QUERY}` "must be uppercase", and `INTDES` is "International Designator (yyyy-nnn). Allows return of data for all objects associated with a particular launch."; and "There are also queries to show the first or last GP data available.", with the example `gp-first.php?INTDES=2024-149&FORMAT=JSON-PRETTY` | Usage policy; GP documentation | `gpQueryPath` builds exactly that, of `gp-first.php` as in the example, and refuses a designator of another form | `orbit-data-job.test.ts`, "asks for one launch's first GP data in CSV at celestrak.org…" |
| "FORMAT=json is ~3 times the size of FORMAT=csv—please use FORMAT=csv." | Usage policy | `FORMAT=CSV`, read by `csv.ts` into the records the JSON reader reads | The same test, on CelesTrak's real CSV, read the same as its JSON |
| "We support web compression (gzip & brotli). Please request compressed data whenever possible." | Usage policy | `Accept-Encoding: gzip`, which meets "whenever possible": Convex's runtime decoded a gzip answer on the local backend and did not decode a brotli one, so brotli is not asked for | `celestrak-job.test.ts` (the header), and `celestrak.real.ts` (a gzip answer read on the local backend) |
| "Only download the data you need, when you are going to use it, and only download data once per update. For GP data, updates are once every 2 hours." | Usage policy | One query per launch, which gives all its objects; a launch answered is never asked again; one asked without an answer is not asked again within 2 hours 10 minutes; one request a run | `orbit-data-job.test.ts`, "which launch is asked about…"; `celestrak-job.test.ts`, "one run asks once…" |
| "M2M (machine-to-machine) software should immediately stop querying when it receives any non-HTTP 200 responses and report the results to a human for investigation." | Usage policy | Any status but 200, and an HTML page sent as a 200, stops the source until it is cleared by hand, with an urgent email | `orbit-data-job.test.ts`, "any answer but a 200 stops the source…"; `celestrak-job.test.ts`, the 404 and the redirect, 403, 429 and 500 tests; `celestrak.real.ts` |
| "HTTP 301 means the URL is being redirected because it is either going to the wrong domain (i.e., something other than https://celestrak.org) or using legacy queries" | Usage policy | Only `https://celestrak.org` is ever asked; a redirect is never followed, and stops the source | `orbit-data-job.test.ts`, "the settings"; `celestrak-job.test.ts`, the 301 |
| "HTTP 404s are also signs of using old URLs … You can have your software delete that URL from future requests, but re-requesting the old URL will not change the result." and "if you receive an HTTP 403 or 404 error, the response is not going to change by repeating the request" | Usage policy; GP documentation FAQ | A 404 marks the launch as having no data: the job never asks it again | `celestrak-job.test.ts`, "a 404 … after the clear that launch is not asked again" |
| "HTTP 500 or 503 responses are server errors … All requests should stop for at least 15 minutes" | Usage policy | A 5xx stops the source until it is cleared by hand, which is longer | `orbit-data-job.test.ts`, "any answer but a 200…" |
| "we now set a limit on HTTP errors (301, 403, or 404) of 50 in a 2-hour period, at which point the IP address is sent to the firewall" | GP documentation FAQ | Each error stops the source, so there is one error per clear by hand; and no request is made once 5 errors lie in the last 2 hours, a tenth of 50, since other callers may share the deployment's address | `orbit-data-job.test.ts`, "the deployment's limits" |
| "Once the system sends more than 1,000 HTTP 403 errors (and now 301 and 404 errors, too) to an IP address in a day … that IP address is put into the firewall" | GP documentation FAQ | As above: never more than 5 errors in 2 hours, so never more than 60 in a day | The same |
| "Continued excessive requests—whether you get data or not—can still result in your IP address being sent to the firewall." | GP documentation FAQ | At most 6 requests in any hour, a minute apart, one per run, so never two at once; a launch answered never asked again | `orbit-data-job.test.ts`, "the deployment's limits"; `celestrak-job.test.ts`, "runs started over and over…" |
| "It is up to those organizations to figure out a way to set up a proxy to cache these queries", and "modify your process to use the latest data you downloaded by default" | Usage policy; GP documentation FAQ | Every 200 is kept, raw, in file storage, with the element sets in the database: nothing is downloaded twice for a launch that answered | `celestrak-job.test.ts`, "one run asks once…" |
| Of the directory queries: "Please don’t query these more than once per hour." | Usage policy | The job asks no directory query (`jsonDir.php`) | None needed |

CelesTrak states no limit on parallel requests and no request rate for small queries; the job makes one request at a time and at most 6 an hour, the project's limits. No rule needs anything the job cannot keep running about twice a day, as the cron job does.

### The real queries, 2026-11-17

To confirm the readers parse a real answer, CelesTrak was asked by hand in the form the job uses (`FORMAT=CSV`, no redirect followed, with a generic User-Agent), each query once, as the GP documentation expects of a developer testing code (above). What the answers showed:

| Asked | Answer |
|---|---|
| `gp.php?INTDES=2026-157&FORMAT=CSV` (Starlink Group 10-42, `sl-10-42`) | 200, `text/plain; charset=UTF-8`, about 4.6 KB, not compressed, CRLF line endings: a header row and 29 element sets, `2026-157A` to `2026-157AE`, all Starlink satellites, `CLASSIFICATION_TYPE` `U`, catalog numbers 69943 to 69971; no rocket body. `readGpAnswer` reads all 29, outcome `read` |
| `gp.php?INTDES=2026-228&FORMAT=CSV` (NROL-97) | 404, `text/plain; charset=UTF-8`, 16 bytes: `No GP data found` |

### The test request, 2026-11-18

One request of the first-sets query, in the form the job uses, with the job's headers (`User-Agent: OpenLaunchTracker/0.1`, `Accept: text/csv, text/plain;q=0.9`, `Accept-Encoding: gzip`), no redirect followed. The tests use invented rows of its shape.

| Asked | Answer |
|---|---|
| `gp-first.php?INTDES=2026-246&FORMAT=CSV` (Starlink Group 15-18) | 200, `text/plain; charset=UTF-8`, `content-disposition: filename="2026-246.csv"`, about 4.8 KB, not compressed: the same header row as `gp.php`'s CSV and 27 element sets, all Starlink satellites, `2026-246A` onward, every one with the same `EPOCH` and `REV_AT_EPOCH` 157 to 174; two-body median about 261 × 266 km at 70.00° |

The 404 settles what the spec's "a 'no data' answer is an HTTP 404" looks like for a launch: a 404 whose body is that text. CelesTrak's policy then asks a program to stop and report, so no third query was made. `src/celestrak/real-gp-excerpt.ts` keeps the header and two rows of the first answer, credited: they are official element sets from the US Space Force's catalog, on which CelesTrak states no terms and which Space-Track, their source, allows to be republished with a credit ("Space-Track" in data-sources.md). No SpaceX-supplied figure is committed.

### Measured orbits

For rule 1 of "Launch direction and target orbit" ([flight-model.md](../../docs/spec/flight-model.md)), "Use the most recent similar mission that has measured orbit data: same pad and same mission family, such as the same Starlink group.", the job keeps one small document per launch, its measured orbit (`celestrakMeasuredOrbits`, `src/celestrak/measured-orbit.ts`), which the generation job reads ("How each mission is made", under "The generation job"). Rule 1 is laid out in the flight model's README, "Laying in a launch direction and target orbit".

- **When.** `recordAnswer` makes it whenever a launch's newest try leaves it with data (`haveData`), from what is then stored; `celestrakRecords:backfillMeasuredOrbits` makes it, once, for the launches stored before. It is written only when new or changed (`madeAt` says when it last was).
- **From first sets only.** The orbit is the flight model's `measuredOrbitFromElementSets` over the launch's stored sets marked `first` (`queryOrLatest`), never its latest ones, which were asked 19 to 29 days after launch, after the Starlink satellites had begun raising their orbits ("First element sets"). The payloads are the Starlink satellites by name for a link that names a Starlink group, otherwise every set not named a rocket body or debris.
- **The T-zero** is the stored Launch Library 2 launch's `net`, which it gives as the liftoff once the launch has flown; the launch's query's recorded T-zero where the launch is no longer stored.
- **The SpaceX link** is the one SpaceX mission page the launch names (`spaceXInfoUrls` and `spaceXUpdateUrls`, read by `missionLinkOf`, as the matching reads them), on exactly one entry of SpaceX's stored mission list, listed or not, found by its index. A launch naming none or several, or a link on no entry or several, gets none.
- **The pad** is that entry's `launchSite`, through `data/spacex-site-names.json`: the step `assembleMissionRecord` takes for an Upcoming mission's pad, so the similar launch's pad and the mission's are found alike. Launch Library 2's pad name, such as "Space Launch Complex 4E", is not used: no name in `data/sites.json` is that (SLC-4E's is "Space Launch Complex 4 East", with "SLC-4E" among its other names).
- **The name** is the naming rule's (`missionName`), "Starlink Group 15-18" for `sl-15-18`.
- **Whatever is not found** is `null`, and `notUsable` says why, in words; rule 1 uses only a document with all of them. The generation job uses one, too, only where its own matching of that run pairs the launch with the link, so a link another launch names as well is not used.
- **Made again.** A document is made only when a try leaves its launch with data, so one left `notUsable` because its mission-list entry or its Launch Library 2 launch's link was stored later stays so until it is made again: running `celestrakRecords:backfillMeasuredOrbits` again repairs it, rewriting only the documents whose content changed, whatever the order of the fields Convex returns (`sameValue`).

The pass at launch, the direction word rule 1 takes from the similar launch, is not stored: the flight model finds it from the document (`passAtLaunch`), and finds none (`epoch-out-of-range`) for sets whose epoch is more than 30 days after the T-zero, or before it. First sets are usually from within a day or two of liftoff; the backfill's answer gives each stored launch's `epochMinusTZeroDays` and its `pass`, which is how to check it on a deployment.

### A flown mission's own measured orbit

"For a past mission, use its own payloads' measured orbit where one exists" ("Launch direction and target orbit" in [flight-model.md](../../docs/spec/flight-model.md)), and "After launch, correct the carrying stage's Predicted orbit from the payloads' measured orbit when it arrives". For a flown mission with measured data, its second stage flies to its own satellites' measured orbit, still Predicted.

- **The launch, from the record.** The job asks only launches stored from Launch Library 2, which are recent ones, so it can never ask Starlink Group 10-42's `2026-157`, launched on 2026-07-09. A hand-written record may give its launch's designator, with its source, in `flown.launchDesignator` ([data/README.md](../../data/README.md), "Conventions"): sl-10-42's gives `2026-157`, Launch Library 2's `launch_designator` for its launch, quoted from the response its T-zero comes from. The flight model reads it (`readLaunchDesignator`), and refuses one that is not `yyyy-nnn` or that no quotation gives; a designator is never guessed from a name. Giving one is a record's opt-in: Starship Flight 15's gives none, though its first sets of `2026-256` may be stored, so it is never corrected (a reviewed showcase, left as it is).
- **Asked once, by hand.** `celestrak:fetchForMission` asks `gp-first.php` for that designator, at most once, under every rule of the job's ("CelesTrak's rules, and how each is kept"): fetching on, the source not stopped, one request a minute and six an hour, fewer than five errors in two hours, never sooner than 72 hours after the record's T-zero, never again once answered (only `celestrakRecords:askAgain` has it asked again), a try with no answer retried no sooner than two hours later and three times at most (`missionLaunchDue`), and any answer but a 200 stops the source. The answer is stored as any is, with query `first`; the launch's query row is marked with the mission (`missionId`). No schedule runs it. The 30-day window, which bounds what the job asks on its own, does not apply: the launch is asked for by name.
- **Its measured orbit document** is made as any launch's (`keepMeasuredOrbit`), from the first sets only, with the same `measuredOrbitFromElementSets`, but its link is the mission's id (`sl-10-42`), its name the record's title, its pad the record's launch site (`slc-40`) and its T-zero the record's (`measuredOrbitDocumentOfRecord`). The backfill makes it the same way. Rule 1 may read it like any other; on 2026-11-19, at 133 days old, it was past rule 1's 90 days for any Upcoming mission.
- **The correction** is the flight model's `correctOrbitFromMeasurement` (its README, "Correcting a flown mission's orbit from its own measured orbit"): the second stage's target orbit replaced by the payloads' median two-body perigee and apogee and median inclination, only from first sets whose median epoch is from 0 to 7 days after T-zero (`MEASURED_ORBIT_MAX_EPOCH_AGE_MS`), the launch direction kept, everything Predicted, the source recorded, and the mission built before it is kept; one that does not build is reported and the record left as it was.
- **Applied by the publisher, after liftoff only,** to a hand-written record that gives its designator, whose document it reads by designator, and to a generated record, whose document it finds by the mission's link among the documents from its pad within a day of its T-zero, none where there are several (`celestrakRecords:ownMeasuredOrbit`). The document's link and pad must be the mission's. Nothing is read sooner than 72 hours after T-zero, when the job can have asked nothing, so a mission in its live window costs no read; a generated mission is by then Ended and no longer published on a schedule, so in practice only a `publishNow` of it would apply one. The report says what became of it (`orbitCorrection`).
- **Republished as upgraded.** The measured orbit joins the data the trajectories are hashed from (`dataSha256`, "What is stored" under "The publisher"), after everything else and only where it is applied, so the publish after the document arrives sees new data and a changed second stage, now flying to a measured orbit, a better source, and gives the second stage the new revision in `upgraded` (`decideRevisions`; "When a rebuilt trajectory is upgraded" under "The publisher"). The booster's trajectory does not change, as the test of sl-10-42 shows, so it is not upgraded. The mission file says so (`orbitFromMeasurement`), and the page says, in one line: "Orbit from its satellites' measured orbit (CelesTrak)." ([site.md](../../docs/spec/site.md), "Pages").
- **The site's own build is unchanged.** It reads `data/missions/` alone, with no Convex data, so the twelve digests `packages/site/published-bytes.test.ts` pins, and the dry run (`publisher:dryRun`, which makes the files as that build does, and whose digests `test/real-backend/publisher.real.ts` holds to the same twelve), stay as they were. Convex's output for sl-10-42 differs from the site build's once its measured orbit exists, as Roman's does once the Horizons job stores a solution ("What the publisher reads, and when" under "The Horizons job"); no README states that the two must be the same bytes. Before the document exists, Convex publishes sl-10-42's files exactly as before, `test/own-measured-orbit.test.ts` holding its trajectory file to the site's pinned address; after, a new trajectory file, the second stage upgraded. No other mission's files change.

To use it on a deployment where `CELESTRAK_FETCHING` is `on`, run by hand, for each mission chosen:

```sh
pnpm exec convex run celestrak:fetchForMission '{"missionId": "sl-10-42"}'
pnpm exec convex run publisher:publishNow '{"missionId": "sl-10-42"}'
```

The first makes the one request and reports `state` (`haveData`) and the document's `measuredOrbit` line; `celestrakRecords:backfillMeasuredOrbits '{}'` prints the document with its `epochMinusTZeroDays`, which must be at most 7 for the correction to apply. The second publishes sl-10-42 with its `orbitCorrection` in the report; the scheduled publisher would publish it at its next 12-hour check too.

### What is stored

| Table | One document per | Holds |
|---|---|---|
| `celestrakLaunchQueries` | Launch asked about or skipped | The designator, the Launch Library 2 launch, its state (`asking`, `haveData`, `noData`, `unreadable`, `gaveUp`, `skipped`), tries, the last try's times (`null` for a launch skipped and never tried), status and outcome, which query the last try asked (`query`, `first` since 2026-11-18; none, read as `latest`, before), how many element sets are stored, for a skipped launch `skip`, why, `askedAgainAt` for one asked again by hand, and `missionId` for one asked for a mission's own record (`celestrak:fetchForMission`; optional, absent on every other) |
| `celestrakRequests` | Request, in the last 2 hours | When it was made, the designator, its status, and whether it was an error. Older rows are deleted |
| `celestrakRawAnswers` | 200 received | What was asked and when, the status, the hash and size, and the body as received in file storage |
| `celestrakElementSets` | Element set | The launch designator asked by, which query gave it (`query`, `first` or `latest`; none, read as `latest`, on sets stored before 2026-11-18), the official element set as read, and when it was asked and answered; one with the same catalog number and epoch as one stored is not stored again, though a first answer marks it `first` |
| `celestrakMeasuredOrbits` | Launch with data | Its measured orbit from its first sets: the designator, the Launch Library 2 launch, `query` `first`, the T-zero, the SpaceX link, the name, the pad's site id, the perigee and apogee altitudes, inclination, node, epoch and set count (`measured`), `notUsable`, why rule 1 cannot use it where it cannot, and `madeAt`. About 0.54 KB. Indexed by designator, by pad and T-zero (what the generation job reads) and by `madeAt` (what its trigger reads) ("Measured orbits") |

`launchLibrary2Launches` keeps each launch's `launchDesignator`, and its mission's `type` since the skip rule; launches stored before either lack the field, which is optional, until the next answer that lists them rewrites them. Until then the skip rule reads the launch's name alone.

The generation job reads the measured orbits ("Measured orbits"), and the publisher reads a flown mission's own, to correct its second stage's target orbit ("A flown mission's own measured orbit"); nothing reads the element sets themselves.

### Alerts

A stop is urgent and emailed at once: `stoppedOnAnswer`, for a 404, a redirect, a 5xx, another status, an HTML page as a 200, or a try that could not be recorded; `blocked` for a 403; `rateLimited` for a 429. Each says what CelesTrak sent, what its policy asks, and that the stop needs clearing. A 200 that reads only partly, does not read, or a network failure, goes in the hourly digest (`partlyRead`, `shapeChanged`, `unusable`, `failing`), which says what became of the launch rather than the other sources' "The last good data is kept". Clearing the stop raises `stopCleared`, which says the job resumes at its next run, at 09:17 or 21:17 UTC, or by hand.

### What it does not do yet

- **Phase 2: a followed payload in its first hours.** A Dragon needs measured orbits within hours of launch, before Launch Library 2 gives a designator; that needs designator discovery from CelesTrak itself and asking more than once. Not built.
- **Supplemental data** (CelesTrak's SupGP, built from SpaceX's own figures for Starlink): not asked for.
- **Correcting an Active mission's stage within hours, and propagating element sets to positions.** A flown mission's second stage is corrected from its own payloads' measured orbit once the job has it, 72 hours or more after T-zero ("A flown mission's own measured orbit"); before a launch, rule 1 takes a similar launch's ("Measured orbits"). Nothing yet asks sooner, nor turns element sets into Tracked positions.
- **A stall watch** for it. A request that fails raises its own alert ("Alerts"), though a run that fails before asking raises none, but a scheduled run that never starts raises nothing; with about 13 requests a month and every launch asked within 30 days, nothing is built for it yet.

### Its cost on the free plan

For the cron job twice a day: 2 runs a day, about 60 a month, besides any by hand.

- **Requests to CelesTrak.** One per launch that gets a designator: at SpaceX's pace, a launch every 2.34 days, about 13 a month, however often it runs; a run that finds nothing due makes none. A launch with no data costs its one 404 and a stop. About 5 KB an answer for a Starlink launch.
- **Function calls.** A run with fetching off is 1 call, so 60 a month; with nothing due, 2 (the action and `beforeFetch`); with a request, 3 (and `recordAnswer`). With fetching on, about 47 × 2 + 13 × 3 = 133 a month, about 0.01% of the free plan's 1,000,000.
- **Database I/O.** While fetching is off, a run reads nothing. While it is on, `beforeFetch` reads the stored Launch Library 2 launches with T-zeros from 3 to 30 days ago (about 12 at SpaceX's pace, more in a busy month, 1.55 KB each on average), each one's record in `celestrakLaunchQueries` (about 0.35 KB, a skipped one about 0.5 KB), the records of launches in state `asking` by index (a few, usually none, to find one asked again by hand), the source's stop by index (nothing while there is none, about 0.3 KB while there is), and the deployment's requests of the last 2 hours (a few rows of about 0.1 KB): about 1.9 KB a launch, so about 23 KB a run with 12 launches and 27 KB with 14. A run with a request also writes its request row, the launch's record, the raw answer's document and, for a Starlink launch of 29 objects, about 12 KB of element sets: about 13 KB, so about 0.2 MB a month for 13 requests. About 60 × 27 KB + 0.2 MB, **about 1.8 MB a month of the 1 GB**; every 2 hours it would be about 10 MB. An estimate from sizes, not a measurement on Convex.
- **Storage.** For a Starlink launch of 29 objects about 5 KB of file storage and about 12 KB in the database: about 0.2 MB a month, 2.5 MB a year.
- **A flown mission's own measured orbit** (estimates from sizes). `celestrak:fetchForMission`, once for sl-10-42: one request, about 5 KB from CelesTrak, 3 function calls (the action, `beforeFetchForMission`, `recordAnswer`), and about 35 KB of database I/O, once: the gate's reads (the stop, the recent requests and the launch's query row, under 1 KB) and writes (the request row and the query row, about 0.5 KB), and `recordAnswer`'s for a Starlink launch of 29 objects, about 13 KB written and about 17 KB read with the document made, as for any request. Each build of a mission that opts in, 72 hours or more after its T-zero, adds one query call that reads one document, about 0.54 KB: sl-10-42 is built at its 12-hour checks, about 60 a month (`handWrittenNextCheck`), so about 32 KB a month and 60 function calls; a generated mission reads its pad's documents within a day of its T-zero, usually one, only at a publish 72 hours or more after T-zero, which in practice is a `publishNow`. The publish that applies the correction writes a new trajectory file, mission file and status file, as any publish with a changed trajectory does, once. In all **about 0.04 MB the first month and 0.03 MB a month after, under 0.01% of the 1 GB**, beside the 0.77 to 0.88 GB a month the other jobs are expected at ("Its cost on the free plan" under "The scheduled publisher"). Storage: about 17 KB, once.
- **Measured orbits** (estimates from sizes). A run with a request whose launch then has data also reads the launch (about 1.55 KB), its mission list entry (about 0.5 KB), its stored sets (about 16 KB for 29, twice that for a launch whose latest sets are stored too) and its measured orbit document, and writes that document (about 0.54 KB): about 19 KB, so about 0.25 MB a month for 13 launches, with no new function call. The backfill, once, reads about 32 KB for each launch stored before, about 0.16 MB for five, in one call. The generation job's reads of them are under "The generation job", "Its cost".

### Its choices

- **A stop for every launch with no data.** Each 404 stops the source, as CelesTrak's policy asks. Classified launches and suborbital flights are skipped; Starship flights are asked about, and a stop they cost is cleared by hand ("The skip rule"). Any other launch with no element sets still gives a stop, and clearing it lets the job go on with other launches.
- **The User-Agent's version** is left at `0.1`. "Settings" under "The SpaceX fetch jobs" says the version changes when what the jobs request changes; CelesTrak had seen no request from the jobs before, so nothing needs telling apart there.

### Its known limits

- **Other callers on the same address are not counted.** CelesTrak counts errors by IP address, and a Convex deployment's requests may leave from addresses other customers share. Stopping on every error keeps the job's own count at one per clear; others' are unknown.
- **The 72 hours are the spec's figure.** Official element sets appear 10 to 65 hours after liftoff (data-sources.md); a launch whose objects are cataloged later still gives a 404 and a stop. Launch Library 2's designator, which arrives days after liftoff, makes that unlikely.
- **A stop is not undone by a later good answer.** Only a clear by hand ends it.
- **The skip rule reads names.** A classified launch whose name has neither "NROL-" nor "USSF-" is asked about and costs a stop; a launch so named and typed "Government/Top Secret" whose payloads are public after all is skipped, until it is asked for by hand.

## The Horizons job

One job refreshes Roman's Tracked positions from NASA/JPL Horizons, target `-211`, as data-sources.md asks ("JPL Horizons": "Refresh Roman's once a day while the mission is Active."). Until it runs, Roman's Tracked path is the data folder's file, `data/tracked-positions/roman.json`, written from tables fetched by hand on 2026-11-18, which ends on 2027-01-17 and whose last measurement is November 8 ([the flight model's README](../flight-model/README.md), "Roman's Tracked positions").

Building the job made no request to Horizons: its tests answer from excerpts of the tables of 2026-11-18.

A cron job, "refresh Roman's Tracked positions from Horizons", runs it at 07:23 UTC on every deployment the functions are pushed to ("On a schedule", below); it makes a request only where `HORIZONS_FETCHING` is `on` ("Deployments"). Run by hand with the switch off, it does nothing, touches no table, and says why.

### Its functions

| Function | What it does |
|---|---|
| `horizons:refreshTrackedPositions` (`{}`) | The job, one run: at most 4 requests, 1 when nothing changed, reporting `{fetched: true, result, requests, stopped, stored, publishAsked, summary}`, where `result` is `unchanged`, `changed`, `stopped`, `noAnswer` or `notStored`; a run that throws is recorded as `failed` (`failRun`) and throws on; or `{fetched: false, reason}`, with no request, while fetching is off, Roman is not Active, the table of mission settings was never seeded, the source is stopped, or another run holds the job |
| `horizonsRecords:status` (`{}`) | Run by hand: whether fetching is on, the source's stop, and for Roman the run lease, the last run and the solution stored, without its states. It makes no request and changes nothing |
| `horizonsRecords:beforeRun`, `beforeRequest`, `finishRun`, `failRun`, `recordFailure` | The run's lease; the gate before each request, which records it before it is made; what a run gave; a run that threw before it could record that, recorded as `failed` with a digest alert and its lease given back; and the stop recorded when `finishRun` itself fails |
| `horizonsRecords:storedSolution`, `storedStates` | What the publisher reads ("What the publisher reads, and when") |

```sh
pnpm exec convex run horizonsRecords:status '{}'
pnpm exec convex run horizons:refreshTrackedPositions '{}'
```

The rules are pure, in `src/horizons/`: `requests.ts` (the requests, their addresses and every limit), `fetch-settings.ts` (the settings) and `refresh.ts` (what an answer means, whether the tables are fetched, which solution is in use, and how the states are stored). The tests' excerpts of the tables, with their source, are in `test/horizons-recorded-answers.ts`.

### Its settings

| Variable | Value |
|---|---|
| `HORIZONS_FETCHING` | `on` switches fetching on. Unset, or any other value, means off, as for the other sources. |
| `HORIZONS_BASE_URL` | For tests only. Unset means `https://ssd.jpl.nasa.gov`, the one address used; only a loopback address, for a stand-in, may replace it |
| `PROJECT_URL` | Shared with the other sources: the User-Agent is `projectUserAgent`'s (`src/user-agent.ts`), `OpenLaunchTracker/0.1`, with ` (+<address>)` when set |

`alerts:undelivered` says in its `horizonsFetching` line whether fetching is on, or which setting stops it.

### One run

1. **The gate.** With fetching off it returns at once. Otherwise Roman must be Active, by its record and its entry in the table of mission settings (`lifecycleStateAt`, as the publisher reads them), the source not stopped, and no other run holding the job: a run takes a lease of 9 minutes (`RUN_LEASE_MS`), so two runs never interleave their requests, and a run that died is taken over when it runs out.
2. **A small first request.** One vector table of a minute from the present's minute, two states, with `OBJ_DATA='YES'`: about 8 KB, read only for its header, the revision ("Revised: Nov 10, 2026"), the "Last tracking data was November 08." statement, and the table of trajectory files Horizons joins.
3. **Unchanged.** If that header is the solution in use's, and that solution's path runs at least 30 more days (`REFETCH_WHEN_ENDING_WITHIN_MS`), the run ends there and is recorded as unchanged. The solution in use is the job's stored one where it was fetched after the data folder's file, otherwise the file's (`solutionInUse`), so the first run compares with the file.
4. **Changed.** Otherwise the three tables the data folder's file was written from: every minute of the first day from 2026-08-30 11:58, every ten minutes to 2026-09-02 00:00, and every hour from 2026-08-30 12:00 to 60 days past the present, to the hour (`tablePaths`), each at least 10 s after the answer before it. On 2026-11-18 they were 423,919, 111,800 and 975,332 bytes, the hourly one growing by about 7 KB a day. Each must have the first request's header; one that does not means the solution changed during the run, and nothing is stored (`notStored`, with an alert for the digest).
5. **The published states.** `trackedPositionsFromTables`, the code that writes the data folder's file, merges every state and keeps those within 10 m (`PUBLISHED_EPHEMERIS_TOLERANCE_M`), with the file's mission, payload and Earth orientation at T-zero, and the last measurement from the header (below). Over the full tables of 2026-11-18 it keeps the file's 337 states. Then the mission's files are built with them (`publishMission`), as the publisher would; a refusal stops the source, so that nothing is stored that the publisher would refuse.
6. **Store.** The states as 64-bit floats, seven to a state, 18,872 bytes for 337, in `horizonsTrackedStates`, replacing the one stored; and in Roman's document the digest, the SHA-256 of the positions' text (`trackedText`), the header, the last measurement, the first and last state, the state count, when each request was answered, and the request count.

**The past is fetched again with every change.** Keeping the stored past and asking only from the last trajectory file's join would save about 0.5 MB of the 1.5 MB fetched: the one-minute and ten-minute tables, which lie in the first two trajectory files. But the second of them is Horizons' own merge ("RST_EPH_PRED_2026243_2026341 (merge)", 2026-08-31 04:34 to 2026-12-07 13:00), so a new solution can change states before any join the job could trust; and states kept from one solution beside states of the next would need the selection cut at the join and the merge's agreement check (`mergedHorizonsStates`) set aside there. Asking for all three tables is the simpler safe way: the same code, on the same tables, as the file.

### Horizons' rules, and how each is kept

| Rule (the project's and the spec's) | How the job keeps it | Test |
|---|---|---|
| An honest User-Agent that names the project ("Rules for every source") | `projectUserAgent`, as every source | `horizons-job.test.ts`, "with the header unchanged…"; `horizons.real.ts` |
| No identity field | The query has the target, the table's form and its times only (`vectorQuery` in `requests.ts`): never `EMAIL_ADDR` or any other | The same |
| Horizons returns its errors as HTTP 200 with the error in the text | `parseHorizonsVectors` refuses text with no table, and `readAnswer` stops the source on it, with the text's first lines | `horizons-job.test.ts`, "a 503 or Horizons' error text…" |
| Stop on any answer but 200, a 503, a refusal or a changed shape, keep the last good data, and alert the maintainer | `readAnswer`: any status but 200, a redirect (never followed), a body too large or not UTF-8, text that is not a table, a table of another target, from another center, or with no revision or no "Last tracking data was …", and tables the library refuses, each stop the source until it is cleared by hand, with an urgent alert; the stored positions are left as they were | `horizons-job.test.ts`; `horizons.real.ts` (a 503) |
| At most 6 requests in any hour, at most 4 in one run, at least 10 s apart | `beforeRequest` counts the deployment's requests of the last hour, and the spacing from the last answer, or from the last request's start while it has none (`answeredAt`, recorded with each status), and records each request before it is made; the run asks the first request and three tables, and refuses a fifth | `horizons-job.test.ts`, "with a new solution…"; `horizons.real.ts` |
| Ask once a day while the mission is Active | The gate reads Roman's lifecycle; the cron job runs once a day, at 07:23 UTC | `horizons-job.test.ts`, "switched off…" |

A request that gets no answer at all, a refused connection or a timeout of 90 s, stops nothing, since Horizons sent nothing: the run ends with an alert for the digest (`failing`), the last good positions are kept, and the next run asks again. So does a run that throws after it took the lease and before it recorded what it gave, as on a fault in the job's own code: `failRun` records the statuses of the requests it made, the run as `failed`, an alert for the digest (`failing`) with the error, and gives the lease back, so that the next run need not wait out its 9 minutes; then the action throws on, so the fault shows in the deployment's logs. Each request is recorded as answered, with when, before its answer is read, so a reader that throws leaves it counted and spaced from. Where `failRun` cannot be recorded either, `recordFailure` stops the source, as when `finishRun` fails, and the run's own fault is the one thrown on. Each stop is cleared by hand, as CelesTrak's: `pnpm exec convex run sourceStops:clear '{"source": "horizons"}'`.

### The last measurement, the axes and the flight back

- **The last measurement** comes from the header (`lastMeasurementMsOf`): the year from the revision, the instant 00:00 UTC of that day. A header that states none stops the source, since every position's label takes its date from it.
- **The axes.** The data file's reader checks Earth's axes at T-zero; positions the job builds reach `publishMission` without it, so `checkTracked` now checks them too: unit vectors at right angles in a right-handed order (`orientationAxesProblem`, in the flight model).
- **The flight back.** The spec's "shortly after" is now at most 120 s (`MAX_FLIGHT_BACK_SECONDS`, in `trackedTrajectory` and `checkTracked`, and docs/spec/flight-model.md, "Followed payloads before measured data"), the project's figure; Roman's is 25 s. Positions that start later are refused, since the payload would be Predicted from its deployment until then, which is not built.

### What is stored

| Table | One document per | Holds |
|---|---|---|
| `horizonsMissions` | Mission the job refreshes: Roman | The run lease; the last run (when, its result, its requests and a summary); and the stored solution without its states: digest, revision, statement, trajectory files, last measurement, first and last state, state count, when each request was answered and the latest of them, the request count, when stored, and the id of its states. About 1.4 KB at full size |
| `horizonsTrackedStates` | The stored solution's states, the latest only | The digest and the states, 56 bytes each: 18,872 bytes for 337 |
| `horizonsRequests` | Request, in the last 2 hours | When, what for (`probe`, `minute`, `tenMinute`, `hourly`), its status and whether it stopped the source. About 0.14 KB; older rows are deleted |

No raw answer is kept: the tables are about 1.5 MB a change, and the states chosen from them are what the publisher needs.

### What the publisher reads, and when

The publisher builds Roman from the data folder's file, as before, unless the job has stored a solution fetched after that file's tables were, which it then uses in the file's place (`horizonsPositions` in `convex/publisher.ts`). The stored text joins the data the publisher hashes in the file's place, so a new solution reads as new data, and Roman's trajectory file gets a new revision.

- **On the 30-minute runs that do not build Roman: nothing.** Roman is hand-written, so it is built only at its next check, every 12 hours outside a live window (`handWrittenNextCheck`), at `checkNow`, or by `publishNow`.
- **At each build of Roman:** Roman's one document, 1,213 bytes as the log counted it (`storedSolution`), or nothing but an index lookup while the job has stored none; and, only while the stored solution is the one in use, its states, 19,102 bytes (`storedStates`), whose digest is checked. A build of any other mission reads nothing of the job's.
- **`publisher:dryRun`** makes Roman's files from the data folder's file alone, as the site's build does, so its pinned digests are unchanged.
- **A new solution reaches the site** at Roman's next build, which by the 12-hour check alone could be up to 12 hours late. So when a run stores a solution while the scheduled publisher is on (`PUBLISHER_SCHEDULED`), it schedules `publisherSchedule:checkNow` for Roman at once, as `missionSettings:change` does, and says so (`publishAsked`), which publishes Roman to the data host at once.

### Its cost on the free plan

Measured on Convex's local backend over the full tables, each function's database I/O as the backend's function log counts it (`databaseIoReadBytes` and `databaseIoWriteBytes`); a figure worked from a measured one is said so. New solutions are taken to come about weekly, as the jumps between solutions in the file did ("Known limits" in the flight model's README, "Roman's Tracked positions"), so about 4 changed runs a month; at worst every day.

| | Expected: 26 unchanged runs and 4 changed a month | Worst: a new solution every day |
|---|---|---|
| Requests to Horizons | 1 a day, 4 on a change day: about 42 a month | 4 a day: 120 a month |
| Bytes from Horizons | About 8 KB a day, the first request; about 1.5 MB on a change day, the first request and the three tables (about 0.37 MB gzipped, if Horizons compresses, which is not known): about 6.3 MB a month | About 45.6 MB a month |
| Function calls | 5 an unchanged run, 8 a changed one, plus Roman's publish at once on each change: about 200 a month, 0.02% of 1,000,000 | About 570, 0.06% |
| Database I/O, the job | About 13.8 KB an unchanged run (Roman's document of about 1.4 KB read in each mutation, the last requests and the settings entry); about 60 KB a changed run, worked from a measured one with the old states deleted: **about 0.6 MB a month** | **About 1.8 MB** |
| Database I/O, the publisher | About 20.3 KB at each build of Roman while the stored solution is in use (Roman's document and the states); 64 builds a month and 4 publishes at once of about 46 KB each: **about 1.5 MB a month** | **About 3.2 MB** |
| **Database I/O in all** | **About 2.1 MB a month, 0.2% of the 1 GB** | **About 5 MB, 0.5%** |
| Database storage | About 21 KB, constant: the latest states, Roman's document and a few request rows. The states grow by about 4 KB a month as the path lengthens | The same |
| Action compute | A changed run takes about 30 s on the local backend, the waits between requests, plus Horizons' own answer times, so about a minute; a daily unchanged run a second or two, an estimate: about 0.005 GB-hours a month of the 20 at 64 MiB | About 0.03 GB-hours |

The other jobs are expected at about 0.77 to 0.88 GB a month, 0.97 to 1.08 GB at worst ("Its cost on the free plan" under "The scheduled publisher"), so the margin is thin; this job adds about 0.002 GB expected and 0.005 GB at worst, below the plan's estimate of 5 to 25 MB, because the publisher reads the states only at Roman's builds and the job stores only the states chosen, not the tables. Switched off, a run costs one function call, 30 a month, and reads nothing, and the publisher's lookup of Roman's document finds none, which the log counts as 0 bytes.

**At full size.** Over the whole tables, the job stores the data folder's file's 337 states, about 19 KB, and Roman's document, about 1.4 KB. A publish of Roman from the job's states takes about 1 s on the local backend, against about 0.6 s from the data folder's file. The backend's log reports 64 MB, the limit, for every function whatever it used, so memory was measured in Node: a run's live heap rises by at most about 7.4 MB, the tables as read and their states. The action completes within the 64 MiB limit at full size; transient peaks while a table is parsed are not measured.

### On a schedule

**Why once a day, and what follows a new solution.** data-sources.md asks for Roman's positions to be refreshed once a day while the mission is Active. A stored new solution publishes Roman at once rather than at its 12-hour check, at one extra publish per new solution, about 4 a month. A changed shape or a refused answer stops the job and emails at once, so nothing more is asked of NASA/JPL until the stop is cleared by hand.

So `crons.ts` has the entry "refresh Roman's Tracked positions from Horizons", which calls `horizons:refreshTrackedPositions` at 07:23 UTC (`23 7 * * *`), the project's choice: a minute off the hour, clear of 00:00 to 06:00 UTC, and hours from CelesTrak's runs at 09:17 and 21:17. The function is the one run by hand, already internal, so the cron job calls it as it is, and both behave the same.

- **Gated on `HORIZONS_FETCHING` alone.** While it is not `on`, as on a fresh deployment, a run makes no request, reads and writes nothing, and returns why.
- **A scheduled run is a run by hand:** at most 4 requests, the same limits, the same stops. A stop holds the scheduled runs too, until it is cleared by hand.

### Its tests

`test/horizons-job.test.ts`, on the in-memory stand-in with the excerpts and a made-up new solution: switched off, nothing; an unchanged header, one request and nothing stored; a new solution, four requests 10 s apart, stored, and the digest moved by the next; a 503 and Horizons' error text, each a stop with an urgent alert and the last good positions kept; a throw after the lease is taken, recorded as a failed run with a digest alert, the lease given back and the next run going ahead at once; one whose failed run cannot be recorded, a stop and the run's own fault thrown on; a run started just after an answer that came 30 s late, held by the gate until 10 s after that answer; and the publisher, which reads the stored states only once a solution fetched after the data folder's file is stored, and then publishes a new trajectory file. `test/real-backend/horizons.real.ts`, on Convex's local backend, against a stand-in on the loopback address: a new solution fetched compressed, 10 s apart on the real clock, and stored, then a 503 that stops the source and keeps it; and switched off, nothing.

### Its choices

- **A new solution publishes Roman at once:** `checkNow` while the scheduled publisher is on, otherwise up to 12 hours late ("What the publisher reads, and when").
- **A day with a new solution makes 4 requests:** the first request and three tables.
- **Stopping on a changed shape, and on tables the library refuses.** Both stop the source, urgently; CelesTrak's job raises a digest alert for a changed shape instead, and does not stop.
- **The flight back's limit of 120 s** is the project's figure ("The last measurement, the axes and the flight back").

### Its known limits

- **The hourly table grows** by about 7 KB a day of the mission: about 2.6 MB a year, under the 8 MiB read (`MAX_ANSWER_BYTES`) for about three years, and parsed within the action's 64 MiB.
- **Horizons' coverage of Roman ends 2028-11-08** in the header of 2026-11-18; an hourly table asked past the end of coverage would be refused, and stop the source.
- **A stop is not undone by a later good answer.** Only a clear by hand ends it.
- **No stall watch.** A daily run that never starts raises nothing.
- **The status file's `sourcesLastAnswered` stays empty** for Roman, as before: the job does not report Horizons' answers on the page.

## Writing published files to R2

**What exists.** `publishFile` in `convex/cloudflareTarget.ts` writes one published file to an R2 bucket with S3 PutObject, through R2's S3-compatible API, and once R2 has taken it asks Cloudflare's API to purge the file's address from the cache, every copy Cloudflare keeps of it ("The purge" below), as "Status file details that matter" in [operations.md](../../docs/spec/operations.md) expects. It is the one place either is requested, as `fetchAnswer.ts` is for sources; the decisions are pure, in `src/cloudflare/`: the settings (`settings.ts`), the SigV4 signing (`sigv4.ts`), and the requests' shapes, the cache lifetimes and how each answer is read (`requests.ts`). Every file is sent as `application/json`, with the `Cache-Control` the flight-model README gives each kind ("Publishing and reading"): `max-age=31536000, immutable` for a trajectory file, `max-age=60` for the mission file and the mission list, `max-age=2, stale-while-revalidate=3` for the status file, and `max-age=30` for the sources file ("The sources file"). The status file's two numbers are starting values, one 5-second poll together, and the cache measurement of 2026-11-17 gave no reason to change them ("The result" under "The cache measurement"). The body's hash is signed with the request. No redirect is followed, each request gives up after 15 seconds, and an answer is read only up to 16 KB: an S3 error's `Code` and the purge's `success` and first error `code`. What it returns never holds either secret. What `publishFile` returns says what is known:

| Outcome | Means | The caller |
|---|---|---|
| `off` or `refused` | A setting is missing or malformed, or the key cannot be a published file's. Nothing was requested | Writes nothing, and says why |
| `notWritten` | R2 answered with a status other than a success, and its S3 error `Code` when it gave one. Nothing was purged | A 4xx other than 408: treats the file as not written. A 500 or above, or a 408: as for `writeUnconfirmed`, since R2's "Error codes" (last updated 2026-11-10) says of `500 InternalError` only "Retry the request" and of `503 ServiceUnavailable` "Retry with exponential backoff", and nothing on R2's pages says such a write did not complete |
| `alreadyThere` | Only for a file sent `createOnly`: R2 answered `412 PreconditionFailed`, so an object is already at the key and nothing was written or purged. R2 does not say whose object it is | Reads it as written only if its store says those same bytes may already be at that key, as after a `writeUnconfirmed`; otherwise refuses to treat the key as its own, at every publish ("The conditional PUT" under "The publisher") |
| `writeUnconfirmed` | No status came back, as at the time limit: R2 may or may not have stored the file. Nothing was purged | Retries the whole `publishFile`. That is safe: a PUT of the same bytes to the same key is idempotent |
| `writtenNotPurged` | R2 answered with a success, which is enough without its body, but Cloudflare did not take the purge of one copy or more: `notTaken` lists each, with the `Origin` it was cached for, null for the copy with none, and its own `failure` | Retries the purge alone, whole, with `purgeAddress(env, key)`, which writes nothing |
| `written` | R2 took the file and Cloudflare took the purge of every copy of its address | Done |

`purgeAddress` reads the same settings and makes no request while one is missing; it purges every copy, as `publishFile` does, and returns `purged` only if Cloudflare took all of them, otherwise `notPurged`, with the same `notTaken`. `writeFileOnly`, which only the probe calls and only for the cache measurement ("The cache measurement" below), makes the same PUT and asks for no purge: it reads the same eight settings, answers `off` while any is missing, and returns `writtenNoPurgeAsked` where `publishFile` would purge. `purgeAddress` takes an `originHeader` for the probe alone, which purges only the copy cached for that `Origin` ("The probe" below).

**The purge.** Cloudflare keeps a cached copy of a file for each `Origin` a request sends, and one for requests with none ("What Cloudflare's pages say" under "The cache measurement"). The site's pages read the data host from another origin, `https://www.openlaunchtracker.org` reading `https://data.openlaunchtracker.org`, as `https://staging.openlaunchtracker.org` read `https://staging-data.openlaunchtracker.org` until 2026-11-26, so the copy a viewer's browser gets is the one kept for the site's `Origin`. The cache measurement of 2026-11-17 found that the purge the publisher sent until then, the address alone, cleared only the copy for requests with no `Origin`: a file written again at a trajectory file's lifetime came back new at once with no `Origin`, and stale for all of the 80 seconds watched with the site's, in both watches ("The result" under "The cache measurement"). The probe's purge naming the site's `Origin` cleared the site's copy at once in 17 of 17 writes. The copy with no `Origin`, purged by the address alone in the same writes, was new by the first request after the probe returned in every write but one, in which it was new about 3.6 s after; so a purge Cloudflare has taken can take effect seconds later. For the mission file and the mission list, written over in place with a minute's lifetime, the edge could have gone on serving a viewer's page the old copy for that whole minute. The purge below cures that at the edge only. A purge does not reach a browser's own cache ("Purging Cloudflare's cache does not affect assets stored by a visitor's browser", "Edge and Browser Cache TTL", last updated 2026-08-14), so a browser that already holds the mission file or the mission list keeps using it for up to that file's lifetime, a minute, after a write, whatever is purged; and the status file for its `max-age` of 2 seconds, and 3 more while it asks again. So every purge the client makes now clears every copy: the address alone, then the address with each origin in `SITE_ORIGINS`, one request each, listed in that order (`purgedCopies` in `src/cloudflare/requests.ts`) and sent at once. With staging's one site, a purge of the mission list is these two requests' bodies:

```json
{"files":["https://staging-data.openlaunchtracker.org/v1/missions.json"]}
{"files":[{"url":"https://staging-data.openlaunchtracker.org/v1/missions.json","headers":{"Origin":"https://staging.openlaunchtracker.org"}}]}
```

- **Why one request for each copy.** Cloudflare's API reference, "Purge Cached Content" (`POST /zones/{zone_id}/purge_cache`, read on 2026-11-17 with a generic client; the page shows no date), gives the body as "One of the following", and among them two forms for files: `CachePurgeSingleFile`, "files: optional array of string", "Full URLs, such as `https://www.example.com/css/styles.css`. Targets the content cached for each URL. If your cache key includes request headers, send objects with `url` and `headers` instead"; and `CachePurgeSingleFileWithURLAndHeaders`, "files: optional array of object {headers, url}", "URLs with the request headers your cache key uses", with `headers` optional, "Request headers and the values the content was cached with", and "When you send the `Origin` header, include the scheme and hostname. Include the port unless it is the default for the scheme: 80 for `http`, 443 for `https`." An array that mixes a string and an object is neither form, so the copy with no `Origin` and a site's copy cannot share one request in the forms the measurement sent. One request of objects only, with the copy for no `Origin` as `{"url": …}` and no `headers`, would fit the second form; but that such an object names the copy with no `Origin` rests on "Purge by single-file" (last updated 2026-09-29), "If any header or cookie is missing from the purge request, Cloudflare treats it as an empty value in the cache key", which it says of custom cache keys, not of the `Origin` in the default one, and nothing has measured it. Each request the client sends is instead one of the two the measurement's probe sent and saw take effect: the address alone as a string, and one object naming one `Origin`. The cost is one more request for each site, which Cloudflare's limits leave ample room for ("Cloudflare's purge limits" under "The publisher").
- **Sent at once, and taken only when every copy's purge was taken.** A purge's requests, one for each copy, are all sent at once, and the purge waits for every answer; each request has its own 15-second time limit, so a purge waits at most one time limit however many sites there are, as the purge of the address alone did. Every copy's request is sent whatever the others' answers, so that each copy Cloudflare will purge is purged; the purge is `purged`, and the write `written`, only if Cloudflare took all of them, and otherwise `notPurged` or `writtenNotPurged`, listing in `notTaken`, in the order of `purgedCopies` (the copy with no `Origin` first), each copy it did not take with its own `failure`. So nothing is recorded as purged while any copy's purge is still owed. The publisher checks its 5-minute limit before each purge it makes alone, never between a purge's copies, so a purge it starts sends every copy's request; one the limit stops is owed whole, as before ("A late commit" under "The publisher").
- **A partial purge is retried whole.** The retry within a publish (`purgeAddress`) and a purge owed from an earlier one purge every copy again, not only those not taken, so the store needs to know only whether a file's purge is owed, as `purgeOwed` already says. That is safe because purges are idempotent here: a purge only removes a cached copy, and the bucket already holds the file written, so a copy purged twice costs one more `MISS`, which fetches the same bytes from R2. A purge never puts content in a cache, so it cannot make a late commit of an older write ("A late commit" under "The publisher") any worse.
- **What has been seen.** The measurement saw the probe's two requests take effect, sent one after the other, at a status file's lifetime, at a trajectory file's, and across twelve writes five seconds apart, from one computer through one Cloudflare data center, with the one late purge above. The client's own sending of them, at once, for the publisher and the probe, ran against Cloudflare the same day: in a repeat of series 4 both copies were new at the first request after each of two writes ("The result" under "The cache measurement").
- **The other cure, not taken.** Serving the published files from the site's own origin, such as under a path of `staging.openlaunchtracker.org`, so that a page's `fetch` is same-origin and, by the Fetch standard, sends no `Origin` on a `GET`: the one copy a viewer's browser gets would then be the copy a purge of the address alone clears. Not taken because it moves the data host: the bucket's custom domain, its CORS policy, the data host's cache rule and the site's own hosting, which is deployed apart from the data, would all change, on Cloudflare's side and the site's, where naming the sites is a change to the client alone.

**Who calls it.** The probe ("The probe" below), run by hand, the sources file's write ("The sources file"), and the publisher ("The publisher" below), by hand with `publishNow` and on a schedule through the scheduled publisher ("The scheduled publisher"). The publisher decides what to write and in what order, numbers its revisions, keeps the store of what was published, and alerts the maintainer. Besides the stand-ins in `test/`, the client has run against Cloudflare through the probe, for the cache measurement ("The result" under "The cache measurement"), and through the publisher.

Two duties fall to the publisher, as nothing here enforces them:

- **An address is never written again with different content** (the flight-model README, "Never use an address again for different content"). This matters most for a trajectory file, served `immutable` for a year: overwriting one would leave caches and browsers holding the old content as current. The publisher checks a key against what it has published before writing ("The publisher" below). A file sent with `createOnly` also carries a conditional PUT, `If-None-Match: *`, signed with the rest of the request, so that R2 itself refuses to write over anything at its key. R2's own page, "Conditional operations" (last updated 2026-11-10), says PutObject accepts it, that with it the write "succeeds" only when no object is at the key, that R2 evaluates it "atomically against the committed bucket state, as part of the same write that commits the object", and that when it fails R2 answers `412` with the code `PreconditionFailed`; its "Consistency model" page (same date) adds that "it is therefore safe to rely on `If-None-Match: *` for 'create-once' semantics". So a retry after `writeUnconfirmed` of a file that did arrive is answered `412`, which the client returns as `alreadyThere`, and the publisher reads as written. R2's page is plain that a `412` shows only that "an object already exists at the key", and that telling whose takes a `HeadObject` comparing a unique metadata value sent with the write, which this client does not send or read. The publisher relies instead on two things: a trajectory file's key carries a digest of its content, and it reads `alreadyThere` as written only for bytes its store says may already be at that key, confirmed or sent before with no answer. The publisher sends trajectory files `createOnly`, and nothing else: the mission file, the status file and the mission list stay at one address and are written over by design.
- **Cloudflare's limits on single-file purges.** Cloudflare's pages, read on 2026-11-16 and 2026-11-17, give 800 addresses a second and 100 a request on the Free plan, and one publish, with a request for each copy of each address, stays far inside it ("Cloudflare's purge limits" under "The publisher").

**Settings.** The first eight are required. While any of them is unset or malformed, `publishFile` makes no request at all and returns `off`, with a reason that names the settings and never their values; so unset means nothing is written. The R2 keys and the purge token are best entered in the Convex dashboard, under the deployment's environment variables, so that they stay out of the shell's history.

`SITE_ORIGINS` unset is `off`, as any other missing setting is, rather than a purge of the address alone. The reason: a publish that went ahead would write files and record them as purged while every viewer's copy was left to run out, a minute for the mission file and the mission list, which no outcome would show; and a setting forgotten would stay forgotten. Its reason says what is missing: "Publishing is off: SITE_ORIGINS is not set, so nothing is written. SITE_ORIGINS names the origins of the sites whose pages read the published files, such as https://staging.openlaunchtracker.org; without it a purge could not clear the copy Cloudflare keeps for each of them."

| Variable | Value |
|---|---|
| `R2_ACCOUNT_ID` | The Cloudflare account's id, 32 lowercase hexadecimal digits. It names R2's endpoint, `https://<id>.r2.cloudflarestorage.com`. |
| `R2_BUCKET` | The bucket the files go to, 3 to 63 lowercase letters, digits and hyphens. |
| `R2_ACCESS_KEY_ID` | The Access Key ID of an R2 API token with "Object Read & Write" on that bucket only. |
| `R2_SECRET_ACCESS_KEY` | The same token's Secret Access Key. A secret: read only inside the action that writes, never passed in a function's arguments or stored. |
| `CLOUDFLARE_ZONE_ID` | The id of the zone the bucket's custom domain is on, 32 lowercase hexadecimal digits. |
| `CLOUDFLARE_PURGE_TOKEN` | A Cloudflare API token with the `Cache Purge` permission, on that zone only if the token page allows it. A secret, kept as the one above. |
| `PUBLISHED_FILES_ORIGIN` | The origin viewers read the files from: the bucket's custom domain, `https` with no port or path, such as `https://staging-data.openlaunchtracker.org`. It is lowercased, so that the address a purge names is the one Cloudflare's cache keys the file by. A file's address, which the purge names, is this origin, a slash and the file's key. |
| `SITE_ORIGINS` | The origins of the sites whose pages read the files, comma-separated: 1 to 5, each `https` with no port or path, such as `https://staging.openlaunchtracker.org` for staging. Each is lowercased, as a browser sends its `Origin`; spaces around a comma and an origin given twice are let pass. Every purge clears the copy Cloudflare keeps for each of them as well as the one for requests with no `Origin` ("The purge" above). A page on an origin it does not name, such as a build of the site served on this computer, reads a copy no purge clears, which keeps a file for its whole lifetime. Anything else is refused, and publishing is off: "SITE_ORIGINS is not a comma-separated list of 1 to 5 https origins with no port or path, such as https://staging.openlaunchtracker.org". |
| `R2_ENDPOINT` | Optional, for tests: where R2's S3-compatible API is. Unset or empty means the account's own endpoint; anything else but a loopback address is refused. |
| `CLOUDFLARE_API_BASE_URL` | Optional, for tests: where Cloudflare's API is. Unset or empty means `https://api.cloudflare.com`; anything else but a loopback address is refused. |

**Whether Convex's runtime can sign, and the bundle.** Signing needs SHA-256 and HMAC-SHA-256 from Web Crypto, and nothing from Node. What is known, and how:

- SHA-256 through `crypto.subtle.digest` runs in Convex's default runtime: `sha256Hex` in `fetchAnswer.ts` hashes every answer of the Launch Library 2 job.
- HMAC-SHA-256 through `crypto.subtle.importKey` and `sign` runs in Convex's runtime too: the probe returns `written` on a cloud deployment, which needs a request R2 accepted as signed ("The probe" below). Convex's runtimes page lists `SubtleCrypto` without naming algorithms, so the probe's run is the proof.
- The code needs nothing else. Bundled with the options Convex's CLI gives esbuild for the default runtime (`platform: "browser"`, `format: "esm"`, conditions `convex` and `module`; read from `node_modules/convex/dist/cli.bundle.cjs`), `cloudflareTarget.ts` comes to about 12 KB with no import left, and run from that bundle in a context with web globals only (no `process`, `Buffer` or `require`), with Node's Web Crypto standing in, it derives AWS's example signing key. The tests check the signer against three of AWS's published examples.
- The bundle. The client adds about 12 KB to the package's bundle. The flight-model builder and publisher (`assembleMissionRecord`, `publishMission`) with `data/event-names.json`, `sites.json`, `droneship-positions.json` and one mission record, imported by relative paths from outside this package, bundle the same way, to about 0.6 MB with no import left. Convex's limit on code size, the bundle with all of the data the publisher would import, and the builder's memory and time on the local backend are in "Running the flight model in Convex" below.

**Setting up a data host.** Each data host is an R2 bucket with a custom domain on the project's zone, `staging-data.openlaunchtracker.org` for the staging bucket and `data.openlaunchtracker.org` for the production bucket:

- **The bucket and its domain.** Create the bucket, connect the custom domain to it with a minimum TLS version of 1.2, and set the bucket's CORS policy: any origin, `GET` and `HEAD`, exposing `Date` and `Age`, with a max age of 3600 seconds.
- **The cache rule** on that hostname: eligible for cache; edge TTL from the origin's `Cache-Control` header, otherwise bypass; browser TTL respecting the origin.
- **The credentials.** An R2 API token with "Object Read & Write" on that bucket only, and an account-owned token with the `Cache Purge` permission, entered as the settings above. Cloudflare's endpoint for verifying user tokens does not know account-owned tokens, so a purge token can be checked only by a purge: the probe's run proves the signing, the R2 keys and the purge token together ("The probe" below).

### The probe: `cloudflareProbe:run`

`cloudflareProbe:run` is an internal action that writes one small JSON file through `publishFile` and so purges its address as the publisher does, every copy ("The purge" above); four optional arguments, for the cache measurement, change which file, its cache lifetime, whether it is purged and whether it purges once more naming an `Origin` ("Its arguments" below). Nothing schedules it; it is run by hand. A `written` outcome proves that HMAC-SHA-256 runs in Convex's runtime, that the R2 keys can write to the bucket and that Cloudflare takes a purge with the token. It needs the functions pushed to the deployment first, and runs against a deployment whose settings hold the credentials. From this folder:

```sh
pnpm exec convex run cloudflareProbe:run
```

- **Its keys.** With no arguments it writes `probe/probe.json`. The published files are `missions.json` and everything under `missions/`, inside the version's folder, `v1/` (`packages/flight-model/src/publishing/paths.ts`), and `probe/` is beside that folder, not in it, so the probe can never overwrite one, and the client's key rules accept it as they are. The file stays in the bucket after a run; a later publisher that lists the bucket should expect it. A `written` outcome proves the signing, the R2 keys and the purge token; it does not prove that the custom domain serves the file or that the cache rule applies, which a request for the returned address shows. Convex refuses an argument the validator does not name, and the one that names a key, `name`, can only name one under `probe/`, so it cannot be made to write a published file.
- **Its cache lifetime.** By default it is sent as a status file, `max-age=2, stale-while-revalidate=3`, the shortest lifetime of the four kinds, rather than as a kind of its own: a copy cached before a purge is taken is gone within seconds, and it is how the status file will be sent. Each run writes the key again with a new time. The rule that an address never gets different content is for published files; the probe file is not one, and lives in a cache for seconds. It stays in the bucket after a run; nothing deletes it.
- **What it writes.** `{"probe":"Open Launch Tracker","time":"<ISO 8601 instant>"}`, 65 bytes.
- **Its arguments,** each optional, for the cache measurement ("The cache measurement" below):
  - `name` writes `probe/<name>.json` in place of `probe/probe.json`. It must be lowercase letters and digits in words joined by single hyphens, at most 40 characters; anything else throws before anything is requested, so no name can leave `probe/`. A new name is a file never written before, as the measurement of a cached 404 needs.
  - `fileKind`, `statusFile` (the default) or `trajectoryFile`, sends it with that kind's `Cache-Control`: `max-age=2, stale-while-revalidate=3` or `max-age=31536000, immutable`. A probe file sent as a trajectory file and written again is what the publisher must never do to a published file, and is why it gets a name of its own: any copy of it outside the edge, which a purge does not reach, may be kept for a year. Only the measurement asks for it.
  - `purge: false` writes the file through `writeFileOnly` and asks for no purge. Unset or `true`, it purges as before.
  - `purgeOrigin`, an origin of the project's own sites such as `https://staging.openlaunchtracker.org` (`https` on `openlaunchtracker.org` or a subdomain, or `http` on the loopback address), purges once more once the file is written and purged as the publisher does: the copy for that `Origin` alone (`purgeAddress` with `originHeader`, above), in one more request. It returns `written` only if Cloudflare took every purge, and `writtenNotPurged`, naming in `notTaken` each copy it did not take, otherwise. It is refused with `purge: false`. Since the publisher's purge names each origin in `SITE_ORIGINS`, it repeats the purge of a site that setting names, and is of use for measuring an origin it does not, such as a site served on this computer. It is kept so that the cache measurement's procedure runs as written.

  For example, `pnpm exec convex run cloudflareProbe:run '{"name":"m2-status-nopurge","purge":false}'`. With none of them it writes `probe/probe.json` and purges it as the publisher does, every copy. An argument it refuses, a name or a `purgeOrigin`, throws before the settings are read and before anything is requested. Otherwise it makes no request while any of the eight settings is missing or malformed, `SITE_ORIGINS` included, and answers `off`.
- **What it returns.** `outcome`, which is what `publishFile` returned, or with `purge: false` what `writeFileOnly` returned; `key`; `fileKind`; `purge`; `purgeOrigin`, or null; `bytes`, the file's length; `time`, the instant written in it; and `answeredAt`, the instant by the deployment's clock when the client returned, so when R2's answer, and the purge's if one was asked for, were in. The measurement counts from `answeredAt`. It holds no secret, and of the settings only two kinds of public address: the published origin, within the file's address, and, for a purge not taken, the origins of `SITE_ORIGINS` that `notTaken` names. Any other setting's value in a failure's reason, a purge's included, as an error from `fetch` may name the URL, is replaced by the setting's name, such as `[R2_ACCOUNT_ID]`.

What each outcome means for the three things it proves:

| `outcome.kind` | Means |
|---|---|
| `off` | A setting is missing or malformed, and `reason` names it. Nothing was requested and nothing is proven |
| `refused` | Cannot happen while every key under `probe/` that a name can make passes the client's key rules. It would mean those rules changed |
| `notWritten` | HMAC-SHA-256 ran in Convex's runtime, since the request was signed and sent, but R2 refused the file: `failure.status` and the S3 error `Code` say why. `SignatureDoesNotMatch` most likely means a wrong `R2_SECRET_ACCESS_KEY`, as the signer reproduces AWS's examples in the tests; `AccessDenied` a token without write on the bucket; `NoSuchBucket` a wrong `R2_BUCKET`. These codes are S3's; which ones R2 sends for each mistake was not checked |
| `writeUnconfirmed` | HMAC ran, but no status came back from R2, within 15 seconds or at all, so the keys are not proven, and `reason` says what happened. Run it again. If it comes from a wrong `R2_ACCOUNT_ID`, which names an endpoint that is not the account's, running it again will not cure it: check the account id |
| `writtenNotPurged` | HMAC ran in Convex's runtime and the R2 keys wrote the file, but Cloudflare did not take the purge of one copy or more: `notTaken` lists them, each with its own `failure`: its status and Cloudflare's first error code, or a network failure. If no copy was taken, the purge token, or `CLOUDFLARE_ZONE_ID`, is wrong or lacks the permission. Running it again retries both |
| `written` | All three are proven: HMAC ran in Convex's runtime, the R2 keys wrote the file, and Cloudflare took the purge of every copy of `outcome.address`. Cloudflare's answer to a purge does not confirm that anything was cached or removed, only that it was taken |
| `writtenNoPurgeAsked` | Only with `purge: false`: HMAC ran and the R2 keys wrote the file at `outcome.address`, and no purge was asked for, so the purge token is not proven |

If HMAC-SHA-256 is not available in Convex's runtime, the run fails with an error from `crypto.subtle` instead of returning an outcome, and nothing is requested, as the signing comes before the request.

**What a request for the probe file shows.** After a `written` run, a request from outside for the returned address answers 200, `application/json`, with `access-control-allow-origin: *`, `access-control-expose-headers: Date,Age` and `cache-control: max-age=2, stale-while-revalidate=3`, and repeated requests see `cf-cache-status` go `MISS`, `HIT`, `UPDATING` and `MISS` again within seconds. That shows the custom domain serves the bucket, its CORS policy applies, and the edge keeps the origin's 2 seconds; the cache measurement below is the full test.

### The cache measurement

The "risk to test early" in [milestones.md](../../docs/spec/milestones.md): "Publish a test file and measure, to confirm the expected design in operations.md: clear the cached file on each write". It measures what a viewer gets from the data host after a file is written again. A status file is written at least every 5 seconds inside a live window, and a viewer's page asks for it every 5 seconds ([live-mode.md](../../docs/spec/live-mode.md)), so the live view rests on a new status file reaching viewers within seconds. Two caches stand between a write and a viewer. One is Cloudflare's, at the edge, which the cache rule should make follow the origin's `Cache-Control`, and which the purge after each write should clear. The other is the viewer's browser, which the page's `fetch` uses, as it asks with the default cache mode (`packages/site/src/lib/published/read-file.ts`); the browser keeps whatever `Cache-Control` reaches it, and a purge does not reach it. What it found is in "The result" below; the procedure stays here to repeat it.

**What Cloudflare's pages say,** read on 2026-11-17 with a generic client, before the measurement; "The result" below says what of it held:

- "Cache keys" (last updated 2026-10-30): "A default cache key includes: 1. Full URL … 2. Origin header sent by client (for CORS support)." The same page: "The `Origin` header is always included unless explicitly excluded", and its table of what each plan may change gives "Headers" as "No" on the Free, Pro and Business plans and "Yes" on Enterprise. "Cross-Origin Resource Sharing (CORS)" (last updated 2026-05-06) says the same: Cloudflare identifies "cached assets based on the `Host` Header, `Origin` Header, URL path, and query. This allows different resources to use the same `Host` header but different `Origin` headers." So the edge keeps one copy of a file for each `Origin` it is asked with, and one for requests with none. The site's page reads the data host from another origin, so the copy its viewers get is the one kept for `Origin: https://staging.openlaunchtracker.org`.
- "Purge by single-file" (last updated 2026-09-29), under "Resources with special headers": a purge made in the dashboard "does not clear objects that contain any of the following: Origin header …"; they can be purged with the API, and "In the `headers` object of the request body, include the header values that match those used in the cached resource's cache key." Under "Custom cache keys": "If any header or cookie is missing from the purge request, Cloudflare treats it as an empty value in the cache key." The API reference, "Purge Cached Content" (read the same day; it shows no date), gives the form, `files` as objects with `url` and `headers`, and says: "When you send the `Origin` header, include the scheme and hostname. Include the port unless it is the default for the scheme". `purgeRequest` in `src/cloudflare/requests.ts` then sent `{ "files": [<address>] }`, with no headers, as the publisher's only purge. By these pages, then, the publisher's purge cleared the copy kept for requests with no `Origin`, which no browser reading from the site gets, and left the copy kept for the site's `Origin` to run out. The pages do not say this in so many words of a purge by the API without headers; it is what they imply, and the measurement was to say. It said so ("The result"), and the publisher's purge now names each site's `Origin` too ("The purge" under "Writing published files to R2").
- "Edge and Browser Cache TTL" (last updated 2026-08-14): the minimum Edge Cache TTL on the Free plan is "2 hours". Of the browser: "By default, Cloudflare honors the cache expiration set in your `Expires` and `Cache-Control` headers but overrides those headers if: The value of the `Expires` or `Cache-Control` header from the origin web server is less than the Browser Cache TTL Cloudflare setting", whose default is "4 hours"; "Unless specifically set in a cache rule, Cloudflare does not override or insert `Cache-Control` headers if you set **Browser Cache TTL** to **Respect Existing Headers**"; and "Purging Cloudflare's cache does not affect assets stored by a visitor's browser."
- "Cache Rules settings" (last updated 2026-10-15), of the Edge TTL setting the cache rule uses: "**Use cache control-header if present, bypass cache if not**: If a cache-control header is present on the response, follow its directives. If not, skip caching entirely."
- "Cloudflare cache responses" (last updated 2026-09-04): `Age` "resets on revalidation against the origin, on purge, or on eviction"; Cloudflare "sets `Age` on `HIT`, `STALE`, and `UPDATING` responses", and not on `MISS`, nor on `EXPIRED` or `REVALIDATED` when the request revalidated against the origin, nor on `DYNAMIC` or `BYPASS`. "Revalidation" (last updated 2026-09-29): under `stale-while-revalidate` the first request after expiry "immediately receives stale content with an UPDATING status", as do the requests after it "until the origin responds".
- "Default cache behavior" (last updated 2026-09-14) gives 404 and 410 a default edge TTL of "3m" "when a `cache-control` directive or `expires` response header are not present", and R2's "Consistency model" (last updated 2026-11-10) says: "By default, Cloudflare's cache will cache HTTP 404 (Not Found) responses automatically. If you upload an object to that same path, the cache may continue to return HTTP 404s until the cache TTL (Time to Live) expires and the new object is fetched from R2 or the cache is purged." Under the Edge TTL setting above, a 404 that comes without `Cache-Control` should not be cached at all.
- "Purge by single-file" also says "cached resources are instantly removed from the stored assets in your Content Delivery Network (CDN) across all data centers", and warns about a cache rule that matches only on `GET` ("Cloudflare's purge limits" under "The publisher").
- Whether the `Date` header on a cache hit is the time of the answer or the time of the response that was cached: none of the pages read for this says. The summary shows which, by comparing this computer's clock with `Date` on answers with an `Age` and on those without: it is the time of the answer ("The result").

**What the probe can do for it.** Its four optional arguments ("Its arguments" under "The probe") make it the only writer the measurement needs: a file of its own name, which may never have been written, as a cached 404 needs; a trajectory file's lifetime; no purge; and a purge that names the site's `Origin` too, which is the cure the pages above suggest, so that one session both tells the causes apart and tries the cure. The measurement showed that the cure works, and the publisher's purge now makes it: every purge the client makes, the publisher's and the probe's, clears the copy for each origin in `SITE_ORIGINS` as well as the one with no `Origin`, its requests sent at once ("The purge" under "Writing published files to R2"). So the probe with no arguments now purges as series 3 did, and needs `SITE_ORIGINS` set as well as `PUBLISHED_FILES_ORIGIN`.

**The script.** `scripts/measure-cache.ts`, run by hand in Node, makes only `GET` and `HEAD` requests, follows no redirect, writes nothing at the data host and holds no credentials. It accepts only the project's own hosts, `openlaunchtracker.org` and its subdomains over `https`, and the loopback address, so a mistyped origin cannot send its requests to anyone else. It appends each request as one JSON line to the file given with `--out`, which must be new and outside the repository, by its real path, and prints a short table. Each line records, with times to the millisecond by this computer's clock, when the request was due and sent, the `Origin` it sent, the status and the `Date`, `Age`, `Cache-Control`, `Expires`, `CF-Cache-Status`, `ETag`, `Last-Modified`, `Access-Control-Allow-Origin`, `Access-Control-Expose-Headers`, `Location`, `Content-Type`, `Content-Length`, `Vary` and `CF-Ray` headers, and the body's SHA-256 and the `time` written in it, so a stale body shows as stale. Its commands, from this folder:

- `pnpm measure-cache watch <origin> <path> --out <file> [--seconds 80] [--every 0.5] [--bust] [--page-origin <origin>]... [--no-page-origin]` asks for the file at each tick, every `--every` seconds for `--seconds`: once for each `--page-origin` given, sending that `Origin`, and once with no `Origin` for `--no-page-origin`; with neither, once with the staging site's. With `--bust` it also asks with a unique query (`?olt-measure=…`), which the edge's cache cannot answer, so that it shows what R2 holds. It prints a line whenever an answer changes. A tick that falls due while the one before is still waiting is skipped, and the summary says so.
- `pnpm measure-cache checks <origin> <path> --out <file> [--page-origin <origin> | --no-page-origin]` makes the one-off requests: a `HEAD`; three `GET`s a second apart, to see whether they land on a cached copy and how `Age` runs; a cache-busting `GET`; a `GET` with `If-None-Match` from the last `ETag`, and one with `If-Modified-Since` from the last `Last-Modified`; and two `GET`s a second apart for a file beside it that is not there, for the 404 and whether it is cached.
- `pnpm measure-cache browser <page address> <file address> --out <file> --playwright <path> [--chrome <path>] [--seconds 90] [--every 5]` opens the page in a fresh headless Chrome, with every host but the page's and the file's made to fail to resolve and no proxy (`--no-proxy-server`, so that a system proxy cannot carry a request past that rule; added after the run of 2026-11-17, which was made without it), and from that page calls `fetch` on the file every `--every` seconds, as the site's page does (`credentials: "omit"`, `redirect: "error"`, the default cache mode). It records what the page sees, which is the body and the headers a page may read, not the CORS headers or `CF-Ray`, and what Chrome's own network log saw: whether its cache answered, `CF-Cache-Status` and `Age`, and any request it made in the background, as under `stale-while-revalidate`. It does not use Playwright's routing, which Playwright's documentation says "disables http cache". `--playwright` is the path of playwright-core's `index.mjs`, which is not a dependency of this repository: use a copy of playwright-core outside the repository, installed in `<a folder outside the repository>/node_modules/` (the run of 2026-11-17 used 1.65.1), and `--chrome` defaults to the installed Google Chrome.
- `pnpm measure-cache summarize <files>...` reads raw files and the probe's saved results together, telling them apart by their first line. For each raw file it prints counts by series (the `Origin` sent, or the browser), status and `CF-Cache-Status`; the highest `Age`; the redirects; the ticks due and sent, the longest gap between them and how late a request was sent; each `Cache-Control`, `Expires` and CORS header seen; each distinct body, with when it was first and last seen; and this computer's clock against `Date`. Then a row for each write and each series, measured from the write's `answeredAt` until the next write of the same key: the requests and those with no answer, which are left out of the rest; when the first fresh body came, and the last body that was not fresh; the same for the cache-busting requests; the highest `Age`; whether `Cache-Control` reached the viewer as the probe sent it; for the browser, how many answers came from its own cache; and what was served at 1, 2, 5, 10, 30 and 60 seconds. Every seconds figure carries "±1": it is this computer's send time minus the probe's `answeredAt` by Convex's clock, and the offset between those two clocks is not known finer than a second. Whether a body is fresh is read from its content, so the clocks cannot turn a fresh answer stale. A write that no `watch` or `browser` run followed, such as the one that makes a file before its checks, gets no row and is named as not measured.

`test/measure-cache.test.ts` checks the script against a stand-in on the loopback address that plays a cache: a copy kept for each `Origin`, which a purge of the address alone clears only for requests with none; a body kept for a while after a write unless purged; an `Age` that runs; a 404 kept after the file appears; a dropped connection; and a redirect. The `browser` command was run against two stand-ins on the loopback address on 2026-11-17, a page and a file on different ports, with a copy of playwright-core outside the repository and Chrome: asked every second, Chrome answered every `fetch` from its own cache, and every other one it also asked again in the background, so the page saw a write up to about two seconds late. That is the stand-in, not Cloudflare. Its pure parts, matching Chrome's log to each `fetch`, are in the tests; the command itself is not, as it needs Chrome.

**The procedure.** A measurement writes test files under `probe/` with the probe's arguments while the script watches them from outside, in eight series: a status file purged as the publisher purges (series 1), not purged (series 2), and purged naming the site's `Origin` too (series 3); a trajectory file's lifetime with the publisher's purge (series 4) and with none (series 5); a 404, then the file (series 6); the live cadence, twelve writes about 5 seconds apart (series 7); and Chrome on the site's own page (series 8). It needs the functions with the probe's arguments pushed to the deployment measured, and `PUBLISHED_FILES_ORIGIN` and `SITE_ORIGINS` set there; nothing else, no paid plan and no change in Cloudflare's dashboard. Setting them also lets `publisher:publishNow` write to the bucket. The run of 2026-11-17 made 37 writes and about 7,700 requests in about 26 minutes, from one computer through one Cloudflare data center.

What would show the design defeated, and where the cure is:

- **The page's copy is kept for its `Origin`, which the purge does not name:** requests with no `Origin` are fresh within a second of each write, while those with the site's `Origin` stay stale until their copy runs out. The cure is a purge that names the site's `Origin` too, as the publisher's now does ("The purge" under "Writing published files to R2").
- **The browser's cache:** the `Cache-Control` a viewer receives is longer than the one sent, or an `Expires` hours ahead appears: Cloudflare's Browser Cache TTL is raising the origin's lifetime. The cure is in the cache rule, whose Browser TTL is to be "Respect origin".
- **A purge that clears no copy:** every series looks like series 2, stale after the write with `Age` running on, while the probe returned `written`. A cache rule that matches only on `GET` does this, as Cloudflare's page warns. The cure is in the cache rule's expression.
- **A long cached 404:** a cached 404 outlasts the write by more than a few seconds even with both purges, so a page that asks for a status file before its first publish is told the mission does not exist for that long.

#### The result

Measured on 2026-11-17 at one Cloudflare data center, from one computer, one client at a time: 37 writes and about 7,700 requests over about 26 minutes, in the eight series above. Every seconds figure is ±1 s, the clock offset between this computer and Convex. What it found:

- **The edge keeps the status file's 2 seconds, with no purge.** On the Free plan, under the cache rule, a copy asked for twice a second was never more than 2 seconds old, and a new file was served within about 2.6 seconds of being written (series 2). The expectation in operations.md that a short lifetime would not be available was wrong.
- **Viewers receive `Cache-Control` exactly as it was sent, with no `Expires`,** on every 200 and 304, so Cloudflare's Browser Cache TTL does not raise it, and a browser keeps a status file 2 seconds and 3 more. Every answer carried `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: Date,Age`, none a `Vary`, and none was a redirect.
- **The purge must name the site's `Origin`.** A purge of the address alone cleared the copy kept for requests with no `Origin` at once, every time, and never the copy kept for the site's `Origin`, the one a browser on the site reads: at a trajectory file's lifetime that copy went on serving an old body through two later writes, for 160 s (series 4). A purge that also names the site's `Origin` cleared the site's copy at once in 17 of 17 writes, at both lifetimes and at the live cadence (series 3, 4, 7 and 8). So the publisher's purge now names the address with each origin in `SITE_ORIGINS` too ("The purge" under "Writing published files to R2"). The same day series 4 was repeated with that purge, its requests sent at once: both copies were new at the first request after each of two writes. A copy kept for any other `Origin`, such as a site on the loopback address, is still not cleared and runs out at its lifetime.
- **A purge Cloudflare has taken can take effect seconds later.** Once, the copy with no `Origin` stayed stale 3.6 s after the probe returned from a write that purged twice; in the other 20 writes it was new by the first request after. Not explained.
- **A 404 is not cached** (`BYPASS`, no `Cache-Control`, no `Age`), so a file that appears is served at the first request once R2 has it (series 6), and a page that asks for a trajectory file before it exists is not told it is missing for longer than that request. Whether Chrome keeps a 404 with no `Cache-Control` was not measured.
- **The status file's numbers stay.** The lifetime alone keeps the edge's copy within about 2.5 s of R2 while it is asked often. Chrome on the site's own page, asking every 5 seconds, never answered from its own cache; the edge answered most of its requests `UPDATING`, `Age` 4, so without the purge a page gets each write a poll late, 5 to 10 s, and with it at its first `fetch` after, 0 to 5 s. Nothing measured calls for other numbers, so `src/cloudflare/requests.ts` keeps 2 and 3.
- **`Date` on a cached answer is the time of the answer,** not the time the copy was cached. So `Date` plus `Age` runs ahead by the `Age`, about 4 s for a lone viewer at the 5-second poll; the page takes `Date` plus `Age` only as the latest the server's time can be, and tends to `Date` (the [site's README](../site/README.md), "The present" under "Refreshing").
- **A `HEAD` is not cached** (`DYNAMIC`); a conditional request is answered `304` from the cache.
- **Not measured:** a file at 60 s, the mission file's and the mission list's lifetime (by series 4, without the site's `Origin` in the purge the page's copy would be left for up to its 60 s); more than one data center or one client; a phone or a mobile network.

## The publisher

The publisher makes a mission's published files with the flight-model library and writes them to R2 through the client above, numbering their revisions from what it has published before. It publishes the hand-written records of `data/missions/` and the records the generation job keeps, with the status composer's status file, and, by hand only, the history records ("History records"), with a hand-written mission's status. `publishNow` publishes one mission by hand; the scheduled publisher publishes with the same routine, on live-mode.md's cadence, while `PUBLISHER_SCHEDULED` is `on` ("The scheduled publisher").

### Its functions

| Function | What it does |
|---|---|
| `publisher:publishNow` (`{"missionId": ...}`) | Publishes the mission's files now, as "One publish, step by step" below says, and returns what it did: an `outcome` (`published`, `unchanged`, `off`, `noRecord`, `busy`, `refused`, `notWritten`, `stopped` or `failed`), its `runId`, each file's path, revision, SHA-256, size and what became of it, the revisions it published under, the requests it made, what it found wrong, and `guardedUntil`, until when a request of it that got no answer may still commit ("The fence, instead of the 10-minute lease"); for a generated mission, from its link, `record` `generated` and the composer's answer in `composed`; for a history mission, taken from the table of history records when neither the data folder nor the generation job has it, `record` `history`; and `orbitCorrection`, what became of a flown mission's own measured orbit where one was found ("A flown mission's own measured orbit" under "The CelesTrak job"). `stopAfter` is for the tests, and is refused unless `R2_ENDPOINT` and `CLOUDFLARE_API_BASE_URL` are loopback addresses ("Stopping half-way" below) |
| `publisher:dryRun` (`{"missionId": ..., "runs": ..., "publishedAtMs": ..., "settings": ...}`) | Makes the mission's files `runs` times (5 unless given, at most 20) and writes nothing, with the settings file's entry as the site's build applies it, the table's (`"settings": "table"`) or none (`false`); see "The dry run" |
| `publisher:published` (`{"missionId": ...}` optional) | What the store says was published: each path's latest write and the latest content R2 took |
| `publisher:dueForRemoval` | The superseded trajectory files the retention rule now allows removing; see "Retention" |
| `publisherRecords:begin`, `beginWrite`, `recordWrite`, `recordPurge`, `listEntries`, `recordListed`, `finish`, `stored`; and `clearPossiblyLanded`, run by hand only ("A path with too many writes that may have landed") | What a publish reads and records, each in a transaction of its own |

The rules are pure, in `src/publisher/`: `revisions.ts` (which contents may be in the bucket, the revisions, whether a file needs writing, what is superseded), `conditions.ts` (the alerts), `limits.ts` (the lease, the retries), `area.ts` (the bucket's `v1/` folder), `digests.ts`, `data-folder.ts`, `mission-settings.ts` (the table of mission settings' rules) and `stored-values.ts` (the validators).

```sh
pnpm exec convex run publisher:publishNow '{"missionId": "roman"}'
pnpm exec convex run publisher:published '{"missionId": "roman"}'
```

A publish makes no request while any of the R2 client's eight settings is missing ("Writing published files to R2", "Settings"): it returns `off`, with the reason, touches nothing in the store, and raises no alert.

### The data folder, and the settings entry

`src/publisher/data-folder.ts` imports each file the publisher needs by name, as JSON, as the bundling spike recommended ("Running the flight model in Convex" below): `event-names.json`, `sites.json`, `settings.json`, the four vehicle profiles and the four mission records; and, for the generation job, `spacex-site-names.json` and the three overlays of `data/overlays/` ("The generation job"). `convex/tsconfig.json` and `test/tsconfig.json` have `resolveJsonModule` for it. A new mission record, vehicle profile or overlay needs its import line there; `test/data-folder.test.ts` fails while any file of `data/missions/`, `data/vehicle-profiles/` or `data/overlays/` has none. The data reaches a deployment only with a push of the functions.

**The settings entry comes from the table of mission settings.** `settingsEntry` in `convex/publisher.ts` is the one place a publish asks for a mission's entry, to keep it Active or end it, and passes it to the library as `lifecycleOverride`. It reads the mission's latest change in the table ("The table of mission settings" below), at each publish, so a change takes effect at the mission's next publish, with no push. `settings.json` is imported only to seed the table, to check that the two agree, and for the dry run, which makes the files as the site's build does.

### What is stored

| Table | What it holds |
|---|---|
| `publishedFiles` | One document per path within the published area, such as `missions/roman/status.json`; its key in the bucket is under `v1/`. `latest`: the latest write begun, with its SHA-256, size, revision (a mission file's or trajectory file's), when it began, whether its bytes were already ones that may be at the path when it began (`earlierAttempt`), and where it stands: `begun` (recorded just before its request, so the bytes may or may not have landed), `unconfirmed` (a request got no answer and none was taken), `written` or `notWritten`. `confirmed`: the latest content R2 took, and when. `maybe`: every content whose write may have landed since, begun or sent with no answer, kept until a later write to the path is confirmed, at most 20 (`MAX_POSSIBLY_LANDED`; a write that would add a 21st is refused). `firstWrittenAt`, and `purgeOwed`, set when the confirmed content's purge was not taken. A status file's contents also hold what it names (its trajectory file's path, revision and upgrades, and the mission file's revision) and its text, at most 8,192 bytes, to check the next against, and the change of the mission's settings it stands for (`settingsChange`, `null` for none; absent for a content written before it was recorded; "What is stored" under "The table of mission settings"). A mission list's contents hold the SHA-256 of what each lists, every mission's id and lifecycle state (`listedSha256`), and its latest content, until its write ends, the missions whose state in it the entries' documents do not record as the confirmed list's (`listedChanges`); one written before `listedSha256` holds every mission's state instead (`listed`), still read until the next list write ("The mission list's own row"). A trajectory file holds each trajectory's digest (`vehicleDigests`), with what it was built from (`basis`: the span of its Tracked points, whether it flies to an orbit corrected from a measured orbit, and its hand correction's SHA-256; absent on a file stored before it was recorded, until a publish building the same trajectory records it), the SHA-256 of the data the latest publish that built it built it from (`dataSha256`: the mission record, its vehicle profile, the event names and the sites, as the data folder holds them, and a mission's own measured orbit where its second stage was corrected from it; absent where none is known), and, once superseded, `supersededAt` and `removableFrom`. Nothing is ever deleted from it |
| `publishedMissions` | One document per mission asked for: its entry in the mission list, as its status file in the bucket gives it, its open alert conditions, and its last publish that finished |
| `publishedListEntries` | One small document per mission listed: its entry, as `publishedMissions` gives it, kept in step by `listEntries`, so that writing the list reads the entries alone ("The mission list's entries"); and the lifecycle state the list R2 last confirmed gives the mission (`confirmedListState`), absent where the store does not know ("The mission list's own row") |
| `missionSettingsChanges` | The missions' settings, one document per change; see "The table of mission settings" |
| `publisherLease` | At most one document: the publish under way, of any mission, when its lease runs out, and `keptAfterUnconfirmedWrite`, set when it finished but a request of it got no answer, so that the lease is left to run out |

So for any path the store knows the contents that may be in the bucket: the confirmed one, and every one in `maybe` (`possiblyInBucket`). A write joins `maybe` when it is begun; it leaves it only when R2 refused it with no earlier request of the same bytes that may have landed, or when a later write to the path is confirmed, since R2's latest write to a key is what it holds. Every rule below reads that, and nothing else. In particular, a write is "sent before", which makes a create-only write's `412` this publisher's own, only if its bytes are confirmed or in `maybe`: a `412` read as foreign, or any other refusal, leaves nothing behind that a later publish could take for one of its own requests.

### One publish, step by step

1. **The settings.** With any of the R2 client's settings missing, it returns `off` here. A mission with no record in `data/missions/` returns `noRecord`.
2. **The lease.** `begin` takes the publisher's lease, which holds for 6 minutes, unless another publish holds it, or a link of the scheduled publisher does, and then returns `busy`. One publish at a time, of any mission, so that two never write the mission list at once. A lease left by a publish that never finished is taken over once it has run out, with a `notWritten` alert for that mission ("Stopping half-way"); one left to run out after a request with no answer (step 8) is taken over with no alert, as its publish finished and alerted.
3. **Owed purges.** Each path of the mission, or the mission list, whose purge an earlier publish could not make is purged once more (`purgeAddress`), every copy, whichever were taken before.
4. **The files.** The mission's settings entry is read from the table; a mission the table has never had an entry for, while `settings.json` as pushed has one, is refused, as the table was not seeded ("A mission with no entry" under "The table of mission settings"). The record is read with the library's readers, the settings entry added, the SHA-256 of the data the trajectories are built from taken (`fromDataFolder`), with, for a flown mission whose own payloads' measured orbit the CelesTrak job keeps, its second stage's target orbit corrected from it and the measured orbit joining that data ("A flown mission's own measured orbit" under "The CelesTrak job"), and `publishMission` run in the default runtime, at the instant of publishing, `Date.now()`, with the revisions of the files that may be in the bucket (`revisionsToTry`). From what it made, `decideRevisions` works out the revisions to publish under; where they differ, `publishMission` is run again with them, and the two trajectory files must be the same text, or nothing is published. For Flight 15 that is about 2 seconds a build ("Time" under "Running the flight model in Convex").
5. **The check.** The three files, read back with the library's readers, go to `crossFileInconsistencies` with the present, and once more with each status file that may be in the bucket as `previousStatus`, at every publish, whether a file changed or not: the library's `publishMission` does not run it. Any inconsistency refuses the publish: nothing is written, and the maintainer is alerted. So a set of files a page holding any of those status files would reject is refused here instead, such as a status file naming an upgrade for a vehicle with no trajectory, or giving a revision another address than an earlier status file gave it.
6. **The writes,** in the library's order: the trajectory file, then the mission file, then the status file. A file the store says R2 took with these very bytes, with no other content's write since that may have landed, is not written. Each other file is recorded as begun (`beginWrite`), sent with `publishFile`, which purges every copy of its address once R2 takes it ("The purge" under "Writing published files to R2"), and recorded (`recordWrite`), its purge owed unless Cloudflare took every copy's. The first file that does not land ends the sequence, so that no file is ever named before it is in the bucket.
7. **The mission list,** once the status file is in the bucket: the mission's entry, made by the library's `missionListEntry` from its files, is stored (`listEntries`), and the list of every mission's stored entry, ordered by mission id as the library's `assembleMissionList` orders it, is written with the library's `serializeMissionList`, at `missions.json`, if it changed. Neither is done where the entry is the one stored, the list in the bucket is settled and the status file records its settings change ("The mission list's entries").
8. **The end.** `finish` raises and closes the mission's alerts, notes the publish, records on the trajectory file built, if the store has it, the SHA-256 of the data it was built from this time, and gives up the lease, whatever its requests got: a request that got no answer, or a server error, may still commit later, and its content stays among those that may be in the bucket until it can no longer, so that the next publish writes the path again ("The fence, instead of the 10-minute lease"). If `finish` itself fails, as for a publish whose lease another has taken over, `publishNow` returns its report anyway, as `failed`, saying that its writes are as the report lists but that its alerts were not raised and its lease not touched.

**Requests.** A purge of one address is one request for each copy, 1 plus the number of origins in `SITE_ORIGINS`: 2 with staging's one site, and at most 6. The report's `requests.purges` counts those requests. A first publish of a mission makes 4 PUTs and 4 purges, one of each per file, so 8 purge requests with one site; a publish in which only the status file changed, as when a mission becomes Ended, makes 1 or 2 of each (the status file, and the mission list when the mission's entry changed), so 2 or 4 purge requests; a publish in which nothing changed makes none. At most, with every write retried and every purge refused, 12 PUTs and 12 purges for the four files, plus one purge for each owed from before: with five owed, 17 purges, 34 requests with one site and 102 with five. Five owed is an assumption, not a bound: `begin` returns every path of the mission, and the mission list, whose purge is owed, superseded trajectory files included, so publishes whose purges keep failing can leave more, each one more purge of 1 + N requests and one more function call, and each checked against the 5-minute limit before it starts. With five owed, each also costs at most 17 function calls (the action, `begin`, two mutations per file written, `listEntries` where the list is written, `finish`, and one per owed purge), and each PUT is one of R2's Class A operations (1 million a month free).

### The rules, and where each is kept

- **Revisions.** The flight-model README ("What the caller passes") sets the rule for a publisher that keeps its history: it passes one more than its last revision for a file whose content changed, the same for one that did not, and in `upgraded` its last list carried forward, with each vehicle for which better data arrived given the new revision, and without any vehicle that no longer has a trajectory; a trajectory file whose content changed for any other reason, such as only its events, a vehicle's trajectory removed, or a key a later version of the library adds, takes the next revision, at its new address, with `upgraded` carried forward and no vehicle given the new revision. `decideRevisions` keeps it, with "its last" read as the highest revision that may be in the bucket, not only the last R2 confirmed: a mission file whose write stopped part-way may have landed, a page that read it holds that revision, and a different file at the same revision would never be read again. A trajectory file whose content changed always takes the next revision, at its new address, and the mission file and status file follow, whether or not any vehicle is upgraded at it. Which vehicles are given the new revision, from each trajectory's digest as the file gives it, read back, so that a change below the file's rounding is no change:
  - **None whose trajectory is unchanged.** So a change only to the events the file carries, such as a time of an event of a vehicle with no trajectory, upgrades none.
  - **None that no longer has a trajectory,** and its earlier entry goes too: "an upgraded vehicle has a trajectory", and every page would refuse the files otherwise.
  - **None when the data is the same** as the data the file named before was built from (`dataSha256`, compared with the data of this publish): only the library changed, as with a key it adds or a change in how it computes, so no data arrived, and none can be better. Each vehicle keeps its earlier upgrade.
  - **Otherwise each whose trajectory changed, or that has one it did not have, from a better source or a hand correction,** by what each was built from (`basis`): Tracked points where it had none, or over a wider span; a target orbit corrected from its payloads' measured orbit where it had none; or a hand correction added or changed. An event time, a profile or the library redraws it silently ("When a rebuilt trajectory is upgraded", below). Where the store does not say what the earlier trajectory was built from, none is upgraded.

  Each vehicle upgraded before that still has a trajectory keeps its revision in `upgraded`. Nothing on the site reads `upgraded` today: the mission page reads the trajectory file again whenever its revision or address changes, whatever `upgraded` says (the site's README, "A poll is one request"). T-zero does not enter it: trajectories are placed on the mission clock, so a new T-zero changes only the status file.
- **No write when the bytes are unchanged.** "So that a publish with no change writes identical bytes, which caches and the publisher can recognize as no change" (the flight-model README, "No time of writing"). `writeDecision` compares the SHA-256 of the new file with what the store says R2 took, and writes it unless that is the same and no other content's write since may have landed.
- **An address is never written again with different content.** "An address is never used again for different content" (the flight-model README, "How the files refer to each other"). A trajectory file's key is checked against the store before writing (`writeDecision`, and again in `beginWrite`, in its transaction): a path the store says was ever sent other bytes is refused, with an alert. And it is sent create-only, so that R2 refuses to write over anything at its key ("The conditional PUT" below). The mission file, the status file and the mission list stay at one address and are written over by design: "The mission file stays at one address, because the mission list names it there, and it can change after it is first published".
- **Each outcome of the client** is handled as its table says ("Writing published files to R2"): `off` and `refused` write nothing and say why; `notWritten` with a 4xx other than 408 treats the file as not written; `notWritten` with a 500 or above, or a 408, is no proof that R2 did not commit the bytes (`mayHaveCommitted` in `src/publisher/limits.ts`), so it is handled as `writeUnconfirmed` is; `writeUnconfirmed` retries the whole `publishFile` with the same bytes, at most three tries, 1.5 seconds apart, since R2 takes "1 per second" writes to one key ("Limits", last updated 2026-10-30); `writtenNotPurged` retries the purge alone, whole, with `purgeAddress`, at most three purges in all, a second apart, each of every copy, and if none is taken by every copy records the purge as owed, alerts the maintainer, and goes on, since the file is written; `written` is done; and `alreadyThere` is read as written only for bytes that may already be at that key, as after a `writeUnconfirmed` or a publish that stopped after its request, and its address is then purged. A write whose last try was refused with a 4xx, after an earlier try got no answer or a server error, is recorded as `unconfirmed`, not `notWritten`, since the earlier one may have landed. A file still `unconfirmed` after three tries, by no answer or a server error, ends the sequence, the publish keeps its lease to its end, and the next publish writes it again. A purge the 5-minute limit stops from being asked for is a `notPurged` condition too, so the publish is not counted clean and its alerts do not close.
- **Retention.** "Keep each superseded trajectory revision for at least the status file's longest cache lifetime (`max-age` plus `stale-while-revalidate`) plus one hour after the status file stops naming it, and never remove the revision the current status file names" (the flight-model README, "Publishing and reading"); see "Retention" below.
- **The mission list,** written after the status file it copies, so that it never names a mission whose files are not there, and never runs ahead of the mission's own state.
- **Compared only with what the store says was published before.** Nothing a publish decides reads a file made elsewhere: not the site's build, not a test in Node, not the bucket. With the flight model's own math, the same inputs give the same bytes in every runtime ("Same bytes in every runtime" in the flight-model README), so a file made elsewhere would agree; the publisher still compares only with its own record, which holds whatever the runtime.

### The conditional PUT

The project's decision, after reading R2's own pages ("Writing published files to R2", "Two duties"): trajectory files are sent with `If-None-Match: *`, and nothing else is. R2 evaluates it "atomically against the committed bucket state, as part of the same write that commits the object", and says "it is therefore safe to rely on `If-None-Match: *` for 'create-once' semantics" ("Conditional operations" and "Consistency model", both last updated 2026-11-10). It is a guard the store cannot give alone: it holds even if the store were emptied, or another writer used the bucket. Its cost is the case R2's page describes, "Reconcile an ambiguous `PutObject`": a retry of a write that did land is refused with `412`. R2's page has the writer compare a unique metadata value with `HeadObject` to tell whose object it is; the client sends no such value and makes no `HeadObject`. The publisher relies instead on the key carrying a digest of the content and on its own record that those bytes may be at that key, and reads `alreadyThere` as written only then. Where they may not, the object is none of its writing, and it is not written over: the publish stops there, with a `notWritten` alert, and does the same at every later publish.

**What a `412` after a server error or no answer adopts.** Once one try of a write has got no answer or a server error, the bytes may be at the key, so a later try's `412` is read as written, and the publish goes on to name the file. That adopts whatever is at the key, including an object this publisher never wrote: if the first try in fact wrote nothing and another writer had put an object there, the status file then names that object. The client sends no metadata of its own and makes no `HeadObject`, so nothing tells the two apart. What the digest in the key protects: the key carries 14 hexadecimal digits of a 53-bit hash of the content (the flight-model README, "What comes back" under "Publishing a mission"), so another writer that builds the same mission's files honestly, such as a second deployment or a build run by hand against the bucket, puts the same bytes at the same key, or other bytes at another key, except with a chance of 1 in 2⁵³. It does not protect against a writer that puts other bytes at that key on purpose or by mistake: the hash is not cryptographic, R2 does not check it, and anyone holding keys that can write to the bucket can write any key.

### Stopping half-way

An action can stop between any two steps, and Convex never retries it. Each step is its own transaction, and a write is recorded as begun before its request, so the store always says what may be in the bucket. `publishNow`'s `stopAfter` stops a publish at a step as if it had died there, leaving its lease, so the tests can make each case ("Run the tests against a local backend"). It ships in the action, so it is gated: it is refused, before anything is read or written, unless `R2_ENDPOINT` and `CLOUDFLARE_API_BASE_URL` are both loopback origins, by the R2 client's own check (`isLoopbackOrigin` in `src/cloudflare/settings.ts`). The client also accepts the account's own R2 endpoint as `R2_ENDPOINT`, and that is refused here, so `stopAfter` can only stop a publish against stand-ins on the same machine. No deployment has either set.

| Stopped after | The bucket | The store | The next publish, once the lease has run out |
|---|---|---|---|
| `begun`: the lease taken | as before | the lease, for up to 6 minutes | `busy` until the lease runs out; then takes it over, alerts the maintainer that the earlier publish did not finish, and publishes as from the start |
| `trajectoryFile:writeBegun`: the trajectory file begun, its request not sent | as before | the file `begun`, and in `maybe` | sends it create-only, and R2 writes it |
| `trajectoryFile:sent`: its request answered, not recorded | the new trajectory file, which nothing names | `begun` | sends it again create-only; R2 refuses it as taken (`412`), which is read as written, since those bytes are in `maybe`; purges it. Had the mission's files changed in between, the new file would have another key, and the first, never named, is superseded by the next status file and listed by `dueForRemoval` |
| `trajectoryFile:recorded` | the new trajectory file, which nothing names | `written` | writes nothing for it, and goes on from the mission file |
| `missionFile:writeBegun` or `missionFile:sent` | perhaps the new mission file, at revision R | `begun` at R | counts R as published: the same content is written again at R, other content at R + 1, so that a page that read R reads the new one |
| `missionFile:recorded` | the new mission file; the status file still names the old revision | `written` | writes nothing for it, and goes on from the status file. Meanwhile a page that loads reads the new mission file and an older status file, which it reads again at its next poll, as the library's README says of a mission file whose revision differs |
| `statusFile:writeBegun` or `statusFile:sent` | perhaps the new status file | `begun`, with what it names | counts both the old and the new status file as perhaps current: revisions are numbered from the higher, the trajectory files of both stay unsuperseded, and the status file is written again |
| `statusFile:recorded` | the mission's files, and the old mission list | status `written`; the other trajectory files superseded | stores the mission's list entry and writes the list |
| `missionList:entriesStored`: the entry stored, the list's write not begun | the old mission list | the new entry, marked not yet in the list (`listPending`) | writes the list: a mission whose entry may not be in the list is never skipped ("The mission list's entries") |
| `missionList:writeBegun`, `sent` or `recorded` | perhaps the new list | as for the status file | writes the list again, unless the store says R2 took those very bytes |
| `beforeFinish`: everything written | everything | everything `written`; its alerts not raised | writes nothing: `unchanged`. A purge it could not make was recorded on its file as owed, and is made now |

Gaps the table does not list are the same as their neighbors: a publish that dies between a purge retried alone and `recordPurge` leaves the purge owed, and the next publish purges once more, which is harmless.

**A late commit.** A request that got no answer, or a server error, may still commit at R2 after the client gave up ("Negative reads and in-flight writes" in R2's "Consistency model"). Bytes that commit late over newer ones at a fixed address, the mission file, the status file or the mission list, would leave the store saying the newer content is confirmed while the bucket holds the older. The fence keeps the content among those that may be in the bucket for 10 minutes (`LATE_COMMIT_MS`), so that every publish meanwhile writes the path again, and the scheduled publisher runs its chain until then, writing it over at each tick ("The fence, instead of the 10-minute lease"). A publish still starts no PUT later than 5 minutes after it began (`PUBLISH_REQUESTS_UNTIL_MS`), and no purge it makes alone either, the limit checked before each and again after each retry's pause, while its lease runs 6; a link of the chain, no request after 7.5 minutes, while its lease runs 8.5. What may still start past the limit is the purge `publishFile` makes as soon as R2 takes a PUT begun before it; its copies are all sent at once, and it ends within one 15-second time limit. No purge writes anything, so none bears on a late commit. That bounds the case; it does not exclude it, as R2's pages give no limit to how long an abandoned request may take to commit. Only a definite refusal, a 4xx other than 408, is taken as proof that nothing was written: R2 answered that it did not take the bytes. That is a reading of what a 4xx means, as R2's pages say nothing either way of a refused write committing later.

### A path with too many writes that may have landed

A path holds at most 20 writes that may have landed (`MAX_POSSIBLY_LANDED`). Each needs R2 to have given no answer, or a server error, or a publish to have died after beginning it. A status file whose write is unsettled is sent again, alone, before any newer one (`statusToResend`), so that a status file new every minute in a live window adds no more while R2 does not answer: without that, an outage of 20 minutes would reach the limit, as a trial run found. So it takes R2 failing through many publishes of a mission file or the mission list, each with new content; but once reached, no new content of that path can begin, and entries leave only on a confirmed write, so the path is stuck. For `missions.json` that stops the list step of every mission's publish. The publish is refused with a `publishRefused` alert whose message gives the way out:

1. Wait until no publish holds the lease: the command below refuses while one does, and says until when. While the scheduled publisher is on, its chain hands the lease from link to link and never lets it go, so unset `PUBLISHER_SCHEDULED` first (`pnpm exec convex env remove PUBLISHER_SCHEDULED`) and wait for the link running to end, at most 8.5 minutes; set it again after step 3. A lease that has run out holds nothing back, whether its publish died or waited out a write that got no answer; it stays in the store until the next publish takes it over.
2. Read the object at the path's key in the bucket, `v1/<path>`, straight from R2 and not through the custom domain, whose cache may hold an older copy: in Cloudflare's dashboard, or with Wrangler's `r2 object get`; this project has not run either. Take its SHA-256, such as with `shasum -a 256`, or note that there is no object.
3. Record it, with who you are and why:

   ```sh
   pnpm exec convex run publisherRecords:clearPossiblyLanded '{"path": "missions.json", "bucketHolds": "<the SHA-256, or nothing>", "by": "maintainer", "reason": "R2 failed for hours"}'
   ```

It clears the path's writes that may have landed, and makes the content found the confirmed one, so that revisions go on from it. A content it makes confirmed that was not before is marked as owing a purge (`purgeOwed`), since a cache may hold the earlier one, and the next publish of its mission, or of any mission for `missions.json`, purges its address. It is refused while a publish holds the lease, that is, while a lease's `expiresAt` is later than the moment it runs, read in the same transaction; when the SHA-256 is none of the contents the store says may be there; when it says `nothing` for a path the store says R2 took a content for; and for a trajectory file's path, which is only ever sent one content, so it never has too many writes that may have landed, and where a wrong SHA-256 would have the store call confirmed a file that is not in the bucket. Each use is kept in `publisherRepairs`: the path, when, by whom, why, what was found, and what was cleared. Then publish again.

Reading the bucket back is the real way to settle a write that may have landed. The scheduled publisher does not: the R2 client cannot read the bucket, and the fence writes the path again instead ("The fence, instead of the 10-minute lease"), which settles a path whose writes all got no answer once one is confirmed.

### Retention

What is built: when a status file is in the bucket, every other trajectory file of its mission, those it no longer names, any a status file named that may never have landed, and any never named at all, written by a publish that stopped before its status file, is marked `supersededAt` with `removableFrom` 1 hour and 5 seconds later, the status file's `max-age` of 2 seconds and `stale-while-revalidate` of 3 plus the hour (`SUPERSEDED_TRAJECTORY_KEPT_MS`, from the R2 client's constants, so it follows them). A trajectory file a status file that may be in the bucket names is never marked, and a mark is cleared if a status file names it again. `publisher:dueForRemoval` lists those whose time has come, with their keys and whether each is in the bucket (`yes`, `perhaps` or `no`).

What is not built: **nothing removes them.** The R2 client has no delete, and none was added here. Removing one needs S3 DeleteObject in the client and a job, or a command run by hand, that deletes what `dueForRemoval` lists and records it. Until then every trajectory file stays in the bucket, which the rule allows: it sets how long a file must be kept, not how soon it must go. At the trajectories' sizes, 38 KB for NROL-97's to 176 KB for Flight 15's, this is small beside R2's free 10 GB a month.

### Alerts

Through the alerts above ("Alerts" under "The SpaceX fetch jobs"), with the publisher as a subject of its own: `source` `publisher`, `file` `null` and the mission id as `link`, capped at 10 rows a day for each mission as a SpaceX file is. Two exceptions, raised in the publisher's name with a `link` that is no mission id, which the emails tell apart and give their own commands, never `publisher:publishNow`: the sources file's alerts, with its path, `sources.json`, named "The sources file" ("Retries, and the alert" under "The sources file"); and the scheduled publisher's alert about its links ending early, with `(scheduled publisher)` (`SCHEDULED_PUBLISHER_LINK` in `src/publisher/schedule.ts`), named "The scheduled publisher", whose commands are `publisherSchedule:status` and unsetting `PUBLISHER_SCHEDULED` ("A link that ends early" under "The watch and the alerts"). Three kinds, each one open condition at most for a mission (`src/publisher/conditions.ts`):

- `publishRefused`: the library refused the mission (its readers or `publishMission`), its files did not agree (`crossFileInconsistencies`), a trajectory file's path had held other bytes, or a path already had 20 writes that may have landed, whose alert gives the command that clears them ("A path with too many writes that may have landed");
- `notWritten`: a file was not written, R2 gave no answer after three tries, an object the publisher never sent was at a trajectory file's key, a publish failed or ran out of time, or one never finished;
- `notPurged`: a written file's purge was not taken, for one copy or more, after three tries, and the alert names each copy not taken at the last try, each with its own failure; or it was not asked for because the publish had run out of its time for requests.

The scheduled publisher adds a `statusNotice` for each thing the status composer tells of, and its `publishRefused` for a refusal of the composer, both in the digest, and a `stalled` alert, urgent and damped, when no publish of a mission in its live window has succeeded for a minute ("The watch and the alerts" under "The scheduled publisher").

A condition raises an alert when it opens, or when its message differs from the one open; a publish that put every file of the mission in the bucket, purged, closes the rest with a `recovered`; and one that returns within 6 hours counts again on its earlier alert. None of these is urgent: each goes in the hourly digest, whose text names the mission's published files and gives the command that publishes it again. `off` raises none.

### Cloudflare's purge limits

Read on 2026-11-16 from Cloudflare's own pages, with a generic client, and "Purge cache" again on 2026-11-17, with the same figures:

- "Purge cache" (last updated 2026-09-29), "Single-file purge limits", which "apply per **account**": on the Free plan "800 URLs per second" and "Max operations per request" 100; "the thresholds for URLs are calculated using a moving average". The 5 requests a minute on the Free plan are for "Hostname, tag, prefix URL, and purge everything", which the client never sends.
- The same page: "A successful purge request returns `HTTP 200`. This indicates that Cloudflare received the request — it does not confirm that Cloudflare cached the targeted content or evicted any content."
- "Rate limits" of Cloudflare's API (last updated 2026-08-25): "1200/5 minutes" per user or account token, and "Some specific API calls have their own limits and are documented separately, such as the following: Cache Purge APIs". Whether purges also count towards the 1,200 is not said; the figures below are far inside either.
- "Purge by single-file" (last updated 2026-09-29) warns that a purge may not clear a file where a cache rule matches only on `GET` requests, as with `(http.host eq "example.com" and http.request.method eq "GET")`, which "will not match during a single-file purge". The cache rule is one on the hostname ("Setting up a data host" above). The cache measurement of 2026-11-17 shows that it does not match on `GET` alone, in effect: purges of single addresses did clear the copies they named ("The result" under "The cache measurement").

Each purge request names one URL, one copy of one address ("The purge" under "Writing published files to R2"), so each counts once against the 800 a second and is far inside the 100 a request. One `publishNow` sends at most 4 purges in the normal case, 8 requests with one site, and 17 in the worst case "Requests" above describes, with five purges owed from before, 34 requests with one site and 102 with the five `SITE_ORIGINS` allows; more purges owed, which that worst case does not bound, add 1 + N requests each. A purge's copies go at once, at most 6 requests in one instant; purges go one after another, each waiting for its answers, and retries are at least a second apart: under 1% of 800 a second, and under 3% of 1,200 in five minutes with one site, under 9% with five. A status file written every 5 seconds in a live window, as the scheduled publisher writes it, would be 60 purges in five minutes, 120 requests with one site: 10% of 1,200.

### The dry run

`publisher:dryRun` makes a mission's files several times in the default runtime and writes nothing: it calls no mutation and sends no request, so it needs no setting and touches neither the store nor the bucket. It makes them as the site's build does, at the first revisions, at the bundling spike's instant, 1794700000000 ms (2026-11-14T23:46:40Z), unless `publishedAtMs` says otherwise, and with the mission's entry in `settings.json` as pushed, as the site's build applies it, so that its files compare with the twelve that build pins. With `"settings": "table"` it uses the mission's entry in the table of mission settings instead, as `publishNow` would, and with `false` none. It returns, for each run, the time `publishMission` took, and for each file its path, size, SHA-256 and the SHA-256's first 16 digits, which the flight-model README's table under "Same bytes in every runtime" gives; and `allRunsAgree`, with any run whose files differ from the first's.

It settles two things the local backend cannot: whether the cloud gives the same bytes as Node (compare `sha256First16` with that table, at a commit whose data and library match it), and whether repeated runs agree (`allRunsAgree`; with several calls, whether different machines agree). On a deployment:

```sh
pnpm exec convex run publisher:dryRun '{"missionId": "starship-flight-15", "runs": 10}'
pnpm exec convex run publisher:dryRun '{"missionId": "sl-10-42", "runs": 10}'
pnpm exec convex run publisher:dryRun '{"missionId": "roman", "runs": 10}'
pnpm exec convex run publisher:dryRun '{"missionId": "nrol97", "runs": 10}'
```

Run the same command a few times to land on more than one machine. `"settings": false` leaves the settings entry out, which changes only Roman's status file.

**On the local backend,** the dry run gives exactly the digests the site's `published-bytes.test.ts` pins in Node, Roman's status file with its settings entry; a test checks it ("Run the tests against a local backend").

**Artemis I and Artemis II with Orion,** on the local backend: the dry run gives the digests `published-bytes.test.ts` pins for both, every run agreeing. Each `publishMission` takes about 1.3 to 1.4 s for Artemis I and 0.9 to 1.0 s for Artemis II, most of it the solve of Orion's entry (the flight model's README, "Orion's entry"), beside about 1.5 to 1.6 s for Flight 15 and 0.6 s for Roman. Measured by the spike's ballast method ("Memory", below), each Artemis mission takes about 6% of the headroom under the default runtime's 64 MiB limit, as much as Flight 15, the largest before them. Not measured on a cloud deployment.

**On a cloud deployment,** with the default instant and the settings entry applied, 50 builds over 17 calls for `starship-flight-15`, `sl-10-42`, `roman` and `nrol97` gave `allRunsAgree: true` in every call, and all twelve paths and digests equal to the pinned table. Each build takes roughly twice as long as on the local backend: about 3.4 to 3.6 s for Flight 15, 1.4 to 1.5 s for Roman, 0.8 to 1.8 s for `sl-10-42` and 0.13 to 0.17 s for NROL-97. So Convex's cloud gives the same bytes as Node for the four missions, and repeated runs and separate calls agree. That does not show which machines served the calls, measures no memory headroom, since the dry run carries no ballast, and says nothing of browsers or engines other than V8. The dry run writes nothing to R2 and requests nothing of Cloudflare.

**Generated missions drawn to staging.** Over the generation job's exported tables and saved details, built as the dry run does, each generated mission publishes its booster and second stage to stage separation, `withoutTrajectory` empty, with trajectory files of 11 to 12 KB and mission files of 2.8 to 3.0 KB carrying `launchDirectionEstimatedAs` and `drawnOnlyToStaging`, and no inconsistency found by the cross-file check.

### Design choices

None of these comes from the spec or the other READMEs; each is a default open to change.

| Decision | Default | The alternative |
|---|---|---|
| A write that may have landed | Counted as published, and kept until a later write to its path is confirmed: the next revision is numbered above the highest of them, so a revision can be skipped when the write in fact never landed | Rewrite the old bytes first to make the bucket known, which keeps revisions rising by exactly one but writes stale content for a moment |
| How many writes may be waiting to be known as landed | 20 for one path; past that a write of the path is refused, with an alert | No limit, at the cost of a document that grows while R2 does not answer |
| One publish at a time | One lease for the whole publisher, so the mission list is never written by two publishes at once | A lease per mission, with the mission list written by a step of its own |
| The lease | 6 minutes by hand, 8.5 for a link; a publish that dies blocks the next for up to that long. | Shorter, at the risk of a late write from that publish landing after the next one's |
| A publish that cannot finish | Its report is returned as `failed`, with what it wrote; its alerts are not raised | Throwing, which loses the report |
| The mission list | Each mission's entry stored when its status file lands, made by the library's `missionListEntry`, and the list written with its `serializeMissionList` in `assembleMissionList`'s order. `publishMissionList` takes every mission's whole published files, so using it would mean building every mission again at each publish (about 3.5 seconds for the four today), and would list states their own status files do not carry | Build every mission at each publish and pass them to `publishMissionList` |
| Which missions the list names | Those this publisher has published a status file for | Every record in the data folder, published or not |
| A trajectory file's purge | Purged after each write, though its address is new: R2's "Consistency model" says Cloudflare's cache "will cache HTTP 404 (Not Found) responses automatically" by default | No purge for a new address, relying on the cache rule bypassing an answer with no `Cache-Control` |
| Create-only writes | Trajectory files only ("The conditional PUT") | None, relying on the store's own check alone |
| Retries | Three tries of a write, three purges of an address, within one publish | Fewer, leaving more to the next publish |
| Which copies a purge clears | The copy for requests with no `Origin` and the copy for each origin in `SITE_ORIGINS`, one request each, in the two forms the cache measurement saw take effect ("The purge" under "Writing published files to R2") | One request of objects, the copy for no `Origin` as `{"url": …}` with no `headers`: a form Cloudflare's API reference allows, but nothing says or has shown that it clears that copy |
| `SITE_ORIGINS` unset | `off`, as any missing setting: nothing written | Purge the address alone and say so in the result, which would let a publish leave every viewer's copy to run out and record it as purged |
| A purge taken for some copies and not others | Owed whole, and retried whole: every copy again, since a purge is idempotent | Only the copies not taken, which would need the store to keep which |
| Alerts | None urgent but the scheduled publisher's `stalled` inside a live window ("The watch and the alerts" under "The scheduled publisher"): all the rest in the hourly digest. `off` raises none | Refusals in a live window urgent |
| `alreadyThere` with no earlier attempt | Not read as written, and the publish stops | Read as written, as the key is a digest of the content |
| The cross-file check | On the files read back, and against every status file that may be in the bucket | On the library's models alone |
| What proves a write did not commit | Only a definite refusal, a 4xx other than 408: R2 answered that it did not take the bytes. This is the project's reading; R2's pages say nothing either way of a refused write committing later ("A late commit" under "Stopping half-way") | Treating every answer but a 2xx as perhaps committed, which would keep the lease for 10 minutes after each refusal too |
| A path with too many writes that may have landed | Cleared by hand with `publisherRecords:clearPossiblyLanded`, after reading the object at its key, and recorded in `publisherRepairs`; refused for a trajectory file, and while a lease has not run out ("A path with too many writes that may have landed") | Settled by reading the bucket back, which the client cannot do, or by no limit |
| A trajectory changed from the same data | Not upgraded: the store keeps the SHA-256 of the data each trajectory file was built from, and a trajectory that differs from the same data was changed by the library | Upgraded whenever a trajectory's digest changed, which would mark every vehicle upgraded when the library adds a key |
| A test hook in the action | `stopAfter`, which can only stop a publish early, as a death would, and is refused unless `R2_ENDPOINT` and `CLOUDFLARE_API_BASE_URL` are both loopback origins | Tests that call the mutations one by one, which would not run the action's own steps |

### A revision that upgrades no trajectory

**Why it is allowed.** A trajectory file's content can change while no trajectory it keeps does. It must then take a new revision, since its content changed and an address is never used again for different content. It happens wherever the file's bytes change and no surviving trajectory does: a mission with events and no trajectory whose events change, as every generated record for a rocket with no profile yet does when its timeline does; a vehicle that loses its trajectory while every other stays the same; an event's name or vehicles changed without moving any point; and an additive key a library change puts in every trajectory file, which would refuse every mission at once. Refusing such a revision would hold back the whole publish, the mission's status file included, so its lifecycle state, outcomes and T-zero would stop being published too. So the status file's reader allows a revision after the first that names no trajectory upgraded in it, within version 1 of the files (the flight-model README: "A vehicle is upgraded only when better data arrived for its trajectory", so "a revision may upgrade none", "The status file"), and the publisher gives such a file the next revision at its new address, with the mission file and status file following ("Revisions" under "The rules, and where each is kept").

The options considered and not taken:

- **Put an events-only mission's events in the mission file,** so that its trajectory file never changes. No reader change, but it reworks `publishMission` and the three-file sequence, and leaves every other cause refused.
- **Leave it refused.** Unworkable once generated records are published, as each could then never be updated.
- **Allow it, but as version 2, under `v2/`.** Right by the letter of the version policy ("Versions of these files" in the flight-model README), but it needs two published areas, each written for 30 days.
- **Mark every trajectory upgraded.** Impossible for a mission with no trajectory, and it would tell pages of upgrades that bring no better data.

What it emits:

| What changed | Trajectory file | `upgraded` | Mission file | Status file |
|---|---|---|---|---|
| Only the events the trajectory file carries, as in a mission with no trajectory | next revision, new address | carried forward; none at the new revision | next revision only if its own content changed | written, naming the new file |
| A vehicle lost its trajectory, the others unchanged | next revision, new address | carried forward without that vehicle | as above | written |
| The library alone, such as a key it adds, the data the same | next revision, new address | carried forward; none at the new revision | as above | written |
| A trajectory changed with the data, a record or a profile | next revision, new address | each changed or new trajectory with a better source or a hand correction at the new revision, the rest carried forward (below) | as above | written |
| T-zero alone | unchanged | unchanged | unchanged | written, with the new T-zero |

Each publish's files are checked against every status file that may be in the bucket before anything is written (step 5 of "One publish, step by step"), whether or not a vehicle is upgraded, so a file a page would reject is refused, not written. The tests in `test/publisher.test.ts` publish each cause from NROL-97's record, changed in place as an edit of the data folder would change it, and check the bucket and the store after each.

### When a rebuilt trajectory is upgraded

**The question.** product.md says "a trajectory upgrades automatically when better data arrives", under "Best source wins", and the flight-model README that a vehicle is upgraded "only when better data arrived for its trajectory". Those words do not settle a Predicted trajectory rebuilt from a changed record or profile: a hand correction added or changed, an event time changed, or a profile edited.

**The rule.** A trajectory is marked upgraded only for a better source (such as Tracked positions or a measured orbit) or a hand correction. An event time or a profile change redraws it silently, so rerunning the generator over 200 missions does not announce 200 upgrades.

**As built** (`decideRevisions`, `src/publisher/revisions.ts`). A trajectory file whose content changed takes the next revision at a new address, as before. A vehicle is given that revision in `upgraded` when its trajectory changed, or it has one it did not have, and either:

- **its source got better:** it has Tracked points where it had none, or over a wider span of the mission clock than before; or it flies to a target orbit corrected from its payloads' measured orbit where it did not, as sl-10-42's second stage does once the CelesTrak job keeps its satellites' measured orbit ("A flown mission's own measured orbit" under "The CelesTrak job"); or
- **its hand correction was added or changed.**

Any other change redraws it silently: an event time, a profile, any other edit of the record, the library's own output, such as the builder's millisecond fix of 2026-11-19, and the same data ("None when the data is the same", under "The rules, and where each is kept"). A vehicle new to the file had no trajectory, so it is upgraded only where it is built from a better source or a hand correction. A vehicle upgraded before keeps its revision in `upgraded` while it has a trajectory, as before.

**What the publisher can tell, and how.** The trajectory file says, point by point, which are Tracked; the plan says which vehicles fly to the target orbit and which have a hand correction; the mission file's display says whether the target orbit was corrected from a measured orbit (`orbitFromMeasurement`). So each trajectory's digest in `vehicleDigests` now carries what it was built from (`basis`): the first and last mission-clock seconds of its Tracked points, or `null`; whether it flies to an orbit corrected from a measured orbit; and the SHA-256 of its hand correction, or `null` (`src/publisher/digests.ts`). `decideRevisions` compares the basis of each trajectory with the basis stored for the trajectory file the status file named before.

**What it cannot tell, each treated as not upgraded:**

- **A trajectory stored before `basis` was recorded.** Every trajectory file written before then has digests with no basis, and its trajectories are treated as not upgraded on their first change, whatever changed them, even a better source or a hand correction. `finish` records the basis on such a file at the next publish that builds the same trajectory, the same digest (`withBasis` in `publisherRecords.ts`), after which changes are told as for any other file. A hand-written mission is republished every 12 hours outside a window, so it has the basis within 12 hours of the push. A generated mission is the likelier case: it is not republished on a schedule once it has passed its refresh, so its basis may never be recorded before its first change, which would then not be upgraded. This is the project's choice.
- **A trajectory file the store holds no digests of at all,** as for a status file naming a file the store does not have: no vehicle can be told new or changed, so none is upgraded.
- **Better Tracked positions over the same span.** A new solution that moves Tracked points without extending them is not counted as a better source. The project's reading of "Tracked where it was Predicted"; Roman's Tracked positions are Tracked from their first point, so only a solution that reaches later times upgrades them.
- **A hand correction removed** is not "added or changed", so a trajectory that returns to the plan is redrawn silently.

**The project's choices:** that a wider span of Tracked points counts as a better source; that a vehicle new to a file is judged against nothing; that a removed correction does not upgrade; that the measured orbit is recorded only as whether there is one, so an orbit measured again with new figures is not an upgrade; that a file stored before `basis` was recorded, or one the store holds no digests of, is treated as not upgraded rather than as Predicted with no correction; and that the basis is recorded on such a file from a publish that builds the same trajectory.

**What a viewer sees.** Nothing yet: no page reads `upgraded` (the site's README, "A poll is one request"). The tests in `src/publisher/publisher.test.ts` give each case; `test/own-measured-orbit.test.ts` publishes sl-10-42's second stage upgraded by its measured orbit, and `test/publisher.test.ts` NROL-97's center core redrawn silently by an event time.

### The mission list's entries

**What exists.** Each mission's entry in the mission list is kept twice: as `listEntry` on its `publishedMissions` document, which `begin` returns, and as one small document in `publishedListEntries`, the entry's own fields and nothing else. `listEntries` is the one place an entry is written, and it writes both in one transaction, the second only when the entry changed. It reads the entries of the list from `publishedListEntries` alone, in one query, not every `publishedMissions` document, whose alert conditions and last publish are about half of each. On a deployment that published before the table existed, the first list write finds it empty and builds it from every `publishedMissions` document, once; nothing is run by hand. The schema change is additive: a new table, empty until that first list write, and an optional `basis` on each trajectory's digest, which every stored digest already satisfies. The list's bytes are the same: the action orders the entries by mission id and serializes them as before, and `test/publisher.test.ts` holds the list from the table to the list from every mission's document, byte for byte, before and after the table is rebuilt.

**No list write for an unchanged entry.** A publish of any mission, hand-written or generated, skips `listEntries` and the list's write when the mission's entry is the one stored and known to be in the list in the bucket, the list is settled (its latest write the confirmed one, with what it lists recorded, nothing else that may be there, no purge owed) and lists the mission in this lifecycle state (`confirmedListState` on its `publishedListEntries` document, or `listed` on a list confirmed before it, "The mission list's own row" below), and the status file confirmed in the bucket already records the settings change it was built from. "Known to be in the list" is `listPending` on the mission's `publishedMissions` document: `listEntries` sets it whenever it stores the entry, and `finish` clears it only once the publish found the list in the bucket as built, written or unchanged; a document from before it was kept counts as pending, so each mission's first publish after the push runs `listEntries` once more, about 92 KB read at 220 missions (entries then without their rocket, launch site and reviewed), and writes the list only if its bytes changed. So a list write R2 refused, one that never began because the publish died after storing the entry, and one cut off by the publish's time limit are each written by the next publish of the mission, never skipped over; a skip is lost instead, at most once, where a publish died after the list landed and before `finish`. Within a link of the scheduled publisher the same holds: a publish returns the entry for the next tick only once the list has landed. The scheduled publisher clears it as `finish` does: its `finishMission`, which it otherwise calls only when a mission's alerts change, is called too after a publish whose list was written or found unchanged in the bucket as built, so that the next check skips the list ("Clearing `listPending`" under "The scheduled publisher"). A hand-written mission's publish calls `listEntries` where its settings change is not recorded yet ("What is stored" under "The table of mission settings"), as when a change given again leaves the status file's bytes as they were, so nothing the command reads is lost. A generated mission's publish writes the list once where the store does not say what the list lists, or where its status file does not record its settings change.

**An entry's rocket, launch site and reviewed.** Each entry carries them since the library's `missionListEntry` writes them ([the flight-model README](../flight-model/README.md), "The mission list"). An entry stored before then has none of the three, and differs from the one a publish now makes, so a mission's next full publish stores its new entry and writes the list once, as for any changed entry: a list write with a changed entry, about 85 KB read and 4 KB written at 210 missions (measured, "The mission list's own row" below). `listEntries` refuses an entry with only some of the three, which the library's reader would refuse in the list, before it reads anything else. Which missions take them by themselves, on a deployment where the scheduled publisher is on (`PUBLISHER_SCHEDULED`), and which only when published again:

- **By themselves:** every hand-written mission of `data/missions/`, whatever its lifecycle state, at its next check, at most 12 hours away (`handWrittenNextCheck`); and every mission the generation job keeps that is neither Ended nor retired, at its next full check (`nextCheckAt`: at most 12 hours away for an Upcoming one, the instant the rule makes it Ended for an Active one).
- **Not by themselves:** a generated mission the schedule recorded as Ended (`ended`), which it never checks again; a retired one ("A generated mission that never ends"), until the generation job makes it a new record; and every history mission ("Never scheduled" under "History records"), as `historyRecords:publish` takes only those due. Each keeps its entry without the three until it is published again by hand, with `publisher:publishNow` for each, which is a republish and needs the maintainer's word.

Until then the list holds entries with the three and entries without, which the library's reader accepts. For the 199 history missions alone that would be about 199 list writes, each one PUT and its purges, and roughly 25 MB of database I/O, an estimate from the measurements in "Its cost" under "History records" and the list write's below, not measured.

**Rolling back.** Once a document of `publishedListEntries`, or a `listEntry` of `publishedMissions`, stores the three, pushing functions from before this change's reader, whose schema lacks them, fails Convex's schema check, until those fields are cleared from every such document.

**Why a table of small documents, not one document.** One document holding every entry was measured and costs more at each change than it saves: Convex counts a patch or a replace of a document as a read of it as well as a write, so with 220 missions a changed entry read about 105 KB and wrote about 52 KB, against about 67 KB read and 0.9 KB written for the table (entries without their rocket, launch site and reviewed, in both). A list write whose entry is unchanged, the only case the document would win, is now skipped (above).

**Measured on the local backend** (`test/real-backend/mission-list.real.ts`, 220 invented missions, the function log's `databaseReadBytes` and `databaseWriteBytes`; Convex's cloud may count slightly differently). The "After" rows were measured again on 2026-11-30, with backend binary `precompiled-2026-10-10-72ce13c`, with each entry carrying its rocket, launch site and reviewed, as every entry has since the library wrote them; the figures in brackets are the same test's without them, as first measured:

| `listEntries`, 220 missions | Read | Written |
|---|---|---|
| Before this change, every list write (224 documents) | about 103.6 KB | 0, or 0.5 KB when the entry changed |
| After: the first, building the table from every mission's document, once | about 120.7 KB (103.6) | about 103.9 KB (86.9), 221 documents (220 entries and the mission's own) |
| After: an entry changed (225 documents, each about 375 bytes, 300 without the three) | about 84.2 KB (67.0) | about 1.1 KB (0.9) |
| After: an entry unchanged, when the list is written for another reason | about 83.8 KB (66.7) | 0 |

Both grow with each mission listed, about 470 bytes a mission before and about 375 after (about 300 without an entry's rocket, launch site and reviewed). So the three add about a quarter to what each list write reads.

**What the list's own row costs** is in "The mission list's own row" below: it no longer lists every mission.

**A month, estimated, not measured.** A hand-written mission's publish every 12 hours outside a window writes no list, as its entry does not change. What remains is a list write each time an entry changes, a mission new to the list, a new T-zero, a new lifecycle state or name: perhaps 5 to 10 a launch, 60 to 190 a month at 12 to 19 launches, about 89 KB each at 210 missions, measured on 2026-11-30 with each entry's rocket, launch site and reviewed (about 72 KB without them), so about 5 to 17 MB a month, an estimate from those counts: about 1 to 3 MB a month more than without the three, small beside the scheduled publisher's 0.23 to 0.33 GB ("Its cost on the free plan" under "The scheduled publisher").

### The mission list's own row

**Why it is small.** Keeping in the list's row in `publishedFiles` the lifecycle state the list gives every mission, in its latest content, its confirmed content and each content that may have landed, would make it about 24 KB at 210 missions, growing with each, read in `beginMission` and `listEntries` and read and written again in `beginWrite` and `recordWrite` at every list write. It is needed for two things: the skip of the list's write ("No list write for an unchanged entry" above), which needs the confirmed list to give the mission the lifecycle state it is in, and `missionSettings`' "publish needed", which needs the same ("The rules" under "The table of mission settings").

**What it holds.** The row keeps only `listedSha256`, the SHA-256 of what the list lists, every mission's id and state ordered by id, and what each mission's state in the confirmed list is lives on that mission's own `publishedListEntries` document, `confirmedListState`. `listEntries`, which reads every entry document anyway, returns the missions whose state in the list being built is not the one their document records (`listedChanges`), usually none or one; the list's latest content carries them, and `recordWrite`, once R2 takes it, records each on its document, or `recordListed`, when a publish finds those very bytes confirmed. They are kept on the latest content only, until its write ends, not on the confirmed one or those that may have landed. So every document records the confirmed list's state: the list is built from every entry document, one publish at a time under the lease, and a mission's state in it changes only when its own entry does. `beginMission` returns the mission's state (`listedState`) from its document, and the skip and `missionSettings` read it there.

- **A list confirmed by hand** (`clearPossiblyLanded`) with other content than the store's confirmed one, and not the same `listedSha256`, may list other states: every document's state is forgotten, and the next list write records them all again.
- **A document from before the change reads, with nothing run by hand.** A list confirmed with `listed` is read from `listed` while it is the confirmed content, every entry document having no state; the first list write after the push records every mission's state on its document (`listedChanges` then lists all of them, once), and keeps only `listedSha256`. A list found unchanged instead takes `listedSha256` in place of `listed` (`recordListed`). The schema change is additive: an optional field on each entry document, and two on each content.
- **The scheduled publisher,** within a link, keeps what `beginMission` returned from tick to tick, and after a list write of the mission's own that landed brings the list's row up to date but not `listedState`, and reads `beginMission` again only after another mission's list write. So `beginMission` also returns the SHA-256 of the confirmed list `listedState` was read against (`listedIn`); while the confirmed list is another, the skip takes the state from `listEntry`, the entry that write listed, which the link keeps only when the entry was stored and the list landed (`listedStateOf` in `convex/publisher.ts`). The state is never one the confirmed list does not give: the other list is only ever that write's. `test/real-backend/schedule.real.ts` holds a link to it: a tick writes the list with a state the mission's document did not record, and the ticks after it call `listEntries` no more; without `listedIn` they called it at every tick, about 61 KB each at 210 missions. After a list found unchanged, which moves neither copy of the list, the link reads `beginMission` again, once, at the next tick, rather than keep a `listedState` the store has since corrected (`recordListed`); see "Clearing `listPending`" under "The scheduled publisher".
- **Each mission once:** `listedSha256` is taken of what a list lists ordered by mission id, so the order entries come in does not change it, and of a list already serialized, which the library's reader refuses with a second entry for a mission (`parseMissionList`), so no mission is in it twice; it is not taken of the entries de-duplicated. `src/publisher/publisher.test.ts` holds it to the same digest in either order.
- **During the push itself,** a publish begun by the functions before it that reaches `recordListed` after it sends the old arguments, `listed`, which the new function refuses: that publish fails, once, with its list's write not begun, and the next publish writes the list or records it, as after any failed publish. A publish begun after the push is not affected.
- **The bytes of the list were the same:** `test/real-backend/mission-list.real.ts` held the list built after the change to the SHA-256 the same writes gave before it. Since its entries carry their rocket, launch site and reviewed, it holds the list to the SHA-256 those writes give with them, taken on 2026-11-30.

**Measured on the local backend** on 2026-11-21 (`test/real-backend/mission-list.real.ts`, 210 invented missions listed, all Ended, with backend binary `precompiled-2026-10-10-72ce13c`, the function log's `databaseReadBytes` and `databaseWriteBytes`, before and after the row stopped listing every mission):

| 210 missions listed | Before: read | Before: written | After: read | After: written |
|---|---|---|---|---|
| A list write with a changed entry: `beginMission` | 25.5 KB | 0 | 2.5 KB | 0 |
| `listEntries` | 79.3 KB | 0.8 KB | 61.4 KB | 0.9 KB |
| `beginWrite` | 48.3 KB | 36.3 KB | 1.5 KB | 1.2 KB |
| `recordWrite` | 72.1 KB | 24.4 KB | 2.0 KB | 1.0 KB |
| `finishMission` | 1.0 KB | 0.5 KB | 1.0 KB | 0.5 KB |
| **The whole list write** | **226.3 KB** | **62.0 KB** | **68.5 KB** | **3.6 KB** |

Measured again on 2026-11-30, with each entry carrying its rocket, launch site and reviewed: `beginMission` 2.7 KB read, `listEntries` 77.8 KB read and 1.0 KB written, the rest as above, so the whole list write 85.2 KB read and 3.8 KB written.
| The same, the mission's state changed too | 226.2 KB | 62.1 KB | 69.2 KB | 4.1 KB |
| A publish that skips the list: `beginMission` and `finishMission` | 25.8 KB | 0.5 KB | 2.8 KB | 0.5 KB |
| The first list write after the push, every mission's state recorded: `recordWrite` | | | 144.8 KB | 80.1 KB |

The list's own row is now about 1 KB whatever the number of missions; what still grows is `listEntries`, about 290 bytes a mission, each entry document now with its state. The first list write after the push costs about 145 KB read and 80 KB written more in `recordWrite`, once, for 210 documents; on a deployment that has not yet built `publishedListEntries` that is the same write that builds it.

### Known limits

- **Two builds where revisions rise,** about 4 seconds for Flight 15, rather than writing the files again from the library's models.
- **A library change and a data change in one push** cannot be told apart by the data: it differs, so a trajectory that changed is upgraded if what it was built from got better (`basis`), whichever of the two changed it.
- **The data's SHA-256 is of the whole record,** not only what the trajectories are built from: a change to a vehicle's name, say, pushed with a library change, counts as new data for every trajectory that changed, which is then upgraded only by its basis.
- **Every input of the build is in that SHA-256, and must stay so.** It is taken over the mission record, the vehicle profile chosen for it, the event names and the sites, the last two whole: a change to any site or any event name counts as new data for every mission, whether or not the mission uses it. Any new input to the build, such as a hand-correction file or a table of known orbits, must be added to it in `fromDataFolder` (`src/publisher/data-folder.ts`), or a change to that input, pushed with a library change, would read as no new data, and no trajectory it changed would be upgraded. A profile chosen that is none of the data folder's stops the publish, rather than leaving the profile out of the SHA-256.

## The table of mission settings

A mission's lifecycle settings, which keep it Active or end it ([product.md](../../docs/spec/product.md), "Mission lifecycle"), are a table in Convex, changed by a command run by hand, with no push and no deploy, so that a change takes effect at once. A file in the repository would be reviewed and keep its history in git; so the table keeps a record of the kind the file gave: every change, with who decided, on what day and in their words, added as a document of its own. It is a weaker record than git's, as "What is stored" below says.

There is still no admin screen (product.md, "What is followed": "There is no admin screen in the MVP."): this is a command, internal like every other function, run with `convex run` by someone holding the deployment's key.

### Its functions

| Function | What it does |
|---|---|
| `missionSettings:change` (`{"missionId", "lifecycle", "endsAt"?, "decided": {"by", "on", "words"}, "asked"?, "note"?}`) | Records a change: `keep-active`, `end` from `endsAt`, or `clear`, which leaves the lifecycle rule alone to decide again. Returns the entry now and before, whether the mission needs publishing (`publish`), and whether `settings.json` as pushed says the same (`settingsFile`) |
| `missionSettings:seedFromFile` (`{}`) | Records each entry of `settings.json`, as pushed with the functions, for a mission the table has never had an entry for. Run by hand, once on each deployment; again, it adds nothing |
| `missionSettings:current` (`{"missionId"}`) | The mission's entry: its latest change, or `null` if it has never had one. The publisher reads this |
| `missionSettings:history` (`{"missionId"}`) | Every change of the mission, oldest first |
| `missionSettings:checkFile` (`{"file"?}`) | Fails, naming each mission, while the table and a settings file give any mission of `data/missions/` a different lifecycle: `file` if given, or else `settings.json` as pushed |

To end Roman, with the decision in its own words:

```sh
pnpm exec convex run missionSettings:change '{"missionId": "roman", "lifecycle": "end", "endsAt": "2026-12-08T00:00:00Z", "decided": {"by": "maintainer", "on": "2026-12-08", "words": "<the decision, in its own words>"}, "asked": "<the question they answer>"}'
```

which answers, if Roman's files in the bucket were made with its entry from the seed:

```json
{
  "missionId": "roman",
  "entry": "end at 2026-12-08T00:00:00Z",
  "before": "keep-active",
  "publish": { "needed": true, "reason": "the status file in the bucket was made with keep-active; run pnpm exec convex run publisher:publishNow '{\"missionId\": \"roman\"}'." },
  "settingsFile": { "agrees": false, "says": "keep-active", "reason": "data/settings.json, as pushed with the functions, says keep-active for roman. The site's own build applies that file until it stops publishing, so give the file the same entry, with this decision, and deploy the site; missionSettings:checkFile then finds them agreeing" }
}
```

with its `changeId` and `recordedAt` besides. To check the repository's file as it is now, rather than the copy pushed, pass it: `pnpm exec convex run missionSettings:checkFile "{\"file\": $(cat ../../data/settings.json)}"`.

### What is stored

`missionSettingsChanges` holds one document per change: the mission, the lifecycle (`{"kind": "keep-active"}`, `{"kind": "end", "endsAt", "endsAtMs"}` or `{"kind": "clear"}`), `decided` (`by`, `on`, `words`), the optional `asked` and `note`, for people, `recordedAt`, and `from`, `command` or `settingsFile`; a seeded change also keeps its entry of the file, verbatim, as JSON (`settingsFileEntry`). No function of this package patches or deletes a document of it, so the history is append-only for these functions; it is not append-only against someone holding the deployment's key or its dashboard, who could edit or delete a row and leave no trace, and once the file goes there is no second copy of it, as git gave. Everything in `decided` is what the caller typed, unchecked: `convex run` carries no identity, so nothing shows who ran the command, or that `by` is who decided. A mission's entry is its latest change in Convex's creation order: the newest document of the mission through the `by_mission` index, whose order ends with `_creationTime`.

The publisher records, on each content of a mission's status file in `publishedFiles`, which change it stands for (`status.settingsChange`): the change the latest publish to build exactly those bytes built them from. It is recorded in `beginWrite`, the same mutation that records the write, so that the two cannot come apart: a write that got no answer, or a publish that died at any step, leaves a content that may be in the bucket and says which change it was made with. When a publish builds bytes the bucket already holds, confirmed, from another change, as when a `clear` leaves the rule giving the state an `end` gave, nothing is written and `beginWrite` is not called; `listEntries`, which holds the lease, then records the new change on that confirmed content, even where the mission's entry and the list are unchanged, which otherwise skips it ("The mission list's entries" under "The publisher"). So a content never names a change that did not build exactly its bytes, though it names only the latest of them; and a content that may have landed, not confirmed, keeps the change it was begun with. What the mission list R2 last confirmed gives each mission it records on that mission's `publishedListEntries` document (`confirmedListState`), once R2 takes the list or a publish finds those very bytes confirmed (`recordListed`, which holds the lease and checks it); a list confirmed before that was kept says it in `listed` on its row, read until the next list write ("The mission list's own row" under "The publisher"). The command reads all of it to say whether the mission needs publishing again ("'At once,' today" below).

### The rules

Each change is read with the flight-model library's own reader of the settings file, `readSettings`, as an entry of the file would be read, so the table holds nothing the file could not; and it is checked for what `publishMission` refuses of an entry. Refused, with nothing recorded:

- a mission `data/missions/` has no record of, as the data folder pushed with the functions has it;
- a lifecycle other than `keep-active`, `end` or `clear`;
- an `end` with no `endsAt`, or one that is not a real UTC instant to the second, such as `"2026-12-08"` or `"2026-02-30T00:00:00Z"`;
- an `end` before the mission's T-zero, from its record, which `publishMission` refuses ("A mission is ended from a moment at or after its liftoff");
- an `endsAt` with `keep-active` or `clear`;
- a `decided` with an empty or blank `by`, `on` or `words`, or an `on` that is not a real date, such as `"2026-11-31"`;
- a `clear` of a mission whose entry is cleared already, or that has never had one: the rule alone decides it, unless `settings.json` as pushed has an entry for it the table was never seeded with, when the refusal says to seed first, so that the clear follows the seeded entry in the history.

**Not refused while a publish holds the lease.** A publish reads the entry once, before it builds, and builds every file from that one reading, so a change made while it runs cannot split its files: they are made with the entry before the change or with the one after. Refusing would hold a change back for as long as a publish holds the lease, which in a live window is most of the time. Instead the command's `publish` says that a publish of the mission is under way and may have read the entry before, so that one more is needed once it has finished.

**A mission with no entry** gets the lifecycle rule alone, as one with no entry in the settings file does; so does one whose latest change is a `clear`. One exception: a publish is refused, with an alert, for a mission the table has never had a change for while `settings.json` as pushed has an entry for it, since the table was then not seeded, and publishing would drop its seeded entry, as Roman would be published Ended. A mission cleared by the command is not refused: the table, which has its history, is the truth for it.

### "At once," today

A change is in the table the moment the command returns, with no push and no deploy, and every publish after it reads it. While the scheduled publisher is off, nothing publishes by itself, so the mission's files in the bucket change at the next `publisher:publishNow`, and only then; while it is on, the command schedules a check of the mission at once, and another at an `end` still to come (`publisherSchedule:checkNow`), and says so in its answer, `scheduled`. The command's `publish` says whether that is needed, and errs toward yes. It answers `needed: true`, naming what is unsettled:

- while a publish of the mission is under way, or one began and never finished (its lease is there, and was not left after a write with no answer);
- when any content of the status file that is or may be in the bucket, the one R2 confirmed or one whose write got no answer or did not finish, stands for another lifecycle, or the store does not say which, or stands for the same `end` but was made before that end came;
- while a write of the status file may have landed since the one R2 confirmed, or its purge is owed, so Cloudflare's cache may still serve an earlier one;
- while the mission list has no confirmed write, a write that may have landed, or a purge owed, or gives the mission another state than its confirmed status file does, or the store does not say which. The list is one file for every mission, so these hold for every mission at once: another mission's unsettled write of the list makes this mission's answer `true` too, until a publish of any mission settles the list. A write of the list R2 refused outright is not counted by itself, since the confirmed list is then what the bucket holds: it counts only where that list gives the mission another state, as when R2 refused the list of a publish that ended the mission;
- while the mission has an open publisher alert, as after a publish refused, not written or not purged.

It answers `needed: false` when no status file of the mission is or may be in the bucket yet, as its first publish applies the entry; and otherwise only when none of the above holds: the confirmed status file and mission list both stand for the same lifecycle, with nothing owed, nothing that may have landed and no open alert, as when only the words of a decision change. These are the ones chosen because they are what the store records of the two files a viewer reads a lifecycle from, and of how the last publish ended; the mission file and the trajectory file carry no lifecycle. `needed: false` is about the settings alone: the command does not notice a status file stale by time alone, with no change of settings, such as one made before T-zero, and so Upcoming, or one a rule's end has passed since. And it is advice, not a guard: a publish whose outcome was not `published` or `unchanged`, or that left an alert open, is run again whatever the command says. As with the file, an `end` still to come takes effect at the first publish at or after its `endsAt`, not by itself, and the command says so in its `reason`, whatever its answer. While the scheduled publisher is off, an end set ahead of time takes effect only when someone runs `publishNow` at or after it.

While `PUBLISHER_SCHEDULED` is `on`, the command schedules `publisherSchedule:checkNow` at once and at an `end` still to come, so "at once" means within one publish, a few seconds; a hand-written mission's checks also fall at the end its entry gives ("The cadence" under "The scheduled publisher"). The `publish` advice above holds either way.

### The table and `data/settings.json`

The site's own build can still make a published area from the data folder, and applies `data/settings.json` to it (the [site's README](../site/README.md)). So the settings are in two places. The design keeps each published area to one of them, and makes a difference between them show:

- **The table is the truth for everything Convex publishes.** `publishNow` reads only the table. The file decides nothing Convex publishes.
- **The file stays only for the site's build,** until no build publishes missions, and then goes, with the site build's reading of it, the seed, `checkFile` and the dry run's `"file"` settings. A site built to read the data host obeys the table; the plain build and the dev server obey the file. Before the file goes, every deployment's table must already hold its entries, seeded and checked with `checkFile`: the refusal of a mission the table was never seeded with goes with the file, so a table left unseeded would then publish Roman Ended without a word.
- **A difference shows.** The command's `settingsFile` says, as the change is made, when the file as pushed now says otherwise; and `missionSettings:checkFile` fails while any mission of `data/missions/` is given a different lifecycle by the two, given the repository's file or the copy pushed. Only the lifecycle is compared, as only it changes a published file. The fix is to give the file the same entry before the site is deployed.
- **The seed, by hand.** Roman's entry reaches the table with its decision's words, day, question and note, and its entry verbatim, by `missionSettings:seedFromFile`, run once on each deployment after the push that brings this table: not at import time, and not on a push. Until it is run, a publish of Roman is refused rather than made without its decision. Run `pnpm exec convex run missionSettings:seedFromFile '{}'`, then `pnpm exec convex run missionSettings:checkFile '{}'`, which should then pass. A seed copies entries already decided, so it needs no new decision; a new or changed setting does.

The options set aside:

- **The site's build reads the table,** with a query of the deployment at build time. One place, but it puts a deployment key in every build, makes building the site need Convex and the network, and couples the site's deploys to Convex's for a few weeks of use.
- **The table writes the file,** with a command whose output is committed. Still two places, with the copy running the other way, and a change still needs a commit and a deploy to reach the staging site, which the table exists to avoid.
- **The file seeds the table at every push,** or the table follows the file. That makes the file the truth again, applied by a push, which the table replaces.
- **The publisher falls back to the file for a mission with no change.** Two places for Convex itself, and a cleared entry would then have to be told from a missing one. The refusal of an unseeded mission covers the one case that matters, forgetting the seed.

### Design choices

Each is a default open to change.

| Decision | Default | The alternative |
|---|---|---|
| A change while a publish holds the lease | Not refused; the command says a publish is under way and one more is needed after it | Refused until the lease runs out, up to 10 minutes |
| A mission with no change | The lifecycle rule alone; refused only while the file as pushed has an entry the table was never seeded with | Fall back to the file's entry |
| What is compared between the table and the file | The lifecycle alone, which is what changes a published file | The decision's words too, which would fail the check over a rewording |
| Where the check runs | A query run by hand, and the command's result; `pnpm check` cannot see a deployment's table | The publisher refusing while the two differ, which would hold a change back until the file is edited and pushed |
| The seed | Every entry of the file for a mission of `data/missions/` the table has never had; any other is skipped and said so | Refusing the whole seed for one such entry |
| A `clear` | Recorded as a change, with a decision; refused for a mission whose entry is cleared already or that has never had one, and, while the file as pushed has an entry the table was never seeded with, refused until the seed has run | Deleting the mission's changes, which would lose the history |
| Which change a status file stands for | Stored on each of its contents in `publishedFiles`, by `beginWrite` with the write, and by `listEntries` when a publish builds the same bytes, confirmed, from another change; the command looks at every content that may be in the bucket, at the mission list's state for the mission, and at the mission's open alerts | Stored once per mission when the mission list is written, which a write with no answer or a publish that died leaves behind |
| The command's report of the settings file | Fails soft: a pushed file the reader refuses is reported as not agreeing, and the change is still recorded | Refusing every change until the file is mended and pushed |
| `on`, the day of a decision | Any real date, as the file's reader allows; a day still to come is not refused | Refusing a day after the change is recorded |
| Who recorded a change | Not kept: Convex's `run` carries no identity; `decided.by` says who decided, and `from` whether the command or the seed recorded it | A `recordedBy` the caller types, which nothing could check |
| The dry run's default | The file's entry, as the site's build applies it, so its digests compare with the eighteen the site pins | The table's, as `publishNow` would |

## The generation job

The generation job makes the records of Upcoming missions from what the SpaceX and Launch Library 2 jobs store, with the flight-model library's generator, as the site's history runner makes past missions' records from saved files (the [site's README](../site/README.md), "Generating past missions"), and keeps each with what it was made from and every report the generator gave. **It runs on a schedule, through a trigger:** a cron job calls `generation:tick` every 5 minutes, which runs the job only when an input it reads was stored with new content or a moment its result depends on has come, and only while `GENERATION_SCHEDULED` is `on` on the deployment ("On a schedule: the trigger", below); it can be run by hand as well. **It publishes nothing:** it calls no function of the publisher, writes nothing to the publisher's store, and requests nothing of any host. The scheduled publisher publishes what this job makes, with a note on each page that the record has not been reviewed ("The scheduled publisher").

### Its functions

| Function | What it does |
|---|---|
| `generation:run` (`{"presentMs": ...}` optional) | Generates every Upcoming mission once, from the stores as they are, keeps each result that changed and the run, stamps each kept mission it did not consider with why when why changed, deletes runs older than 30 days, and raises its alerts; returns what each mission got, the missions refused and why, and the alerts stored and held back by the daily cap. Given `presentMs`, it is a look at another moment: Upcoming is judged against that present and the answer is the same, with `stored: false`, but nothing is kept, no row is stamped and no alert is raised, so that no mission's latest result is that of a moment other than the clock's |
| `generation:dryRun` (`{"link": ..., "publishedAtMs": ...}`) | Builds the mission's kept record into published files as the publisher would, at the first revisions and the instant given (the clock's unless given), and writes nothing; see "What the publisher needs to publish a generated record" |
| `generationRecords:generated` (`{"link": ...}` optional, `"withRecord": true` for the record's text) | What the job keeps for one mission, or for every mission it has considered, as of the newest run, as `record` answers it |
| `generationRecords:record` (`{"link": ...}`) | Where a publisher of generated missions would read a record from. `null` for a mission the job has never considered; otherwise `latest`, the latest run that considered it (`runId`, `at`, `presentMs`, `outcome`, `timing` and `inputs`); `notConsidered`, `null` when that run is the latest, or else the later run that did not consider it, when, its present and why (`liftedOff`, `statusNotUpcoming`, `otherRocket` or `notListed`, with a note); and `record`, `null` or the record last generated: its `text` and `sha256`, the `runId` that last made that text, `firstMadeAt` and `lastMadeAt`, its `timing` and `inputs`. `inputs` is what "What is stored" below describes, the matched launch and when the sources were last fetched among it; the status composer reads both. Each is answered as of the newest run, though a run writes a mission's row only when its result changed ("A row is written only when its result changed", below) |
| `generationRecords:runs` (`{"limit": ...}` optional) | The latest runs, newest first |
| `generation:tick` | What the cron job calls every 5 minutes: nothing while `GENERATION_SCHEDULED` is not `on`; otherwise it reads a few small documents and runs the job as `generation:run` does only when `decideRun` says so, and answers what it decided, what had changed and, for a run, its id, outcome and alerts ("On a schedule: the trigger") |
| `generationSchedule:state` | The trigger's document, `generationTrigger`, its times also as UTC: when a tick last started and finished a run, why, what had changed, what that run read and the moments it left due; `null` before the first run |
| `generationSchedule:view`, `begin`, `finish` | What a tick reads to decide, and the two writes around each run it starts |
| `generationRecords:launches`, `heldMatches`, `store`; `spacexData:wholeMissionList` | What a run reads and keeps: every stored launch, the matches to hold, one transaction for the results, and the whole mission list, unlisted entries too |

```sh
pnpm exec convex run generation:run '{}'
pnpm exec convex run generationRecords:generated '{"link": "nrol136"}'
pnpm exec convex run generation:dryRun '{"link": "nrol136"}'
pnpm exec convex run generation:tick '{}'
pnpm exec convex run generationSchedule:state '{}'
```

The rules are pure, in `src/generation/`: `upcoming.ts` (which missions, what each is made from, the generator's steps and the alerts), `t-zero.ts` (the T-zero), `stored-values.ts` (the validators and the step to what is stored) and `trigger.ts` (when the tick runs the job). `scripts/run-generation.ts` runs the same function over exported tables ("Run over the exported tables", below).

### Which missions it generates

- **On SpaceX's stored mission list, listed,** with SpaceX's status `upcoming`, for a rocket the site has: "Every Upcoming SpaceX mission: Falcon 9, Falcon Heavy and Starship" ([product.md](../../docs/spec/product.md), "MVP missions"), by the list's `vehicle`. Only those missions' details are read. One SpaceX gives as upcoming on any other rocket, or none, is named in the run's `otherRockets` and not generated.
- **Upcoming,** the glossary's "a mission that has not yet lifted off". SpaceX's status lags by hours after liftoff ([data-sources.md](../../docs/spec/data-sources.md)), and the one sign of liftoff the spec gives is "Take liftoff from the countdown file" (data-sources.md), so the job does not decide liftoff otherwise (`liftoffState` in `upcoming.ts`). A mission leaves the run as lifted off only when the countdown file's own T-zero, not paused, has come, and the stored file was fetched at least a minute after it (`LIFTOFF_READ_DELAY_MS`, the countdown interpreter's constant, reused and not wired in); it is named in the run's `pastTZero`. The fetch is when the countdown file's state says it was last fetched (`storedFetchedAt`), which is when its answer came, or, for an answer whose content was stored, when the store finished; the interpreter measures from the request's start, which is earlier, so this guard takes liftoff from a request started a little less than a minute after T-zero, by as long as the request and any store took. So a file fetched before a hold, or by a fetch job that has since stopped, is not taken to show a liftoff. When the T-zero that has come is Launch Library 2's, or the countdown file marks its clock paused, or the file was not fetched a minute after it, a hold or a scrub may be why, and [live-mode.md](../../docs/spec/live-mode.md) keeps a scrubbed mission Upcoming "until a new T-zero is published": the mission stays in the run, its record still made, with `timing.pastStatedTZero` true and a `past-stated-t-zero` report saying plainly that its stated T-zero has come with no liftoff known. A mission with no T-zero is taken as Upcoming, since nothing says it has flown.
- **Rows of missions a run does not consider** keep their `latest`, that of the last run that considered them, and are stamped with `notConsidered`, once, and again only when why changes: the run, when, its present and why: `liftedOff`, `statusNotUpcoming` (SpaceX's status is no longer `upcoming`), `otherRocket` or `notListed` (no listed entry has the link now). So "launched, keep it" and "SpaceX delisted it" read differently. A run that considers the mission again clears it.
- **Left to its hand-written record.** A mission with a record in `data/missions/` is not generated: that record is the truth for it. It is kept as `handWritten`, with a report saying so.
- **One entry.** A link on two or more listed entries is refused (`list-entry-not-one`), as the history runner refuses it: the record takes the mission's title, rocket and sites from exactly one.

### How each mission is made

1. **The match to Launch Library 2,** by `matchLaunchesToMissions`, with what "Matching a launch to a SpaceX mission" leaves to this job: every stored launch and the whole stored mission list, unlisted entries included, every run; matched afresh at each run; and, when the stored list came from an answer read only partly (its `storedSha256` is set only for one read in full), the matches of the latest run whose list read in full instead (`heldMatches`), with a `matches-held` report on each mission. With no such run, nothing is matched while the list reads only partly.
2. **T-zero,** by `missionTiming` in `src/generation/t-zero.ts`, the one place the job asks for one, in the order of [live-mode.md](../../docs/spec/live-mode.md), "Timing sources, in order": the countdown entry with the mission's correlation id, where it gives a T-zero and does not mark it stale (`TZeroStale` true), to the second; otherwise the matched launch's `net`, to the precision Launch Library 2 states, where that is its "Second" or "Minute"; otherwise none, never guessed. A coarser precision, such as "Month", or none given, gives no T-zero. `TZeroValue` is not read, and `TZeroPaused` only to keep a paused T-zero that has come from being taken for a liftoff (above): how the file behaves through a hold has not been observed. This is the simplest reading of the spec that today's data supports; the countdown interpreter (`src/live-timing/`, version 1, which the status composer calls, and this job does not) has the fuller rules for holds and scrubs, and is to replace this function and `liftoffState`, which nothing else depends on ("What the countdown interpreter must supply", below). A mission with no T-zero is refused by the assembly (`no-t-zero`).
3. **The events,** by `generateEvents`, from the stored detail's two timelines, with the mission's overlay from `data/overlays/` laid first, and a liftoff at T-zero where the timelines list none.
4. **The record,** by `assembleMissionRecord`, with the titles repeated on the stored list (`repeatedSpaceXTitles` of every listed mission), so a shared title gets its launch date, and the booster's planned return from SpaceX's return site; then the overlay's other hand facts, by `applyOverlay`.
5. **A launch direction and target orbit,** by the flight model's `layLaunchDirectionAndOrbit`, rules 1 and 2 of the spec's "Launch direction and target orbit", in order (the flight model's README, "Laying in a launch direction and target orbit"): a Falcon 9 whose booster returns to a droneship and whose record gives no plan of its own takes the orbit and direction of the newest similar launch with a measured orbit (rule 1: same pad, same Starlink group, at most 90 days earlier), or else its row of `data/known-orbits.json` (rule 2), with planned ends for its booster and second stage, built and published before they are laid in. The measured orbits are the CelesTrak job's ("Measured orbits", under "The CelesTrak job"): a run reads them only where a candidate's link names a Starlink group, for those candidates' pads, from 97 days before its present (`MEASURED_ORBITS_READ_FROM_MS`: rule 1's 90 days, and 7 for a mission past its stated T-zero), by index (`celestrakRecords:measuredOrbitsFrom`); and gives a mission only those of launches its own matching pairs with their links, of the mission's group. A rule whose mission cannot be published is passed over, with a note, for the next. The record names rule 1's similar launch in `targetOrbit.similarLaunch`, its name, SpaceX link, designator and T-zero, which the mission file publishes as `orbitTakenFrom`, for the page's line (the flight model's README, "The mission file").
6. **The ascent as far as staging,** by the flight model's `drawAscentToStaging`, rule 3 of the spec's "Launch direction and target orbit": a Falcon 9 whose record gives no plan of its own, from an overlay or from rules 1 and 2, gets a launch direction estimated from its matched launch's orbit type (`mission.orbit.abbrev`) or its pad's usual half of the compass (`data/usual-launch-directions.json`), marked approximate, and its booster and second stage drawn only to stage separation, their later events listed and not drawn (the flight model's README, "An Upcoming mission drawn only as far as staging"). It builds the files before it lays the ascent in, and a mission whose ascent cannot be published keeps its events alone, with a note. A mission whose row of the table rule 2 passed over is drawn so too, its planned ends naming the row.
7. **Generated before it flies.** The library's assembly marks every record `"fromHistory": true`, as it was written for past missions; the job sets it to `false`, the format's word for a mission "generated before it flies" (the flight model's README, "What the caller passes"), and reads the record again with the library's readers, so that what it keeps is what the publisher's readers accept. No other field is changed.
8. **No outcomes.** Nothing is asked of `addLaunchLibrary2Outcomes`: a mission before T-zero has none, and a record with flown facts and T-zero still to come is refused by the publisher. It reads Launch Library 2's launch as written, too, which the job does not store; the Launch Library 2 job keeps only its reader's value.

Each mission is generated on its own: one refused, by the library or the job, is kept as `refused`, with every reason, and stops no other.

### What the countdown interpreter must supply

The countdown interpreter, `interpretTiming` in `src/live-timing/` ("Live timing: `src/live-timing/`"), which the status composer calls, is to replace `missionTiming` and `liftoffState` here; this job does not call it. So that a record never freezes at T-zero while live mode still needs it, through a hold, a scrub or a slip, the job needs from it, for each mission, what follows; what version 1 gives now is said beside each:

- **The T-zero for the record,** to the second as `tZero.utc` must be, with its precision and its source: version 1 gives `status.tZeroMs`, `status.tZeroPrecision` and `status.timingSource`; the job would add the source's address and field, as `missionTiming` does, to make a `SuppliedTZero`.
- **Liftoff, known or not:** the mission leaves the run only when liftoff is known; until then it stays Upcoming in the run and its record keeps being made, as `pastStatedTZero` does now. Version 1's `liftoff` is `notYet`, `unconfirmed`, `passed` or `unknown`; the job would take only `passed` as lifted off, and keep the mission in the run for the other three.
- **A T-zero kept through what it does not recognize.** Version 1 gives `timingSource` `"none"` and no T-zero when it does not recognize the countdown file (`notRecognized`), during a hold among other cases. The status file must then say "live timing unavailable", but the record still needs a T-zero to be made at all (`no-t-zero` refuses it otherwise): the job would then keep the last record made, as it keeps the last good record after any refusal, or take the latest T-zero the sightings gave, which version 1 does not return apart from `tZeroChange`. Which, is for the composer's design.
- **The hold, the scrubs and the timing source for the status file,** which the record does not carry: version 1 gives them in `status` and `scrubs`, for the status composer.
- **Its inputs:** version 1 reads the countdown file's sightings, which this job does not read, and the matched launch with when its query last answered; the job would pass both.
- **Why,** in words, for each run's record: version 1's `rules`, `sourcesNotUsed` and `notRecognized`.

Where the two differ today, to settle when it is wired: version 1 states Launch Library 2's `net` to the minute whatever its `net_precision` says, and does not use a launch that is not firm, while `missionTiming` takes "Second" and "Minute" as given and does not look at the status.

### A mission without a stored detail

**It gets no record.** It is kept as `awaitingDetail`, with its T-zero and its match as they would be used, and a `no-mission-detail` report. Why, from the spec and the library:

- SpaceX's files give a mission's event times only in its mission detail, and nothing else the job stores gives any. A record with no events from SpaceX would be a liftoff at T-zero alone, and the generator refuses it for want of the separations its vehicles fly (`not-one-separation`); a record with more would invent events, which the job does not do.
- [flight-model.md](../../docs/spec/flight-model.md) does say what a mission with no published timeline gets: "use the profile's typical event times with the best available T-zero, and say on screen that typical timing is in use". That is not this case: where mission details are not fetched (stage 2 off, or fetching off), whether SpaceX has published a timeline is not known. Nor can the library make one: `assembleMissionRecord` writes `"eventTimes": "published"` from SpaceX's timeline, or `"launch-library-2"` from Launch Library 2's where SpaceX's detail has none (the history runner's case only; this job passes no Launch Library 2 launch to it), and has no step from a vehicle profile's typical times.
- Where stage 2 is on, a stored detail whose timelines are both empty is the spec's case. Today it is refused by the generator, with `timeline-missing` notes and `not-one-separation`. Building typical timing needs a change to the flight-model library, not yet decided.

### What is stored

| Table | What it holds |
|---|---|
| `generatedMissions` | One document per mission the job has considered, by SpaceX's exact `link`. `latest`: the latest run's result, whatever it was: `outcome` (`generated`, `refused`, `awaitingDetail` or `handWritten`), the run, its present, the T-zero used (`timing`: its source, `countdown`, `launchLibrary2` or `none`, the instant, its precision and why each source was or was not used), every report, the library's and the job's, refusals first, then entries left out, then notes, each in the order made, so that the cap never cuts a refusal (at most 100, each message cut to 1,000 characters and each entry's wording and time to 300; `reportsLeftOut` counts the rest), and what it was made from (`inputs`). `notConsidered`: `null`, or the later run that did not consider it and why (above). `record`: the latest record generated, as text, with its SHA-256, the run that last made it, when that text was first and last made, and its timing and inputs; kept until a later run generates a different text, so a refusal or a mission now without its detail leaves the last good record in place, as the fetch jobs keep their last good data. A record larger than 800,000 bytes is not kept, and the mission is refused (`record-too-large`); generated records are about 12 KB. The row is written only when the result changed ("A row is written only when its result changed", below). `stampKey`: while `notConsidered` is set, the SHA-256 of the link, its reason and its note, so that a run need not read the row ("A run reads only the rows it can change", below) |
| `generationRuns` | One document per run that keeps what it found: when, its present, the mission list's store, whether it read in full and when it was last fetched, the countdown file's store and when it was last fetched, how many launches, the matches used (held or not, and from which run), each Upcoming mission's outcome, `refused` (each mission refused, with its refusing reports' codes and messages, so that a refusal is plain in the run, whether or not it raised an alert), `pastTZero`, `otherRockets`, `matchingNotAlerted` (each matching reason not alerted because it is routine for now, with why), `alertsRaised`, the alerts stored, and `alertsHeldByCap`, those the daily cap held back: a later run raises the job's own, and a mission's are not offered again ("Alerts", below). Kept 30 days ("Runs kept 30 days", below) |

`inputs` gives each input's identity in its store and the SHA-256 of its value as stored, as JSON: the list entry (the mission list's `storedVersion`), the detail (`storedVersion` and `changedAt`), the countdown entry (`storedVersion` and the correlation id), the matched launch (Launch Library 2's id and `changedAt`), the overlay (its file and its text's SHA-256), the measured orbits rule 1 was given (`measuredOrbits`, how many and the SHA-256 of their documents; absent where none was, as for every mission whose link names no Starlink group), and the data files the generator reads (`data/event-names.json`, `data/sites.json` and `data/spacex-site-names.json`, each as imported), with `matchesHeld` and `fetchedAt`. The record holds nothing of when it was made, so the same inputs give the same text at every run.

The inputs come from separate reads, each of its own store, and none says by itself how fresh its source is: `inputs.fetchedAt` gives when the mission list and the countdown file were last fetched (their states' `storedFetchedAt`), and the run keeps the same, so that a stopped fetch job feeding old data shows in the record.

#### A row is written only when its result changed

A run writes a mission's row only when its result differs from what the row holds: its outcome, its timing, its reports and its inputs, the record's SHA-256 where it made a record, and `notConsidered` being `null`. What changes at every run is left out of the comparison: the run, when, its present, and `inputs.fetchedAt`, which the run's own document keeps as `missionList.fetchedAt` and `countdown.fetchedAt`. A row the run did not consider is written only when why changed, its reason or its note. A row it would leave as it is is not read either ("A run reads only the rows it can change", below). So two runs on the same inputs write only the second run's document (`test/handler-sequences.test.ts`).

So a row holds the first run of each stretch of runs that gave the mission one result, and the queries answer as of the newest run (`asOfRun` in `convex/generationRecords.ts`), as they answered before:

- **While `notConsidered` is `null`,** every run since `latest.runId` considered the mission and got the same result, so the newest run is the latest that considered it: the queries give its id, when it finished, its present and its `fetchedAt` as `latest`'s, and, where the record was made by `latest.runId`, as the run that last made the record (`record.runId`, `lastMadeAt` and its `inputs.fetchedAt`).
- **While `notConsidered` is set,** every run since did not consider the mission, for the same reason, so the newest run is the latest that did not: the queries give its id, when and its present as `notConsidered`'s. The first stamp brings the row's `latest` and `record` up to the last run that considered the mission, so they are true as stored.

The rows in the table itself, read with `convex data`, keep the first run of the stretch. The latest run, whatever it considered, is `generationRecords:runs '{"limit": 1}'`.

#### A run reads only the rows it can change

A run does not read a row it would leave as it is. Each stamped row holds `stampKey`, the SHA-256 of its link, its reason and its note (`stampKeyOf` in `convex/generationRecords.ts`), indexed as `by_stamp_key`; a row whose `notConsidered` is `null` has none. `generation:run` gives the store every link on the stored mission list that it did not generate: the listed ones with why (`notConsidered`), and those with no listed entry (`unlisted`), which would be stamped `notListed`. The store works out the key each of those links would be stamped with, and reads `generatedMissions` through the index ranges between those keys, so it reads every row whose key is not one of them, and no other:

- the rows of the missions the run generated, which have no such key;
- the row of a mission the run before considered and this one does not, read once, to be stamped;
- a stamped row whose reason or note changes, such as a mission lifted off that SpaceX then lists as flown, or one SpaceX stops listing, read once, to be stamped again;
- a row stamped before `stampKey` was added, read once and given its key, its stamp unchanged;
- a row whose link no entry of the stored list has at all, read at every run. The SpaceX job deletes no entry, so only a row or an entry deleted by hand makes one.

A row it reads is handled as every row was when a run read them all, so the queries answer as they did, a mission leaving the run is stamped once, and one that comes back is considered again; `test/handler-sequences.test.ts` keeps fifty rows of missions long past and shows a run reads none of them. The ranges number one more than the keys, one for each link on the list the run did not generate: about 741 today, for the list's 743 entries and three Upcoming missions. A range holding no row reads no document. Past 2,000 keys (`MAX_EXPECTED_STAMPS`), the project's bound under Convex's limit of 4,096 reads a transaction (the local backend refuses more: "Too many reads in a single function execution"), which leaves the rest for the run's writes and alerts, the rows of the links left over are read, which costs bytes and changes nothing else; the list would reach it at about 1,250 more missions. `test/real-backend/generation.real.ts` runs the store over 2,503 links and counts the documents it reads. At most 1,000 rows are read a run, as before.

#### Runs kept 30 days

Each run deletes the runs older than 30 days, at most 20 a run, the oldest first, through `by_list_read_in_full_and_finished_at`, and reads only the runs it deletes. Runs whose mission list read only partly are never needed again. Runs whose list read in full are deleted only by a run whose own list read in full: that run's document, just inserted, is then the newest whose list read in full, the one `heldMatches` reads, so the matches a run holds are never lost, however long the list reads only partly. The 30 days and the 20 are the project's choices (`RUN_KEPT_MS` and `MAX_RUNS_DELETED`); one run every 10 minutes expires one document a run. At that cadence 30 days are about 4,320 documents, about 15 MB of the 0.5 GB at an estimated 3.5 KB each; on the trigger, at about 220 runs a month, under 1 MB.

The data the generator needs is imported in `src/publisher/data-folder.ts`, beside the publisher's ("The data folder, and the settings entry"): `spacex-site-names.json` and the three overlays of `data/overlays/`, and, for rules 1 to 3, `usual-launch-directions.json`, `known-orbits.json` with `droneship-positions.json`, which its reader and rule 1's droneship need, and the vehicle profiles, read. Each of these is in the texts whose SHA-256 the trigger compares, so a change to any of them runs the job again. A new overlay needs its import line. The landing locations are not imported: no outcome is given before T-zero, and the generator places no droneship.

### Alerts

Through the alerts above, in two groups. Only a run that keeps what it found raises any: a look (`presentMs`) raises none. None is urgent; each goes in the hourly digest. Since the job runs on a schedule, these reach the maintainer's inbox with no one running it: a mission refused, or one with a record that SpaceX stops listing, is emailed in the next digest after the run that finds it, which is expected.

**The job's own,** with the generation job as a subject of its own (`source` `generation`, `file` and `link` `null`), so they share one daily cap of 10. Each condition is raised once: a run raises an alert only if no alert with its key was ever raised, and never counts it again, so a run each hour would not repeat it. One the cap held back has never been raised, so the next run raises it. The digest gives the command that runs the job again.

- `unmappedWording`: a timeline entry whose description `data/event-names.json` does not map (an unmapped description is reported to the maintainer and does not break the mission, [flight-model.md](../../docs/spec/flight-model.md)). The generator leaves the entry out and makes the rest of the mission; the alert names the wording, the mission and the entry, and its key is the wording's SHA-256, so it is raised once whichever missions have it.
- `matchNeedsAPerson`: a launch the matching cannot pair without a person: one naming SpaceX's page for a link on no mission of the stored list (`noMissionWithLink`), several missions (`severalMissions`), a link several entries share (`linkOnSeveralMissions`), or a mission other launches name too (`missionNamedByOtherLaunches`); and a match that also names a link on no mission (`addressesNamingNoMission`). Each is keyed by the launch and what it names. A launch with no SpaceX page, and an Upcoming mission no launch names, raise nothing: that is normal until the editors add SpaceX's page. Nothing about the matching is alerted from a run whose list read only partly. A launch naming a link SpaceX does not list is not alerted while it is routine: while its `net` is still to come and either its status is not firm, "To Be Determined" or "To Be Confirmed" (Launch Library 2's ids 2 and 8), or its `net` is known only to coarser than a day (a `net_precision` after "Day", id 5, such as "Month", or none given). Launch Library 2's editors list Starlink launches before SpaceX does, as `sl-15-21` shows ("Run over the exported tables"). It is kept with its reason and why in the run's `matchingNotAlerted`, and alerted, once, at the first run at which it is firm, known to a day or past.

**A mission's,** each with the mission as a subject of its own (`source` `generation`, `file` `null`, `link` its SpaceX link), so each mission has its own daily cap of 10 and one mission cannot use up another's. They are raised when the mission's state changes, not once ever, by comparing the run's result with the mission's row (`store` in `convex/generationRecords.ts`):

- `missionRefused`: the mission is refused, by the library or the job, and its row held another outcome, or a refusal with other codes, or no row was kept. It is keyed by the link and the refusing reports' codes, each once, sorted; their messages are left out, so a refusal worded otherwise from run to run is one condition. An identical refusal on the next run raises none; a refusal for a different reason raises one more; a mission refused, then given any other result, such as generated or awaiting its detail, then refused again for the same reason raises one more, since it had changed. Its message gives the codes, whether a record is kept, and each refusing report.
- `missionNotListed`: a mission the run before considered, with a record kept, that no listed entry of SpaceX's stored mission list now has (`notConsidered.reason` `notListed`), naming the link. A mission nothing was made of, such as one awaiting its detail, raises none, since nothing of it could be published. Leaving the run as `liftedOff`, `statusNotUpcoming` or `otherRocket` raises nothing, and nor does dropping off the list afterwards. Listed again, considered, and dropped again, it raises one more.
- **Held back by the cap, it is dropped, not offered again:** the project's choice. A held-back alert marks a change the row already records, and the next run, finding no change, has nothing to raise; offering it again would need the job to remember which changes went untold. A mission reaches its cap only by changing state ten times in a UTC day, and the cap's `tooMany` row ("More than 10 alerts today (UTC) for the generation job's mission …") tells the maintainer that much, and its email says that later changes that day are dropped and gives the command that shows what the job keeps of the mission; the run's answer and its `generationRuns` document count the held-back alert in `alertsHeldByCap`, and the row keeps the refusal and its reasons.
- **At digest level, the project's choice.** The digest names each mission and gives the commands that show what the job keeps of it and run the job again. A refused mission keeps its last good record. Making a refused mission urgent when its T-zero is within a day is an open question; the alerts cannot express it today without a set of kinds that are urgent but capped.

### On a schedule: the trigger

**What a tick does.** A cron job, "run the generation job when its inputs change", calls `generation:tick` every 5 minutes. Unless `GENERATION_SCHEDULED` is exactly `on`, it reads nothing and runs nothing. Otherwise it reads, through `generationSchedule:view`, its own document, `generationTrigger`; the states of the mission list, the countdown file and the mission detail of each candidate of the last run (each listed mission SpaceX gives as upcoming on a rocket the site has, the missions whose details a run reads); and the states of Launch Library 2's two queries. Of each it takes the stored version, `storedVersion`, or `null` while a store is under way or stopped part-way, which moves only when a store of new content finishes, not at a fetch of content already stored (`src/attempts.ts`). It also reads the newest measured orbit document the CelesTrak job wrote, by index (`by_made_at`), and takes when it was written (`madeAt`, `null` for none), so that a new measured orbit, which may give an Upcoming Starlink mission a similar launch (rule 1), counts as a changed input, `measuredOrbits`; the trigger's document kept before this was added has no such field, which reads as `null`. It hashes the data folder's files the generator reads, the overlays and the list of hand-written missions in the action, which reads no document. Then `decideRun` in `src/generation/trigger.ts` decides, in this order:

| What the tick sees | It runs the job | Why |
|---|---|---|
| The mission list not completely stored | No | The run would read the list's state and stop |
| No run yet | Yes | |
| A run a tick started has not finished: it failed, or found no mission list | Only once 2 hours have passed since it started | So that a run that fails is not started again at every tick |
| A moment has come: an Upcoming mission's T-zero, or the `net` of a launch not alerted while its `net` is to come ("Alerts") | Yes, at once | The result changes with the clock alone: the mission is now past its stated T-zero, or the launch is now alerted. The run keeps only the moments still to come, so each starts one run |
| The countdown file fetched at or after one of its T-zeros plus a minute (`LIFTOFF_READ_DELAY_MS`) | Yes, at once | Liftoff is taken only from a file fetched that late ("Which missions it generates"). The fetch time moves at every fetch and the version does not, so a mission past its T-zero needs one run after a fetch at or after T-zero plus the delay, which no version would start |
| An input stored with new content, or the data folder changed | Once 2 hours have passed since the last run started (`MIN_RUN_GAP_MS`) | Below |
| No run for 6 hours (`FLOOR_MS`) | Yes | What no stored version shows: a push that changed the generator's code, the job's own alerts that a day's cap held back, runs older than 30 days to delete |
| Anything else | No | |

A tick that runs nothing writes nothing. One that runs writes the trigger's document before the run (`generationSchedule:begin`) and after it (`generationSchedule:finish`), with what the run itself read and the moments it leaves due; a run that changes the candidates thereby changes which details the next tick reads, without a second run. Convex runs at most one run of a cron job at a time, so ticks do not overlap; a tick run by hand while one runs finds a run not finished and waits for the gap. `test/generation-trigger.test.ts` drives the real handlers through a fake clock: unchanged inputs give no run and no write, one change gives one run after the gap, a T-zero coming gives one at once, and a countdown file fetched 90 seconds after T-zero gives one more, which finds the liftoff.

**The gap: 2 hours, the project's choice.** A run reads the whole mission list, about 0.4 MB, and a partly read list is stored again at every fetch, an hour apart, so its version moves every hour with nothing changed ("Known limits" under "The SpaceX fetch jobs"); an input that changes at every fetch is the case the gap is sized for. At 2 hours, at most 12 runs a day start for changed inputs, about 0.29 GB a month at most with the moments and the ticks (below), within the 0.3 GB the project set for the trigger; at 1 hour the most would be about 0.5 GB. The cost of 2 hours: a changed input reaches the kept rows up to 2 hours 5 minutes later, and its alert as much later. The scheduled publisher reads the rows on a clock ("The scheduled publisher"), so a changed input reaches the published files as much later, plus the publisher's own cadence. A T-zero coming and a liftoff read are not held by the gap.

**Switching it on and off.** It is off unless `GENERATION_SCHEDULED` is `on`, as SpaceX fetching is off unless `SPACEX_FETCHING` is, so a push runs nothing until the setting is made, and a deployment that never gets it never runs the job on a schedule. From this folder:

```sh
pnpm exec convex env set GENERATION_SCHEDULED on    # on, from the next tick
pnpm exec convex env remove GENERATION_SCHEDULED    # off from the next tick, with no push
```

Removing the line from `crons.ts` and pushing stops the tick itself. Run by hand, `generation:tick '{}'` answers what it decided, and runs the job when a scheduled tick would.

**What it does not see.** A push that changes the generator's code moves no version: the floor runs the job within 6 hours, or run `generation:run` by hand after such a push. A tick reads the details of the last run's candidates only: a mission becomes a candidate only through the mission list, whose version then moves.

**Its cost, with stage 2 on,** so that each run reads its candidates' details and keeps their records. The sizes are those of a table export of 2026-11-17, the saved details of the event-wording sweep of 2026-11-14 for `nrol136`, `ussf266` and `ussf317`, and the job's rules run over both locally with `scripts/run-generation.ts` and the step to what is stored; estimates of document sizes, not measurements on Convex.

| Part | Size | From |
|---|---|---|
| A tick: the trigger's document (about 0.6 KB), the list's and the countdown file's states (872 and 870 bytes), three details' states (about 0.87 KB each) and the two queries' states (761 and 762 bytes) | About 6.5 KB read | The export; the trigger's document and the details' states estimated |
| The mission list, read whole, with its state on each of 2 pages | 398 KB, 743 documents | The export |
| Launch Library 2's launches | 31 KB, 20 documents | The export |
| The countdown file, its state and 3 entries | 2.3 KB | The export |
| Three details, with their states | About 40 KB: 11.9 to 13.0 KB each as fetched | The saved details |
| The kept rows `store` reads, one per Upcoming mission, and once more each row whose state changes ("A run reads only the rows it can change") | About 16.5 KB each, 3 today: a stored result measured at 14.8 to 15.7 KB, of which the record is 11.5 to 12.4 KB, with the record's timing and inputs kept a second time | The local run |
| The rows written: a matched launch's `changedAt` moves at each Launch Library 2 answer, so most runs rewrite each matched mission's row | Up to 3 × 16.5 KB | The local run |
| The run's own document, the held run, the run before, one expired run read and deleted, and the trigger's two writes | About 16 KB | Estimated, at 3.5 KB a run document |
| **One run** | **About 0.59 MB, read and written** | |

How many runs a month, by the project's estimate: between missions, about 4 to 5 a day, about 135, as Launch Library 2's two queries are stored with new content twice a day each (each answer seen so far changed), the floor fills the 12-hour gaps between them, and the list or a detail changes now and then; inside 10 live windows of 4 hours, about 3 runs each for changed inputs and 2 to 3 for the moments, about 50; and the countdown file's changes as its T-zeros appear before each window, about 20 to 35. That is about 220. The list's and the countdown file's share is a guess: in the export both were unchanged for 14 hours. At most, about 390: 12 a day for changed inputs and about 30 moments, 2 to 3 for each of about 13 missions.

| | Runs | Function calls | Database I/O |
|---|---|---|---|
| Ticks, setting on | 8,640 | 17,280 (the action and `view`); 8,640 while off | About 56 MB; none while off |
| Runs, expected | About 220 | About 2,400: 11 a run, `begin`, `finish`, 2 pages of the list, the countdown file, the launches, 3 details, `heldMatches` and `store` | About 130 MB |
| **Expected, a month** | | **About 19,700, 2.0% of the 1,000,000** | **About 0.19 GB of the 1 GB** |
| Runs, at most | About 390 | About 4,300 | About 230 MB |
| **At most, a month** | | **About 21,600, 2.2%** | **About 0.29 GB** |

**Rules 1 and 2** (estimates from document sizes, not measurements on Convex):

- **The tick** reads one more document, the newest measured orbit (about 0.54 KB): about 4.7 MB a month at 8,640 ticks, and no new call.
- **A run** with a candidate whose link names a Starlink group makes one more call, `celestrakRecords:measuredOrbitsFrom`, reading the measured orbits of that pad's launches from the last 97 days, about one a launch with data: about 30 from SLC-4E, about 16 KB, and about 45 KB for both Florida pads and SLC-4E at once. At 220 runs about 3.5 to 10 MB a month; at most, 390 runs at 45 KB, about 18 MB; about 220 to 390 calls. A run with no such candidate reads none, as today.
- **The rows.** A record laid in by rule 2 measured 17.4 KB locally on 2026-11-18, beside 16.5 KB drawn to staging (sl-10-42's timelines from SLC-40 and SLC-4E), and its inputs gain about 0.1 KB: about 1 KB more for each Upcoming Starlink mission's row each time it is read and written, about 2 to 5 MB a month for five such missions.
- **More runs.** A new measured orbit is a changed input, about 13 a month, held by the same 2-hour gap, so the most runs a month stay at about 390; where one starts a run no other change would have, about 0.59 MB and 12 calls, at most about 7.7 MB and 160 calls a month.
- **Action time and compute** (estimates from local runs on 2026-11-18, not measurements on Convex). A mission laid in by rule 1 or 2 is built and published before it is laid in, about 1 s of the run's action for each such mission. The scheduled publisher builds a record's files at most twice a publish, and keeps them across the ticks of a link (`BuildCache`), so a laid mission adds no build at each tick. At most, 390 runs with 5 such missions of 1 s each at 64 MiB: about 1,950 s, about 0.03 GB-hours a month of the free plan's 20 ("The free plan", where how Convex meters the Convex runtime is said not to be stated).

So about 20 MB a month expected and about 35 MB at most, 2 to 3.5% of the 1 GB, and at most about 560 calls, beside the CelesTrak job's own 0.25 MB ("Its cost on the free plan", under "The CelesTrak job").

**What still grows each month.** `store` reads only the rows it can change ("A run reads only the rows it can change"): of the kept rows, those of the Upcoming missions, about 16.5 KB each, so about 50 KB a run for today's three and about 330 KB for twenty, about 11 MB and 73 MB a month at 220 runs; a mission past adds nothing to later runs once its stamp settles. What still grows is what each run reads besides: every stored launch, never deleted, and the whole list, about 13 launches of 1.55 KB and about 10 list entries of 0.53 KB more each month, about 5.6 MB a month more each month at 220 runs, so the expected month passes 0.3 GB after about 20 months. SpaceX's list held 6 missions other than Starlink for November 2026 and 3 to 13 Starlink missions a month through 2026; whether it lists a Starlink mission as upcoming before it flies has not been seen. The Convex dashboard's usage page shows what the deployment spends.

### What it does not do

- Publish, or call `publisher:publishNow`, or write `publishedFiles`, `publishedMissions` or the lease.
- Run on its own clock: the tick runs it only for a changed input, a moment come, or the floor ("On a schedule: the trigger"). Publishing what it makes is the scheduled publisher's ("The scheduled publisher").
- Switch anything on. It reads what the fetch jobs stored; where SpaceX's stage 2 is off, no detail is stored, and every Upcoming mission is `awaitingDetail`.
- Fetch anything, or read a webcast: a mission detail's `webcasts` are stored identifiers and are never read here.
- Give outcomes or a vehicle profile. A launch direction, a target orbit and planned end points come only from an overlay or rules 1 to 3 ("How each mission is made").
- Change a hand-written record, or generate a mission that has one.

### What the publisher needs to publish a generated record

The publisher publishes a generated record by this seam, by hand with `publishNow` and on a schedule ("The scheduled publisher").

- **Where it reads the record:** `generationRecords:record`, the text the job last generated for the mission, with its SHA-256. The record's file name and its `mission.spacexLink` are the mission's link, which is its mission id.
- **How it reads it:** `fromGeneratedRecord(missionId, record)` in `src/publisher/data-folder.ts`, which gives the library's input as `fromDataFolder` does for a hand-written record, by the same steps (the same readers, the same check that the record is the mission's, the same choice of profile), and `data`, the text `dataSha256` is taken over.
- **What `dataSha256` covers:** for a generated record, the record, its vehicle profile, the event names and the sites, as for a hand-written one, and the mission's overlay, as the data folder holds it, last (`null` for none). The overlay's hand facts are in the record already, each with its source; it joins the hash as well so that no change to it can read as no new data, the rule "Every input of the build is in that SHA-256, and must stay so" sets. Extra data in the hash can only keep a changed trajectory from being read as the library's change alone; missing data could make one read so, and not count as upgraded even from a better source. SpaceX's site names are not in it: they change only the record, which is.
- **What the scheduled publisher adds** ("The scheduled publisher"):
  - **T-zero in the status file.** The library publishes a mission before T-zero with `timingSource` `none` and no T-zero ("The rest of the status file" in the flight model's README), so an Upcoming generated mission would say that live timing is unavailable though its record has a T-zero. The status composer gives the status file's T-zero, its precision and its timing source, from the countdown interpreter, not from `latest.timing` ("The status composer").
  - **Which records to publish,** and whether a stale record is published: a refusal, or a detail no longer stored, leaves the last good record in place.
  - **The mission list** naming the generated missions beside the hand-written ones, and the library's limit "A mission with events and no trajectory says so only by having none": every Falcon 9 record is published with its events alone until an overlay or rules 1 to 3 give it a planned end point.
  - **The page's note.** The mission file's `reviewed` is false for every record with a generator's marker, so the record this job makes, with `fromHistory` false, is published with a note that it has not been reviewed ([site.md](../../docs/spec/site.md), "Pages").
- **The dry run:** `generation:dryRun` builds the kept record into published files with `fromGeneratedRecord` and `publishMission`, at the first revisions, checks them with `crossFileInconsistencies`, and returns each file's path, size and SHA-256, the record's SHA-256, `dataSha256`, the lifecycle state, the vehicles without a trajectory, and any refusal. It calls no mutation and makes no request. It applies no settings entry: a generated mission has none, and before T-zero an entry would change nothing.

### Run over the exported tables

`scripts/run-generation.ts` runs `generateUpcoming` over tables exported with `convex data <table> --format jsonLines`, and, if given, saved mission details read with the fetch job's reader, and builds each generated record as the dry run does, checking the files with `crossFileInconsistencies`. It fetches nothing, takes every input as an argument, and writes, with `--out`, only outside the repository:

```sh
pnpm --filter @open-launch-tracker/convex run-generation -- \
  --tables <folder> [--details <folder>] [--present <ISO 8601 instant>] [--out <folder>]
```

What a run over an export with three Upcoming missions (`nrol136`, `ussf266` and `ussf317`, all Falcon 9, in a stored list of 743, with 20 Launch Library 2 launches of which 13 match a mission) shows:

- **With no details stored,** each of the three is `awaitingDetail`, with Launch Library 2's T-zero to the minute, and no record is made.
- **Given saved details,** each is `generated`, a booster and a second stage, each record about 12 KB, with two notes, `timeline-ends-at-engine-start` and `spacex-status-not-final`, and nothing left out or refused. Built as the dry run does, each is Upcoming, with its events and no trajectory, both vehicles in `withoutTrajectory`, and files of about 1 KB, 2.8 to 3.0 KB and 271 bytes, with no inconsistency found by the cross-file check. A second run makes the same records, byte for byte. With the ascent drawn to staging, `nrol136` and `ussf317` (Launch Library 2's `LEO`) are laid on 180°, the middle of SLC-4E's southern half, and `ussf266` (`PO`) on 183.1° over the ground.
- **A routine launch with no mission raises no alert.** Launch Library 2's launch for Starlink Group 15-21 names SpaceX's page for `sl-15-21`, which the stored list does not have (`noMissionWithLink`); with its status "To Be Determined" and its `net` known only to the month, it is kept in the run's `matchingNotAlerted` instead.

### Design choices

None of these comes from the spec; each is a default open to change.

| Decision | Default | The alternative |
|---|---|---|
| Upcoming | SpaceX's status `upcoming` and no liftoff known; liftoff only from the countdown file's own T-zero, not paused, having come, in a file fetched at least a minute after it; one with no T-zero counts as Upcoming | Any listed mission whose T-zero is to come, whatever its status |
| A mission whose detail is not stored | No record, `awaitingDetail` ("A mission without a stored detail") | A record of a liftoff alone, which the generator refuses, or typical times, which the library cannot make |
| Launch Library 2's precision | "Second" and "Minute" give a T-zero to that precision; anything coarser, or none, gives none | Always to the minute, as the history runner states past missions' `net`; or the date only, which the format cannot carry |
| A stale or paused countdown entry | Stale (`TZeroStale` true) is not used; paused is used as given, and a paused T-zero that has come is not a liftoff, until the countdown interpreter | Neither used while paused |
| A countdown T-zero with milliseconds | Written to the second, the milliseconds dropped, with a note; the file has given whole seconds so far | Refused |
| `fromHistory` | Set to `false` by the job after the library's assembly, and the record read again by the library's readers | A field of `assembleMissionRecord`'s input, which is a change to the flight-model library |
| The last good record | Kept after a refusal or a lost detail | Cleared, so that only a record from the latest run is ever kept |
| Alerts | The job's own each raised once, ever, keyed without anything volatile; a mission's on each change of its state; none urgent | Raised again on return, as the fetch jobs' conditions are; refusals urgent in a live window |
| A launch naming a link SpaceX does not list | Not alerted while its `net` is to come and it is not firm or known only to coarser than a day; alerted once otherwise | Alerted always, which `sl-15-21` showed to be routine |
| Refused missions | Recorded with their reasons; one digest alert when a mission becomes refused or its refusing codes change, and one when a mission with a record kept is no longer listed, each mission capped on its own, one the cap holds back dropped | Urgent, at least within a day of T-zero (an open question); or an alert at every run while refused |
| The present | The clock's; `presentMs` makes a look that keeps nothing | A look stored and marked as one |
| Reports kept | At most 100 a mission, refusals first, cut to bounds | All, at the risk of a document over 1 MiB |
| A kept row whose mission a run did not consider | Stamped with the run and why; its `latest` and record kept | Its record cleared |
| Writing a mission's row | Only when its result changed, the queries answering as of the newest run | At every run, each kept row and its record's text rewritten |
| Keeping runs | 30 days, at most 20 deleted a run, keeping the newest whose list read in full | Longer, or a number of runs |

### Open questions

- **The countdown interpreter** (`src/live-timing/`, version 1) replaces `missionTiming` once this job calls it and recorded launches have confirmed its rules for holds and scrubs ("What the countdown interpreter must supply").
- **Typical timing** for a mission with no published timeline needs the flight-model library to make one from a vehicle profile ("A mission without a stored detail").
- **How urgent a refused mission is.** `missionRefused` and `missionNotListed` go in the digest ("Alerts").

### Two gaps against "every Upcoming SpaceX mission"

The project's notes, not decisions:

- **A detail with empty timelines.** [flight-model.md](../../docs/spec/flight-model.md) says to "use the profile's typical event times with the best available T-zero, and say on screen that typical timing is in use". The job refuses such a mission today (`timeline-missing` and `not-one-separation`). It would need the flight-model library to make a record's events from a vehicle profile's typical times, marked `"eventTimes": "typical"`, which the format already has; a profile chosen for the mission, which the generator does not choose yet; and a decision on both.
- **A detail and no T-zero.** The assembly refuses a record with no T-zero (`no-t-zero`), so such a mission has no record, where [live-mode.md](../../docs/spec/live-mode.md) has the page "show 'live timing unavailable' and stop the animation". It would need a record format, and a reader, that allow a mission with events and no T-zero, and the publisher to publish its status file with `timingSource` `none`, which it does already for a record before T-zero; all of it a change to the flight-model library and its published format.

## The status composer

The status composer works out a generated mission's status file from what the stores hold: the generation job's record, the countdown interpreter's timing, when each source last answered, the mission's settings entry and the present. It returns the file with a plain account of how each field was decided, or a refusal with a code and a message. **`statusComposer:compose` is run by hand,** and calls neither `generation:run` nor the publisher. **It stores nothing and publishes nothing:** its functions are queries and one action that calls only those queries and reads kept countdown files' bodies from file storage (`ctx.storage.get`); it raises no alert, schedules nothing and requests nothing of any host. The publisher calls the same `composeStatus`, by hand and on a schedule, and publishes what it returns, raising its `toAlert` ("The scheduled publisher").

**Its rules are the project's,** written before any launch was recorded, on top of the countdown interpreter's version 1, whose rules are guesses too ("Live timing: `src/live-timing/`"). Every choice in them is listed below as the project's and open.

### Its functions

| Function | What it does |
|---|---|
| `statusComposer:compose` (`{"missionId": ..., "presentMs": ...}`, both optional) | For one mission, by its SpaceX link, or for every mission the generation job keeps a row of: reads the stores, runs `interpretTiming` and `composeStatus`, and returns, for each, `composed` with the status file (`status`, and `text` as the library writes it), the mission file and trajectory file it names, and the account; or `refused` with a `code`, a `message` and the account. At `presentMs` if given, the clock's otherwise; either way nothing is kept |
| `statusComposer:links`, `missionReads` | The queries it reads with: the links `generatedMissions` holds; the mission's countdown entry, when it was first stored, the matched launch, sources' states and the status file the publisher's store says R2 last took. The countdown file's tries, and where a kept countdown file's body is, through `publisherInputs:sightingsFrom`, `newestSightings` and `rawAnswerBodies` |

```sh
pnpm exec convex run statusComposer:compose '{"missionId": "nrol136"}'
pnpm exec convex run statusComposer:compose '{"missionId": "nrol136", "presentMs": 1795264170000}'
```

The rules are pure, in `src/status-composer/compose-status.ts`: `composeStatus(input)`, with no Convex import. `scripts/compose-status.ts` runs the same code over exported tables ("Run over the exported tables", below).

### What it reads

| Input | Where `statusComposer:compose` gets it |
|---|---|
| `generated` | `generationRecords:record`: the latest run that considered the mission, the later run that did not and why, and the record last generated, each with its `inputs` |
| `timing` | `interpretTiming`, given the mission's `spacexCountdown` document, by the correlation id of its listed entry in `spacexMissionList`; the documents of `spacexCountdownSightings` from the mission's lower bound, a day before its entry was first stored ("What it reads, and the costs the reviews found" under "The scheduled publisher"), or, for a mission with no entry stored, the newest read alone, each resolved from its raw answer's body in file storage, read once for each distinct raw answer with `readCountdown`, and left unresolved where no body is kept or an answer read only partly lacks the entry; and the launch the generation job's latest run matched (`latest.inputs.launch`), with the `storedFetchedAt` of the query that last changed it (`changedIn`) |
| `sourcesLastAnsweredMs` | `storedFetchedAt` of `spacexFileStates` for the countdown file, the mission list and the mission's detail, and of `launchLibrary2QueryStates` for the query whose answer last changed the matched launch's stored document (`changedIn`), not necessarily one whose latest answer still holds it. The same time is the interpreter's `lastReadAtMs`. A launch that drops out of one query's answers before the other picks it up keeps that query's `storedFetchedAt`, which stays current, and what it last said: a "Go for Launch" runs the clock at most 10 minutes past `net`, and Launch Library 2 is then not a timing source (`liftoff-not-reported`), so it fails toward "live timing unavailable" |
| `settings` | `missionSettings:current`. None can exist for a generated mission today: `missionSettings:change` refuses a mission `data/missions/` has no record of |
| `previousText` | The text of the status file the publisher's store says R2 last took for the mission (`publishedFiles`, `confirmed`); the publisher passes each status file that may be in the bucket in turn. The composer reads it with the library's reader, and a text the reader refuses refuses that mission alone (`previous-not-read`) |
| `revisions` | Not passed: the first, as the dry runs use |

### What it decides, field by field

| Field | From | How |
|---|---|---|
| `lifecycleState` | The interpreter's `liftoff`, then the rule in the library's `lifecycle.ts` (`lifecycleStateAt`) applied to the interpreter's T-zero, with the settings entry; or a liftoff once published, kept | Upcoming unless the interpreter gives `passed`. A liftoff Launch Library 2 reports (`launch-library-2-liftoff-reported`), on its own time or, since option E, beside the countdown file's T-zero, gives Active, then Ended by the rule. A liftoff the interpreter only assumes from the countdown file (`countdown-liftoff-assumed` alone) is not shown: the mission stays Upcoming, whatever its settings entry says, since an entry says how long a mission stays Active or when it ends, not that it lifted off. The settings entry applies only after a reported liftoff, as the library's rule applies it. **A liftoff once published is remembered:** where the status file last published says Active or Ended, its T-zero and timing source are kept whatever the interpreter now gives, and the mission goes on to Ended by the rule from them (`liftoff-remembered-from-the-published-file`, below). Never the record's own T-zero, from the generation job's `notConsidered.reason` `liftedOff`, or from `outcome` `generated` |
| `missionFileRevision` | The revisions | The first, `FIRST_REVISIONS`, until a publisher passes its own |
| `tZero`, `tZeroPrecision`, `hold`, `timingSource` | The interpreter's `status` | Spread in unchanged, with one exception, which gives `none`, "live timing unavailable": a scrub of the current T-zero (`scrubOfCurrentTZero`). Where something is not recognized the interpreter gives `none` itself. The composer never chooses another source |
| `outcomes` | None | Always empty. The interpreter's scrubs are inferred from the countdown file, which reports none, and whether such an inference is an outcome is an open question (live-mode.md); they are kept in the account (`scrubsNotPublished`), so none is ever removed at liftoff. No source reports a vehicle's outcome to the composer: live outcomes are deferred |
| `trajectoryFile` | `publishMission` over the kept record, at the revisions | Its path, revision and `upgraded`. Every generated Falcon 9 record is events-only today, so the file carries the events and no trajectory |
| `sourcesLastAnswered` | The sources' states | Each source the mission draws on that has answered; one answered after the present, or at an instant the files cannot hold, is left out and said so, as a reader treats this diagnostic field |

The status file is then written with the library's `serializeStatusFile`, which reads it back, and checked with `crossFileInconsistencies` against the mission file and trajectory file built from the record at the same revisions, at the present, and against `previous`. Anything either refuses is a refusal (`not-writable`, `files-disagree`), so nothing it returns as `composed` is a file a page would reject.

**The account** gives, for each field, its value, where it came from and why; the interpreter's own account, kept whole (`status`, `liftoff`, `scrubs`, `scrubOfCurrentTZero`, `tZeroChange`, `rules`, `sourcesNotUsed`, `notRecognized`), so that each run can be recorded later; how the liftoff was read (`reported`, `assumed` or `not-passed`); what it read of the record; the project's choices it applied; and `toAlert`, what the scheduled publisher should tell the maintainer of, which nothing raises here.

### The decisions

Mirrored by the table of `src/status-composer/compose-status.test.ts`.

| The interpreter gives | Lifecycle | Timing | `toAlert` |
|---|---|---|---|
| Something not recognized | Upcoming | `none` | `timingNotRecognized` |
| Neither source (`neither-source`) | Upcoming | `none` | |
| `notYet`, counting or held | Upcoming | as given, a hold with it | |
| `unconfirmed`: T-zero passed, nothing yet bears on liftoff | Upcoming; the clock runs on T-zero | as given | |
| A scrub of the current T-zero (`scrubOfCurrentTZero`), with any liftoff but a reported one | Upcoming: a scrub wins over an unconfirmed liftoff | `none`: the T-zero is one the reads show scrubbed | `timingWithheldForAScrub` |
| A launch Launch Library 2 reports at a T-zero the reads show scrubbed | Upcoming | `none` | `launchReportedAgainstAScrub` |
| A scrub of an earlier attempt, a new T-zero given | Upcoming | the new T-zero; the scrub not published | |
| `passed`, reported by Launch Library 2, on its own time or beside the countdown file's T-zero (option E) | Active, then Ended by the rule, or as the settings entry says | as given | |
| `passed`, assumed from the countdown file, Launch Library 2 not reporting the launch at its T-zero, with or without a settings entry | Upcoming; the clock runs on T-zero, which the page labels as planned | as given | `liftoffAssumedNotShown`, which the publisher holds while Launch Library 2's read after T-zero is still due ("The watch and the alerts" under "The scheduled publisher") |
| Anything but a liftoff reported at the published T-zero, where the status file last published says Active or Ended | Active, then Ended by the rule from the published T-zero, as the settings entry says | as last published | `liftoffKeptFromPublished` |
| Any state, a settings entry, before liftoff | Upcoming, whatever the entry says, as the library's rule has it | as given | |
| Active, where the status file last published says Ended | Refused (`ended-is-not-refreshed`) | | `refused` |

### Refusals

| Code | When | Then |
|---|---|---|
| `never-considered` | The generation job has no row of the mission | Nothing; the mission has no record |
| `hand-written` | Its latest run found a record in `data/missions/` | The publisher publishes that record; the composer is for generated ones |
| `no-record` | No record is kept: no detail stored, every run refused it, or none made one. This is so for a mission with no detail, with empty timelines or with no T-zero, which the generation job does not make | Nothing is invented: a status file needs the record's vehicles and events |
| `not-listed`, `other-rocket` | A later run did not consider it because no listed entry has the link, or the rocket changed | The kept record may no longer be the mission's |
| `record-not-read` | The library's readers or `publishMission` refuse the kept record | |
| `liftoff-no-longer-shown` | The status file last published says Active or Ended with a timing source the composer cannot keep, and the interpreter no longer gives a liftoff, or the composer would otherwise say Upcoming. A published liftoff is kept (above), so a generated mission's status file, which says Active only beside the countdown file or Launch Library 2, no longer meets it | The published file stands |
| `t-zero-changed-after-liftoff` | As `liftoff-no-longer-shown`, at another T-zero than the interpreter now gives | The published file stands: after liftoff T-zero does not change |
| `ended-is-not-refreshed` | The status file last published says Ended, and the composer would now say Active, as at a later present or with a settings entry | The published file stands: an Ended mission is one we no longer refresh ([product.md](../../docs/spec/product.md), "Mission lifecycle") |
| `previous-not-read` | The stored text of the status file last published is one the library's reader refuses | Nothing for that mission, since what was last published is not known; the other missions of the same call are composed as usual |
| `settings-end-before-t-zero` | The settings entry ends the mission before the interpreter's T-zero | As `publishMission` refuses it |
| `not-writable`, `files-disagree` | The library's writer, or its cross-file check, refuses what was composed | Nothing a page would reject is returned |

When the interpreter gives `none` for a mission whose record exists, the composer composes Upcoming with live timing unavailable: the record is from a run that had a T-zero. When no record exists, it refuses (`no-record`), and the generation job has no rule yet to keep one for a mission whose timing the interpreter gives as `none`.

### The record and its T-zero

- **The record's T-zero is the one at generation,** by `missionTiming`, not the live one. The composer gives the interpreter's in the status file and uses the record's for nothing published: the mission file and the trajectory file are placed on the mission clock, so a T-zero change changes only the status file. The account says, at each run, whether the two agree (`record.note`), and what the library's rule alone would give from the record's T-zero (`libraryLifecycleFromRecordTZero`): a scrubbed mission whose record has a T-zero a day past would be Ended by it.
- **Every T-zero change still makes a new record text** at the next run of the generation job, and so a new `dataSha256`, and, for a title that carries its launch date, a new mission file when the date changes. The status file does not wait for it.
- **Pinned at liftoff?** Not decided, and not needed by the status file: once the countdown file's T-zero has come, unpaused, the generation job no longer considers the mission (`liftedOff`), so its record stays as last made; and once a mission is Active the composer refuses a changed T-zero. Whether the record should be made again with the actual T-zero after liftoff, for the replay rebuilt "from the best sources", is an open question.
- **An older record.** `record` can be older than `latest` after a refusal, or when the latest run found no detail. The composer composes from it, says so in the account (`olderThanLatestRun`, with the latest run's outcome) and in `toAlert` (`recordOlderThanLatestRun`), and gives how old the sources were when it was made (`inputs.fetchedAt`, and their age at the present). It refuses no record for its age: its events are the only events there are, and its T-zero is not used.

### Where `missionTiming` and the interpreter differ

The composer uses the interpreter's timing, as the interpreter's README sets ("Left to the composer"): the interpreter chooses the source, and the composer never falls back to another. The differences stay, to settle when the generation job is wired to the interpreter ("What the countdown interpreter must supply" under "The generation job"):

- **Launch Library 2's precision.** `missionTiming` gives `net` to the second when `net_precision` is "Second"; the interpreter always gives it to the minute. A record can say the second while its status file says the minute.
- **A launch that is not firm.** `missionTiming` takes `net` whatever the status, so a "To Be Determined" launch gives a record a T-zero; the interpreter does not use it, so the status file says live timing is unavailable beside that record.
- **The match.** The interpreter is given the launch the generation job's latest run matched, not one matched afresh, so a match made since that run is not seen until the job runs again.

### Design choices

None of these comes from the spec; each is a default open to change.

| Decision | Default | The alternative |
|---|---|---|
| A liftoff assumed from the countdown file | Not shown until Launch Library 2 reports the launch at the countdown file's T-zero (option E, live-mode.md), then Active, then Ended by the rule. Until the report, Upcoming, the clock running on the planned T-zero: the page labels an Active mission's T-zero as the moment of liftoff, and the status file has no field to say the liftoff is only assumed | Active on the assumption; a field saying the liftoff is assumed; a way to declare a liftoff by hand |
| Inferred scrubs | Not published as outcomes; kept in the account, so none is removed at liftoff | Published, with `{ "otherSource": "spacex-countdown" }` as the reporter, should that open choice in live-mode.md be settled so |
| A scrub of the current T-zero | Live timing unavailable, though the interpreter still gives a time (Launch Library 2's `net`, the canceled one) | The interpreter's time as given, counting to or past an attempt believed canceled |
| A launch reported against an inferred scrub | Upcoming, live timing unavailable, and an alert | The report wins, Active |
| An unconfirmed liftoff | Upcoming, the clock running on T-zero | Active from T-zero |
| No liftoff after one was published, or another T-zero | The composer keeps the published liftoff, from the previous file, at its T-zero and timing source, and ends the mission by the rule from them, with a notice (`liftoffKeptFromPublished`), so that a launch once reported is remembered. Keeping it in the status file already published, which the publisher reads anyway, costs no read or write. A status file says Active only after a reported liftoff, so it is a report kept | A field of its own in the publisher's schedule; or refused, the published file standing, which leaves an Active mission that never reaches Ended |
| Active after Ended | Refused: an Ended mission is not refreshed | Composed, as the library's rule would give it |
| An older record | Composed from, and said so | Refused past an age |
| The matched launch | The generation job's latest run's | Matched afresh at each call, which reads every launch and the whole mission list |
| `sourcesLastAnswered` for Launch Library 2 | The query holding the matched launch; none when no launch is matched | The latest answer of either query |

### Worst outcomes

What the composer, over version 1 of the interpreter, would show if the files behave otherwise than the rules guess. Each is the project's reading; live-mode.md's "Worst outcomes" gives the interpreter's.

| If | The composer shows | It fails toward |
|---|---|---|
| T-zero churns: SpaceX or Launch Library 2 moves it again and again, with no hold and no scrub | Each new T-zero, one read late: up to a minute in the hour before a T-zero the countdown file gives, up to 10 minutes before that, and up to half an hour on Launch Library 2's time. A move back to a T-zero the countdown file gave before is not recognized (`t-zero-given-again`): live timing unavailable until it gives one not given before. Each change also makes a new record text at the generation job's next run, and a new mission file when a dated title's date changes | A clock a read late; unavailable on a return to an earlier T-zero |
| A hold resumes within one read: paused and counting again between two reads of the countdown file | No hold: the clock runs through it. A count that resumes at a later T-zero shows at the next read, and the clock jumps to it; one past its launch window's close is read as a scrub of the old T-zero, which is not published, beside the new T-zero. A hold one read saw that resumed at the same T-zero is not recognized (`hold-ended-without-new-t-zero`): unavailable for the rest of the mission | A wrong clock for up to one read; or unavailable for the rest of the mission |
| A late hold or scrub leaves the countdown file as it was | A minute after T-zero the interpreter takes liftoff as passed; while Launch Library 2 still says "Go for Launch" the composer keeps the mission Upcoming with the clock running on, labeled planned, and says so in `toAlert` | A running clock for a rocket on the pad |
| A real launch on the countdown file's time | Upcoming until Launch Library 2's launch, stored, says it launched at the file's T-zero, by `net` or by its window ("Launch in Flight" was stored 3 minutes after USSF-317's liftoff); then Active, and Ended by the rule. With the job's reads anchored to T-zero, a read is started 2 to 7 minutes after T-zero ("Cadence, and the hourly limit" under "The Launch Library 2 fetch job"), so a report written within 2 minutes of liftoff, as USSF-317's was, reaches the store then; one written later waits for the next read, 30 minutes on, and a Falcon 9 whose last planned event comes sooner goes from Upcoming straight to Ended. `ussf317-replay.test.ts` replays that night | A flown mission shown as Upcoming, for up to a read of Launch Library 2 |
| Launch Library 2 never reports the launch at the file's T-zero, as with a `net` left a minute or more away | Upcoming, the clock running past T-zero, and retired two days after it ("A generated mission that never ends") | A flown mission shown as Upcoming |
| After a liftoff was published, Launch Library 2's reads lapse or thin, the launch is no longer matched, or the countdown file changes, as USSF-317's did two hours after its liftoff | The published liftoff is kept (`liftoffKeptFromPublished`) and the mission goes on to Ended by the rule from its T-zero | None beyond a notice |
| After Active, the interpreter gives another T-zero | The published T-zero is kept, with the notice | A T-zero corrected after liftoff is not shown |
| A hold or scrub while Launch Library 2's time is in use | Upcoming, the clock running for 10 minutes past `net`, then live timing unavailable | A wrong clock, for those 10 minutes |
| A recycle: T-zero cleared and the launch goes ahead, Launch Library 2 then reporting it | Upcoming, live timing unavailable, `launchReportedAgainstAScrub` | Unavailable for a mission in flight |
| The generation job stops, or refuses the mission | Composed from the older record, with an alert | Events from an older detail |

### Run over the exported tables

`scripts/compose-status.ts` makes each record with `generateUpcoming` at one present, as the generation job would have kept it then, and runs the interpreter and the composer at the presents asked for. It resolves sightings as `interpret-countdown-export` does, fetches nothing and writes nothing:

```sh
pnpm --filter @open-launch-tracker/convex compose-status -- \
  --tables <folder> [--details <folder>] [--generated-at <instant>] \
  [--present <instant>]... [--around-t-zero] [--launch-library-2-read-at-present] [--full]
```

`--around-t-zero` adds, for each mission, 30 seconds before the record's T-zero, 30 seconds after it and a day after it. `--launch-library-2-read-at-present` is a what-if, and the output says so: it takes the matched launch's query as having answered again at each present, with the same answer; the sightings are never moved.

What a run over an export with three generated Upcoming missions, each a few days from its T-zero and with only Launch Library 2's time, shows:

- **At the export's present,** each is Upcoming on Launch Library 2's time (`launch-library-2`), to the minute.
- **At later presents,** 30 seconds before T-zero, 30 seconds after and a day after, both sources are too old (`read-too-old`), as the export's last reads were days before, so each stays Upcoming with no timing source (`none`).
- **With the what-if,** 30 seconds before T-zero is Upcoming on Launch Library 2's time; 30 seconds after is Upcoming on it too, the clock running (`launch-library-2-liftoff-unconfirmed`); and a day after is Upcoming with live timing unavailable, since "Go for Launch" with `net` a day past is not a timing source. The library alone, from each record's T-zero, would give Active at 30 seconds after and Ended a day after.
- Every file names `trajectories-1-….json` at revision 1, with the events and no trajectory, both vehicles without one; nothing is refused and nothing alerted.

### Open questions

- **The match freezes when the generation job stops considering a mission.** The interpreter is given the launch the job's latest run matched, and once the countdown file's own T-zero has come, unpaused, the job no longer considers the mission (`liftedOff`): a launch not matched by then is never matched, and Launch Library 2 never bears on that mission.
- **After a mission has been published as Active, if the timing is lost or T-zero changes,** the last file stands, its liftoff kept. The alternatives are going back to Upcoming with live timing unavailable, or a way for the status file to say an Active mission has no live timing.
- **A scrub the project infers of the current attempt, while Launch Library 2 still gives its time,** gives live timing unavailable; the alternative is Launch Library 2's time as the interpreter gives it.
- **Whether an inferred scrub is published as an outcome** is among the open choices in live-mode.md; until then the composer publishes none.

## The scheduled publisher

The scheduled publisher publishes each mission's files by itself, on the cadence of [live-mode.md](../../docs/spec/live-mode.md), "Publishing cadence": the hand-written missions of `data/missions/`, and every Upcoming mission the generation job keeps a record of, with its status file from the status composer. **Nothing publishes by itself unless `PUBLISHER_SCHEDULED` is exactly `on`**, and every setting of the R2 client is set ("Writing published files to R2", "Settings"); off is the default in code. Which deployment runs it is in "Deployments". With it off, its cron job runs every 30 minutes and returns at once, reading nothing.

### Its functions

| Function | What it does |
|---|---|
| `publisherSchedule:tick` (`{}`) | The cron's run, every 30 minutes (`convex/crons.ts`): the stall watch; then, unless a link of the chain is running, the chain started when a mission is in its live window, or scheduled for a window that opens before the next run, and one pass over the missions due a check outside their windows. Returns what it did |
| `publisherSchedule:link` (`{}`) | One link of the chain; scheduled by `endLink`, `tick` and `resume`, never by hand |
| `publisherSchedule:resume` (`{"after": ...}`) | Scheduled by each link for the moment its lease runs out: when that link died, starts the chain again if it is still needed |
| `publisherSchedule:checkNow` (`{"missionId": ...}`) | Checks one mission now, under the lease; `missionSettings:change` schedules it while the schedule is on, at once and at an `end` still to come |
| `publisherSchedule:status` (`{}`) | The switch, the link running, the fence's end, and each mission's window, next check, last success, stall and what the composer last gave it |
| `publisherSchedule:record`, `startLink`, `endLink`, `inputsStamp` | What a link and the cron read and record |
| `publisherInputs:missionReads`, `sightingsFrom`, `newestSightings`, `tickProbe`, `rawAnswerBodies`, `keptReads`, `keepReads` | What a generated mission's status is composed from: the stores' reads, the countdown file's tries from a lower bound, and the mission's kept countdown reads |
| `publisherRecords:beginMission`, `finishMission` | A publish of one mission under a link's lease, as `begin` and `finish` are for one run by hand |

```sh
pnpm exec convex run publisherSchedule:status '{}'
pnpm exec convex run publisherSchedule:tick '{}'
```

`publisher:publishNow` publishes a generated mission too, given its SpaceX link: the record the generation job keeps, with the composer's status, every change written, as inside a live window. While a link holds the lease it answers `busy`, "the scheduled publisher holds the lease", an ordinary outcome: the schedule publishes the mission itself.

The rules are pure, in `src/publisher/`: `schedule.ts` (the switch, the cadence, the windows, which missions are due, what is worth writing outside a window, the stall watch's damping, the pruning), `schedule-values.ts` (what is stored), `countdown-reads.ts` (the kept countdown reads) and `composer-alerts.ts` (what the composer's answer tells the maintainer).

### Which missions, and from what

- **The hand-written missions,** from `data/missions/`, as `publishNow` publishes them: their status from their records and the table of mission settings.
- **Every mission the generation job's newest run generated,** joining the schedule at the next cron run, from `generationRecords:record`: the trajectory file and the mission file built by the library from the record (`fromGeneratedRecord` and `publishMission`), the status file the composer's (`composeStatus`), checked against every status file that may be in the bucket. Its mission file says `"reviewed": false`, which the library sets from the record's `generated` marker, and its page says it has not been reviewed. A mission stays in the schedule after the job stops considering it, as after liftoff, until it is no longer refreshed: Ended, or still Upcoming two days after its T-zero (`upcomingTooLong`, below); it leaves the schedule's document when it has had no publish succeed for 30 days (`pruned`), as such a mission, or one SpaceX no longer lists, which the composer refuses.
- **Hand-written records take precedence:** a link that `data/missions/` has a record for is published from that record, and never from a generated one.
- **Never a history mission:** the history records are published by hand only, and the schedule never reads their table ("History records"). Their entries are in the mission list it writes, as every mission's is.
- **The mission list** names every mission whose status file is in the bucket, generated or hand-written, from each one's stored entry.

### The cadence

live-mode.md: "Inside a live window, publish the status file on any change and at least every 5 seconds. Outside live windows, publish on change only. An outcome falling due is a change, so an Ended mission's status file is still published until every outcome its record holds is due."

**A mission's live window,** for the schedule, runs from an hour before the T-zero of what was last built to its last planned event, with a minute's grace after it (`liveWindow`, `WINDOW_GRACE_MS`), so that the flip to Ended there is published by the chain. For a generated mission the T-zero is the composed status file's, the interpreter's; where that gives none, the record's.

**Inside a live window: the chain.** A link is an action that takes the publisher's lease, then at each tick, every 5 seconds, composes the status of each mission in its window against the present and writes every file whose bytes changed; after 7 minutes it hands the lease to the next link, which it schedules with `runAfter(0)` in the same transaction (`endLink`), so that no other publish comes between. A link that ended by an error, or lasted under 30 seconds, hands on no sooner than 10 seconds later (`handOver`), so that one failing at once cannot loop hot, and three such ends in a row raise an alert. The chain ends when no window is open and no late commit is guarded. A link keeps each mission's inputs between ticks: at each tick it reads one small query (`tickProbe`), the switch, the countdown file's new tries, usually none, and, for each generated mission the tick publishes, whether its matched Launch Library 2 launch changed since the link's copy of it was read, usually not; at a new try, the countdown file's own entry and state (`countdownReads`); every 5 minutes the rest of the stores' reads (`missionReads`), and at the tick after the matched launch changed; every 10 minutes the record and the settings entry; and every 2 minutes it records what it found, which runs the stall watch. After a clean write of the status file or the mission list it brings its copy of the store up to date by the same rules the store's mutations apply, rather than read it again. A hand-written mission in its window is built once, and built again only at the next instant its status file can change by time alone (`HandBuildCache`), not at every tick, as it takes 1.4 to 2.1 seconds for Flight 15. So a tick that finds nothing new reads almost nothing, writes nothing and calls one function.

**What "at least every 5 seconds" asks, read by the project:** the status file is composed at least every 5 seconds and written whenever its bytes changed; an unchanged status file is not written again. It holds no time of writing ("No time of writing" in the flight-model README), so rewriting the same bytes would tell a page nothing, and would cost a PUT and a purge of each copy, 12 a minute. Inside a window the file changes at least every minute anyway, as each read of the countdown file changes when its source last answered.

**Outside live windows: the cron, every 30 minutes.** It reads the schedule's one document and a stamp of the generated missions' inputs (`inputsStamp`: the countdown file's newest read and its raw answer, Launch Library 2's stored versions, and the generation job's newest run), and checks each mission due (`checkDue`):

- **a hand-written mission** at the next instant its status file can change by time alone, its T-zero, an event's planned instant, a hand correction's end, the end of a reported time's span, at which an outcome dated by it falls due, or its end by the lifecycle rule or the settings entry, and every 12 hours at the latest, to catch a push (`handWrittenNextCheck`); and at once after a change of its settings (`checkNow`);
- **a generated mission** when its inputs' stamp changed: at most every 6 hours while its window is more than a day away, or past, or not known; at most every 2 hours within the day before it; at every cron run once it opens within 3 hours; and every 12 hours in full, to catch a push of the library. A window already past is not taken as near;
- the chain started at once when a window is open, or scheduled for an opening before the next run.

**A cheap check.** A generated mission whose inputs changed while the generation job has made no run since its last full publish, or only runs that left its record and its match as they were, is checked from the timing's inputs alone, its stores' reads and its kept countdown reads, through the interpreter (`cheapCheck` in `convex/publisherSchedule.ts`). When the timing is what it was (`timingDigest`), nothing beyond the sources' times can differ, so nothing is built, composed or written. A run since its last full publish costs the cheap check one read of the job's row, to compare the record's SHA-256.

**Outside a window, a change beyond the sources' times.** A generated mission's status file that differs from the one in the bucket only in when its sources last answered is not written outside its live window (`differsBeyondSources`); the sources are brought up to date with its next other change, or when the window opens. That is the project's reading of "publish on change only": a mission page shows its sources' state only inside a live window (live-mode.md, "Source state"), and writing every such change would write each generated mission's status file at each read of the countdown file, 144 times a day.

**An outcome falling due, and the flip to Ended.** Each is a change of the status file's bytes, so it is written by the next tick inside a window, by the chain's grace minute at the window's end, and outside a window at a hand-written mission's next check, which falls at each instant the status can change, or at a generated Active mission's one-off check at Ended ("After liftoff", below). A generated record holds no outcomes, so a generated mission's status file is last written at its flip to Ended: from then on it is never composed again (`ended`), and its Ended state is never written again unchanged. The composer refuses Active after Ended (`ended-is-not-refreshed`).

**After liftoff: when Launch Library 2's status, `net` or window changes, and at Ended.** Two one-off checks, `publisherSchedule:checkNow`, and no new cron job:

- **On Launch Library 2's word.** When the Launch Library 2 job stores a launch whose status, `net` or window changed, as from "Go for Launch" to "Launch in Flight", `storeLaunches` reads the schedule's one document and schedules a check, 10 seconds on (after `finishStore`), of each generated mission not Ended whose last full check matched that launch (`lastTiming.launchId`), while `PUBLISHER_SCHEDULED` is `on`. So a liftoff reported after the mission's window closed reaches the page at the next read of Launch Library 2, not 12 hours later, and so does a `net` or window corrected after the status changed, which the liftoff rule reads too. Inside a window the chain reads it itself, at the next tick ("Inside a window, at the next tick", below); the check finds the chain's lease and tries again when it runs out, as before. A `net` that slips before launch adds one check a slip, a few function calls and reads of under a megabyte; a `net` changed after liftoff does not move a published T-zero, which the composer keeps.
- **At Ended.** A generated mission the composer gives as Active comes with the instant the rule makes it Ended (`endsAtMs`), kept as its `nextCheckAt`; the publish that first gives that instant schedules a check then, a second after it (`ifNotEnded`), which passes over a mission already Ended, as the chain's own grace minute usually leaves it. A cheap check is never taken at that instant, as its `nextCheckAt` has come.
- **Busy.** A check that finds a link of the chain holding the lease leaves the mission due, as before, and tries again when that lease runs out, at most 10 times (`CHECK_NOW_RETRIES`), so that a change read in the last minutes of a window, which the chain may close before reading, is not left to the cron's every 6 hours.
- **The timing digest** of a cheap check now says whether a liftoff is reported, so a report beside the same countdown timing is not passed over as unchanged.

**Inside a window, at the next tick.** `tickProbe` is also given, for each generated mission the tick publishes whose inputs the link keeps, its matched launch and when the link's copy of that launch's document was last changed (`launchChangedAt`, which `missionReads` returns), and it looks at the index range of later changes (`by_launch_id_and_changed_at` on `launchLibrary2Launches`), empty while none came. A launch that changed makes the mission's reads due at that tick, so a stored "Launch in Flight" is composed at the next tick, within 5 seconds, and with it the record's Ended instant. Without it a link's copy of the stores' reads can be 5 minutes old at liftoff: on NROL-136, on 2026-11-22, Launch Library 2 stored "Launch in Flight" at 12:28:29 UTC, the Ended instant was 12:31:30, and Active would never have been published. The link looks at each tick, rather than the store marking the mission for it to look up, as a mark would be a write in the store's transaction of the publisher's own document and still need a read at each tick to be seen. `test/nrol136-replay.test.ts` replays NROL-136 through the real chain on a simulated clock: Upcoming until 12:28:29, Active at 12:28:31, Ended at 12:31:31; with the probe's answer ignored, Upcoming until Ended at 12:32:06.

**A generated mission that never ends.** A mission whose launch Launch Library 2 never reports at its T-zero stays Upcoming past its liftoff and never reaches Ended, so it would be checked for good, each check a success that keeps it in the schedule, about 25 MB a month each, more with every launch. **The project's choice:** a generated mission still Upcoming two days after the T-zero of its window (`UPCOMING_PAST_T_ZERO_KEPT_MS`) is no longer refreshed (`retired`), with one `statusNotice` in the digest that says so and gives the command that publishes it by hand. Its files in the bucket stand, saying Upcoming. It is checked again, at most every 6 hours, only when the generation job's newest run generates it again, and then reads only its record: once the job has made it a new record, as for a later T-zero, it is published in full, and if its window has moved it is refreshed again, until two days after the new T-zero. While the job does not consider it, as after the liftoff its rules take, it costs nothing.

### The fence, instead of the 10-minute lease

Holding the publisher's lease for 10 minutes after any request that got no answer, so that a request committing late at R2 could not land over a newer write, would leave every mission `busy` meanwhile, which a 5-second cadence cannot stand. So:

- **The lease only keeps two publishes from writing at once.** A publish by hand holds it until it ends, at most 6 minutes (`PUBLISH_LEASE_MS`: requests until 5 minutes, and a minute for the last to end). A link holds it for 8.5 minutes (`LINK_LEASE_MS`), ticks for 7 and starts no request after 7.5, so its requests end before its lease does. A link that dies is taken over when its lease runs out, by the `resume` it scheduled for that moment, which raises an urgent `stalled` alert, damped with the stall watch's, when a mission is in its live window (`linkDied`): **a viewer meanwhile sees a status file up to about 8.5 minutes old**, and the replacement link's first success would otherwise hide the gap from the stall watch. `keptAfterUnconfirmedWrite` is no longer set.
- **A content whose request may still commit stays among those that may be in the bucket** (`maybe`), even after a later write to its path is confirmed, until `mayCommitUntil`: 10 minutes after the write began or after a request of it got no answer or a server error (`LATE_COMMIT_MS`, the bound the lease kept). While it does, the path is not "unchanged" (`writeDecision`), so every publish of the mission writes it again; and the chain runs until then (`guardedUntil`), so a late commit of older bytes is written over by the next tick, within 5 seconds, rather than waited out. Revisions and the cross-file check count it as published, as they count every content that may be in the bucket. A write whose every request was answered leaves no such content. Trajectory files are sent create-only, so a late commit can write nothing over them, and they set no guard.
- **A status file whose write is unsettled is sent again, alone,** before any newer one (`statusToResend`): `begun` by a publish that stopped, or `unconfirmed` after no answer, and not what R2 last took. Beginning a new status file each minute while R2 does not answer would add one content a minute to those that may have landed, and the path would reach `MAX_POSSIBLY_LANDED`, and stop, in 20 minutes; sending the same bytes again adds none. Once R2 takes them, the next publish, 5 seconds later in a window, writes the newer files. The cost is a status file up to one tick older than it could be after an outage.
- **What it does not exclude:** a late commit can stand for up to a tick, plus the status file's cache lifetime, before it is written over; and R2's pages give no limit to how long an abandoned request may take to commit, so 10 minutes is a starting value, as the lease's was. A compare-and-swap on R2's ETag (`If-Match`) would refuse a late commit outright; it was not built, as nothing here can check against R2 itself what R2 returns as an ETag or how it evaluates `If-Match` on a write.

`publishNow`'s report gives `guardedUntil` in place of `leaseKept`.

### What it reads, and the costs the reviews found

- **The countdown file's tries from a lower bound.** `spacexCountdownSightings` has an index on `triedAt` (`by_tried_at`), and a mission's tries are read from a day before its entry was first stored (`spacexCountdown.firstSeenAt`), not every try: a try before then holds no entry for the mission, and the interpreter passes over every read with none but the newest. The day covers a store that was late; one late by more than a day is the bound's one assumption. A mission with no entry stored gets its newest read alone. `statusComposer:compose` reads the same way. This is a lossless bound: it does not use "an hour before the earliest T-zero a mission has had", which would lose a T-zero given, moved away from and given again days apart, or a hold given more than an hour before its T-zero, both of which the interpreter's rules read.
- **The reads kept compact.** For each generated mission the publisher keeps the reads the interpreter takes, `read`s and `partlyRead`s that give the entry, with each entry once per chunk and the reads as short text, about 9 bytes each, in `publisherCountdownReads`, and folds in only the tries since, with each new raw answer's body read once; only a chunk that changed is written again. `src/publisher/countdown-reads.test.ts` checks, over 40 invented sequences reaching 8 of the rules' conclusions, that the interpreter concludes exactly the same from the kept reads as from every try. A read resolved once stays resolved, even if its body is later deleted from file storage, which `statusComposer:compose` would then read as not kept.
- **The trajectory file built once.** The composer takes an optional `built`, the record read and built at the revisions, and a link keeps it for the record and revisions (`BuildCache`), so that only the status file is made at each tick. A hand-written mission's files are kept by a link the same way, from the same data and settings entry, until the next instant its status can change (`HandBuildCache`): its T-zero, its events, its corrections' ends, its settings entry's end and the end of each reported time's span, so that an outcome dated by a reported time, as Roman's at 2026-08-30 11:58:00 UTC or Flight 15's at 2026-11-14 21:21:00 UTC, is written at its own instant.
- **The previous status, from every status file that may be in the bucket,** and revisions from the store: the publisher composes against each of them, and any refusal refuses the publish, as its cross-file check does.

### Clearing `listPending`

`listEntries` marks a mission's entry pending whenever it stores it, and only a finish clears it, once the publish found the mission list in the bucket as built ("No list write for an unchanged entry" under "The publisher"). So besides when a mission's alerts change, `publishOne` calls `finishMission` after a publish whose list was written or found unchanged in the bucket as built (`listLanded`); otherwise a mission it published would stay pending, and every later check of it would run `listEntries` again, though its entry had not changed. Its alerts are then as they were: what the publish found is what is open, so `afterPublish` raises and closes nothing. A check whose list was skipped calls nothing more, as its entry was not pending.

Within a link, a list found unchanged moved neither the link's copy of the list nor the list in the bucket, but the store has since changed: `listEntries` recorded the status file's settings change, `recordListed` the state the list gives each mission whose document did not record it, and `finishMission` cleared `listPending`. The link's copy, read before them, would fail the skip at every tick, as after a hand-run `clearPossiblyLanded`, which forgets every mission's state. So the link reads `beginMission` again at the next tick, once (about 5 KB for nrol97), and keeps no state the store does not hold. It does so by marking the list as never seen (`listSeen`), not by dropping its copy, since the fence (`fenced`) reads that copy, and a dropped copy would make a guarded link publish the mission once more.

Measured on 2026-11-21 on the local backend, with 211 missions listed, by `test/real-backend/schedule.real.ts`, each function's database I/O as the backend's log counts it: a scheduled check of nrol97 with its entry unchanged reads 14,638 bytes and writes 4,662, against 76,460 read, 61,925 of them in `listEntries`, with the entry left pending. The tests: that check, then a second that runs no `listEntries`; and a link's first tick of a mission left pending, its document recording another state than the list gives it, which finds the list unchanged, the ticks after it reading neither `beginMission` nor `listEntries`.

**A month,** worked from the measured check and the schedule's own counts ("Its cost on the free plan" below: about 516 link starts, 900 checks of generated missions and 240 of hand-written ones), an estimate: running `listEntries` for an unchanged entry at each of them would cost about 62 KB each at 211 missions, up to about 100 MB a month, growing with each mission listed. Clearing it costs `finishMission` at each list write that lands, about 2.6 KB, at 60 to 190 list writes a month under 0.5 MB.

### The watch and the alerts

- **A stall,** urgent: a mission inside its live window with no publish that succeeded (`published` or `unchanged`) for a minute (`STALL_LIMIT_MS`) raises a `stalled` alert with the publisher as its subject, emailed at once as the fetch jobs' stalls are. A link running watches its own missions, at each record, every 2 minutes, from what it has just done; the cron watches only while no link runs, and so does `record` called from outside the link running, as by `checkNow` or a pass that found the lease busy, as the last success it can see is up to two minutes old, and watching then would email stalls that are not real; and `resume` raises one for a link that died. **Damped** (`stallEmail`): at most 3 stall emails for each live window, so that stalls earlier in the day cannot leave one at launch unemailed; at least 15 minutes apart for the whole publisher; and at most 8 a UTC day, well under the day's 30 emails. Its limit: the day's 8 are shared by every window that day, so with several windows in one day, as with a scrub and a new attempt, stalls in the earlier ones can use them up, and a stall at a later launch that day is then counted, not emailed. One held back is counted, and the next one emailed says how many. Only an emailed stall has its end told, in the digest. A refusal of the composer inside a window is a stall too, as nothing is published.
- **A link that ends early,** by an error or within 30 seconds, three times in a row, not counting one that ended because no window was open, as a link scheduled for an opening that T-zero has since moved from: a `notWritten` alert, in the digest, with the last error and `(scheduled publisher)` as its `link`; the stall watch's alert follows if nothing is published meanwhile.
- **A refusal of the composer** keeps the files in the bucket standing and raises `publishRefused`, in the digest, once while it lasts, by a signature of its code alone, so that a refusal whose message names a new instant at every tick is told once. It closes, with a `recovered`, at the first clean publish.
- **The composer's `toAlert`,** each a `statusNotice` in the digest, once for each kind while it lasts, and closed when it goes. The noise rule ("Left to the composer" under "Live timing"): a Launch Library 2 status the rules do not recognize, as "To Be Confirmed" is for launches days ahead, is told only inside the mission's live window, once for each reason; outside, it is recorded and not alerted. The countdown file not recognized is told whenever it happens, once for each reason. **A liftoff taken from the countdown file and not shown** (`liftoffAssumedNotShown`) is held while Launch Library 2 may still report the launch: while no read of the matched launch's query has answered since T-zero, and T-zero is less than 40 minutes ago, its live cadence of 30 minutes, the planner's 5, and 5 more for a Launch Library 2 `net` a little before the countdown T-zero (`launchReportStillDue`, `LAUNCH_REPORT_DUE_MS` in `src/publisher/composer-alerts.ts`). It is told once a read since T-zero has left the mission Upcoming, or 40 minutes after T-zero with no read since, or at once with no launch matched. The project's choice. On a launch like NROL-136's it is not raised, as the read after T-zero reports the launch (`test/nrol136-replay.test.ts`). Held or told, the composer's account still gives it, and the schedule records it in `lastCompose.toAlert`. Each check records, for each mission, the outcome, the refusal's code, the kinds the composer told of and what was not recognized (`lastCompose` in `publisherSchedule:status`); the account itself is not kept.

### What is stored

| Table | What it holds |
|---|---|
| `publisherSchedule` | At most one document: each mission's window, next check, last check and success, inputs stamp, whether it is no longer refreshed (`ended`), what the composer last gave it, its stall and its last full timing (`lastTiming`); the link running and its heartbeat; the fence's end; the stall emails, today's and the last window's; and the links in a row that ended early (`shortEnds`) |
| `publisherCountdownReads` | Each generated mission's kept countdown reads, in chunks of at most 400 |
| `publisherLease` | As before, with `holder`, `hand` or `schedule`; `keptAfterUnconfirmedWrite` now optional |
| `publishedFiles` | As before; a content in `maybe` has `mayCommitUntil` |
| `publishedMissions` | As before; a condition may have a `key`, for the composer's notices |

### Its cost on the free plan

Estimates, not measurements. A month of 30 days with 12 to 19 live windows, the range SpaceX's recent pace gives, 15 expected, each 4 hours long, as USSF-317's is (from an hour before T-zero to the last planned event, three hours after), and a scrub adding a window; about 5 generated missions in the schedule at a time, 7 at most, each from about 10 days before its T-zero to at most 2 days after; the hand-written missions, all past; and the generation job's trigger making about 220 runs, at most about 390, by its own estimate ("On a schedule: the trigger"). Document sizes are estimated: a mission's reads of the stores 10 KB, the countdown file's part of them 2.5 KB, its generation row 25 KB, its kept reads 15 KB, the schedule's document 5 KB, a status write with what it reads and writes 11 KB.

**An hour inside a window:** about 1,090 function calls and 2.35 MB: 720 ticks of one query; about 66 status writes, 0.73 MB; 8.6 link starts, each reading about 100 KB (its lease and the schedule, the inputs stamp, the record, the stores, the kept reads and the stored state), 0.89 MB; the records every 2 minutes, 0.3 MB; the stores' reads, 0.27 MB; the record every 10 minutes, 0.15 MB.

| | Function calls | Database I/O | File storage read |
|---|---|---|---|
| Inside windows, expected: 15 of 4 hours, 60 hours | about 65,000 | about 0.14 GB | about 3 MB |
| Inside windows, at most: 19, and 3 scrubs, 88 hours | about 96,000 | about 0.21 GB | about 4 MB |
| Outside, expected: 1,440 cron runs, about 900 checks of generated missions, 240 of hand-written ones | about 17,000 | about 0.09 GB | about 9 MB |
| Outside, at most: about 1,140 checks, every try of the countdown file different from the one before | about 22,000 | about 0.12 GB | about 20 MB |
| **A month, expected** | **about 82,000, 8.2% of 1,000,000** | **about 0.23 GB** | **about 12 MB of 1 GB** |
| **A month, at most** | **about 118,000, 11.8%** | **about 0.33 GB** | **about 24 MB** |

The never-ending generated missions are bounded in these figures: each is refreshed at most two days past its T-zero ("A generated mission that never ends"); unbounded, each would add about 25 MB a month, and they would add up with every launch. Switched off, the cron alone: 1,440 calls a month, and nothing read. **Action compute:** the links run for the windows, 60 to 88 hours, about 3.8 to 5.5 GB-hours of the 20 at 64 MiB; passes and cron runs a few minutes more. **R2:** about 4,000 to 6,000 PUTs a month, of its million Class A operations. **Purges:** about one status write a minute in a window, 10 purge requests in five minutes with one site, under 1% of Cloudflare's 1,200.

**With the other jobs, database I/O passes the limit in the worst case.** The other jobs take, by their own figures, about 0.64 GB expected and 0.74 GB at most, with the fetch jobs' worst row, Flight 15's with the vehicle tracker on for every mission, before the tracker's own traffic, the Launch Library 2 stall watch and the generation job's trigger ("The free plan" under "The SpaceX fetch jobs"), and the Launch Library 2 job itself about 0.01 GB more. So with this publisher: **about 0.88 GB of the 1 GB a month expected, and about 1.08 GB with every figure at its most at once, over the limit.** For missions like Falcon 9's, whose fetches take about 0.32 GB rather than 0.43, about 0.77 GB expected and about 0.97 GB at most. The fetch jobs' figures are for 10 launches a month; at 19 they are somewhat more. The levers here, in order of what they would save at most: links longer than 7 minutes, if the 30 minutes Convex gives an action in its default runtime ("Running the flight model in Convex") hold on the cloud, which would save about 0.65 MB an hour in a window, 55 MB; the records every 4 minutes rather than 2, 13 MB; a generated mission's checks outside a window every 12 hours rather than 6, about 15 MB; and a chain that ticks less often than every 5 seconds in the hours after T-zero, which live-mode.md does not allow. The Convex dashboard's usage page is the measurement. Function calls come to at most about 0.48 million with every other job's worst figures, 48%.

**After liftoff, per launch:** about 3 checks on Launch Library 2's word ("Go for Launch" to "Launch in Flight" to "Launch Successful", and any earlier change), each about 10 function calls and 0.1 MB (the schedule's document read by the store, then a pass: the record, the stores, the kept reads, a status write), and the one-off at Ended, a query of 6 KB when the chain has already written Ended or a pass of 0.1 MB when not: about 40 to 60 calls and 0.3 to 0.5 MB a launch, 2 to 4 retries of about 25 KB each when a check meets the chain. A month of 15 launches: about 900 calls (0.09% of 1,000,000) and 5 to 8 MB; at most, 22 windows, about 1,300 calls and 11 MB. Against it, each flown mission reaches Ended and is no longer checked, rather than for two days past its T-zero, about 1.7 MB a launch, 25 MB a month. With the Launch Library 2 planner's wider read (about 4 MB a month, "Its cost on the free plan" under "The Launch Library 2 fetch job"), **database I/O falls by about 10 to 15 MB a month expected**, and in the worst case, every launch left without a final status, rises by at most about 25 MB (42 more stores each); function calls rise by about 1,000 to 4,500 a month, under 0.5%.

**The next-tick read, per live window:** no function call more, as the look rides on the tick's one query. Each tick adds one empty index range per generated mission in its window with a matched launch, which read 0 bytes on the local backend (measured on 2026-11-22 by `test/real-backend/schedule.real.ts`, the backend's `databaseIoReadBytes`), as no document lies in it; and each change of the matched launch while the chain runs adds one `missionReads`, with the probe reading the changed launch's document once: 637 and 3,852 bytes there with the test's small rows, about 2 KB and 10 KB with real ones (a stored launch of USSF-317's recording is 1 to 2 KB), a few times a window ("Go for Launch" to "Launch in Flight", a `net` corrected, a final status inside the window). Each such reread is one the 5-minute refresh would have made a little later, so it moves a read earlier rather than adding it. Estimated, with the launch's document changed at each of Launch Library 2's reads while the chain runs, 2 to 8 in a window of 4 hours: about 25 to 100 KB a window, **about 0.4 MB a month expected (15 windows) and at most about 2.2 MB (22)**, under 0.25% of the free 1 GB, against which the 5-minute refreshes it brings forward save about as much. The month's figures above stand: about 0.88 GB of database I/O expected, 0.77 GB for missions like Falcon 9's.

### Switching it on

1. Push the functions to the deployment. The push brings the cron job, which runs every 30 minutes and, with the switch off, reads nothing.
2. Set every setting of the R2 client ("Settings" under "Writing published files to R2").
3. `pnpm exec convex env set PUBLISHER_SCHEDULED on`. To stop it, `pnpm exec convex env remove PUBLISHER_SCHEDULED`: a link running stops at its next tick, and nothing publishes by itself after.
4. Watch `publisherSchedule:status`, `alerts:undelivered` and the dashboard's usage.

### Design choices

None of these comes from the spec; each is a default open to change.

| Decision | Default | The alternative |
|---|---|---|
| "At least every 5 seconds" | Composed every 5 seconds inside a window, written when its bytes changed | The same bytes written again every 5 seconds: 12 PUTs and purges a minute, telling a page nothing |
| Outside a window, a change of the sources' times only | Not written; brought up to date with the next other change, or when the window opens | Written each time: each generated mission at each read of the countdown file |
| The fence | A content that may still commit stays among those that may be in the bucket for 10 minutes, and its path is written again at each tick meanwhile | A compare-and-swap on R2's ETag (`If-Match`), not checked against R2; or the 10-minute lease |
| A link | 7 minutes of ticks, its inputs kept between them, its record read every 10 minutes and the stores every 5, the countdown file's part at each new try | One action per tick, which reads every input at every tick |
| A link that ends early | By an error, or within 30 seconds: the next no sooner than 10 seconds, and an alert after three in a row | At once, which a link failing at once would make a loop |
| A status file whose write is unsettled | Sent again, alone, before any newer one | Each new one begun, which fills the path in 20 minutes of no answer |
| A generated mission still Upcoming past its T-zero | No longer refreshed two days after it, with a notice | Refreshed for good |
| The countdown file's lower bound | A day before the entry was first stored, lossless | An hour before the earliest T-zero, which loses a T-zero given again days apart |
| The live window's end | A minute past the last planned event, so the flip to Ended is the chain's | The last planned event, the flip then left to a later check |
| Checks of a generated mission outside a window | On a change of its inputs, at most every 6 hours while its window is more than a day away or past, every 2 within the day before it, at every cron run within 3 hours of it; in full every 12; a run that left its record as it was, a cheap check | Every cron run, in full |
| The cron | Every 30 minutes; a window's opening scheduled to the minute | Every 15 minutes, about 20 MB a month more |
| A stall | Urgent after a minute without a success, watched by the link running, or by the cron while none runs; 3 emails a window, 15 minutes apart, 8 a day at most; and a link found dead in a window | Uncapped; or in the digest; or damped by the day alone, which a morning of stalls could use up before a launch |
| A Launch Library 2 status not recognized | Alerted only inside a live window | Always, at every upcoming mission |
| A mission left in the schedule | 30 days without a success | For good |
| Where a reported liftoff is remembered | In the status file already published, which the composer reads anyway | A field in the schedule's document, a schema change and a write |
| A launch's status, `net` or window change | A check of the generated missions matched to it, from the store | A longer window after T-zero, every 5 seconds for hours |
| At Ended | A one-off check at the instant, a second after it | The cron's next run, up to 30 minutes late, or 6 hours past a window |
| A check that finds the chain busy | Tried again when the lease runs out, 10 times at most | Left to the cron |

### Open questions

- **A mission whose launch Launch Library 2 never reports at its T-zero** stays Upcoming past liftoff, and so its window closes with it Upcoming ("A generated mission that never ends"); the publisher publishes what the composer gives.
- **Trajectories for generated missions.** A generated Falcon 9 record has a trajectory only where an overlay or rules 1 to 3 give it planned ends; otherwise its trajectory file carries events and no trajectory.
- The rest of "Open questions" under "The status composer".

### Known limits

- **A link that dies** leaves a viewer a status file up to about 8.5 minutes old, until its lease runs out and `resume` takes over, with an urgent alert.
- **A hand-written mission in its window** is built again only at the instants its status can change by time alone; each reported time's end is taken at both of the format's precisions, as the library does not export its own, so one of the two is a check that finds nothing new.
- **The worst case passes the free plan's database I/O** with every job at its most at once ("Its cost on the free plan").
- **A late commit can stand for up to a tick**, plus the status file's cache lifetime, before it is written over, and the 10 minutes it is guarded for is a starting value.
- **A push of the library** reaches a generated mission at its next full check outside a window, within 12 hours, and a hand-written one within 12 hours; run `publishNow` by hand to publish one at once. A push of the data folder is the same for a hand-written mission.
- **A refusal is a stall** inside a window, so a composer refusing for a reason with no exit, as `liftoff-no-longer-shown`, is emailed as a stall, then damped, beside its digest alert.
- **The cost figures are estimates;** the dashboard's usage after switching on is the measurement.
- **The tests run on the local backend and the in-memory stand-in.** `test/real-backend/schedule.real.ts` publishes a generated mission outside its window, then its window opening, its status written at each change every 5 seconds, a new T-zero, and the window closing, on the real clock and the real scheduler, against the stand-in for R2 and Cloudflare; and a chain that stops when switched off. `test/publisher-schedule.test.ts`, on the in-memory stand-in for Convex, shows that a cron run while a link runs raises no stall, that a link found dead raises one, damped, and that a link that throws hands on after the floor, with an alert after three. Runs against R2, Cloudflare and a cloud deployment are the deployments' own.

## History records

Milestone 5 asks that every SpaceX mission from 2025-07-18 be available as a replay, with the note that it has not been reviewed ([milestones.md](../../docs/spec/milestones.md), row 5). The history runner, on the machine that runs the generator (the site's README, "Generating past missions"), makes a generated record of each past mission; this section is how those records reach the published files: a command run by hand imports them into a table of their own, and a second command, run by hand, publishes each once, as Ended. No cron, no scheduled function and no pass of the scheduled publisher reads the table, or checks, republishes or rewrites a history mission.

### The design

The history runner makes the records on the machine that runs the generator; a command imports them into a Convex table that no scheduled job reads, and the publisher publishes each one once, as Ended. That costs about 20 to 45 MB of database I/O and about 800 R2 writes once, and about nothing after. The project's choices in it:

- **The import is a Node script calling one internal mutation, a few records at a time** (`scripts/import-history.ts`, `historyRecords:importRecords`), not `convex import`: an import must refuse records, compare each with the one stored and replace a changed one, which `convex import --append` cannot do, and a mutation does it in one transaction per batch. Each batch's arguments are at most 96,000 bytes as JSON, under Linux's 128 KiB for one command-line argument and far under Convex's limits for a function's arguments; a record larger than that goes alone. The largest record of 2026-11-21 is 74 KB.
- **Two tables, not one:** the record's text in `historyRecords`, and a small document per mission in `historyMissions`, so that an import compares and a publish chooses without reading any record's text, about 20 KB each.
- **Which file:** a record is stored with its file within the output folder, such as `missions/crew11.json`, and the SHA-256 of the run's `report.json`, which names the run, not the folder's path on the machine.
- **The import checks the folder before sending anything:** `report.json` written by the runner, and the records in `missions/` exactly those the report lists as published. It refuses, record by record, one with no generator's history marker (`generated.fromHistory: true`), one not of the mission its file is named after, one larger than 512 KiB, and one of a mission `data/missions/` has a hand-written record of or the generation job keeps a record of (`generatedMissions` with a record), as those are published by their own paths. The publish checks the last two again, as a later push or run may have added either.
- **The status is a hand-written mission's,** never the status composer's: the library's lifecycle rule from the record's own T-zero, with the settings table's entry where it has one. `missionSettings:change` refuses a mission `data/missions/` has no record of, so today none has one.
- **Only Ended is published.** A history mission is published to stay as it is, since nothing publishes it again by itself, so a build that is not Ended at the instant of publishing is refused, and the mission is left refused until it is imported changed or published with `retryRefused`.
- **Never in a live window:** a batch reads the scheduled publisher's state (`publisherSchedule:status`, one document of about 5 KB) and starts nothing while it runs a link, or from 30 minutes before a window opens until it closes. The schedule reads nothing of the history records in return.
- **A refused mission is not tried again by itself,** so that one record the library refuses does not hold up every batch; any other outcome but published or unchanged, such as `notWritten` or `failed`, leaves it due for the next batch.
- **Its second stage's target orbit is corrected from its own payloads' measured orbit** where the CelesTrak job keeps one for its link, pad and T-zero, as for a generated mission; a measured orbit that arrives later is not published until the mission is published again.

### Its functions

| Function | What it does |
|---|---|
| `historyRecords:importRecords` (`{"records": [...], "reportSha256": ...}`) | Called by the import command, never by hand: stores each record that is new, replaces one whose text changed, changes nothing for one whose text is the one stored, and refuses the rest, as above; returns what became of each |
| `historyRecords:publish` (`{"batch": ..., "retryRefused": ...}`) | Publishes up to `batch` history missions (at most 50), in order of id, one at a time, each under the publisher's lease with `publishNow`'s routine: those due, never published or whose record changed since; with `retryRefused`, the refused too. Nothing is tried while the scheduled publisher runs a link, or from 30 minutes before a live window it knows of opens until the window closes, as each publish holds the publisher's lease, which the links need (`busy`). Returns `outcome` (`done`, `off`, `busy`, or `timeUp` when no publish starts 4 minutes after the batch began), each mission's report (outcome, reason, lifecycle state, revisions, the files written, requests), and `remaining`, how many missions are due, published and refused |
| `historyRecords:status` | Every history mission's state, without any record's text, and the counts |
| `historyRecords:record`, `due`, `recordPublish` | What a publish reads and records |
| `publisher:publishNow` (`{"missionId": ...}`) | Takes a history mission too, from the table, after the data folder and the generation job, and records its publish on the mission's document as `publish` does; its report's `record` says `history` |

`publisher:dryRun` does not take a history mission: it makes only a mission of `data/missions/`. `missionSettings:change` refuses one, as above. Neither `publisherSchedule:checkNow` nor any other function of the scheduled publisher publishes one.

### The commands

On the machine that runs the generator, from the repository's root, with the runner's output folder (`open-launch-tracker-history/` in the system's temporary folder unless the runner was given another):

```sh
pnpm --filter @open-launch-tracker/convex import-history -- <the runner's output folder>
```

The folder may be absolute or relative to the folder pnpm is run in, which pnpm gives the script as `INIT_CWD`. It runs `pnpm exec convex run historyRecords:importRecords` from `packages/convex`, so on the deployment the Convex CLI chooses there. It prints a line for each record imported, replaced or refused, with why, one for each mission the table holds that the folder does not, and then the counts. It exits 0 once every batch was sent, whatever was refused; 1 for a wrong option; 2 for a folder it cannot read as the runner's, sending nothing; and 3 when a batch failed midway, after printing what the batches before it gave and how many were sent. Each batch is one transaction, so the one that failed stored all its records or none; running the command again changes no row already imported.

Then, from `packages/convex`, as many times as `remaining.due` is above 0:

```sh
pnpm exec convex run historyRecords:publish '{"batch": 20}'
pnpm exec convex run historyRecords:status '{}'
```

A batch of 50 took about 3 seconds on the local backend; against R2 each publish waits on 4 writes and their purges, so a batch of 20 keeps well inside an action's 10 minutes, and a batch that would not stops at 4 minutes, with `timeUp`, and is run again.

### What is stored

| Table | What it holds |
|---|---|
| `historyRecords` | One document per mission: `text`, the record exactly as the runner wrote it, its `sha256`, `importedAt`, `file`, and `reportSha256`. Written only by `importRecords`; read only by `record` |
| `historyMissions` | One document per mission, about 240 bytes: the `sha256` of the record stored, its `state` (`due`, `published` or `refused`), the latest publish that ended published or unchanged (`published`, with the record's SHA-256 it published) and the latest tried (`lastTry`, with its reason). An import of other text makes it `due`, or `published` again where that text is the one last published |

A history mission's published files, and its entry in the mission list, are the publisher's like any other mission's ("What is stored" under "The publisher").

### Never scheduled

The scheduled publisher finds the missions it checks from the data folder and from the generation job's newest run (`inputsStamp`, `missionSet`), and keeps them in its own document; a history mission is in neither, and nothing adds one. `test/real-backend/history.real.ts` proves it on the local backend: after two invented history missions are published, the cron's pass publishes the six hand-written missions and no other, no function of `historyRecords` runs, nothing of either mission is sent, and their documents are as they were. Its tests: the import's refusals, re-import and replace; the publish, Ended, once only, a changed record published again and an unchanged one skipped; the publish answering `busy` while a live window the schedule knows of is open, and publishing 31 minutes before one opens; a mission not Ended refused, skipped by the next batch, and published with `retryRefused` once it is Ended; and the schedule's pass.

### Its cost

**Measured** on 2026-11-21 on Convex's local backend, with backend binary `precompiled-2026-10-10-72ce13c`, by a one-off measurement not kept in the repository, over the runner's output of 2026-11-21 on the saved inputs (202 records, 4.2 MB: 194 Falcon 9 missions drawn as far as staging, and 8 with their events alone), each function's database I/O as the backend's log counts it (`databaseIoReadBytes` and `databaseIoWriteBytes`, which equal `databaseReadBytes` and `databaseWriteBytes` there), in runs whose figures agreed byte for byte, but for the scheduled publisher's state, read once a batch since the last:

| | Read | Written | |
|---|---|---|---|
| The import: 202 records in 52 batches | 0 | 4,034,362 | 199 imported; nrol97, roman and sl-10-42 refused, as `data/missions/` has their records |
| The same folder again | 47,822 | 0 | 199 unchanged |
| One publish, the first | 91,261 | 13,887 | 4 PUTs and 8 purge requests; the record's text 29 KB of the read, the scheduled publisher's state 1.5 KB |
| All 199 publishes | 24,795,994 | 7,067,530 | **About 31.9 MB**, every one published, all Ended; 796 PUTs and 1,592 purge requests with one site |
| **The whole one-time cost** | | | **About 35.9 MB of database I/O and 796 R2 writes** |
| The scheduled publisher's pass after | 1,466 | 0 | Nothing due: no history document read |

Each publish costs more than the one before, as the mission list it writes lists one more mission: the list's own document, which `beginWrite` and `recordWrite` read and write, and the entries `listEntries` reads. In the first batch of 50, those took 1.9 MB of the 3.2 MB read; the records' text 1.0 MB.

**The recurring cost.** No history document is read after the publish, but every history mission has an entry in the mission list. Since the list's own row lists no mission ("The mission list's own row" under "The publisher") and the scheduled publisher clears `listPending` ("Clearing `listPending`" under "The scheduled publisher"), a scheduled check of an unchanged hand-written mission, measured on 2026-11-21 on the local backend with 211 missions listed (205 invented Ended entries and the six hand-written missions, `test/real-backend/schedule.real.ts`), reads 14,638 bytes and writes 4,662, exactly what it reads and writes with the six alone; `listEntries` does not run. So the history adds nothing to a scheduled check of an unchanged mission; what it still adds is about 375 bytes a mission, with each entry's rocket, launch site and reviewed, to each list write that a changed entry makes ("A month" under "The mission list's entries").

**A one-time publish now reads less** than measured above, since the list's own row lists no mission: each publish's list write reads about 3 KB of the list's own document rather than up to about 72 KB, so 199 publishes would read roughly 7 MB less of it, at about 25 MB rather than 31.9 MB, an estimate from that section's measurement at 210 missions.

### What the history publish holds

The runner makes a record for each mission with a saved detail, and refuses Transporter-15, Transporter-16 and Transporter-17, for faults in SpaceX's own timelines, held back ([milestones.md](../../docs/spec/milestones.md), row 5), and any mission not yet flown when the inputs were saved. The import refuses the missions `data/missions/` has records for. So 199 missions are published from history, every one Ended and with the note that it has not been reviewed. Every Falcon 9 among them is drawn as far as stage separation on an estimated heading; the other six, Viasat-3 F3 on Falcon Heavy and Starship's Flights 10 to 14, are events only.

### Known limits

- **A changed record is published only by hand.** A new run of the runner reaches the bucket only when it is imported and published again.
- **Nothing removes a history mission.** A record the runner no longer writes stays in the table, and its files stay published; the import names it ("kept, not in this folder").
- **A mission later given a hand-written record** is published from it by `publishNow` or the schedule, at the same paths, with its revisions counted on from what the history publish left; its history record is refused if a history publish takes it again.

## The sources file

The publisher's one file for the whole site besides the mission list: `v1/sources.json`, when each source last answered, for the site's status page ([site.md](../../docs/spec/site.md), "Pages": "Status: the state of every data source"), between launches as well as in a live window. Without it, a source's last answer reaches a browser only inside a mission's status file (`sourcesLastAnswered`, "The status composer"), and so only for the sources of that mission, near its launch. Its format is the flight-model library's ([its README](../flight-model/README.md), "The sources file").

**Why a file of its own.** With one tiny file holding every source's state, rewritten only when a state changes, the status page always works, at a small cost of the Convex allowance ("Its cost on the free plan", below).

**It is off unless switched on.** Nothing here runs unless `SOURCES_FILE_PUBLISHING` is exactly `on` ("Deployments"). Unset, every fetch job's note returns before it reads anything (`noteSource` in `convex/sourcesNotes.ts`), no write is ever asked for, and the two tables stay empty.

### Its functions

| Function | What it does |
|---|---|
| `sourcesFile:write` (`{}`) | One write, scheduled by a note 5 minutes after it (`GATHER_MS`), or by a write to be tried again 1, 2, 5 and then 10 minutes after it (`RETRY_DELAYS_MS`): reads the records (`take`), seeds them from the fetch jobs' stores the first time (`seedRecords`), makes the file with the library's `serializeSourcesFile`, and writes it with the R2 client's `publishFile`, which purges every copy of its address, the one with no `Origin` and each site's in `SITE_ORIGINS` ("The purge" under "Writing published files to R2"), only when its bytes differ from the last R2 took; then records what it did (`finish`). Returns `{outcome, summary}`: `written`, `unchanged`, `writtenNotPurged`, `writeUnconfirmed`, `notWritten`, `purged`, `notPurged`, `off`, `refused` or `nothing` |
| `sourcesFile:status` (`{}`) | Run by hand: whether it is on, the key, each source's record, whether seeded, the write asked for, the last content written and the last write's outcome. It changes nothing |
| `sourcesFile:take`, `seedRecords`, `finish` | A write's steps: the records, read with nothing written; the seed, once; what the write did |
| `sourcesFile:noteNothingToAsk` (`{"source": ...}`) | For a job whose gate is in an action, as Horizons' is: notes that it ran and found nothing to ask |

```sh
pnpm exec convex run sourcesFile:status '{}'
```

The rules are pure, in `src/sources-file/`: `rules.ts` (the switch, the path, how long a note waits, which answers are noted, how a note changes a record) and `stored-values.ts` (the validators).

### Its settings

| Variable | Value |
|---|---|
| `SOURCES_FILE_PUBLISHING` | `on` switches the sources file on: the fetch jobs note their sources, and the file is written. Unset, or any other value, means off, as for the other switches. |
| The R2 client's eight | As for the publisher ("Settings" under "Writing published files to R2"). With any missing, a write answers `off` and writes nothing, and asks for no other |

### What each source's record says, and who notes it

Each fetch job notes its source in the mutation that records its try, so a note costs no function call:

| Source | Noted by | `lastAnswered` | Besides |
|---|---|---|---|
| `spacex-countdown`, `spacex-mission-list`, `spacex-vehicle-tracker` | `spacexRecords:recordAttempt` and `finishStore` | The file's `storedFetchedAt`, as in a status file | `shapeChanged` from the try's outcome |
| `spacex-mission-detail` | The same, for each mission's detail | The latest `storedFetchedAt` of any mission's detail | `shapeChanged` from the newest try of any mission's |
| `launch-library-2` | `launchLibrary2Records:recordAttempt` and `finishStore` | The latest `storedFetchedAt` of its two queries | `shapeChanged` from the newest try of either |
| `celestrak` | `celestrakRecords:recordAnswer`, and `beforeFetch` when no launch is due | The last answer that read, with element sets, or CelesTrak's 404, "No GP data found" (`celesTrakAnswered`): that is CelesTrak answering that a launch has no element sets, so the status page does not call it late for the 12 hours to the next run; the 404 still stops the source, as its policy asks, and the runs then note nothing until the stop is cleared | `lastNothingToAsk`: each run that found no launch due, twice a day |
| `jpl-horizons` | `horizonsRecords:finishRun`, and the job's action when Roman is not Active | The last run whose answers were read (`unchanged`, `changed`, `notStored`), at its last 200 | `lastNothingToAsk`: each run while Roman is not Active, once a day |

`shapeChanged` is set by a try whose answer changed shape (`shapeChanged`), cleared by one that read, and left as it was by any other, such as a timeout. A try that changes nothing in its source's record writes nothing. A run stopped, refused by its gate or with fetching off notes nothing: only a run that asked, or found nothing to ask, counts as a read not missed.

**Answers faster than every 5 minutes are noted once in each 5** (`worthNoting`, `NOTE_STEP_MS`): an answer is noted where its `storedFetchedAt` is in a later 5-minute step of the clock than the one before it in the same state. Only the countdown file inside a live window, read every minute, and the vehicle tracker come so fast; every other source's answers are at least 5 minutes apart and each is noted. The status page judges each source on its cadence between live windows, 10 minutes for the countdown file, so a time up to 5 minutes behind changes none of its states; a note not made reads nothing, so it costs nothing (measured, below).

**The seed.** The first write on a deployment reads what the stores already say, once (`seedRecords`): the countdown file's, the mission list's and the vehicle tracker's states, every mission's detail state, both Launch Library 2 queries' states, CelesTrak's launches and Horizons' missions. So a source that answers rarely, Launch Library 2 twice a day or CelesTrak about every two days, is not shown as not read yet until its next answer. On a deployment's tables that is a few dozen documents, about 50 KB once, an estimate from their sizes, not measured.

### When it is written

- **A note that changes a record asks for a write 5 minutes later** (`GATHER_MS`), unless one is asked for already and its time has not come, so that what the sources say in those 5 minutes goes out in one write. The countdown file is read every 10 minutes between live windows, and SpaceX's mission details hourly for each mission, at minutes of their own; days simulated from those cadences, with 5 missions' details at minutes of their own, give about 6.5 writes an hour between live windows (6.0 with none, 7.3 with 10), and inside a live window, where the countdown file is noted every 5 minutes, 12. A note during a write asks for the next.
- **Only when its content changes.** A write makes the file from the records as they then are, and puts it in the bucket only when its bytes differ from the last ones R2 took, by the first 16 hexadecimal digits of their SHA-256; the file holds no time of writing, so the same state is the same bytes. A write that finds them the same makes no request.
- **The publisher's path.** `publishFile`, as for every published file: a PUT to R2, then a purge of every copy of its address, the one with no `Origin` and each site's, so that a status page on a site's origin reads the new copy at its next read.
- **Retries, and the alert.** A write R2 gave no answer to, or answered with a server error or a 408, and a purge a copy of which got no answer, a server error or a 408, are tried again, whole, 1, 2, 5 and then 10 minutes after each failure in a row (`retryDelayMs`, `failureRetryable`): four more tries over 18 minutes. A 4xx other than 408, from R2 or from the purge API, as a revoked token gets, is not tried again at all, since the same request would get the same answer, and is alerted at once; a 429, a rate limit, counts as such a refusal too, so it is neither retried nor left unalerted; nor is a write with a setting missing. A write that throws, rather than returning a failure, as on a fault in the store or in this code, is recorded as a failure that may pass (`write` catches it into `finish`), so it counts, is tried again and is alerted like the others, and is then thrown on so that it shows in the deployment's logs; if even that cannot be recorded, nothing is retried by itself, and the next note's write tries once, so a run of throws stays within the notes' 12 writes an hour. Once a run of failures is not tried again, after the fifth in a row or at the first that is not worth it, the maintainer is alerted once, through the alerts' own path, in the publisher's name with `sources.json` as its subject (`notWritten`, or `notPurged` for a written file whose purge was not taken), in the hourly digest as the publisher's alerts are, since nothing on a mission page depends on it. The alert's own message is short, what failed and how often, and the digest adds what was done and the commands, `sourcesFile:status` and `sourcesFile:write`, in lines of its own, as it does for the other sources. Meanwhile a source's next note asks for a write as usual, which is tried once and not retried, until a write succeeds; that closes the run with a `recovered`. `sourcesFile:status` gives `failuresInARow` and `alerted`.

**The cache lifetime: `max-age=30`** (`SOURCES_FILE_MAX_AGE_S`, `cacheControlFor("sourcesFile")`). The status page reads the file every minute. With half that as its lifetime, a browser's own copy has always run out by the page's next read, so every read asks the cache, whose copy the purge cleared at the last write; and every viewer between two reads shares one copy at the edge, which goes to R2 at most twice a minute at each of Cloudflare's data centers while the page is open somewhere. A minute, the mission list's, would let a browser serve its own copy at the next read, a write a minute late; the status file's 2 and 3 seconds would send every read to R2 for a file that changes about every 10 minutes. So the status page learns of a write at most a little over a minute after it, and of an answer at most about 6½ minutes after it: the 5 minutes of gathering, its own minute and the half minute of the copy. Its judgment allows for that (packages/site/README.md, "The status page").

### What is stored

| Table | One document per | Holds |
|---|---|---|
| `sourceRecords` | Source that has been noted, seven at most | Its id, `lastAnsweredMs`, `lastNothingToAskMs` and `shapeChanged`, each where it has one: about 150 bytes |
| `sourcesFileState` | Deployment: one | Whether seeded, when the write asked for is due, the first 16 digits of the SHA-256 of the last content R2 took and when, whether its purge is owed, and the last write's outcome and when: about 200 bytes |

Each is kept small on purpose, and apart: a note reads and writes its source's record alone, and reads the state; only a note that asks for a write writes the state. One document for every source, about 730 bytes, would be read twice and written at every note: about 2.2 KB a note and 4.4 KB a write, about 4% of the month's database I/O.

### Its cost on the free plan

**Measured** on 2026-11-21 on Convex's local backend, with backend binary `precompiled-2026-10-10-72ce13c`, by a one-off test on the local backend, not kept: the countdown file read from a stand-in for SpaceX with the switch off and on, and the writes it asked for to a stand-in for R2 and Cloudflare's purge API, each function's database I/O as the backend's log counts it (`databaseIoReadBytes`, `databaseIoWriteBytes`), with every source recorded and the state as large as it gets:

| | Read | Written | |
|---|---|---|---|
| `recordAttempt` of an unchanged countdown file, switched off | 2,254 | 1,567 | A note switched off reads nothing |
| The same, switched on, its answer noted, a write already asked for | 2,778 | 1,773 | **The note: 524 read, 206 written, 730 bytes** |
| The same, its answer in the same 5-minute step | 2,254 | 1,567 | No note: nothing more |
| A write: `take` | 1,073 | 0 | The state and the seven records |
| A write: `finish` | 460 | 230 | |
| **A write in all** | **1,533** | **230** | **1,763 bytes**, the same whether the bytes were new or unchanged |
| The note that asks for the write, besides its own | about 450 | about 230 | The state patched, about 0.65 KB, worked from the state's size |

The file itself: 600 bytes with every key of the seven sources, 127 with the countdown file's alone.

**Worked from those figures,** for a month of 30 days as "Its cost on the free plan" under "The scheduled publisher" counts it: 15 live windows of 4 hours, 60 hours, and 5 missions' details hourly between them; the fetch jobs' reads as "The free plan" under "The SpaceX fetch jobs" gives them for missions like Falcon 9's (5,400 countdown reads, 2,464 detail reads, 720 of the mission list); Launch Library 2's about 360 answers; CelesTrak's 60 runs and 13 answers, and Horizons' 30 runs.

| | A month, expected | At most |
|---|---|---|
| Notes | About 8,330: the countdown file's 3,960 between live windows and 720 inside them (one in five of its 3,600 there), 2,464 details, 720 mission lists, 360 Launch Library 2 answers, 103 of CelesTrak and Horizons | About 14,640, the fetch jobs' worst row, Flight 15's: windows of 22.5 hours, 4,834 details, and the vehicle tracker on for every mission, 13,530 answers noted one in five |
| Writes | About 5,000: 6.5 an hour for 660 hours, 12 an hour for 60 | At most 12 an hour, whatever the sources do, 8,640; about 6,400 in Flight 15's row |
| **Database I/O** | 8,330 × 0.73 KB + 5,000 × (1.76 + 0.65) KB: **about 18 MB a month, 1.8% of the 1 GB** | 14,640 × 0.73 KB + 6,400 × 2.41 KB: **about 26 MB, 2.6%**; with 8,640 writes about 31.5 MB, 3.2%, a bound no month reaches |
| Function calls | 3 a write (the scheduled action, `take`, `finish`): about 15,000, 1.5% of 1,000,000; the notes none, as they are in the jobs' own mutations; Horizons' note while Roman is not Active one a day, none today | About 19,000, 1.9%; 26,000 at the bound |
| **A failing month** | | With R2 or the purge API failing all month, as with a revoked purge token: no more writes than a working month, as a write that fails is retried at most four times in a run, and not at all once the run has failed five times or for a 4xx; the notes still ask for writes, at most 12 an hour. So at most 8,640 attempts, each a PUT and 2 purge requests (17,280), 3 function calls (about 26,000, 2.6%) and about 2.4 KB of database I/O with its note (about 31.5 MB, 3.2%, the same bound as above), and one alert for the whole run of failures. |
| R2 | At most one PUT a write, a Class A operation: about 5,000 of the 1,000,000 a month free; and the edge's reads, Class B, at most twice a minute at each data center where the page is open | At most 8,640 PUTs |
| Purges | 2 requests a write with one site: about 10,000 a month, at most 2 in 5 minutes, under 0.2% of Cloudflare's 1,200 | |
| Action compute | About a second a write, at 64 MiB: about 0.09 GB-hours of the 20 | About 0.15 |
| Storage | Eight documents, under 2 KB; one file of at most about 600 bytes in the bucket | |

**Against the shared free plan:** the other jobs are expected at about 0.77 to 0.88 GB a month, 0.97 to 1.08 GB at worst ("Its cost on the free plan" under "The scheduled publisher"), so this adds about 0.018 GB expected and 0.026 GB at most. **The expected month is under 2% of the 1 GB; the worst is over it.** The levers: a longer gathering, 10 minutes, which bounds the writes at 6 an hour, 4,320 a month, and the month at about 16 MB expected and 21 MB at most, but leaves the status page calling the countdown file late only once it has missed two reads; and the vehicle tracker, off on every deployment, whose answers are most of the worst row's notes.

Not measured: the seed's reads on a real deployment's tables, estimated above; the scheduler's own writes, which the log does not show under these functions; and anything on a cloud deployment, whose usage page is the measurement once it is on.

### Switching it on

1. The site with the status page deployed, so that the file has a reader; until it is written the page says the state of the sources is not published yet.
2. The functions pushed to the deployment: they run nothing new while the switch is off.
3. `pnpm exec convex env set SOURCES_FILE_PUBLISHING on`. The first answer of any source after that asks for the first write, 5 minutes later, which seeds the records; check `sourcesFile:status` and the file at `PUBLISHED_FILES_ORIGIN` followed by `/v1/sources.json`, such as `https://data.openlaunchtracker.org/v1/sources.json`.
4. To stop: `pnpm exec convex env remove SOURCES_FILE_PUBLISHING`. The file in the bucket stands as last written, and the status page ages its times on, so a source not noted since will read late, then not answering.

### Design choices

| Decision | Default | The alternative |
|---|---|---|
| Gathering | A note waits 5 minutes for others before its write | A write at each answer, about twice as many writes; or 10 minutes, about 4,300 at most, and a page that calls the countdown file late only after two missed reads |
| Answers faster than every 5 minutes | Noted once in each 5 | Each noted, about 3,000 notes a month more, 2 MB, for times the status page does not judge by |
| The cache lifetime | `max-age=30`, half the page's read | A minute, the mission list's, which can make the page a minute later still |
| Seeding | From the stores, once, at the first write | None, so that a source shows as not read yet until its next answer |
| A failing write | Tried again 1, 2, 5 and 10 minutes after, never after a 4xx; then alerted once, in the digest | Retried every minute for as long as it fails; or alerted at once, urgently |
| What `lastAnswered` is | The time a status file gives, an answer that read and was stored or was the same as the one stored | The last request, whatever it got |
| A job that asks only when something is due | Judged from the later of its last answer and the last run that found nothing to ask | Judged from its last answer alone, which calls CelesTrak not answering most days |
| A changed shape | Shown, from the newest try that gave content | Not shown, which data-sources.md asks for |

### Known limits

- **No lease.** Two writes overlap only if one is asked for in the second or so a write takes; if they do, an older file can land after a newer one, and stays until the next write, at most about 10 minutes later while the countdown file is read.
- **A late commit,** a write R2 kept after giving no answer, can likewise put an older file over a newer one until the next write; the fence the publisher keeps for a status file is not kept here, since the file is rewritten every few minutes anyway.
- **A source the job does not read on this deployment,** as the vehicle tracker on every deployment today, has no record, and the page says it is not read yet; one that was read and then switched off keeps its last record, and the page then calls it not answering.
- **SpaceX's mission details** are one source, the newest of any mission's: a mission whose detail stopped answering while others answer is not seen here.

### Its tests

`test/sources-file.test.ts`, on the in-memory stand-in: switched off, a note reads and writes nothing; switched on, the notes of five minutes gathered into one write, seeded from the stores, a shape change shown, and a second write of the same bytes making no request; and a write R2 answers 503 tried again 1, 2, 5 and 10 minutes later and then alerted once, closed by the next write that succeeds, and a purge refused with a 403 not tried again and alerted at once. `src/sources-file/` and the library's `sources-file.test.ts` hold the rules and the format. The cost measurement was a one-off test, not kept; its figures are in "Its cost on the free plan", above.

## Running the flight model in Convex

Before the publisher and the generation job were designed, a bundling spike ran `publishMission` and `assembleMissionRecord` inside Convex, on the local backend, comparing published files by the first 16 hexadecimal digits of their SHA-256. No spike code is kept; its findings are below, and what still holds of them is checked by `publisher.real.ts` and the dry run ("The dry run" under "The publisher").

### What it found

**The data folder: JSON imports work.** The CLI's bundler (esbuild) follows a relative import such as `import eventNames from "../../../data/event-names.json"` out of this package and inlines the file, with no warning. With the publisher, the generation job and their data, the default runtime's bundle is about 2.3 MB, code and source maps, of which the data is about 0.6 MB and the flight model about 0.26 MB. Convex's limit on code size is 230 MB a deployment, sources and external packages together ([Limits](https://docs.convex.dev/production/state/limits), "Code size"; [Bundling](https://docs.convex.dev/functions/bundling), "Code size limits"), so the whole is about 1% of it. The parsed data costs a little memory too: about one array of the headroom measured under "Memory" below. Copying the data into Convex's tables or file storage with a command would take it out of the code, but adds a step that can leave the stored data and the code out of step; it was not tried.

**Time.** `publishMission`, from the stored record to the three files' text, in an internal action, warm, on the local backend: about 1.7 to 2.1 s for Starship Flight 15, 0.8 s for `sl-10-42`, 0.6 s for Roman and 0.07 s for NROL-97, much the same in a Node action; on a cloud deployment builds take roughly twice as long ("The dry run" under "The publisher"). Convex's limits are 1 second of user code for a query or mutation and, for an action, 30 minutes in the default runtime by Limits but 10 minutes by the [Actions](https://docs.convex.dev/functions/actions) page, so 10 minutes is the safe figure. The 1-second limit is enforced locally: as a query Flight 15 times out, and as a mutation every mission but NROL-97 does.

**Memory.** The default runtime's limit is 64 MiB, a Node action's 512 MiB ([Actions](https://docs.convex.dev/functions/actions); [Limits](https://docs.convex.dev/production/state/limits)). The runtime offers no memory reading, so headroom is measured with a ballast: an action holds N arrays of 131,072 numbers, then does its work, and N is raised until it runs out of memory. About 85 fit with nothing else done; publishing the largest mission takes about 6 of them, about 7% of the measured headroom. The backend's function log reports the limit, not usage, for every action.

**Bytes: the runtime's `Math` differs.** Before the flight model had its own math, 10 of the 12 files came out the same in the default runtime as in Node; Flight 15's trajectory file differed in two numbers of the ship's, each by one in the last place written (0.1 m), and so did its status file, which names that trajectory file's address. The cause was the runtime's `Math`: `Math.cos`, `Math.sin`, `Math.tanh` and others differ by one bit between Convex's isolate and Node, in 9 of 10 functions hashed at 60,000 arguments each, all but `Math.hypot`. With the flight model's own elementary functions ("Its decisions", below) all twelve files are identical in the default runtime, in a Node action and in Node outside Convex; their digests are in the [flight model's README](../flight-model/README.md), "Same bytes in every runtime".

**The publishing time.** `publishMission` takes the instant of publishing as `publishedAtMs`, an argument, and reads no environment variable; nothing in the library reads `SOURCE_DATE_EPOCH`, which the site's build turns into the argument. The publisher passes `Date.now()` from its action, which in an action is the real clock, and a test passes a fixed instant the same way.

**`assembleMissionRecord`** runs in both runtimes from a saved mission detail read by `readMissionDetail`, with the mission list's fields and a T-zero supplied, through `generateEvents` and `publishMission`, giving the same record in both, in a few milliseconds.

### Its decisions

- **Convex's published bytes match Node's.** Accepting the difference would mean that tests here could never confirm Convex's exact files; that an unscheduled runtime update could raise a revision and mark a trajectory upgraded with no better data, against product.md's "when better data arrives"; and, since it is not known whether every cloud machine agrees, that revisions could flip. So the flight model stopped using the runtime's sine, cosine and similar functions and uses its own, built only from arithmetic every runtime does identically. Only Flight 15's trajectory file changed, in three numbers, and the other eleven files kept their bytes (the [flight model's README](../flight-model/README.md), "Same bytes in every runtime", and "What moved" there).
- **The settings that keep a mission Active or end it live in Convex's database,** changed by a command with no deploy, with its own record of who decided what ("The table of mission settings").

### What the publisher takes from it

- **Runtime: the default runtime, in an internal action.** It runs every mission in the data folder with most of its measured headroom free and without cold starts. A Node action runs them at the same speed, but has cold starts and a 5 MiB limit on its arguments, cannot share a file with the queries and mutations the publisher needs, and, if action compute is metered as memory times time, as its unit, the GB-hour, suggests (see "The free plan"), counts its 512 MiB against the free plan's 20 GB-hours, eight times a default action's 64 MiB. Not in a query or mutation, whose 1 second Flight 15 exceeds: compute in the action, then store with a mutation.
- **Data: JSON imports,** from a module in `src/` that imports each file by name; `convex/tsconfig.json` needs `resolveJsonModule`, since Convex type-checks before every push. A new mission record or vehicle profile then needs its import line. The data reaches Convex only with a push of the functions, so a changed `settings.json` would take effect only after a push; so the publisher reads the settings from a table, and `settings.json`, still imported, no longer decides what Convex publishes.
- **Bytes.** With the flight model's own math, the same inputs give the same bytes in every runtime, so a runtime change, such as a Convex upgrade of its V8, changes no trajectory, and "No write when the bytes are unchanged" and the content digest hold across runtimes. A test in Node can check exactly what Convex will publish: `publisher.real.ts` makes the twelve files with `publisher:dryRun` on the local backend and checks them against a copy of the table the site's `published-bytes.test.ts` pins.
- **Compute per publish.** Each call of `publishMission` builds every trajectory again, about 2 s for Flight 15, so the scheduled publisher keeps a mission's build across the ticks of a link (`BuildCache`, `HandBuildCache`) rather than build on every status write.

### What the local backend cannot tell

- **The bytes in the cloud** are settled by the dry run on a cloud deployment ("The dry run" under "The publisher"); which machines served it is not shown. Had any differed, comparing each file with the last publish would flap revisions.
- **Memory accounting.** How the cloud counts memory against its 64 MiB limit is not known, as the dry run carries no ballast; a run with the ballast for Flight 15 would settle it.
- **Node actions.** The local backend runs them in one long-lived Node process, with no cold start and no 512 MiB limit enforced. Their cold start, limit and bytes in the cloud are not known.
- **Code size and compute.** The 230 MB limit is checked on a cloud push; the free plan's GB-hours are metered only in the cloud.

## Run it locally without an account

From this folder:

```sh
pnpm dev
```

This runs `convex dev` with `CONVEX_AGENT_MODE=anonymous`, which starts a local Convex backend on `http://127.0.0.1:3210`, pushes the functions to it, regenerates `convex/_generated/` and keeps doing so as files change. Stop it with Ctrl-C.

- The setting makes the CLI use the local deployment without asking, even if you are logged in to Convex on this machine, so it never offers your cloud projects.
- The CLI labels this setting as beta. If a Convex release changes it and `pnpm dev` asks a question or offers cloud projects, stop with Ctrl-C rather than choose a cloud option, and open an issue.
- The first run downloads the backend binary. The backend's data lives in `.convex/` (or in `~/.convex/` for a deployment an older CLI created), and the CLI saves the local deployment's name and address in `.env.local`. Both are ignored by Git.

With `pnpm dev` running, call a function from another terminal:

```sh
pnpm exec convex run missionClock:seconds '{"instantMs": 1794610218500, "tZeroMs": 1794610056000}'
```

which prints `162.5`: 2 minutes 42.5 seconds after Starship Flight 15's T-zero.

A local deployment fetches nothing until `SPACEX_FETCHING` is `on` (see "Settings" above). To try the jobs locally, point `SPACEX_BASE_URL` at a server on `127.0.0.1` that serves the files in [data/snapshots/spacex/starship-flight-15](../../data/snapshots/spacex/starship-flight-15) at SpaceX's paths, never at SpaceX from a local deployment. While fetching is on, the cron job keeps fetching for as long as `pnpm dev` runs; remove `SPACEX_FETCHING` when done. `http` is accepted only for such a loopback address.

### Run the tests against a local backend

From this folder:

```sh
pnpm test:real-backend
```

This runs `test/real-backend/sequences.real.ts`, the handler sequences through the real functions on Convex's local backend, `test/real-backend/publisher.real.ts`, the publisher's, `test/real-backend/generation.real.ts`, the generation job's, `test/real-backend/horizons.real.ts`, the Horizons job's, about 40 s of it on the real clock, and `test/real-backend/schedule.real.ts`, the scheduled publisher's on the real clock, about a minute of it (`-t "the scheduled publisher"`), in about two and a half minutes. `pnpm test:real-backend -t "the publisher"` runs the publisher's alone, in about ten seconds, and `-t "the generation job"` the generation job's, in under a second of tests. It is not part of `pnpm test` or `pnpm check`, as it needs the backend binary and takes that long. It needs no account and leaves nothing behind:

- **The backend.** It runs the backend binary the Convex CLI downloaded on a first `pnpm dev` (above), the newest under `~/.cache/convex/binaries/`, or the one `CONVEX_LOCAL_BACKEND_BINARY` names. It never downloads one: with none, it stops and says so. The binary is run directly rather than through `convex dev`, which would ask `version.convex.dev` for the latest version and start the backend with Convex's crash reporting and usage beacon. Here the backend listens on `127.0.0.1` only, on free ports, with `--disable-beacon`, its control plane set to a refused loopback port, and its data in a fresh temporary folder that is deleted when the run ends, as the backend is stopped.
- **The push.** The CLI pushes with `--url` and `--admin-key`, so it selects no cloud deployment, with `CI` set, which turns off its crash reporting, and its version and provisioning hosts set to a refused loopback port. `HOME`, for the backend and the CLI, is a scratch folder, so this machine's own Convex login is never read. It pushes a copy of `convex/` without `crons.ts`, so no cron job runs a planner or watchdog the tests did not start.
- **The stand-ins.** SpaceX, Launch Library 2 and Resend are servers on `127.0.0.1` in the test, which answer from a script and record every request; any request without a script fails the test, and so does any request to Launch Library 2, whose fetching stays off. `SPACEX_FETCHING` is `on` only on this backend, with `SPACEX_BASE_URL` pointed at the stand-in. The base addresses are set before anything else, and the test refuses any base address that is not a loopback one.
- **Isolation.** Before each test the scheduled jobs due within 5 seconds are left to finish, any others are cancelled, and the tables are emptied. File storage is not emptied. The five planner and watchdog cases each check that the log holds every round's completed runs, so that an empty list of retries means there were none.

**What it runs.** The handler sequences: a fetch that fails, then is blocked, then recovers once the stop is cleared; a shape change; the source stopped and cleared by hand, after which the planner's jobs run on Convex's scheduler; an alert email created, sent to the stand-in for Resend by the scheduler and recorded as sent; and a stall, which the watchdog raises with no planner run and closes after one, waiting the minutes for real. The planner and the watchdog fired together, 100 times in each of five cases, the watchdog sent 0 to 8 ms after the planner, with every run's retries read from the backend's function log, where a retried attempt shows `occInfo`. And the stand-in's other sequences that need no injected failure: answers recorded out of order, two overlapping jobs storing content, partly read files stored again, soft blocks, and `SPACEX_SCHEDULED_FILES`; plus a mission list of 1,300 entries, 7.4 MB, near its 8 MiB limit, and a vehicle tracker file with data. And, in `publisher.real.ts`, the publisher against one stand-in for R2 and Cloudflare's purge API that keeps a bucket and honors `If-None-Match: *`: a first publish of NROL-97, its order, its purges, and a second that writes nothing; a publish stopped at each of its fourteen steps with `stopAfter` and repaired by the next, once the lease is made to run out, each time leaving the same four files in the bucket as a clean publish; a write R2 does not answer, sent again, with a create-only write that had landed read as written; a purge Cloudflare does not take, retried and owed to the next publish; a file R2 refuses, which ends the sequence; a mission list with too many writes that may have landed, cleared by hand with `clearPossiblyLanded` only once the lease has run out, and the content found there purged; a publish whose write got no answer, which leaves its lease to run out, so the next is `busy` until then and then writes that file again; an object this publisher never wrote at a trajectory file's key, refused on two publishes in a row; a publish whose lease was taken over, whose `recordWrite` and `finish` are then refused; Roman kept Active through the table, seeded from `settings.json`, published with the status file `published-bytes.test.ts` pins, after a publish refused while the table was not seeded, and then ended by `missionSettings:change` and published Ended, with only its status file and the mission list written; a status file R2 keeps with no answer, made with an end, after which the command, back to keep-active, says a publish is needed because that file may have landed, and, once a publish is confirmed, that none is; a mission list R2 refused outright while the status file went out Ended, for which the command says a publish is needed, and which, once the mission is back to Active and the list unchanged, settles with no publish needed; a 503 after a first try with no answer, and a 503 as the only answer, each leaving the bytes perhaps in the bucket and the lease to run out, with a trajectory file R2 kept behind a 503 then read as written; the twelve files made in the default runtime, held to the digests `packages/site/published-bytes.test.ts` pins in Node; and a dry run that writes nothing. `R2_ENDPOINT` and `CLOUDFLARE_API_BASE_URL` point at the stand-in, and the test refuses an `R2_ENDPOINT` that is not a loopback address, so no test writes to Cloudflare. And, in `generation.real.ts`, the generation job over hand-made rows put in the fetch jobs' tables, the one detail sl-10-42's committed snapshot under invented links: a run that keeps a generated mission, one without a detail, one left to its hand-written record and one refused, with an unmapped wording and a launch naming a link on no mission each alerted, a dry run that builds the generated record's files and writes nothing, and a second run that keeps the same record and raises neither alert again; a mission list read only partly, whose run holds the matches of the run before it, which read it in full, and alerts nothing of the matching; a mission whose countdown T-zero has come and one SpaceX no longer lists, each stamped with why, and the record's query giving the runs and times; a paused countdown T-zero five minutes past and Launch Library 2's `net` an hour past, each keeping its mission in the run; and a run given a present, which keeps nothing. It requests nothing.

**What the local backend showed,** first on 2026-11-16, with backend binary `precompiled-2026-10-10-72ce13c` and the `convex` package 1.49.0. Sampling the backend's connections with `lsof` during a run found only loopback ones. What differed from the in-memory stand-in, and what did not:

| | Local backend | In-memory stand-in |
|---|---|---|
| Outcomes, stored records and alerts | The same in every sequence. A read after a block and three failures raises a `recovered` for each, as the stand-in does | |
| Argument validators | Every call passed them | Not checked |
| Size and write limits | The 7.4 MB mission list was stored in batches and read back whole, and its raw answer kept as one file. No limit was reached | Not checked |
| Concurrency | Mutations run at once, and one that read what another wrote is retried. Observed, and checked by no test: the planner retried by a job's `recordAttempt` recording a try at the same moment, and once a run giving up after Convex's own retries (see "Known limits"); and, in a trial outside the suite, ten planner runs fired together retried on `spacexPlanner`. Nothing was lost in any case | One after another |
| A patch that changes nothing | No write: a transaction that writes nothing is never retried. So a watchdog run that changes nothing was never retried, even when the planner wrote files' states it read | `conflicts` counts every patch as a write, so it finds more conflicts than Convex has |
| Planner and watchdog | No retry with fetching off, with fetching on and the planner not planning, or planning and scheduling nothing. With the planner scheduling a read each round: the watchdog never retried while it changed nothing; when each round it closed a stall, retried 54 to 63 times in 100 rounds in each of ten runs, on `spacexFileStates`, an observed figure, as the test asserts only at least one, by the planner or a job (see "Known limits") | The first two cases checked; the third and fourth not |
| Scheduling | The scheduler runs a job when it falls due, so a planner run's jobs reached the stand-in at once | Kept until the test runs them |
| Time | The machine's clock: the stall test waits about a minute and a half | A fake clock |

Not run on the local backend, and still on the stand-in only: the sequences in which a job dies part-way through a store, a try cannot be recorded, or the email state cannot be written, as a real backend fails a mutation only if the code is changed to.

## Regenerate `convex/_generated/`

`pnpm dev` regenerates it on every change. To regenerate it once, after a local deployment has been set up as above, run the following. It starts the local backend for a moment if `pnpm dev` is not running.

```sh
pnpm codegen
```

Commit the result with the change that caused it. `pnpm check` type-checks against the committed copy and needs neither a backend nor the network. It proves only that the code type-checks against that copy, not that the copy is current: a new function missing from it is not an error until something references it.

## Deployments

The Convex project has two cloud deployments: the development deployment, which is staging, and the production deployment. Both run the same functions; what runs on each is set by its environment variables:

| Setting | The production deployment | The development deployment |
|---|---|---|
| `SPACEX_FETCHING` | `on`, with `SPACEX_SCHEDULED_FILES` set to `countdown,missionList,missionDetail`: the vehicle tracker is not scheduled | Unset. `SPACEX_SCHEDULED_FILES` stays set, to the same value, inert while `SPACEX_FETCHING` is unset |
| `LAUNCH_LIBRARY_2_FETCHING`, `CELESTRAK_FETCHING`, `HORIZONS_FETCHING` | `on` | unset |
| `GENERATION_SCHEDULED`, `PUBLISHER_SCHEDULED` | `on` | unset |
| `SOURCES_FILE_PUBLISHING` | `on` | Never set |
| The R2 client's eight ("Settings" under "Writing published files to R2") | The production bucket, with `PUBLISHED_FILES_ORIGIN` `https://data.openlaunchtracker.org` and `SITE_ORIGINS` naming the production site and staging | The staging bucket, with `PUBLISHED_FILES_ORIGIN` `https://staging-data.openlaunchtracker.org` and `SITE_ORIGINS` `https://staging.openlaunchtracker.org` |
| The alert emails' three, and `ALERT_EMAIL_ENVIRONMENT` ("Email to the maintainer") | Set, with `production` | Set, with `staging` |

So the development deployment fetches, generates and publishes nothing by itself, and the staging site reads the production deployment's published files ([the site's README](../site/README.md)). Each deployment's table of mission settings is seeded ("The seed, by hand" under "The table of mission settings").

**Pushing the functions.** From this folder, with the deployment's deploy key, once `pnpm check` passes: for the development deployment, `pnpm exec convex dev --once`. The CLI type-checks with `convex/tsconfig.json`, pushes the functions and the schema, and builds any new index. A push whose schema rejects a stored document is refused by Convex, and a refused push changes no data, so a change that makes a field required, or narrows one, is checked against the deployment's tables first. A push brings the cron jobs of `convex/crons.ts`, each of which, with its switch unset, returns at once. A production deploy needs the maintainer's explicit approval.

A scoped deploy key can set a variable but not read one: `convex env set` succeeds with it, and `convex env get` is refused.

Secrets live only in Convex's environment settings, entered by the maintainer, and never in `.env.local`, code or the repository; see "Secrets" in [operations.md](../../docs/spec/operations.md).
