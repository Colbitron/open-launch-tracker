# Vehicle models

The files in `static/models/` are the 3D models the globe draws vehicles with:

| File | Draws |
|---|---|
| `super-heavy.glb`, `starship.glb` | Super Heavy and Starship, Block 3, as flown on Starship Flight 15 |
| `falcon-9-booster.glb` | Falcon 9's first stage with its interstage; also Falcon Heavy's center core |
| `falcon-9-second-stage.glb` | Falcon 9's and Falcon Heavy's second stage, with its fairing in a node hidden from fairing separation on |
| `falcon-heavy-side-booster.glb` | A Falcon Heavy side booster: Falcon 9's stage with a nose cone |
| `dragon.glb` | Crew and Cargo Dragon alike, the capsule on its trunk |
| `sls-solid-rocket-booster.glb`, `sls-core-stage.glb`, `sls-icps.glb` | SLS Block 1, as flown on Artemis I and II; the core stage and ICPS each carry their adapter |
| `orion-launch.glb`, `orion-stowed.glb`, `orion.glb`, `orion-crew-module.glb` | Orion at launch, with its wings stowed, in flight, and the crew module alone, switched at the missions' events |
| `roman.glb` | The Nancy Grace Roman Space Telescope, deployed |
| `droneship.glb` | The deck a Falcon booster lands on at sea, drawn under a booster from a minute before it lands there; not a vehicle |

- **Made for this project, by a script.** `vehicle-model-files.ts` shapes each model from the dimensions in `src/lib/3d-view/vehicle-dimensions.ts`. Nothing was downloaded, traced or converted from anyone else's model, drawing or image.
- **Sources.** Each dimension that makes a model the vehicle's (lengths, widths, numbers of engines, fins and legs) has its source beside it in `vehicle-dimensions.ts`, with the source's words: Wikipedia, SpaceX's Falcon User's Guide, and NASA's pages and press kits. Everything else is judged by eye, sourced nowhere, and marked as a placeholder there.
- **Simplified.** Falcon 9's grid fins are drawn open and its legs folded at every moment. Every Falcon second stage is drawn with the standard fairing where its mission has a fairing separation. The site draws the second stage 2% narrower than its file, so its skin does not flicker against the booster's when they lie along one line.
- **No marks.** No logo, lettering, insignia, marking or texture ([site.md](../../docs/spec/site.md), "Names and marks"). Simple shapes of a few hundred triangles each.
- **License.** The model files are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the project's data: reuse one with credit to Open Launch Tracker. The script that makes them is code, under GPL-3.0-only ([ADR 0003](../../docs/adr/0003-gpl-3-code-cc-by-data.md)).

## Making the files

From the repository root:

```sh
pnpm --filter @open-launch-tracker/site models
```

The files are committed. `vehicle-model-files.test.ts`, which `pnpm check` runs, fails if a committed file is not byte for byte what the script makes, if a `.glb` in `static/models/` is one the script does not make, if a model is not as long and wide as its source says, or if a triangle faces against its normals. So a model is never changed by hand: change the dimensions or the script, make the files again, and commit both. The script uses only arithmetic every JavaScript runtime does alike, so it makes the same bytes on any machine.

## The format

Each file is binary glTF 2.0: one mesh of one primitive per node, with a position, normal and color per vertex, 16-bit indices, one plain material and no image. Positions are in meters. The long axis is +Y, from the rims of the engines' nozzles at y = 0 to the nose; the ship's heat shield and Roman's solar array face +Z. The droneship lies flat, its deck the X-Z plane at y = 0 with its bow along +Z. `src/lib/3d-view/vehicle-models.ts` relies on these.
