# Product

Open Launch Tracker is a free, open-source site that shows where launch vehicles and spacecraft are, live and in replay, and labels every position by how we know it. It is built first for space fans watching alongside an official stream.

## MVP missions

| Missions | Viewing |
|---|---|
| Every Upcoming SpaceX mission: Falcon 9, Falcon Heavy and Starship | Live, fully automated, then replay; one generated automatically carries a note on the mission page that it has not been reviewed |
| SpaceX missions from 2025-07-18 onward (205 flown by 2026-11-12) | Replay, generated automatically, with a note on the mission page that it has not been reviewed |
| Starship Flight 15 (2026-11-13) | Replay, reviewed showcase |
| Artemis I and Artemis II | Replay, including the Moon view |
| Roman Space Telescope | Live, including the L2 view, plus a replay of its Falcon Heavy launch |

History starts on 2025-07-18 because SpaceX publishes no event timeline for earlier missions. Of the 205 flown from then to 2026-11-12, 202 are replays, 199 generated automatically and 3 written by hand (NROL-97, Roman's launch and Starlink 10-42), and 3 are held back for faults in SpaceX's own timelines: Transporter-15, Transporter-16 and Transporter-17 ([milestones.md](milestones.md), row 5).

A mission generated automatically is shown on staging and on production before anyone has reviewed it, with the note ([site.md](site.md), "Pages"), because the site is meant to run as a largely automated process.

## Position labels

Every position on screen carries one label, Predicted or Tracked.

- A Tracked position also shows the date of its last measurement, because Tracked includes positions projected forward from that measurement. There is one exception: a position from as-flown data, the measurements of a flight that is over worked into one trajectory afterward, as NASA's of Orion on Artemis I and Artemis II are, shows that data's source in place of a date, "NASA as-flown", since every position in it is measured as of its own moment.
- Every Predicted trajectory carries a standing note that it shows the plan and not confirmed status.
- A position we can only place roughly, such as a droneship or the splashdown point of a diverted booster, is also marked approximate.
- Reconstructed is reserved and unused until a launch provider permits reading its webcast.

## Best source wins

Every position uses the best source available, and a trajectory upgrades automatically when better data arrives. A replay always shows the best version. The version viewers saw live is kept in storage and is not shown in the MVP.

Boosters, upper stages and ships are Predicted for the whole mission, with one exception: when SpaceX's vehicle tracker file carries positions for a ship, those positions are Tracked. Which of the file's samples count is in [data-sources.md](data-sources.md). See [ADR 0004](../adr/0004-upper-stages-and-ships-stay-predicted.md).

A stage's orbit that has been corrected from its payloads' measured orbit is still Predicted. The measurement is of the payloads.

## What is followed

Only payloads can be Followed. A rocket's own boosters, stages and ships are always shown until they land or re-enter.

- Followed by default: crew and cargo capsules, and a mission's single primary spacecraft.
- Never followed: payload batches. A batch is shown once at its deployment.
- The maintainer's overrides of a mission's lifecycle live in Convex's database, in a table of mission settings, changed by a command run by hand, each change with who decided, on what day and in their words, and kept as a history. That history is append-only for the functions that write it, not against someone holding the deployment's key or its dashboard, and what it says of who decided is what the person running the command typed. There is no admin screen in the MVP. The overrides live in Convex rather than in a file in the repository so that a command changes a mission's state at once, with no deploy; the cost is a record of who decided what, and one more table and function to build and guard. Until 2026-11-16 they lived in a settings file in the repository. Until the site reads the published files from the data host, its own build still applies that file, `data/settings.json` (its format is in [data/README.md](../../data/README.md), "The settings file"), and the file must give each mission the same lifecycle as the table. The table, its command, and what "at once" means while publishing is run by hand are in the [Convex package's README](../../packages/convex/README.md), "The table of mission settings". Whether a payload is Followed is an override not yet built: such overrides are to live in the same table, beside the lifecycle overrides, with the same record of who decided, when and in what words, and are not built until a mission needs one.

## Mission lifecycle

A mission's lifecycle state is Upcoming, Active or Ended.

- By default a mission becomes Ended when nothing we show is still flying: every booster, stage and ship has landed, re-entered or passed the last event planned for it, and every followed payload has landed, re-entered or reached its destination. A destination is a docking for a capsule and the arrival point for a spacecraft. A Starlink mission ends after its last deployment, because nothing is published about the second stage after that. Roman would end on arrival at L2.
- The maintainer's settings can end a mission early or keep it Active longer. Roman is kept Active through them until the maintainer ends it.
- An Ended mission stays available as a replay and is no longer refreshed.
- When the operator still runs a mission we have ended, the mission page says so and points to the operator's site.

## Outside the MVP

- Reading any webcast automatically. Permission is to be asked of SpaceX after the MVP.
- Launch providers other than SpaceX, and NASA missions other than Artemis I, Artemis II and Roman.
- Accounts, sign-in and an admin screen. Convex is kept ready for them.
- Following payload batches, or following satellites in general.
- Embedding the official stream. Mission pages link to it.
- Mars and other planets. The 3D view is built so they can be added.
