<!--
  The text view of a mission: its lifecycle state, T-zero and the mission
  clock, for each vehicle its phase, how its position is known, its
  altitude and its speed, and each event with its time and whether it has
  passed (docs/spec/site.md, "Text view"). It stands by itself: everything
  here comes from the mission's data and the flight-model library's
  sampling, none of it from the 3D view, so it reads the same when the globe
  cannot be shown.

  It is built from headings, a list of the vehicles with a description list
  of each one's readings, and a table, so a screen reader can move through
  it by structure. Nothing in it is a live region but one status, which
  says how copying a link went: the clock and the numbers change many
  times a second and are there to be read when wanted. What is worth
  saying as it happens is announced by ShownMission.svelte.

  The vehicles come first, so that on a narrow screen, where the text view
  lies over the globe as a sheet (src/lib/sheet.ts), their numbers are
  what is in view under the mission's name with the sheet at rest. Where
  the text view is narrow, under 40rem and in the 20rem panel of a wide
  screen, each vehicle is one row, which shows a short name for the eye
  alone (row-names.ts) while assistive technology is given the full one
  and every reading, and the reports and the standing notes stand after
  the rows and at the end; between those widths the vehicles are blocks,
  with their reports and the notes under them. Each
  vehicle that has a trajectory carries the choice of the view center, which
  the 3D view's camera stays with: a button beside its name, pressed while
  the vehicle is the center and pressed again to go back to Earth. It is
  the one control for the center. It is here because the vehicles are, so
  it needs no list of its own; it takes no line from the vehicles' numbers;
  and on a phone it is in the sheet, not over the vehicle it centers on. A
  click or a tap on a vehicle on the globe does what the button does, by
  the same function (ShownMission.svelte). Where the mission offers the
  Sun-Earth L2 point as a view center, each followed payload drawn about it
  has a second button beside the first, "L2", pressed while L2 is the
  center and pressed again to go back to Earth; its row also says how far
  the payload is from L2. Where it offers the Moon, each followed payload
  drawn about the Moon has a "Moon" button the same way, and its row says
  how far the payload is from the Moon's center and from its surface, and
  its speed relative to the Moon's center.

  Under 40rem wide the head keeps only the mission's name, with the button
  that passes on a link to the moment on show and, where there is a sheet,
  "More", which puts the sheet up and back down. Under the name stands the
  next event, on one line. The mission clock is read and not drawn there,
  the lifecycle state and how the mission is viewed are the first of the
  times, the units switch follows the times, and the standing notes stand
  at the end, so that the vehicles' rows come directly under the name and
  the list of events directly after them. Below 80rem the key to the marks
  stands at the end too, where the replay controls do not show it. What
  stands in one place on a narrow screen and in another on a wider one is
  in the page twice and drawn once, so that the order read is the order
  seen at every width.

  In a preview, where the moment on show is later than the live one,
  nothing it shows has happened, and it says so: once, plainly, under the
  mission's name, with how far ahead of live the moment is, which on a
  narrow screen is read and not seen, and is said in brief beside
  "Viewing" instead; in the name of
  each reading, which is the plan's, or, for a Tracked position, projected
  from its last measurement, which it shows; and in
  the status of each event the moment on show has reached and live has
  not, which is "Ahead of live" and never "Passed"; and in what is said of
  a vehicle the plan takes past the end of its trajectory ahead of live,
  which is said to be the plan's (vehicle-words.ts). What has been
  reported, such as a vehicle's loss, stays reported.

  Where the countdown stands is said under the mission's name whenever it
  is not simply counting (countdown-words.ts): in a hold, at which value
  of the mission clock, and that T-zero moves when it resumes; scrubbed,
  which attempt and according to whom, and that no countdown is running;
  or that live timing is unavailable, in the spec's words, with what the
  page then shows and that it carries on by itself. It is the first thing
  under the name at every width, since it says why the clock beside it is
  stopped or is not there. Scrubs of earlier attempts are a standing note:
  under the name from 40rem wide, and under T-zero, among the times, on a
  narrow screen, where the rows come first. In a hold T-zero is named as
  the one before the hold, and no moment is given a time of day.

  It says what the mission's data says and guesses nothing: an Upcoming
  mission with no T-zero to show has no mission clock here, and each of
  its vehicles is said to be where its trajectory starts, with no
  altitude or speed, which would read as the present's; a
  vehicle with no trajectory, such as a payload batch, is listed with what
  is known of it; a vehicle reported lost is said to be, from the reported
  time on, according to whom, and that the time and place are approximate;
  trajectories refused when the mission was taken in give no position, and
  the text view says so.

  A vehicle's outcome, lost, as planned or not as planned, is said from
  its own moment on and never before (text-view.ts, `outcomeSaidAt`), in
  three places. Beside the vehicle's name stands the outcome's name as the
  glossary has it, said as reported, which takes no line of its own. Under
  the vehicle's readings, which stay as they are, the report is said in
  full: for one as planned, the name of the end's event, then "as
  planned", who says so and when, and the event's planned time as the
  plan's. Where the vehicles are rows, and a sentence under one vehicle's
  readings would push the next vehicle's, or the list of events, out of
  view, the reports stand together after the vehicles, each with its
  vehicle's name, a loss's among them. And under the end's event in the list of events the same
  report stands again, in a row of its own that reads whole, so that it is
  found from either. A report changes nothing of the plan: the position
  keeps its label, and the event its planned time and its status.

  The list of events comes directly after the vehicles, before the times,
  on every screen. It scrolls within an area of its own, which follows the
  mission: it keeps the current event and the next one in view by itself
  until the viewer scrolls it, and then a button beside its heading makes
  it follow again (events-following.svelte.ts). In a wide screen's panel
  it has the room the panel has left under the rows, so that it is in
  view with no scroll of the panel. The table is whole inside
  it, and the keyboard reaches the area and scrolls it.

  Two rows of the list are marked (text-view.ts, `eventMarksAt`). The
  current event is the last one flown as planned that the moment on show
  has reached. An event not flown as planned is never that, so the planned
  time of one, once reached, has a mark of its own, hollow and in another
  color, on the latest such event after the current one: how far the plan
  had come. It goes when the current event's mark moves on.
