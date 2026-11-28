<!--
  Privacy: what the site collects (analytics, only once a visitor allows
  them, and nothing in a build without them), what the browser keeps for
  it, what the browser asks for and from where, and what the host may
  record (docs/spec/site.md, "Analytics and privacy").

  "Analytics" comes first, with the id `analytics`: it is where the
  analytics question's link leads (/privacy/#analytics), and it holds the
  page's one control, the switch, which answers the question too. The
  question is never asked over this page, so that what is collected can be
  read before answering. Until a visitor answers, "Off" is chosen, which is
  true: nothing is collected. Every claim here was checked against the
  code: the storage keys by stored-keys.test.ts, the status file's two
  intervals read from POLL_INTERVAL_MS, the analytics host from the build's
  own POSTHOG_HOST, and the data host from the build's own
  PUBLISHED_FILES_ADDRESS, so that the page names the host this build
  reads (staging's or production's) and says there is one place only where
  the published files are on the site's own origin, as in the plain build.
  What PostHog does with what it receives was read in PostHog's
  documentation on 2026-11-27 (posthog.com/docs/privacy/data-collection,
  "Location data when IPs are discarded"), and what it keeps in the browser
  seen in the built site.
-->
<script lang="ts">
  import { POSTHOG_KEY, PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import {
    getAnalyticsChoice,
    privacySwitch,
  } from "#lib/analytics/analytics-choice.svelte.js";
  import type { AnalyticsAnswer } from "#lib/analytics/analytics-choice.svelte.js";
  import { analyticsHost } from "#lib/analytics/site-analytics.js";
  import { getTranslator, isolated } from "#lib/i18n.js";
  import OptionSwitch from "#lib/OptionSwitch.svelte";
  import { POLL_INTERVAL_MS } from "#lib/mission-page/live-window.js";
  import { LINK_STAND_INS } from "#lib/site/link-in-message.js";
  import LinkInMessage from "#lib/site/LinkInMessage.svelte";
  import {
    ANALYTICS_KEY,
    LOCAL_KEYS,
    PROBE_KEY,
    SESSION_KEY,
  } from "#lib/site/stored-keys.js";

  const t = getTranslator();
  const analytics = getAnalyticsChoice();

  // What the switch shows, and the sentence under it.
  const shown = $derived(privacySwitch(analytics));

  // The storage items, in the order the page lists them: the answer about
  // analytics, in a build with them, before the timeline's hint, which is
  // written otherwise than by a choice and is kept last.
  const localKeys = $derived.by(() => {
    if (!analytics.offered) return LOCAL_KEYS;
    const hint = LOCAL_KEYS.at(-1);
    return [
      ...LOCAL_KEYS.slice(0, -1),
      { key: ANALYTICS_KEY, holds: "privacy.kept.holds.analytics" } as const,
      ...(hint === undefined ? [] : [hint]),
    ];
  });

  // PostHog's own items, named for the project's key: its state, and the
  // record that the visitor allowed analytics (posthog-js 1.449.2's
  // persistence and consent, seen in the built site).
  const posthogState = `ph_${POSTHOG_KEY}_posthog`;
  const posthogConsent = `__ph_opt_in_out_${POSTHOG_KEY}`;

  // A path is on the site's own origin; an address names another host,
  // the data host (src/lib/published/area.ts).
  const dataHost = PUBLISHED_FILES_ADDRESS.startsWith("/")
    ? undefined
    : new URL(PUBLISHED_FILES_ADDRESS).host;

  const seconds = (ms: number) => isolated(String(ms / 1000));
</script>

<svelte:head>
  <title>{t("privacy.title")}</title>
  <meta name="description" content={t("privacy.description")} />
</svelte:head>

<h1>{t("privacy.heading")}</h1>
<p class="lede">{t("privacy.lede")}</p>
<p>{t("privacy.intro")}</p>

<!-- Takes the focus when the analytics question's link leads here. -->
<h2 id="analytics" tabindex="-1">{t("privacy.analytics.heading")}</h2>
{#if analytics.offered}
  <p>{t("privacy.analytics.intro")}</p>
  <div class="boxed">
    <div class="choice">
      <span id="analytics-choice">{t("privacy.analytics.choiceName")}</span>
      <OptionSwitch
        labelledBy="analytics-choice"
        describedBy="analytics-now"
        options={[
          { value: "on", label: t("settings.on") },
          { value: "off", label: t("settings.off") },
        ]}
        value={shown.value}
        onChoose={(chosen: AnalyticsAnswer) => {
          analytics.choose(chosen);
        }}
      />
    </div>
    <p id="analytics-now" class="hint" role="status">{t(shown.says)}</p>
    <p class="hint">
      {analytics.kept
        ? t("privacy.analytics.kept")
        : t("privacy.analytics.notKept")}
    </p>
  </div>
  <p>
    <LinkInMessage message={t("privacy.analytics.sent", LINK_STAND_INS)}>
      {#snippet lead()}<strong>{t("privacy.analytics.sentLead")}</strong
        >{/snippet}
    </LinkInMessage>
  </p>
  <p>{t("privacy.analytics.withEach")}</p>
  <p>
    {t("privacy.analytics.where", { host: isolated(analyticsHost) })}
  </p>
  <p>
    <LinkInMessage message={t("privacy.analytics.ip", LINK_STAND_INS)}>
      {#snippet lead()}<strong>{t("privacy.analytics.ipLead")}</strong
        >{/snippet}
    </LinkInMessage>
  </p>
  <p>
    <LinkInMessage
      message={t("privacy.analytics.keptByPosthog", LINK_STAND_INS)}
    >
      {#snippet lead()}<strong>{t("privacy.analytics.keptLead")}</strong
        >{/snippet}
      {#snippet link()}<code dir="ltr">{posthogState}</code>{/snippet}
      {#snippet secondLink()}<code dir="ltr">{posthogConsent}</code>{/snippet}
    </LinkInMessage>
  </p>
{:else}
  <p>{t("privacy.analytics.notWired")}</p>
{/if}
<p>{t("privacy.analytics.noAds")}</p>

<h2 id="kept">{t("privacy.kept.heading")}</h2>
<p>{t("privacy.kept.intro")}</p>
<p>
  <LinkInMessage message={t("privacy.kept.local", LINK_STAND_INS)}>
    {#snippet lead()}<strong>{t("privacy.kept.localLead")}</strong>{/snippet}
  </LinkInMessage>
</p>
<table class="kept">
  <thead>
    <tr>
      <th scope="col">{t("privacy.kept.keyColumn")}</th>
      <th scope="col">{t("privacy.kept.holdsColumn")}</th>
    </tr>
  </thead>
  <tbody>
    {#each localKeys as { key, holds } (key)}
      <tr>
        <th scope="row"><code dir="ltr">{key}</code></th>
        <td>{t(holds)}</td>
      </tr>
    {/each}
  </tbody>
</table>
<p>
  <LinkInMessage message={t("privacy.kept.probe", LINK_STAND_INS)}>
    {#snippet link()}<code dir="ltr">{PROBE_KEY}</code>{/snippet}
  </LinkInMessage>
</p>
<p>
  <LinkInMessage message={t("privacy.kept.session", LINK_STAND_INS)}>
    {#snippet lead()}<strong>{t("privacy.kept.sessionLead")}</strong>{/snippet}
    {#snippet link()}<code dir="ltr">{SESSION_KEY}</code>{/snippet}
  </LinkInMessage>
</p>
<!-- SvelteKit's own items: sveltekit:history-info, sveltekit:snapshot and
     sveltekit:navigation-snapshot (@sveltejs/kit, src/runtime/client/
     client.js, `persist_state`), written on beforeunload and when the tab is
     hidden, not on a move within the site. Besides scroll positions they hold
     the home page's snapshot (HomeLists.svelte, `home-lists`): the find field's
     text and the months of Ended missions left open. Seen in the built site on
     2026-11-21. -->
<p>
  <LinkInMessage message={t("privacy.kept.framework", LINK_STAND_INS)}>
    {#snippet link()}<code dir="ltr">sveltekit:</code>{/snippet}
  </LinkInMessage>
</p>
<p>{t("privacy.kept.connectionHint")}</p>

<h2 id="requests">{t("privacy.requests.heading")}</h2>
{#if dataHost === undefined}
  <p>
    {analytics.offered
      ? t("privacy.requests.onePlaceBesidesAnalytics")
      : t("privacy.requests.onePlace")}
  </p>
{:else}
  <p>
    {analytics.offered
      ? t("privacy.requests.twoPlacesBesidesAnalytics")
      : t("privacy.requests.twoPlaces")}
  </p>
  <ul>
    <li>
      <LinkInMessage message={t("privacy.requests.site", LINK_STAND_INS)}>
        {#snippet lead()}<strong>{t("privacy.requests.siteLead")}</strong
          >{/snippet}
      </LinkInMessage>
    </li>
    <li>
      <LinkInMessage
        message={t("privacy.requests.dataHost", {
          ...LINK_STAND_INS,
          host: isolated(dataHost),
        })}
      >
        {#snippet lead()}<strong>{t("privacy.requests.dataHostLead")}</strong
          >{/snippet}
      </LinkInMessage>
    </li>
  </ul>
{/if}
<p>
  {t("privacy.requests.cookiesAndCadence", {
    live: seconds(POLL_INTERVAL_MS.inLiveWindow),
    otherwise: seconds(POLL_INTERVAL_MS.otherwise),
  })}
</p>
{#if analytics.offered}
  <p>
    {t("privacy.requests.analytics", {
      host: isolated(analyticsHost),
      heading: t("privacy.analytics.heading"),
    })}
  </p>
{/if}
<p>{t("privacy.requests.links")}</p>
<p>{t("privacy.requests.noConvex")}</p>

<h2 id="host">{t("privacy.host.heading")}</h2>
<p>{t("privacy.host.cloudflare")}</p>

<style>
  /* The section's heading takes the focus as a place, not as a control. */
  #analytics:focus {
    outline: none;
  }
</style>
