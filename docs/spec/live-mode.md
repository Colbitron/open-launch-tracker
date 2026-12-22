# Live mode

Live mode runs with nobody at a console. It shows Predicted trajectories on the real mission clock and replaces them with better data as it arrives.

## The live window

A mission's live window runs from one hour before T-zero until the last planned event of its boosters, stages and ships. Fast polling and fast publishing happen only inside it. A long-running Active mission such as Roman is outside its live window and is refreshed slowly.

## How it works

1. Before launch, our job computes the mission's Predicted trajectories and publishes them as a file.
2. The browser downloads that file once and animates it locally against the mission clock.
3. Our job publishes a small status file. The browser re-reads it every 5 seconds inside the live window and every 60 seconds outside it.
4. After the mission, the replay is rebuilt from the best sources; see "Best source wins" in [product.md](product.md).

The status file carries only what the browser cannot work out for itself:

- T-zero, and how precisely it is known: to the second, or only to the minute;
- whether the clock is in a hold, and the clock value it is held at;
- the mission's lifecycle state and any reported outcome: a scrub, or for each vehicle whether its part ended as planned, not as planned or lost;
- which timing source is in use;
- which trajectories have been upgraded since the browser's copy;
- when each source last answered.

Delivery is by polling a cached file; see [ADR 0001](../adr/0001-viewers-read-published-files-only.md). The numbers above are starting values.

A cache's `Date` and `Age` leave the present known only within bounds, which narrow as the page reads the status file. The page's present moves toward the lower bound at most a fifth faster or slower than real time, so that the mission clock and the vehicles never leap: a page 4 seconds behind catches up in 20 seconds, a second ticking every 833 ms. The present goes to a response's lower bound at once only at the first response, and where a response's bounds miss what is held, meaning a clock was set, and its lower bound lies more than 2 seconds from what is shown (`packages/site/src/lib/mission-page/server-time.ts`).

A viewer is not held at live. The moment on show can be moved back, into a replay of what has happened, or ahead, into a preview of the plan as far as the plan reaches: its last event or the last point of a trajectory, whichever is later. The page says which of the three is in force, and in a preview says plainly that the moment has not happened and that what is shown is the plan.

## Timing sources, in order

1. SpaceX's countdown file.
2. Launch Library 2's scheduled time, with the site saying that scheduled timing is in use. It is not tried while the countdown file gives a state the rules do not recognize, which may be a hold or a scrub that Launch Library 2 cannot show ("Detection rules, version 1").
3. Neither available: show "live timing unavailable" and stop the animation. Never guess.

## Holds, scrubs and failures

- **Hold:** show the clock stopped at its held value. When the countdown resumes, the status file carries the new T-zero. Because the countdown file is read once a minute until the last three seconds, a hold can reach viewers up to a minute late.
- **Scrub:** the mission stays Upcoming and gets a new T-zero when one is published. No replay is created for the attempt.
- **Failure after liftoff:** we have no live measurement, so a Predicted trajectory keeps animating until a source reports the loss. The sources for outcomes are Launch Library 2's status, which can lag by minutes, and SpaceX's `missionStatus` field, which has lagged by hours. When a loss is reported, stop that vehicle, mark the outcome as reported, and mark the time and place as approximate. When Launch Library 2 reports a vehicle's landing attempted and not successful, or the launch's status "Launch Failure", the publisher draws that vehicle only as far as staging and the mission file says what was reported and by whom (`reportedNotSuccessful`), for hand-written and generated missions, Active or Ended. Nothing more is published: an unsuccessful landing does not say whether the vehicle was destroyed or came down intact elsewhere, so no loss, time or place. A landing whose success is not given is no report, and a partial failure, which names nothing, is not acted on. A hand correction or outcome in the record wins, and the vehicle's course comes back if Launch Library 2 later corrects its report. A change of the report has the publisher check each mission matched to the launch again at once, an Ended one too.
- **A changed plan,** such as a booster diverted from its catch to an intact landing elsewhere: shown as planned until corrected afterwards, with the corrected end point marked approximate. Once corrected, the vehicle's outcome is not as planned.
- **A vehicle as planned:** when a source reports that a vehicle reached the end its plan gave it, the page is to say so beside that end's event, with who reported it and when, to the precision given. Its trajectory stays Predicted and its events keep their planned times, since the report says only that it got there.
- **A viewer in a replay or a preview:** the plan moves with T-zero, so a new T-zero leaves the moment on show where it is on the mission clock, and it is judged against the new present: a preview stays one while its moment is still to come.

