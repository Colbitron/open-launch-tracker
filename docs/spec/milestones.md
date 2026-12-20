# Milestones

Build in this order. Each milestone is done when its condition holds. Each names the spec files its work needs.

| # | Milestone | Done when | Read |
|---|---|---|---|
| 1 | Foundations | The repository exists with the four parts listed in operations.md, and one local command runs type-checking, linting and tests and passes | [operations.md](operations.md) |
| 2 | Flight model | A replay of Starship Flight 15 plays on the globe, its trajectories pass the acceptance bar, and the maintainer has judged it believable against the webcast | [flight-model.md](flight-model.md), [3d-view.md](3d-view.md), [site.md](site.md) |
| 3 | Data pipeline | SpaceX files and orbit data flow into Convex and out to published files on staging, with source failures alerting the maintainer | [data-sources.md](data-sources.md), [operations.md](operations.md), [flight-model.md](flight-model.md) |
| 4 | Live mode | A real Falcon 9 mission has run live on staging from countdown until it Ended, with nobody intervening | [live-mode.md](live-mode.md), [product.md](product.md), [data-sources.md](data-sources.md), [operations.md](operations.md), [site.md](site.md) |
| 5 | History | Every SpaceX mission from 2025-07-18 is available as a replay, with the note that it has not been reviewed, except Transporter-15, Transporter-16 and Transporter-17, held back for faults in SpaceX's own timelines and named as exceptions to "every mission". A replay of a past mission shows the mission's events, and each Falcon 9's and Starship's climb as far as staging on an estimated heading, marked approximate: this reuses milestone 4's rule for an ascent drawn only to staging and adds nothing recurring to the budget, and whole trajectories come later as upgrades | [data-sources.md](data-sources.md), [flight-model.md](flight-model.md), [product.md](product.md), [site.md](site.md) |
| 6 | Artemis | Artemis I and Artemis II replay with the view centered on the Moon, and SLS's vehicles and Orion are drawn with 3D models | [3d-view.md](3d-view.md), [data-sources.md](data-sources.md), [flight-model.md](flight-model.md) |
| 7 | Roman | Roman can be viewed live with the view centered on L2, its launch replays, and the Roman Space Telescope is drawn with a 3D model | [3d-view.md](3d-view.md), [data-sources.md](data-sources.md), [flight-model.md](flight-model.md), [product.md](product.md), [live-mode.md](live-mode.md) |
| 8 | SpaceX vehicle models | Every Falcon 9 and Falcon Heavy booster and second stage, every Super Heavy, every Starship ship and every Dragon capsule is drawn with a 3D model that meets "Vehicles and imagery" in 3d-view.md, on every mission in product.md that flies on a SpaceX rocket, Roman's Falcon Heavy launch included. A payload batch is not a vehicle and is not drawn with a model. The viewer's settings have the "Markers" and "3D models" switches, both on by default and each on its own, with the marker standing beside the model when both are on and markers still drawn when both are off, and the size slider; a model is drawn larger than life at every zoom, placed on its position and pointed as that section says. The slider sets how long each rocket's whole stack at launch is drawn, every vehicle of the rocket to that one scale, with no floor under which a model gives way to its marker. Super Heavy's coast is drawn nose first up to the top of its arc and tail first coming down; a Falcon booster is drawn tail first for its whole coast. The rest (the turns and their lengths, Falcon 9's and Falcon Heavy's vehicles side by side once apart, a second stage with no trajectory drawn on its carrier, droneships, the light on the models, Dragon's model and names, markers beside models, the license of the project's own models and the Block 3 models for every Starship) is in 3d-view.md, "Vehicles and imagery". Followed payloads other than Dragon, Orion and Roman, and Dragon after its separation, get models with the later flight-model upgrade that gives payloads positions, outside this milestone. The FAQ page belongs to milestone 9; this milestone writes only its entry on how a model's orientation is worked out ([site.md](site.md), "Pages", under the FAQ) | [3d-view.md](3d-view.md), [site.md](site.md), [product.md](product.md) |
| 9 | Public release | The site is on production at its domain and the credits, privacy, about and status pages and the FAQ are complete ([site.md](site.md), "Pages"). Making the repository public is this milestone's final step | [site.md](site.md), [operations.md](operations.md), [live-mode.md](live-mode.md), [data-sources.md](data-sources.md) |

The MVP is done when all nine are done.

Milestones 1 to 8 are done. For milestone 9, production is at `www.openlaunchtracker.org` and the repository is public.

"Vehicles and imagery" in [3d-view.md](3d-view.md) requires every third-party model, NASA's included, to be credited on the credits page, which milestone 9 requires complete. So a milestone that brings in a third-party model starts the credits page then. Until the page exists, each model's credit is recorded in a note beside the model's files, as the notes beside the imagery tiles do.

Site work in [site.md](site.md) (translation, accessibility, the text view, units) is built into each milestone's pages as they are made, not saved for the end.

## Risks to test early

| Risk | Test | When |
|---|---|---|
| How SpaceX's countdown file behaves through a hold and a scrub is unobserved | Record the file across real launches; a liftoff has been recorded ([live-mode.md](live-mode.md)) | Before the detection rules are rewritten |
| SpaceX's files are undocumented and may change | Shape checks and alerts on every fetch; typical timing from vehicle profiles as the fallback | Milestone 3 |

## After the MVP

- Ask SpaceX for permission to read its webcast, which would bring Reconstructed positions.
- Add other launch providers. Most publish event times only, so each needs a vehicle profile.
- Consider WebSockets if measured telemetry ever needs to reach browsers every second.
