# SpaceX website files for Starship Flight 16

Copies of the files described in [data-sources.md](../../../../docs/spec/data-sources.md), saved for [the Flight 16 record](../../../missions/starship-flight-16.json). All three are extracts, cut to what the record cites. These files are SpaceX's material, not data we produce, so the CC BY 4.0 license does not cover them.

| File | Address | Fetched (UTC) | Kept |
|---|---|---|---|
| `mission-detail.json` | `https://content.spacex.com/api/spacex-website/missions/starship-flight-16` | 2026-12-22, about 16:19 | Every field as received, on one line, except `paragraphs`: each keeps its `id` and place, and its `content` is cut to its first sentence in `14846`, `14848` and `14849` and emptied in the others |
| `countdown.json` | `https://content.spacex.com/cms-assets/future_missions.json` | 2026-12-22 16:19:36 | Flight 16's entry only, keyed by its correlationId; the other three entries are not kept |
| `mission-list-entry.json` | Flight 16's entry from `https://content.spacex.com/api/spacex-website/launches-page-tiles`, re-indented | 2026-12-22 16:19:36 | That entry only; the other 755 are not kept |

The files were fetched while the ship was in flight. The countdown entry's `TZeroLaunchDate.Seconds` is 1797887636, 2026-12-21 21:13:56 UTC, with `TZeroPaused` `false`. The mission list entry still read `"missionStatus": "upcoming"`.
