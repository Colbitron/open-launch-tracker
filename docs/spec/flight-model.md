# Flight model

The flight model is a TypeScript library that turns a mission's plan into Predicted trajectories. It depends on neither the 3D engine nor Convex. ("Flight model" is the library's name; the thing it describes is a mission.)

## Inputs and output

Inputs:

- The mission's events and their mission-clock times.
- The vehicle profile for the mission's rocket.
- The launch site, launch direction and target orbit. The target orbit may be left out where every vehicle with an end point is a booster whose end is not on an orbit, as for NROL-97, whose second stage's orbit no source gives and which is published with no trajectory rather than an invented orbit.
- Each vehicle's end point: a landing site, a droneship, a splashdown zone, or an orbit.

Output, for each vehicle: a trajectory made of phases and time-tagged positions against the mission clock. Each phase names its reference frame (Earth-fixed for ascent and landing, Earth-centered inertial for orbit), and every position is labeled Predicted.

Trajectories are computed once on our side and published as files. The browser only plays them back. A change in T-zero needs no recalculation.

## Acceptance bar

A trajectory built from the plan is accepted when:

- every event falls at its published mission-clock time, or, where the mission record takes an event's time from measured data rather than the plan, as Artemis I's and II's take Orion's deployment and their upper stages' second burns, at the record's time, with the plan's time kept beside it in the record;
- it starts at the launch pad;
- it ends exactly at a fixed site (pad, landing zone, catch tower), approximately at a droneship, on the target orbit for an orbital vehicle, on its departure orbit for an upper stage whose last burn leaves Earth's orbit, such as Roman's second stage, or leaves it on a high orbit far from circular given the same way, as Artemis II's upper stage's does, by its C3, perigee and inclination (the `departure-orbit` end and its C3 tolerance of 0.001 km²/s², which is tighter than the existing orbit checks, weakens none, and proves only that the solver hit its target), and by its ascending node within the tolerance the record gives where it gives one, as for a target orbit (Roman's tolerance is 0.001°, about 69 m), or, where the record gives a state the orbit passes through, as Artemis I's and II's give Orion's first measured state at its deployment, by the trajectory being at that state then, within the tolerances for where phases meet, and at its last separation, at that event's time, for a vehicle whose sources follow it no further, such as Falcon Heavy's expended center core, since an estimated fall proved beyond the bar;
- between those points it is physically plausible: no jumps in position or speed, and never below the surface.

We state no accuracy figure, because we have no measured data to compare against. When better information exists, use it.

A trajectory changed by a hand correction, such as Flight 15's diverted booster, keeps the first, second and fourth conditions. Its end point is the corrected one, marked approximate.

A followed payload's trajectory is Tracked, and is not built from the plan, so it is judged only where the plan reaches it:

- every event of the payload from its deployment on falls at its record's time;
- where the record gives the state its carrying vehicle is aimed at at the deployment, as Artemis I's and II's give Orion's first measured state, it starts at that state, within the tolerances for where phases meet, in place of starting at the launch pad;
- where the payload returns and its measured data ends before it is down, as Orion's ends just before entry interface, the rest is Predicted: it begins at the last measured state, within the same tolerances, is physically plausible as the fourth condition has it, and ends on the sea at its splashdown's time, approximately at its splashdown point, which like a droneship's is known only roughly, within the droneship's tolerance of the point the record gives and marked approximate.

The Tracked part's own plausibility is not judged. The fourth condition's rules describe what the builder makes from a plan: points at most 120 s apart, and a coast held to Earth's gravity. Measured states far from Earth are hours apart and need no more, and near the Moon they follow the Moon's pull, 1.4 m/s² at Artemis I's closest state, seven times the tolerance; both rules would refuse them honestly. What holds the Tracked part is how its states are chosen: as few as keep its curve, as published, within 10 m of every state the source gives (`statesToPublish`). A test holds the published curve within 10 m of every state the data files keep. The states left out are not in the repository, so no test holds the curve to them.

The numeric tolerances hold a trajectory to its own published events and to physics, not to the webcast; judging a replay by eye against the webcast is a separate step.

| Tolerance | Value | Reason |
| --- | --- | --- |
| Event off its published time | 1 ms | One step of the file's rounding of times; an event a second late fails. |
| At a fixed site, start or end | 1 m | Built starts and ends are exact, and the file's rounding moves them 0.06 m at most. |
| At a droneship | 2 km | Fidelity to the table: how closely the built landing must hit the typical position its row gives, not where the ship really sits, which the row's own stated uncertainty describes (see "Landing positions"). |
| At rest | 1 m/s | Built starts and ends are at 0 m/s, after the file too. |
| Orbit's perigee and apogee altitude | 20 km | Earth's oblateness swings the osculating orbit about the published mean one, by up to 10.9 km on Flight 15's coast; the rest leaves room for other orbits. |
| Orbit's inclination | 0.2° | The same swing is 0.019° on Flight 15's coast. |
| Departure orbit's C3 | 0.001 km²/s² | The builder's coast and the check count C3 in the same field, with Earth's oblateness, where it is constant along a coast, so the check can catch only a fault in the burn's solve or the file's rounding: a C3 check on a solved burn tests the solver, not the physics. The value is 1,000 times the solver's own tolerance, 0.000001 km²/s², and about 50 times the most the file's rounding can move C3 at a departure's end, about 0.00002 km²/s². A departure orbit's perigee and inclination are held by the orbit's two tolerances; its apogee, a million kilometers out where the Sun's pull rules, is not held. |
| Gap in position where phases meet | 10 m | Built phases meet exactly. After the file, rounding positions can part them by up to 0.17 m, so any larger gap is a fault. Every built point is on a whole millisecond, so the file's rounding of times moves none, except a solved instant, an aimed burn's cut-off or a capsule's parachute opening, neither of which changes frame; `packages/site/published-points.test.ts` holds that no built point is moved by the rounding of its time more than the rounding of positions can move it, 0.087 m. A solved instant that changed frame would move its point by Earth's rotation times its distance from the axis. |
| Change in velocity where phases meet | 1 m/s | Built phases meet exactly; rounding leaves 0.001 m/s. |
| Widest point spacing, Earth-fixed phase | 10 s | With the acceleration limit, bounds a point out of line; the builder uses 2 s. |
| Widest point spacing, inertial phase | 120 s | Twice the builder's 60 s, where interpolation strays from an orbit by about 6 m. |
| Acceleration in an Earth-fixed phase | 100 m/s² | About 10 g, above any launch vehicle's burn or entry; Flight 15's hardest is 47.6 m/s² after the file's rounding (47.4 as built), on the corrected booster's last 1.05 s of boostback burn, where the planned booster's is 47.5 after the file. |
| Difference from gravity in an inertial phase | 0.2 m/s² | Covers drag up to the builder's 0.1 m/s² entry threshold, oblateness and the file's rounding; Flight 15's worst is 0.114 m/s². The rounding grows as one over the square of the spacing: an inertial stretch of 0.5 s fails after the file, one of 1 to 1.5 s can, and one near 2 s can on unlucky rounding, though Flight 15's 2 s stretch from main engine cutoff to hot staging is at 0.029 m/s². |
| Below the WGS 84 ellipsoid | 120 m | Sea level lies up to about 110 m below the ellipsoid, and there is no terrain model. |
| Vehicles apart before they separate | 1 m and 0.1 m/s | Vehicles flying together get the same points, so they coincide exactly. |

`ACCEPTANCE_TOLERANCES` in the flight-model library holds these numbers, and changes with this table. The precise rules are in the flight-model library's `src/acceptance/`.

These conditions are the flight model's permanent tests. The general test policy is in [operations.md](operations.md).

## Vehicle profiles

- Profiles are hand-written files in the repo, compiled from published figures, with a source noted for each number. Contributors can correct them.
- One profile covers every vehicle of one rocket type flying one kind of mission.
- A person copying published figures is allowed. Automated reading of a stream is not.
- MVP profiles: Falcon 9 with a droneship landing, Falcon 9 with a return to the launch site, Falcon Heavy, Starship, and SLS. Add a variant, such as an expendable Falcon 9, when a mission first needs it.
- A profile may have some of its vehicles fly on together after a separation, as Falcon Heavy's center core and second stage do after its side boosters leave, and may tell vehicles of one kind apart by role, as its side boosters and center core, all boosters; a mission record names each such vehicle's role. Both were made to build the Falcon Heavy profile, with vehicle ids by role: [GLOSSARY.md](../../GLOSSARY.md), "Role".
- SLS can be written mostly from NASA's Artemis II press kit, which gives time, speed and altitude per event. Its figures are read from a graphic, and the kit's text and graphic disagree: Artemis II's graphic (page 13) agrees with its text within seconds through core stage separation but not after, and Artemis I's graphic (page 15) is of an older plan and is not a source for times. No flown time, speed or altitude of the climb is published for either mission. The profiles take each event's speed and altitude from the graphic, and the records take each event's time from the kit's text, but for three events of each mission and one more of Artemis II's. Orion's deployment is at Orion's first measured state, the start of NASA's measured data of Orion. The upper stage's second burn, its start and end (second engine start 2 and second engine cutoff 2), is derived from that state, since the stage is aimed to arrive at it, at the RL10's published thrust. Artemis II's first burn's end (second engine cutoff 1) has no time in the kit and is an estimate. Each keeps the plan's time beside it, where the plan has one. The core stage's long burn, from the launch abort system's jettison to its cutoff, is flown at steady thrust through the two states the profile gives for those events, which the profile's phase asks for (`"thrust": "steady"`), so that the thrust the trajectory implies, which the models are pointed along, is close to a stage's ([3d-view.md](3d-view.md), "SLS and Orion").
- An SLS profile also holds the figures of Orion's entry and descent under parachutes, from which its Predicted trajectory is flown from its last measured state to its splashdown: the altitudes at which its parachutes open, from NASA's kit and posts, and estimates of the capsule's drag and lift.
- SpaceX profiles are estimates, since SpaceX publishes event times only.
- If a mission has no published timeline, use the profile's typical event times with the best available T-zero, and say on screen that typical timing is in use.

## Followed payloads before measured data

A followed payload is Predicted on its insertion orbit from deployment until measured data arrives, then Tracked. For Dragon that gap has been ten hours or more.

Where measured data starts at the deployment, as NASA's of Orion does on Artemis I and Artemis II, where the record takes the first measured state as the deployment, the payload is Tracked from its first point, and nothing is Predicted before it.

Where measured data starts shortly after the deployment, as Roman's does 25 s after it, the first measured state is projected back to the deployment and is Tracked: the payload's path is one Tracked trajectory from the moment it leaves the rocket, smooth from its deployment; the glossary's Tracked allows a position projected back as well as forward. How it is flown back is in the flight-model library's `src/horizons/tracked-positions.ts`. "Shortly after" is at most 120 s, the project's figure (`MAX_FLIGHT_BACK_SECONDS`): measured data that starts later is not flown back, and the payload is Predicted from its deployment until it starts, as for Dragon above. That is not built, so publishing refuses such positions.

## Canonical events

SpaceX words the same event many ways ("Boostback burn starts", "Boostback Burn Starts", "Boostback burn begins"). The flight model defines one canonical name per event, and the data folder holds a mapping from every wording seen to its canonical name. Each canonical event also records whether a trajectory carries it, because timeline entries such as propellant loading or a return check are events on the mission clock but not of a vehicle's motion, and whether vehicles separate at it. The list covers the descriptions in the timelines of SpaceX's missions from 2025-07-18 onward. An unmapped description is reported to the maintainer and does not break the mission.

## Launch direction and target orbit

For an Upcoming mission, in order:

1. Use the most recent similar mission that has measured orbit data: same pad and same mission family, such as the same Starlink group, launched no more than 90 days before it.
2. Otherwise use the table of known orbits in the data folder.
3. Otherwise show the ascent only as far as staging.

Rules 1 and 2 are built for an Upcoming Falcon 9 whose booster lands on a droneship, rule 1 for Starlink groups only and from each payload's first official element sets, and the generation job applies the three rules in order. Rule 1 is also built for an Upcoming Starship whose booster and ship are both to be caught at the launch site (SpaceX's return site "Mechazilla", each stage's last event a catch), the one end the Starship profile flies: it takes the newest earlier Starship flight from the same pad within 90 days that has a measured orbit, and only where the two deploy the same Starlink group (from Launch Library 2's mission name), have the same return site, the same events after liftoff, and deorbit burns that start within 10 minutes of each other; an older flight is never taken over a newer one that differs. The measured orbit is from official first element sets where they exist, and otherwise from SpaceX's post-deployment figures ("CelesTrak" in [data-sources.md](data-sources.md)). The page names the flight the orbit came from, as for a Falcon 9; rule 3 is for an Upcoming Falcon 9 or Starship whose record gives no orbit and that neither rule 1 nor rule 2 gives one. A live mission needs a trajectory, and an ascent drawn only to staging counts as one, rather than waiting for a hand-entered orbit or overlay. The booster and the second stage, or Starship's booster and ship, are drawn together from the pad to stage separation, Starship's hot staging, with the vehicle profile's shared ascent, and end there (a planned end of the kind `drawn-to-separation`); their later events are listed and not drawn, and no target orbit, fall or landing is invented. The heading is an estimate whose range is the pad's usual half of the compass, from a table in the data folder ([data/README.md](../../data/README.md)), at the half's middle, or, where Launch Library 2 gives the orbit type as sun-synchronous or polar, at the heading of a direct ascent into such an orbit at 500 km that lies in the half; every point but the first is marked approximate. The mission page says it in one line, "Drawn only as far as staging, on a heading estimated only as southward; the rest of the flight is not drawn." ([site.md](site.md), "Pages"). Such a trajectory is held to the acceptance bar's conditions that still apply to a trajectory cut at a separation: its events up to the cut at their published times, the start on the pad, no jumps and never below the surface, and the vehicles together until they separate; its end is not judged, since it is not the vehicle's end.

