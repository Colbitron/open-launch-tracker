<!--
  The hint for the timeline: a note above the replay controls, over their
  first corner, that says what a pointer does with the timeline, with a
  button that closes it. timeline-hint.svelte.ts says when it is in the
  page: the first time a viewer sees a mission on the site, until they
  close it or use the timeline.

  Its words are for the viewer's main pointer: a finger swipes a timeline
  that scrolls and taps a place, and a mouse drags. The device is asked
  once, when the note comes (`(pointer: coarse)`), as "Share" is chosen
  over "Copy link"; the timeline itself tells a finger from a mouse press
  by press, which words cannot follow without changing under the viewer.
  The replay controls name the timeline and the overview in their own rows,
  so the note says only what to do. The words are chosen once, as the note
  comes, so that what the log says is what the note goes on saying.

  It takes no room in the layout: it lies over what is above the controls,
  the end of the text view on a narrow screen and a corner of the globe on
  a wide one, and may cover a vehicle's row until it is closed. Nothing
  about it moves or fades, with or without the preference for reduced
  motion.

  It does not take the keyboard's focus. When it comes, the mission's log
  says its words once, politely. Its button is a Tab stop just before the
  timeline, described by the note's words; Escape closes the note while the
  button has the focus; and the timeline's own keys close it too, as any
  use of the timeline does. Closed while its button has the focus, as from
  the keyboard or by a wheel on the timeline, the focus goes on to the
  timeline, which the replay controls see to (`onButton`), so that it is
  not dropped with the button.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import { onMount } from "svelte";

  interface Props {
    /** Whether the timeline is longer than its room, and so scrolls. */
    scrolls: boolean;
    /** Says a line in the mission's log at once. */
    onSay: (text: string) => void;
    /** The viewer closed the note; `hadFocus` says its button had the keyboard's focus. */
    onClose: (hadFocus: boolean) => void;
    /** Hands over the note's button, and undefined as it goes. */
    onButton: (button: HTMLButtonElement | undefined) => void;
  }

  const { scrolls, onSay, onClose, onButton }: Props = $props();

  const t = getTranslator();
  const wordsId = $props.id();

  /** Whether the device is worked by touch, its main pointer coarse; read in the browser only. */
  const finger =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches;
  // The words are chosen once, as the note comes, and kept: the log says
  // them then, and the note does not change under the viewer after, as
  // when a phone is turned and the timeline comes to fit or to scroll.
  // svelte-ignore state_referenced_locally
  const fingerWords = scrolls
    ? "player.timelineHint.fingerScrolls"
    : "player.timelineHint.finger";
  const words = t(finger ? fingerWords : "player.timelineHint.mouse");

  let button = $state<HTMLButtonElement>();

  function close() {
    onClose(button !== undefined && document.activeElement === button);
  }

  // Said once, as the note comes.
  onMount(() => {
    onSay(t("announce.timelineHint", { hint: words }));
  });

  $effect(() => {
    onButton(button);
    return () => {
      onButton(undefined);
    };
  });
</script>

<div class="hint" role="note" aria-label={t("player.timelineHint.name")}>
  <p id={wordsId}>
    <strong>{t("player.timelineHint.lead")}</strong>
    {words}
  </p>
  <button
    type="button"
    class="button"
    aria-describedby={wordsId}
    bind:this={button}
    onclick={close}
    onkeydown={(event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    }}
  >
    {t("player.timelineHint.close")}
  </button>
</div>

<style>
  /* Over what is above the controls, clear of the fade there, at the
     timeline's start. The replay controls are what it is placed from. */
  .hint {
    position: absolute;
    inset-block-end: calc(100% + 0.75rem);
    inset-inline-start: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--space-s);
    box-sizing: border-box;
    max-inline-size: min(100%, 26rem);
    padding: var(--space-xs) var(--space-s);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
    color: var(--color-text);
    font-size: var(--text-s);
    line-height: 1.35;
    box-shadow: 0 0.25rem 1rem rgb(0 0 0 / 0.5);
  }

  /* A pointer down toward the timeline's name, on the note's edge. */
  .hint::after {
    content: "";
    position: absolute;
    inset-block-start: 100%;
    inset-inline-start: 1.5rem;
    border-inline: 0.5rem solid transparent;
    border-block-start: 0.5rem solid var(--color-control-edge);
  }

  p {
    margin: 0;
  }

  .button {
    flex: none;
    white-space: nowrap;
  }

  /* The viewer's own colors: the note keeps its edge, and the pointer
     takes the edge's color. */
  @media (forced-colors: active) {
    .hint {
      border-color: CanvasText;
      background-color: Canvas;
      color: CanvasText;
      box-shadow: none;
    }

    .hint::after {
      border-block-start-color: CanvasText;
    }
  }
</style>
