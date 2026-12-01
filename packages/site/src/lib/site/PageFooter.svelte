<!--
  The footer of a page with no globe, such as Missions, About or the FAQ: across the
  page under a hairline, as wide as the header, it holds what every footer
  holds (StandingLine.svelte): the notice that the project is not
  affiliated with the organizations whose missions it shows, and the links
  to the text pages. A globe page has its own footer's box over the globe.
-->
<script lang="ts">
  import StandingLine from "#lib/site/StandingLine.svelte";
</script>

<footer>
  <div class="bar">
    <StandingLine />
  </div>
</footer>

<style>
  footer {
    border-block-start: 1px solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .bar {
    box-sizing: border-box;
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding: var(--space-l) var(--page-gutter);
  }
</style>
