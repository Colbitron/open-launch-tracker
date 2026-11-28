<!--
  The replay controls: the timeline, the mission clock beside it, run and
  pause, the jumps to the previous and the next event, the speed, and for a
  mission that can be viewed live, how it is being viewed, live, in replay
  or in preview, and the way back to live. One player serves every mission
  (docs/spec/3d-view.md, "Replay controls").

  A preview is a chosen moment later than the live one, which shows the
  plan. The words beside the mission clock say that it is one and how far
  ahead of live it is; a jump that leads into one says so in its button's
  name; and the key names the marks the globe then carries.

  In a hold (docs/spec/live-mode.md, "Holds, scrubs and failures") the
  live moment stands still at the held value, and the words beside the
  mission clock say so while live is on show: "Live, in a hold". A viewer
  is not held at live: the timeline, the jumps and "Go to live" work as
  ever, a moment before the held value being a replay and one after it a
  preview of the plan. What has nothing to do there is unavailable, and
  says why: run and pause, since live is already stopped and pausing it
  would only leave the viewer behind when the countdown resumes; and the
  speed, which shows "Stopped" while live, since live runs at no speed of
  the viewer's choosing.

  A control that cannot be used at the moment, such as "next event" at the
  last one or the speed list while live, keeps its place and the
  keyboard's focus and says that it is unavailable (aria-disabled), and
  why, in its description; a disabled control would drop the focus of
  whoever had just pressed it, and could not be reached to learn why.

  The timeline has its name over it, "Timeline", in a line of its own,
  since unnamed rows of marks are confusing. The visible word is the slider's
  accessible name, which the slider takes by its id; as text it is hidden
  from assistive technology, so that the name is met once, on the slider.
  The line also holds what belongs to the timeline: the list of its scales
  beside the name, and on a narrow screen, at the line's end, the mission
  clock, which reads there as the slider's value. The line has no gap under
  it and is one line of small text tall.

  The timeline's scale is the viewer's to choose (timeline-scale.ts has
  the scales, and timeline-scale-choice.svelte.ts remembers the choice). The
  list of them stands beside the timeline's name and is what says which is
  in force: "Compressed, not to scale", or "To scale". On a narrow screen
  there is no room for its words there, so it is a small button with a
  ruler on it, whose ticks are evenly spaced while the timeline is to scale
  and crowd at its two ends while it is not; pressing it opens the same
  list. Either way it takes no line of its own.

  A timeline that scrolls, as a mission with many events has, has the
  overview directly under it (TimelineOverview.svelte): the whole timeline
  at the room's length, with a box around the part in view. The times of
  the timeline's two ends then stand under the overview's ends, which are
  the mission's, with the overview's name between them: "Whole mission".
  That name is for the eye, as the overview is. Its row has no gap above or
  below it, so the controls are 12 CSS pixels taller with it: its 20, in
  place of the 8 between the timeline and its ends. A timeline that fits
  has no overview, and the row under it holds the two times alone: the
  timeline is then the whole mission itself, and has its name over it.

  The first time a viewer sees a mission on the site, a note above the
  controls says what a pointer does with the timeline (TimelineHint.svelte,
  and timeline-hint.svelte.ts for when). It goes when the viewer closes it
  or uses the timeline.

  Once a visitor has allowed analytics, the first use of each control is
  said as `replay control used`, with which control: once for each, while
  the mission is shown, which says whether each is used without sending an
  event for every step of the timeline (src/lib/analytics/analytics.ts).

  The key says what the marks on the globe and the timeline mean, in the
  words the text view uses (Key.svelte). It is shown here where the
  controls lie under the globe, on a wide screen; below that width the
  text view shows it, at its end.