After launch, correct the carrying stage's Predicted orbit from the payloads' measured orbit when it arrives. For a generated Starship to be caught, this starts while it flies: once the in-flight upgrade has SpaceX's post-deployment figures for its payloads ([data-sources.md](data-sources.md), "CelesTrak"), Convex's publisher lays in, at each publish, a launch direction from the pass the figures put the pad on at its T-zero, the figures' orbit as its target, and both stages caught at the pad, in place of whatever was laid in before launch, an ascent drawn only to staging or a borrowed orbit, which it keeps as the orbit corrected from. The stored record is not changed, the trajectories stay Predicted, and where the build fails the acceptance bar the published course is kept.

For a past mission, use its own payloads' measured orbit where one exists, and GCAT's approximate orbit otherwise. The first is built for a flown mission whose payloads' measured orbit, from their first element sets, the CelesTrak job keeps: Convex's publisher replaces its second stage's target orbit with it after liftoff, keeps the launch direction, and the trajectories stay Predicted; a hand-written record opts in by giving its launch's designator, as Starlink Group 10-42's does and Starship Flight 15's does not. It is used only where the element sets' median epoch is within 7 days after T-zero, and the page says so in one line ([site.md](site.md), "Pages"). GCAT's is not built yet. Until a past Falcon 9 generated from history has one of the two, it is drawn by rule 3, as a past Starship generated from history is, only as far as staging, and the rest of its flight is not drawn ([milestones.md](milestones.md), row 5). Roman's parking orbit is a recorded exception: GCAT gives one, and the record keeps the builder's instead, naming GCAT's figure and why it differs, since the builder cannot fly GCAT's figure within the acceptance bar and Roman's departure, the part NASA measured, stays exact. For Roman, take the direction from the first positions in the Horizons data; for Artemis, from the plane of Orion's first measured state in NASA's measured files, turned by Earth's orientation at T-zero from Horizons. Where no source gives a heading, only a quadrant in words, such as NROL-97's "north-easterly", use the quadrant's middle as an estimate with the quadrant as its range, mark approximate every position that heading shapes, and have the published mission file say that the launch direction is known only as that quadrant, so that the mission page can say so in one line ([site.md](site.md), "Pages"). The marking applies to the climb and to the boosters' flight back.

