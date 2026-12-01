<!--
  The timeline: the whole of what the mission's data covers, with the
  moment on show and the events as marks. The replay controls write the
  mission-clock times of its two ends beneath it.

  For a mission that can be viewed live it shows where live is and which
  side of it the moment on show is on, in three ways, none of them color
  alone:

  - the live moment has a mark of its own, a pointer with the word "Live";
  - the line is unbroken up to it, which has happened, and dotted after
    it, which has not. The part behind the moment on show is in the
    link color: unbroken where it has happened, and dotted where the viewer
    has looked ahead of live;
  - the thumb is filled in a replay and at live, and hollow in a preview.

  Where a place along the timeline is in time comes from the scale it is
  given (timeline-scale.ts), and from nowhere else: every mark and the
  thumb are placed by it, and the pointer and the keys read it back. The
  viewer chooses the scale (ReplayControls); this component is the same
  for every one, and nothing moves by itself when the scale changes: the
  marks and the thumb are drawn at their new places at once, with no
  animation, with or without the preference for reduced motion.

  Marks too close to tell apart are drawn as one (timeline-marks.ts). A
  cross or a diamond, for an event not flown as planned, is never one of
  them, and is cased in the surface's color so that it reads over a block
  of ticks.

  How long the timeline is follows the number of the mission's events
  (timeline-length.ts), not the screen. The room is the length it has on
  screen. A mission with few events is the room's length, and is drawn as
  it would be with no rule at all. One with many is longer, and the line,
  the marks, the thumb and the input beneath them are then inside an
  element that scrolls sideways and shows a part of the timeline at a
  time:

  - it follows the moment on show: it steps on when the thumb comes into
    the margin at the edge it is moving toward, and goes to the thumb when
    a jump takes it out of view (timeline-following.ts has the rules, and
    timeline-following.svelte.ts joins them to the element);
  - the viewer scrolls it with a sideways wheel, Shift and the wheel, or a
    sideways swipe on a trackpad, as the browser does it, and with an
    up-and-down wheel or swipe over it, which scrolls it sideways while
    there is more that way and the page once there is not. Scrolled so that
    the thumb is in a margin or out of view, it stops following, and stays
    where it was put until the thumb is back in view clear of the margins,
    the viewer moves the thumb on the timeline, or "Resume following" is
    pressed: a button at the edge the thumb is beyond, there only while
    the thumb is out of view, before the input in the Tab order. It keeps
    the keyboard's focus when pressed from the keyboard, as the list of
    events' does;
  - the browser's scrollbar is not drawn, and the line fades over its last
    pixels at an edge where the timeline goes on. The overview under the
    timeline (TimelineOverview.svelte) shows where in the whole the part
    in view is, and scrolls it too;
  - while the thumb is dragged and the pointer is in a margin of the part
    in view or past its edge, the timeline scrolls toward that side under
    the pointer, faster the nearer the edge, and the thumb stays under the
    pointer (timeline-pointer.ts). Let go there, the timeline steps on by
    the rule above. That is the viewer's own movement, and is made for one
    who asks for reduced motion too;
  - the live mark's name stays in view: where it would pass an edge of the
    part in view it is held there, in the strip it stands in, and once
    the mark itself is beyond that edge an arrow before or after the word
    points to it. It is words, not a control, and stands just inside
    "Resume following" where that is at the same edge;
  - the scrolling element is no Tab stop and has no role: for the keyboard
    and for assistive technology the timeline is the one slider it was,
    as long as the whole timeline, so a place is still a place. The keys
    move the thumb, and the timeline follows it;
  - a finger scrolls it with a sideways swipe anywhere but on the thumb,
    with the browser's own momentum; see the finger's rule below.

  Underneath it is a native range input, which takes the keyboard and is
  what assistive technology meets. The pointer is read by a layer over it,
  not by the input: the thumb must stay under a pointer that stands still
  while the timeline scrolls beneath it, and a still pointer sends the
  input nothing. The layer is the input's own label, so that letting it
  go gives the slider the focus as any label gives its control. It is
  hidden from assistive technology and holds no words: the slider's name
  is the word "Timeline" that the replay controls show over the timeline,
  which the slider takes by its id (`aria-labelledby`, `nameId`). That
  word is hidden from assistive technology as text, so that the name is
  met once, on the slider. (So Chrome's accessibility tree has it; no
  screen reader has been tried.)

  A press moves the thumb to the place under the pointer, unless it is on
  the thumb, which it then takes hold of where it is; the pointer has the
  thumb until it is let go, and the input then has the keyboard's focus,
  with no ring.

  That is a mouse. A finger cannot both scroll and drag with one swipe, so
  under a finger, and under a pen, which a browser scrolls by as it does
  by a finger, the rule is another, and the same on every mission, a
  timeline that fits its room included (timeline-pointer.ts, `pressDoes`):

  - a sideways swipe scrolls a timeline that scrolls, and an up-and-down
    one scrolls the page. Neither moves the thumb;
  - a tap moves the thumb to the place tapped. A finger that goes down
    within 0.1 s of the viewer's last scroll of the timeline stops its
    momentum and is no tap, though the browser still sends its press and
    its release;
  - the thumb is dragged by its hold, which takes a finger within 44 by 44
    CSS pixels around a thumb drawn no wider than for a mouse. A finger
    takes hold of the thumb where it is and drags it from there. A tap on
    the hold beside the drawn thumb is a tap on that place.

  The layer reads the finger for this too, because a native range input
  moves on the first touch, before the browser knows that the swipe is a
  scroll. The timeline does not step while a finger is on it.

  The input itself is not drawn; the line, the marks and the thumb over it
  are, because:

  - the timeline need not be to scale (timeline-scale.ts), so the input
    counts places along its length, from 0 to 1, not seconds;
  - what the input says of itself is the mission clock, such as
    "T+00:02:19", never a number or a percentage, and in a preview that it
    is one: "T+07:00:00, in preview";
  - while the clock runs with the keyboard's focus on the input, the input
    is left as it was. A screen reader speaks each change in the value of
    the control in focus, and would speak every second of a running clock.
    It is brought up to date when the viewer moves it, when the clock
    stops, and whenever focus is elsewhere.

  Dragging holds the clock: once the pointer moves the thumb, a running
  clock is paused until the pointer is let go, and then runs on from the
  chosen moment, so the thumb stays under the pointer and nothing pulls
  against it. A press that moves nothing changes nothing: live stays live.
  A pointer that brings the thumb onto the live mark, within a few pixels,
  goes to live, so that leaving a preview or a replay for live needs no
  aim; the keys step past it, and "Go to live" is beside them.

  On a narrow screen, where the words beside the mission clock have no
  room to say how far ahead of live a preview is, the timeline says it:
  "5 hr 59 min ahead", over the thumb, in the strip the live mark's name
  stands in. It keeps clear of that name wherever it is drawn, held at an
  edge included, and of the end of the timeline. It stands over the thumb,
  so it is not shown while the thumb is out of view.

  The timeline runs in the reading direction, from the inline start to the
  inline end, so it is mirrored where text runs right to left, as the
  browser's own range input is and as the spec asks of controls that have a
  direction. The arrow keys follow what is on screen: the key that points
  to the later end of the timeline moves later. An arrow key moves a share
  of the timeline's length, and with Shift one second of the mission clock
  (timeline-scale.ts, `steppedSeconds`); the input's description says so.
