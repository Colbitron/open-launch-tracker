---
status: accepted
---

# Viewers read published files only, by polling

The site must stay close to free to run even with a million people watching one launch, so viewers' browsers never connect to the database. Convex fetches, stores and publishes; Cloudflare serves the static site and small published data files from its cache; while a mission is viewed live the browser animates a Predicted trajectory locally against the mission clock and re-reads a small status file every few seconds.

## Considered Options

- **Convex live queries from every browser.** Rejected: Convex's concurrent-connection limits are in the thousands, far below the audience we are designing for.
- **WebSockets through Cloudflare Durable Objects.** Affordable (about $5 for a million-viewer launch on November 2026 list prices) but far more code to build and run, and it would not make the display smoother, because the status file is small and the browser animates everything else itself. Revisit if we are ever permitted to stream measured telemetry every second.

## Consequences

- Convex is free to hold accounts and other signed-in features later, as long as the anonymous audience stays on published files.
- A status file that changes every few seconds needs a short cache lifetime at Cloudflare's edge; whether the free plan honors that is unverified and must be tested before launch.
