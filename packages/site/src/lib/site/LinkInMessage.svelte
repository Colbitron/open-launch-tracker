<!--
  A sentence with links inside it, one or two, or with words it opens with
  in bold, or both (src/lib/site/link-in-message.ts). The caller looks the
  message up with LINK_STAND_INS and renders each part itself, so that a
  link within the site goes through resolve(). The message must hold each
  part given, exactly once, and no other.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { linkParts, type LinkName } from "#lib/site/link-in-message.js";

  interface Props {
    /** The message, looked up with LINK_STAND_INS. */
    message: string;
    /** The link, in place of `{{link}}`, where there is one. */
    link?: Snippet;
    /** The second link, in place of `{{secondLink}}`, where there is one. */
    secondLink?: Snippet;
    /** The words the message opens with, in place of `{{lead}}`, where there are some. */
    lead?: Snippet;
  }

  const { message, link, secondLink, lead }: Props = $props();

  const snippets = $derived({ link, secondLink, lead });
  const parts = $derived(
    linkParts(
      message,
      (Object.keys(snippets) as LinkName[]).filter(
        (name) => snippets[name] !== undefined,
      ),
    ),
  );
</script>

{#each parts as part, index (index)}{#if "text" in part}{part.text}{:else}{@render snippets[
      part.link
    ]?.()}{/if}{/each}
