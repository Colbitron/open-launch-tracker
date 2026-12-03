<!--
  Credits: every source of the site's data, imagery and code, each with the
  credit it asks for where it asks for one (docs/spec/site.md, "Pages";
  docs/spec/data-sources.md, "Rules for every source").

  Sections, each a ledger of entries (a name, then what the page says of
  it): Data, the sources used today; Data to come, kept apart from them;
  Imagery; 3D models, one paragraph, since every model is the project's
  own; Software, the heading typeface among it. A paragraph about a whole
  section follows its ledger.

  In an entry the words a source asks to be credited with, or a notice its
  license asks to be kept, are set apart as a quotation (.asked), so that
  they can be checked letter for letter and a translator leaves them
  alone. A link stays where the credit puts it, in its sentence; only a
  bare site address after a source's name is a line of its own at the
  entry's end (.where).

  What the sources' own terms ask, and what was left out until it is
  checked, was worked out on 2026-11-20 and 2026-11-21, in notes kept
  outside this repository.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { asset } from "$app/paths";
  import { CESIUM_RELEASE } from "#lib/3d-view/cesium-version.js";
  import { getTranslator, isolated } from "#lib/i18n.js";
  import { FDLIBM_NOTICES } from "#lib/site/fdlibm-notices.js";
  import { LINK_STAND_INS } from "#lib/site/link-in-message.js";
  import LinkInMessage from "#lib/site/LinkInMessage.svelte";

  const t = getTranslator();
</script>

<svelte:head>
  <title>{t("credits.title")}</title>
  <meta name="description" content={t("credits.description")} />
</svelte:head>

