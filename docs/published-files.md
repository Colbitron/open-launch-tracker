# Published files

Browsers read only these files ([ADR 0001](adr/0001-viewers-read-published-files-only.md)). Anyone may read them too: the production site's are under `https://data.openlaunchtracker.org/v1/`, and the data is licensed under CC BY 4.0 ([LICENSE-DATA](../LICENSE-DATA)). This page is the contract a reader can rely on. The flight-model library writes and reads every file (`packages/flight-model/src/trajectory-file/` and `src/published-files/`), and each `format.ts` there changes with this page.

| File | Path | `format` |
|---|---|---|
| Mission list | `missions.json` | `open-launch-tracker-mission-list` |
| Mission file | `missions/<mission id>/mission.json` | `open-launch-tracker-mission` |
| Status file | `missions/<mission id>/status.json` | `open-launch-tracker-status` |
| Trajectory file | named by the status file, such as `missions/<mission id>/trajectories-2-<digest>.json` | `open-launch-tracker-trajectories` |
| Sources file | `sources.json` | `open-launch-tracker-sources` |

Every file is a JSON object with `format` and `version` (all are version 1). Every path is relative to the root of the published area (`v1/`), never to the page or to the file that names it.

## How the files refer to each other

```
mission list ──missionFile──▶ mission file ──statusFile──▶ status file ──trajectoryFile.path──▶ trajectory file
                                   ▲                            │
                                   └──── missionFileRevision ───┘
```

- The **trajectory file** holds every trajectory and the events trajectories carry, with their times. It holds no T-zero.
- The **mission file** holds the mission's identity, name, vehicles, every event as the page lists it, and its links. It gives a time only for an event the trajectory file does not list. An event in both files has the same `name` and `vehicleIds`.
- The **status file** holds T-zero, a hold, the lifecycle state, reported outcomes, the timing source, the current trajectory file and mission-file revision, and when each source last answered. Nothing else holds T-zero.
- The **mission list** repeats each mission's id, name, lifecycle state, T-zero and live window end, as an index.

**An address is never used again for different content.** Each change to a mission's trajectories publishes a whole new trajectory file at a new address, so a trajectory file never changes and can be cached for a year. The mission file stays at one address and carries a `revision`, which the status file names in `missionFileRevision`.

`crossFileInconsistencies` in the library checks what joins the files (vehicle ids, event names, revisions, reported times against trajectories and the present). A page should use it rather than write its own checks.

## Common rules

- **Instants** are ISO 8601 UTC exactly as `Date.prototype.toISOString` writes them (`"2026-11-13T22:47:36.000Z"`), from 1957-01-01 up to 2100-01-01.
- **Mission-clock times** are seconds from T-zero, negative before it, rounded to the millisecond.
- **Positions and velocities** are in meters and meters per second, in one of two frames, both centered on Earth with z along its rotation axis: `earth-fixed` (WGS 84, x toward latitude 0, longitude 0, and y toward latitude 0, longitude 90° east) and `earth-centered-inertial`, whose axes match the Earth-fixed axes at T-zero and then stay fixed. Converting needs only the mission-clock time: Earth turns at ω = 7.292115 × 10⁻⁵ rad/s. So a trajectory never needs recomputing when T-zero moves.
- **Labels.** A position is Predicted, computed from the mission plan with no measurement of that vehicle, or Tracked, derived from measurements of that vehicle, including one projected from its last measurement. Either may be `approximate`: its place or time is known only roughly, as after a reported loss or along a launch direction known only by its quadrant. Show an approximate position as approximate.
- **Ids** are data. Index them with a `Map`, never a plain object: `__proto__` is an accepted id.
- **Unknown keys** are ignored at any level. A reader refuses a `format` it does not know and a `version` it does not support.

## The trajectory file

| Key | Value |
|---|---|
| `pointColumns` | `["missionClockSeconds","xM","yM","zM","vxMPerS","vyMPerS","vzMPerS","label"]` |
| `labels` | The distinct position labels: `{"kind":"Predicted","approximate":false}`, or a Tracked label with `lastMeasurement` (an instant) or, for as-flown data, `asFlownSource` (such as `"NASA"`), never both |
| `events` | `[{"name","missionClockSeconds","vehicleIds"}]` |
| `trajectories` | `[{"vehicleId","end"?,"phases":[{"name","frame","startEvent"?,"endEvent"?,"points"}]}]` |
| `bodies` | Optional: `{"inertialAxesInIcrf":[[x],[y],[z]],"paths":[{"bodyId","points"}]}`, where the mission places a body such as the Moon |

