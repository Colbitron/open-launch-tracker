<!--
  The notice that a mission update is being downloaded, is ready, was
  shown, is held back or could not be downloaded (docs/spec/site.md,
  "Mission updates"; mission-update.ts). The out-of-view notice's box and
  buttons, with one addition: while the countdown runs, a line along the
  box's block end shrinks to nothing over the time left, and is not drawn
  where the viewer prefers reduced motion.

  It never takes the keyboard's focus. When a press leaves another button
  in it, the focus goes to that button; when none is left, `onFocusGone`
  gives it to the 3D view, or to the page's content in the panel. The page
  says each change once, through the mission's log; the seconds are never
  read out.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import { COUNTDOWN_S } from "#lib/mission-page/mission-update.js";
  import type { UpdateNotice } from "#lib/mission-page/mission-update.js";

  interface Props {
    notice: UpdateNotice;
    /** What the notice says, before the seconds left. */
    words: string;
    /** The seconds left while the countdown runs. */
    secondsLeft: number | undefined;
    /** In the panel, where there is no 3D view: full width, no shadow. */
    inPanel: boolean;
    onNotNow: () => void;
    onShowNow: () => void;
    /** The pointer is over the notice, or the focus in it. */
    onHeld: (hovered: boolean, focused: boolean) => void;
    /** The notice's buttons had the focus, and none is left to take it. */
    onFocusGone: () => void;
  }

  const {
    notice,
    words,
    secondsLeft,
    inPanel,
    onNotNow,
    onShowNow,
    onHeld,
    onFocusGone,
  }: Props = $props();

  const t = getTranslator();

  let box = $state<HTMLElement>();
  let hovered = false;
  let focused = false;
  const tell = () => {
    onHeld(hovered, focused);
  };

  // Whether the focus was in the notice before a change, and where it goes
  // after one that took its button away.
  let hadFocus = false;
  $effect.pre(() => {
    if (notice.state === "none") return;
    hadFocus = box?.contains(document.activeElement) ?? false;
  });
  $effect(() => {
    if (notice.state === "none") return;
    if (!hadFocus || box?.contains(document.activeElement) === true) return;
    hadFocus = false;
    const button = box?.querySelector("button");
    if (button !== null && button !== undefined) button.focus();
    else onFocusGone();
  });
  $effect(() => () => {
    if (hadFocus || focused) onFocusGone();
    onHeld(false, false);
  });

  const buttons = $derived(
    notice.state === "downloading" && notice.forced === undefined
      ? (["notNow"] as const)
      : notice.state === "ready"
        ? (["notNow", "showNow"] as const)
        : notice.state === "waiting"
          ? (["showNow"] as const)
          : notice.state === "failed"
            ? (["tryAgain"] as const)
            : ([] as const),
  );
</script>

<div
  class="notice"
  class:plain={buttons.length === 0}
  class:panel={inPanel}
  role="note"
  aria-label={t("updateNotice.name")}
  bind:this={box}
  onpointerenter={() => {
    hovered = true;
    tell();
  }}
  onpointerleave={() => {
    hovered = false;
    tell();
  }}
  onfocusin={() => {
    focused = true;
    tell();
  }}
  onfocusout={(event) => {
    focused =
      event.relatedTarget instanceof Node &&
      box?.contains(event.relatedTarget) === true;
    tell();
  }}
>
  <p>
    {words}
    {#if secondsLeft !== undefined}
      <span class="time" aria-hidden="true"
        >{t("updateNotice.showingIn", { count: secondsLeft })}</span
      >
    {/if}
  </p>
  {#if buttons.length > 0}
    <div class="buttons">
      {#each buttons as button (button)}
        {#if button === "notNow"}
          <button type="button" class="button" onclick={onNotNow}
            >{t("updateNotice.notNow")}</button
          >
        {:else if button === "showNow"}
          <button
            type="button"
            class="button"
            class:main={buttons.length > 1}
            onclick={onShowNow}>{t("updateNotice.showNow")}</button
          >
        {:else}
          <button type="button" class="button" onclick={onShowNow}
            >{t("missionPage.tryAgain")}</button
          >
        {/if}
      {/each}
    </div>
  {/if}
  {#if secondsLeft !== undefined}
    <span
      class="left"
      aria-hidden="true"
      style:animation-duration="{COUNTDOWN_S}s"
    ></span>
  {/if}
</div>

<style>
  /* The out-of-view notice's box (OutOfViewNotice.svelte). */
  .notice {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.25rem var(--space-s);
    box-sizing: border-box;
    max-inline-size: min(100%, 30rem);
    padding: 0.25rem;
    padding-inline-start: var(--space-s);
    overflow: hidden;
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-s);
    line-height: 1.35;
    box-shadow: 0 0.25rem 1rem rgb(0 0 0 / 0.5);
  }

  .notice.plain {
    padding-inline-end: var(--space-s);
  }

  /* First in the panel, where there is no 3D view. */
  .notice.panel {
    margin-block-end: var(--space-s);
    box-shadow: none;
  }

  /* The words wrap first; the buttons stay on one line, at the line's end. */
  p {
    flex: 1 1 12rem;
    min-inline-size: 0;
    margin: 0;
    padding-block: 0.375rem;
  }

  .buttons {
    display: flex;
    flex: none;
    gap: 0.25rem;
  }

  .button {
    flex: none;
    min-block-size: 2.25rem;
    font-size: var(--text-s);
    white-space: nowrap;
  }

  .time {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* The time left, in the timeline's blue, drawn from the countdown's
     start: the only thing that moves. */
  .left {
    position: absolute;
    inset-block-end: 0;
    inset-inline: 0;
    block-size: 2px;
    background-color: var(--color-link);
    transform-origin: 0 50%;
    animation: drain linear forwards;
  }

  @keyframes drain {
    to {
      transform: scaleX(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .left {
      display: none;
    }
  }

  @media (forced-colors: active) {
    .notice {
      border-color: CanvasText;
      background-color: Canvas;
      color: CanvasText;
      box-shadow: none;
    }

    .left {
      background-color: Highlight;
    }
  }
</style>
