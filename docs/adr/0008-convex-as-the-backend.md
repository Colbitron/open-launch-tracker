---
status: accepted
---

# Convex as the backend

With nobody at a console, one service has to fetch from every source on a schedule, store what it reads, run the flight model, publish the files the site reads, and stay on a free plan. Convex does all of it: scheduled functions run the jobs, its database holds what they read, and its actions run the flight model and publish to R2. Viewers never connect to it ([ADR 0001](0001-viewers-read-published-files-only.md)); it is the back office only. The maintainer chose it over Supabase because it made more sense on pricing and on features for what the project needs, and it leaves a ready place for accounts later without viewers connecting to it.

## Considered Options

- **Supabase, a relational backend on Postgres.** Not chosen: Convex came out ahead on pricing and on features for this project. This is not a decision against a relational database; moving to one stays open if the project's needs change.

## Consequences

- Every job, the store and the publisher are internal Convex functions in `packages/convex`. The flight-model library does not depend on Convex.
- The free plan's limits shape the jobs: they read only rows they can change and write only when a result changed ([operations.md](../spec/operations.md), "Costs").
- The flight model must give the same bytes in Convex's runtime as in Node ([ADR 0007](0007-same-bytes-in-every-runtime.md)).
- Accounts and sign-in, if they come, can live in Convex as long as the anonymous audience stays on published files.