- **A point** is eight numbers in the order of `pointColumns`; the last is an index into `labels`. Times are rounded to the millisecond, positions to the decimeter, velocities to the millimeter per second.
- **A phase** has at least two points in strictly increasing time, at least 0.001 s apart. Each phase after the first begins at the time the one before it ends.
- **Before vehicles separate** their trajectories hold the same points.
- **`end`**, where present, says the trajectory ends at rest on the ground: `{"kind":"fixed-site"}` or `{"kind":"droneship","uncertaintyRadiusM"?,"basis":"published"|"inferred"}`. The kinds are an open set; treat an unknown kind as not at rest. After a trajectory's last point, show the vehicle there only if its `end` is at rest; otherwise show no position.
- **A body's points** are the first seven columns, no label, in the inertial frame. `inertialAxesInIcrf` gives Earth's axes at T-zero in the ICRF.
- **Sampling.** Between two points, position follows the cubic Hermite curve through both positions and velocities, in the phase's frame; velocity is its derivative. A sample's label is no better than either point's. `sampleTrajectory` in the library does this; use it rather than another interpolation (CesiumJS's own would differ).

Limits: names up to 200 characters; mission-clock times within 10⁹ s of T-zero; each position component within 10¹⁰ m and velocity component within 10⁶ m/s; at most 10 000 events, 1000 trajectories, 1000 phases per trajectory and 1 000 000 points in all.

A small complete file:

```json
{
  "format": "open-launch-tracker-trajectories",
  "version": 1,
  "pointColumns": ["missionClockSeconds", "xM", "yM", "zM", "vxMPerS", "vyMPerS", "vzMPerS", "label"],
  "labels": [{ "kind": "Predicted", "approximate": false }],
  "events": [{ "name": "liftoff", "missionClockSeconds": 0, "vehicleIds": ["booster"] }],
  "trajectories": [
    {
      "vehicleId": "booster",
      "phases": [
        {
          "name": "ascent",
          "frame": "earth-fixed",
          "startEvent": "liftoff",
          "points": [
            [0, 6378137, 0, 0, 0, 0, 0, 0],
            [10, 6379137, 0, 0, 200, 0, 0, 0]
          ]
        }
      ]
    }
  ]
}
```

## The mission file

