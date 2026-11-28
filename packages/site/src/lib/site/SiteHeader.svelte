<!--
  The site name's box: the skip link, hidden until it has the keyboard's
  focus, then the site name, which leads to the home page, with the
  settings' button beside it. The same box in the same place on a globe
  page and on a text page, so that it does not move when a visitor goes
  from one to the other: each layout places it, and this is what is in it.
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { getTranslator } from "#lib/i18n.js";
  import Settings from "#lib/Settings.svelte";

  interface Props {
    /** Whether the settings offer what only the 3D view shows. */
    viewOffered: boolean;
    /** How tall the site name is, in CSS pixels, for a layout that needs it. */
    nameBlockSize?: number;
  }

  let { viewOffered, nameBlockSize = $bindable(0) }: Props = $props();

  const t = getTranslator();
</script>

<header class="surface">
  <a class="skip-link" href="#main">{t("layout.skipToContent")}</a>
  <!-- The settings stand beside the name, in its box and as tall as it, so
       the box is the height the name alone gave it. -->
  <div class="site-row">
    <a
      class="site-name"
      href={resolve("/(globe)")}
      bind:offsetHeight={nameBlockSize}>{t("site.name")}</a
    >
    <Settings {viewOffered} />
  </div>
</header>

<style>
  header {
    margin: var(--space-s);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    /* Over the globe only the box takes the pointer; around it the pointer
       reaches the globe (src/routes/(globe)/+layout.svelte). */
    pointer-events: auto;
  }

  .site-row {
    display: flex;
    align-items: stretch;
  }

  .site-name {
    display: block;
    padding: var(--space-xs) var(--space-s);
    border-radius: var(--radius);
    color: var(--color-text);
    font-weight: 600;
    text-decoration: none;
  }

  .site-name:hover {
    text-decoration: underline;
  }

  /* The focus ring is drawn inside the surface, so that it never lies on
     the globe. */
  .site-name:focus-visible {
    outline-offset: -0.25rem;
  }

  /* Hidden until it receives keyboard focus, then shown above the site
     name, in the same surface and the same flow, so that neither covers
     the other whatever the width or the text size. */
  .skip-link {
    display: block;
    padding: var(--space-xs) var(--space-s);
    border-radius: var(--radius);
  }

  .skip-link:focus-visible {
    outline-offset: -0.25rem;
  }

  .skip-link:not(:focus) {
    position: absolute;
    clip-path: inset(50%);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    white-space: nowrap;
  }

  @media (min-width: 80rem) {
    header {
      margin: 0;
    }
  }
</style>