-->
<script lang="ts">
  import type { ReplayControlName } from "#lib/analytics/analytics.js";
  import { siteAnalytics } from "#lib/analytics/site-analytics.js";
  import type { Formatters } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import { missionClockText } from "#lib/mission-clock-text.js";
  import type { EventToShow } from "#lib/mission/mission-to-show.js";
  import Key from "#lib/mission/Key.svelte";
  import type { LabelsInUse } from "#lib/mission/text-view.js";
  import type { MissionClockSpan } from "#lib/replay/clock.js";
  import { jumpTarget } from "#lib/replay/jump-words.js";
  import type { ReplayPlayer } from "#lib/replay/player.svelte.js";
  import { REPLAY_SPEEDS } from "#lib/replay/speeds.js";
  import {
    createTimelineScale,
    isTimelineScaleKind,
    TIMELINE_SCALE_KINDS,
  } from "#lib/replay/timeline-scale.js";
  import { createTimelineScaleChoice } from "#lib/replay/timeline-scale-choice.svelte.js";
  import type { PartInView } from "#lib/replay/timeline-following.svelte.js";
  import { createTimelineHint } from "#lib/replay/timeline-hint.svelte.js";
  import TimelineHint from "#lib/replay/TimelineHint.svelte";
  import TimelineOverview from "#lib/replay/TimelineOverview.svelte";
  import type { ReplaySpeed } from "#lib/replay/speeds.js";
  import Timeline from "#lib/replay/Timeline.svelte";

  interface Props {
    player: ReplayPlayer;
    /** The stretch of the mission clock that can be replayed. */
    span: MissionClockSpan;
    events: readonly EventToShow[];
    /** Which position labels the mission's trajectories carry, for the key. */
    labels: LabelsInUse;
    /** The viewer's formatters; undefined until the page runs in the browser. */
    formatters: Formatters | undefined;
    /** Says a line in the mission's log at once: something the viewer has just done. */
    onSay: (text: string) => void;
  }

  const { player, span, events, labels, formatters, onSay }: Props = $props();

  const t = getTranslator();
  const headingId = $props.id();

  /** The controls used so far, each said once; not shown, so not state. */
  const used: Partial<Record<ReplayControlName, true>> = {};
  function sayUsed(control: ReplayControlName) {
    if (used[control]) return;
    used[control] = true;
    siteAnalytics.send("replay control used", { control });
  }
  /** The id of the text that says why a control is unavailable. */
  const whyId = (control: string) => `${headingId}-why-${control}`;

  const eventSeconds = $derived(
    events.map((event) => event.missionClockSeconds),
  );
  const scaleChoice = createTimelineScaleChoice();
  const scale = $derived(
    createTimelineScale(scaleChoice.kind, span, eventSeconds),
  );
  const scaleHint = $derived(t(`player.scale.hint.${scaleChoice.kind}`));
  /** The part of the timeline in view, which the timeline hands over for the overview. */
  let inView = $state.raw<PartInView>();
  function takeInView(part: PartInView | undefined) {
    inView = part;
  }
  const timelineScrolls = $derived(inView?.scrolls === true);

  function chooseScale(event: Event & { currentTarget: HTMLSelectElement }) {
    const chosen = event.currentTarget.value;
    if (!isTimelineScaleKind(chosen)) return;
    scaleChoice.choose(chosen);
    sayUsed("timeline-scale");
  }
  const started = $derived(player.missionSeconds !== undefined);

  /** The id of the timeline's visible name, which the slider takes as its own. */
  const timelineNameId = `${headingId}-timeline-name`;
  /** The timeline's slider, its native input, which the timeline hands over. */
  let slider: HTMLInputElement | undefined;
  function takeSlider(input: HTMLInputElement | undefined) {
    slider = input;
  }
  // The hint waits for a timeline that can be used and is laid out, so
  // that its words are true of it.
  const hint = createTimelineHint(
    () => started && inView !== undefined && inView.roomPx > 0,
  );
  /** The hint's button while the hint is in the page, which the hint hands over. */
  let hintButton: HTMLButtonElement | undefined;
  function takeHintButton(button: HTMLButtonElement | undefined) {
    hintButton = button;
  }
  function closeHint(hadFocus: boolean) {
    hint.close();
    // Closed while its button had the focus, as from the keyboard, the
    // focus goes on to the timeline, which the note is about, and is not
    // dropped with the button.
    if (hadFocus) slider?.focus({ preventScroll: true });
  }
  const previousSeconds = $derived(player.previousEventSeconds(eventSeconds));
  const nextSeconds = $derived(player.nextEventSeconds(eventSeconds));

  /**
   * The name of a jump's button: where it leads, when it leads somewhere,
   * and that it leads into a preview when the event is later than live.
   */
  function jumpName(
    seconds: number | undefined,
    plain: "player.previousEvent" | "player.nextEvent",
    named: "player.previousEventNamed" | "player.nextEventNamed",
    inPreview: "player.previousEventInPreview" | "player.nextEventInPreview",
  ) {
    if (seconds === undefined || formatters === undefined) return t(plain);
    const target = jumpTarget(
      t,
      formatters,
      events,
      seconds,
      player.liveSeconds,
    );
    return t(target.inPreview ? inPreview : named, {
      events: target.events,
      clock: target.clock,
    });
  }
  const previousName = $derived(
    jumpName(
      previousSeconds,
      "player.previousEvent",
      "player.previousEventNamed",
      "player.previousEventInPreview",
    ),
  );
  const nextName = $derived(
    jumpName(
      nextSeconds,
      "player.nextEvent",
      "player.nextEventNamed",
      "player.nextEventInPreview",
    ),
  );

  const runOrPause = $derived(
    player.running ? t("player.pause") : t("player.run"),
  );
  // Live while the mission clock is in a hold: the moment on show is the
  // held value, and stands still.
  const liveInHold = $derived(
    player.live && player.heldAtSeconds !== undefined,
  );

  // Why each control is unavailable, when it is; undefined when it can be
  // used.
  const notStarted = $derived(
    started ? undefined : t("unavailable.notStarted"),
  );
  const why = $derived({
    previous:
      notStarted ??
      (previousSeconds === undefined
        ? t("unavailable.noEarlierEvent")
        : undefined),
    // Live before the timeline starts is the countdown to it: the present
    // is no moment the mission's data covers, so there is none to hold.
    // Live in a hold is stopped already: there is nothing to pause, and a
    // viewer who paused it would be left behind when the countdown resumes.
    runOrPause:
      notStarted ??
      (liveInHold
        ? t("unavailable.liveInHold")
        : player.live &&
            player.missionSeconds !== undefined &&
            player.missionSeconds < span.startSeconds
          ? t("unavailable.liveBeforeTimeline")
          : undefined),
    next:
      notStarted ??
      (nextSeconds === undefined ? t("unavailable.noLaterEvent") : undefined),
    speed:
      notStarted ??
      (liveInHold
        ? t("unavailable.liveSpeedInHold")
        : player.live
          ? t("unavailable.liveSpeed")
          : undefined),
    goLive: player.live ? t("unavailable.alreadyLive") : undefined,
  });

  const clockText = (missionClockSeconds: number) =>
    formatters === undefined
      ? ""
      : missionClockText(t, formatters, missionClockSeconds);
  const clock = $derived(
    player.missionSeconds === undefined ? "" : clockText(player.missionSeconds),
  );

  // How far ahead of live the moment on show is, in a preview.
  const aheadOfLive = $derived(
    player.viewing === "preview" &&
      player.missionSeconds !== undefined &&
      player.liveSeconds !== undefined &&
      formatters !== undefined
      ? t("viewing.aheadOfLive", {
          span: formatters.timeSpan(
            Math.floor(player.missionSeconds) - Math.floor(player.liveSeconds),
          ),
        })
      : undefined,
  );

  // Live always runs at one second a second, whatever speed is chosen for
  // replay, so that is what the list shows while live, and it cannot be
  // changed until the viewer leaves live.
  const shownSpeed = $derived(player.live ? REPLAY_SPEEDS[0] : player.speed);
  // What the list shows: that speed, or, while live in a hold, that live
  // is stopped, which is no speed of the list's and is in it only then.
  const STOPPED = "stopped";
  const shownSpeedValue = $derived(
    liveInHold ? STOPPED : shownSpeed === undefined ? "" : String(shownSpeed),
  );

  function chooseSpeed(event: Event & { currentTarget: HTMLSelectElement }) {
    if (why.speed !== undefined) {
      // Unavailable: what it shows stays as it was.
      event.currentTarget.value = shownSpeedValue;
      return;
    }
    sayUsed("speed");
    const chosen = REPLAY_SPEEDS.find(
      (speed) => String(speed) === event.currentTarget.value,
    );
    if (chosen !== undefined) player.setSpeed(chosen);
  }

  /**
   * While the speed list is unavailable it keeps the keyboard's focus, so
   * that its description can say why, but does not open or change: the
   * keys that would do either are held back, and Tab and the rest pass.
   */
  function holdSpeed(event: KeyboardEvent) {
    if (why.speed === undefined || event.altKey || event.ctrlKey) return;
    if (event.metaKey) return;
    const changing = [
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "Enter",
    ];
    // A single character, a space included, picks an option by its text.
    if (changing.includes(event.key) || event.key.length === 1) {
      event.preventDefault();
    }
  }

  const speedText = (speed: ReplaySpeed) =>
    formatters === undefined ? "" : formatters.replaySpeed(speed);
