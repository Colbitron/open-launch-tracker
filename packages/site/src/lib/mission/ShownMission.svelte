<!--
  One mission on show, for as long as its T-zero and replay span stand
  (ShowMission.svelte starts another when they change). It makes the replay
  player and joins it to everything that shows the moment on show:

  - the replay controls, handed to the layout's place for them;
  - the text view, rendered here;
  - the globe, through the layout's MissionOnGlobe, with the view center
    the viewer chooses in the text view, or by a click or a tap on a
    vehicle on the globe;
  - the address, which carries the moment while the clock is paused, in a
    replay or a preview;
  - the place the viewer left the mission at, kept in the browser as they
    go and taken up when the mission is next shown (place-left.ts);
  - the announcements to assistive technology, among them each change of
    how the mission is viewed: live, in replay or in preview, and a
    vehicle's outcome when it comes to be said, as the report it is;
  - the notice over the globe that a vehicle is out of view, while Earth is
    the view center, with a button that makes it the center
    (out-of-view.ts), and, for a vehicle drawn about the Sun-Earth L2
    point, a second that makes L2 the center.

  A T-zero that moves, and a hold that begins or ends, are given to the
  player, and nothing starts again: a chosen moment keeps its place on the
  mission clock (clock.ts, `moveTZero`, `hold`), live moves with the
  present, or stands at the held value, and the change is announced, with
  where live now stands, never with the events live was moved past
  (countdown-news.ts).

  None of them depends on another. If the 3D view cannot be shown, the
  controls and the text view carry on.

  An Upcoming mission with no mission clock, because live timing is
  unavailable or its current attempt was scrubbed, has no player: no
  replay controls are handed over and the address carries no moment. The
  text view says which it is, and the log says it once, as it comes about
  or as the page opens on it. Nothing is animated, and no time is guessed:
  the globe shows each vehicle where its trajectory starts, at the launch
  site, with each trajectory drawn from there, and the text view says the
  same of each. A mission that has not lifted off is where it starts.
-->
<script lang="ts" module>
  import type { HandedOver } from "#lib/mission/opening.js";

  /**
   * Keeps the place of the mission on show now, if one is, and hands over
   * what a copy that takes over from it keeps: set by the component that
   * shows it. When a mission starts again while on show, the component that
   * takes over is made before the one that goes is destroyed, so it asks
   * here first, reads a place that is up to date, and keeps the view center
   * on show, so that the camera does not move.
   */
  let handOverOnShow: (() => HandedOver) | undefined;
</script>

