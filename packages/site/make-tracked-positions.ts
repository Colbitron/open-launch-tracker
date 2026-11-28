import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// Writes a mission's file of Tracked positions (data/README.md, "Tracked
// positions").
//
// Roman's, data/tracked-positions/roman.json, from NASA/JPL Horizons' tables
// of target -211 saved by hand:
//
//   pnpm --filter @open-launch-tracker/site tracked-positions -- \
//     <table.txt> [<table.txt> …]
//
// Each table is Horizons' text as fetched, with two files beside it of the
// same name: `.url`, the address it was asked for at, and `.meta`, whose
// line "fetched <ISO 8601 UTC>" says when. Every state of every table is
// used; their order changes only which address the file names first.
//
// Orion's, data/tracked-positions/artemis-i.json or artemis-ii.json, from
// NASA's as-flown ephemeris message of it saved by hand:
//
//   pnpm --filter @open-launch-tracker/site tracked-positions -- \
//     artemis-ii <NASA's file>
//
// with the same two files beside it, named after the whole of its name:
// `<file>.url` and `<file>.meta`, whose line "fetched <date or date and
// time>" says when. The mission's record, the event-name mapping and the
// sites are read from the data folder.
//
// The Moon's positions over Artemis I or II, data/body-positions/artemis-i.json
// or artemis-ii.json, from Horizons' tables of the Moon (301) from Earth's
// center saved by hand, merged by instant:
//
//   pnpm --filter @open-launch-tracker/site tracked-positions -- \
//     moon artemis-ii <table.txt> [<later table.txt> …]
//
// with `.url` and `.meta` beside each, as for Roman's tables; the `.meta`
// also has a line "note <words>", saying who fetched the table and how its
// address and time are known, and a line "address reconstructed" where the
// address was not recorded when it was asked for. The mission's record
// gives Earth's orientation at T-zero, as for Orion.
//
// Nothing is fetched.
//
// Node runs this file as it is, with its types stripped. What makes the
// file, tracked-positions-file.ts, imports the flight-model library, which
// Node cannot load as it is, so it is loaded through Vite's module runner,
// as make-vehicle-models.ts loads its module.

type TrackedPositionsFile = typeof import("./tracked-positions-file.js");

const siteFolder = fileURLToPath(new URL(".", import.meta.url));
const dataFile = (path: string) =>
  fileURLToPath(new URL(`../../data/${path}`, import.meta.url));
const ORION_MISSIONS = ["artemis-i", "artemis-ii"] as const;

const args = process.argv.slice(2);
const given0 = args[0] === "--" ? args.slice(1) : args;
// "moon <mission>" writes the mission's file of the Moon's positions.
const moonFile = given0[0] === "moon";
const given = moonFile ? given0.slice(1) : given0;
const orion = ORION_MISSIONS.find((id) => id === given[0]);
const paths = orion === undefined ? given : given.slice(1);
if (
  (moonFile && (orion === undefined || paths.length === 0)) ||
  paths.length === 0 ||
  (orion === undefined && paths.some((path) => !path.endsWith(".txt"))) ||
  (!moonFile && orion !== undefined && paths.length !== 1)
) {
  console.error(
    "usage: pnpm --filter @open-launch-tracker/site tracked-positions -- <table.txt> [<table.txt> …]\n   or: pnpm --filter @open-launch-tracker/site tracked-positions -- artemis-i|artemis-ii <NASA's file>\n   or: pnpm --filter @open-launch-tracker/site tracked-positions -- moon artemis-i|artemis-ii <table.txt> [<later table.txt> …]",
  );
  process.exit(1);
}

/** The time a file was fetched at, from the `.meta` beside it. */
function fetchedOf(metaPath: string): string {
  const fetched = /^fetched (\S+)$/m.exec(readFileSync(metaPath, "utf8"))?.[1];
  if (fetched === undefined) {
    throw new Error(`${metaPath} has no line "fetched <time>"`);
  }
  return fetched;
}

/** A Moon table's note, the `.meta` file's line "note <words>". */
function noteOf(metaPath: string): string {
  const note = /^note (.+)$/m.exec(readFileSync(metaPath, "utf8"))?.[1];
  if (note === undefined) {
    throw new Error(`${metaPath} has no line "note <words>"`);
  }
  return note;
}

const { module } = await runnerImport<TrackedPositionsFile>(
  "./tracked-positions-file.ts",
  { configFile: false, root: siteFolder, logLevel: "error" },
);

let output: string;
let text: string;
const json = (name: string): unknown =>
  JSON.parse(readFileSync(dataFile(name), "utf8"));
if (moonFile && orion !== undefined) {
  const tables = paths.map((path) => {
    const stem = path.slice(0, -".txt".length);
    const meta = readFileSync(`${stem}.meta`, "utf8");
    return {
      url: readFileSync(`${stem}.url`, "utf8").trim(),
      fetched: fetchedOf(`${stem}.meta`),
      reconstructed: /^address reconstructed$/m.test(meta),
      note: noteOf(`${stem}.meta`),
      text: readFileSync(path, "utf8"),
    };
  });
  const [first, ...more] = tables;
  if (first === undefined) throw new Error("no table was given");
  output = dataFile(module.moonPositionsPath(orion));
  text = module.moonPositionsFile(orion, [first, ...more], {
    record: json(`missions/${orion}.json`),
    eventNames: json("event-names.json"),
    sites: json("sites.json"),
  });
} else if (orion === undefined) {
  output = dataFile("tracked-positions/roman.json");
  text = module.romanTrackedPositionsFile(
    paths.map((path) => {
      const stem = path.slice(0, -".txt".length);
      return {
        url: readFileSync(`${stem}.url`, "utf8").trim(),
        fetched: fetchedOf(`${stem}.meta`),
        text: readFileSync(path, "utf8"),
      };
    }),
  );
} else {
  const [path] = paths;
  if (path === undefined) throw new Error("no file was given");
  const bytes = readFileSync(path);
  output = dataFile(`tracked-positions/${orion}.json`);
  text = module.orionTrackedPositionsFile(
    orion,
    {
      url: readFileSync(`${path}.url`, "utf8").trim(),
      fetched: fetchedOf(`${path}.meta`),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      text: bytes.toString("utf8"),
    },
    {
      record: json(`missions/${orion}.json`),
      eventNames: json("event-names.json"),
      sites: json("sites.json"),
    },
  );
}
mkdirSync(fileURLToPath(new URL(".", `file://${output}`)), { recursive: true });
writeFileSync(output, text);
console.log(`${output}: ${String(Buffer.byteLength(text))} bytes`);
