// When a vehicle's model file is fetched, with a loader that only counts.
import { expect, test } from "vitest";
import { createModelLoading } from "#lib/3d-view/vehicle-model-loading.js";

function counting() {
  const asked: string[] = [];
  const discarded: string[] = [];
  const failed: string[] = [];
  /** The models that have been made ready to draw. */
  const ready = new Set<string>();
  let arrivals = 0;
  const loading = createModelLoading<string>({
    load: (file) => {
      asked.push(file);
      return Promise.resolve(`model of ${file}`);
    },
    onLoaded: () => {
      arrivals += 1;
    },
    ready: (loaded) => ready.has(loaded),
    onFailed: (vehicleId) => failed.push(vehicleId),
    discard: (loaded) => discarded.push(loaded),
  });
  return { loading, asked, discarded, failed, ready, arrivals: () => arrivals };
}

const STARSHIP = new Map([
  ["booster", "super-heavy.glb"],
  ["ship", "starship.glb"],
]);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test("with 3D models off, no file is fetched", async () => {
  const { loading, asked } = counting();
  loading.want(false);
  loading.show(STARSHIP);
  await settled();
  expect(asked).toEqual([]);
  expect(loading.loaded("booster")).toBeUndefined();
});

test("a mission with no models fetches no file", async () => {
  const { loading, asked } = counting();
  loading.want(true);
  loading.show(new Map());
  await settled();
  expect(asked).toEqual([]);
  expect(loading.settling()).toBe(false);
});

test("switched on, each vehicle's file is fetched once, and not again", async () => {
  const { loading, asked, arrivals } = counting();
  loading.show(STARSHIP);
  loading.want(false);
  loading.want(true);
  expect(loading.settling()).toBe(true);
  await settled();
  expect(asked).toEqual(["super-heavy.glb", "starship.glb"]);
  expect(arrivals()).toBe(2);
  expect(loading.loaded("ship")).toBe("model of starship.glb");
  // Off and on again: what has arrived is kept.
  loading.want(false);
  loading.want(true);
  await settled();
  expect(asked).toHaveLength(2);
});

test("a model that arrives after its mission has gone is let go, not shown", async () => {
  const { loading, discarded } = counting();
  loading.want(true);
  loading.show(STARSHIP);
  loading.show(new Map());
  await settled();
  expect(loading.loaded("booster")).toBeUndefined();
  expect(discarded.sort()).toEqual([
    "model of starship.glb",
    "model of super-heavy.glb",
  ]);
});

test("frames are asked for until every model that arrived is ready or has failed, drawn or not", async () => {
  const { loading, ready, failed, discarded } = counting();
  loading.want(true);
  loading.show(STARSHIP);
  await settled();
  // Both have arrived, and neither is ready yet. Switching 3D models off
  // now does not leave them waited for without end: they are still made
  // ready, though nothing draws them.
  loading.want(false);
  expect(loading.settling()).toBe(true);
  ready.add("model of super-heavy.glb");
  expect(loading.settling()).toBe(true);
  // The other fails on the way: it is let go, and its vehicle keeps its
  // marker.
  loading.failed("ship", new Error("The model could not be made ready."));
  expect(loading.settling()).toBe(false);
  expect(failed).toEqual(["ship"]);
  expect(discarded).toEqual(["model of starship.glb"]);
  expect(loading.loaded("ship")).toBeUndefined();
  expect(loading.loaded("booster")).toBe("model of super-heavy.glb");
});
