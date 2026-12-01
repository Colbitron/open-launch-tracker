<!--
  What the position labels mean, in the words of the glossary, with the
  marks the globe draws for each (src/lib/mission/PositionMark.svelte):
  Predicted, Tracked, and the outer ring of an approximate position.
-->
<script lang="ts">
  import { getTranslator } from "#lib/i18n.js";
  import PositionMark from "#lib/mission/PositionMark.svelte";

  const t = getTranslator();
  const id = $props.id();
</script>

<section class="key" aria-labelledby="{id}-heading">
  <h2 id="{id}-heading" class="visually-hidden">{t("home.key.heading")}</h2>
  <ul>
    <li>
      <PositionMark kind="Predicted" approximate={false} />
      <strong>{t("home.key.predicted")}</strong>
      <span>{t("home.key.predictedMeans")}</span>
    </li>
    <li>
      <PositionMark kind="Tracked" approximate={false} />
      <strong>{t("home.key.tracked")}</strong>
      <span>{t("home.key.trackedMeans")}</span>
    </li>
    <li>
      <PositionMark kind="Predicted" approximate={true} />
      <strong>{t("home.key.approximate")}</strong>
      <span>{t("home.key.approximateMeans")}</span>
    </li>
  </ul>
</section>

<style>
  .key {
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding-inline: var(--page-gutter);
  }

  ul {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 2rem;
    margin: 0;
    padding: 2.25rem 0 3rem;
    border-block-start: 1px solid var(--color-border);
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 1.75rem minmax(0, 1fr);
    align-items: center;
    align-content: start;
    gap: 0.1rem 0.4rem;
  }

  strong {
    font-weight: 650;
  }

  span {
    grid-column: 2;
    color: var(--color-text-muted);
    font-size: var(--text-m);
  }

  @media (width < 62rem) {
    ul {
      grid-template-columns: minmax(0, 1fr);
      gap: 1rem;
      padding-block: 1.5rem 2.5rem;
    }
  }
</style>
