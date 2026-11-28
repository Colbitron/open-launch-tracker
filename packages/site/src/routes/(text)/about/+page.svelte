<!--
  About: what the site is, how a position is known, with the mission page's
  own key to the marks, which missions are reviewed, the licenses, the
  repository and the way to the FAQ. About 260 words, read as one piece, so
  it has no section headings. The notice that the project is not affiliated
  with the organizations it shows is the footer's, on every page, and is
  not repeated here.
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { getTranslator } from "#lib/i18n.js";
  import PositionMark from "#lib/mission/PositionMark.svelte";
  import { LINK_STAND_INS } from "#lib/site/link-in-message.js";
  import LinkInMessage from "#lib/site/LinkInMessage.svelte";

  const t = getTranslator();
</script>

<svelte:head>
  <title>{t("about.title")}</title>
  <meta name="description" content={t("about.description")} />
</svelte:head>

<h1>{t("about.heading")}</h1>
<p class="lede">{t("about.what")}</p>
<p>{t("about.howKnown")}</p>
<!-- The marks a visitor meets on the globe, in the key's own words. -->
<ul class="key" aria-label={t("player.key.heading")}>
  <li>
    <PositionMark kind="Predicted" approximate={false} />
    {t("player.key.predicted")}
  </li>
  <li>
    <PositionMark kind="Tracked" approximate={false} />
    {t("player.key.tracked")}
  </li>
  <li>
    <PositionMark kind="Predicted" approximate={true} />
    {t("player.key.approximate")}
  </li>
</ul>
<p>{t("about.reconstructed")}</p>
<p>{t("about.reviewed")}</p>
<p>
  <LinkInMessage message={t("about.licenses", LINK_STAND_INS)}>
    {#snippet link()}<a href={resolve("credits/")}>{t("about.creditsLink")}</a
      >{/snippet}
  </LinkInMessage>
</p>
<p>
  <LinkInMessage message={t("about.repository", LINK_STAND_INS)}>
    <!-- The link's words are its address, without the scheme. -->
    {#snippet link()}<a href="https://github.com/Colbitron/open-launch-tracker"
        >github.com/Colbitron/open-launch-tracker</a
      >{/snippet}
  </LinkInMessage>
</p>
<p>
  <LinkInMessage message={t("about.faq", LINK_STAND_INS)}>
    {#snippet link()}<a href={resolve("about/faq/")}>{t("about.faqLink")}</a
      >{/snippet}
  </LinkInMessage>
</p>

<style>
  /* In a box, one mark and its words to a row, as below the text view. */
  .key {
    display: grid;
    gap: 0.25rem;
    margin-block: var(--space-m) 0;
    padding: var(--space-s) var(--space-m);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    list-style: none;
    font-size: var(--text-m);
    line-height: 1.5;
  }

  .key li {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin: 0;
  }
</style>
