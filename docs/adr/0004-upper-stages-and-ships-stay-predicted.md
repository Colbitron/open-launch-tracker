---
status: accepted
---

# Boosters, upper stages and ships stay Predicted

We planned to switch each vehicle from a Predicted trajectory to a Tracked orbit once public orbit data appeared. Research in November 2026 showed that this data almost never exists for the vehicles we care most about: of 201 Falcon second stages launched since July 2025 only 5 received a catalog number, and no Starship ship has public element sets, because they come down before an orbit is published. Boosters, upper stages and ships are therefore Predicted for the whole mission. The one exception is SpaceX's own vehicle tracker file: on missions where SpaceX publishes ship positions in it, those positions are Tracked. When the payloads' measured orbit arrives (from SpaceX's figures republished by CelesTrak within hours, or official element sets within days), we use it to correct the carrying stage's Predicted orbit up to deployment. Tracked applies in practice to followed payloads such as Dragon, Orion and the Roman Space Telescope.

## Consequences

- "MVP done" is judged on a mission running live from countdown until it is Ended, not on a handoff to tracked orbit data.
- Historical orbits for uncataloged stages and ships come from Jonathan McDowell's GCAT, which gives approximate values and marks some as guesses.
- Measured ascent and booster-return data still depends on permission from the launch provider.
- The orbit-data job must not keep requesting vehicles that never receive data: CelesTrak blocks callers that generate repeated "not found" responses.
