<!--
  What the mission page says around a mission that `ShowMission` does not
  carry (mission-notes.ts): the link to the official stream while the
  mission is in its live window, the note that its operator still runs a
  mission we have ended, the note that scheduled timing is in use, the
  note that no trajectories are published yet, the note that the launch
  is over while a payload flies on with no position shown, and what the
  page has to say about the files it holds.

  Each note qualifies what is shown below it, so the notes come first.
  There is usually none, and then nothing is drawn. Each is kept short,
  the stream's to its link alone: on a phone a note makes the sheet
  taller while there is one, and so takes room from the globe.

  A link to another site is one the viewer follows: it opens in a new tab,
  says so, and tells the other site nothing of where the viewer came from
  (rel="noopener noreferrer"; "external" marks it as no page of this
  site). The stream is never embedded.

  The notes about the files held are in a status, which is always present,
  so that one is read out when it appears.
-->
<script lang="ts">
  import { getTranslator, isolated } from "#lib/i18n.js";
  import type { HeldFilesNotice } from "#lib/mission-page/load-mission.js";
  import type { MissionNotes } from "#lib/mission-page/mission-notes.js";

  interface Props {
    notes: MissionNotes;
    /** What to tell the viewer about the files held, if anything. */
    tell: HeldFilesNotice;
    /**
     * Whether the mission's clock and positions are on show. Without them
     * the notes that qualify them are left out.
     */
    withClock: boolean;
  }

  const { notes, tell, withClock }: Props = $props();

  const t = getTranslator();
</script>

{#snippet external(url: string, words: string)}
  <!-- An address from the published files, used only as the flight-model
       library's README permits: as the address of a link. -->
  <a href={url} target="_blank" rel="external noopener noreferrer">
    {t("missionPage.newTab", { link: words })}
  </a>
{/snippet}

<div class="notes">
  {#if notes.officialStream}
    <p class="note pressing">
      {@render external(
        notes.officialStream.url,
        t("missionPage.notes.streamLink", {
          host: isolated(notes.officialStream.host),
        }),
      )}
    </p>
  {/if}
  {#if notes.operatorSite}
    <p class="note">
      {t("missionPage.notes.operator")}
      {@render external(
        notes.operatorSite.url,
        t("missionPage.notes.operatorLink", {
          host: isolated(notes.operatorSite.host),
        }),
      )}
    </p>
  {/if}
  {#if withClock && notes.scheduledTiming}
    <p class="note">{t("missionPage.notes.scheduledTiming")}</p>
  {/if}
  {#if withClock && notes.trajectoriesNotPublished}
    <p class="note">{t("missionPage.notes.trajectoriesNotPublished")}</p>
  {/if}
  {#if withClock && notes.flyingOnNotShown.length > 0}
    <p class="note">
      {t("missionPage.notes.flyingOnNotShown", {
        count: notes.flyingOnNotShown.length,
        payloads: notes.flyingOnNotShown.map(isolated),
      })}
    </p>
  {/if}
  <div role="status">
    {#if tell === "reload" || tell === "status-gone"}
      <p class="note pressing">
        {tell === "reload"
          ? t("missionPage.notes.reload")
          : t("missionPage.notes.statusGone")}
      </p>
      <p class="reload">
        <button
          type="button"
          class="button main"
          onclick={() => {
            location.reload();
          }}
        >
          {t("missionPage.reload")}
        </button>
      </p>
    {:else if tell === "may-be-out-of-date"}
      <p class="note pressing">{t("missionPage.notes.mayBeOutOfDate")}</p>
    {:else if tell === "mission-file-behind"}
      <p class="note pressing">{t("missionPage.notes.missionFileBehind")}</p>
    {/if}
  </div>
</div>

<style>
  p {
    margin: 0;
  }

  /* A note stands apart from the mission by a rule at its start edge. One
     that matters at this moment, such as the stream's link, has a
     rule in the link color and the text's own color; its words say what it is. */
  .note {
    margin-block-end: var(--space-s);
    padding-inline-start: var(--space-xs);
    border-inline-start: 0.1875rem solid var(--color-control-edge);
    color: var(--color-text-muted);
    font-size: var(--text-s);
    line-height: 1.4;
  }

  .pressing {
    border-inline-start-color: var(--color-link);
    color: var(--color-text);
  }

  .reload {
    margin-block-end: var(--space-s);
  }

  @media (forced-colors: active) {
    .note {
      border-inline-start-color: CanvasText;
    }
  }
</style>
