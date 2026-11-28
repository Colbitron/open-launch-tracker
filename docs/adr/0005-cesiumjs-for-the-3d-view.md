---
status: accepted
---

# CesiumJS for the 3D view

Most of what viewers watch is launches from Earth, and CesiumJS already provides the globe, time-tagged animated paths, the clock and timeline, Earth rotation and far-from-origin precision that we would otherwise build ourselves on three.js. The deciding rule was that the engine must let the view be centered on a vehicle, a payload or another body without real difficulty. A test build on CesiumJS 1.147 in November 2026, using real JPL Horizons data and no Cesium service, centered the view on a vehicle, an orbiting payload, the Moon (Artemis I), the Sun-Earth L2 point (Roman) and Mars, so we chose CesiumJS. It runs on self-hosted imagery with no token; the default imagery and search box must be switched off, because they call Cesium's paid service.

## Considered Options

- **three.js with our own solar-system scene.** Not chosen: a much smaller download and no built-in assumption that Earth is the center, but we would build the globe, time handling, interpolation, frame conversion and deep-space precision ourselves. NASA's Eyes on the Solar System shows it can be done. Download size on phones was explicitly ruled out as a deciding factor.

## Consequences

- Trajectories, reference frames and the mission clock live in our own engine-independent code; CesiumJS only draws them. This keeps a later move to three.js possible if deep space becomes the main product.
- Views centered on the Moon, L2 or a planet rely on a small set of our own helpers, one experimental CesiumJS feature (`PathGraphics.relativeTo`) and a loosely documented tracking behavior, so upgrades carry risk. The setup rules and the workarounds found in the test build are kept in `docs/spec/3d-view.md`.
- As built, 2026-11-19: neither the L2 view nor the Moon view uses `PathGraphics.relativeTo` or a tracked entity; both draw their paths with our own line in the rotating frame ([3d-view.md](../spec/3d-view.md), "View centers"). The upgrade risk remains: the Moon view uses `Texture`, `Sampler` and `IauOrientationAxes`, which CesiumJS 1.147 exports but leaves out of its public types, and, since the Moon is drawn as patches (2026-11-19), the undocumented `appearance.uniforms` that `Primitive` reads, which a test holds to the installed CesiumJS.
