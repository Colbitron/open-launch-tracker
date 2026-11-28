// Where a marker stands beside its vehicle's model: within 20 pixels
// (26 where approximate; 26.5 and 33 in a preview, so
// that its brackets clear the model), still off a short model as it
// turns, square to a long one, held on its side, and eased only where a
// model arrives under a marker already on show.
import { describe, expect, test } from "vitest";
import {
  besideStep,
  newBesideState,
  takeSideAfresh,
} from "#lib/3d-view/marker-beside.js";
import type { BesideFrame } from "#lib/3d-view/marker-beside.js";

/** A model lying at an angle on the canvas, about the position (0, 0). */
const model = (lengthPx: number, degrees: number, radiusPx = 3) => {
  const half = {
    x: (Math.cos((degrees * Math.PI) / 180) * lengthPx) / 2,
    y: (-Math.sin((degrees * Math.PI) / 180) * lengthPx) / 2,
  };
  return { from: { x: -half.x, y: -half.y }, to: half, radiusPx };
};

const frame = (over: Partial<BesideFrame> = {}): BesideFrame => ({
  onShow: true,
  model: model(10, 90),
  approximate: false,
  bracketed: false,
  above: true,
  nearestRisePx: undefined,
  nowMs: 0,
  frameMs: 16,
  reducedMotion: false,
  ...over,
});

const reach = ({ x, y }: { x: number; y: number }) => Math.hypot(x, y);

describe("a marker beside its model", () => {
  test("stands 20 px from the position, 25.75 where approximate, 26.5 and 33 in a preview, and back on top past 25 px wide", () => {
    const state = newBesideState();
    expect(reach(besideStep(state, frame()).drawn)).toBeCloseTo(20);
    expect(
      reach(besideStep(newBesideState(), frame({ approximate: true })).drawn),
    ).toBeCloseTo(25.75);
    expect(
      reach(
        besideStep(
          newBesideState(),
          frame({ bracketed: true, approximate: true }),
        ).drawn,
      ),
    ).toBeCloseTo(33);
    // A preview's marker stands further out, so its brackets clear the model.
    expect(
      reach(besideStep(newBesideState(), frame({ bracketed: true })).drawn),
    ).toBeCloseTo(26.5);
    // Wider than 25 px it goes back on the position, easing; it stands
    // beside again only under 22 px.
    expect(besideStep(state, frame({ model: model(60, 90, 13) })).beside).toBe(
      false,
    );
    expect(besideStep(state, frame({ model: model(60, 90, 12) })).beside).toBe(
      false,
    );
    expect(besideStep(state, frame({ model: model(60, 90, 10) })).beside).toBe(
      true,
    );
  });

  test("off a short model steps up and to the right, and holds still as the model turns", () => {
    const state = newBesideState();
    const places = [0, 45, 90, 135, 180, 270].map(
      (degrees, n) =>
        besideStep(state, frame({ model: model(12, degrees), nowMs: n * 16 }))
          .drawn,
    );
    for (const place of places) {
      expect(place.x).toBeCloseTo(20 / Math.SQRT2);
      expect(place.y).toBeCloseTo(-20 / Math.SQRT2);
    }
  });

  test("off a long model steps square to it, and keeps its side for a second", () => {
    const state = newBesideState();
    // Upright: square is to the right, nearer up-right than left is.
    const upright = besideStep(state, frame({ model: model(60, 90) }));
    expect(upright.anchor.x).toBeCloseTo(20);
    expect(upright.anchor.y).toBeCloseTo(0);
    // Its text's neighbor moves above it: it changes to down, and holds.
    besideStep(
      state,
      frame({ model: model(60, 90), above: false, nowMs: 100 }),
    );
    expect(state.up).toBe(false);
    // Turned over, the left would now be nearer, but the hold keeps it right.
    const held = besideStep(
      state,
      frame({ model: model(60, 270), above: false, nowMs: 600 }),
    );
    expect(held.anchor.x).toBeCloseTo(-20);
    // A frame is owed as the hold ends, so the change waits for no other.
    expect(held.wakeAtMs).toBe(1100);
    const changed = besideStep(
      state,
      frame({ model: model(60, 270), above: false, nowMs: 1200 }),
    );
    expect(changed.anchor.x).toBeCloseTo(20);
    expect(changed.wakeAtMs).toBeUndefined();
    // Off a level model, a change of up takes the marker across it in the
    // same frame: one change of side, not two a second apart.
    const level = newBesideState();
    besideStep(level, frame({ model: model(60, 0) }));
    expect(level.sense).toBeDefined();
    const below = besideStep(
      level,
      frame({ model: model(60, 0), above: false, nowMs: 100 }),
    );
    expect(below.anchor.y).toBeCloseTo(20);
  });

  test("taking its side afresh at a split, slides to the new side instead of jumping", () => {
    // Beside a level model, below it; at the split its vehicles' marker
    // leans the other way and takes the side above.
    const state = newBesideState();
    const level = model(60, 0);
    const before = besideStep(state, frame({ model: level, above: false }));
    expect(before.drawn.y).toBeCloseTo(20);
    takeSideAfresh(state);
    const next = besideStep(
      state,
      frame({ model: level, above: true, nowMs: 16, frameMs: 16 }),
    );
    expect(next.anchor.y).toBeCloseTo(-20);
    // 40 px per 300 ms: 2.1 px in a 16 ms frame, not the 40 across.
    expect(before.drawn.y - next.drawn.y).toBeCloseTo((40 * 16) / 300);
    expect(next.moving).toBe(true);
  });

  test("starts beside when it comes on show, and eases out when a model arrives", () => {
    const appearing = besideStep(newBesideState(), frame());
    expect(appearing.drawn).toEqual(appearing.anchor);
    const state = newBesideState();
    besideStep(state, frame({ model: undefined }));
    const easing = besideStep(state, frame({ frameMs: 150 }));
    // A frame counts for 100 ms at most: a third of the way, smoothstepped.
    expect(reach(easing.drawn)).toBeCloseTo(20 * (7 / 27), 1);
    expect(easing.moving).toBe(true);
  });

  test("has a 5 px tick beside a thin model, fading out by 6.5 px half width", () => {
    const thin = besideStep(
      newBesideState(),
      frame({ model: model(30, 90, 4) }),
    );
    expect(thin.tick?.lengthPx).toBeCloseTo(5);
    expect(thin.tick?.opacity).toBe(1);
    const fading = besideStep(
      newBesideState(),
      frame({ model: model(30, 90, 5.75) }),
    );
    expect(fading.tick?.opacity).toBeCloseTo(0.5);
    expect(
      besideStep(newBesideState(), frame({ model: model(30, 90, 6.5) })).tick,
    ).toBeUndefined();
  });
});