<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { replaceAddress } from "#lib/address.js";
  import { someLineFades } from "#lib/3d-view/mission-drawing.js";
  import { getMissionOnGlobe } from "#lib/3d-view/mission-on-globe.svelte.js";
  import { vehicleModelsOf } from "#lib/3d-view/vehicle-model-catalog.js";
  import { viewerFormatters } from "#lib/format.js";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator, isolated } from "#lib/i18n.js";
  import { getUnitsPreference } from "#lib/units.svelte.js";
  import { missionClockText } from "#lib/mission-clock-text.js";
  import {
    announcementLines,
    announceWhenDue,
    changesBetween,
    heldAfterJump,
    keptAnnouncements,
    NOTHING_HELD,
    outcomesSeenAtStart,
    outcomesToAnnounce,
    ranOn,
    sameTiming,
  } from "#lib/mission/announcements.js";
  import type {
    AnnouncementLine,
    Change,
    ClockReading,
    OutcomesSeen,
  } from "#lib/mission/announcements.js";
  import { countdownNews, countdownSeen } from "#lib/mission/countdown-news.js";
  import type {
    CountdownLine,
    CountdownSeen,
  } from "#lib/mission/countdown-news.js";
  import {
    COUNTDOWN_NOTICE_ID,
    countdownLineWords,
    saysNotice,
  } from "#lib/mission/countdown-words.js";
  import {
    eventName,
    eventNameWithStanding,
  } from "#lib/mission/event-words.js";
  import { missionKey, vehicleName } from "#lib/mission/mission-to-show.js";
  import type {
    EventToShow,
    TakenInMission,
  } from "#lib/mission/mission-to-show.js";
  import { endAnnouncedWords } from "#lib/mission/outcome-words.js";
  import { NONE_OUT_OF_VIEW, outOfViewNext } from "#lib/mission/out-of-view.js";
  import OutOfViewNotice from "#lib/mission/OutOfViewNotice.svelte";
  import { moonPathOf, sunEarthL2Center } from "#lib/3d-view/frame-center.js";
  import {
    browserLinkPlatform,
    chooseLinkMethod,
    passOnLink,
  } from "#lib/mission/link-method.js";
  import type {
    LinkMethod,
    LinkPassed,
    LinkPlatform,
  } from "#lib/mission/link-method.js";
  import {
    beforeEveryTrajectory,
    labelsInUse,
    previewShows,
    vehicleStatusAt,
  } from "#lib/mission/text-view.js";
  import TextView from "#lib/mission/TextView.svelte";
  import { vehiclesLineWords } from "#lib/mission/vehicle-words.js";
  import {
    NOTHING_SEEN,
    viewingNews,
  } from "#lib/mission/viewing-announcements.js";
  import type { ViewingSeen } from "#lib/mission/viewing-announcements.js";
  import {
    canBeCentered,
    centerFromPick,
    EARTH_CENTER,
    inPickOrder,
    L2_CENTER,
    MOON_CENTER,
    openingCenter,
    sameCenter,
    viewFits,
  } from "#lib/mission/view-center.js";
  import type { ViewCenter } from "#lib/mission/view-center.js";
  import {
    addressWithMoment,
    momentFromAddress,
  } from "#lib/moment-in-address.js";
  import {
    browserPlaceStore,
    placeCenterFields,
    whatToRestore,
  } from "#lib/mission/place-left.js";
  import {
    cameraGoesWithPlace,
    differsFromOpening,
    handOverOf,
    openedClock,
    openingKept,
    startingCenter,
  } from "#lib/mission/opening.js";
  import type { Opening } from "#lib/mission/opening.js";
  import type { PlaceLeft } from "#lib/mission/place-left.js";
  import { getPlayerArea } from "#lib/player-area.svelte.js";
  import { createReplayClock, isReading } from "#lib/replay/clock.js";
  import { createReplayPlayer } from "#lib/replay/player.svelte.js";
  import type {
    ReplayPlayer,
    ReplayPlayerOptions,
    TimeSource,
  } from "#lib/replay/player.svelte.js";
  import type { Snippet } from "svelte";
  import ReplayControls from "#lib/replay/ReplayControls.svelte";

  interface Props {
    /** The mission, as ShowMission.svelte took it in. */
    taken: TakenInMission;
    /** Where the player reads the present; `Date.now` if omitted. */
    timeSource?: TimeSource | undefined;
    /**
     * The keys of the outcomes this mission carried before the value that
     * started it again; undefined for a mission newly on show. Read once.
     */
    outcomesKnown?: ReadonlySet<string> | undefined;
    /**
     * Where this mission's countdown stood before the value that started
     * it again; undefined for a mission newly on show. Read once.
     */
    countdownKnown?: CountdownSeen | undefined;
    /**
     * Whether the keyboard's focus went with the mission on show before
     * this one, for a mission that started again: asked once this one is
     * on the page.
     */
    focusTaken?: (() => boolean) | undefined;
    /** A page's update notice, over the globe above the out-of-view notice. */
    updateNotice?: Snippet | undefined;
    /** A line for the log, said once for each new `id`. */
    news?: { readonly id: number; readonly text: string } | undefined;
    /** Hands over the player as it starts, and undefined with it as it goes. */
    onPlayer?:
      | ((player: ReplayPlayer | undefined, gone?: ReplayPlayer) => void)
      | undefined;
  }

  const {
    taken,
    timeSource,
    outcomesKnown,
    countdownKnown,
    focusTaken,
    updateNotice,
    news,
    onPlayer,
  }: Props = $props();

  const t = getTranslator();
  // The viewer's units, for a distance said in an announcement.
  const preference = getUnitsPreference();

  const tZeroMs = untrack(() => taken.mission.tZeroMs);

  // Where the viewer left this mission, if the browser still keeps it, and
  // what of it to take up; read once, as the mission comes on show. A
  // moment in the address wins over it (place-left.ts, `whatToRestore`). A
  // mission with no mission clock has no place: nothing is kept for it and
  // nothing taken up. A page is prerendered without a mission, so this runs
  // in the browser; where it does not, there is no place.
  const places = browserPlaceStore();
  const missionId = untrack(() => taken.mission.id);
  // What the copy this one takes over from hands over, for a mission that
  // starts again while on show; a mission newly on show takes nothing.
  const handed = handOverOnShow?.();
  const handedOver = untrack(() =>
    outcomesKnown !== undefined && handed?.missionId === missionId
      ? handed
      : undefined,
  );
  const restored =
    tZeroMs === undefined || typeof location === "undefined"
      ? undefined
      : whatToRestore(
          places.placeFor(missionId, Date.now()),
          momentFromAddress(new URL(location.href)),
        );

  /** The value the mission clock is held at, while the countdown is in a hold. */
  const heldAt = (mission: TakenInMission["mission"]) =>
    mission.countdown.state === "holding"
      ? mission.countdown.heldAtSeconds
      : undefined;

  // Whether the viewer has given this page any input: a command to the
  // clock (the player's `onCommand`), or a view center chosen; the camera
  // moved by hand the camera itself says. What the clock or the mission
  // does by itself, such as the clock pausing at the end of what it covers,
  // is none. A copy that takes over is told (opening.ts, `HandedOver`), and
  // passes it on, so a page the viewer touched stays touched across any
  // number of restarts (`handOverOf`).
  let touchedByViewer = false;

  // One reading of the present, taken as the page is made, which the
  // player's clock starts at and the page's opening is worked out from, so
  // that the two agree on the moment the page opens at (`opening`, below).
  const firstReadingMs = untrack(() =>
    tZeroMs === undefined || typeof location === "undefined"
      ? undefined
      : (timeSource ?? Date.now)(),
  );

  // The player reads these once, in the browser, when its clock starts, at
  // `firstReadingMs` if that is a reading and otherwise at its own first
  // reading of the present: T-zero as it is then, which may have
  // moved since this component was made, and the hold, if there is one. The moment comes from the address
  // as the browser has it (see address.ts), or else from the place the
  // viewer left the mission at, running or paused as it was. Without a
  // T-zero there is no mission clock, and so no player. An Ended mission is
  // never viewed live: it opens as a replay whatever any clock says.
  function clockOptions(firstTZeroMs: number): ReplayPlayerOptions {
    return {
      tZeroMs: taken.mission.tZeroMs ?? firstTZeroMs,
      coverage: taken.mission.replaySpan,
      openAtSeconds:
        momentFromAddress(new URL(location.href)) ?? restored?.moment?.seconds,
      openRunning: restored?.moment?.running,
      speed: restored?.speed,
      ended: taken.mission.lifecycle === "Ended",
      heldAtSeconds: heldAt(taken.mission),
      timeSource,
      firstReadingMs,
      onCommand: () => {
        touchedByViewer = true;
      },
    };
  }
  const player =
    tZeroMs === undefined
      ? undefined
      : createReplayPlayer(() => clockOptions(tZeroMs));

  // Formatting is for the viewer's locale, which only the browser knows.
  let formatters = $state.raw<Formatters>();
  onMount(() => {
    formatters = viewerFormatters();
  });

  // The countdown. A T-zero that moves, and a hold that begins, moves or
  // ends, are given to the player in one change, which keeps the moment on
  // show where it is on the mission clock. Each change of where the
  // countdown stands is then said, once (countdown-news.ts): from where
  // it stood before this component started, for a mission that started
  // again, and for one newly on show, where it stands if it is not
  // counting. It is said once the viewer's formats are known, and never
  // lost for waiting on them.
  //
  // A mission that started again with the change, and took the keyboard's
  // focus with what it showed, as a scrub takes the replay controls, gives
  // the focus to the text view's notice of where the countdown now stands,
  // so that it is read there; the log then leaves out the notice's words,
  // which would say it twice. With no notice the focus goes to the page's
  // content.
  let timingGiven = {
    tZeroMs,
    heldAtSeconds: untrack(() => heldAt(taken.mission)),
  };
  let countdownBefore = untrack(() => countdownKnown);
  let restarted = countdownBefore !== undefined;
  $effect(() => {
    const mission = taken.mission;
    const formats = formatters;
    untrack(() => {
      if (player !== undefined && mission.tZeroMs !== undefined) {
        const timing = {
          tZeroMs: mission.tZeroMs,
          heldAtSeconds: heldAt(mission),
        };
        if (
          timing.tZeroMs !== timingGiven.tZeroMs ||
          timing.heldAtSeconds !== timingGiven.heldAtSeconds
        ) {
          timingGiven = timing;
          player.retime(timing.tZeroMs, timing.heldAtSeconds);
        }
      }
      if (formats === undefined) return;
      const seen = countdownSeen(mission);
      const lines = countdownNews(countdownBefore, seen);
      countdownBefore = seen;
      // Live moves with the countdown: where it now stands is said, and
      // nothing it was moved past (announcements.ts). A chosen moment
      // keeps its place.
      const live = player?.live ? player.missionSeconds : undefined;
      const sayAll = (said: readonly CountdownLine[]) => {
        for (const line of said) {
          say(countdownLineWords(t, formats, line, mission, live));
        }
      };
      const noticed = restarted ? lines.filter(saysNotice) : [];
      const wasRestarted = restarted;
      restarted = false;
      if (noticed.length === 0) {
        sayAll(lines);
        // With no notice, as when the clock comes back and takes the
        // focused notice away, the focus goes to the page's content, as
        // when a load ends.
        if (wasRestarted) {
          void tick().then(() => {
            if (focusTaken?.() === true) {
              document.getElementById("main")?.focus({ preventScroll: true });
            }
          });
        }
        return;
      }
      sayAll(lines.filter((line) => !saysNotice(line)));
      // Once what went is gone and the notice is drawn.
      void tick().then(() => {
        const notice = document.getElementById(COUNTDOWN_NOTICE_ID);
        if (notice !== null && focusTaken?.() === true) {
          notice.focus();
        } else {
          sayAll(noticed);
        }
      });
    });
  });

  // The positions of the vehicles with a trajectory, planned once when the
  // mission was taken in; none when its trajectories were refused.
  const positions = $derived(
    taken.vehicles.flatMap((vehicle) =>
      vehicle.shown === "trajectory" && vehicle.positions !== undefined
        ? [vehicle.positions]
        : [],
    ),
  );
  // With them, for the key: whether the globe draws some trajectory only
  // in part, its line fading out where the trajectory goes on.
  const labels = $derived(
    taken.trajectories === undefined
      ? { predicted: false, tracked: false, approximate: false }
      : {
          ...labelsInUse(taken.trajectories),
          fadingLines: someLineFades(taken.trajectories),
        },
  );

  // The next event the replay controls' button jumps to, for the text
  // view's line that names it.
  const nextEventSeconds = $derived(
    player?.nextEventSeconds(
      taken.events.map((event) => event.missionClockSeconds),
    ),
  );

  // The globe. The mission is taken off it when this component goes. If
  // another takes its place, that one's effects run after this one has
  // gone, and put its own mission there. Trajectories refused when the
  // mission was taken in are not handed over, so the globe and the text
  // view refuse the same.
  const onGlobe = getMissionOnGlobe();
  $effect(() => {
    onGlobe.trajectories = taken.trajectories;
    onGlobe.vehicleNames = taken.vehicleNames;
    onGlobe.vehicleModels = vehicleModelsOf(
      taken.mission.vehicles,
      taken.events,
      taken.mission.tZeroMs,
    );
    onGlobe.losses = taken.mission.losses;
    onGlobe.tZeroMs = taken.mission.tZeroMs;
    onGlobe.missionKey = missionKey(taken.mission);
  });
  // The Sun-Earth L2 point or the Moon, where the mission file offers it:
  // a further view center, with the paths of the mission's followed
  // payloads drawn about it in the Sun-Earth rotating frame or, with the
  // Moon, relative to Earth in a frame that does not turn (frame-center.ts). Its button is in each such payload's row. Not
  // offered with no mission clock, nor with no followed payload that has a
  // trajectory; the Moon not where the trajectories do not place it.
  const frameKind = $derived(
    taken.mission.viewCenters?.includes("sun-earth-l2") === true
      ? ("l2" as const)
      : taken.mission.viewCenters?.includes("moon") === true &&
          moonPathOf(taken.trajectories) !== undefined
        ? ("moon" as const)
        : undefined,
  );
  const framePaths = $derived(
    frameKind !== undefined && taken.mission.tZeroMs !== undefined
      ? taken.mission.vehicles.flatMap((vehicle) =>
          vehicle.kind === "payload" &&
          vehicle.followed &&
          positions.some(
            ({ trajectory }) => trajectory.vehicleId === vehicle.id,
          )
            ? [vehicle.id]
            : [],
        )
      : [],
  );
  const l2Paths = $derived(frameKind === "l2" ? framePaths : []);
  const moonPaths = $derived(frameKind === "moon" ? framePaths : []);
  // Handed to the globe only when it changes, by a key, so that the paths
  // are not planned again each time the mission is taken in anew.
  let frameCenterKey: string | undefined;
  $effect(() => {
    const { tZeroMs: at } = taken.mission;
    const next =
      frameKind !== undefined && framePaths.length > 0 && at !== undefined
        ? { kind: frameKind, tZeroMs: at, vehicleIds: framePaths }
        : undefined;
    const key =
      next === undefined
        ? undefined
        : `${next.kind} ${String(next.tZeroMs)} ${next.vehicleIds.join(" ")}`;
    untrack(() => {
      if (key === frameCenterKey && onGlobe.frameCenter !== undefined) return;
      frameCenterKey = key;
      onGlobe.frameCenter = next;
    });
  });
  // With no mission clock, as with live timing unavailable, the mission
  // has not lifted off, so each vehicle is shown where its trajectory
  // starts: at a moment before every trajectory, which no clock counts
  // from (text-view.ts, `beforeEveryTrajectory`).
  $effect(() => {
    onGlobe.missionClockSeconds =
      player === undefined
        ? beforeEveryTrajectory(taken.mission)
        : player.missionSeconds;
  });
  // The globe is lit from where the Sun is at the moment on show, live, in
  // replay or in preview. With no T-zero to show it is lit for the present,
  // and in a hold too: T-zero is then the one planned when the mission
  // clock stopped, so no moment on the clock has a time of day yet.
  $effect(() => {
    onGlobe.momentOnShowMs =
      player?.tZeroMs === undefined ||
      player.missionSeconds === undefined ||
      player.heldAtSeconds !== undefined
        ? undefined
        : player.tZeroMs + player.missionSeconds * 1000;
  });
  // What a preview shows: the plan, or, where every position on show is
  // Tracked, the projection from the last measurement, or both; said by
  // the text view, the canvas's label and the announcement of a preview.
  const shownInPreview = $derived(
    previewShows(
      positions.map((each) =>
        vehicleStatusAt(each, player?.missionSeconds, player?.liveSeconds),
      ),
    ),
  );
  $effect(() => {
    onGlobe.previewShows = shownInPreview;
  });
  // In a preview the globe also marks where each vehicle is at the live
  // moment, and draws nothing after it as flown.
  $effect(() => {
    onGlobe.liveClockSeconds =
      player?.viewing === "preview" ? player.liveSeconds : undefined;
  });
  onMount(() => () => {
    onGlobe.clear();
  });

  /** The view center a newly opened page would choose at a moment. */
  function openingCenterAt(seconds: number | undefined): ViewCenter {
    const at = taken.mission.tZeroMs;
    return openingCenter(
      positions,
      seconds,
      l2Paths.length > 0 && at !== undefined
        ? { center: sunEarthL2Center(at), vehicleIds: l2Paths }
        : undefined,
    );
  }
  // How a newly opened page shows this mission (opening.ts): the moment
  // its clock opens at with no place taken up, live or paused, and the view
  // center chosen from what is still flying then (view-center.ts,
  // `openingCenter`). Worked out once, here, from the reading the player's
  // clock starts at; nothing changes it afterwards. A mission that starts
  // again while on show keeps the opening center it had, which the copy it
  // takes over from hands over, and, where the viewer had done something
  // worth a place, its opening clock too (opening.ts, `openingKept`): one
  // worked out again from the address would take a pause the viewer made
  // for how the page opened, while an untouched page takes the clock the
  // mission now opens with, so that a change the mission makes is no place.
  const opening: Opening = untrack(() => {
    if (
      tZeroMs === undefined ||
      firstReadingMs === undefined ||
      !isReading(firstReadingMs)
    ) {
      return openingKept(handedOver, {
        center: EARTH_CENTER,
        clock: undefined,
      });
    }
    const fresh = createReplayClock(
      {
        ...clockOptions(tZeroMs),
        openAtSeconds: momentFromAddress(new URL(location.href)),
        openRunning: false,
        speed: undefined,
      },
      firstReadingMs,
    );
    return openingKept(handedOver, {
      center: openingCenterAt(fresh.missionSeconds),
      clock: openedClock(fresh),
    });
  });

  /** Whether the mission on show has a center: a vehicle it places, or a point it offers. */
  function hasCenter(center: ViewCenter): boolean {
    switch (center.kind) {
      case "earth":
        return true;
      case "l2":
        return l2Paths.length > 0;
      case "moon":
        return moonPaths.length > 0;
      case "vehicle":
        return positions.some(
          ({ trajectory }) => trajectory.vehicleId === center.vehicleId,
        );
    }
  }

  // The view center the page starts with (opening.ts, `startingCenter`):
  // the one on show, for a mission that starts again while on show; the one
  // the viewer left the mission with; Earth, where the viewer moved the
  // camera over the bare globe since the last mission went from it and
  // before this one arrived; or else the opening center. A camera moved on
  // another mission, or left away from the whole Earth by one, does not
  // count: the camera says only whether it was moved since the globe went
  // bare (view-center-camera.ts, `movedByHand`), and while another mission
  // is still on the globe nothing was moved before this one arrived. Then it changes only when the viewer chooses another in
  // the text view or on the globe. It is not in the address. The camera
  // goes to it at once, with no move, and never moves by itself afterwards.
  const starting = untrack(() =>
    startingCenter({
      handedOver,
      restored,
      cameraTouched:
        onGlobe.missionKey === undefined && onGlobe.cameraMovedByHand(),
      opening,
      has: hasCenter,
    }),
  );
  const restoredCenter = starting.center;
  let viewCenter = $state.raw<ViewCenter>(restoredCenter);
  // Whether the camera is still where the page put it about the center it
  // opened on, a vehicle or L2: until the viewer chooses a center, or the
  // camera says it was moved by hand. Not kept with the place, since a new
  // page would put it there again (opening.ts, `cameraGoesWithPlace`).
  let cameraAsOpened = starting.cameraAsOpened;
  // The camera's zoom and angle about that center, put back once the globe
  // has the center: only one kept with that very center, so none where the
  // vehicle is gone and Earth is the center instead. A mission that starts
  // again while on show was never left, and its camera stays where it is.
  const restoredCamera = untrack(() => {
    const camera = restored?.camera;
    return camera !== undefined &&
      viewFits(camera, restoredCenter) &&
      outcomesKnown === undefined
      ? camera
      : undefined;
  });
  $effect(() => {
    if (restoredCamera !== undefined) {
      onGlobe.cameraToRestore = {
        center: restoredCenter,
        view: restoredCamera,
      };
    }
  });
  const centeredVehicle = $derived.by(() => {
    if (viewCenter.kind !== "vehicle") return undefined;
    const { vehicleId } = viewCenter;
    return positions.find(
      ({ trajectory }) => trajectory.vehicleId === vehicleId,
    );
  });
  $effect(() => {
    // A vehicle the mission's trajectories no longer have cannot stay the
    // center, which is said.
    if (viewCenter.kind === "vehicle" && centeredVehicle === undefined) {
      const { vehicleId } = viewCenter;
      viewCenter = EARTH_CENTER;
      untrack(() => {
        say(
          t("announce.centerGone", {
            vehicle: isolated(vehicleName(taken.vehicleNames, vehicleId)),
          }),
        );
      });
    }
  });
  $effect(() => {
    // L2 or the Moon offered no longer, as by a mission file without it:
    // Earth.
    if (
      (viewCenter.kind === "l2" && l2Paths.length === 0) ||
      (viewCenter.kind === "moon" && moonPaths.length === 0)
    ) {
      viewCenter = EARTH_CENTER;
    }
  });
  $effect(() => {
    onGlobe.viewCenter = viewCenter;
  });
  // With L2 or the Moon as the view center no line fades
  // (frame-center-layer.ts), nor with a payload drawn about it as the
  // center more than 100,000 km from Earth, whose path is drawn about it
  // then (viewer.ts): the key leaves out its fading line there.
  const PATH_ABOUT_L2_FROM_M = 1e8;
  const noLineFades = $derived.by(() => {
    if (viewCenter.kind === "l2" || viewCenter.kind === "moon") {
      return framePaths.length > 0;
    }
    if (viewCenter.kind !== "vehicle") return false;
    if (!framePaths.includes(viewCenter.vehicleId)) return false;
    const status = vehicleStatusAt(centeredVehicle, player?.missionSeconds);
    return (
      (status.state === "flying" || status.state === "at-rest") &&
      status.fromEarthCenterM > PATH_ABOUT_L2_FROM_M
    );
  });
  const labelsShown = $derived(
    noLineFades ? { ...labels, fadingLines: false } : labels,
  );

  /** A view center's name, as the announcements say it. */
  function centerWords(center: ViewCenter): string {
    return center.kind === "earth"
      ? t("textView.centerEarth")
      : center.kind === "l2"
        ? t("view3d.frame.l2Center")
        : center.kind === "moon"
          ? t("view3d.frame.moonCenter")
          : isolated(vehicleName(taken.vehicleNames, center.vehicleId));
  }

  function chooseCenter(center: ViewCenter) {
    if (sameCenter(center, viewCenter)) return;
    viewCenter = center;
    cameraAsOpened = false;
    touchedByViewer = true;
    say(t("announce.centered", { center: centerWords(center) }));
  }

  // A click or a tap on a vehicle on the globe makes it the view center, by
  // the way its row's button does, so that what follows a choice follows
  // this one too: the button shows it, it is said, and the place kept has
  // it. Only a vehicle the button would take is taken: one with a position
  // at the moment on show. The globe offers no other (mission-layer.ts),
  // and it is checked again here by the clock the button reads. Which of
  // several at one marker, by their kinds, and that a pick of the center
  // itself goes back to Earth, as the button pressed again does, is
  // view-center.ts's to say.
  function centerOnPicked(vehicleIds: readonly string[]) {
    const seconds = player?.missionSeconds;
    const next = centerFromPick(
      inPickOrder(
        vehicleIds.filter((vehicleId) =>
          canBeCentered(
            positions.find(
              ({ trajectory }) => trajectory.vehicleId === vehicleId,
            ),
            seconds,
          ),
        ),
        (vehicleId) =>
          taken.mission.vehicles.find(({ id }) => id === vehicleId)?.kind,
      ),
      viewCenter,
    );
    if (next !== undefined) chooseCenter(next);
  }
  // Set in an effect, like the mission itself: where another mission takes
  // this one's place, its effects run after this one has cleared the globe.
  $effect(() => {
    onGlobe.onVehiclesPicked = centerOnPicked;
  });

  // The vehicles out of view, while Earth is the view center: those the 3D
  // view says are behind Earth or outside the window, of which each still
  // has a position by the clock the rows' buttons read. They are in the
  // order a pick takes vehicles at one marker, a ship or an upper stage
  // ahead of its booster (view-center.ts), so the notice's button takes
  // the one that flies on. As one text, so that what follows runs when
  // they change and not as the clock counts.
  // Undefined while a vehicle is the view center, which starts what is
  // said of them again from nothing, as a change between Earth and the
  // Moon does.
  // While L2 is the view center there is no notice at all, since nothing
  // at L2 can hide a vehicle from the camera. With the Moon as the view
  // center the notice is there, as with Earth, and a vehicle behind the
  // Moon is out of view as one behind Earth is, since the warning makes
  // sense about a body such as Earth or the Moon (GLOSSARY.md, "Out of
  // view").
  const outOfViewKey = $derived.by(() => {
    if (viewCenter.kind !== "earth" && viewCenter.kind !== "moon") {
      return undefined;
    }
    if (onGlobe.viewUnavailable) return "";
    const seconds = player?.missionSeconds;
    return inPickOrder(
      onGlobe.vehiclesOutOfView.filter((vehicleId) =>
        canBeCentered(
          positions.find(
            ({ trajectory }) => trajectory.vehicleId === vehicleId,
          ),
          seconds,
        ),
      ),
      (vehicleId) =>
        taken.mission.vehicles.find(({ id }) => id === vehicleId)?.kind,
    ).join("\n");
  });

  // The notice names a vehicle once it has been out of view for a moment,
  // and no longer the moment it is back, has no position, or the view
  // center changes (out-of-view.ts). Each is said as it comes to be named,
  // or to be the one the notice's button takes, with whom the button takes,
  // unless it was said in the last five minutes; again after the view center
  // has changed.
  let outOfView = NONE_OUT_OF_VIEW;
  let outOfViewTimer: ReturnType<typeof setTimeout> | undefined;
  let noticeVehicleIds = $state.raw<readonly string[]>([]);
  // The notice's button, while there is one: if it has the keyboard's
  // focus when the notice is to go, the focus is given to the 3D view
  // first, while the button is still in the page, and so is not dropped.
  let noticeButton: HTMLElement | undefined;
  function takeNoticeButton(notice: HTMLElement | undefined) {
    noticeButton = notice;
  }

  function noteOutOfView(key: string | undefined) {
    if (key === undefined) outOfView = NONE_OUT_OF_VIEW;
    const { next, said, waitMs } = outOfViewNext(
      outOfView,
      key === undefined || key === "" ? [] : key.split("\n"),
      Date.now(),
    );
    outOfView = next;
    if (next.named.join("\n") !== noticeVehicleIds.join("\n")) {
      if (
        next.named.length === 0 &&
        noticeButton?.contains(document.activeElement) === true
      ) {
        onGlobe.focusView();
      }
      noticeVehicleIds = next.named;
    }
    if (said !== undefined) {
      const { vehicles, target } = said;
      const name = (vehicleId: string) =>
        isolated(vehicleName(taken.vehicleNames, vehicleId));
      say(
        vehicles.length === 1 && vehicles[0] === target
          ? t("announce.outOfViewAlone", { vehicle: name(target) })
          : t("announce.outOfView", {
              count: vehicles.length,
              vehicles: vehicles.map(name),
              target: name(target),
            }),
      );
    }
    clearTimeout(outOfViewTimer);
    if (waitMs !== undefined) {
      outOfViewTimer = setTimeout(() => {
        noteOutOfView(key);
      }, waitMs);
    }
  }

  // Between Earth and the Moon as the center, what is said starts again
  // from nothing too, as it does by way of a vehicle.
  let outOfViewCenter: ViewCenter["kind"] | undefined;
  $effect(() => {
    const key = outOfViewKey;
    const centerKind = viewCenter.kind;
    untrack(() => {
      if (centerKind !== outOfViewCenter) {
        outOfViewCenter = centerKind;
        noteOutOfView(undefined);
      }
      noteOutOfView(key);
    });
  });

  /** The notice's button: the first vehicle it names becomes the view center. */
  function centerOnNoticed() {
    const [vehicleId] = noticeVehicleIds;
    if (vehicleId !== undefined) chooseCenter({ kind: "vehicle", vehicleId });
  }
  onMount(() => () => {
    clearTimeout(outOfViewTimer);
  });
  // Set in an effect, like the pick: another mission's page that takes this
  // one's place sets its own after this one has cleared the globe. A page's
  // update notice comes first, above the out-of-view notice.
  $effect(() => {
    onGlobe.notice =
      noticeVehicleIds.length > 0 || updateNotice !== undefined
        ? globeNotices
        : undefined;
  });

  // The player, for a page that asks how the mission is viewed.
  $effect(() => {
    onPlayer?.(player);
    return () => {
      onPlayer?.(undefined, player);
    };
  });

  // A page's line for the log, once for each.
  let newsSaid = untrack(() => news?.id);
  $effect(() => {
    const line = news;
    if (line === undefined || line.id === newsSaid) return;
    newsSaid = line.id;
    untrack(() => {
      say(line.text);
    });
  });

  // A vehicle that is the center and comes to have no position, past the
  // end of its trajectory or reported lost, stays the center: the camera
  // rests where its trajectory ends, which is said once, when it happens.
  // Before the start of a trajectory that starts in space, such as a
  // payload's, it rests where the trajectory starts.
  const centerHeld = $derived(
    centeredVehicle !== undefined &&
      player?.missionSeconds !== undefined &&
      !canBeCentered(centeredVehicle, player.missionSeconds),
  );
  let wasHeld = false;
  $effect(() => {
    const held = centerHeld;
    untrack(() => {
      if (held && !wasHeld && viewCenter.kind === "vehicle") {
        // In a preview, an end the plan reaches ahead of live is the plan's.
        const status = vehicleStatusAt(
          centeredVehicle,
          player?.missionSeconds,
          player?.liveSeconds,
        );
        const inPlan = status.state === "past-end" && status.endAheadOfLive;
        say(
          t(
            status.state === "before-start"
              ? "announce.centerHeldBeforeStart"
              : inPlan
                ? "announce.centerHeldInPlan"
                : "announce.centerHeld",
            {
              vehicle: isolated(
                vehicleName(taken.vehicleNames, viewCenter.vehicleId),
              ),
            },
          ),
        );
      }
      wasHeld = held;
    });
  });

  // The replay controls, in the layout's place for them.
  const removeControls =
    player === undefined ? undefined : getPlayerArea().show(controls);
  onMount(() => removeControls);

  // The moment in the address. While the clock is paused, in a replay or a
  // preview, the address
  // points to the moment on show, to the second, and while the clock moves
  // it points to none; so it is rewritten when the viewer pauses, seeks
  // while paused or sets the clock running, a moment after the last such
  // change, and never as the clock counts. It is left as it was opened
  // until the viewer first does one of those.
  const pausedAtSeconds = $derived(
    player?.mode === "paused" && player.missionSeconds !== undefined
      ? Math.floor(player.missionSeconds)
      : undefined,
  );
  const ADDRESS_SETTLES_MS = 400;
  let addressFollows = false;
  /** How the page opened: paused at a moment, or with the clock moving. */
  let opened: { pausedAtSeconds: number | undefined } | undefined;

  function writeAddress(missionSeconds: number | undefined) {
    replaceAddress(addressWithMoment(new URL(location.href), missionSeconds));
  }

  $effect(() => {
    if (player?.mode === undefined) return;
    const seconds = pausedAtSeconds;
    if (!addressFollows) {
      opened ??= { pausedAtSeconds: seconds };
      if (seconds === opened.pausedAtSeconds) return;
      addressFollows = true;
    }
    const timer = setTimeout(() => {
      writeAddress(seconds);
    }, ADDRESS_SETTLES_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  // The place the viewer leaves the mission at, kept in the browser so
  // that coming back puts them back there (place-left.ts): the moment on
  // show to the second, whether the clock is live, running or paused, the
  // speed, and the view center with the camera's zoom and angle about it.
  // It is kept a moment after the viewer pauses, seeks while paused, sets
  // the clock running, or changes the speed or the view center, when the
  // viewer's move of the camera comes to rest, and as the page is hidden or
  // left, which is when a phone may unload it; never as the clock counts or
  // as the camera follows a vehicle. A mission left as a newly opened page
  // would show it has nothing to come back to, and no place.
  function keepPlace() {
    if (player === undefined) return;
    const { mode, missionSeconds, speed } = player;
    if (mode === undefined || missionSeconds === undefined) return;
    if (speed === undefined) return;
    // The camera, if the globe has it about the center this page has. Until
    // the view has taken the camera kept with the place, as before CesiumJS
    // has loaded or where the 3D view cannot be shown, it is that one, so
    // that a place is not kept again without it.
    const camera = onGlobe.cameraView() ?? onGlobe.cameraToRestore;
    const shared = {
      missionId,
      leftAtMs: Date.now(),
      speed,
      ...placeCenterFields(viewCenter),
      camera:
        camera !== undefined &&
        sameCenter(camera.center, viewCenter) &&
        cameraGoesWithPlace({
          center: viewCenter,
          opening,
          cameraAsOpened,
          movedByHand: onGlobe.cameraMovedByHand(),
        })
          ? camera.view
          : undefined,
    };
    const place: PlaceLeft =
      mode === "live"
        ? { ...shared, mode }
        : { ...shared, mode, seconds: Math.floor(missionSeconds) };
    if (differsFromOpening(place, opening)) {
      places.keep(place);
    } else {
      places.forget(missionId, place.leftAtMs);
    }
  }

  // What a change of is worth keeping at once; the moment of a moving
  // clock is kept as the page is hidden or left.
  const placeChosen = $derived({
    mode: player?.mode,
    speed: player?.speed,
    pausedAtSeconds,
    viewCenter,
  });
  $effect(() => {
    if (placeChosen.mode === undefined) return;
    const timer = setTimeout(() => {
      untrack(keepPlace);
    }, ADDRESS_SETTLES_MS);
    return () => {
      clearTimeout(timer);
    };
  });
  // Set in an effect, like the pick: another mission's page that takes this
  // one's place sets its own after this one has cleared the globe.
  $effect(() => {
    onGlobe.onCameraMoved = keepPlace;
  });
  // What a copy that takes over keeps, for a mission that starts again
  // while on show: the view center on show, the opening, whether the
  // camera is still as the page put it, and whether the viewer touched the
  // page (opening.ts, `handOverOf`). Only a page the viewer touched keeps
  // its place first: an untouched one has nothing to come back to, even
  // where its clock paused by itself at the end of what it covers, and what
  // takes over opens as the mission now opens.
  function handOver(): HandedOver {
    const handed = handOverOf({
      missionId,
      center: viewCenter,
      opening,
      cameraAsOpened,
      handedOver,
      viewerInput: touchedByViewer,
      cameraMovedByHand: onGlobe.cameraMovedByHand(),
    });
    if (handed.touched) keepPlace();
    return handed;
  }
  onMount(() => {
    const whenHidden = () => {
      if (document.visibilityState === "hidden") keepPlace();
    };
    document.addEventListener("visibilitychange", whenHidden);
    window.addEventListener("pagehide", keepPlace);
    handOverOnShow = handOver;
    return () => {
      document.removeEventListener("visibilitychange", whenHidden);
      window.removeEventListener("pagehide", keepPlace);
      // The mission goes off show, as when the viewer follows a link within
      // the site. One that has started again has handed its place on
      // already, and what took over keeps it from here.
      if (handOverOnShow === handOver) {
        handOverOnShow = undefined;
        keepPlace();
      }
    };
  });

  // How a link to the moment on show is passed on, chosen once the page
  // runs in the browser, so that the button's words are always true and
  // the button is there only where something can work (link-method.ts).
  let linkPlatform: LinkPlatform | undefined;
  let link = $state<{ method: LinkMethod; touch: boolean }>();
  onMount(() => {
    linkPlatform = browserLinkPlatform();
    const method = chooseLinkMethod(linkPlatform);
    link =
      method === undefined
        ? undefined
        : {
            method,
            touch: linkPlatform.touch,
          };
  });

  /**
   * Passes on an address for the moment on show, by the method chosen when
   * the page loaded, with the mission's name as the title of a share; the
   * older copy command runs inside the press. Where
   * the browser refuses, the page's own address is pointed at the moment,
   * and the address is given back, for the text view to show to copy by
   * hand. Never throws.
   */
  async function copyLink(): Promise<{ passed: LinkPassed; url: string }> {
    const url = addressWithMoment(
      new URL(location.href),
      player?.missionSeconds,
    ).href;
    const passed =
      link === undefined || linkPlatform === undefined
        ? "refused"
        : await passOnLink(link.method, linkPlatform, {
            title: taken.mission.name,
            url,
          });
    if (passed === "refused") writeAddress(player?.missionSeconds);
    return { passed, url };
  }

  // Announcements; announcements.ts says what is worth one, when, and in
  // how many lines. The log keeps the latest few lines, and always the
  // whole of what was said last.
  const KEPT_ANNOUNCEMENTS = 6;
  let announcements = $state.raw<{ id: number; text: string }[]>([]);
  let announced = 0;
  let lastReading: ClockReading | undefined;
  let held = NOTHING_HELD;
  let heldTimer: ReturnType<typeof setTimeout> | undefined;

  function inWords(line: AnnouncementLine, formats: Formatters): string {
    const clock = (event: EventToShow) =>
      missionClockText(t, formats, event.missionClockSeconds);
    switch (line.kind) {
      // What is planned is said as the plan, never as something that
      // happened: announcements.ts marks it.
      case "arrived": {
        const [first] = line.events;
        return t(
          line.planned ? "announce.arrivedInPreview" : "announce.arrived",
          {
            clock: first === undefined ? "" : clock(first),
            events: line.events.map((event) => eventNameWithStanding(t, event)),
          },
        );
      }
      case "event-passed": {
        const { event } = line;
        return t(
          event.flownState === "not-flown"
            ? "announce.eventNotFlown"
            : event.flownState === "flown-differently"
              ? "announce.eventFlownDifferently"
              : line.planned
                ? "announce.eventPlanned"
                : "announce.eventPassed",
          { event: eventName(t, event), clock: clock(event) },
        );
      }
      // Many at once, as at a high speed: how many were flown, and the last.
      case "events-passed":
        return t(
          line.planned ? "announce.eventsPlanned" : "announce.eventsPassed",
          {
            count: line.count,
            event: eventName(t, line.last),
            clock: clock(line.last),
          },
        );
      case "events-not-as-planned":
        return t("announce.eventsNotAsPlanned", {
          events: line.events.map((event) => eventNameWithStanding(t, event)),
        });
      case "vehicles":
        return vehiclesLineWords(t, formats, {
          vehicles: line.vehicleIds.map((vehicleId) =>
            vehicleName(taken.vehicleNames, vehicleId),
          ),
          status: line.status,
          planned: line.planned,
          units: preference.units,
        });
      // A report, said as one: according to whom, and when where a time
      // is given.
      case "outcome": {
        const { outcome } = line;
        const vehicle = vehicleName(taken.vehicleNames, outcome.vehicleId);
        return outcome.kind === "lost"
          ? vehiclesLineWords(t, formats, {
              vehicles: [vehicle],
              status: { state: "lost", loss: outcome.loss },
            })
          : endAnnouncedWords(t, formats, outcome, vehicle);
      }
    }
  }

  /** Says one line at once: something the viewer has just done. */
  function say(text: string) {
    announcements = keptAnnouncements(
      announcements,
      [{ id: (announced += 1), text }],
      KEPT_ANNOUNCEMENTS,
    );
  }

  function announce(changes: readonly Change[]) {
    const {
      say: due,
      next,
      waitMs,
    } = announceWhenDue(held, changes, Date.now());
    held = next;
    clearTimeout(heldTimer);
    if (waitMs !== undefined) {
      heldTimer = setTimeout(() => {
        announce([]);
      }, waitMs);
    }
    const formats = formatters;
    if (due.length === 0 || formats === undefined) return;
    // Every line of what is said now is added; only older ones are let go.
    const lines = announcementLines(due).map((line) => ({
      id: (announced += 1),
      text: inWords(line, formats),
    }));
    announcements = keptAnnouncements(announcements, lines, KEPT_ANNOUNCEMENTS);
  }

  // The outcomes this mission carried before it started, and then those
  // seen at each look, so that each is announced once each time it comes
  // to be said.
  const outcomesKnownAtStart = untrack(() => outcomesKnown);
  let outcomesSeen: OutcomesSeen | undefined;

  $effect(() => {
    if (player === undefined) return;
    const {
      missionSeconds: seconds,
      mode,
      speed,
      liveSeconds,
      tZeroMs: tZeroOnClock,
      heldAtSeconds,
    } = player;
    // Looked at whenever the outcomes change too: one that the status file
    // brings is announced as it comes, with the clock moving or held.
    const { outcomes } = taken;
    if (seconds === undefined || mode === undefined || speed === undefined) {
      return;
    }
    const reading: ClockReading = {
      seconds,
      mode,
      speed,
      liveSeconds,
      tZeroMs: tZeroOnClock,
      heldAtSeconds,
    };
    untrack(() => {
      const before = lastReading;
      lastReading = reading;
      // Not while T-zero moves, or a hold begins or ends: what live is
      // moved past did not pass.
      const clockRanOn =
        before !== undefined &&
        sameTiming(before, reading) &&
        ranOn(before, reading);
      // A jump keeps of the outcomes held back only those still said where
      // it lands.
      if (
        before !== undefined &&
        sameTiming(before, reading) &&
        !clockRanOn &&
        seconds !== before.seconds
      ) {
        held = heldAfterJump(held, seconds);
      }
      const reported = outcomesToAnnounce(
        outcomesSeen ?? outcomesSeenAtStart(outcomesKnownAtStart, outcomes),
        outcomes,
        seconds,
        clockRanOn,
      );
      outcomesSeen = reported.seen;
      const changes = [
        ...(before === undefined
          ? []
          : changesBetween(
              { events: taken.events, vehicles: positions },
              before,
              reading,
            )),
        ...reported.changes,
      ];
      if (changes.length > 0) announce(changes);
    });
  });
  onMount(() => () => {
    clearTimeout(heldTimer);
  });

  // A page that opens where the viewer left the mission says so, once: the
  // moment, and whether the clock runs, when the moment came from the place
  // kept, and a vehicle that is the view center again. A place that brings
  // back neither is not announced, nor is a moment the address gave. A
  // mission that starts again while on show (ShowMission.svelte) was never
  // left: it carries on from its place, and nothing is said of that.
  let restoreSaid =
    restored === undefined || outcomesKnownAtStart !== undefined;
  $effect(() => {
    if (restoreSaid) return;
    const seconds = player?.missionSeconds;
    const formats = formatters;
    if (seconds === undefined || formats === undefined) return;
    restoreSaid = true;
    untrack(() => {
      if (restored?.moment !== undefined) {
        say(
          t(
            player?.running
              ? "announce.restoredRunning"
              : "announce.restoredPaused",
            { clock: missionClockText(t, formats, seconds) },
          ),
        );
      }
      if (restoredCenter.kind !== "earth" && !onGlobe.viewUnavailable) {
        say(t("announce.centered", { center: centerWords(restoredCenter) }));
      }
    });
  });

  // Each change of how the mission is viewed, live, replay or preview, is
  // said once it has held for a moment, and only the way that holds then
  // (viewing-announcements.ts); a preview is said with what it means.
  let viewingState = NOTHING_SEEN;
  let viewingTimer: ReturnType<typeof setTimeout> | undefined;
  const viewingWords = {
    live: "announce.viewingLive",
    replay: "announce.viewingReplay",
    preview: "announce.viewingPreview",
    "live-reached-preview": "announce.liveReachedPreview",
  } as const;

  function noteViewing(reading: ViewingSeen | undefined) {
    const {
      say: news,
      next,
      waitMs,
    } = viewingNews(viewingState, reading, Date.now());
    viewingState = next;
    if (news === "preview" && shownInPreview !== "plan") {
      say(
        t(
          shownInPreview === "projection"
            ? "announce.viewingPreviewProjected"
            : "announce.viewingPreviewMixed",
        ),
      );
    } else if (news !== undefined) say(t(viewingWords[news]));
    clearTimeout(viewingTimer);
    if (waitMs !== undefined) {
      viewingTimer = setTimeout(() => {
        noteViewing(undefined);
      }, waitMs);
    }
  }

  $effect(() => {
    const viewing = player?.viewing;
    const seconds = player?.missionSeconds;
    if (viewing === undefined || seconds === undefined) return;
    untrack(() => {
      noteViewing({ viewing, seconds });
    });
  });
  onMount(() => () => {
    clearTimeout(viewingTimer);
  });
</script>

{#snippet controls()}
  {#if player !== undefined}
    <ReplayControls
      {player}
      span={taken.mission.replaySpan}
      events={taken.events}
      labels={labelsShown}
      {formatters}
      onSay={say}
    />
  {/if}
{/snippet}

<!-- Shown by the 3D view, over the globe. Its button goes the way a row's
     does, so the choice is said, shown in the row and kept with the place. -->
{#snippet outOfViewNotice()}
  <OutOfViewNotice
    vehicles={noticeVehicleIds.map((id) => vehicleName(taken.vehicleNames, id))}
    onCenter={centerOnNoticed}
    onCenterL2={noticeVehicleIds.some((id) => l2Paths.includes(id))
      ? () => {
          chooseCenter(L2_CENTER);
        }
      : undefined}
    onCenterMoon={viewCenter.kind === "earth" &&
    noticeVehicleIds.some((id) => moonPaths.includes(id))
      ? () => {
          chooseCenter(MOON_CENTER);
        }
      : undefined}
    onButton={takeNoticeButton}
  />
{/snippet}

{#snippet globeNotices()}
  <div class="notices">
    {@render updateNotice?.()}
    {#if noticeVehicleIds.length > 0}
      {@render outOfViewNotice()}
    {/if}
  </div>
{/snippet}

<TextView
  {taken}
  labels={labelsShown}
  missionSeconds={player?.missionSeconds}
  viewing={player?.viewing}
  liveSeconds={player?.liveSeconds}
  {nextEventSeconds}
  {formatters}
  {link}
  onCopyLink={copyLink}
  center={viewCenter}
  centerOffered={!onGlobe.viewUnavailable}
  {l2Paths}
  {moonPaths}
  onCenter={chooseCenter}
  onSay={say}
/>

<!-- Read out by a screen reader as each line is added, and seen by no one;
     the text view above says the same and more. -->
<div
  class="visually-hidden"
  role="log"
  aria-label={t("textView.announcements")}
>
  {#each announcements as line (line.id)}
    <p>{line.text}</p>
  {/each}
</div>

<style>
  /* The update notice above the out-of-view notice, both at the line's
     end; around them the pointer reaches the globe. */
  div.notices {
    display: grid;
    gap: var(--space-xs);
    justify-items: end;
    pointer-events: none;
  }

  div.notices > :global(*) {
    pointer-events: auto;
  }
</style>
