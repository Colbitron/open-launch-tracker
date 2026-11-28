<!--
  The question about analytics: a dialog in the middle of the screen, with
  the page dimmed and out of reach behind it until the visitor answers
  (docs/spec/site.md, "Analytics and privacy"). It is the browser's own
  modal dialog, opened with showModal(), so the browser puts it over
  everything, makes the rest of the page inert and keeps the keyboard's
  focus inside it.

  When it opens: on arriving at a page with no answer kept, by a first load
  or a move within the site, in a build with analytics, where the browser
  keeps storage, and on every page but the privacy page, which says what
  is collected and holds a switch of its own. It is not in the prerendered
  HTML, so with JavaScript off there is no question and nothing is
  collected.

  - Focus goes to the question itself, so a screen reader starts there and a
    key pressed by habit as the page loads answers nothing.
  - The two answers are the same size, shape and color, "Allow" first.
  - Escape does nothing (`closedby="none"`, and the `cancel` event's default
    prevented), and if a browser closes the dialog anyway it is opened
    again, since the page stays out of reach until an answer.
  - The link to the privacy page is an ordinary link: following it closes
    the dialog without an answer, since the question is not asked there,
    and the keyboard's focus goes to that page's section on analytics.
  - After an answer the dialog closes, the keyboard's focus goes to the
    page's content, as the skip link would take it, and a status that is
    read and not seen says the outcome once.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getAnalyticsChoice } from "#lib/analytics/analytics-choice.svelte.js";
  import type { AnalyticsAnswer } from "#lib/analytics/analytics-choice.svelte.js";
  import { getTranslator } from "#lib/i18n.js";
  import { LINK_STAND_INS } from "#lib/site/link-in-message.js";
  import LinkInMessage from "#lib/site/LinkInMessage.svelte";

  const t = getTranslator();
  const choice = getAnalyticsChoice();
  const privacyPage = resolve("/(text)/privacy");
  /** An address's path without the slash a text page's address ends with. */
  const unslashed = (path: string) => path.replace(/\/$/, "");

  const asking = $derived(
    choice.offered &&
      choice.read &&
      choice.kept &&
      choice.answer === undefined &&
      unslashed(page.url.pathname) !== unslashed(privacyPage),
  );

  let dialog = $state<HTMLDialogElement>();
  let question = $state<HTMLElement>();
  /** The outcome, said once after an answer. */
  let said = $state("");

  $effect(() => {
    if (dialog === undefined) return;
    if (asking && !dialog.open) {
      dialog.showModal();
      question?.focus();
    } else if (!asking && dialog.open) {
      dialog.close();
      // Closed by following its link: the focus follows the visitor to
      // the privacy page's section on analytics.
      if (
        unslashed(page.url.pathname) === unslashed(privacyPage) &&
        page.url.hash === "#analytics"
      ) {
        void tick().then(() => {
          document.getElementById("analytics")?.focus();
        });
      }
    }
  });

  function answer(chosen: AnalyticsAnswer) {
    choice.choose(chosen);
    said = t(chosen === "on" ? "analytics.nowOn" : "analytics.nowOff");
    void tick().then(() => {
      document.getElementById("main")?.focus({ preventScroll: true });
    });
  }
</script>

<!-- Always in the page, so that the outcome is read out when it is set. -->
<p class="visually-hidden" role="status">{said}</p>

{#if choice.offered && choice.read}
  <dialog
    bind:this={dialog}
    class="analytics-ask"
    closedby="none"
    aria-labelledby="analytics-ask-question"
    aria-describedby="analytics-ask-what"
    oncancel={(event) => {
      event.preventDefault();
    }}
    onclose={() => {
      // Closed by the browser without an answer: asked again.
      if (asking && dialog !== undefined) {
        dialog.showModal();
        question?.focus();
      }
    }}
  >
    <h2 id="analytics-ask-question" tabindex="-1" bind:this={question}>
      {t("analytics.question")}
    </h2>
    <p id="analytics-ask-what">{t("analytics.what")}</p>
    <p class="later">
      <LinkInMessage message={t("analytics.later", LINK_STAND_INS)}>
        {#snippet link()}<a href={resolve("privacy/#analytics")}
            >{t("analytics.laterLink")}</a
          >{/snippet}
      </LinkInMessage>
    </p>
    <div class="answers">
      <button
        class="button"
        type="button"
        onclick={() => {
          answer("on");
        }}>{t("analytics.allow")}</button
      >
      <button
        class="button"
        type="button"
        onclick={() => {
          answer("off");
        }}>{t("analytics.dontAllow")}</button
      >
    </div>
  </dialog>
{/if}

<style>
  .analytics-ask {
    box-sizing: border-box;
    /* 28rem, or as wide as a phone leaves with a rem each side. */
    inline-size: min(28rem, 100vw - 2 * var(--space-m));
    max-inline-size: none;
    /* No taller than the screen: it scrolls within itself on a screen too
       short for it, such as a small window zoomed far in. */
    max-block-size: calc(100dvh - 2 * var(--space-m));
    /* The browser's own style puts a modal dialog in the middle, both ways. */
    margin: auto;
    padding: var(--space-l);
    overflow-y: auto;
    /* A control's edge, and outside it a ring of the space color, so the
       edge is seen whatever the dimmed globe shows behind it. */
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    box-shadow: 0 0 0 0.125rem var(--color-space);
    background-color: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-m);
    line-height: 1.5;
  }

  /* The page behind: dimmed, still seen. The globe goes on drawing under
     it, so a visitor who arrives during a launch sees the mission is there. */
  .analytics-ask::backdrop {
    background-color: rgb(0 0 0 / 0.65);
  }

  /* The question takes the keyboard's focus as the dialog opens. It is not a
     control, so it shows no ring. */
  h2 {
    margin: 0;
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  h2:focus {
    outline: none;
  }

  p {
    margin: var(--space-s) 0 0;
    text-wrap: pretty;
  }

  /* What can be done afterward: quieter than what is being asked. */
  .later {
    color: var(--color-text-muted);
  }

  a {
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }

  /* The two answers: the same size, shape and color, half the row each. */
  .answers {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-xs);
    margin-block-start: var(--space-l);
  }

  /* The page behind does not scroll while the question is open: on a
     phone's mission page scrolling is what moves the sheet. */
  :global(html:has(.analytics-ask:modal)) {
    overflow: hidden;
  }
</style>
