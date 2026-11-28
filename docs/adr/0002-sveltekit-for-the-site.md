---
status: accepted
---

# SvelteKit for the site

The site is one long-lived 3D canvas with a small amount of surrounding interface, hosted as static files on Cloudflare with Convex behind it. We chose SvelteKit over Next.js and Astro, even though Next.js has the larger contributor pool, because it keeps a single canvas mounted across navigation, works with CesiumJS and with three.js without bundler workarounds, has an official Convex client, and can move from static output to Cloudflare server routes by changing adapters.

## Considered Options

- **Next.js.** Rejected: CesiumJS needs workarounds under its default bundler, and any server route on Cloudflare depends on a beta runtime or a separate adapter.
- **Astro.** Rejected: Convex support is through React islands only, and keeping one canvas alive across pages takes extra care. It suits a content site better than a single-globe app.

## Consequences

- The Svelte 3D ecosystem is smaller than React's, and the Convex sign-in library for Svelte is community-maintained. If accounts become central, re-check that library before building on it.