-->
<script lang="ts">
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import { missionClockText } from "#lib/mission-clock-text.js";
  import type { EventToShow } from "#lib/mission/mission-to-show.js";
  import type { MissionClockSpan } from "#lib/replay/clock.js";
  import type { ReplayPlayer } from "#lib/replay/player.svelte.js";
  import {
    createTimelineFollowing,
    readsRightToLeft,
  } from "#lib/replay/timeline-following.svelte.js";
  import type { PartInView } from "#lib/replay/timeline-following.svelte.js";
  import {
    momentsWithEvents,
    timelineLength,
    timelineMargin,
  } from "#lib/replay/timeline-length.js";
  import { timelineMarks } from "#lib/replay/timeline-marks.js";
  import {
    DRAG_FROM_PX,
    edgeScrollSpeed,
    isTap,
    placeUnderPointer,
    pressDoes,
    wheelStart,
  } from "#lib/replay/timeline-pointer.js";
  import {
    steppedSeconds,
    timelineStepForKey,
  } from "#lib/replay/timeline-scale.js";
  import type { TimelineScale } from "#lib/replay/timeline-scale.js";

  interface Props {
    player: ReplayPlayer;
    /** The stretch of the mission clock the timeline shows. */
    span: MissionClockSpan;
    events: readonly EventToShow[];
    /** How places along the timeline map to mission-clock times. */
    scale: TimelineScale;
    /** What the scale in force is, in words, for the timeline's description. */
    scaleHint: string;
    /** The viewer's formatters; undefined until the page runs in the browser. */
    formatters: Formatters | undefined;
    /** Why the timeline cannot be used now, as before the clock starts; undefined when it can. */
    unavailable: string | undefined;
    /** Says a line in the mission's log at once: something the viewer has just done. */
    onSay: (text: string) => void;
    /**
     * Hands over the part of the timeline in view, for the overview, once
     * the timeline is in the page, and undefined when it leaves it.
     */
    onInView?: (inView: PartInView | undefined) => void;
    /**
     * The id of the element that holds the timeline's name, which the
     * replay controls show over it and the slider takes as its own.
     */
    nameId: string;
    /**
     * The viewer has used the timeline: pressed it, moved its thumb with a
     * key, scrolled it with an up-and-down wheel, or pressed the overview.
     * Called each time. A sideways wheel or swipe on a trackpad, which the
     * browser scrolls it by, is not told from the timeline's own steps and
     * does not count.
     */
    onUsed?: () => void;
    /**
     * Hands over the slider itself, the native input, once it is in the
     * page, for whoever must give it the keyboard's focus, and undefined
     * when it leaves it.
     */
    onSlider?: (slider: HTMLInputElement | undefined) => void;
  }

  const {
    player,
    span,
    events,
    scale,
    scaleHint,
    formatters,
    unavailable,
    onSay,
    onInView,
    nameId,
    onUsed,
    onSlider,
  }: Props = $props();

  const t = getTranslator();
  const hintId = $props.id();
  const whyId = `${hintId}-why`;
  const keysId = `${hintId}-keys`;
  const liveHintId = `${hintId}-live`;
  const followId = `${hintId}-follow`;
  const inputId = `${hintId}-input`;

  /**
   * The room: how long a line the timeline has on screen, in CSS pixels; 0
   * until it is laid out.
   */
  let roomPx = $state(0);
  /** How long the timeline's element is on screen: the room and its thumb's width. */
  let sliderPx = $state(0);
  /**
   * How far inside each edge of that element the line starts and ends: half
   * the width of the input's own thumb.
   */
  const thumbHalfPx = $derived(Math.max((sliderPx - roomPx) / 2, 0));
  /**
   * How long the timeline's line is, in CSS pixels: the room's length, or
   * longer for a mission with many events, and the timeline then scrolls.
   */
  const lengthPx = $derived(
    timelineLength(momentsWithEvents(events, span), roomPx),
  );
  const scrolls = $derived(lengthPx > roomPx);

  const marks = $derived(timelineMarks(events, span, scale, lengthPx));

  const clockText = (missionClockSeconds: number) =>
    formatters === undefined
      ? ""
      : missionClockText(t, formatters, missionClockSeconds);

  const place = $derived(
    player.missionSeconds === undefined
      ? undefined
      : scale.placeOf(player.missionSeconds),
  );
  /**
   * Where the live moment is along the timeline, for a mission that can be
   * viewed live: at the start while live is before the timeline starts.
   * Undefined for a mission that cannot, all of which has happened.
   */
  const livePlace = $derived(
    player.liveSeconds === undefined
      ? undefined
      : scale.placeOf(player.liveSeconds),
  );
  /** How far along the timeline has happened: all of it, with no live moment. */
  const happened = $derived(livePlace ?? 1);
  const preview = $derived(player.viewing === "preview");
  /** The mission clock at a moment, and that it is a preview when it is. */
  const momentText = (missionClockSeconds: number) =>
    preview
      ? t("player.timelineInPreview", { clock: clockText(missionClockSeconds) })
      : clockText(missionClockSeconds);
  /** What the input says its value is; it changes once a second. */
  const valueText = $derived(
    player.missionSeconds === undefined
      ? ""
      : momentText(player.missionSeconds),
  );

  /**
   * How far ahead of live a preview is, for a narrow screen: "5 hr 59 min
   * ahead". Undefined in any other way of viewing.
   */
  const ahead = $derived(
    preview &&
      player.missionSeconds !== undefined &&
      player.liveSeconds !== undefined &&
      formatters !== undefined
      ? t("viewing.ahead", {
          span: formatters.timeSpan(
            Math.floor(player.missionSeconds) - Math.floor(player.liveSeconds),
          ),
        })
      : undefined,
  );
  /** The widths of the live mark's name and of the words above, in CSS pixels. */
  let liveNamePx = $state(0);
  let aheadPx = $state(0);
  /** The room left between those words and the live mark's name, and how far they may pass the line's end, in CSS pixels. */
  const AHEAD_GAP_PX = 3;
  const AHEAD_OVERHANG_PX = 8;
  /**
   * How far the live mark's name is moved along from over its pointer, in
   * CSS pixels, on a timeline that scrolls: there, what reaches past an
   * end of the timeline is cut off, where on one that fits it shows over
   * the page beside it. So the name stays within the timeline, as far out
   * as the thumb reaches, and the pointer stays at the live moment.
   */
  const liveNameShiftPx = $derived.by(() => {
    if (!scrolls || livePlace === undefined) return 0;
    const middle = livePlace * lengthPx;
    const reach = liveNamePx / 2 - AHEAD_OVERHANG_PX;
    return Math.max(reach - middle, 0) - Math.max(middle + reach - lengthPx, 0);
  });
  let input = $state<HTMLInputElement>();
  $effect(() => {
    onSlider?.(input);
    return () => onSlider?.(undefined);
  });

  /** The timeline's element: the part in view and what stands over it. */
  let slider = $state<HTMLElement>();
  /** The element the timeline scrolls in, where it is longer than its room. */
  let scroller = $state<HTMLElement>();
  /**
   * Whether a pointer is down on the timeline, or on the overview beside
   * it: nothing moves under it.
   */
  let held = $state(false);
  let heldBeside = $state(false);
  /**
   * Whether a finger is on the timeline. Its touches say so, not its
   * pointer, which the browser cancels when it starts to scroll while the
   * finger is still down.
   */
  let fingerOn = $state(false);
  const following = createTimelineFollowing({
    scroller: () => scroller,
    place: () => place,
    lengthPx: () => lengthPx,
    roomPx: () => roomPx,
    scale: () => scale,
    held: () => held || heldBeside || fingerOn,
  });

  // The overview, which the replay controls put under the timeline, shows
  // the part in view and scrolls the timeline for the viewer.
  const partInView: PartInView = {
    get scrolls() {
      return scrolls;
    },
    get lengthPx() {
      return lengthPx;
    },
    get roomPx() {
      return roomPx;
    },
    get start() {
      return following.start;
    },
    scrollTo(start, rightToLeft) {
      following.scrollByViewer(start, rightToLeft);
    },
    hold(down) {
      heldBeside = down;
      if (down) onUsed?.();
    },
  };
  $effect(() => {
    onInView?.(partInView);
    return () => onInView?.(undefined);
  });

  /** The widths of "Resume following" and of the live mark's name held at an edge, in CSS pixels. */
  let resumePx = $state(0);
  let heldNamePx = $state(0);
  /** The room left between "Resume following" and the name held inside it, in CSS pixels. */
  const HELD_GAP_PX = 4;

  // "Resume following" is there while the timeline does not follow and the
  // thumb is out of view, at the edge it is beyond. Pressed from the
  // keyboard, it stays for as long as it has the keyboard's focus,
  // unavailable and saying why, so that pressing it never drops the focus
  // of whoever pressed it.
  const thumbBeyond = $derived(following.thumbBeyond);
  let resumeKeptAt = $state<"start" | "end">();
  const resumeAt = $derived(
    following.following ? resumeKeptAt : (thumbBeyond ?? resumeKeptAt),
  );
  function resumeFollowing(button: HTMLButtonElement) {
    if (following.following) return;
    resumeKeptAt = button.matches(":focus-visible") ? resumeAt : undefined;
    following.resume();
    onSay(t("announce.timelineFollowed"));
  }

  /**
   * Where the live mark's name is drawn, from its start to its end in CSS
   * pixels from the start of the line. On a timeline that scrolls it is
   * held at an edge of the part in view where it would otherwise pass it,
   * `inset` inside that edge, which is the width of "Resume following"
   * where that stands there; `beyond` says that the mark itself is past
   * that edge, and the name then carries an arrow.
   */
  const liveName = $derived.by(() => {
    if (livePlace === undefined) return undefined;
    const mark = livePlace * lengthPx;
    const middle = mark + liveNameShiftPx;
    const over = {
      heldAt: undefined,
      start: middle - liveNamePx / 2,
      end: middle + liveNamePx / 2,
    };
    if (!scrolls) return over;
    const insetAt = (edge: "start" | "end") =>
      resumeAt === edge ? resumePx + HELD_GAP_PX : 0;
    const viewStart = following.start - thumbHalfPx + insetAt("start");
    const viewEnd = following.start + roomPx + thumbHalfPx - insetAt("end");
    if (over.start < viewStart - 0.5) {
      return {
        heldAt: "start" as const,
        inset: insetAt("start"),
        beyond: mark < viewStart,
        start: viewStart,
        end: viewStart + heldNamePx,
      };
    }
    if (over.end > viewEnd + 0.5) {
      return {
        heldAt: "end" as const,
        inset: insetAt("end"),
        beyond: mark > viewEnd,
        start: viewEnd - heldNamePx,
        end: viewEnd,
      };
    }
    return over;
  });
  /**
   * Where the words that say how far ahead a preview is start, in CSS
   * pixels from the start of the line: over the thumb, pushed along as far
   * as it takes to clear the live mark's name where that is drawn, which a
   * preview's thumb is always after, and back as far as it takes to stay
   * on the timeline. Where the live mark stands too near the end for both,
   * they go before its name, where there is always room.
   */
  const aheadStartPx = $derived.by(() => {
    if (place === undefined || liveName === undefined) return 0;
    const liveEnd = liveName.end + AHEAD_GAP_PX;
    const last = lengthPx + AHEAD_OVERHANG_PX - aheadPx;
    if (last < liveEnd) return liveName.start - AHEAD_GAP_PX - aheadPx;
    return Math.min(Math.max(place * lengthPx - aheadPx / 2, liveEnd), last);
  });

  /** Brings the input up to date with the moment on show. */
  function sync() {
    if (input === undefined || player.missionSeconds === undefined) return;
    input.value = String(scale.placeOf(player.missionSeconds));
    const text = momentText(player.missionSeconds);
    if (input.getAttribute("aria-valuetext") !== text) {
      input.setAttribute("aria-valuetext", text);
    }
  }

  $effect(() => {
    const { running } = player;
    // What brings the input up to date: the clock's text, which changes
    // once a second, while it runs, and every move while it stands. The
    // text also changes, with the clock standing, when live reaches the
    // moment of a preview, which is a replay from then on.
    const said = valueText;
    const moment = running ? said : player.missionSeconds;
    if (moment === undefined) return;
    // Not under the keyboard's focus while the clock runs; see above.
    if (running && document.activeElement === input) return;
    // Reads the scale, so a change of scale brings the input up to date.
    sync();
  });

  /** Whether the timeline runs right to left, read once for each press. */
  const runsRightToLeft = () =>
    scroller !== undefined && readsRightToLeft(scroller);

  /**
   * Where a pointer is from the start of the part in view, in CSS pixels
   * along the line, whichever way the page reads.
   */
  function inViewAt(clientX: number, rightToLeft: boolean): number {
    if (scroller === undefined) return 0;
    const box = scroller.getBoundingClientRect();
    const fromEdge = rightToLeft ? box.right - clientX : clientX - box.left;
    return fromEdge - (box.width - roomPx) / 2;
  }

  /** How far the timeline is scrolled from its start, as it is now. */
  const startNow = () =>
    scroller === undefined ? 0 : Math.abs(scroller.scrollLeft);

  /** How wide the thumb's hold for a finger is, in CSS pixels. */
  let holdPx = $state(44);

  /**
   * Set while a finger that may be tapping is down, off the thumb's hold:
   * where it went down, and whether the timeline runs right to left.
   */
  let tap:
    | { pointerId: number; x: number; y: number; rightToLeft: boolean }
    | undefined;

  /**
   * How soon after the viewer's last scroll of the timeline a finger that
   * goes down on it is taken to stop its momentum, in milliseconds.
   */
  const MOMENTUM_MS = 100;

  /** Set while a pointer has hold of the thumb. */
  let drag:
    | {
        pointerId: number;
        /**
         * Whether it is a finger or a pen, which took the thumb by its
         * hold, and whether it went down to stop the timeline's momentum.
         */
        finger: boolean;
        stoppedMomentum: boolean;
        /** Whether the clock was running when it was pressed, and whether the drag has paused it. */
        running: boolean;
        paused: boolean;
        /** Where the pointer is, where it was pressed, and whether it has moved from there. */
        clientX: number;
        pressedX: number;
        moved: boolean;
        /** How far from the thumb's middle the pointer took hold of it, in CSS pixels. */
        grab: number;
        /** The place last found under the pointer. */
        chosen: number | undefined;
        /** Whether the timeline runs right to left, read when it was pressed. */
        rightToLeft: boolean;
        /**
         * The next frame, and when the last one was, on a timeline that
         * scrolls: one that fits its room moves only with the pointer.
         */
        frame: number | undefined;
        frameMs: number;
        /** Where the scroll at an edge has the timeline, kept finer than the browser keeps it. */
        wanted: number | undefined;
      }
    | undefined;

  /**
   * Moves the thumb to the place under the pointer that has hold of it, if
   * that is another place than the last. Called when the pointer moves and
   * at each frame, since the timeline may scroll under a pointer that
   * stands still.
   */
  function seekUnderPointer() {
    if (drag === undefined) return;
    const chosen = placeUnderPointer(
      startNow() + inViewAt(drag.clientX, drag.rightToLeft) - drag.grab,
      lengthPx,
    );
    if (chosen === drag.chosen) return;
    drag.chosen = chosen;
    // A pointer that brings the thumb onto the live mark goes to live, and
    // the clock runs there until the pointer moves on.
    if (onLiveMark(chosen)) {
      drag.paused = false;
      player.goLive();
      sync();
      return;
    }
    // The first move of a drag holds a running clock until it is let go.
    if (drag.running && !drag.paused) {
      drag.paused = true;
      player.pause();
    }
    seekToPlace(chosen);
  }

  /**
   * One frame with a pointer holding the thumb: in a margin of the part
   * in view or past its edge, once the pointer has moved, the timeline
   * scrolls toward that side, and the thumb is put under the pointer again.
   */
  function dragFrame(nowMs: number) {
    if (drag === undefined) return;
    drag.frame = requestAnimationFrame(dragFrame);
    const seconds = Math.min(Math.max(nowMs - drag.frameMs, 0), 100) / 1000;
    drag.frameMs = nowMs;
    const speed =
      scrolls && drag.moved
        ? edgeScrollSpeed(
            inViewAt(drag.clientX, drag.rightToLeft),
            roomPx,
            timelineMargin(roomPx),
          )
        : 0;
    if (speed === 0) {
      drag.wanted = undefined;
    } else {
      drag.wanted = Math.min(
        Math.max((drag.wanted ?? startNow()) + speed * seconds, 0),
        lengthPx - roomPx,
      );
      following.dragTo(drag.wanted, drag.rightToLeft);
    }
    seekUnderPointer();
  }

  /** Whether a place is on the live mark, as near as a pointer need bring the thumb to go to live. */
  const onLiveMark = (chosen: number) =>
    livePlace !== undefined &&
    Math.abs(chosen - livePlace) * lengthPx <= LIVE_SNAP_PX;

  function press(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (unavailable !== undefined || drag !== undefined) return;
    if (place === undefined || !event.isPrimary || event.button !== 0) return;
    onUsed?.();
    const rightToLeft = runsRightToLeft();
    // A finger that goes down on a timeline still moving from a swipe stops
    // it, and is no tap, though its press and its release come here all
    // the same: some browsers make no click of it, and Chrome with touch
    // emulated does.
    const finger = event.pointerType !== "mouse";
    const stoppedMomentum =
      finger && performance.now() - following.viewerScrolledAt < MOMENTUM_MS;
    const fromThumb =
      startNow() + inViewAt(event.clientX, rightToLeft) - place * lengthPx;
    const does = pressDoes(event.pointerType, fromThumb, {
      thumbHalf: thumbHalfPx,
      holdHalf: holdPx / 2,
    });
    if (does === "may-tap") {
      // A finger off the thumb: a tap if it is let go where it went down.
      // The browser has it from here if it swipes, and cancels it.
      if (!stoppedMomentum) {
        tap = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          rightToLeft,
        };
      }
      return;
    }
    // The pointer's moves come here wherever it goes, until it is let go.
    // Taken first: a pointer the browser will not let the page have, as
    // one already gone, is no drag, and leaves nothing to end.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    // Taking hold of the thumb where it is changes nothing until the
    // pointer moves: live stays live and a replay as it was. Anywhere else
    // a mouse puts the thumb at the place that was pressed.
    const takes = does === "takes-thumb";
    drag = {
      pointerId: event.pointerId,
      finger,
      stoppedMomentum,
      running: player.running,
      paused: false,
      clientX: event.clientX,
      pressedX: event.clientX,
      moved: false,
      grab: takes ? fromThumb : 0,
      chosen: takes ? place : undefined,
      rightToLeft,
      // Only a timeline that scrolls moves under a still pointer.
      frame: scrolls ? requestAnimationFrame(dragFrame) : undefined,
      frameMs: performance.now(),
      wanted: undefined,
    };
    held = true;
    if (!takes) seekUnderPointer();
  }

  function move(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    drag.clientX = event.clientX;
    if (Math.abs(event.clientX - drag.pressedX) >= DRAG_FROM_PX) {
      drag.moved = true;
    }
    seekUnderPointer();
  }

  function release(event: PointerEvent) {
    if (tap?.pointerId === event.pointerId) {
      const down = tap;
      tap = undefined;
      // Unavailable since it went down: what the timeline shows stays.
      if (unavailable !== undefined || place === undefined) return;
      if (!isTap(down, { x: event.clientX, y: event.clientY })) return;
      const chosen = placeUnderPointer(
        startNow() + inViewAt(event.clientX, down.rightToLeft),
        lengthPx,
      );
      if (onLiveMark(chosen)) {
        player.goLive();
        sync();
      } else {
        seekToPlace(chosen);
      }
      return;
    }
    if (drag?.pointerId !== event.pointerId) return;
    // A finger that took the thumb by its hold, beside the drawn thumb, and
    // is let go where it went down, tapped that place, unless it went down
    // to stop the timeline's momentum.
    if (
      drag.finger &&
      !drag.moved &&
      !drag.stoppedMomentum &&
      Math.abs(drag.grab) > thumbHalfPx
    ) {
      drag.grab = 0;
      drag.clientX = event.clientX;
      seekUnderPointer();
    }
    endDrag();
  }

  /** The browser has taken the pointer for a gesture of its own, or it is gone. */
  function cancel(event: PointerEvent) {
    if (tap?.pointerId === event.pointerId) tap = undefined;
    if (drag?.pointerId === event.pointerId) endDrag();
  }

  /**
   * Lets go of the thumb. A clock the drag paused runs on, unless the
   * timeline is leaving the page, which does not set the clock running.
   */
  function endDrag(leaving = false) {
    if (drag === undefined) return;
    const { paused, frame } = drag;
    if (frame !== undefined) cancelAnimationFrame(frame);
    drag = undefined;
    held = false;
    if (leaving) return;
    if (paused) player.play();
    sync();
  }

  $effect(() => () => {
    endDrag(true);
  });

  // A finger on the timeline, by its touches. They only watch: the
  // browser scrolls by the finger as it would without them.
  $effect(() => {
    if (slider === undefined) return;
    const element = slider;
    const passive = { passive: true };
    const down = () => {
      fingerOn = true;
    };
    const up = (event: TouchEvent) => {
      if (event.touches.length === 0) fingerOn = false;
    };
    element.addEventListener("touchstart", down, passive);
    element.addEventListener("touchend", up, passive);
    element.addEventListener("touchcancel", up, passive);
    return () => {
      element.removeEventListener("touchstart", down);
      element.removeEventListener("touchend", up);
      element.removeEventListener("touchcancel", up);
      fingerOn = false;
    };
  });

  /** Moves the thumb to a place the viewer chose on the timeline itself. */
  function seekToPlace(chosen: number) {
    // To the whole second, the unit the mission clock shows.
    player.seek(Math.round(scale.secondsAt(chosen)));
    sync();
    following.thumbMovedByViewer();
  }

  /** The input's value was set, by assistive technology: the keys are read below. */
  function seekToInput() {
    if (input === undefined) return;
    // Unavailable: what it shows stays as it was.
    if (unavailable !== undefined) {
      sync();
      return;
    }
    onUsed?.();
    seekToPlace(Number(input.value));
  }

  // An up-and-down wheel over the timeline scrolls it sideways while there
  // is more that way, and the page once there is not. A sideways wheel,
  // Shift and the wheel, and a pinch are the browser's own.
  /** How far one line of a wheel that counts lines scrolls, in CSS pixels. */
  const WHEEL_LINE_PX = 16;
  $effect(() => {
    if (slider === undefined || !scrolls) return;
    const element = slider;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey) return;
      const to = wheelStart(
        {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          unitPx:
            event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
              ? 1
              : event.deltaMode === WheelEvent.DOM_DELTA_LINE
                ? WHEEL_LINE_PX
                : roomPx,
        },
        startNow(),
        lengthPx - roomPx,
      );
      if (to === undefined) return;
      event.preventDefault();
      onUsed?.();
      following.scrollByViewer(to);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
    };
  });

  /**
   * How near the live mark a pointer brings the thumb for it to go to live,
   * in CSS pixels along the line.
   */
  const LIVE_SNAP_PX = 4;

  function onKeydown(event: KeyboardEvent) {
    if (input === undefined || player.missionSeconds === undefined) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = timelineStepForKey(event.key, {
      shift: event.shiftKey,
      rightToLeft: getComputedStyle(input).direction === "rtl",
    });
    if (step === undefined) return;
    // The browser's own step would move by a share of the length that
    // suits no mission in particular.
    event.preventDefault();
    if (unavailable !== undefined) return;
    onUsed?.();
    player.seek(steppedSeconds(scale, player.missionSeconds, step));
    sync();
    following.thumbMovedByViewer();
  }
