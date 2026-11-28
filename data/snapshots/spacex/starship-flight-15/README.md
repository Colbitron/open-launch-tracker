# SpaceX website files for Starship Flight 15

Raw copies of the files described in [data-sources.md](../../../../docs/spec/data-sources.md), saved by hand because SpaceX may change them without notice. `mission-list-entry.json` is an extract, not a raw copy, and so is `mission-detail.json`, whose prose was cut ([below](#the-prose-cut-from-the-mission-detail)). They are the input for the Flight 15 prototype in milestone 2.

These files are SpaceX's material, not data we produce, so the CC BY 4.0 license does not cover them. The files are kept, but not SpaceX's prose: since records here quote some of the mission detail's prose, the sentences they quote are kept and the rest is cut.

| File | Address | Fetched (UTC) |
|---|---|---|
| `mission-detail.json` | `https://content.spacex.com/api/spacex-website/missions/starship-flight-15` | 2026-11-14 05:03:37 |
| `countdown.json` | `https://content.spacex.com/cms-assets/future_missions.json` | 2026-11-14 05:03:38 |
| `vehicle-tracker.json` | `https://content.spacex.com/cms-assets/starship_tracker_public.json` | 2026-11-14 05:03:40 |
| `mission-list-entry.json` | Flight 15's entry from `https://content.spacex.com/api/spacex-website/launches-page-tiles`, re-indented; the other 742 entries are not kept | 2026-11-14 05:03:41 |
| `vehicle-tracker-with-data-wayback.json` | The Internet Archive's copy of the vehicle tracker from 2026-07-25 15:37:05, during an earlier mission: `https://web.archive.org/web/20260725153705id_/https://sxcontent9668.azureedge.us/cms-assets/starship_tracker_public.json` | 2026-11-14, about 01:25 |

## What the files showed

They were fetched 6 hours 16 minutes after the T-zero recorded in [flight-model.md](../../../../docs/spec/flight-model.md) ("First proof") and in the countdown file. At that point the planned timeline in `mission-detail.json` has the ship coasting between its "Early Hawaii Return Check" (T+01:27:46) and "Mid Chile Return Check" (T+07:15:35) events. The files themselves do not show that liftoff happened.

- The mission detail and mission list files were byte-for-byte identical to copies fetched at about 01:20 UTC, 2 hours 32 minutes after T-zero, and the countdown file had the same values. Those earlier copies were not kept.
- The countdown file still held Flight 15's entry. `TZeroLaunchDate.Seconds` is 1794610056, which is 2026-11-13 22:47:36 UTC. `TZeroPaused` is `false` and `TZeroStale` is `null`. `TZeroValue` is -3496 in this copy and the earlier one; what it means is unknown.
- The mission list entry still read `"missionStatus": "upcoming"`.
- The vehicle tracker was an empty object, `{}`, and the mission detail's `vehicleTrackerEnabled` was `false`.
- The Internet Archive copy shows the vehicle tracker's shape when it has data: an object keyed by ship, each with a `current` sample and a `trajectory` of samples 60 seconds apart, plus a `metadata` entry. Only `current` carries `speed`. Times are GPS seconds. The example is from a ship that had already come down: `current` shows speed 0 at sea level, and the trajectory samples are from about five hours earlier and include altitudes far below the surface, so it is a guide to the file's shape only, not to plausible values.

## The prose cut from the mission detail

On 2026-11-20 the `paragraphs` of `mission-detail.json` were cut to the sentences that records quote, and nothing else in the file was changed: every other field, the order of the fields and the file's one-line layout are as received. Each paragraph keeps its `id`, and an emptied one keeps its place with `content` set to `""`, so a `paragraphs[n]` still names the same paragraph. Of 11 paragraphs, 4 keep the sentences quoted from them, with any link's markup in them (three keep one sentence, `14259` keeps two), and 7 are emptied:

| Paragraph | Kept | Quoted by |
|---|---|---|
| `14256` (`paragraphs[0]`), the launch date and window | Nothing | |
| `14257` (`paragraphs[1]`), the webcast | Nothing | |
| `14258` (`paragraphs[2]`) | Its first sentence, that both stages are to return to the launch site to be caught; its second is cut | `data/missions/starship-flight-15.json`, the booster's planned end point; `data/sites.json`, Starbase Pad 2's kinds |
| `14259` (`paragraphs[3]`) | Its first two sentences, the planned orbit's altitude, orbits and length of flight, and the ascent being designed to insert into a suborbital trajectory before raising to orbit; its last sentence, a link to read more, is cut | `data/missions/starship-flight-15.json`, `targetOrbit.spacexPlan` (first sentence); `data/vehicle-profiles/starship-both-stages-caught.json`, the ship's first event after separation (second sentence) |
| `14260` (`paragraphs[4]`), the previous flight | Nothing | |
| `14261` (`paragraphs[5]`), the booster's objectives | Nothing | |
| `14262` (`paragraphs[6]`) | Its first sentence, the ship's primary objectives; its second is cut | `data/missions/starship-flight-15.json`, the ship's planned end point |
| `14263` (`paragraphs[7]`) | Its first sentence, the 26 Starlink V3 satellites; its second is cut | `data/missions/starship-flight-15.json`, the payload batch |
| `14264` (`paragraphs[8]`), the satellites after deployment | Nothing | |
| `14265` (`paragraphs[9]`), the heat shield cameras | Nothing | |
| `14266` (`paragraphs[10]`), the heat shield | Nothing | |

| File | SHA-256 as saved (each file's only version before 2026-11-20) | SHA-256 now |
|---|---|---|
| `mission-detail.json` | `7099261293817715a0e83e70935d09c1c2ae10c3db48ba79b307d94b04b4e863` (16,520 bytes) | `2289a237eb98663a756e17253fdf41fd3c38f167afe060572298ee02f90a9041` (12,977 bytes) |
| `countdown.json` | `7e13255f6905538cbd61c57aea4e581a5b4779d3cf8192c2e1931390b5283bad` | Unchanged |
| `vehicle-tracker.json` | `44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a` | Unchanged |
| `mission-list-entry.json` | `a94679fb24741d9ba20218152a31cb5a07ad36b5c2943ea0a1ba1a3719187367` (as saved, an extract) | Unchanged |
| `vehicle-tracker-with-data-wayback.json` | `e1a09044a2a23e486e18d9edb14ab685972448630ab873987544088c53bc6b64` | Unchanged |
