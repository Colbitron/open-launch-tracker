<!--
  A page's title and description, written both for the browser and for
  where a link to the page is shared. Open Graph's og:title is the page's
  title and its og:description the page's description, always, so that a
  shared link reads as the page does. Every page names its own with this;
  the rest of the Open Graph tags, the preview image among them, are the
  same on every page and are in the root layout (src/routes/+layout.svelte).

  A shared link's preview is made from the prerendered page, before any
  script runs, so a mission page's preview has the mission page's general
  title: which mission it shows is in its address, read only in the browser.
-->
<script lang="ts">
  const { title, description }: { title: string; description: string } =
    $props();
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
</svelte:head>
