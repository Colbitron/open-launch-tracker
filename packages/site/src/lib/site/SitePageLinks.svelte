<!--
  The text pages as a list of links (src/lib/site/site-pages.ts), the page
  on show marked as the current page. Whoever renders it puts it in a
  `nav` of its own name: the footer's row, and the list of pages beside a
  text page. They look alike because both are quiet links (`.site-links`,
  in app.css).
-->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { getTranslator } from "#lib/i18n.js";
  import { SITE_PAGES } from "#lib/site/site-pages.js";

  const t = getTranslator();
</script>

<ul>
  {#each SITE_PAGES as sitePage (sitePage.path)}
    <li>
      <!-- While a page is prerendered resolve() gives an address relative
           to it, so the page on show is told by its own address. -->
      <a
        href={resolve(sitePage.path)}
        aria-current={page.url.pathname === `/${sitePage.path}`
          ? "page"
          : undefined}>{t(sitePage.name)}</a
      >
    </li>
  {/each}
</ul>
