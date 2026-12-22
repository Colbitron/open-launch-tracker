<!--
  Shows a mission: the replay controls, in the place the layout keeps for
  them, the text view, where this component is mounted, and the mission on
  the globe. A route mounts it with a MissionToShow and nothing else:

      <ShowMission mission={data.mission} />

  The mission is compared by value: a value rebuilt with the same contents,
  as a route may make on every poll of the status file, changes nothing.
  It is taken in here, once for each new value (takeInMission).

  The replay player reads T-zero, the replay span and whether the mission
  is Ended once, when it starts, so everything below starts again whenever
  those or the mission itself change. The moment on show starts again with it: from the moment in the
  address if there is one, or else from the place the viewer left the
  mission at, which what is going keeps as it goes (place-left.ts).
  Anything else, such as an upgraded trajectory, changes in place.

  What starts again is told which outcomes the mission carried before, so
  that an outcome which arrives with the change that started it again, as
  one published as the mission becomes Ended, is still announced, once
  (announcements.ts, `outcomesSeenAtStart`); and where its countdown stood,
  so that the change which took its mission clock away or gave it one, a
  scrub or live timing going or coming back, is announced too
  (countdown-news.ts); and whether the keyboard's focus went with what was
  on show, as it does from the replay controls that a scrub takes away, so
  that what takes over can give it a place (`focusTaken`).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import type { Snippet } from "svelte";
  import {
    missionKey,
    missionToKeep,
    outcomeKeys,
    takeInMission,
  } from "#lib/mission/mission-to-show.js";
  import type { MissionToShow } from "#lib/mission/mission-to-show.js";
  import { countdownSeen } from "#lib/mission/countdown-news.js";
  import type { CountdownSeen } from "#lib/mission/countdown-news.js";
  import ShownMission from "#lib/mission/ShownMission.svelte";
  import type { ReplayPlayer, TimeSource } from "#lib/replay/player.svelte.js";

  interface Props {
    mission: MissionToShow;
    /**
     * Where the replay player reads the present: `Date.now` if omitted. A
     * page that knows the server's time passes the present corrected by
     * it, so that a viewer's wrong clock does not move the mission clock.
     */
    timeSource?: TimeSource | undefined;
    /** A page's update notice, shown over the globe above the out-of-view notice. */
    updateNotice?: Snippet | undefined;
    /** A line for the mission's log, said once for each new `id`. */
    news?: { readonly id: number; readonly text: string } | undefined;
    /** Hands over the replay player as it starts, and undefined with it as it goes. */
    onPlayer?:
      | ((player: ReplayPlayer | undefined, gone?: ReplayPlayer) => void)
      | undefined;
  }

  const { mission, timeSource, updateNotice, news, onPlayer }: Props = $props();

  // The value on show, kept while each new one equals it by value, so that
  // nothing below runs again for it.
  let kept: MissionToShow | undefined;
  // The outcomes the value on show before this one carried, if it was of
  // the same mission; undefined for a mission newly on show.
  let known: ReadonlySet<string> | undefined;
  // Where its countdown stood, likewise.
  let countdownBefore: CountdownSeen | undefined;
  const onShow = $derived.by(() => {
    const before = kept;
    kept = missionToKeep(kept, mission);
    if (kept !== before) {
      const same = before?.id === kept.id ? before : undefined;
      known = same && outcomeKeys(same);
      countdownBefore = same && countdownSeen(same);
    }
    return kept;
  });
  const taken = $derived(takeInMission(onShow));
  // Read as what is below starts, after the value on show is settled.
  const outcomesKnown = () => known;
  const countdownKnown = () => countdownBefore;

  // The element that last took the keyboard's focus. Whether the focus went
  // with what was on show is asked once what takes over is on the page: it
  // did if that element is gone from the page and nothing has the focus.
  // One that loses the focus and is still on the page a moment later was
  // left by the viewer, and is forgotten: whatever is removed then took no
  // focus with it.
  let lastFocused: Element | undefined;
  onMount(() => {
    const note = (event: FocusEvent) => {
      lastFocused = event.target instanceof Element ? event.target : undefined;
    };
    const left = (event: FocusEvent) => {
      const { target } = event;
      queueMicrotask(() => {
        if (target === lastFocused && lastFocused.isConnected) {
          lastFocused = undefined;
        }
      });
    };
    document.addEventListener("focusin", note);
    document.addEventListener("focusout", left);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("focusout", left);
    };
  });
  const focusTaken = () =>
    lastFocused !== undefined &&
    !lastFocused.isConnected &&
    (document.activeElement === null ||
      document.activeElement === document.body);
</script>

{#key missionKey(onShow)}
  <ShownMission
    {taken}
    {timeSource}
    {updateNotice}
    {news}
    {onPlayer}
    outcomesKnown={outcomesKnown()}
    countdownKnown={countdownKnown()}
    {focusTaken}
  />
{/key}
