# Data sources

All fetching happens in our scheduled jobs. Viewers' browsers never call a source directly.

## Rules for every source

- One job per source, fetching no more often than the source allows, and storing what it fetches.
- Send an honest User-Agent that names the project, and its address once the project has one.
- Stop on a block, a rate-limit response or a request to stop, and alert the maintainer. Launch Library 2 stops only on the third rate-limit response in a row (below).
- When a response changes shape, keep the last good data, alert the maintainer, and show the change on the status page.
- Every source is credited on the credits page.

## SpaceX website files

Public, unauthenticated, undocumented JSON that spacex.com itself loads. SpaceX publishes no website terms of use and its robots file disallows nothing. Treat these files as liable to change without notice.

| File | Address | Gives us |
|---|---|---|
| Mission list | `https://content.spacex.com/api/spacex-website/launches-page-tiles` | `link`, `title`, `vehicle`, `launchSite`, `launchDate`, `launchTime`, `missionStatus`, `correlationId`, `returnSite` |
| Mission detail | `https://content.spacex.com/api/spacex-website/missions/{link}` | `preLaunchTimeline.timelineEntries` and `postLaunchTimeline.timelineEntries` (`id`, `time`, `description`), `webcasts[]`, and `vehicleTrackerEnabled`, which appears to say whether SpaceX has the vehicle tracker switched on for that mission; the tracker file carries no mission identifier |
| Countdown | `https://content.spacex.com/cms-assets/future_missions.json` | Keyed by `correlationId`: `TZeroLaunchDate.Seconds`, `TZeroPaused`, `TZeroStale`, `PrimaryLaunchWindow` |
| Vehicle tracker | `https://content.spacex.com/cms-assets/starship_tracker_public.json` | When SpaceX switches it on: per ship, a `current` sample with latitude, longitude, altitude and speed, and a `trajectory` of positions 60 seconds apart without speed. Otherwise an empty object, `{}` |

- Timelines are planned times, not what happened. Timeline times are hours, minutes and seconds, written in more than one form; a pre-launch time is the time before T-zero, whether or not it is signed.
- `missionStatus` lags: Flight 15's still read "upcoming" about 23 hours after liftoff. Take liftoff from the countdown file.
- The countdown file carries no `cache-control` header, and bodies are sent uncompressed when no `Accept-Encoding` is sent.
- The mission list holds every mission SpaceX lists, several hundred entries. One `link` ends with a space, and one, `globalstarfm15`, appears on two entries. A `link` is kept exactly as given and encoded when it is put in an address, and does not identify a single entry.
- Event descriptions are free text with many spellings of the same event. The flight model maps them to canonical events; see [flight-model.md](flight-model.md).
- Read the countdown file on the same cadence spacex.com itself uses: every 10 minutes, every minute inside the last hour before T-zero, and every second in the last 3 seconds. After T-zero, read it every minute until the live window closes.
- How this file behaves through a hold and a scrub has not been observed; see [live-mode.md](live-mode.md).
- When the vehicle tracker has data, its `current` sample's position is Tracked. What the `trajectory` samples represent is not yet known: the only copy with data seen is an Internet Archive capture from `sxcontent9668.azureedge.us`, taken after a ship had come down, and its `trajectory` samples include altitudes thousands of kilometers below the surface.

Through Starship Flight 15's return, its deorbit burn, entry and catch, the four files gave the plan and T-zero and nothing about what happened after liftoff, so outcomes must come from another source.

## Launch Library 2

