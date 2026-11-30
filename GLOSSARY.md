# Open Launch Tracker

The language for showing where launch vehicles and spacecraft are, live and in replay, and for saying how each position is known.

## Language

### What flies

**Mission**:
A whole endeavor built around one launch, such as Starship Flight 15 or Artemis II.
_Avoid_: Flight (SpaceX uses it as a mission name), campaign, launch (that is one part of a mission)

**Upcoming**:
Said of a mission that has not yet lifted off.
_Avoid_: Scheduled, planned, future

**Active**:
Said of a mission between T-zero and the point where we stop refreshing it.
_Avoid_: Live (that describes viewing, not the mission), ongoing, in flight

**Ended**:
Said of a mission we no longer refresh; it remains available as a replay. The operator may still consider the mission ongoing, and the site says so when that is the case.
_Avoid_: Complete, finished, archived

**Launch**:
The liftoff and ascent of a mission. A mission has exactly one launch.
_Avoid_: Liftoff (that is an event), flight

**Vehicle**:
Anything that flies independently, such as a Super Heavy booster, a ship, a Falcon 9 second stage, Orion or the Roman Space Telescope. A rocket is several vehicles.
_Avoid_: Object, craft, rocket (when one vehicle is meant)

**Rocket**:
The vehicles of one launch that are not payloads, its boosters, upper stages and ships, named together by their type, such as Falcon 9, Falcon Heavy, Starship or SLS Block 1. A mission has one rocket, named as its mission record names it; a mission generated automatically takes the name SpaceX's mission list gives.
_Avoid_: Vehicle (that is one of its parts), launcher, stack

**Body**:
A natural object the view can be centered on, such as the Moon; not a vehicle. A body's positions come from an ephemeris of it, not from measurements of a vehicle, so they carry no label: neither Predicted nor Tracked describes them.
_Avoid_: Vehicle, object, celestial (as a noun), planet (the Moon is not one)

