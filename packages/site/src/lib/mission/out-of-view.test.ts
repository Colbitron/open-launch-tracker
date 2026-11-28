import { describe, expect, it } from "vitest";
import {
  NONE_OUT_OF_VIEW,
  OUT_OF_VIEW_HOLDS_MS,
  OUT_OF_VIEW_SAID_AGAIN_MS,
  outOfViewNext,
} from "#lib/mission/out-of-view.js";

describe("which vehicles the notice names as out of view", () => {
  it("names a vehicle once it has been out of view for the hold, and announces it once", () => {
    const first = outOfViewNext(NONE_OUT_OF_VIEW, ["ship"], 5000);
    expect(first.next.named).toEqual([]);
    expect(first.said).toBeUndefined();
    expect(first.waitMs).toBe(OUT_OF_VIEW_HOLDS_MS);

    const held = outOfViewNext(
      first.next,
      ["ship"],
      5000 + OUT_OF_VIEW_HOLDS_MS,
    );
    expect(held.next.named).toEqual(["ship"]);
    expect(held.said).toEqual({ vehicles: ["ship"], target: "ship" });
    expect(held.waitMs).toBeUndefined();

    const later = outOfViewNext(held.next, ["ship"], 60_000);
    expect(later.next.named).toEqual(["ship"]);
    expect(later.said).toBeUndefined();
  });

  it("stops naming a vehicle at once when it is back in view, and holds again the next time", () => {
    const out = outOfViewNext(NONE_OUT_OF_VIEW, ["ship"], 0);
    const named = outOfViewNext(out.next, ["ship"], 2000);
    const back = outOfViewNext(named.next, [], 2100);
    expect(back.next.named).toEqual([]);

    const again = outOfViewNext(back.next, ["ship"], 2200);
    expect(again.next.named).toEqual([]);
    const namedAgain = outOfViewNext(again.next, ["ship"], 3200);
    expect(namedAgain.next.named).toEqual(["ship"]);
  });

  it("never names a vehicle that came back before the hold was up", () => {
    const out = outOfViewNext(NONE_OUT_OF_VIEW, ["ship"], 0);
    const back = outOfViewNext(out.next, [], 600);
    const again = outOfViewNext(back.next, ["ship"], 900);
    expect(again.next.named).toEqual([]);
    expect(again.waitMs).toBe(OUT_OF_VIEW_HOLDS_MS);
  });

  it("adds a second vehicle to the notice, and announces only that one", () => {
    const one = outOfViewNext(NONE_OUT_OF_VIEW, ["ship"], 0);
    const two = outOfViewNext(one.next, ["ship", "booster"], 800);
    const shipNamed = outOfViewNext(two.next, ["ship", "booster"], 1000);
    expect(shipNamed.said).toEqual({ vehicles: ["ship"], target: "ship" });
    expect(shipNamed.waitMs).toBe(800);

    const both = outOfViewNext(shipNamed.next, ["ship", "booster"], 1800);
    expect(both.next.named).toEqual(["ship", "booster"]);
    expect(both.said).toEqual({ vehicles: ["booster"], target: "ship" });
  });

  it("says a vehicle again only five minutes after it was last said, and a new target for the button under the same rule", () => {
    const lap = (state: typeof NONE_OUT_OF_VIEW, atMs: number) => {
      const out = outOfViewNext(state, ["ship"], atMs);
      const named = outOfViewNext(out.next, ["ship"], atMs + 1000);
      return { named, back: outOfViewNext(named.next, [], atMs + 5000) };
    };
    const first = lap(NONE_OUT_OF_VIEW, 0);
    expect(first.named.said?.vehicles).toEqual(["ship"]);
    const second = lap(first.back.next, 9000);
    expect(second.named.next.named).toEqual(["ship"]);
    expect(second.named.said).toBeUndefined();
    const third = lap(second.back.next, OUT_OF_VIEW_SAID_AGAIN_MS - 1000);
    expect(third.named.said).toBeUndefined();
    const fourth = lap(third.back.next, OUT_OF_VIEW_SAID_AGAIN_MS);
    expect(fourth.named.said?.vehicles).toEqual(["ship"]);

    // The booster is named alone and said; then the ship, said a moment
    // ago, comes first and the button takes it: nothing to say. Five
    // minutes after the ship was last said, the same change says it.
    const booster = outOfViewNext(fourth.back.next, ["booster"], 400_000);
    const boosterNamed = outOfViewNext(booster.next, ["booster"], 401_000);
    expect(boosterNamed.said).toEqual({
      vehicles: ["booster"],
      target: "booster",
    });
    const both = outOfViewNext(boosterNamed.next, ["ship", "booster"], 402_000);
    const shipFirst = outOfViewNext(both.next, ["ship", "booster"], 403_000);
    expect(shipFirst.next.named).toEqual(["ship", "booster"]);
    expect(shipFirst.said).toBeUndefined();
    const shipBack = outOfViewNext(shipFirst.next, ["booster"], 404_000);
    const later = outOfViewNext(shipBack.next, ["ship", "booster"], 700_000);
    const shipFirstLater = outOfViewNext(
      later.next,
      ["ship", "booster"],
      701_000,
    );
    expect(shipFirstLater.said).toEqual({ vehicles: ["ship"], target: "ship" });
  });
});