{#snippet entry(name: string, body: Snippet)}
  <div class="entry">
    <dt>{name}</dt>
    <dd>{@render body()}</dd>
  </div>
{/snippet}

<h1>{t("credits.heading")}</h1>
<p class="lede">{t("credits.lede")}</p>
<p>{t("credits.intro")}</p>

<h2 id="data">{t("credits.data.heading")}</h2>
<dl class="ledger">
  {#snippet spacex()}
    <p>{t("credits.data.spacex.text")}</p>
  {/snippet}
  {@render entry(t("credits.data.spacex.name"), spacex)}

  {#snippet launchLibrary2()}
    <p>{t("credits.data.launchLibrary2.text")}</p>
    <p class="where">
      <a href="https://thespacedevs.com/">thespacedevs.com</a>
    </p>
  {/snippet}
  {@render entry(t("credits.data.launchLibrary2.name"), launchLibrary2)}

  {#snippet celestrak()}
    <p>{t("credits.data.celestrak.text")}</p>
    <p class="where"><a href="https://celestrak.org/">celestrak.org</a></p>
  {/snippet}
  {@render entry(t("credits.data.celestrak.name"), celestrak)}

  {#snippet horizons()}
    <p>
      <LinkInMessage message={t("credits.data.horizons.text", LINK_STAND_INS)}>
        {#snippet link()}<a href="https://ssd.jpl.nasa.gov/horizons/"
            >ssd.jpl.nasa.gov/horizons</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.data.horizons.name"), horizons)}

  {#snippet orionAsFlown()}
    <p>{t("credits.data.orionAsFlown.text")}</p>
  {/snippet}
  {@render entry(t("credits.data.orionAsFlown.name"), orionAsFlown)}

  {#snippet openStreetMap()}
    <p>{t("credits.data.openStreetMap.text")}</p>
    <p class="asked">
      <LinkInMessage
        message={t("credits.data.openStreetMap.asked", LINK_STAND_INS)}
      >
        {#snippet link()}<a href="https://www.openstreetmap.org/copyright"
            >{t("credits.data.openStreetMap.link")}</a
          >{/snippet}
        {#snippet secondLink()}<a
            href="https://opendatacommons.org/licenses/odbl/"
            >{t("credits.data.openStreetMap.secondLink")}</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.data.openStreetMap.name"), openStreetMap)}

  {#snippet wikimedia()}
    <p>
      <LinkInMessage message={t("credits.data.wikimedia.text", LINK_STAND_INS)}>
        {#snippet link()}<a
            href="https://creativecommons.org/licenses/by-sa/4.0/"
            >{t("credits.data.wikimedia.link")}</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.data.wikimedia.name"), wikimedia)}

  {#snippet publicRecords()}
    <p>{t("credits.data.publicRecords.text")}</p>
  {/snippet}
  {@render entry(t("credits.data.publicRecords.name"), publicRecords)}
</dl>

<h2 id="data-to-come">{t("credits.dataToCome.heading")}</h2>
<dl class="ledger">
  {#snippet gcat()}
    <p>{t("credits.dataToCome.gcat.text")}</p>
    <p class="asked">
      <LinkInMessage
        message={t("credits.dataToCome.gcat.asked", LINK_STAND_INS)}
      >
        {#snippet link()}<a href="https://planet4589.org/space/gcat/"
            >planet4589.org/space/gcat</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.dataToCome.gcat.name"), gcat)}

  {#snippet spaceTrack()}
    <p>{t("credits.dataToCome.spaceTrack.text")}</p>
  {/snippet}
  {@render entry(t("credits.dataToCome.spaceTrack.name"), spaceTrack)}
</dl>

<h2 id="imagery">{t("credits.imagery.heading")}</h2>
<dl class="ledger">
  {#snippet earthDay()}
    <p>{t("credits.imagery.earthDay.text")}</p>
    <p class="asked">{t("credits.imagery.earthDay.asked")}</p>
  {/snippet}
  {@render entry(t("credits.imagery.earthDay.name"), earthDay)}

  {#snippet earthNight()}
    <p>{t("credits.imagery.earthNight.text")}</p>
    <p class="asked">{t("credits.imagery.earthNight.asked")}</p>
  {/snippet}
  {@render entry(t("credits.imagery.earthNight.name"), earthNight)}

  {#snippet moon()}
    <p>{t("credits.imagery.moon.text")}</p>
    <p class="asked">{t("credits.imagery.moon.asked")}</p>
  {/snippet}
  {@render entry(t("credits.imagery.moon.name"), moon)}

  {#snippet sky()}
    <p>{t("credits.imagery.sky.text")}</p>
    <p class="asked">{t("credits.imagery.sky.asked")}</p>
    <p class="where">
      <a href="https://svs.gsfc.nasa.gov/3572/">svs.gsfc.nasa.gov/3572</a>
    </p>
  {/snippet}
  {@render entry(t("credits.imagery.sky.name"), sky)}
</dl>
<p>
  <LinkInMessage message={t("credits.imagery.nasaGuidelines", LINK_STAND_INS)}>
    {#snippet link()}<a
        href="https://www.nasa.gov/nasa-brand-center/images-and-media/"
        >{t("credits.imagery.nasaGuidelinesLink")}</a
      >{/snippet}
  </LinkInMessage>
</p>

<h2 id="models">{t("credits.models.heading")}</h2>
<p>{t("credits.models.text")}</p>

<h2 id="software">{t("credits.software.heading")}</h2>
<dl class="ledger">
  {#snippet cesium()}
    <p>
      {t("credits.software.cesium.text", { version: isolated(CESIUM_RELEASE) })}
    </p>
    <p class="asked">
      <LinkInMessage
        message={t("credits.software.cesium.asked", LINK_STAND_INS)}
      >
        {#snippet link()}<a href="https://www.apache.org/licenses/LICENSE-2.0"
            >{t("credits.software.cesium.link")}</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.software.cesium.name"), cesium)}

  {#snippet fdlibm()}
    <p>{t("credits.software.fdlibm.text")}</p>
    {#each FDLIBM_NOTICES as notice (notice)}
      <p class="asked" lang="en" dir="ltr">{notice}</p>
    {/each}
  {/snippet}
  {@render entry(t("credits.software.fdlibm.name"), fdlibm)}

  {#snippet archivo()}
    <p>{t("credits.software.archivo.text")}</p>
    <p class="asked">
      <LinkInMessage
        message={t("credits.software.archivo.asked", LINK_STAND_INS)}
      >
        {#snippet link()}<a href="https://github.com/Omnibus-Type/Archivo"
            >https://github.com/Omnibus-Type/Archivo</a
          >{/snippet}
        <!-- The license's full text, served beside the font, as the
             license asks of every copy given out. -->
        {#snippet secondLink()}<a href={asset("fonts/archivo/OFL.txt")}
            >{t("credits.software.archivo.secondLink")}</a
          >{/snippet}
      </LinkInMessage>
    </p>
  {/snippet}
  {@render entry(t("credits.software.archivo.name"), archivo)}
</dl>
<p>{t("credits.software.otherCode")}</p>