| Key | Value |
|---|---|
| `missionId` | Lowercase letters and digits joined by single hyphens, such as `starship-flight-15` |
| `revision` | 1 for the first file, one more each time it changes |
| `name` | The mission's name |
| `launchSite` | `{"name"}` |
| `vehicles` | `[{"id","kind","name"}]`. `kind` is `booster`, `upper-stage`, `ship`, `payload` or `payload-batch`. A `payload` has `followed`, and may have `arrivesAt`, an instant; a `payload-batch` has `shownAtEvent`, the one event at which it is shown |
| `eventTimes` | `published` (the operator's timeline), `typical` (the vehicle profile's typical times; the page must say so) or `launch-library-2` (Launch Library 2's timeline; the page says so) |
| `events` | `[{"name","vehicleIds","missionClockSeconds"?,"wording"?,"flownState"?}]` in the order the page lists them. `missionClockSeconds` is present exactly for an event the trajectory file does not carry. `wording` is the operator's own words. `flownState` is `not-flown` or `flown-differently`, only for an event known not to have been flown as planned |
| `generatedFromHistory` | Whether the mission was generated automatically after it flew |
| `reviewed` | Optional, only ever `false`: the mission was generated automatically and no person has checked it |
| `officialStream` | Optional `{"url"}`, linked while the mission is in its live window, never embedded |
| `stillRunByOperator` | Optional `{"operatorSiteUrl"}`, shown while the mission is Ended |
| `statusFile` | The status file's path |
| `launchDirectionKnownOnlyAs` | Optional: `northeast`, `southeast`, `southwest` or `northwest`. No source gives the heading, only its quadrant; positions it shapes are marked approximate |
| `launchDirectionEstimatedAs` | Optional: `north`, `east`, `south` or `west`. The heading is an estimate within that half of the compass |
| `drawnOnlyToStaging` | Optional `true`: some vehicles are drawn only as far as staging, their later events listed and not drawn |
| `reportedNotSuccessful` | Optional `[{"vehicleId","reported","reportedBy"}]`: a source reports that these vehicles did not get to their planned end, so each is drawn only as far as staging. `reported` is `landing-not-successful` or `launch-failure`; it says nothing of a loss, a time or a place. `reported` and `reportedBy` are open sets |
| `orbitTakenFrom` | Optional `{"name","tZero"}`: the target orbit was taken from that earlier launch's measured orbit |
| `orbitFromMeasurement` | Optional `{"by":"celestrak","epoch"}`: the vehicle's orbit was laid in or corrected from its payloads' measured orbit. Optional `figuresBy`, only `spacex`: the figures are SpaceX's own post-deployment figures that CelesTrak republishes, not the US Space Force's element sets. Never beside `orbitTakenFrom` |
| `viewCenters` | Optional list of view centers beyond Earth and the vehicles: `sun-earth-l2`, `moon`. Ignore a name you do not know |

Limits: ids and names up to 200 characters, an event's wording up to 500, an address up to 1000; at most 1000 vehicles, 10 000 events, 1000 vehicles per event and 20 000 vehicle ids across all events; `revision` at most 10⁹.

## The status file

| Key | Value |
|---|---|
| `lifecycleState` | `Upcoming`, `Active` or `Ended` |
| `missionFileRevision` | The current mission file's `revision`; read the mission file again when it differs from your copy |
| `tZero` | Optional instant: the planned liftoff before launch, the actual one after |
| `tZeroPrecision` | `second` or `minute`, present exactly when `tZero` is. Show T-zero and times of day that count from it no more precisely than this |
| `hold` | Optional `{"missionClockSeconds"}`, from −172 800 to 0: the clock is stopped at that value |
| `timingSource` | Optional: `spacex-countdown`, `launch-library-2` (a scheduled time) or `none` (live timing unavailable: stop the clock) |
| `outcomes` | Reported outcomes, in the order reported (below) |
| `trajectoryFile` | Optional `{"path","revision","upgraded":[{"vehicleId","revision"}]}`. Fetch `path` when `revision` differs from your copy's. A vehicle is in `upgraded` when better data arrived for it, with the revision of its latest upgrade. Each vehicle appears once, with a revision from 2 up to `revision`; a revision may upgrade no vehicle, so `upgraded` may be empty |
| `sourcesLastAnswered` | `{"<source>": instant}` for any of `spacex-countdown`, `spacex-mission-list`, `spacex-mission-detail`, `spacex-vehicle-tracker`, `launch-library-2`, `celestrak`, `jpl-horizons`: the last answer that passed our checks. Skip an entry you cannot read |

**Rules by state.**

- **Upcoming:** `timingSource` is present; with `none` there is no `tZero`, since T-zero is never guessed, and with any other source there is one. Scrubs may be reported; no vehicle has an outcome.
- **Hold:** only with `spacex-countdown`. `tZero` stays the one planned when the clock stopped; the clock shows the held value. A hold never sits beside a scrub of the current attempt.
- **Active or Ended:** `tZero` is the actual liftoff; `timingSource` is not `none`; no hold, no scrub; each vehicle has at most one outcome. Scrubs are removed at liftoff.
- A mission may go back from Active to Upcoming when liftoff was reported in error.

**Outcomes.** Each has `kind` and `reportedBy`.

| `kind` | Other keys | Meaning |
|---|---|---|
| `scrub` | `canceledTZero`? | A launch attempt was canceled. One whose `canceledTZero` is the file's `tZero` concerns the current attempt |
| `vehicle-lost` | `vehicleId`, `missionClockSeconds` | Destroyed or failed before its planned end; its trajectory ends at that time. Mark that time and place approximate |
| `vehicle-as-planned` | `vehicleId`, `event`, `reportedTime`? | Reached the end its plan gave it; `event` names that end, the vehicle's last planned event. The trajectory stays Predicted |
| `vehicle-not-as-planned` | `vehicleId`, `reportedTime`? | Ended otherwise than planned without being lost; its corrected trajectory shows where |

- Any other `kind` is one a later version adds. Keep it and say that an outcome was reported that the page cannot describe; never drop it.
- `reportedBy` is `launch-library-2`, `spacex-mission-list`, `hand-correction` (the maintainer corrected the trajectory from published reports), `hand-entered-report` (entered by hand from published reports), or any other name, shown as written. A `hand-correction` reports only `vehicle-lost` or `vehicle-not-as-planned`; a `hand-entered-report` only `scrub` or `vehicle-as-planned`.
- A `reportedTime` is `{"utc","precision"}`, written to its precision and no finer: `"2026-11-14T21:20:10Z"` with `second`, `"2026-11-14T21:20Z"` with `minute`. Show it to that precision. Ignore a time whose `precision` you do not know, and keep the outcome.

**No time of writing.** The file carries no server time, so a publish with no change writes the same bytes. Take the present from the responses' `Date` and `Age` headers, never the viewer's clock: the time lies between `Date` and `Date` plus `Age`, since a cache may or may not rewrite `Date`.

A status file is at most 8192 bytes; the reader refuses a longer one unread.

```json
{
  "format": "open-launch-tracker-status",
  "version": 1,
  "lifecycleState": "Ended",
  "missionFileRevision": 2,
  "tZero": "2026-11-13T22:47:36.000Z",
  "tZeroPrecision": "second",
  "outcomes": [
    { "kind": "vehicle-lost", "reportedBy": "hand-correction", "vehicleId": "booster", "missionClockSeconds": 397 },
    {
      "kind": "vehicle-as-planned",
      "reportedBy": "hand-entered-report",
      "vehicleId": "ship",
      "event": "catch",
      "reportedTime": { "utc": "2026-11-14T21:20Z", "precision": "minute" }
    }
  ],
  "trajectoryFile": {
    "path": "missions/starship-flight-15/trajectories-2-3f9a0c1d2e4b5a.json",
    "revision": 2,
    "upgraded": [{ "vehicleId": "booster", "revision": 2 }]
  },
  "sourcesLastAnswered": {}
}
```

## The mission list

`missions` is a list, in no particular order, of `{"missionId","name","lifecycleState","tZero"?,"liveWindowEndMissionClockSeconds"?,"missionFile","rocket"?,"launchSite"?,"reviewed"?}`.

- `liveWindowEndMissionClockSeconds`, the time of the last planned event of the boosters, stages and ships, is present exactly when the mission has a T-zero and is not Ended. A mission is in its live window from an hour before T-zero until then.
- `rocket` (`{"name"}`), `launchSite` (`{"name"}`) and `reviewed` (`true` or `false`) come all together or not at all. An entry without them says nothing about them: do not take a missing `reviewed` as reviewed.
- At most 10 000 missions and 4 MiB.

## The sources file

When each source last answered, for the status page. `sources` is an object keyed by the source ids above; a source with nothing recorded has no entry. Each entry has at least one of:

- `lastAnswered`: when the source last gave an answer that read;
- `lastNothingToAsk`: when its job last ran and had nothing to ask (CelesTrak's and Horizons', which ask only when something is due), so a long silence is not a missed read;
- `shapeChanged`: `true` only while its newest answer had changed shape, so the site is showing its last good data.

At most 8192 characters.

## Addresses

The readers accept two kinds:

- **A published path:** segments of lowercase letters, digits, `.`, `-` and `_`, each starting with a letter or digit, joined by single slashes. Resolve it against the published area's root.
- **An external address:** `https://` with a public DNS host, no IP address, port, user name or password, and no special-use name such as `localhost` or `example.com`.

A page may put an accepted external address in a link's `href` through its framework's attribute binding, and must still escape it in markup, open it only as a link the viewer follows with `rel="noopener noreferrer"`, and never fetch, frame or embed it.

## Versions

- **Additive changes keep the version:** a new optional key that an older reader can safely ignore. A page cached in a browser keeps reading newer files.
- **Breaking changes raise the version:** removing, renaming or redefining a key, changing the point columns, raising a limit, or adding a value to a closed set.
- **Closed sets**, where a reader refuses a value it does not know: lifecycle states, timing sources, `eventTimes`, vehicle kinds, flown states, `tZeroPrecision`, the values of `launchDirectionKnownOnlyAs` and `launchDirectionEstimatedAs`, `orbitFromMeasurement.by` and `orbitFromMeasurement.figuresBy`.
- **Open sets**, kept or skipped without misleading anyone: outcome kinds, reporters, reported-time precisions, source ids, trajectory `end` kinds, body ids and view centers.
- **A new version** is published under `v2/` beside `v1/`, and `v1/` is kept for at least 30 days after the site that reads `v2/` is deployed. A page that meets a newer version keeps its last good file and asks the viewer to reload.

## Caching and refreshing

| File | `Cache-Control` | A page reads it |
|---|---|---|
| Trajectory file | `max-age=31536000, immutable` | Once per revision |
| Status file | `max-age=2, stale-while-revalidate=3`, cleared on each write | Every 5 seconds in a live window, every 60 seconds otherwise, at the same address with no query string |
| Mission file, mission list | `max-age=60` | When the status file names a new revision, or on demand |
| Sources file | `max-age=30`, cleared on each write | Every minute on the status page |

A host of the files must answer 404 or 410 for a missing file, never redirect, send a `Date` on every answer, and, on another origin than the site, send `Access-Control-Allow-Origin` and `Access-Control-Expose-Headers: Date, Age`. A page asks for every file at the same address each time, with no query.

The publisher writes a trajectory file before the status file that names it, and the mission file before the status file that names its revision. It keeps a superseded trajectory file for at least an hour after the status file stops naming it.

A page should:

- treat a trajectory file that answers 404 as a stale status file: keep animating what it has and read the status file again at the next poll;
- keep a mission file whose `revision` is lower than the status file names, and read it again at the next poll;
- keep the last good files when the files disagree, and say after two failed polls that what it shows may be out of date.
