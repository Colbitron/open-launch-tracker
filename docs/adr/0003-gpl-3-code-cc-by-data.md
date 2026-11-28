---
status: accepted
---

# GPL-3.0-only for code, CC BY 4.0 for the data we produce

The project should stay open while remaining usable by agencies and companies such as NASA and SpaceX. The code is GPL-3.0-only, that is version 3 of the GNU General Public License and not "any later version": anyone may use, modify and run it, and anyone who redistributes it must keep it open under the same license. The data we produce (predicted trajectories, compiled mission records, vehicle profiles) is CC BY 4.0: free to reuse and adapt with credit. Source data from NASA, SpaceX and others stays under its own terms.

## Considered Options

- **MIT or Apache-2.0.** Rejected: they allow closed redistribution.
- **AGPL-3.0.** Rejected: it would also force anyone hosting a modified copy to publish their changes, which the project does not require and which could deter agency or company adoption.
- **MPL-2.0.** Not chosen: weaker than wanted, since only changes to our own files would stay open.
- **GPL-3.0-or-later.** Not chosen: the aim is that agencies and companies know exactly what they are agreeing to, and fixed terms serve that better than accepting in advance whatever a future version says. "Only" can still be widened to "or later", by the copyright holder at any time while there is only one, or with every contributor's agreement once others have contributed, whereas "or later" cannot be narrowed for anything already released.

## Consequences

- Contributions are accepted under GPL-3.0-only, so relicensing later, including moving to a later GPL version, needs every contributor's agreement.
- GPL-3.0-only is compatible with the Apache-2.0 and MIT libraries we expect to use (CesiumJS and the Convex client).

## Note, 2026-11-18: the project's own 3D model files

The model files the project's script makes (`packages/site/static/models/*.glb`) are licensed under CC BY 4.0, like the data, and the script that makes them stays under GPL-3.0-only with the rest of the code. The decision above is unchanged. The site serves the files as its static assets; they are not data published under `data/`, and they are made by the code, so they are named here on their own rather than left to be read into either license. CC BY 4.0 lets anyone reuse a model file with credit, in any project.
