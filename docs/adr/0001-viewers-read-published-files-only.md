---
status: accepted
---

# Viewers read published files only, by polling

The site must stay close to free to run even with a million people watching one launch, so viewers' browsers never connect to the database. Convex fetches, stores and publishes; Cloudflare serves the static site and small published data files from its cache; while a mission is viewed live the browser animates a Predicted trajectory locally against the mission clock and re-reads a small status file every few seconds.

The data files are written to an R2 bucket and served from the bucket's own custom domain through Cloudflare's cache. Cloudflare's edge keeps a separate cached copy for each `Origin` a request sends, so after each write of a short-lived file the publisher purges the copy for every site that reads the files (`SITE_ORIGINS`) as well as the copy with no `Origin`.

## Considered Options

- **Convex live queries from every browser.** Rejected: Convex's concurrent-connection limits are in the thousands, far below the audience we are designing for.
- **WebSockets through Cloudflare Durable Objects.** Affordable (about $5 for a million-viewer launch on November 2026 list prices) but far more code to build and run, and it would not make the display smoother, because the status file is small and the browser animates everything else itself. Revisit if we are ever permitted to stream measured telemetry every second.
- **Serving the data from the site's own origin.** A same-origin read sends no `Origin`, so one purge of the address would clear the one copy. Not chosen: it would move the data host, changing the bucket's custom domain, its CORS policy, the cache rule and the site's hosting, which is deployed apart from the data, where naming the sites in the purge changes only the publisher.

## Consequences

- Convex is free to hold accounts and other signed-in features later, as long as the anonymous audience stays on published files.
- A site that reads the files from an origin missing from `SITE_ORIGINS` gets a new status file only as its cache lifetime runs out, not at its next read after a write.