The Space Devs' launch database. Used as the fallback for T-zero, as the source of a past mission's events where SpaceX's mission detail has no timeline at all, and as a source for outcomes: scrubs, lost vehicles, and whether each landing succeeded. A landing it gives as attempted and successful, at the planned place, is a vehicle as planned, and one successful somewhere other than planned is not as planned; one attempted and not successful is lost, or not as planned when it also reports the vehicle intact elsewhere. For past missions this is automatic in the generator, against the planned end points a mission record gives, or, for a generated booster with none, against the planned return SpaceX's mission list `returnSite` gives: a landing zone, named by the mission detail or, for SLC-4E, the one in its area; a droneship; for "Expended", a splashdown at sea where the timeline gives the booster a landing burn, and no landing where it gives neither a landing burn nor a landing. Whatever the rule cannot settle is reported, not guessed. "Droneship" names no ship, so for a planned return a landing on any droneship is at the planned place, and for a splashdown any area of ocean is; a planned end point on a droneship, given by hand, is still reported for a person to judge. A planned return is not a planned end point: no trajectory is built to it, and an outcome judged against it, as planned among them, stays in the record for people only and is not published. The rules are in [data/README.md](../../data/README.md). The case of a vehicle reported intact elsewhere is not read, since the landing fields cannot say a vehicle is intact; an attempted landing that was not successful is given as lost, and a successful one somewhere other than planned as not as planned; both stay in the record for people only and are not published, since either is published only with a hand correction. Outcomes while a mission is Active or after it are entered by hand in the mission record, with one exception: a landing attempted and not successful, or the status "Launch Failure", draws the vehicle only as far as staging, automatically (live-mode.md, "Holds, scrubs and failures"). Successful landings are not acted on automatically. Unauthenticated use is limited to 15 requests an hour. Polling goes by condition: each query is read twice an hour inside a live window and twice a day otherwise. After a launch it is read every 30 minutes after T-zero until a final status (Launch Successful, Failure or Partial Failure), then back to twice a day; if none comes by 3 hours, hourly until one comes, giving up after 48 hours, since a Starship flight's planned end can be 22.5 hours after T-zero. That stops reading fast once the outcome is known, and makes fewer requests on a normal launch than reading fast through a fixed window. Reuse is free; attribution is encouraged. Its orbit field is a category only, with no numbers.