</script>

<div class="timeline">
  <div
    class="slider"
    class:scrolls
    bind:this={slider}
    bind:clientWidth={sliderPx}
    class:more-before={scrolls && following.moreBefore}
    class:more-after={scrolls && following.moreAfter}
  >
    <!-- Measures the room: as long as the line of a timeline that fits. -->
    <div class="room" bind:clientWidth={roomPx}></div>
    {#if resumeAt !== undefined && place !== undefined}
      <!-- Before the timeline in the Tab order, as the list of events'
           button comes before the list. It carries an arrow toward the
           thumb and the thumb's shape, and from 40rem its words. -->
      <button
        type="button"
        class="button resume"
        class:at-end={resumeAt === "end"}
        aria-label={t("player.followTimelineNamed")}
        title={t("player.followTimelineNamed")}
        aria-disabled={following.following}
        aria-describedby={followId}
        bind:offsetWidth={resumePx}
        onclick={(event) => {
          resumeFollowing(event.currentTarget);
        }}
        onblur={() => {
          resumeKeptAt = undefined;
        }}
      >
        <svg class="toward" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M7.5 2.5 4 6l3.5 3.5" />
        </svg>
        <span class="thumb-shape" class:preview></span>
        <span class="words">{t("player.followTimeline")}</span>
      </button>
      <!-- Its description, read when it has focus, and never on its own. -->
      <span id={followId} hidden>
        {following.following
          ? t("unavailable.timelineFollowed")
          : t("player.followTimelineHint")}
      </span>
    {/if}
    <!-- Scrolls only where the timeline is longer than its room. No Tab
         stop: the input inside is the timeline's one. -->
    <div class="scroller" bind:this={scroller} tabindex="-1">
      <div
        class="whole"
        style:inline-size={scrolls
          ? `calc(${String(lengthPx)}px + var(--thumb))`
          : undefined}
      >
        <div class="drawn" aria-hidden="true">
          {#if place !== undefined}
            <div class="line" style:inline-size="{happened * 100}%"></div>
            {#if happened < 1}
              <div
                class="beyond"
                style:inset-inline-start="{happened * 100}%"
              ></div>
            {/if}
            <div
              class="flown"
              style:inline-size="{Math.min(place, happened) * 100}%"
            ></div>
            {#if place > happened}
              <!-- Looked ahead of live: behind the moment on show, and not
                   happened. -->
              <div
                class="beyond looked"
                style:inset-inline-start="{happened * 100}%"
                style:inset-inline-end="{(1 - place) * 100}%"
              ></div>
            {/if}
            {#each marks as mark (mark.seconds)}
              <span
                class="mark"
                class:run={mark.endPlace > mark.place}
                style:inset-inline-start="{mark.place * 100}%"
                style:inline-size="{(mark.endPlace - mark.place) * 100}%"
              >
                {#if mark.state === "not-flown"}
                  <!-- An event not flown as planned: a cross. -->
                  <svg class="shape" viewBox="0 0 16 16">
                    <path class="casing" d="M3 3l10 10M13 3L3 13" />
                    <path d="M3 3l10 10M13 3L3 13" />
                  </svg>
                {:else if mark.state === "flown-differently"}
                  <!-- An event flown differently from the plan: a diamond. -->
                  <svg class="shape" viewBox="0 0 16 16">
                    <path class="casing" d="M8 2.5l5.5 5.5-5.5 5.5L2.5 8z" />
                    <path d="M8 2.5l5.5 5.5-5.5 5.5L2.5 8z" />
                  </svg>
                {/if}
              </span>
            {/each}
            <span
              class="thumb"
              class:preview
              style:inset-inline-start="{place * 100}%"
            ></span>
            {#if livePlace !== undefined}
              <!-- Over the thumb, which stands on it while live. -->
              <span class="live" style:inset-inline-start="{livePlace * 100}%">
                <span
                  class="live-name"
                  class:elsewhere={liveName?.heldAt !== undefined}
                  bind:clientWidth={liveNamePx}
                  style:inset-inline-start="{liveNameShiftPx}px"
                >
                  {t("viewing.live")}
                </span>
              </span>
              {#if ahead !== undefined && thumbBeyond === undefined}
                <!-- The words are isolated inside, not by this element: a
                     <bdi> takes its direction from its own text, and would be
                     placed from the left on a right-to-left page. -->
                <span
                  class="ahead"
                  bind:clientWidth={aheadPx}
                  style:inset-inline-start="{aheadStartPx}px"
                >
                  <bdi>{ahead}</bdi>
                </span>
              {/if}
            {/if}
          {:else}
            <div class="line whole"></div>
          {/if}
        </div>
        <!-- The layer that reads the pointer: the input's label, over it.
             What the pointer does here the keys do on the input, which is
             the control; the label is the place to press. It is hidden
             from assistive technology and holds no words: the input's name
             is the one the replay controls show over the timeline. -->
        <label
          class="pointer"
          class:unavailable={unavailable !== undefined}
          for={inputId}
          aria-hidden="true"
          onpointerdown={press}
          onpointermove={move}
          onpointerup={release}
          onpointercancel={cancel}
          onlostpointercapture={cancel}
          onmousedown={(event) => {
            // The press starts no selection, and gives the focus to nothing
            // else: the input has it once the pointer is let go, as the
            // label of any control gives it, and with no ring, which a
            // focus the page gave it would have.
            event.preventDefault();
          }}
        >
          {#if place !== undefined}
            <!-- The thumb's hold for a finger, around the drawn thumb. -->
            <span class="hold-line">
              <span
                class="hold"
                bind:clientWidth={holdPx}
                style:inset-inline-start="{place * 100}%"
              ></span>
            </span>
          {/if}
        </label>
        <input
          bind:this={input}
          type="range"
          min="0"
          max="1"
          step="any"
          id={inputId}
          aria-labelledby={nameId}
          aria-describedby={[
            hintId,
            keysId,
            livePlace === undefined ? undefined : liveHintId,
            unavailable === undefined ? undefined : whyId,
          ]
            .filter((one) => one !== undefined)
            .join(" ") || undefined}
          aria-disabled={unavailable !== undefined}
          oninput={seekToInput}
          onkeydown={onKeydown}
          onfocus={sync}
        />
      </div>
    </div>
    {#if liveName?.heldAt !== undefined}
      <!-- The live mark's name, held at the edge of the part in view it
           would otherwise pass: for the eye, as the one over the mark is. -->
      <span
        class="live-name held"
        class:at-end={liveName.heldAt === "end"}
        aria-hidden="true"
        bind:clientWidth={heldNamePx}
        style:inset-inline-start={liveName.heldAt === "start"
          ? `${String(liveName.inset)}px`
          : undefined}
        style:inset-inline-end={liveName.heldAt === "end"
          ? `${String(liveName.inset)}px`
          : undefined}
      >
        {#if liveName.beyond}
          <svg class="toward" viewBox="0 0 12 12">
            <path d="M7.5 2.5 4 6l3.5 3.5" />
          </svg>
        {/if}
        {t("viewing.live")}
      </span>
    {/if}
  </div>
  <!-- The input's description, read with it and never on its own. -->
  <p id={hintId} hidden>{scaleHint}</p>
  <p id={keysId} hidden>{t("player.timelineKeys")}</p>
  {#if livePlace !== undefined}
    <p id={liveHintId} hidden>{t("player.liveMarkHint")}</p>
  {/if}
  {#if unavailable !== undefined}
    <!-- Its description, read when it has focus, and never on its own. -->
    <p id={whyId} hidden>{unavailable}</p>
  {/if}
</div>

<style>
  .timeline {
    /* The width of the input's own thumb, which is not drawn: the browser
       keeps its center this far inside each end of the input, and the
       drawing over it does the same. */
    --thumb: 1rem;
    /* How wide an event's tick is. */
    --tick: 0.125rem;
  }

  /* Finer where the timeline is short and the marks of a long mission
     stand close together. */
  @media (width < 40rem) {
    .timeline {
      --tick: 0.0625rem;
    }
  }

  .slider {
    position: relative;
    block-size: var(--control-size);
    border-radius: var(--radius);
  }

  /* As long as the line of a timeline that fits: the room. Nothing is
     drawn of it. */
  .room {
    position: absolute;
    inset-block-start: 0;
    inset-inline: calc(var(--thumb) / 2);
    block-size: 0;
    pointer-events: none;
  }

  /* The part in view. Where the timeline fits its room this is the whole
     timeline and nothing is cut off, so what reaches past its ends, as the
     live mark's name does, shows as it always has. */
  .scroller {
    position: absolute;
    inset: 0;
  }

  .whole {
    position: relative;
    inline-size: 100%;
    block-size: 100%;
  }

  /* Longer than its room: it scrolls sideways. The browser's scrollbar is
     not drawn, which a phone and a Mac do not keep on screen anyway. The
     browser must neither keep the content in place by itself, which
     following would take for the viewer's doing, nor take a swipe past an
     end for going back a page. */
  .scrolls .scroller {
    overflow-x: auto;
    overflow-y: hidden;
    overflow-anchor: none;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    /* A fade over the last pixels at an edge where the timeline goes on. */
    --fade: 1.25rem;
    --fade-before: 0px;
    --fade-after: 0px;
    --fade-left: var(--fade-before);
    --fade-right: var(--fade-after);
    -webkit-mask-image: linear-gradient(
      to right,
      transparent,
      #000 var(--fade-left),
      #000 calc(100% - var(--fade-right)),
      transparent
    );
    mask-image: linear-gradient(
      to right,
      transparent,
      #000 var(--fade-left),
      #000 calc(100% - var(--fade-right)),
      transparent
    );
  }

  .scrolls .scroller::-webkit-scrollbar {
    display: none;
  }

  .scrolls.more-before .scroller {
    --fade-before: var(--fade);
  }

  .scrolls.more-after .scroller {
    --fade-after: var(--fade);
  }

  /* The document's dir attribute is asked, not :dir(); ReplayControls says
     why. */
  :global([dir="rtl"]) .scrolls .scroller {
    --fade-left: var(--fade-after);
    --fade-right: var(--fade-before);
  }

  /* "Resume following": over the timeline, at the edge of the part in view
     that the thumb is beyond. As tall as the timeline, and no wider than
     its arrow and the thumb's shape need until there is room for words. */
  .resume {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 2;
    gap: 0.1875rem;
    min-inline-size: 2rem;
    padding-inline: 0.375rem;
    font-size: var(--text-s);
    white-space: nowrap;
  }

  .resume.at-end {
    flex-direction: row-reverse;
    inset-inline: auto 0;
  }

  /* An arrow points to what is beyond the edge it stands at, the thumb or
     the live mark: to the timeline's start, or mirrored to its end, and the
     other way where the timeline runs right to left. */
  .toward {
    flex: none;
    inline-size: 0.75rem;
    block-size: 0.75rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .at-end .toward,
  :global([dir="rtl"]) :not(.at-end) > .toward {
    scale: -1 1;
  }

  :global([dir="rtl"]) .at-end .toward {
    scale: none;
  }

  /* The thumb's shape, small: filled, or hollow in a preview. All border,
     so that it takes the button's text color where the viewer's own colors
     replace the page's. */
  .thumb-shape {
    box-sizing: border-box;
    inline-size: 0.375rem;
    block-size: 1.125rem;
    border: 0.1875rem solid currentColor;
    border-radius: 0.1875rem;
  }

  .thumb-shape.preview {
    inline-size: 0.5rem;
    border-width: 0.125rem;
  }

  .resume .words {
    display: none;
    padding-inline: 0.25rem;
  }

  @media (min-width: 40rem) {
    .resume .words {
      display: block;
    }
  }

  /* The input is not drawn, so the ring goes around its place: just
     inside its edge, in the empty margins of its strip, since the
     timeline's name stands directly over it and the overview directly
     under it, and a ring outside the edge ran through both. */
  .slider:has(input:focus-visible) {
    outline: 0.125rem solid var(--color-focus);
    outline-offset: -0.125rem;
  }

  .drawn {
    position: absolute;
    inset-block: 0;
    inset-inline: calc(var(--thumb) / 2);
    pointer-events: none;
  }

  .line,
  .beyond,
  .flown {
    position: absolute;
    inset-block-start: calc(50% - 0.125rem);
    inset-inline-start: 0;
    block-size: 0.25rem;
    border-radius: 0.125rem;
  }

  .line {
    background-color: var(--color-control-edge);
  }

  .line.whole {
    inline-size: 100%;
  }

  /* The part after the live moment, which has not happened: a dotted line
     where the rest is unbroken. */
  .beyond {
    inset-inline-end: 0;
    box-sizing: border-box;
    border-block-start: 0.25rem dotted var(--color-control-edge);
    border-radius: 0;
  }

  /* The part of it behind the moment on show, in a preview: dotted still,
     in the link color, over the surface so that the dots beneath do not show
     between its own. */
  .beyond.looked {
    border-block-start-color: var(--color-link);
    background-color: var(--color-surface);
  }

  .flown {
    background-color: var(--color-link);
  }

  /* A mark and the thumb are boxes of no width at their place, with what is
     drawn centered on them, so they sit the same in either direction. */
  .mark,
  .thumb {
    position: absolute;
    inset-block: 0;
    display: grid;
    place-content: center;
    inline-size: 0;
  }

  .mark:not(:has(.shape))::before {
    content: "";
    grid-area: 1 / 1;
    inline-size: var(--tick);
    block-size: 0.875rem;
    border-radius: 0.0625rem;
    background-color: var(--color-text);
  }

  /* A run of ticks too close to tell apart: one block, from the first
     tick's leading edge to the last one's trailing edge. */
  .mark.run::before {
    /* Placed against the mark's own box, not a cell of its grid. */
    grid-area: auto;
    position: absolute;
    inset-block-start: calc(50% - 0.4375rem);
    inset-inline: calc(var(--tick) / -2);
    inline-size: auto;
  }

  /* An event not flown as planned, a cross, and one flown differently
     from the plan, a diamond's outline: each cased in the surface's
     color, so that it reads over the ticks beside it. */
  .mark:has(.shape) {
    z-index: 1;
  }

  .shape {
    grid-area: 1 / 1;
    inline-size: 1rem;
    block-size: 1rem;
    fill: none;
    stroke: var(--color-text);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .shape .casing {
    stroke: var(--color-surface);
    stroke-width: 3.5;
  }

  .thumb::before {
    content: "";
    box-sizing: border-box;
    inline-size: 0.625rem;
    block-size: 1.75rem;
    border: 0.125rem solid var(--color-surface);
    border-radius: 0.3125rem;
    background-color: var(--color-text);
  }

  /* In a preview the thumb is hollow: an outline in the text's color,
     cased in the surface's, with the surface inside. */
  .thumb.preview::before {
    inline-size: 0.75rem;
    border-color: var(--color-text);
    background-color: var(--color-surface);
    box-shadow: 0 0 0 0.125rem var(--color-surface);
  }

  /* The live moment: its name on a surface at the top of the timeline, and
     a pointer under it down to the line. */
  .live {
    position: absolute;
    inset-block: 0;
    display: grid;
    align-content: start;
    justify-content: center;
    justify-items: center;
    inline-size: 0;
  }

  .live-name {
    /* Moved along from over its pointer where it would otherwise reach
       past an end of a timeline that scrolls. */
    position: relative;
    padding-inline: 0.1875rem;
    border-radius: 0.125rem;
    background-color: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-s);
    font-weight: 600;
    line-height: 0.875rem;
    white-space: nowrap;
  }

  /* Held at an edge of the part in view, it is drawn there, over the
     timeline, and not over the mark, where it is out of view or cut off. */
  .live-name.elsewhere {
    visibility: hidden;
  }

  .live-name.held {
    position: absolute;
    inset-block-start: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    pointer-events: none;
  }

  .live-name.held.at-end {
    flex-direction: row-reverse;
  }

  /* The arrow stands close to the word and to the edge. */
  .live-name.held .toward {
    margin-inline: -0.125rem 0;
  }

  .live-name.held.at-end .toward {
    margin-inline: 0 -0.125rem;
  }

  .live::after {
    content: "";
    inline-size: 0;
    block-size: 0;
    border-inline: 0.3125rem solid transparent;
    border-block-start: 0.375rem solid var(--color-link);
  }

  /* How far ahead of live a preview is, over the thumb: only where the
     words beside the mission clock have no room for it. */
  .ahead {
    position: absolute;
    inset-block-start: 0;
    padding-inline: 0.1875rem;
    border-radius: 0.125rem;
    background-color: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-s);
    font-variant-numeric: tabular-nums;
    line-height: 0.875rem;
    white-space: nowrap;
  }

  @media (min-width: 40rem) {
    .ahead {
      display: none;
    }
  }

  input {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    appearance: none;
    opacity: 0;
  }

  /* The layer that reads the pointer, over the whole of the input. */
  .pointer {
    position: absolute;
    inset: 0;
    z-index: 1;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    /* A finger's up-and-down swipe scrolls the page. A sideways one is
       not the browser's on a timeline that fits its room: there is
       nothing for it to scroll, and it moves nothing. */
    touch-action: pan-y;
    /* The thumb's hold reaches no further than the timeline does. */
    overflow: clip;
  }

  /* On a timeline that scrolls, a finger's sideways swipe scrolls it. */
  .scrolls .pointer {
    touch-action: pan-x pan-y;
  }

  /* The thumb's hold for a finger: 44 by 44 CSS pixels around the thumb's
     middle, where a swipe is not the browser's to scroll by but drags the
     thumb. Nothing of it is drawn. */
  .hold-line {
    position: absolute;
    inset-block: 0;
    inset-inline: calc(var(--thumb) / 2);
    pointer-events: none;
  }

  .hold {
    position: absolute;
    inset-block: 0;
    inline-size: 2.75rem;
    margin-inline-start: -1.375rem;
    pointer-events: auto;
    touch-action: none;
  }

  .pointer.unavailable {
    cursor: default;
  }

  input::-webkit-slider-thumb {
    appearance: none;
    inline-size: var(--thumb);
    block-size: var(--control-size);
  }

  input::-moz-range-thumb {
    inline-size: var(--thumb);
    block-size: var(--control-size);
    border: 0;
  }

  /* The viewer's own colors replace the page's: the parts keep apart by
     the system's colors for text, for what is chosen and for what is off. */
  @media (forced-colors: active) {
    .line,
    .flown,
    .mark::before,
    .shape,
    .thumb::before,
    .live::after {
      forced-color-adjust: none;
    }

    .line {
      background-color: GrayText;
    }

    .beyond {
      border-block-start-color: GrayText;
    }

    .beyond.looked {
      border-block-start-color: Highlight;
      background-color: Canvas;
    }

    .thumb.preview::before {
      border-color: CanvasText;
      background-color: Canvas;
      box-shadow: none;
    }

    .live-name,
    .ahead {
      background-color: Canvas;
      color: CanvasText;
    }

    .live::after {
      border-block-start-color: Highlight;
    }

    .flown {
      background-color: Highlight;
    }

    .mark:not(:has(.shape))::before {
      background-color: CanvasText;
    }

    .shape {
      stroke: CanvasText;
    }

    .shape .casing {
      stroke: Canvas;
    }

    .thumb::before {
      border-color: Canvas;
      background-color: CanvasText;
    }
  }
</style>