</script>

<section class="controls" aria-labelledby={headingId}>
  <h2 id={headingId} class="visually-hidden">{t("player.heading")}</h2>

  {#if hint.shown}
    <TimelineHint
      scrolls={timelineScrolls}
      {onSay}
      onClose={closeHint}
      onButton={takeHintButton}
    />
  {/if}

  <!-- The timeline's name, with what belongs to it. The name is hidden
       from assistive technology as text: the slider takes it by its id,
       and it is met once, there. -->
  <div class="name-line">
    <span id={timelineNameId} class="name" aria-hidden="true"
      >{t("player.timeline")}</span
    >
    <!-- The timeline's scale: the list says which is in force, and the
         ruler says whether that is to scale where the list's words are not
         shown. The label's words name the list for assistive technology. -->
    <label class="scale" title={scaleHint}>
      <span class="visually-hidden">{t("player.scale.name")}</span>
      <svg class="ruler" viewBox="0 0 20 16" aria-hidden="true">
        {#if scale.toScale}
          <path d="M1.5 12.5h17M2 12V5M6 12V5M10 12V5M14 12V5M18 12V5" />
        {:else}
          <path d="M1.5 12.5h17M2 12V5M4.5 12V5M15.5 12V5M18 12V5" />
        {/if}
      </svg>
      <select value={scaleChoice.kind} onchange={chooseScale}>
        {#each TIMELINE_SCALE_KINDS as kind (kind)}
          <option value={kind}>{t(`player.scale.kind.${kind}`)}</option>
        {/each}
      </select>
      <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" />
      </svg>
    </label>
    <p class="clock between">{@render missionClock(false)}</p>
  </div>

  <Timeline
    {player}
    {span}
    {events}
    {scale}
    {scaleHint}
    {formatters}
    unavailable={notStarted}
    {onSay}
    onInView={takeInView}
    nameId={timelineNameId}
    onUsed={() => {
      sayUsed("timeline");
      // Used another way while "Got it" has the focus, as with a wheel,
      // the focus goes on to the timeline here too.
      closeHint(
        hintButton !== undefined && document.activeElement === hintButton,
      );
    }}
    onSlider={takeSlider}
  />

  {#if timelineScrolls && inView !== undefined}
    <div class="overview">
      <TimelineOverview {player} {span} {events} {scale} {inView} />
    </div>
  {/if}

  <!-- The mission clock, with how the mission is being viewed: live, in
       replay or in preview, and in a preview how far ahead of live. It is
       written in two places and shown in one: beside the buttons where
       there is room, and at the end of the timeline's name's line on a
       narrow screen, where a row of its own would cost the text view its
       place. So on a
       narrow screen how far ahead is not shown here: a line for it would
       push the second vehicle's readings out of view. The timeline shows
       it there, over its thumb, the text view's notice says it to
       assistive technology, and every width over 40rem shows it here. A
       change of viewing is announced by the mission's log
       (ShownMission.svelte), not here: how far ahead a preview is
       changes every second. -->
  {#snippet missionClock(withAhead: boolean)}
    <span
      class="viewing"
      class:live={player.viewing === "live"}
      class:preview={player.viewing === "preview"}
    >
      {#if player.viewing !== undefined}
        <span class="way"
          >{liveInHold
            ? t("viewing.liveInHold")
            : t(`viewing.${player.viewing}`)}</span
        >
        {#if withAhead && aheadOfLive !== undefined}
          <bdi class="ahead">{aheadOfLive}</bdi>
        {/if}
      {/if}
    </span>
    <bdi class="time">{clock}</bdi>
  {/snippet}

  <!-- The mission-clock times of the timeline's two ends, and between
       them, under the overview, its name: for the eye, as the overview is.
       Under a timeline that fits there is no overview to name. -->
  <div class="ends">
    <bdi>{clockText(span.startSeconds)}</bdi>
    {#if timelineScrolls}
      <span aria-hidden="true">{t("player.wholeMission")}</span>
    {/if}
    <bdi>{clockText(span.endSeconds)}</bdi>
  </div>

  <div class="row">
    <div class="jumps">
      <button
        type="button"
        class="button"
        aria-label={previousName}
        title={previousName}
        aria-disabled={why.previous !== undefined}
        aria-describedby={why.previous === undefined
          ? undefined
          : whyId("previous")}
        onclick={() => {
          if (why.previous === undefined) sayUsed("previous-event");
          player.jumpToPreviousEvent(eventSeconds);
        }}
      >
        <svg class="directed" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 5h2.5v14H5zM19 5v14L9 12z" />
        </svg>
      </button>
      <!-- One button for both, so that pressing it keeps the focus. -->
      <button
        type="button"
        class="button"
        aria-label={runOrPause}
        title={runOrPause}
        aria-disabled={why.runOrPause !== undefined}
        aria-describedby={why.runOrPause === undefined
          ? undefined
          : whyId("runOrPause")}
        onclick={() => {
          // Unavailable in a hold: live stays as it is.
          if (liveInHold) return;
          sayUsed(player.running ? "pause" : "play");
          if (player.running) player.pause();
          else player.play();
        }}
      >
        {#if player.running}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z" />
          </svg>
        {:else}
          <svg class="directed" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5v14l11-7z" />
          </svg>
        {/if}
      </button>
      <button
        type="button"
        class="button"
        aria-label={nextName}
        title={nextName}
        aria-disabled={why.next !== undefined}
        aria-describedby={why.next === undefined ? undefined : whyId("next")}
        onclick={() => {
          if (why.next === undefined) sayUsed("next-event");
          player.jumpToNextEvent(eventSeconds);
        }}
      >
        <svg class="directed" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16.5 5H19v14h-2.5zM5 5v14l10-7z" />
        </svg>
      </button>
    </div>

    <p class="clock beside">{@render missionClock(true)}</p>

    <label class="speed">
      <span class="speed-name">{t("player.speed")}</span>
      <!-- An option's text cannot hold <bdi>, so the list takes its
           direction from its options' text, as <bdi> would: "1 sec/s"
           stays so on a right-to-left page. -->
      <select
        dir="auto"
        value={shownSpeedValue}
        aria-disabled={why.speed !== undefined}
        aria-describedby={why.speed === undefined ? undefined : whyId("speed")}
        onchange={chooseSpeed}
        onkeydown={holdSpeed}
        onmousedown={(event) => {
          // Unavailable: the list does not open.
          if (why.speed !== undefined) event.preventDefault();
        }}
      >
        {#if liveInHold}
          <option value={STOPPED}>{t("player.speedInHold")}</option>
        {/if}
        {#each REPLAY_SPEEDS as speed (speed)}
          <option value={String(speed)}>{speedText(speed)}</option>
        {/each}
      </select>
    </label>

    {#if player.canGoLive}
      <button
        type="button"
        class="button"
        aria-disabled={why.goLive !== undefined}
        aria-describedby={why.goLive === undefined
          ? undefined
          : whyId("goLive")}
        onclick={() => {
          if (why.goLive === undefined) sayUsed("go-live");
          player.goLive();
        }}
      >
        {t("player.goLive")}
      </button>
    {/if}

    <!-- Why a control is unavailable: its description, read when it has
         focus, and never on its own. -->
    {#each Object.entries(why) as [control, reason] (control)}
      {#if reason !== undefined}
        <span id={whyId(control)} hidden>{reason}</span>
      {/if}
    {/each}

    <div class="key">
      <h3 class="visually-hidden">{t("player.key.heading")}</h3>
      <Key
        {labels}
        preview={player.viewing === "preview"}
        {events}
        inARow={true}
      />
    </div>
  </div>
</section>

<style>
  .controls {
    /* The edge the hint above the controls is placed from. */
    position: relative;
    display: grid;
    gap: var(--space-xs);
  }

  /* The timeline's name's line: directly over the timeline, with none of
     the room the controls' rows keep between them, since the timeline's
     own strip is empty above its line. It wraps where its words have no
     room, as at 200% zoom. */
  .name-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--space-xs);
    margin-block-end: calc(var(--space-xs) * -1);
    font-size: var(--text-s);
    line-height: 1.2;
  }

  .name {
    color: var(--color-text);
    font-weight: 600;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs) var(--space-s);
  }

  .jumps {
    display: flex;
    gap: 0.25rem;
  }

  /* An arrow that points along the timeline points the other way where the
     timeline runs right to left. The document's dir attribute is asked,
     not :dir(), which the build's CSS minifier rewrites into a list of
     languages, so that it would follow lang instead. */
  :global([dir="rtl"]) .directed {
    scale: -1 1;
  }

  /* The overview's row: directly under the timeline and directly over the
     times of its ends, with none of the room the controls' rows keep
     between them. */
  .overview {
    margin-block: calc(var(--space-xs) * -1);
  }

  /* The mission-clock times of the timeline's two ends, under them. */
  .ends {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 var(--space-xs);
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-variant-numeric: tabular-nums;
    line-height: 1.2;
  }

  .clock {
    margin: 0;
    color: var(--color-text);
    line-height: 1.2;
  }

  .viewing {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* Live and preview stand out from replay, in the text's own color and
     weight; each is told from the others by its word. No mark goes with
     them: a dot here would read as the mark of a Tracked position. */
  .viewing.live .way,
  .viewing.preview .way {
    color: var(--color-text);
    font-weight: 600;
  }

  /* How far ahead of live, after the word. */
  .viewing .ahead {
    margin-inline-start: 0.375rem;
  }

  .time {
    /* Every digit as wide as the next, so the clock does not shift as it
       counts. */
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    white-space: nowrap;
  }

  /* Narrow: the clock is at the end of the timeline's name's line, on one
     line, and the scale's button stands next to the name. */
  .clock.between {
    display: flex;
    align-items: baseline;
    gap: 0.375rem;
    margin-inline: auto 0;
  }

  /* The scale's list. Narrow: a button the size of its ruler, with the
     list itself laid over it and not drawn, so that pressing the button
     opens the list. It is taller than the line of text it stands in: it
     reaches into the room above the line, and ends where the line does,
     which is as much taller as that takes. It reaches no lower because
     the strip directly under the line is where the live mark's name
     stands, and the button lay over that name's top. */
  .scale {
    position: relative;
    display: grid;
    place-items: center;
    align-self: flex-end;
    inline-size: 1.75rem;
    block-size: 1.5rem;
    margin-block: -0.25rem 0;
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
  }

  .scale:hover {
    background-color: var(--color-control-hover);
  }

  .scale:has(select:focus-visible) {
    outline: 0.125rem solid var(--color-focus);
    outline-offset: 0.125rem;
  }

  .ruler,
  .chevron {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }

  .ruler {
    inline-size: 1.25rem;
    block-size: 1rem;
  }

  .chevron {
    display: none;
  }

  .scale select {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
    appearance: none;
    opacity: 0;
    /* No smaller, or a phone's browser zooms the page in to show it. */
    font-size: 1rem;
    cursor: pointer;
  }

  .clock.between .time {
    font-size: var(--text-m);
  }

  .clock.beside {
    display: none;
  }

  @media (min-width: 40rem) {
    /* In line with the ends of the timeline's line. */
    .name-line,
    .ends {
      padding-inline: 0.5rem;
    }

    .clock.between {
      display: none;
    }

    /* Wide: the list in words, as text beside the timeline's name, with a
       chevron after it to say that it opens. It has no box to draw, so it
       reaches into the room above and below its line and adds nothing to
       it. */
    .scale {
      display: flex;
      align-items: center;
      align-self: center;
      margin-block: -0.25rem;
      gap: 0.125rem;
      inline-size: auto;
      border: 0;
      background-color: transparent;
      color: var(--color-text-muted);
    }

    .scale:hover {
      background-color: transparent;
      color: var(--color-text);
    }

    .ruler {
      display: none;
    }

    .chevron {
      display: block;
      inline-size: 0.75rem;
      block-size: 0.75rem;
      margin-inline-start: -0.875rem;
    }

    .scale select {
      position: static;
      inline-size: auto;
      padding-inline: 0.25rem 1rem;
      border-radius: var(--radius);
      background-color: transparent;
      color: inherit;
      opacity: 1;
      font: inherit;
      /* As wide as the scale in force, where the browser can; elsewhere as
         wide as the longest name, with the chevron after that. */
      field-sizing: content;
    }

    .scale:has(select:focus-visible) {
      outline: none;
    }

    .clock.beside {
      display: grid;
    }

    .clock.beside .viewing {
      min-block-size: 1.2em;
    }

    .clock.beside .time {
      font-size: 1.125rem;
    }
  }

  .speed {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-size: var(--text-m);
  }

  .speed-name {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  /* On a narrow screen the list says what it is to assistive technology
     only; its options, such as "10 min/s", say it to the eye. */
  @media (width < 40rem) {
    .speed-name {
      position: absolute;
      clip-path: inset(50%);
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      white-space: nowrap;
    }
  }

  .speed select {
    box-sizing: border-box;
    min-block-size: var(--control-size);
    padding: 0 var(--space-xs);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font: inherit;
    font-variant-numeric: tabular-nums;
  }

  .speed select:hover:not([aria-disabled="true"]) {
    background-color: var(--color-control-hover);
  }

  /* Unavailable, as a button is (app.css): still in reach of the
     keyboard, to say why. */
  .speed select[aria-disabled="true"] {
    border-color: var(--color-border);
    color: var(--color-text-inactive);
    cursor: default;
  }

  /* Only where the controls lie under the globe; see above. */
  .key {
    display: none;
  }

  @media (min-width: 80rem) {
    /* Beside the controls, in what is left of their row. */
    .key {
      display: block;
      flex: 1 1 24rem;
      min-inline-size: 0;
      color: var(--color-text-muted);
      font-size: var(--text-s);
      line-height: 1.2;
    }
  }
</style>