## Landing positions

Fixed sites are exact and are listed in the data folder. That is a rule for trajectories, which end exactly at a fixed site; how well each site's coordinates are known, from a few meters to about 100 m, is stated in its entry.

No provider publishes where a droneship sits for a given mission. The public figures are planning areas in SpaceX's radio-license filings, a center with a 75 km radius, the newest from 2023; for one kind of mission they and the press differ by 20 to 40 km, and the commonest missions have no published position at all. So a droneship's position is taken from a small table of typical positions in the data folder, one row for each pad, kind of orbit and direction flown, each with a stated uncertainty, and marked approximate; the page shows the viewer the uncertainty with the position. The radii are about 40 km where a filing exists, 75 km where only the filing's box does, and unknown otherwise.

The rules for the table:

- each row says whether it rests on a published figure or an inference, and what it rests on;
- a row with no published position places the ship along the mission's launch direction, at Launch Library 2's default downrange distance for the ship, and is inferred, with its uncertainty unknown;
- the 2 km droneship tolerance of the acceptance bar is fidelity to the table, how closely the built landing hits the row's position, and says nothing about the real ship;
- the radii are read strictly, as below;
- a published row's position is its center, where the ship is placed and the builder brings the booster, not the center's distance along the mission's derived launch direction: Coast Guard hazard areas for such missions lie around the center. `data/droneship-positions.json` gives the evidence.