**Role**:
Which of a rocket's vehicles of one kind a vehicle is, where vehicles of that kind fly differently, such as a Falcon Heavy's side booster or its center core, both boosters. A vehicle profile names its roles, and a mission record gives each such vehicle its role.
_Avoid_: Strap-on booster (Launch Library 2's word for a side booster), slot, type. A core, the plain word for one of the three first-stage bodies, is not a role: the role is side booster or center core

**Payload**:
A vehicle that a rocket carries in order to deliver it, and that leaves the rocket at a deployment. A crew capsule is a payload. A rocket's own stages are not payloads.
_Avoid_: Cargo, satellite (not every payload is one)

**Followed**:
Said of a payload that we keep showing after its deployment. By default crew and cargo capsules and single primary spacecraft are followed; payload batches never are.
_Avoid_: Tracked (that describes how a position is known), monitored

**Deployment**:
The event at which a payload leaves the vehicle that carried it.
_Avoid_: Release, separation (that is for stages)

**Payload batch**:
A set of payloads deployed together to join a constellation, such as a group of Starlink satellites. A batch is shown once at its deployment and has no trajectory afterwards.
_Avoid_: Constellation (that is the whole fleet), stack

**Vehicle profile**:
The typical altitude, speed and event timing of each vehicle of one rocket type flying one kind of mission, such as a Falcon 9 whose booster lands on a droneship. A Predicted trajectory is built from a vehicle profile and a mission's event times.
_Avoid_: Flight profile, template, preset

**Reviewed**:
Said of a mission whose record a person has checked whole, as every mission written by hand is. A mission generated automatically, from history or before it flies, is not reviewed, and its page says so.
_Avoid_: Hand-checked, verified, checked

### Where and when

**Trajectory**:
One vehicle's path over time. Before vehicles separate, their trajectories coincide.
_Avoid_: Track, route, flight path

**Phase**:
A named stretch of a trajectory with one kind of motion, such as ascent, boostback, coast, entry or landing.
_Avoid_: Stage (a stage is a vehicle), leg, segment

**Event**:
A named moment on the mission clock, such as hot staging or main engine cutoff.
_Avoid_: Milestone, step

**T-zero**:
The moment of liftoff. Before launch it is the planned moment; after launch it is the actual one.
_Avoid_: T0, launch time, NET

**Launch site**:
The pad a mission's launch lifts off from, named as the data folder's list of sites names it, such as Space Launch Complex 40, Launch Complex 39A or Starbase Pad 2.
_Avoid_: Launch location (Launch Library 2's location holds several pads), spaceport, launch complex (part of some sites' names, not a term of ours)

**Launch direction**:
The way a launch leaves its pad, given as a heading: an angle clockwise from north, over the ground or in the inertial frame. Where no source gives a heading, only a quadrant of the compass in words, such as the press's "north-easterly" for NROL-97, the heading is an estimate, the quadrant's middle, every position it shapes is marked approximate, and the mission page says the heading is known only as that quadrant, "northeasterly" for 0° to 90°. Where no source gives even a quadrant, as for an Upcoming mission drawn only as far as staging, the estimate's range is half of the compass, the pad's usual one, and the mission file says the heading is estimated only as that half (`launchDirectionEstimatedAs`), which the page words as "southward" for 90° to 270°.
_Avoid_: Azimuth in copy (the data files' keys keep it), bearing, course, launch angle

**Mission clock**:
Time measured from T-zero, negative before liftoff and positive after. Every trajectory and event is placed on it.
_Avoid_: Mission elapsed time, MET, countdown (that is only the negative part)

**Hold**:
A pause in the mission clock before liftoff, after which the countdown may resume.
_Avoid_: Pause, delay

**Scrub**:
The canceling of a launch attempt before liftoff. The mission remains upcoming and gets a new T-zero later.
_Avoid_: Abort (that happens after liftoff), cancellation

### How a vehicle's part ended

**Outcome**:
A report, from a named source, of how a launch attempt or a vehicle's part in a mission ended: a scrub, or as planned, not as planned or lost. The site never infers one from a Predicted trajectory.
_Avoid_: Result, fate, success, failure (they judge a mission rather than say what was reported)

**As planned**:
Said of a vehicle reported to have reached the end its plan gave it. That end is its last planned event, such as a catch, a landing or a docking, and the event names it; the outcome does not.
_Avoid_: Caught, landed, recovered, expended, splashed down, docked (each is one way of ending, not an outcome), nominal

**Not as planned**:
Said of a vehicle reported to have ended otherwise than planned without being lost, such as a booster diverted to an intact landing elsewhere. Where it ended is shown by its corrected trajectory.
_Avoid_: Diverted, off-nominal, partial success

**Lost**:
Said of a vehicle reported destroyed or failed before its planned end.
_Avoid_: Failure as the outcome's name (it judges the mission; a vehicle that fails is plain English), crashed, exploded, expended (an expendable stage that ends as planned is as planned)

### How it is viewed

**Live window**:
The part of a mission, from one hour before T-zero until the last planned event of its boosters, stages and ships, in which the site refreshes fast.
_Avoid_: Launch window (that is the period in which liftoff is allowed)

**Live**:
Viewing a mission at the present moment on its mission clock.
_Avoid_: Real-time, now

**Replay**:
Viewing a mission at any chosen past moment on its mission clock. The past of an Active mission can be replayed, as can the whole of an Ended one.
_Avoid_: Playback, recording, history

**Preview**:
Viewing a mission at a chosen moment later than the present on its mission clock. A preview shows the plan, or for a Tracked position the projection from its last measurement; nothing in it has happened. Only a mission that can be viewed live has one; an Ended mission is all replay.
_Avoid_: Forecast, look-ahead, future (a preview promises nothing), prediction (Predicted says how a position is known)

**Place left**:
Where a viewer left a mission, so that coming back to it puts them back there: whether the clock was live, running or paused, the moment on show unless it was live, the replay speed, the view center and the camera's zoom and angle about it. The browser keeps one per tab for each of the three missions most recently left, for 24 hours after it was last on show, and the code and the site README call it a place.
_Avoid_: Position (that is a vehicle's), state, session, bookmark, saved view

**Place (along the timeline)**:
A spot along the timeline, as a number from 0 at its start, the earliest moment it shows, to 1 at its end; the timeline's scale maps each place to a moment on the mission clock and back. The timeline's code calls it a place, as the code that keeps a place left calls that one; a place left is where a viewer left a whole mission, not a spot on its timeline.
_Avoid_: Position (that is a vehicle's), offset, fraction, progress

**Out of view**:
Said of a vehicle with a position that the viewer cannot see in the 3D view: its marker is behind Earth or the Moon, as the camera sees it, or outside the part of the canvas the interface leaves free, which is off the window's edge or under the panel, the replay controls or the sheet. While Earth is the view center the page says so in a notice with a button that makes the vehicle the view center; the camera never moves by itself once the page is open. The one choice made for the viewer is the view center a mission page opens on, made once, before the viewer has touched anything: the one vehicle still flying, or the Sun-Earth L2 point where that vehicle is drawn about it and nearer it than Earth, or else the whole Earth (packages/site/README.md, "View centers"). With the Sun-Earth L2 point as the view center nothing is said to be out of view, since nothing at L2 can hide a vehicle from the camera. With the Moon as the view center the notice is there, as with Earth, and a vehicle whose marker is behind the Moon, as the camera sees it, is out of view as one behind Earth is, since the warning makes sense about a body such as Earth or the Moon.
_Avoid_: Off-screen (a vehicle behind Earth is on the screen), hidden, occluded, lost (that is an outcome)

### How a position is known

**Predicted**:
A position computed from the mission plan, with no measurement of that vehicle.
A trajectory changed by a hand correction stays Predicted, and is approximate from where it departs from the plan. A correction may take a time read by eye from a webcast's mission clock; that time is all it takes from the webcast, and the flight model still computes every position. A path computed onward from a measured state to a planned end, such as Orion's entry after NASA's data ends, is Predicted. Reconstructed stays reserved.
_Avoid_: Simulated, estimated, modeled

**Tracked**:
A position derived from measurements of that vehicle, including one projected forward from the last measurement, or back from the first to the vehicle's deployment, as Roman's first measured state is projected back 25 s to the moment it left the rocket, so that its path is smooth from its deployment (docs/spec/flight-model.md, "Followed payloads before measured data").
_Avoid_: Real, live, actual

**Reconstructed**:
A position derived after the fact from numbers shown on a launch webcast. Reserved; not used until permission to read webcasts exists.
_Avoid_: Extracted, scraped

### Who runs it

**Maintainer**:
The person who runs the project's deployments, receives its alerts and approves production deploys and anything that would cost money.
_Avoid_: Owner, admin, operator (an operator flies a mission)
