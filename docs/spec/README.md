# Open Launch Tracker spec

Read only the file your task needs.

Vocabulary is in [GLOSSARY.md](../../GLOSSARY.md); use its terms exactly. The reasons behind hard-to-reverse choices are in [docs/adr](../adr). This spec states what to build and does not repeat either.

| File | Read it when your task involves |
|---|---|
| [product.md](product.md) | Scope: which missions and vehicles appear, what is followed, when a mission ends, what the site must say about how a position is known |
| [data-sources.md](data-sources.md) | Fetching from SpaceX, Launch Library 2, CelesTrak, GCAT, JPL Horizons or Space-Track; credits; rate limits |
| [flight-model.md](flight-model.md) | Predicted trajectories, vehicle profiles, event names, launch direction, the acceptance bar |
| [live-mode.md](live-mode.md) | What happens from countdown to mission end: status file, holds, scrubs, failures, stream sync |
| [3d-view.md](3d-view.md) | CesiumJS setup, view centers, replay controls, vehicle models, imagery |
| [site.md](site.md) | Pages, links, translation, accessibility, analytics, privacy, units |
| [operations.md](operations.md) | Architecture, repo layout, checks, environments, deploys, costs, secrets, alerts |
| [milestones.md](milestones.md) | Build order, what "done" means for each milestone and for the MVP, open risks to test first |

The format of the files the site reads, for anyone reading them, is in [docs/published-files.md](../published-files.md).

When a decision here changes, change it in one place: a term in the glossary, a reason in a decision record, a behavior in the spec file that owns it.
