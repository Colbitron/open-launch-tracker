import { afterEach, expect, test, vi } from "vitest";
import {
  createTimelineScaleChoice,
  rememberedTimelineScaleKind,
} from "#lib/replay/timeline-scale-choice.svelte.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The read in createTimelineScaleChoice is in an effect, which this test
// set-up does not run outside a mounted component; what it reads with is
// tested here, and the choice itself where storage refuses a write.
test("the choice of scale survives storage that holds no scale or throws", () => {
  vi.stubGlobal("localStorage", { getItem: () => "to-scale" });
  expect(rememberedTimelineScaleKind()).toBe("to-scale");
  // A scale since removed, or anything else.
  vi.stubGlobal("localStorage", { getItem: () => "cube-root" });
  expect(rememberedTimelineScaleKind()).toBeUndefined();
  // Storage refused, on read and on write.
  const refuse = () => {
    throw new DOMException("refused", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  expect(rememberedTimelineScaleKind()).toBeUndefined();
  const choice = createTimelineScaleChoice();
  expect(choice.kind).toBe("compressed");
  choice.choose("even-gaps");
  expect(choice.kind).toBe("even-gaps");
});
