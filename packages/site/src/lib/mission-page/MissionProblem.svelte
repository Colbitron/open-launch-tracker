<!--
  A mission that could not be loaded: what the problem is, in a heading;
  what it means, in a sentence or two; and what can be done about it. The
  words come from problem-words.ts. Nothing of a refused file is shown.

  Its one button, "Try again" or "Reload this page", is the page's main
  button. "Try again" keeps its place and the keyboard's focus while the answer is
  awaited, and says that it is unavailable then (aria-disabled), as every
  control of the site does: a disabled button would drop the focus of
  whoever had just pressed it. How the try went is said by the page's
  status, which the route owns.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import type { Problem } from "#lib/mission-page/load-mission.js";
  import { problemWords } from "#lib/mission-page/problem-words.js";

  interface Props {
    problem: Problem | { kind: "no-mission" };
    /** The viewer asked to try again, and the answer has not come. */
    trying?: boolean;
    /** The viewer asked to try again, and the problem is the same. */
    tried?: boolean;
    onTryAgain?: () => void;
  }

  const {
    problem,
    trying = false,
    tried = false,
    onTryAgain,
  }: Props = $props();

  const t = getTranslator();
  const words = $derived(problemWords(problem));
</script>

<h1>{t(words.heading)}</h1>
<p class="means">{t(words.body)}</p>

{#if words.remedy === "try-again"}
  <p class="next">{t("missionPage.triesAgain")}</p>
  <div class="actions">
    <button
      type="button"
      class="button main"
      aria-disabled={trying}
      onclick={() => {
        if (!trying) onTryAgain?.();
      }}
    >
      {t("missionPage.tryAgain")}
    </button>
    <!-- Seen by everyone; the page's status says it to a screen reader. -->
    <p class="went" aria-hidden="true">
      {#if trying}
        {t("missionPage.trying")}
      {:else if tried}
        {t("missionPage.sameProblem")}
      {/if}
    </p>
  </div>
{:else if words.remedy === "reload"}
  <div class="actions">
    <button
      type="button"
      class="button main"
      onclick={() => {
        location.reload();
      }}
    >
      {t("missionPage.reload")}
    </button>
  </div>
{/if}

<style>
  h1,
  p {
    max-inline-size: var(--measure);
    margin: 0;
  }

  h1 {
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  .means {
    margin-block-start: var(--space-xs);
    font-size: var(--text-m);
  }

  .next {
    margin-block-start: var(--space-xs);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs) var(--space-s);
    margin-block-start: var(--space-s);
  }

  .went {
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }
</style>
