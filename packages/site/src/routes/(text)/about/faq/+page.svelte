<!--
  The FAQ: the basis of the site's assumptions, out of the mission page's
  way. Every answer is shown, and nothing opens and closes: the page is
  read through as much as it is looked up, a link to one question
  (/about/faq/#approximate) lands on its answer with no script, and the
  browser's find reaches every answer. A screen reader's list of headings
  is the list of questions.

  The questions are also a list of links after the introduction: in the
  flow below 80rem, and from 80rem beside the text, past its end edge,
  where it stays in the window while the answers scroll. One
  element, placed two ways by CSS.

  Each question's id is a public address once shipped, so it never
  changes. If the FAQ grows past about 25 entries, group the questions
  under a few headings, with the questions a level below.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import type { PageProps } from "./$types";

  const { data }: PageProps = $props();

  const t = getTranslator();

  // History starts on 2025-07-18 (docs/spec/product.md, "MVP missions"). The
  // date is a fixed one in the page's text, so it is written for the
  // interface language when the page is prerendered, in UTC, and not for
  // the viewer's locale in the browser, which would change the heading
  // after it is shown.
  const historyStarts = $derived(
    new Intl.DateTimeFormat(data.language, {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(Date.UTC(2025, 6, 18)),
  );

  /** The FAQ, in the page's order: the orientation entry first, since the mission pages do not say that the orientation is worked out. */
  const ENTRIES = [
    {
      id: "orientation",
      question: "faq.orientation.question",
      answer: [{ p: "faq.orientation.answer" }, { p: "faq.orientation.size" }],
    },
    {
      id: "predicted",
      question: "faq.predicted.question",
      answer: [{ p: "faq.predicted.answer" }],
    },
    {
      id: "tracked",
      question: "faq.tracked.question",
      answer: [{ p: "faq.tracked.answer" }],
    },
    {
      id: "approximate",
      question: "faq.approximate.question",
      answer: [
        { p: "faq.approximate.answer" },
        {
          list: [
            "faq.approximate.droneship",
            "faq.approximate.heading",
            "faq.approximate.handCorrection",
            "faq.approximate.lost",
          ],
        },
        { p: "faq.approximate.copiedOrbit" },
      ],
    },
    {
      id: "to-the-minute",
      question: "faq.toTheMinute.question",
      answer: [{ p: "faq.toTheMinute.answer" }],
    },
    {
      id: "not-reviewed",
      question: "faq.notReviewed.question",
      answer: [{ p: "faq.notReviewed.answer" }],
    },
    {
      id: "model-placement",
      question: "faq.modelPlacement.question",
      answer: [{ p: "faq.modelPlacement.answer" }],
    },
    {
      id: "no-logos",
      question: "faq.noLogos.question",
      answer: [{ p: "faq.noLogos.answer" }],
    },
    {
      id: "failure",
      question: "faq.failure.question",
      answer: [{ p: "faq.failure.answer" }],
    },
    {
      id: "timing",
      question: "faq.timing.question",
      answer: [{ p: "faq.timing.answer" }],
    },
    {
      id: "stream",
      question: "faq.stream.question",
      answer: [{ p: "faq.stream.answer" }],
    },
    {
      id: "batches",
      question: "faq.batches.question",
      answer: [{ p: "faq.batches.answer" }],
    },
    {
      id: "ended",
      question: "faq.ended.question",
      answer: [{ p: "faq.ended.answer" }],
    },
    {
      id: "plan",
      question: "faq.plan.question",
      answer: [{ p: "faq.plan.answer" }],
    },
    {
      id: "history",
      question: "faq.history.question",
      answer: [{ p: "faq.history.answer" }],
    },
    {
      id: "imagery",
      question: "faq.imagery.question",
      answer: [{ p: "faq.imagery.answer" }],
    },
  ] as const;

  /** A question's words; the one about the history's start takes its date. */
  function question(entry: (typeof ENTRIES)[number]): string {
    return entry.question === "faq.history.question"
      ? t(entry.question, { date: historyStarts })
      : t(entry.question);
  }
</script>

<svelte:head>
  <title>{t("faq.title")}</title>
  <meta name="description" content={t("faq.description")} />
</svelte:head>

<h1>{t("faq.heading")}</h1>
<p class="lede">{t("faq.intro")}</p>

<!-- From 80rem a track as tall as the text, past its end edge, with
     the list held at the track's top while the answers scroll. -->
<div class="on-this-page">
  <nav class="site-links" aria-labelledby="questions-heading">
    <h2 id="questions-heading">{t("faq.questions")}</h2>
    <ol>
      {#each ENTRIES as entry (entry.id)}
        <li><a href="#{entry.id}">{question(entry)}</a></li>
      {/each}
    </ol>
  </nav>
</div>

{#each ENTRIES as entry (entry.id)}
  <h2 id={entry.id}>{question(entry)}</h2>
  {#each entry.answer as block, index (index)}
    {#if "p" in block}
      <p>{t(block.p)}</p>
    {:else}
      <ul>
        {#each block.list as item (item)}
          <li>{t(item)}</li>
        {/each}
      </ul>
    {/if}
  {/each}
{/each}

<style>
  .on-this-page {
    margin-block-start: var(--space-l);
  }

  /* The list's own heading is no section: no hairline, and the size of
     the list's words. */
  .on-this-page h2 {
    margin: 0;
    padding: 0;
    border: 0;
    font-size: var(--text-m);
  }

  .on-this-page ol {
    margin-block: var(--space-xs) 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-m);
    line-height: 1.4;
  }

  .on-this-page li + li {
    margin-block-start: 0;
  }

  /* Each question is a row a finger can press, 41 CSS pixels or more. */
  .on-this-page a {
    display: block;
    padding-block: 0.625rem;
  }

  .on-this-page li + li a {
    border-block-start: 1px solid var(--color-border);
  }

  @media (min-width: 80rem) {
    /* Placed against the text (in the layout), beside its end, 17rem
       wide: from 80rem the page leaves more than that beside the text. */
    .on-this-page {
      position: absolute;
      inset-block: 0;
      inset-inline-start: calc(100% + var(--space-xl));
      inline-size: 17rem;
      margin: 0;
    }

    /* Under the page's header, where it stays (PageHeader.svelte). */
    .on-this-page nav {
      position: sticky;
      inset-block-start: calc(
        var(--page-header-stuck-size, 0px) + var(--space-m)
      );
      box-sizing: border-box;
      /* No taller than the window leaves under the header, and scrolls
         within itself if it is. */
      max-block-size: calc(
        100svh - var(--page-header-stuck-size, 0px) - 2 * var(--space-m)
      );
      overflow-y: auto;
      padding: var(--space-s) var(--space-m);
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      background-color: var(--color-surface);
    }

    .on-this-page ol {
      font-size: var(--text-s);
    }

    /* Closer together, where a pointer presses them: each is still 24 CSS
       pixels tall or more. */
    .on-this-page a {
      padding-block: 0.3125rem;
    }

    .on-this-page li + li a {
      border-block-start: 0;
    }
  }
</style>