How SpaceX's countdown file behaves through a hold and a scrub has not been observed. Through a liftoff it kept giving its T-zero, unchanged and unpaused, for about two hours ([data/snapshots/recordings/ussf317-liftoff](../../data/snapshots/recordings/ussf317-liftoff)). The rules below were written before any recording, so that the status composer could be built.

## Detection rules, version 1

Guesses, from the fields' names and from Flight 15's copy of the countdown file saved after its liftoff, which still gave its T-zero with `TZeroPaused` false hours later. None of these rules has been checked against a real hold or scrub. They do not all fail toward "live timing unavailable": "Worst outcomes" below says which fail toward a wrong clock. A combination of fields they do not recognize gives "live timing unavailable"; the publisher alerts the maintainer once for each reason and records what was not recognized with the mission's last compose. A liftoff these rules only assume is not shown until Launch Library 2 reports the launch (option E, below). A scrub they infer is never published as an outcome, since the countdown file reports none; where it is of the current T-zero, the status file gives live timing unavailable and the mission stays Upcoming, even if Launch Library 2 reports a launch at that T-zero. The code, its names for the rules and its constants are in `packages/convex/src/live-timing/`.

The countdown file is read from the newest read that gives the mission's entry, together with the reads before it, in the order their requests were started.

| Rule | Rests on | Concludes | A recording would settle it by showing |
|---|---|---|---|
| Too old | When the newest read's request was started | Not a timing source once it is 21 minutes old (a starting value: two reads missed and a minute); from an hour before T-zero, where the file is read every minute, once 3 minutes old (a starting value). It measures the age of our request, not of the content SpaceX's host served | Reads keeping their cadence through a launch, and how old the content served is |
| Stale | `TZeroStale` true | Not a timing source | `TZeroStale` true while the file was behind. It has been `null` in every copy so far |
| No T-zero yet | `TZeroLaunchDate`, `TZeroPaused` and `TZeroValue` all `null` | Not a timing source; the next one is tried | Seen in every entry without a T-zero so far, none yet through a launch |
| Counting | `TZeroLaunchDate` set, `TZeroPaused` false | T-zero to the second, no hold. `TZeroValue` is not read | T-zero set and `TZeroPaused` false through a countdown with no hold |
| Hold | `TZeroLaunchDate` set, `TZeroPaused` true, `TZeroValue` from −172 800 to 0 | The clock held at `TZeroValue` seconds; T-zero stays the one planned until a new one is given. If `TZeroPaused` turns false again with that T-zero still given, the state is not recognized, and stays so until the file gives another T-zero: through liftoff and after it, live timing is unavailable, the page stops the animation, and Launch Library 2 is not tried, so even its report of a launch is not used. A single read with `TZeroPaused` true is enough | A hold with `TZeroPaused` true and `TZeroValue` the held clock as SpaceX or the press reported it. Another field, other units, a left-over value, or `TZeroPaused` false through a hold change it. So does `TZeroPaused` true used as a placeholder before the count starts, turning false with the T-zero unchanged: nobody knows whether the file does that, and if it does every such mission would go dark |
| A new T-zero | Successive reads giving different T-zeros | The newest is T-zero, as after a hold that resumes | How the file gives the new T-zero when a hold ends |
| Liftoff, taken | A read started at least a minute (a guess) after T-zero still giving it, with `TZeroPaused` false, at a T-zero first given by a read started before it, and never given beside `TZeroPaused` true, scrubbed, moved away from or cleared | Liftoff is taken as passed at T-zero. The read shows only that nothing in the file changed by then; it does not show that liftoff happened, so it is not shown as one until Launch Library 2 reports the launch (option E, below). Until such a read the clock runs on T-zero for at most 4 minutes (the project's choice), then live timing is unavailable | Reads after liftoff like Flight 15's copy. USSF-317's file did this, unchanged until about 2 hours after liftoff. A scrub that leaves T-zero unpaused and unchanged, a T-zero moved to the actual moment later, an entry removed, or another field set at liftoff changes it |
| Liftoff, reported (option E) | T-zero passed, the file counting and unpaused (the liftoff taken, or not yet taken in its first minutes), and Launch Library 2's matched launch at a launched status, "Launch in Flight", "Launch Successful", "Payload Deployed" or "Launch Failure", with `net` not still to come, and either `net` less than a minute from the file's T-zero, either way, or the file's T-zero inside the launch's Launch Library 2 window, or less than a minute outside it (the project's choice), for a window of 6 hours or less. Also after the file changed once liftoff was taken, by a pause or a T-zero cleared, with no other T-zero given since: then at the liftoff's T-zero (the project's choice) | A liftoff Launch Library 2 reported, at the file's T-zero to the second: the mission goes Active, then Ended by the rule in the library's `lifecycle.ts`. The countdown file stays the timing source. A hold, or a T-zero still to come, is the file's alone: its own hold and scrub rules keep precedence until the launch is reported. A `net` a minute or more away is not taken, as of another attempt, unless the window holds the file's T-zero; a window wider than 6 hours, or none, leaves the minute alone. The window is there because Launch Library 2 may keep `net` at the window's opening, as it did for NROL-136: `net` 12:16 to the minute, the countdown file's T-zero 12:23:56 | How Launch Library 2's status moves through a scrub, a hold and a failure, and whether it corrects `net` to the moment of liftoff before or after it reports the launch |
| Scrub, T-zero cleared | A read in the hour before T-zero X giving X, then a read started before X giving no T-zero, `TZeroPaused` and `TZeroValue` `null` too | A scrub of the attempt at X | A recorded scrub. One that leaves T-zero as it was, or gives a later one inside the window, changes it; so does a T-zero cleared for a recycle |
| Scrub, past the window | A read in the hour before X giving X beside a `PrimaryLaunchWindow` that holds X, then a read started before X giving a T-zero after that window's close | A scrub of the attempt at X. A new T-zero inside the window is only a new T-zero | The same. Flight 15's copy had no `PrimaryLaunchWindow` beside its T-zero; if that is usual, this rule never applies |
| Not recognized | `TZeroPaused` `null` beside a T-zero; `TZeroPaused` or `TZeroValue` set without one; a hold with no `TZeroValue` or one out of range; a hold that ended with the planned T-zero still given; a T-zero first given by a read started at or after it, which also leaves a mission whose kept reads begin after its T-zero, because the fetch job was down, not recognized; a T-zero the file had moved away from or cleared, given again, as by one old copy, until the file gives a T-zero not given before; T-zero cleared, or moved past its window, by a read started at or after T-zero, until the T-zero changes again; T-zero passed with no read after it; a scrubbed T-zero given again; after liftoff was taken, a read with another T-zero or a pause, unless Launch Library 2 then reports the launch ("Liftoff, reported"); a T-zero that is no instant the files hold; two reads started at the same moment that disagree | Live timing unavailable, with the reason. Each lasts until the T-zero changes, to one not given before where a T-zero was given again, and Launch Library 2 is not tried meanwhile | Which of these a real launch gives, so that each can become a rule. A scrub called during a hold that runs past T-zero is among them today |

`TZeroChanged` is not read: the reader drops it. A recording should show what it holds.

Launch Library 2's matched launch is tried as a timing source only when the countdown file is not a timing source and nothing in it went unrecognized. Its status is also read beside a countdown file that is the timing source, for "Liftoff, reported" above.

| Rule | Rests on | Concludes | A recording would settle it by showing |
|---|---|---|---|
| Too old | When the launch's query last answered | Not a timing source after 24 hours 5 minutes, or 65 minutes from an hour before `net`, or 2 hours 5 minutes from 3 hours after `net`, where the job asks hourly (starting values: two reads missed and the planner's five minutes). A launched status beside the countdown file's T-zero ("Liftoff, reported") does not age | Reads keeping their cadence through a launch |
| Precision | `net_precision` "Second" or "Minute" | `net` is T-zero, known to the minute, the project's finding for `net`; any other precision, or none, is not a timing source | The precisions Launch Library 2 gives a launch in its last hour |
| Scheduled | Status "Go for Launch" | T-zero is `net`. For 10 minutes (the project's choice) after `net` with no status saying the launch happened, the clock runs on it, whatever happened; then it is not a timing source | How soon after liftoff the status changes, and what it says through a hold and a scrub |
| Not firm | Status "To Be Determined" | Not a timing source | |
| Launched | Status "Launch in Flight" (id 6), "Launch Successful" (3), "Payload Deployed" (9) or "Launch Failure" (4), each by id and name, with `net` at or before the present | Liftoff at `net`. With `net` still to come, not recognized | Whether `net` is the actual moment of liftoff once launched. USSF-317's was, to the second |
| Not recognized | Any other status. The ids seen are "Go for Launch" (1), "To Be Determined" (2), "Launch Successful" (3), "Launch Failure" (4), "Launch in Flight" (6), "To Be Confirmed" (8), which stays not recognized, and "Payload Deployed" (9). A partial failure or a hold is in no saved answer, so neither id nor name is known, and neither is recognized | Live timing unavailable, with the reason | Which statuses a launch passes through, so that each can become a rule |

**Option E.** A mission timed by SpaceX's countdown goes Active once Launch Library 2 reports the launch, then Ended by the usual rule. It needs no extra requests and never shows a scrubbed rocket as flown. So "Liftoff, reported" above; and a liftoff once published as Active or Ended is kept from the status file published, through a lapsed read, a launch no longer matched or a countdown file changed after liftoff, and the mission goes on to Ended by the rule from its T-zero. The details of option E: less than a minute either way as the tolerance between the file's T-zero and `net` (not the same UTC minute, which would refuse a liftoff at 12:15:58 that Launch Library 2 reports at a `net` of 12:16:00 to the minute, and leave the mission Upcoming for good); the file's T-zero inside Launch Library 2's window for the launch, or less than a minute outside it, taken too, for a window of 6 hours or less, since Launch Library 2 may keep `net` at the window's opening; after the file changed once liftoff was taken, by a pause or a cleared T-zero and no other T-zero, a launch Launch Library 2 reports still taken, at the liftoff's T-zero; "Launch Failure" taken as a launch, so a failed launch goes Active then Ended as any other, its outcome not published (outcomes stay deferred past milestone 4); and a launched status never aging once beside the file's T-zero.

**Worst outcomes.** What a file that behaves otherwise than the rules guess would make version 1 show:

| If | Version 1 can show it | It fails toward |
|---|---|---|
| A late hold, or a scrub, leaves the file as it was, T-zero unchanged and `TZeroPaused` false | Yes: a minute after T-zero liftoff is taken as passed and stays so. Since option E it is not shown as flown while Launch Library 2 says "Go for Launch": the mission stays Upcoming, its clock running past T-zero, labeled planned | A wrong clock |
| Launch Library 2 gives a launched status in error, at the countdown file's T-zero, as for a late scrub its editors took for a launch | Yes: Active, then Ended by the rule, and kept so: a launch once published is not taken back | A wrong state, for good |
| The file does not show a hold at all | Yes: the clock runs through the hold | A wrong clock |
| A hold or a scrub while Launch Library 2's time is in use | Yes: the clock runs for 10 minutes past `net`, whatever happened | A wrong clock, for those 10 minutes |
| `TZeroValue` is in other units, or left over from earlier (Flight 15's copy, read hours after liftoff, gave −3496) | Yes, when `TZeroPaused` is true and the value is in range: a clock stopped at a wrong value | A wrong clock |
| T-zero is cleared for a recycle and the launch goes ahead | Yes: the scrub inferred is not published, but it withholds the timing, so the mission stays Upcoming with live timing unavailable while the launch goes on | Live timing unavailable |
| SpaceX's host serves a cached copy from before T-zero was set, or one read gives the entry blank in T-zero's last hour, as at a minute before it | Yes: a false scrub of the attempt is inferred, not published, and withholds the timing; then live timing is unavailable for as long as that T-zero is given, through the launch and after it | Live timing unavailable for the rest of the mission |
| The host serves old content to a new request | Yes, where the old content is the same T-zero the file still gives: "too old" dates our request, not the content, so it is taken as current, and it can keep a clock running through a hold. One old copy giving a T-zero the file had replaced gives live timing unavailable, and leaves the T-zero that replaced it given again too, so unavailable until the file gives a T-zero not given before | A wrong clock; for an old copy of a replaced T-zero, unavailable |
| A hold ends with the planned T-zero still given; a scrubbed T-zero is given again; T-zero is cleared or moved at or after T-zero; a T-zero is first given when it is already past; a T-zero the file moved away from or cleared is given again; Launch Library 2 reports a launch before its `net` | No | Live timing unavailable, for as long as the "Not recognized" row says |
| Anything else the rules do not recognize | No | Live timing unavailable |

## Matching a viewer's stream

Streams run 10 to 40 seconds behind reality, by a different amount for each viewer. The site shows true real time by default and offers a "match my stream" control that delays the display by up to about 60 seconds. Everything is stored against the mission clock, so the delay is only a display offset.

## Source state

A mission page shows the state of its sources while the mission is in its live window, such as "SpaceX timing: OK, updated 4 s ago". The same state for all sources appears on the status page; see [site.md](site.md). Alerts to the maintainer are in [operations.md](operations.md).

## Publishing cadence

Inside a live window, publish the status file on any change and at least every 5 seconds. Outside live windows, publish on change only. An outcome falling due is a change, so an Ended mission's status file is still published until every outcome its record holds is due: Ended means its sources are no longer polled. This keeps scheduled-function use inside Convex's free allowance.
