<!--
  Status: the state of every source of the site's data (docs/spec/site.md,
  "Pages": "Status: the state of every data source, as described in
  live-mode.md"), between launches as well as in a live window.

  The title, then what a visitor came for: the sentence that sums up and
  one line for each source (StatusOfSources.svelte), which need JavaScript
  and say so where the mission page does; then what the states mean, the
  key as a ledger of three narrow names, prerendered with the rest of the
  text.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import StatusOfSources from "#lib/status-page/StatusOfSources.svelte";

  const t = getTranslator();
</script>

<svelte:head>
  <title>{t("status.title")}</title>
  <meta name="description" content={t("status.description")} />
</svelte:head>

{#snippet entry(name: string, text: string)}
  <div class="entry">
    <dt>{name}</dt>
    <dd><p>{text}</p></dd>
  </div>
{/snippet}

<h1>{t("status.heading")}</h1>
<noscript><p class="lede">{t("status.needsJavaScript")}</p></noscript>
<StatusOfSources />

<h2 id="states">{t("status.meaning.heading")}</h2>
<p>{t("status.meaning.intro")}</p>
<p>{t("status.meaning.schedule")}</p>
<dl class="ledger narrow-names">
  {@render entry(t("status.meaning.ok.name"), t("status.meaning.ok.text"))}
  {@render entry(t("status.meaning.late.name"), t("status.meaning.late.text"))}
  {@render entry(
    t("status.meaning.notAnswering.name"),
    t("status.meaning.notAnswering.text"),
  )}
</dl>
<p>{t("status.meaning.closing")}</p>

<style>
  /* The key's names are short, "OK", "Late", "Not answering", so the
     ledger's first column is narrower than Credits'. */
  @media (width >= 40rem) {
    dl.ledger.narrow-names :global(.entry) {
      grid-template-columns: 8rem minmax(0, 1fr);
    }
  }
</style>
