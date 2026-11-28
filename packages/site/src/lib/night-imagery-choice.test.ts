import { afterEach, expect, test, vi } from "vitest";
import {
  createNightImageryChoice,
  rememberedNightImagery,
} from "#lib/night-imagery-choice.svelte.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The read in createNightImageryChoice is in an effect, which this test
// set-up does not run outside a mounted component; what it reads with is
// tested here, and the choice itself where storage refuses a write.
test("the night imagery is on unless the viewer switched it off, whatever storage does", () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  expect(rememberedNightImagery()).toBeUndefined();
  vi.stubGlobal("localStorage", { getItem: () => "off" });
  expect(rememberedNightImagery()).toBe(false);
  vi.stubGlobal("localStorage", { getItem: () => "on" });
  expect(rememberedNightImagery()).toBe(true);
  // Anything else, as a later version's value would be.
  vi.stubGlobal("localStorage", { getItem: () => "dim" });
  expect(rememberedNightImagery()).toBeUndefined();
  // Storage refused, on read and on write: the default, and a choice that
  // lasts while the page does.
  const refuse = () => {
    throw new DOMException("refused", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  expect(rememberedNightImagery()).toBeUndefined();
  const choice = createNightImageryChoice();
  expect(choice.on).toBe(true);
  choice.choose(false);
  expect(choice.on).toBe(false);
});
