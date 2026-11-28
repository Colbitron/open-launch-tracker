// Which press is a pick, and which vehicles a pick finds: on a marker, on
// the text beside it, where two markers are close, and on empty globe.
import { describe, expect, test } from "vitest";
import {
  PICK_REACH_PX,
  PRESS_SLOP_PX,
  vehiclesPickedAt,
  withinPress,
} from "#lib/3d-view/marker-pick.js";
import type { PickTarget } from "#lib/3d-view/marker-pick.js";

const ORDER = ["booster", "ship"];

/** A marker with its text to its right, as the layer places it. */
function target(vehicleIds: string[], x: number, y: number): PickTarget {
  return {
    vehicleIds,
    middle: { x, y },
    radiusPx: 14,
    text: { left: x + 20, right: x + 140, top: y - 13, bottom: y + 13 },
  };
}

describe("a press", () => {
  test("is a pick while it stays put, and a drag once it moves", () => {
    const down = { x: 100, y: 100 };
    expect(withinPress(down, { x: 102, y: 101 }, "mouse")).toBe(true);
    expect(
      withinPress(down, { x: 100 + PRESS_SLOP_PX.mouse + 1, y: 100 }, "mouse"),
    ).toBe(false);
    // A finger rolls further as it lifts than a mouse moves in a click.
    expect(withinPress(down, { x: 108, y: 100 }, "touch")).toBe(true);
    expect(withinPress(down, { x: 108, y: 100 }, "mouse")).toBe(false);
  });
});

