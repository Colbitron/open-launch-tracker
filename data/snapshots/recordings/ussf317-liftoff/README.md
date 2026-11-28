# USSF-317's liftoff, 2026-11-21: an excerpt of our own recording

The test data for [packages/convex/src/status-composer/ussf317-replay.test.ts](../../../../packages/convex/src/status-composer/ussf317-replay.test.ts), which replays USSF-317's night through the countdown interpreter and the status composer ("Detection rules, version 1" in [live-mode.md](../../../../docs/spec/live-mode.md), "What USSF-317's liftoff showed").

It is an excerpt of the development deployment's Convex tables, recorded every 2 minutes from 01:30 to 07:21 UTC on 2026-11-21 (165 snapshots, kept outside the repository), not of any answer from SpaceX or Launch Library 2: it holds no countdown file, no mission detail and no Launch Library 2 answer, and no field that names a person.

| Field | From | Holds |
|---|---|---|
| `countdownTries` | `spacexCountdownSightings`, every row in any snapshot | Each try of SpaceX's countdown file: `triedAt`, `outcomeKind`, and which raw answer it read, `A` or `B`, for the two distinct `rawAnswerId`s the night gave. A from 18:51:43 UTC on 11-20 to 06:18:42 UTC exclusive; B from 06:18:42 |
| `launchLibrary2States` | `launchLibrary2Launches`, USSF-317's launch (`76617033-4dc0-4448-b50c-e5b0d5a18539`) | Each distinct status, `net` and `net_precision` it was stored with, and the earliest `changedAt` seen with it (`storedAtMs`) |
| `upcomingQueryStoredAtMs` | `launchLibrary2QueryStates`, the `upcoming` query, which changed the launch | Each `storedFetchedAt` seen: when the query last answered, which the interpreter reads as the launch's read time |
| `publisher` | `publisherSchedule`, USSF-317's entry | Its live window's close and its last compose that night |

The recording kept no raw answer's body, so what answers A and B held is not here. A is the entry the published status file of that night gave: T-zero 2026-11-21T04:20:35.000Z to the second, from the countdown file, so counting and unpaused; the test writes it with the test rows' `countdownEntry`. What B held is not known; the test tries it as not resolved, as the entry gone, as T-zero cleared and as another T-zero.
