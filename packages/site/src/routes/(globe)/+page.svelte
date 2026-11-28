<script lang="ts">
  import HomeLists from "#lib/home/HomeLists.svelte";
  import { getTranslator } from "#lib/i18n.js";

  const t = getTranslator();
</script>

<svelte:head>
  <title>{t("site.name")}</title>
</svelte:head>

<h1>{t("home.heading")}</h1>
<p>{t("home.summary")}</p>

<HomeLists />

<style>
  h1 {
    max-inline-size: var(--measure);
    margin: 0;
    font-size: var(--text-l);
    font-weight: 600;
    line-height: 1.25;
    text-wrap: balance;
  }

  p {
    max-inline-size: var(--measure);
    margin-block: var(--space-xs) 0;
    font-size: var(--text-m);
  }
</style>