describe("the vehicles a pick finds", () => {
  const booster = target(["booster"], 200, 300);
  const ship = target(["ship"], 600, 300);

  test("the marker's, and those of the text beside it", () => {
    expect(
      vehiclesPickedAt({ x: 203, y: 298 }, [booster, ship], "mouse", ORDER),
    ).toEqual(["booster"]);
    expect(
      vehiclesPickedAt({ x: 700, y: 305 }, [booster, ship], "mouse", ORDER),
    ).toEqual(["ship"]);
  });

  test("none on empty globe", () => {
    expect(
      vehiclesPickedAt({ x: 400, y: 100 }, [booster, ship], "mouse", ORDER),
    ).toEqual([]);
    expect(vehiclesPickedAt({ x: 400, y: 100 }, [], "touch", ORDER)).toEqual(
      [],
    );
  });

  test("a finger reaches further than a mouse: a target 44 pixels across", () => {
    const beside = { x: 200 - 21, y: 300 };
    expect(PICK_REACH_PX.touch).toBe(22);
    expect(vehiclesPickedAt(beside, [booster], "touch", ORDER)).toEqual([
      "booster",
    ]);
    expect(vehiclesPickedAt(beside, [booster], "mouse", ORDER)).toEqual([]);
  });

  test("of two markers within reach, the nearer; on a text, the vehicles it names", () => {
    const near = target(["ship"], 212, 300);
    expect(
      vehiclesPickedAt({ x: 204, y: 300 }, [booster, near], "mouse", ORDER),
    ).toEqual(["booster"]);
    expect(
      vehiclesPickedAt({ x: 209, y: 300 }, [booster, near], "mouse", ORDER),
    ).toEqual(["ship"]);
    // The booster's text lies over the ship's marker here: the text is on
    // top, and says whose it is.
    expect(
      vehiclesPickedAt({ x: 222, y: 300 }, [booster, near], "mouse", ORDER),
    ).toEqual(["booster"]);
  });

  test("every vehicle of a shared marker, and of markers in one place, in the mission's order", () => {
    const shared = target(["booster", "ship"], 200, 300);
    expect(
      vehiclesPickedAt({ x: 200, y: 300 }, [shared], "touch", ORDER),
    ).toEqual(["booster", "ship"]);
    // Two markers in one place, as for vehicles known in different ways.
    const under = {
      ...target(["ship"], 201, 300),
      text: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    expect(
      vehiclesPickedAt({ x: 195, y: 300 }, [under, booster], "mouse", ORDER),
    ).toEqual(["booster", "ship"]);
  });

  test("a press on a vehicle's 3D model does what a press on its marker does", () => {
    // A stack standing 140 pixels tall on its marker, 16 pixels wide.
    const stack: PickTarget = {
      ...target(["booster", "ship"], 200, 300),
      models: [
        { from: { x: 200, y: 300 }, to: { x: 200, y: 220 }, radiusPx: 8 },
        { from: { x: 200, y: 220 }, to: { x: 200, y: 160 }, radiusPx: 8 },
      ],
    };
    // On the ship, far above the marker: both, as on the marker.
    expect(
      vehiclesPickedAt({ x: 203, y: 180 }, [stack, ship], "mouse", ORDER),
    ).toEqual(["booster", "ship"]);
    // Beside the booster, within a mouse's reach of its edge, and beyond it.
    expect(
      vehiclesPickedAt({ x: 222, y: 250 }, [stack, ship], "mouse", ORDER),
    ).toEqual(["booster", "ship"]);
    expect(
      vehiclesPickedAt({ x: 230, y: 250 }, [stack, ship], "mouse", ORDER),
    ).toEqual([]);
    // A finger reaches further.
    expect(
      vehiclesPickedAt({ x: 230, y: 250 }, [stack, ship], "touch", ORDER),
    ).toEqual(["booster", "ship"]);
  });

  test("a press beyond a marker as drawn goes to a model under it", () => {
    // The ship's marker, a disc 7.5 pixels in radius, stands over the
    // booster's model, which runs up through it from the booster's marker.
    const shipMarker: PickTarget = {
      ...target(["ship"], 300, 300),
      radiusPx: 7.5,
    };
    const boosterUnder: PickTarget = {
      ...target(["booster"], 300, 380),
      models: [
        { from: { x: 300, y: 380 }, to: { x: 300, y: 240 }, radiusPx: 8 },
      ],
    };
    const both = [boosterUnder, shipMarker];
    // On the disc: the ship. Ten pixels from its middle, past the disc
    // and inside the booster's model: the booster.
    expect(vehiclesPickedAt({ x: 300, y: 306 }, both, "mouse", ORDER)).toEqual([
      "ship",
    ]);
    expect(vehiclesPickedAt({ x: 300, y: 310 }, both, "mouse", ORDER)).toEqual([
      "booster",
    ]);
  });

  test("where two vehicles' models lie over each other, a press on a marker picks that marker's vehicle", () => {
    // Just after they separate: the two markers 20 pixels apart, each
    // model 140 long through its own marker, crossing the other's.
    const crossing = (
      vehicleId: string,
      x: number,
      slope: number,
    ): PickTarget => ({
      ...target([vehicleId], x, 300),
      text: { left: 0, right: 0, top: 0, bottom: 0 },
      models: [
        {
          from: { x: x - 70, y: 300 + 70 * slope },
          to: { x: x + 70, y: 300 - 70 * slope },
          radiusPx: 8,
        },
      ],
    });
    const both = [crossing("booster", 200, -0.2), crossing("ship", 220, 0.2)];
    // Each marker is inside the other vehicle's model too.
    expect(vehiclesPickedAt({ x: 220, y: 300 }, both, "mouse", ORDER)).toEqual([
      "ship",
    ]);
    expect(vehiclesPickedAt({ x: 200, y: 300 }, both, "mouse", ORDER)).toEqual([
      "booster",
    ]);
    // And whichever order they are listed in.
    expect(
      vehiclesPickedAt({ x: 220, y: 300 }, [...both].reverse(), "touch", ORDER),
    ).toEqual(["ship"]);
  });

  test("a press on a marker standing beside its model, over another vehicle's model, picks that marker's vehicle", () => {
    // The ship's marker stands 20 pixels off its own model, on the
    // booster's; the press is a hair from its middle, on the booster's model.
    const booster: PickTarget = {
      ...target(["booster"], 190, 330),
      models: [
        { from: { x: 260, y: 290 }, to: { x: 160, y: 310 }, radiusPx: 4 },
      ],
    };
    const ship: PickTarget = {
      ...target(["ship"], 200, 302),
      models: [
        { from: { x: 140, y: 290 }, to: { x: 240, y: 270 }, radiusPx: 4 },
      ],
    };
    for (const targets of [
      [booster, ship],
      [ship, booster],
    ]) {
      expect(
        vehiclesPickedAt({ x: 200.01, y: 302 }, targets, "mouse", ORDER),
      ).toEqual(["ship"]);
    }
  });
});