-->
<script lang="ts">
  import { ridingOnCarrier } from "#lib/3d-view/vehicle-model-placing.js";
  import { instantWords } from "#lib/format.js";
  import type { TZeroPrecision } from "@open-launch-tracker/flight-model";
  import type { Formatters, UnitSystem } from "#lib/format.js";
  import { getTranslator, isolated } from "#lib/i18n.js";
  import { missionClockText } from "#lib/mission-clock-text.js";
  import {
    COUNTDOWN_NOTICE_ID,
    countdownNotice,
    earlierScrubsNote,
    earlierScrubWords,
  } from "#lib/mission/countdown-words.js";
  import { eventName } from "#lib/mission/event-words.js";
  import { createEventsFollowing } from "#lib/mission/events-following.svelte.js";
  import Key from "#lib/mission/Key.svelte";
  import { launchHeadingNote } from "#lib/mission/launch-heading-words.js";
  import { lossWords } from "#lib/mission/loss-words.js";
  import {
    orbitFromMeasurementNote,
    orbitTakenFromNote,
  } from "#lib/mission/orbit-taken-from-words.js";
  import { vehicleName } from "#lib/mission/mission-to-show.js";
  import type { TakenInMission } from "#lib/mission/mission-to-show.js";
  import type { LinkMethod, LinkPassed } from "#lib/mission/link-method.js";
  import { endWords, outcomeTagWords } from "#lib/mission/outcome-words.js";
  import PositionMark from "#lib/mission/PositionMark.svelte";
  import { positionMessage } from "#lib/mission/position-words.js";
  import {
    beforeEveryTrajectory,
    eventMarksAt,
    eventsInOrder,
    eventStatus,
    outcomeSaidAt,
    previewShows,
    readingsKind,
    vehicleStatusAt,
  } from "#lib/mission/text-view.js";
  import {
    distancesAt,
    moonPathOf,
    moonReadingsAt,
    sunEarthL2Center,
    tripShareAt,
  } from "#lib/3d-view/frame-center.js";
  import type { LabelsInUse, VehicleStatus } from "#lib/mission/text-view.js";
  import {
    pastEndWords,
    phaseWords,
    roughDistance,
  } from "#lib/mission/vehicle-words.js";
  import type { ViewCenter } from "#lib/mission/view-center.js";
  import type { Viewing } from "#lib/replay/clock.js";
  import { jumpTarget } from "#lib/replay/jump-words.js";
  import { getSheet } from "#lib/sheet.svelte.js";
  import { tick } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import OptionSwitch from "#lib/OptionSwitch.svelte";
  import { getUnitsPreference } from "#lib/units.svelte.js";

  /** How a link is passed on, and whether the device is worked by touch. */
  interface LinkPassing {
    method: LinkMethod;
    touch: boolean;
  }

  interface Props {
    /** The mission, as ShowMission.svelte took it in. */
    taken: TakenInMission;
    /** Which position labels the mission's trajectories carry. */
    labels: LabelsInUse;
    /** The mission-clock time on show, in seconds; undefined until the clock starts. */
    missionSeconds: number | undefined;
    /** How the mission is viewed: live, in replay or in preview; undefined until the clock starts. */
    viewing: Viewing | undefined;
    /** The live moment on the mission clock, in seconds; undefined for a mission that cannot be viewed live. */
    liveSeconds: number | undefined;
    /** The moment of the next event the replay controls jump to, in seconds on the mission clock; undefined when there is none. */
    nextEventSeconds: number | undefined;
    /** The viewer's formatters; undefined until the page runs in the browser. */
    formatters: Formatters | undefined;
    /**
     * How a link to the moment on show is passed on, and whether the device
     * is worked by touch; undefined where nothing would work, and no
     * button is shown.
     */
    link: LinkPassing | undefined;
    /** Passes on an address for the moment on show; says how it went, and gives the address. */
    onCopyLink: () => Promise<{ passed: LinkPassed; url: string }>;
    /** The view center the 3D view's camera stays with. */
    center: ViewCenter;
    /** Whether to offer the choice of it: not where the 3D view cannot be shown. */
    centerOffered: boolean;
    /** Makes Earth, a vehicle or L2 the view center. */
    onCenter: (center: ViewCenter) => void;
    /**
     * The vehicles drawn about the Sun-Earth L2 point, whose rows offer it
     * as the view center; none where the mission does not offer it.
     */
    l2Paths?: readonly string[];
    /**
     * The vehicles drawn about the Moon, whose rows offer it as the view
     * center; none where the mission does not offer it.
     */
    moonPaths?: readonly string[];
    /** Says one line at once to assistive technology: something the viewer has just done. */
    onSay: (text: string) => void;
  }

  const {
    taken,
    labels,
    missionSeconds,
    viewing,
    liveSeconds,
    nextEventSeconds,
    formatters,
    link,
    onCopyLink,
    center,
    centerOffered,
    onCenter,
    l2Paths = [],
    moonPaths = [],
    onSay,
  }: Props = $props();

  const t = getTranslator();
  const id = $props.id();
  const preference = getUnitsPreference();
  const unitSystems: readonly UnitSystem[] = ["metric", "imperial"];

  const clockText = (seconds: number) =>
    formatters === undefined ? "" : missionClockText(t, formatters, seconds);

  const clock = $derived(
    missionSeconds === undefined ? "" : clockText(missionSeconds),
  );

  const mission = $derived(taken.mission);

  // Where the countdown stands, when it is not simply counting: said under
  // the mission's name, first and plainly.
  const notice = $derived(
    formatters === undefined
      ? undefined
      : countdownNotice(
          t,
          formatters,
          mission.countdown,
          mission.earlierScrubs.length,
        ),
  );
  // Scrubs of earlier attempts, as a standing note. A countdown with a
  // mission clock is to a new T-zero, which the note says; with live
  // timing unavailable there is none to speak of; and a scrubbed
  // mission's notice counts the earlier ones itself.
  const earlierScrubs = $derived.by(() => {
    const latest = mission.earlierScrubs.at(-1);
    if (formatters === undefined || latest === undefined) return undefined;
    switch (mission.countdown.state) {
      case "counting":
      case "holding":
        return earlierScrubsNote(t, formatters, mission.earlierScrubs);
      case "timing-unavailable":
        return earlierScrubWords(
          t,
          formatters,
          latest,
          mission.earlierScrubs.length,
        );
      case "scrubbed":
        return undefined;
    }
  });
  const holding = $derived(mission.countdown.state === "holding");

  // The line that says the launch's heading is known only as a quadrant,
  // or estimated only as a half of the compass, or that the mission is
  // drawn only as far as staging, where the mission's files say so.
  const launchHeading = $derived(launchHeadingNote(t, mission));

  // The line that names the earlier launch an Upcoming mission's target
  // orbit was taken from, where the mission's files name one; or, for a
  // flown mission, says its second stage's orbit is its own satellites'
  // measured orbit, where its files say so. Never both.
  const orbitTakenFrom = $derived(
    orbitTakenFromNote(t, mission) ?? orbitFromMeasurementNote(t, mission),
  );

  // A time of day that counts from T-zero, to the precision T-zero is
  // known to: to the minute, with no seconds, where it is known only to
  // the minute (docs/spec/site.md, "Units and times"). The precision is
  // present exactly when T-zero is, so there is no default to fall back on.
  const timeOfDay = (instantMs: number, precision: TZeroPrecision) =>
    formatters === undefined
      ? undefined
      : instantWords(formatters, instantMs, precision);

  // The next event, in the words that name the replay controls' button for
  // it: undefined before the clock starts and after the last event.
  const nextEvent = $derived(
    nextEventSeconds === undefined || formatters === undefined
      ? undefined
      : jumpTarget(t, formatters, taken.events, nextEventSeconds, liveSeconds),
  );

  // In a preview what is shown is the plan for a moment that has not
  // happened, and each reading is named as the plan's.
  const preview = $derived(viewing === "preview");
  const aheadOfLive = $derived(
    preview &&
      missionSeconds !== undefined &&
      liveSeconds !== undefined &&
      formatters !== undefined
      ? formatters.timeSpan(
          Math.floor(missionSeconds) - Math.floor(liveSeconds),
        )
      : undefined,
  );

  // The names of a vehicle's readings, which say whose numbers they are,
  // and, far out, what they are measured from (text-view.ts,
  // `measuredFrom`): a Tracked position in the inertial frame is measured
  // from Earth's center.
  const fromEarthCenterNames = {
    "as-known": {
      altitude: "textView.distanceFromEarth",
      speed: "textView.speedFromEarth",
    },
    planned: {
      altitude: "textView.distanceFromEarth",
      speed: "textView.speedFromEarth",
    },
    projected: {
      altitude: "textView.distanceFromEarthProjected",
      speed: "textView.speedFromEarthProjected",
    },
  } as const;
  const readingNamesFor = {
    "as-known": {
      phase: "textView.phase",
      altitude: "textView.altitude",
      speed: "textView.speed",
    },
    planned: {
      phase: "textView.phasePlanned",
      altitude: "textView.altitudePlanned",
      speed: "textView.speedPlanned",
    },
    projected: {
      phase: "textView.phaseProjected",
      altitude: "textView.altitudeProjected",
      speed: "textView.speedProjected",
    },
  } as const;

  // Where each vehicle is asked for: at the moment on show, or, for a
  // mission with no mission clock, before every trajectory starts, since
  // it has not lifted off (text-view.ts, `beforeEveryTrajectory`).
  const vehiclesAtSeconds = $derived(
    mission.tZeroMs === undefined
      ? beforeEveryTrajectory(mission)
      : missionSeconds,
  );

  const statuses = $derived(
    taken.vehicles.map((vehicle) => ({
      vehicle,
      status:
        vehicle.shown === "trajectory"
          ? vehicleStatusAt(vehicle.positions, vehiclesAtSeconds, liveSeconds)
          : undefined,
      // Its outcome, from the moment it is said from on, and never before.
      outcome:
        vehicle.shown === "trajectory" &&
        vehicle.outcome !== undefined &&
        outcomeSaidAt(vehicle.outcome, missionSeconds)
          ? vehicle.outcome
          : undefined,
    })),
  );

  // What a preview shows: the plan, or, for Tracked positions, their
  // projection from the last measurement, or both (text-view.ts).
  const previewNotice = $derived({
    plan: "viewing.previewNotice",
    projection: "viewing.previewNoticeProjected",
    both: "viewing.previewNoticeMixed",
  } as const satisfies Record<ReturnType<typeof previewShows>, string>);
  const shownInPreview = $derived(
    previewNotice[previewShows(statuses.map(({ status }) => status))],
  );

  // The Sun-Earth L2 point, placed by the mission's T-zero, for the rows of
  // the vehicles drawn about it.
  const l2 = $derived(
    l2Paths.length > 0 && mission.tZeroMs !== undefined
      ? sunEarthL2Center(mission.tZeroMs)
      : undefined,
  );
  function fromL2M(vehicle: (typeof taken.vehicles)[number]) {
    if (
      l2 === undefined ||
      vehicle.shown !== "trajectory" ||
      vehicle.positions === undefined ||
      !l2Paths.includes(vehicle.vehicleId) ||
      vehiclesAtSeconds === undefined
    ) {
      return undefined;
    }
    return distancesAt(vehicle.positions.trajectory, l2, vehiclesAtSeconds)
      ?.fromCenterM;
  }

  // The Moon, placed by its published path, for the rows of the vehicles
  // drawn about it.
  const moonPath = $derived(
    moonPaths.length > 0 ? moonPathOf(taken.trajectories) : undefined,
  );
  function fromMoon(vehicle: (typeof taken.vehicles)[number]) {
    if (
      moonPath === undefined ||
      vehicle.shown !== "trajectory" ||
      vehicle.positions === undefined ||
      !moonPaths.includes(vehicle.vehicleId) ||
      vehiclesAtSeconds === undefined
    ) {
      return undefined;
    }
    return moonReadingsAt(
      vehicle.positions.trajectory,
      moonPath,
      vehiclesAtSeconds,
    );
  }

  // The share of a followed payload's trip made, the way NASA's "Where Is
  // Webb?" gives it, where its arrival is published (the mission file's
  // `arrivesAt`): live and in a replay up to the arrival, never in a
  // preview. None while no source states the arrival, as for Roman today.
  function tripShare(vehicle: (typeof taken.vehicles)[number]) {
    if (
      preview ||
      mission.tZeroMs === undefined ||
      vehicle.shown !== "trajectory" ||
      vehicle.positions === undefined ||
      !l2Paths.includes(vehicle.vehicleId) ||
      vehiclesAtSeconds === undefined
    ) {
      return undefined;
    }
    const published = mission.vehicles.find(
      ({ id }) => id === vehicle.vehicleId,
    );
    if (published?.kind !== "payload" || published.arrivesAtMs === undefined) {
      return undefined;
    }
    return tripShareAt(
      vehicle.positions.trajectory,
      (published.arrivesAtMs - mission.tZeroMs) / 1000,
      vehiclesAtSeconds,
    );
  }

  // The reports said in full, each with its vehicle's name, for a narrow
  // screen, where they stand together after the vehicles' rows: of each
  // vehicle said to be lost, or to have ended as planned or not as planned.
  const reports = $derived(
    statuses.flatMap(({ vehicle, outcome }) =>
      outcome !== undefined ? [{ name: vehicle.name, outcome }] : [],
    ),
  );

  // Those that stand beside an event in the list of events: of each
  // vehicle said to have reached the end its plan gave it, at that end's
  // event.
  const reportsBesideEvents = $derived(
    reports.flatMap(({ outcome }) =>
      outcome.kind === "as-planned" ? [outcome] : [],
    ),
  );

  // On a narrow screen the layout lays the text view over the globe as a
  // sheet, which at rest shows it as far as the end of the second
  // vehicle's row (src/lib/sheet.ts). The layout measures that; this says
  // which element it is: the second vehicle's, or the only one's, or the
  // list itself while it is empty.
  const sheet = getSheet();
  let vehiclesList = $state<HTMLElement>();
  $effect(() => {
    const row = vehiclesList?.children[Math.min(1, statuses.length - 1)];
    sheet.restEnd = row instanceof HTMLElement ? row : vehiclesList;
    return () => {
      sheet.restEnd = undefined;
    };
  });

  // Whether the choice of the view center is offered at all. With no
  // mission clock, or trajectories that were refused, no vehicle ever has
  // a position, and there is nothing to choose.
  const centersOffered = $derived(
    centerOffered &&
      mission.tZeroMs !== undefined &&
      taken.refusal === undefined,
  );

  /**
   * The choice of one vehicle as the view center. A vehicle can be chosen
   * while it has a position, which is what the text view says of it just
   * below; one that cannot keeps its button, which says why. A vehicle that
   * is the center and has come to have no position stays chosen, and says
   * where the view is.
   */
  function centerChoice(
    vehicleId: string,
    name: string,
    status: VehicleStatus | undefined,
  ) {
    const chosen = center.kind === "vehicle" && center.vehicleId === vehicleId;
    const placed =
      status?.state === "at-start" ||
      status?.state === "flying" ||
      status?.state === "at-rest";
    const vehicle = isolated(name);
    return {
      chosen,
      unavailable:
        placed || chosen
          ? undefined
          : missionSeconds === undefined
            ? t("unavailable.notStarted")
            : t("unavailable.noPosition", { vehicle }),
      // What the button says of itself beyond its name and its state.
      said: !chosen
        ? undefined
        : placed || missionSeconds === undefined
          ? t("textView.centerAgain")
          : status?.state === "before-start"
            ? t("textView.centerHeldBeforeStart", { vehicle })
            : t("textView.centerHeld", { vehicle }),
    };
  }

  const events = $derived(eventsInOrder(taken.events));
  const eventRows = $derived(
    events.map((event) => ({
      event,
      status: eventStatus(event, missionSeconds, liveSeconds),
    })),
  );
  // Which rows are marked: the current event, the last one flown as planned
  // that the moment on show has reached, which is how far the mission has
  // come, or, in a preview, how far the plan has; and, after it, how far
  // the plan had come among the events not flown as planned.
  const marks = $derived(eventMarksAt(events, missionSeconds, liveSeconds));

  // The list of events is a scrolling area of its own, which keeps these
  // rows in view by itself until the viewer scrolls it: from the current
  // event to the next one. Each is a place in the list, and so changes only
  // when a mark moves, not as the clock counts.
  const followFrom = $derived(marks.current ?? marks.planReached ?? marks.next);
  const followTo = $derived(marks.next ?? marks.planReached ?? marks.current);
  let eventsArea = $state<HTMLElement>();
  // Put up, the sheet brings the list's first rows into view: the layout
  // measures where they are.
  $effect(() => {
    sheet.upShows = eventsArea;
    return () => {
      sheet.upShows = undefined;
    };
  });
  // On a wide screen the text view is in a panel that scrolls within
  // itself, and the list comes after the vehicles' rows there. The panel
  // is whatever the text view stands in that scrolls, which this component
  // does not otherwise know.
  function panelAround(area: HTMLElement): HTMLElement | undefined {
    for (
      let around = area.parentElement;
      around !== null;
      around = around.parentElement
    ) {
      const { overflowY } = getComputedStyle(around);
      if (overflowY === "auto" || overflowY === "scroll") return around;
    }
    return undefined;
  }
  /**
   * Where a panel's own view ends on the screen, from the screen's top,
   * less what the panel keeps clear at its end, where its content fades
   * into the surface.
   */
  const viewEnd = (panel: HTMLElement) =>
    panel.getBoundingClientRect().top +
    panel.clientTop +
    panel.clientHeight -
    (Number.parseFloat(getComputedStyle(panel).scrollPaddingBlockEnd) || 0);
  // In the panel the list is no taller than the room the panel has under
  // the rows, so that with the panel at its start the whole list is in
  // view, and the current event can be put first in it however near the
  // list's end it is. The room is measured, from the list's top to the
  // fade at the panel's end, whenever the panel or what stands above the
  // list changes size, as when a vehicle's loss comes to be said after the
  // rows; the styles below use it. A list taller than its room, because it
  // is never shorter than 9rem, reaches past the panel's end, and follows
  // within the part that is seen (`hiddenEnd`, below).
  const inPanel = new MediaQuery("(width >= 80rem)");
  let head = $state<HTMLElement>();
  let vehiclesSection = $state<HTMLElement>();
  let roomInPanel = $state<number>();
  $effect(() => {
    const area = eventsArea;
    if (!inPanel.current || !area || !head || !vehiclesSection) {
      roomInPanel = undefined;
      return;
    }
    const panel = panelAround(area);
    if (panel === undefined) {
      roomInPanel = undefined;
      return;
    }
    const measure = () => {
      roomInPanel =
        viewEnd(panel) - (area.getBoundingClientRect().top + panel.scrollTop);
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(panel);
    sizes.observe(head);
    sizes.observe(vehiclesSection);
    measure();
    return () => {
      sizes.disconnect();
    };
  });
  const eventsFollowing = createEventsFollowing({
    area: () => eventsArea,
    from: () => followFrom,
    to: () => followTo,
    // With the text view as a sheet, the list's end is under the replay
    // controls until the page is scrolled far enough: how much of it, as
    // of when the page last came to rest. In a wide screen's panel it may
    // be under the panel's end.
    hiddenEnd: () => {
      const edge = sheet.controlsEdge;
      // Read so that the list is placed again when its room has changed.
      const room = roomInPanel;
      if (eventsArea === undefined) return 0;
      const end = eventsArea.getBoundingClientRect().bottom;
      if (edge !== undefined) return Math.max(end - edge.fromTop, 0);
      const panel = room === undefined ? undefined : panelAround(eventsArea);
      return panel === undefined ? 0 : Math.max(end - viewEnd(panel), 0);
    },
    // Seen through a short part of it, with the sheet or in the room a
    // panel has left, the list keeps every row in view whole.
    shortView: () => sheet.active || roomInPanel !== undefined,
  });
  // The button that makes the list follow again is there while the list
  // does not follow. Pressed from the keyboard, it stays for as long as it
  // has the keyboard's focus, unavailable and saying why, so that pressing
  // it never drops the focus of whoever pressed it.
  let resumeKept = $state(false);
  const resumeShown = $derived(
    followFrom !== undefined && (!eventsFollowing.following || resumeKept),
  );
  function resumeFollowing(button: HTMLButtonElement) {
    if (eventsFollowing.following) return;
    resumeKept = button.matches(":focus-visible");
    eventsFollowing.resume();
    onSay(t("announce.eventsFollowed"));
  }

  const statusMessage = {
    passed: "textView.passed",
    "ahead-of-live": "textView.aheadOfLive",
    ahead: "textView.ahead",
    "not-flown": "textView.notFlown",
    "flown-differently": "textView.flownDifferently",
  } as const;

  // What came of the last press of the copy button. Copied, it is said by
  // the status, and on a touch device shown on the button too, for two
  // seconds. Refused, the link is shown in a field, selected, to copy by
  // hand, until the viewer puts it away.
  const COPIED_SHOWN_MS = 2000;
  let copyOutcome = $state<"copied" | "refused">();
  let copiedShown = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let refusedUrl = $state<string>();
  let copyButton = $state<HTMLButtonElement>();
  let linkField = $state<HTMLInputElement>();
  // Where the button is: in the name's line under 40rem, where the text
  // view lies over the globe and the times are a scroll away, and after
  // the times otherwise. It is in the page once, in one place or the
  // other, so that the focus put on it, and on the field, finds it.
  const underFortyRem = new MediaQuery("(width < 40rem)");
  const copyInHead = $derived(underFortyRem.current);
  $effect(() => () => {
    clearTimeout(copiedTimer);
  });

  async function copyLink() {
    if (missionSeconds === undefined) return;
    copyOutcome = undefined;
    clearTimeout(copiedTimer);
    copiedShown = false;
    // Called at once, inside the press, as the older copy command needs.
    const { passed, url } = await onCopyLink();
    // A share sheet speaks for itself, and one the viewer closes says
    // nothing.
    if (passed === "shared" || passed === "cancelled") return;
    copyOutcome = passed;
    if (passed === "copied") {
      refusedUrl = undefined;
      copiedShown = true;
      copiedTimer = setTimeout(() => {
        copiedShown = false;
      }, COPIED_SHOWN_MS);
      return;
    }
    refusedUrl = url;
    await tick();
    linkField?.focus();
  }

  // The whole link selected, from its end back to its start, so that the
  // field shows where it begins.
  function selectLink(field: HTMLInputElement) {
    field.setSelectionRange(0, field.value.length, "backward");
    field.scrollLeft = 0;
  }

  function putLinkAway() {
    refusedUrl = undefined;
    copyOutcome = undefined;
    copyButton?.focus();
  }
</script>

<!-- The mission's lifecycle state and how it is viewed. They stand in the
     head from 40rem wide, and under that as the first of the times, where
     the head keeps only the name: one of the two is in the page at a time,
     for the eye and for assistive technology alike. -->
{#snippet facts(narrow: boolean)}
  <div class:under-40rem={narrow}>
    <dt>{t("textView.state")}</dt>
    <dd>{t(`lifecycle.${mission.lifecycle}`)}</dd>
  </div>
  {#if missionSeconds !== undefined}
    <div class:under-40rem={narrow}>
      <dt>{t("textView.viewing")}</dt>
      <dd>
        {#if preview}
          <!-- On a narrow screen the notice under the name is read and not
               seen, and these words stand for it, which assistive
               technology passes over, since it reads the notice whole. -->
          <span class="viewing-word">{t("viewing.preview")}</span>
          <span class="viewing-brief" aria-hidden="true">
            {t("viewing.previewBrief")}
          </span>
        {:else if viewing !== undefined}
          {t(`viewing.${viewing}`)}
        {/if}
      </dd>
    </div>
  {/if}
{/snippet}

<!-- The units switch: beside the vehicles' heading from 40rem wide, and
     under that after the times, so that the vehicles' rows come directly
     under the name. One of the two is in the page at a time. -->
{#snippet units(place: "vehicles" | "times")}
  <div
    class="units"
    class:from-40rem={place === "vehicles"}
    class:under-40rem={place === "times"}
  >
    <OptionSwitch
      label={t("units.name")}
      options={unitSystems.map((system) => ({
        value: system,
        label: t(`units.${system}`),
      }))}
      value={preference.units}
      onChoose={(system: UnitSystem) => {
        preference.choose(system);
      }}
    />
  </div>
{/snippet}

<!-- The button that passes on a link to the moment on show. Its words say
     what a press does on this device: on a touch device "Share", where it
     opens the system's share sheet, or else "Copy link", and, once copied,
     "Copied" with a tick for two seconds; with a mouse, "Copy a link to
     this moment". In the name's line it has the short words whatever the
     device, since the line has no room for more, nor for a line under the
     button to say that the link was copied. Its name for assistive
     technology says the same as its words at every moment, "Copied"
     included. -->
{#snippet copyControl(link: LinkPassing, inHead: boolean)}
  {@const short = inHead || link.touch}
  <button
    type="button"
    class={inHead ? "head-button" : "button"}
    aria-label={!short || copiedShown
      ? undefined
      : link.method === "share"
        ? t("textView.shareLinkNamed")
        : t("textView.copyLinkShortNamed")}
    aria-disabled={missionSeconds === undefined}
    aria-describedby={missionSeconds === undefined
      ? `${id}-copy-why`
      : undefined}
    onclick={copyLink}
    bind:this={copyButton}
  >
    {#if !short}
      {t("textView.copyLink")}
    {:else if link.method === "share"}
      <svg class="icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 10V2M5 4.5 8 1.5l3 3M3.5 8v5.5h9V8" />
      </svg>
      {t("textView.shareLink")}
    {:else}
      <!-- Both words are laid in the same place and one is drawn, so that
           the button is as wide with either and nothing beside it moves
           for the two seconds. The one not drawn is not read. -->
      <span class="swap">
        <span class:unseen={copiedShown}>
          <svg class="icon" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.7.7M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.7-.7"
            />
          </svg>
          {t("textView.copyLinkShort")}
        </span>
        <span class:unseen={!copiedShown}>
          <svg class="icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 8.5l3.5 3.5 7.5-8" />
          </svg>
          {t("textView.copied")}
        </span>
      </span>
    {/if}
  </button>
  {#if missionSeconds === undefined}
    <!-- Its description, read when it has focus, and never on its own. -->
    <span id="{id}-copy-why" hidden>{t("unavailable.notStarted")}</span>
  {/if}
{/snippet}

<!-- Always present, so that the outcome is announced when it appears.
     Where the button itself shows it, with the short words, this is for
     assistive technology alone. -->
{#snippet copySaid(link: LinkPassing, inHead: boolean)}
  <p
    role="status"
    class="copy-said"
    class:visually-hidden={inHead || link.touch}
  >
    {#if copyOutcome === "copied"}
      {t("textView.linkCopied")}
    {/if}
  </p>
{/snippet}

<!-- The browser would not copy: the link, selected, to copy by hand. The
     focus is put on it, which reads its description. -->
{#snippet linkToCopyByHand(link: LinkPassing)}
  {#if refusedUrl !== undefined}
    <div class="link-refused">
      <p id="{id}-link-refused">
        {link.touch
          ? t("textView.linkRefused")
          : t("textView.linkRefusedSelected")}
      </p>
      <div class="link-field">
        <input
          type="text"
          readonly
          value={refusedUrl}
          aria-label={t("textView.linkField")}
          aria-describedby="{id}-link-refused"
          bind:this={linkField}
          onfocus={(event) => {
            selectLink(event.currentTarget);
          }}
          onkeydown={(event) => {
            if (event.key === "Escape") putLinkAway();
          }}
        />
        <button type="button" class="button" onclick={putLinkAway}>
          {t("textView.linkDone")}
        </button>
      </div>
    </div>
  {/if}
{/snippet}

<!-- The standing notes: that Predicted positions show the plan, and what
     altitude and speed are measured against. They follow the vehicles
     where those are blocks, and where they are rows stand at the end of
     the text view, so that the list of events comes directly after the
     rows. One of the two is in the page at a time. -->
{#snippet standingNotes(atEnd: boolean)}
  <div class:in-rows={atEnd} class:in-blocks={!atEnd}>
    <!-- Where the notes stand at the end, the key says of Predicted what
         this note does: just above them below 80rem, and in the replay
         controls, always in view, on a wide screen. -->
    {#if labels.predicted && !(atEnd && mission.tZeroMs !== undefined)}
      <p class="note">
        <PositionMark kind="Predicted" approximate={false} />
        <span>{t("position.predictedNote")}</span>
      </p>
    {/if}
    <p class="note">{t("textView.measures")}</p>
  </div>
{/snippet}

<header class="head" bind:this={head}>
  <div class="title">
    <h1><bdi>{mission.name}</bdi></h1>
    {#if mission.tZeroMs !== undefined && link !== undefined && copyInHead}
      {@render copyControl(link, true)}
    {/if}
    {#if sheet.active && sheet.canGoUp}
      <!-- With the text view as a sheet over the globe: puts the sheet up,
           so that more of the text view is in view, and back down. It is a
           convenience and never the only way: the sheet is the page, which
           a finger, the keys and a screen reader scroll. One button for
           both, so that pressing it keeps the focus. Its name, "More" or
           "Less", says which it does; it has no aria-expanded besides,
           which would have read "Less, expanded". -->
      <button
        type="button"
        class="head-button"
        aria-describedby="{id}-sheet-said"
        onclick={() => {
          sheet.put(!sheet.up);
        }}
      >
        {sheet.up ? t("textView.sheetLess") : t("textView.sheetMore")}
        <svg class="icon" viewBox="0 0 16 16" aria-hidden="true">
          {#if sheet.up}
            <path d="M3.5 6l4.5 4.5L12.5 6" />
          {:else}
            <path d="M3.5 10L8 5.5l4.5 4.5" />
          {/if}
        </svg>
      </button>
      <!-- Its description, read when it has focus, and never on its own. -->
      <span id="{id}-sheet-said" hidden>
        {sheet.up ? t("textView.sheetLessHint") : t("textView.sheetMoreHint")}
      </span>
    {/if}
  </div>
  {#if mission.tZeroMs !== undefined}
    <!-- A timer is not announced as it counts. Under 40rem it is read and
         not drawn: the replay controls show the mission clock just below. -->
    <p class="clock" role="timer" aria-label={t("textView.clock")}>
      <bdi>{clock}</bdi>
    </p>
  {/if}
  <dl class="facts from-40rem">
    {@render facts(false)}
  </dl>
  {#if notice !== undefined}
    <!-- Where the countdown stands, when it is not simply counting: said
         once, plainly, under the mission's name, at every width, since it
         says why the clock is stopped or is not there. The change to it is
         announced by the mission's log, in these words. -->
    <!-- It takes the keyboard's focus when a change takes the focus away
         with what it removes, as a scrub does the replay controls
         (ShownMission.svelte), and so is read where the focus is. -->
    <p class="countdown-notice" id={COUNTDOWN_NOTICE_ID} tabindex="-1">
      <svg class="stopped" viewBox="0 0 16 16" aria-hidden="true">
        {#if holding}
          <!-- Two bars: the clock is held, and will run again. -->
          <path d="M5.5 3.5v9M10.5 3.5v9" />
        {:else}
          <!-- A clock face with no hands: there is no clock to show. -->
          <circle cx="8" cy="8" r="5.5" />
          <path d="M5.5 8h5" />
        {/if}
      </svg>
      <span>
        <strong>{notice.lead}</strong>
        {notice.body}
      </span>
    </p>
  {/if}
  {#if earlierScrubs !== undefined}
    <p class="note mission-note from-40rem">{earlierScrubs}</p>
  {/if}
  {#if preview}
    <!-- Said once, plainly, where it is seen first: under the mission's
         name. On a narrow screen, where the text view lies over the globe
         and this would push the second vehicle's row out of view, it is
         read and not seen, and "Viewing", among the times, says it in
         brief. The change to a preview is announced by the mission's log. -->
    <p class="preview-notice">
      <PositionMark
        kind={labels.tracked && !labels.predicted ? "Tracked" : "Predicted"}
        approximate={false}
        preview={true}
      />
      <span>
        <strong>
          {aheadOfLive === undefined
            ? t("viewing.preview")
            : t("viewing.previewAhead", { span: isolated(aheadOfLive) })}
        </strong>
        {t(shownInPreview)}
      </span>
    </p>
  {/if}
  {#if !mission.reviewed}
    <p class="note mission-note">{t("textView.notReviewed")}</p>
  {/if}
  {#if mission.tZeroMs !== undefined && link !== undefined && copyInHead}
    <!-- How the copy went, and the link to copy by hand where the browser
         would not, under the head. -->
    <div class="copy-in-head">
      {@render copySaid(link, true)}
      {@render linkToCopyByHand(link)}
    </div>
  {/if}
</header>

{#if mission.tZeroMs !== undefined}
  <!-- The next event, on one line, under 40rem, where the list of events
       is not in view until the page is scrolled: the name the replay
       controls give their "next event" button, so an event not flown as
       planned says so and one later than live is said to be in preview,
       then its time at the line's end. It is not a live region: it is
       there to be read when wanted. The line keeps its place when there is
       nothing to say, so that nothing under it moves. -->
  <p class="next under-40rem">
    {#if nextEvent !== undefined}
      <span class="next-lead">
        {nextEvent.inPreview ? t("textView.nextInPreview") : t("textView.next")}
      </span>
      <span class="next-what">
        {t("textView.nextEvents", { events: nextEvent.events })}
      </span>
      <bdi class="next-when">{nextEvent.clock}</bdi>
    {:else if missionSeconds !== undefined}
      {t("textView.nextNone")}
    {/if}
  </p>
{/if}

<section
  class="vehicles-section"
  aria-labelledby="{id}-vehicles"
  bind:this={vehiclesSection}
>
  <div class="section-head">
    <!-- Under 40rem the heading is read and not seen: the rows come
         directly under the mission's name. -->
    <h2 id="{id}-vehicles">{t("textView.vehicles")}</h2>
    {@render units("vehicles")}
  </div>

  {#if taken.refusal !== undefined}
    <p class="refusal">
      {taken.refusal === "malformed"
        ? t("textView.trajectoriesUnreadable")
        : t("textView.trajectoriesMismatch")}
    </p>
  {/if}

  <!-- A list, not a region for each: ten vehicles are not ten landmarks. -->
  <ul class="vehicles" bind:this={vehiclesList}>
    {#each statuses as { vehicle, status, outcome }, index (index)}
      <!-- A row's name longer than 16 characters, as "Roman Space
           Telescope" is, would be broken one word to a line beside wide
           numbers; such a row gives its name more room (`long-name`). -->
      <li class="vehicle" class:long-name={vehicle.rowName.length > 16}>
        <!-- The vehicle's name. In a row it is the short one, for the eye
             alone (row-names.ts); the full one is then read and not seen,
             so assistive technology meets the same name at every width. -->
        {#snippet nameOf()}
          {@const short = vehicle.rowName !== vehicle.name}
          <h3>
            <bdi class:row-unseen={short}>{vehicle.name}</bdi>
            {#if short}
              <bdi class="row-only" aria-hidden="true">{vehicle.rowName}</bdi>
            {/if}
          </h3>
        {/snippet}
        {#snippet outcomeTag()}
          {#if outcome !== undefined}
            <!-- The outcome's name, as reported, beside the vehicle's: seen
                 at a glance, and at the cost of no line. -->
            <p class="outcome-tag">{outcomeTagWords(t, outcome.kind)}</p>
          {/if}
        {/snippet}
        {#if centersOffered && vehicle.shown === "trajectory"}
          {@const choice = centerChoice(
            vehicle.vehicleId,
            vehicle.name,
            status,
          )}
          {@const said = choice.unavailable ?? choice.said}
          {@const centerName = t("textView.centerViewOn", {
            vehicle: isolated(vehicle.name),
          })}
          <div class="vehicle-head">
            <div class="vehicle-name">
              {@render nameOf()}
              {@render outcomeTag()}
            </div>
            <!-- Pressed while this vehicle is the view center; pressing it
                 again goes back to Earth. One that cannot be chosen now
                 keeps its place and the keyboard's focus, and says why.
                 Its tooltip is its name, in every state, with what it says
                 of itself on a second line: a crosshair has no words to
                 show. Its description is always the element below, empty
                 when there is nothing more to say, so that the title is
                 never also read as one: Chrome would give the name twice. -->
            <button
              type="button"
              class="small-button center"
              aria-label={centerName}
              aria-pressed={choice.chosen}
              aria-disabled={choice.unavailable !== undefined}
              aria-describedby="{id}-center-{index}"
              title={said === undefined ? centerName : `${centerName}\n${said}`}
              onclick={() => {
                if (choice.unavailable !== undefined) return;
                onCenter(
                  choice.chosen
                    ? { kind: "earth" }
                    : { kind: "vehicle", vehicleId: vehicle.vehicleId },
                );
              }}
            >
              <!-- In a row, under 40rem, a crosshair, which gains a dot at
                   its center while pressed: the state in shape as well as
                   in color. Elsewhere, the words. -->
              <svg
                class="crosshair"
                viewBox="0 0 16 16"
                aria-hidden="true"
                focusable="false"
              >
                <circle cx="8" cy="8" r="4.5" />
                <path d="M8 1v3M8 12v3M1 8h3M12 8h3" />
                {#if choice.chosen}
                  <circle class="crosshair-dot" cx="8" cy="8" r="1.5" />
                {/if}
              </svg>
              <span class="center-words">{t("textView.centerView")}</span>
            </button>
            {#if l2Paths.includes(vehicle.vehicleId)}
              {@const atL2 = center.kind === "l2"}
              {@const l2Said = atL2
                ? t("textView.centerAgain")
                : t("textView.centerL2Says", {
                    vehicle: isolated(vehicle.name),
                  })}
              {@const l2Name = t("textView.centerViewOnL2")}
              {@const l2Title = `${l2Name}\n${
                missionSeconds === undefined
                  ? t("unavailable.notStarted")
                  : l2Said
              }`}
              <!-- The Sun-Earth L2 point as the view center, with this
                   payload's path drawn about it; pressed again, Earth. It
                   has a place at every moment of the mission clock. -->
              <button
                type="button"
                class="small-button l2"
                aria-label={l2Name}
                aria-pressed={atL2}
                aria-disabled={missionSeconds === undefined}
                aria-describedby="{id}-l2-{index}"
                title={l2Title}
                onclick={() => {
                  if (missionSeconds === undefined) return;
                  onCenter(atL2 ? { kind: "earth" } : { kind: "l2" });
                }}
              >
                {t("textView.centerL2")}
              </button>
              <span id="{id}-l2-{index}" hidden
                >{missionSeconds === undefined
                  ? t("unavailable.notStarted")
                  : l2Said}</span
              >
            {/if}
            {#if moonPaths.includes(vehicle.vehicleId)}
              {@const atMoon = center.kind === "moon"}
              {@const moonSaid = atMoon
                ? t("textView.centerAgain")
                : t("textView.centerMoonSays", {
                    vehicle: isolated(vehicle.name),
                  })}
              {@const moonName = t("textView.centerViewOnMoon")}
              {@const moonTitle = `${moonName}\n${
                missionSeconds === undefined
                  ? t("unavailable.notStarted")
                  : moonSaid
              }`}
              <!-- The Moon as the view center, with this payload's path
                   drawn about it; pressed again, Earth. It has a place at
                   every moment of the Moon's published path, and rests
                   where that ends. -->
              <button
                type="button"
                class="small-button l2 moon"
                aria-label={moonName}
                aria-pressed={atMoon}
                aria-disabled={missionSeconds === undefined}
                aria-describedby="{id}-moon-{index}"
                title={moonTitle}
                onclick={() => {
                  if (missionSeconds === undefined) return;
                  onCenter(atMoon ? { kind: "earth" } : { kind: "moon" });
                }}
              >
                {t("textView.centerMoon")}
              </button>
              <span id="{id}-moon-{index}" hidden
                >{missionSeconds === undefined
                  ? t("unavailable.notStarted")
                  : moonSaid}</span
              >
            {/if}
            <!-- Its description, read when it has focus, and never on its own.
                 The words are put in, not an empty text filled: Chrome does
                 not see words that come to an empty text in a hidden
                 element. -->
            <span id="{id}-center-{index}" hidden
              >{#if said !== undefined}{said}{/if}</span
            >
          </div>
        {:else}
          <div class="vehicle-name">
            {@render nameOf()}
            {@render outcomeTag()}
          </div>
        {/if}
        {#if vehicle.shown === "payload-batch"}
          <!-- In a row the sentence is read and not seen, and one line
               says it in brief to the eye: what the vehicle is, and when
               it is shown. -->
          <p>
            <span class="row-unseen">
              {vehicle.shownAt === undefined || formatters === undefined
                ? t("textView.payloadBatch")
                : t("textView.payloadBatchAt", {
                    event: isolated(eventName(t, vehicle.shownAt)),
                    clock: isolated(
                      clockText(vehicle.shownAt.missionClockSeconds),
                    ),
                  })}
            </span>
            <span class="row-only" aria-hidden="true"
              >{t("textView.rowPayloadBatch")}<span class="row-dot"
              ></span>{vehicle.shownAt === undefined || formatters === undefined
                ? t("textView.rowShownAt")
                : t("textView.rowShownAtClock", {
                    clock: isolated(
                      clockText(vehicle.shownAt.missionClockSeconds),
                    ),
                  })}</span
            >
          </p>
        {:else if vehicle.shown === "no-trajectory"}
          <!-- A rider with no trajectory of its own is drawn on its carrier
               while the carrier has a position and they have not parted
               (ridingOnCarrier, which the 3D view places it by), so then
               the row says where it is, not that no position is shown. -->
          {@const ridesOn = vehicle.ridesOn}
          {#if ridesOn !== undefined && ridingOnCarrier(ridesOn.carrierPositions, ridesOn.until.missionClockSeconds, missionSeconds)}
            <!-- As a payload batch's: in a row the sentence is read and not
                 seen, and one line says it in brief to the eye. -->
            <p>
              <span class="row-unseen">
                {formatters === undefined
                  ? t("textView.ridesOn", {
                      carrier: isolated(ridesOn.carrierName),
                      event: isolated(eventName(t, ridesOn.until)),
                    })
                  : t("textView.ridesOnAt", {
                      carrier: isolated(ridesOn.carrierName),
                      event: isolated(eventName(t, ridesOn.until)),
                      clock: isolated(
                        clockText(ridesOn.until.missionClockSeconds),
                      ),
                    })}
              </span>
              <span class="row-only" aria-hidden="true"
                >{t("textView.rowRidesOn", {
                  carrier: isolated(ridesOn.carrierName),
                })}<span class="row-dot"></span>{formatters === undefined
                  ? t("textView.rowUntilTheyPart")
                  : t("textView.rowUntilClock", {
                      clock: isolated(
                        clockText(ridesOn.until.missionClockSeconds),
                      ),
                    })}</span
              >
            </p>
          {:else}
            <p>{t("textView.noTrajectory")}</p>
          {/if}
        {:else if taken.refusal !== undefined}
          <p>{t("textView.unknown")}</p>
        {:else if vehiclesAtSeconds === undefined || status === undefined}
          <!-- The clock has not started: nothing to say yet. -->
        {:else if status.state === "before-start"}
          <p>{t("textView.beforeStart")}</p>
        {:else if status.state === "past-end"}
          <p>{pastEndWords(t, status)}</p>
        {:else if status.state === "lost"}
          <!-- Where the vehicles are blocks. Where they are rows the
               sentence stands after them, with the other reports, and the
               row keeps the outcome's name alone. -->
          <p class="lost in-blocks">
            {formatters === undefined
              ? ""
              : lossWords(t, formatters, status.loss)}
          </p>
        {:else if status.state === "unknown"}
          <p>{t("textView.unknown")}</p>
        {:else}
          {@const kind = readingsKind(preview, status.label)}
          {@const fromCenter = status.measuredFrom === "earth-center"}
          {@const readingNames = fromCenter
            ? { ...readingNamesFor[kind], ...fromEarthCenterNames[kind] }
            : readingNamesFor[kind]}
          {@const altitude = formatters?.distance(
            fromCenter ? status.fromEarthCenterM : status.altitudeM,
            preference.units,
          )}
          {@const l2Distance = fromL2M(vehicle)}
          {@const trip = tripShare(vehicle)}
          {@const moonReadings = fromMoon(vehicle)}
          {@const speed = formatters?.speed(
            status.speedMPerS,
            preference.units,
          )}
          <!-- With no mission clock a vehicle is said to be at its starting
               point and no more: its altitude and speed there would read
               as the present's, which no clock stands behind, and a launch
               whose timing is lost may be flying. -->
          {@const figures = mission.tZeroMs !== undefined}
          <!-- Where the text view is narrow, under 40rem and in the panel
               of a wide screen, a vehicle is one row: its mark, its name,
               its altitude and speed, and the choice of the view center,
               with its phase and label under the name. The mark and the
               numbers are drawn there again for the eye alone; assistive
               technology reads the readings below, as where the vehicles
               are blocks, where these are not shown. -->
          <span class="row-mark" aria-hidden="true">
            <PositionMark
              kind={status.label.kind}
              approximate={status.label.approximate}
              {preview}
            />
          </span>
          {#if figures}
            <span class="row-numbers" aria-hidden="true">
              <bdi>{altitude}</bdi>
              <bdi>{speed}</bdi>
            </span>
          {/if}
          <dl class="readings">
            <div>
              <dt>{t(readingNames.phase)}</dt>
              <dd>
                {#if kind !== "as-known"}
                  <!-- In a row the names of the readings are not seen, and
                       this says whose they are. -->
                  <span class="row-only" aria-hidden="true"
                    >{kind === "planned"
                      ? t("textView.rowPlanned")
                      : t("textView.rowProjected")}<span class="row-dot"
                    ></span></span
                  >
                {/if}
                {#if status.state === "flying"}
                  <bdi>{phaseWords(t, status)}</bdi>
                {:else}
                  {phaseWords(
                    t,
                    status,
                    formatters === undefined
                      ? undefined
                      : roughDistance(formatters, preference.units),
                  )}
                {/if}
              </dd>
            </div>
            <div>
              <dt>{t("textView.position")}</dt>
              <dd class="position">
                <span class="row-only row-dot" aria-hidden="true"></span>
                <PositionMark
                  kind={status.label.kind}
                  approximate={status.label.approximate}
                  {preview}
                />
                <span>{t(positionMessage(status.label))}</span>
                {#if fromCenter}
                  <!-- In a row the readings' names are not seen: this says
                       that its numbers are now from Earth's center, which
                       is why they jump at 40,000 km (text-view.ts). -->
                  <span class="row-only" aria-hidden="true"
                    ><span class="row-dot"></span>{t(
                      "textView.rowEarthCentered",
                    )}</span
                  >
                {/if}
                {#if outcome !== undefined}
                  <!-- In a row the outcome's name joins this line, and is
                       read beside the vehicle's name. -->
                  <span class="row-only" aria-hidden="true"
                    ><span class="row-dot"></span>{outcomeTagWords(
                      t,
                      outcome.kind,
                    )}</span
                  >
                {/if}
              </dd>
            </div>
            {#if figures}
              <div class="row-hidden">
                <dt>{t(readingNames.altitude)}</dt>
                <dd class="number"><bdi>{altitude}</bdi></dd>
              </div>
              <div class="row-hidden">
                <dt>{t(readingNames.speed)}</dt>
                <dd class="number"><bdi>{speed}</bdi></dd>
              </div>
            {/if}
            {#if l2Distance !== undefined && formatters !== undefined}
              <!-- How far the payload is from L2, which the L2 view is
                   centered on: on its own line in a row too. -->
              <div class="wide">
                <dt class="visually-hidden">{t("textView.centerL2")}</dt>
                <dd class="from-l2">
                  {t(
                    kind === "projected"
                      ? "textView.distanceFromL2Projected"
                      : "textView.distanceFromL2",
                    {
                      distance: isolated(
                        formatters.distance(l2Distance, preference.units),
                      ),
                    },
                  )}
                </dd>
              </div>
            {/if}
            {#if moonReadings !== undefined && formatters !== undefined}
              <!-- How far the payload is from the Moon, which the Moon view
                   is centered on, and how fast it moves relative to it:
                   each on its own line in a row too. -->
              <div class="wide">
                <dt class="visually-hidden">{t("textView.centerMoon")}</dt>
                <dd class="from-l2">
                  {t(
                    kind === "projected"
                      ? "textView.distanceFromMoonProjected"
                      : "textView.distanceFromMoon",
                    {
                      distance: isolated(
                        formatters.distance(
                          moonReadings.fromCenterM,
                          preference.units,
                        ),
                      ),
                    },
                  )}
                </dd>
                <dd class="from-l2">
                  {t(
                    kind === "projected"
                      ? "textView.aboveMoonProjected"
                      : "textView.aboveMoon",
                    {
                      distance: isolated(
                        formatters.distance(
                          moonReadings.aboveSurfaceM,
                          preference.units,
                        ),
                      ),
                    },
                  )}
                </dd>
                <dd class="from-l2">
                  {t(
                    kind === "projected"
                      ? "textView.speedFromMoonProjected"
                      : "textView.speedFromMoon",
                    {
                      speed: isolated(
                        formatters.speed(
                          moonReadings.speedMPerS,
                          preference.units,
                        ),
                      ),
                    },
                  )}
                </dd>
              </div>
            {/if}
            {#if trip !== undefined && formatters !== undefined}
              <!-- How much of its trip it has made, by the distance along
                   its path: on its own line in a row too. -->
              <div class="wide">
                <dt class="visually-hidden">{t("textView.trip")}</dt>
                <dd class="from-l2">
                  {t("textView.tripMade", {
                    percent: isolated(formatters.percent(trip)),
                  })}
                </dd>
              </div>
            {/if}
            {#if status.label.kind === "Tracked" && formatters !== undefined}
              <div class="wide">
                <dt class="visually-hidden">{t("position.tracked")}</dt>
                <dd class="measured">
                  <!-- The day alone, in UTC: the last measurement's source
                       gives a day with no time of day, which another time
                       zone would move (the flight-model library's README,
                       "Roman's Tracked positions"). -->
                  {#if status.label.asFlownSource !== undefined}
                    <!-- As-flown data names its source and has no date:
                         every position is measured as of its own moment
                         (docs/spec/product.md, "Position labels"). -->
                    {t("position.asFlown", {
                      source: isolated(status.label.asFlownSource),
                    })}
                  {:else}
                    {t("position.lastMeasured", {
                      date: isolated(
                        formatters.utcDate(status.label.lastMeasurementMs),
                      ),
                    })}
                  {/if}
                </dd>
              </div>
            {/if}
          </dl>
        {/if}
        {#if outcome !== undefined && outcome.kind !== "lost" && formatters !== undefined}
          <!-- The report, after what the trajectory says of the vehicle,
               which it leaves as it is. Where the vehicles are rows it
               stands after them instead, below. -->
          <p class="outcome in-blocks">{endWords(t, formatters, outcome)}</p>
        {/if}
      </li>
    {/each}
  </ul>

  {#if reports.length > 0 && formatters !== undefined}
    <!-- The same reports where each vehicle is one row: each with its
         vehicle's full name, after the vehicles, so that no vehicle's
         report makes its row taller and pushes the next one's, or the list
         of events, out of view, a loss's included. Only one of the two is
         ever in the page, for the eye and for assistive technology alike. -->
    <dl class="reports in-rows">
      {#each reports as { name, outcome } (outcome.vehicleId)}
        <div>
          <dt><bdi>{name}</bdi></dt>
          <dd>
            {outcome.kind === "lost"
              ? lossWords(t, formatters, outcome.loss)
              : endWords(t, formatters, outcome)}
          </dd>
        </div>
      {/each}
    </dl>
  {/if}

  {#if launchHeading !== undefined}
    <!-- Why this mission's positions are approximate: no source gives the
         launch's heading, only the quadrant of the compass it lay in, or
         not even that; and, for a mission drawn only as far as staging,
         that the rest of the flight is not drawn. It stands under the
         vehicles, whose positions it qualifies, at every width, as the
         note on T-zero's precision stands under the times, with the mark
         those positions have where they are approximate. One line, so
         that it takes as little as it can from the list of events. -->
    <p class="note">
      {#if launchHeading.approximate}
        <PositionMark kind="Predicted" approximate={true} />
      {/if}
      <span>{launchHeading.words}</span>
    </p>
  {/if}

  {#if orbitTakenFrom !== undefined}
    <!-- Where an Upcoming mission's target orbit came from: an earlier
         similar launch's measured orbit; or, for a flown mission, that
         its second stage's orbit is its own satellites' measured orbit.
         In the same place as the line on
         the launch heading, styled the same, with no mark: a copied orbit
         is a prediction like any other, so its positions are not marked
         approximate for it. -->
    <p class="note"><span>{orbitTakenFrom}</span></p>
  {/if}

  {@render standingNotes(false)}
</section>

<!-- The events come directly after the vehicles, before the times, on
     every screen: on a narrow one they fill the room under the vehicles'
     rows, and the order read is the order seen. -->
<section aria-labelledby="{id}-events">
  <div class="section-head events-head">
    <h2 id="{id}-events">{t("textView.events")}</h2>
    {#if resumeShown}
      <!-- Beside the scrolling area, at the end of its heading's line, so
           that it takes no room from the list and moves nothing when it
           comes and goes. -->
      <button
        type="button"
        class="small-button"
        aria-label={t("textView.followEventsNamed")}
        aria-disabled={eventsFollowing.following}
        aria-describedby="{id}-follow-said"
        onclick={(event) => {
          resumeFollowing(event.currentTarget);
        }}
        onblur={() => {
          resumeKept = false;
        }}
      >
        {t("textView.followEvents")}
      </button>
      <!-- Its description, read when it has focus, and never on its own. -->
      <span id="{id}-follow-said" hidden>
        {eventsFollowing.following
          ? t("unavailable.eventsFollowed")
          : t("textView.followEventsHint")}
      </span>
    {/if}
  </div>
  {#if mission.eventTimes === "typical"}
    <p class="note">{t("textView.typicalTiming")}</p>
  {:else if mission.eventTimes === "launch-library-2"}
    <p class="note">{t("textView.launchLibrary2Timing")}</p>
  {/if}
  <!-- The list scrolls within an area of its own, which the keyboard
       reaches and scrolls, and which has a name. The table inside it is
       whole, in the order of the events, whatever is in view. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="events-area"
    role="group"
    aria-label={t("textView.eventsArea")}
    tabindex="0"
    bind:this={eventsArea}
    style:--events-room={roomInPanel === undefined
      ? undefined
      : `${String(roomInPanel)}px`}
  >
    <table aria-labelledby="{id}-events">
      <thead>
        <tr>
          <th scope="col">{t("textView.clock")}</th>
          <th scope="col">{t("textView.event")}</th>
          <th scope="col">{t("textView.eventStatus")}</th>
        </tr>
      </thead>
      <tbody>
        {#each eventRows as { event, status }, index (index)}
          {@const besideEvent = reportsBesideEvents.filter(
            (report) => report.event === event,
          )}
          {@const current = index === marks.current}
          {@const planReached = index === marks.planReached}
          <tr
            data-event={index}
            class:latest={current}
            class:ahead-of-live={status === "ahead-of-live"}
            class:not-flown={status === "not-flown"}
            class:plan-reached={planReached}
            class:plan-ahead-of-live={planReached &&
              marks.planReachedAheadOfLive}
            aria-current={current ? "true" : undefined}
          >
            <td class="when"
              ><bdi>{clockText(event.missionClockSeconds)}</bdi></td
            >
            <th scope="row" id="{id}-event-{index}">
              <span class="what"><bdi>{eventName(t, event)}</bdi></span>
              <span class="who">
                {t("textView.eventVehicles", {
                  vehicles: event.vehicleIds.map((vehicleId) =>
                    isolated(vehicleName(taken.vehicleNames, vehicleId)),
                  ),
                })}
              </span>
            </th>
            <td class="status">
              {#if status !== undefined}
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  {#if status === "passed"}
                    <path d="M2.5 8.5l3.5 3.5 7.5-8" />
                  {:else if status === "ahead-of-live"}
                    <!-- Three dots, as the timeline is dotted after live. -->
                    <path d="M3 8h.01M8 8h.01M13 8h.01" />
                  {:else if status === "not-flown"}
                    <path d="M3 3l10 10M13 3L3 13" />
                  {:else if status === "flown-differently"}
                    <path d="M8 2l6 6-6 6-6-6z" />
                  {/if}
                </svg>
                <span>{t(statusMessage[status])}</span>
              {/if}
              {#if planReached}
                <!-- The plan's mark in words, for assistive technology,
                     which reads it with the row; the eye has its shape. -->
                <span class="visually-hidden">{t("textView.planReached")}</span>
              {/if}
            </td>
          </tr>
          {#if formatters !== undefined}
            <!-- A report under the event it concerns, which keeps its
                 planned time and its status. Its one cell spans the three
                 columns, so no empty cell is read as "blank", and names the
                 event's row header as its own (headers), so a screen reader
                 gives the event with it. The sentence reads whole, naming
                 the event, wherever in the table it is come upon. -->
            {#each besideEvent as report (report.vehicleId)}
              <tr class="report-row" class:latest={current} data-event={index}>
                <td
                  class="when report"
                  colspan="3"
                  headers="{id}-event-{index}"
                >
                  {endWords(t, formatters, report)}
                </td>
              </tr>
            {/each}
          {/if}
        {/each}
      </tbody>
    </table>
  </div>
</section>

<section aria-labelledby="{id}-times">
  <h2 id="{id}-times">{t("textView.times")}</h2>
  <dl class="times">
    {@render facts(true)}
    <div>
      <dt>
        {holding
          ? t("textView.tZeroBeforeHold")
          : mission.lifecycle === "Upcoming"
            ? t("textView.tZeroPlanned")
            : t("textView.tZero")}
      </dt>
      {#if mission.tZeroMs === undefined}
        <!-- No time is guessed: a scrubbed attempt's new T-zero is not yet
             known, and with no timing source none is available. -->
        <dd>
          {mission.countdown.state === "timing-unavailable"
            ? t("textView.tZeroUnavailable")
            : t("textView.tZeroUnknown")}
        </dd>
      {:else}
        {@const words = timeOfDay(mission.tZeroMs, mission.tZeroPrecision)}
        <dd><bdi>{words?.local}</bdi></dd>
        <dd><bdi>{words?.utc}</bdi></dd>
      {/if}
    </div>
    {#if missionSeconds !== undefined && mission.tZeroMs !== undefined && !holding}
      {@const words = timeOfDay(
        mission.tZeroMs + Math.floor(missionSeconds) * 1000,
        mission.tZeroPrecision,
      )}
      <div>
        <dt>{t("textView.momentOnShow")}</dt>
        <dd><bdi>{words?.local}</bdi></dd>
        <dd><bdi>{words?.utc}</bdi></dd>
      </div>
    {/if}
  </dl>
  {#if holding}
    <p class="note">{t("textView.timesInHold")}</p>
  {/if}
  {#if earlierScrubs !== undefined}
    <p class="note under-40rem">{earlierScrubs}</p>
  {/if}
  {#if mission.tZeroPrecision === "minute"}
    <p class="note">{t("textView.tZeroToTheMinute")}</p>
  {/if}
  {@render units("times")}
  {#if mission.tZeroMs !== undefined && link !== undefined && !copyInHead}
    <div class="copy">
      {@render copyControl(link, false)}
      {@render copySaid(link, false)}
      {@render linkToCopyByHand(link)}
    </div>
  {/if}
</section>

{#if mission.tZeroMs !== undefined}
  <!-- The key to the marks on the globe and the timeline, below the width
       at which the replay controls show it beside themselves. -->
  <section class="key under-80rem" aria-labelledby="{id}-key">
    <h2 id="{id}-key">{t("player.key.heading")}</h2>
    <Key {labels} {preview} events={taken.events} inARow={false} />
  </section>
{/if}

{@render standingNotes(true)}

<style>
  h1,
  h2,
  h3,
  p,
  dl,
  dd {
    margin: 0;
  }

  h1 {
    grid-column: 1 / -1;
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  h2,
  h3 {
    font-size: var(--text-m);
    font-weight: 600;
  }

  .head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: 0 var(--space-m);
  }

  /* The name's line, across the head. */
  .title {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .title h1 {
    flex: 1;
    min-inline-size: 0;
  }

  /* A button in the name's line: a button as any other (app.css), 36 CSS
     pixels tall and at least 44 wide, so that the line is no taller than a
     control. */
  .head-button {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    box-sizing: border-box;
    min-inline-size: var(--control-size);
    min-block-size: 2.25rem;
    margin: 0;
    padding: 0 0.6875rem;
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-m);
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
  }

  .head-button:hover {
    background-color: var(--color-control-hover);
  }

  .head-button:active {
    background-color: var(--color-control-active);
  }

  /* Unavailable, as a button is (app.css): still in reach of the keyboard,
     to say why. */
  .head-button[aria-disabled="true"] {
    border-color: var(--color-border);
    background-color: var(--color-control);
    color: var(--color-text-inactive);
    cursor: default;
  }

  /* Two wordings of one button in the same place, of which one is drawn:
     the button is as wide as the wider. */
  .swap {
    display: inline-grid;
    gap: inherit;
  }

  .swap > span {
    grid-area: 1 / 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: inherit;
  }

  .swap > .unseen {
    visibility: hidden;
  }

  /* Under the head, across it: how the copy went, which is read and not
     seen there, and the link to copy by hand. */
  .copy-in-head {
    grid-column: 1 / -1;
  }

  .copy-in-head .link-refused {
    margin-block: 0.125rem var(--space-xs);
  }

  .clock {
    /* Every digit as wide as the next, so the clock does not shift as it
       counts. */
    font-variant-numeric: tabular-nums;
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.3;
    min-block-size: 1.3em;
    /* A clock of days, such as "T+10 days, 00:00:00" on a mission months
       long, may break after its days where it is wider than its column, as
       it is beside the mission's state in the panel; a clock of hours has
       nowhere to break. */
    white-space: normal;
  }

  .facts {
    display: grid;
    justify-items: end;
    font-size: var(--text-s);
    line-height: 1.3;
  }

  .facts div {
    display: flex;
    gap: 0.375rem;
  }

  dt {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* The next event: one line, in the small muted size, the event's name in
     the text's own color and cut short with an ellipsis if it is too long
     for the line, so that its time, at the line's end, always shows and
     the line is never two. */
  .next {
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    line-height: 1.25rem;
    white-space: nowrap;
  }

  .next-what {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    color: var(--color-text);
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .next-when {
    font-variant-numeric: tabular-nums;
  }

  section {
    margin-block-start: var(--space-s);
    padding-block-start: var(--space-s);
    border-block-start: 1px solid var(--color-border);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-s);
  }

  /* A vehicle's name, with the choice of it as the view center at the
     row's end. */
  .vehicle-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-s);
  }

  /* The name, then its outcome's name once one is said: beside the name
     where there is room, as on a phone, and under it where there is not,
     as in the panel of a wide screen, with the choice of the view center
     staying at the row's end either way. */
  .vehicle-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--space-xs);
    min-inline-size: 0;
  }

  .vehicle-name h3 {
    min-inline-size: 0;
  }

  /* The outcome's name, as reported: words, in the text's own color. */
  .vehicle .outcome-tag {
    color: var(--color-text);
    font-size: var(--text-s);
    white-space: nowrap;
  }

  /* A button beside a heading or a name: the choice of the view center,
     in the units switch's look, filled and ticked while its vehicle is the
     center, and the one that makes the list of events follow again. It is
     28 CSS pixels tall, above the 24 that WCAG 2.2 AA asks, so that it adds
     little to its row. */
  .small-button {
    flex: none;
    display: flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: 1.75rem;
    margin: 0;
    padding: 0 var(--space-xs);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-s);
    line-height: 1.2;
    cursor: pointer;
  }

  .small-button:hover {
    background-color: var(--color-control-hover);
  }

  .small-button[aria-pressed="true"] {
    border-color: var(--color-link);
    background-color: var(--color-link);
    color: var(--color-on-accent);
    font-weight: 600;
  }

  /* Not by color alone: the chosen center is ticked. */
  .small-button[aria-pressed="true"]::before {
    content: "";
    inline-size: 0.3rem;
    block-size: 0.6rem;
    margin-inline-end: 0.5rem;
    border: solid currentcolor;
    border-width: 0 0.125rem 0.125rem 0;
    rotate: 45deg;
    translate: 0 -0.1rem;
  }

  /* Unavailable, as a button is (app.css): still in reach of the keyboard,
     to say why. */
  .small-button[aria-disabled="true"] {
    border-color: var(--color-border);
    background-color: var(--color-control);
    color: var(--color-text-inactive);
    cursor: default;
  }

  .vehicles {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .vehicle {
    margin-block-start: var(--space-xs);
  }

  .vehicle p {
    color: var(--color-text-muted);
    font-size: var(--text-m);
  }

  /* A reported outcome is news, not a note: in the text's own color. */
  .vehicle .lost,
  .vehicle .outcome {
    color: var(--color-text);
  }

  .vehicle .outcome {
    margin-block-start: 0.125rem;
  }

  /* The reports after the vehicles, for a narrow screen: each vehicle's
     name, then what is reported of it, as running text, in the size of a
     row's second line. */
  .reports {
    margin-block-start: var(--space-xs);
    font-size: var(--text-s);
    line-height: 1.35;
  }

  .reports div + div {
    margin-block-start: var(--space-xs);
  }

  .reports dt,
  .reports dd {
    display: inline;
  }

  .reports dt {
    color: var(--color-text);
    font-size: inherit;
    font-weight: 600;
  }

  .readings {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.125rem var(--space-m);
    font-size: var(--text-m);
    line-height: 1.35;
  }

  .readings .wide {
    grid-column: 1 / -1;
  }

  .position {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  .number {
    font-variant-numeric: tabular-nums;
  }

  .measured,
  .from-l2 {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* The Sun-Earth L2 point's button stands after the vehicle's own. */
  .vehicle-head:has(.l2) {
    justify-content: flex-start;
  }

  .vehicle-head:has(.l2) .vehicle-name {
    margin-inline-end: auto;
  }

  .refusal {
    margin-block-start: var(--space-xs);
    font-size: var(--text-m);
  }

  .mission-note {
    grid-column: 1 / -1;
  }

  /* That this is a preview: in the text's own color, set apart by a dotted
     edge, as the timeline is dotted after live, and by the mark the globe
     gives a position in preview. */
  .preview-notice {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    margin-block-start: var(--space-xs);
    padding: 0.375rem var(--space-xs);
    border: 0.125rem dotted var(--color-link);
    border-radius: var(--radius);
    font-size: var(--text-m);
    line-height: 1.35;
  }

  /* Where the countdown stands, when it is not counting: in the text's own
     color, set apart by a solid edge, with a mark that says the clock is
     stopped or is not there, and seen at every width. */
  .countdown-notice {
    grid-column: 1 / -1;
    display: flex;
    align-items: start;
    gap: var(--space-xs);
    margin-block-start: var(--space-xs);
    padding: 0.375rem var(--space-xs);
    border: 0.125rem solid var(--color-link);
    border-radius: var(--radius);
    font-size: var(--text-m);
    line-height: 1.35;
  }

  .stopped {
    flex: none;
    inline-size: 1rem;
    block-size: 1rem;
    /* Level with the first line's words. */
    margin-block-start: 0.175em;
    fill: none;
    stroke: var(--color-link);
    stroke-width: 2;
    stroke-linecap: round;
  }

  /* Narrow: the vehicles' rows come directly under the head, with no rule
     between, so the notice keeps a little room under it. */
  @media (width < 40rem) {
    .countdown-notice {
      margin-block-end: 0.375rem;
    }
  }

  .viewing-brief {
    display: none;
  }

  /* Narrow: the notice is left to assistive technology, which reads it
     where it stands, and "Viewing" says it in brief to the eye, among the
     times. The mission clock is read and not drawn: the replay controls
     show it just below. */
  @media (width < 40rem) {
    .clock,
    .preview-notice,
    .viewing-word {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }

    .viewing-brief {
      display: inline;
    }
  }

  .note {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-block-start: var(--space-xs);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* The key, at the end of the text view: its items one under another, in
     the small muted size the notes have. */
  .key {
    color: var(--color-text-muted);
    font-size: var(--text-s);
    line-height: 1.35;
  }

  .key h2 {
    margin-block-end: var(--space-xs);
    color: var(--color-text);
  }

  .times {
    display: grid;
    gap: var(--space-xs);
    margin-block-start: var(--space-xs);
    font-size: var(--text-m);
    font-variant-numeric: tabular-nums;
  }

  .copy {
    margin-block-start: var(--space-s);
  }

  .copy .copy-said {
    min-block-size: 1.5em;
    margin-block-start: 0.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .icon {
    flex: none;
    inline-size: 1rem;
    block-size: 1rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The link the browser would not copy, set apart by a dotted edge in the
     accent color, with the field and the button that puts it away on one
     line. */
  .link-refused {
    margin-block-start: 0.25rem;
    padding: var(--space-xs);
    border: 0.125rem dotted var(--color-link);
    border-radius: var(--radius);
    font-size: var(--text-s);
    line-height: 1.35;
  }

  .link-field {
    display: flex;
    gap: var(--space-xs);
    margin-block-start: var(--space-xs);
  }

  .link-field input {
    flex: 1;
    min-inline-size: 0;
    box-sizing: border-box;
    min-block-size: var(--control-size);
    margin: 0;
    padding: 0 var(--space-xs);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-space);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-m);
  }

  /* On a touch device at least 16 CSS pixels, below which iOS zooms the
     page when a field takes the focus. */
  @media (pointer: coarse) {
    .link-field input {
      font-size: max(1rem, var(--text-m));
    }
  }

  /* The heading of the events, with room at its line's end for the button
     that makes the list follow again: the line is as tall with the button
     as without it, so nothing moves when it comes and goes. */
  .events-head {
    min-block-size: 1.75rem;
  }

  /* The list of events scrolls within an area of its own, apart from the
     panel and the page, so that it can keep the next event in view by
     itself (events-following.svelte.ts). It is no taller than what can be
     in view of the text view at once, less the heading above it and a
     margin to scroll the page by, so the whole of it can be seen together:
     on a narrow screen what the replay controls leave of the screen, whose
     height the layout measures (with the text view as a sheet, the page is
     scrolled until the sheet has that much), and within the panel on a
     wide one, from 80rem, where the page keeps some 15rem for the
     controls, the notice and its own padding, and the list has the room
     the panel has left under the vehicles' rows, which is measured
     (--events-room, set above). A scroll that reaches the list's end goes
     on to the panel or the page, as the browser does it. */
  .events-area {
    /* What is placed out of the flow inside it is clipped with the rest,
       and what is stacked inside it, the column headings that stay over
       the rows, is stacked within it only: without that the headings rose
       over the globe, which on a narrow screen stays above the text view
       as the page scrolls under it. */
    position: relative;
    isolation: isolate;
    max-block-size: clamp(
      9rem,
      100svh - var(--player-block-size, 0px) - 7rem,
      20rem
    );
    margin-block-start: var(--space-xs);
    overflow-y: auto;
    /* The browser does not move the list to keep a row in place when rows
       above it change height, as the current event's does: following
       measures the rows itself, and takes any scroll it did not make for
       the viewer's. */
    overflow-anchor: none;
    /* A row brought into view is kept clear of the fade at the area's end. */
    scroll-padding-block-end: var(--fade);
  }

  @media (width >= 80rem) {
    .events-area {
      max-block-size: clamp(
        9rem,
        min(100svh - 21rem, var(--events-room, 100svh)),
        32rem
      );
    }
  }

  /* The focus ring is drawn inside the area, where the panel does not clip
     it. */
  .events-area:focus-visible {
    outline-offset: -0.125rem;
  }

  /* Its end fades into the surface over the last line in view, as the
     panel's does, so that no row is cut through and the list is seen to
     carry on; at the end of the list the fade is over nothing. */
  .events-area::after {
    content: "";
    position: sticky;
    inset-block-end: 0;
    display: block;
    block-size: var(--fade);
    background-image: linear-gradient(
      to bottom,
      transparent,
      var(--color-surface) 85%
    );
    pointer-events: none;
  }

  /* Each cell has its own borders, with no room between cells, so that
     the column headings, which stay while the rows scroll under them,
     cover every part of a row, the mark at its edge included. */
  table {
    inline-size: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: var(--text-s);
    line-height: 1.35;
  }

  th,
  td {
    padding: 0.375rem 0;
    padding-inline-end: var(--space-xs);
    border-block-start: 1px solid var(--color-border);
    font-weight: 400;
    text-align: start;
    vertical-align: top;
  }

  /* The column headings stay at the start of the scrolling area, on the
     surface, with the line that parts them from the rows. */
  thead th {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    border-block-start: 0;
    background-color: var(--color-surface);
    box-shadow: 0 1px 0 var(--color-border);
    color: var(--color-text-muted);
    white-space: nowrap;
  }

  th:last-child,
  td:last-child {
    padding-inline-end: 0;
  }

  /* Room at the edge of every row for the mark of the current one, and
     for the plan's. */
  .when {
    position: relative;
    padding-inline-start: 0.5rem;
    border-inline-start: 0.1875rem solid transparent;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .what {
    display: block;
    font-size: var(--text-m);
  }

  .who {
    display: block;
    color: var(--color-text-muted);
  }

  /* A report under its event, across the row: in the text's own color,
     as news is, and joined to the row above, whose mark at the edge runs
     on beside it. */
  .report-row td {
    padding-block-start: 0;
    border-block-start: 0;
  }

  .report {
    font-size: var(--text-s);
    white-space: normal;
  }

  .status svg {
    inline-size: 0.875rem;
    block-size: 0.875rem;
    margin-inline-end: 0.125rem;
    vertical-align: -0.0625rem;
    fill: none;
    stroke: var(--color-text-muted);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* Where the mission has got to: the last event the moment on show has
     reached is marked at its edge, and said to be the current one. */
  .latest .when {
    border-inline-start-color: var(--color-link);
  }

  .latest .what {
    font-weight: 600;
  }

  /* In a preview the row the plan has got to has not happened: its mark is
     dotted, and its status says "Ahead of live". */
  .latest.ahead-of-live .when {
    border-inline-start-style: dotted;
  }

  .not-flown .what {
    text-decoration: line-through;
    text-decoration-color: var(--color-text-muted);
  }

  /* How far the plan had come: the last event not flown as planned that
     the moment on show has reached, after the current event. Its mark is
     at the same edge, in a color of its own and hollow, where the current
     event's is filled, as a position in preview is hollow and the thumb
     of the timeline is: it is the plan's, not what was flown. The row's
     cross or diamond takes the color too. The words are in the row for
     assistive technology. */
  .plan-reached .when::before {
    content: "";
    position: absolute;
    inset-block: 0.1875rem;
    inset-inline-start: -0.1875rem;
    box-sizing: border-box;
    inline-size: 0.4375rem;
    border: 0.09375rem solid var(--color-plan);
    border-radius: 0.125rem;
  }

  /* In a preview, a planned time later than live has not been reached by
     anything but the plan: dotted, as the current row's mark is. */
  .plan-reached.plan-ahead-of-live .when::before {
    border-style: dotted;
  }

  .plan-reached .status svg {
    stroke: var(--color-plan);
  }

  @media (forced-colors: active) {
    .status svg,
    .plan-reached .status svg,
    .stopped {
      stroke: CanvasText;
    }

    .countdown-notice {
      border-color: CanvasText;
    }

    .plan-reached .when::before {
      border-color: CanvasText;
    }
  }

  /* What only a vehicle's row shows. */
  .crosshair,
  .row-mark,
  .row-numbers,
  .row-only {
    display: none;
  }

  .crosshair {
    inline-size: 1rem;
    block-size: 1rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
  }

  .crosshair-dot {
    fill: currentcolor;
    stroke: none;
  }

  /* A middle dot between two things said on a row's second line, drawn
     for the eye inside words assistive technology passes over. */
  .row-dot::before {
    content: "·";
    margin-inline: 0.3em;
  }

  /* Under 40rem the head keeps only the name, in a smaller size, and the
     vehicles' heading is read and not seen, so that with the text view as
     a sheet the name and two rows are what is in view at rest. */
  @media (width < 40rem) {
    .title {
      min-block-size: var(--control-size);
    }

    h1 {
      font-size: 1.0625rem;
      line-height: 1.2;
    }

    .vehicles-section {
      margin-block-start: 0;
      padding-block-start: 0;
      border-block-start: 0;
    }

    .vehicles-section h2 {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }

    .units.under-40rem {
      margin-block-start: var(--space-s);
    }
  }

  /* Where the text view is narrow, each vehicle is one row, about 40 CSS
     pixels tall: under 40rem, where the text view lies over the globe, and
     from 80rem, where it is in the 20rem panel of a wide screen and the
     rows bring the list of events into view with no scroll of the panel.
     A row has the vehicle's mark, its name, its altitude and its speed,
     and the choice of the view center at the end, with its phase and
     label, in the small muted size, under the name. The name is the short
     one (row-names.ts), and the full one is read and not seen. The names
     of the readings are not seen there, since the units tell altitude
     from speed, and stay for assistive technology, which reads each
     vehicle as where the vehicles are blocks; the mark and the numbers on
     the row's first line are drawn again for the eye alone. A vehicle with
     no position has its words on the second line, and a payload batch one
     line of them, with its sentence read and not seen; a lost one has its
     outcome's name where the numbers would be, and no second line; one
     with a position has its outcome's name at the end of the second line.
     Between the two widths the text view has the screen's width, and the
     vehicles are blocks, with their full names. */
  @media (width < 40rem), (width >= 80rem) {
    .vehicle {
      display: grid;
      grid-template-columns: 1.375rem minmax(0, 1fr) auto auto;
      grid-template-areas:
        "mark name numbers center"
        ".    says says    center";
      align-items: center;
      gap: 0 var(--space-xs);
      margin-block-start: 0.125rem;
    }

    /* A long name keeps at least 8rem, so that beside wide numbers, as
       "Roman Space Telescope" beside 871,316 km, it is not broken one word
       to a line: the numbers give way first, the speed under the altitude.
       A name of 16 characters or fewer keeps the row as it was. */
    .vehicle.long-name {
      grid-template-columns: 1.375rem minmax(8rem, 1fr) auto auto;
    }

    /* A row that offers L2 or the Moon too has its button after the
       crosshair, the two on a last line of their own, under what the row
       says, which beside them was squeezed into a narrow column and cut
       off at the panel's end (the Moon's readings and speed): at every
       width the rows have. */
    .vehicle:has(.l2) {
      grid-template-columns: 1.375rem minmax(0, 1fr) auto auto auto;
      grid-template-areas:
        "mark name numbers numbers numbers"
        ".    says says    says    says"
        ".    .    .       center  l2";
    }

    .vehicle:has(.l2) :is(.center, .l2) {
      margin-block-start: 0.25rem;
    }

    .vehicle.long-name:has(.l2) {
      grid-template-columns: 1.375rem minmax(8rem, 1fr) auto auto auto;
    }

    /* One width whether pressed or not, room for the tick and "L2", so
       that pressing it does not move the row's numbers. */
    .l2 {
      grid-area: l2;
      justify-content: center;
      inline-size: 3.75rem;
      min-block-size: 2rem;
      padding: 0;
    }

    /* Room for the tick and "Moon". */
    .l2.moon {
      inline-size: 4.75rem;
    }

    .vehicle-head,
    .vehicle-name {
      display: contents;
    }

    .vehicle h3 {
      grid-area: name;
    }

    .vehicle .outcome-tag {
      grid-area: numbers;
      justify-self: end;
    }

    .vehicle:has(> .row-numbers) .outcome-tag,
    .row-unseen {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }

    .vehicle > p,
    .vehicle > .readings {
      grid-area: says;
    }

    .vehicle > p {
      font-size: var(--text-s);
      line-height: 1.35;
    }

    .row-mark {
      display: flex;
      grid-area: mark;
    }

    /* The altitude and the speed, each kept whole, on one line where they
       fit beside the name, and the speed under the altitude where not. */
    .row-numbers {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      grid-area: numbers;
      gap: 0 var(--space-s);
      justify-self: end;
      font-size: var(--text-m);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    /* The choice of the view center: a crosshair, 44 CSS pixels wide and
       32 tall, across both lines. Pressed, it is filled, and its crosshair
       gains a dot at its center, in place of the tick. */
    .center {
      grid-area: center;
      justify-content: center;
      min-inline-size: var(--control-size);
      min-block-size: 2rem;
      padding: 0;
    }

    .center .crosshair {
      display: block;
    }

    .center-words {
      display: none;
    }

    .center[aria-pressed="true"]::before {
      content: none;
    }

    /* The second line runs as words do, each part wrapping whole, with
       the spaces between parts drawn by the dots alone. */
    .readings,
    .readings div,
    .readings dd,
    .readings .position {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0;
    }

    .readings {
      color: var(--color-text-muted);
      font-size: var(--text-s);
      line-height: 1.35;
    }

    .readings dt,
    .readings .row-hidden {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }

    .readings .position > :global(svg) {
      display: none;
    }

    .readings .wide {
      flex-basis: 100%;
    }

    .row-only {
      display: inline;
    }
  }

  /* Where the text view is 20rem wide or less, on a phone 320 CSS pixels
     wide and in the panel of a wide screen, the numbers do not fit beside
     the button, which moves to the end of the row's second line. The
     numbers are in the small size there, so that a name of two words, such
     as "Second stage", keeps to one line beside an altitude and a speed in
     orbit; and a lost vehicle's outcome's name stands on the second line,
     beside the button, which would otherwise have the line to itself. */
  @media (width < 22.5rem), (width >= 80rem) {
    .vehicle {
      grid-template-areas:
        "mark name numbers numbers"
        ".    says says    center";
    }

    .vehicle:has(.l2) {
      grid-template-areas:
        "mark name numbers numbers numbers"
        ".    says says    says    says"
        ".    .    .       center  l2";
    }

    .row-numbers {
      column-gap: var(--space-xs);
      font-size: var(--text-s);
    }

    .vehicle .outcome-tag {
      grid-area: says;
      justify-self: start;
    }

    /* Except where the second line says something of its own, as past the
       end of a trajectory: the outcome's name then stays on the first,
       where the numbers would be. */
    .vehicle:has(> p:not(.in-blocks)) .outcome-tag {
      grid-area: numbers;
      justify-self: end;
    }
  }

  /* What is in the page twice, for the two layouts, is shown in one: the
     other is not drawn, and so not read either. These come last, so that
     they hold whatever else is said of an element's display. */
  @media (width >= 40rem) {
    .under-40rem {
      display: none;
    }
  }

  @media (width >= 80rem) {
    .under-80rem {
      display: none;
    }
  }

  @media (width < 40rem) {
    .from-40rem {
      display: none;
    }
  }

  /* The same, for what follows the vehicles' own layout: rows under 40rem
     and from 80rem, blocks between. */
  @media (40rem <= width < 80rem) {
    .in-rows {
      display: none;
    }
  }

  @media (width < 40rem), (width >= 80rem) {
    .in-blocks {
      display: none;
    }
  }
</style>
