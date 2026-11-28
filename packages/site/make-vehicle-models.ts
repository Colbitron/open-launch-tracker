import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// Writes the vehicle models' files into static/models/ (README, "Vehicle
// models"):
//
//   pnpm --filter @open-launch-tracker/site models
//
// Node runs this file as it is, with its types stripped. What makes the
// files, vehicle-model-files.ts, imports the site's own TypeScript with
// imports Node cannot resolve, so it is loaded through Vite's module
// runner, as run-history.ts loads the history runner.

type ModelFiles = typeof import("./vehicle-model-files.js");

const siteFolder = fileURLToPath(new URL(".", import.meta.url));
const modelsFolder = fileURLToPath(new URL("static/models/", import.meta.url));

const { module } = await runnerImport<ModelFiles>("./vehicle-model-files.ts", {
  configFile: false,
  root: siteFolder,
  logLevel: "error",
});
mkdirSync(modelsFolder, { recursive: true });
for (const file of module.vehicleModelFiles()) {
  writeFileSync(new URL(file.name, `file://${modelsFolder}`), file.bytes);
  console.log(
    `${file.name}: ${String(file.bytes.length)} bytes, ${String(file.triangles)} triangles, ${String(file.vertices)} vertices`,
  );
}