- **The fetch job** runs in production and is off in development ([operations.md](operations.md), "Environments and deploys"). Its gate is the setting `LAUNCH_LIBRARY_2_FETCHING`, which must be `on`, read as `SPACEX_FETCHING` is. It asks for SpaceX's upcoming launches and its previous ones, ten of each in detailed mode, each every 30 minutes, at T-zero + 2 minutes and every 30 minutes either side of it, from an hour before the scheduled T-zero of a launch the job has stored until that launch's status is final ("Launch Successful" or "Launch Failure"), at most 3 hours after T-zero; then hourly while none is final, or while a landing attempted has no result, until 48 hours after T-zero; and every 12 hours otherwise. A partial failure is in no saved answer, so its id and name are not known, and a launch that ends with one is read hourly to the 48 hours. No request starts while another, started less than 45 seconds before, has no recorded answer, so in normal operation requests do not overlap; a scheduled request refused by this or the hourly count becomes due at the next eligible planner run and is made when these allow. Before every request it counts the deployment's requests in the last hour and makes none past 6, so the development and production deployments together stay at 12 of the 15. The limit is per address, and nothing in the code can count other callers from the same address. The main service is the default; a setting points a deployment at the development mirror instead.
- **What it stores.** Each launch as read, and each query's latest answer reduced, before anything is hashed, read or kept, to an allow-list of the fields the project uses, with only the links on SpaceX's own site. So nothing is kept of the fields that name people: the editors' usernames and pictures, the crew, webcast titles and descriptions, agency heads and image credits, and other sites' links, among them social media accounts. A block, three rate-limit answers in a row or three soft blocks in a row, across its queries and with no successful read between them, stop it as a source of its own, apart from SpaceX's files, and alert the maintainer. After a rate-limit answer short of that, the planner asks the query again at the next eligible planner run: once the Retry-After (honored up to an hour) has passed, and within the hourly count. Three failed tries in a row of one query alert the maintainer, whatever the other query reads. Only the job's own planner reads what it stores, for the T-zeros that tell a live window: matching a launch to a SpaceX mission, and taking T-zero or outcomes from it, come later. The [Convex package's README](../../packages/convex/README.md) gives the settings.

## CelesTrak

Current orbit data for cataloged objects, and supplemental data built from SpaceX's own figures for Starlink missions.

- Query by launch designator in JSON or CSV; CelesTrak's usage policy asks for CSV, which is a third of JSON's size. Catalog numbers passed 99999 in July 2026, so the older two-line format cannot hold new objects.
- Fetch each data set at most once per two-hour update.
- A "no data" answer is an HTTP 404, whose body is the text "No GP data found", and 50 error responses in two hours gets the caller's address blocked. Ask only for objects expected to have data, and stop asking once a mission's stage or ship has come down. CelesTrak's usage policy asks a program to stop on any answer but a 200 and report it to a person, a 404 included; the CelesTrak job does, and never asks again a launch that answered "no data".
- **The job runs twice a day, in production.** CelesTrak is used only while the job keeps to CelesTrak's usage policy. A cron job runs it at 09:17 and 21:17 UTC, gated on the same setting as runs by hand. Twice a day is the cheapest schedule: the job makes about 13 requests to CelesTrak a month however often it runs, and only the database reads change with the schedule, about 2 MB a month of database I/O for twice a day (about 4 MB every 6 hours, about 13 MB every 2 hours); a launch's data then arrives up to 12 hours after it first can, which matters for nothing built so far. Starship flights are asked about like any other launch, and the skip rule does not catch them: a 404 stops CelesTrak fetching for every launch and emails the maintainer until it is cleared by hand. The job asks for each launch's first official element sets, `gp-first.php`, instead of its latest, so that the altitudes are near insertion. What it stores is read: an Upcoming mission may take a similar launch's measured orbit (rule 1 in [flight-model.md](flight-model.md)), and a flown mission that opts in has its second stage corrected from its own satellites' measured orbit.
- SpaceX's figures for a Starlink payload batch appear within about 4 hours of liftoff. Official element sets appear 10 to 65 hours after liftoff.
- CelesTrak states no redistribution terms for the SpaceX-supplied figures. Publish only positions derived from them. CelesTrak's usage policy does not ask for notice of use, and none has been sent.

## GCAT

Jonathan McDowell's General Catalog of Artificial Space Objects, licensed CC BY, citation required. It is the history source for stages and ships that never received a catalog number: approximate perigee, apogee and inclination, some marked as guesses. It gives no orbit orientation, so the flight model rebuilds the orbit plane from launch time, site and direction.

## JPL Horizons

NASA's trajectory service, public and keyless. Positions from it are Tracked.

| Spacecraft | Horizons id | Coverage starts |
|---|---|---|
| Artemis I (Orion) | -1023 | After launch, 2022-11-16 |
| Artemis II (Orion) | -1024 | 2026-04-02 01:58 TDB |
| Roman Space Telescope | -211 | 2026-08-30 11:59 TDB, at deployment |

- The Moon's positions come from Horizons: the Moon (301) from Earth's center (500@399), geometric states in the ICRF in UT, every 6 hours, from 14 days before T-zero to 14 days after the mission's end, so that the 3D view can draw its orbit over a sidereal month about any moment of the mission. They are kept in `data/body-positions/` for every mission and published in its trajectory file as a body, turned into the mission's inertial frame by the same Earth orientation as its vehicles. A mission whose record and Tracked positions give no Earth orientation at T-zero takes it from three more reads of the Moon, from points of the WGS 84 ellipsoid, as Roman's was taken. A committed command fetches them (`pnpm --filter @open-launch-tracker/site body-positions`, [data/README.md](../../data/README.md)), one request at a time, 5 seconds apart, with its own User-Agent, stopping at any answer but a table, and asks again only for a mission whose T-zero, span or Earth orientation has changed, as JPL's API terms ask (<https://ssd-api.jpl.nasa.gov/>). Where a file only falls short of its span, as Roman's does while its path grows, it asks only for the rest, from two steps before the file's end: the three states fetched again must match the file's within a meter, and the rest are added to it; `--force` fetches the whole table again. It asks Horizons for nothing, for any mission, unless told the Horizons job is not fetching (`--horizons-job-off`, with `HORIZONS_FETCHING` off and any run finished), so the two never send requests at the same time. The L2 view needs no Moon.
- The Moon's orientation is not in a vector table. The 3D view takes it from the IAU's model of the Moon's rotation, as CesiumJS gives it ([3d-view.md](3d-view.md), "View centers").
- The Sun's position for the L2 view is computed by the flight model from a published formula, not fetched (`sunFromEarth`). The Moon is fetched instead, since it is harder to compute well.
- Roman's data is measurement up to a stated date and projection after it; show that date.
- Orion's positions on Artemis I and Artemis II are not taken from Horizons but from NASA's own as-flown files, below. NASA publishes the Artemis II as-flown Orion trajectory as a file at JPL's NAIF site, and it is not on Horizons.
- Read only fetched answers of a Horizons API version the readers were written for, as JPL's terms ask (<https://ssd-api.jpl.nasa.gov/doc/index.php>): today 1.2, the first line of the text output, listed in one place (`packages/flight-model/src/horizons/api-version.ts`). Any other version, or none, stops the job, with an alert that names it, or the command, as a refused answer.
- Fetch Artemis data once. Refresh Roman's once a day while the mission is Active; the Horizons job does this in production. The same run keeps the Moon's positions over Roman 14 days past the path it publishes: when the Moon's table in use, the committed file's or the one the job stored, whichever was fetched later, ends sooner, one more request asks for the part it is missing, to 30 days beyond that, by the rules above, from two steps before its end, and the job checks those states against the ones it holds, adds the rest and stores the whole; the committed file stays the fallback.
- Horizons coverage begins after each launch. The T-zero and event times for the Artemis and Roman launches are entered by hand from NASA's and SpaceX's published records.

## NASA's as-flown trajectories of Orion

Two files in the CCSDS Orbit Ephemeris Message format, public and keyless, each fetched once and kept outside the repository. Positions from them are Tracked, and labeled as NASA's as-flown data with no date ([product.md](product.md), "Position labels").

| Mission | File | Covers |
|---|---|---|
| Artemis I | NASA's "Artemis I PostFlight As Flow (Orion/AsFlown)", `https://www.nasa.gov/wp-content/uploads/2022/08/post-tli-orion-asflown-20221213-eph-oem.zip`, by NASA/JSC/FOD/FDO | 2022-11-16 08:44:51.150 UTC, Orion's deployment, to 2022-12-11 17:19:52.617 UTC, 20.5 s before entry interface; 9,211 states |
| Artemis II | NASA's best estimated trajectory, revision F, `https://naif.jpl.nasa.gov/pub/naif/ARTEMIS/kernels/spk/EM2_FODNAVBET_revF_PUBLIC.oem`, by JSC/FOD/GNC/NAV, distributed by NAIF | 2026-04-02 01:58:21.397 UTC to 2026-04-10 23:53:24.643 UTC, 6.75 s before entry interface; 13,303 states in six blocks |

- Both give geocentric states in EME2000 and UTC. They are taken as the ICRF's, and turned into the flight model's frame by Earth's orientation at T-zero from Horizons.
- Neither states an accuracy in words. Artemis II's file carries a covariance at each state, which is not read.
- The states the published trajectories hold are kept in the data folder, with each file's address, fetch date and SHA-256 ([data/README.md](../../data/README.md)).

## Space-Track

US Space Command's catalog, for three things: past orbits of followed payloads, decay messages, and re-entry predictions. It adds nothing for uncataloged stages and ships. It is not brought in by milestone 5, whose scope puts whole trajectories later, as upgrades ([milestones.md](milestones.md), row 5); Space-Track's three uses wait with them.

- The account is the maintainer's personal login, used only by our scheduled job. How it is stored is under Secrets in [operations.md](operations.md).
- Limits: fewer than 30 requests a minute and 300 an hour. Download an object's history once and keep it.
- Basic orbit, catalog and decay data may be republished with a credit. Publish nothing beyond that.

## What we do not use

Webcast video, from X, YouTube or spacex.com. Both platforms' terms forbid automated access without written permission, and spacex.com's player is an embedded X broadcast.