The 40 km comes from the research behind the table: in its best-evidenced rows, independent published figures differ by 20 to 40 km, while a filing's own area has a 75 km radius. So:

- a row gets 40 km only where at least two independent published positions for it exist and lie within 40 km of the position entered, and the row names them;
- a row resting on one filing, or on filings that share one center, gets 75 km, the filing's radius; a distance or a place name in the press is not a position and does not count;
- an inferred row's uncertainty is unknown.

A mission record's droneship end carries the position, its uncertainty and its basis, so that the published files can carry them to the page.

## First proof

Starship Flight 15 was the first proof. Its events are entered from SpaceX's mission detail file for `starship-flight-15`. Known facts: T-zero 2026-11-13 22:47:36 UTC; the launch went southeast from Pad 2, where both stages were to be caught; the booster's catch was called off in flight and it came down in the Gulf off Texas, position approximate; the payload batch of 26 Starlink satellites was measured at roughly 264 by 277 km and 30.5 degrees (derived in the [mission record](../../data/missions/starship-flight-15.json), where the choice of conversion method moves the altitudes by up to about 4 km); a coast of about 22 hours was planned. On 2026-11-14 the ship was caught by the launch tower at Starbase at about 21:20 UTC, the minute of its planned catch, by reports that give no flown time to the second.
