// The data folder module imports the files of five folders one by one:
// each folder's listing must be what it imports, or a file added without
// its import line would be silently left out of what Convex publishes and
// generates (src/publisher/data-folder.ts).
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { importedDataFiles } from "../src/publisher/data-folder";

const listing = (folder: string) =>
  readdirSync(
    fileURLToPath(new URL(`../../../data/${folder}`, import.meta.url)),
  )
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .sort();

test("the data folder module imports every file of the folders it imports file by file", () => {
  expect(importedDataFiles()).toEqual({
    missions: listing("missions"),
    overlays: listing("overlays"),
    trackedPositions: listing("tracked-positions"),
    bodyPositions: listing("body-positions"),
    vehicleProfiles: listing("vehicle-profiles"),
  });
});
