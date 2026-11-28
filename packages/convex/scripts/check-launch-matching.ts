import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

// Runs the launch matching (src/launch-matching.ts) over saved answers and a
// saved mission list, and compares it with a file of pairs checked by hand
// (README, "Matching a launch to a SpaceX mission"):
//
//   pnpm --filter @open-launch-tracker/convex check-launch-matching -- \
//     --launches <folder> --mission-list <file> [--pairs <file>]
//
// --launches is a folder of Launch Library 2 launches answers, every `.json`
// file in it one page; each is reduced as the fetch job reduces an answer
// (`keptAnswer`) and read with the job's reader. --mission-list is SpaceX's
// mission list as fetched, read with its reader. --pairs is a CSV with the
// columns `spacex_link` and `ll2_launch_id`. Nothing is fetched and nothing
// is written.
//
// Node runs this file as it is, with its types stripped. The modules in src/
// import without file extensions, which Node cannot resolve, so they are
// loaded through Vite's module runner, as packages/site/run-history.ts
// loads the flight-model library.

type Kept = typeof import("../src/launch-library-2/kept-fields.js");
type Launches = typeof import("../src/launch-library-2/index.js");
type SpaceX = typeof import("../src/spacex/index.js");
type Matching = typeof import("../src/launch-matching.js");
type Launch = import("../src/launch-library-2/index.js").LaunchLibrary2Launch;

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/convex check-launch-matching -- --launches <folder> --mission-list <file> [--pairs <file>]";

async function load<T>(module: string): Promise<T> {
  const { module: loaded } = await runnerImport<T>(
    fileURLToPath(new URL(module, import.meta.url)),
    {
      configFile: false,
      root: fileURLToPath(new URL("..", import.meta.url)),
      logLevel: "error",
    },
  );
  return loaded;
}

/** The rows of a CSV, with fields in double quotes where they need them. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"' && text.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text.charAt(index + 1) === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  return rows;
}

function readPairs(file: string): Map<string, string> {
  const [header = [], ...rows] = parseCsv(readFileSync(file, "utf8"));
  const linkColumn = header.indexOf("spacex_link");
  const idColumn = header.indexOf("ll2_launch_id");
  if (linkColumn === -1 || idColumn === -1) {
    throw new Error(`${file} needs the columns spacex_link and ll2_launch_id.`);
  }
  const pairs = new Map<string, string>();
  for (const row of rows) {
    const link = row[linkColumn];
    const id = row[idColumn];
    if (link !== undefined && id !== undefined) pairs.set(link, id);
  }
  return pairs;
}

const describe = (launch: Launch) => `"${launch.name}" (${launch.id})`;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function main(): Promise<number> {
  let values;
  try {
    // pnpm passes on the `--` that separates its own options from the script's.
    const args = process.argv.slice(2);
    ({ values } = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: {
        launches: { type: "string" },
        "mission-list": { type: "string" },
        pairs: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 1;
  }
  const launchFolder = values.launches;
  const missionListFile = values["mission-list"];
  if (launchFolder === undefined || missionListFile === undefined) {
    console.error(USAGE);
    return 1;
  }

  const [{ keptAnswer }, { readLaunchLibrary2Launches }, spacex, matching] =
    await Promise.all([
      load<Kept>("../src/launch-library-2/kept-fields.ts"),
      load<Launches>("../src/launch-library-2/index.ts"),
      load<SpaceX>("../src/spacex/index.ts"),
      load<Matching>("../src/launch-matching.ts"),
    ]);

  const byId = new Map<string, Launch>();
  const pages = readdirSync(launchFolder)
    .filter((name) => name.endsWith(".json"))
    .sort();
  for (const name of pages) {
    const text = readFileSync(path.join(launchFolder, name), "utf8");
    const result = readLaunchLibrary2Launches(
      keptAnswer(JSON.parse(text) as unknown),
    );
    if (result.outcome !== "read" && result.outcome !== "partlyRead") {
      console.error(`${name}: ${result.outcome}`);
      return 2;
    }
    if (result.outcome === "partlyRead") {
      console.log(`${name}: read only partly`);
    }
    for (const launch of result.value.launches) byId.set(launch.id, launch);
  }
  const launches = [...byId.values()].sort(
    (a, b) => a.scheduledTZeroMs - b.scheduledTZeroMs,
  );
  const listResult = spacex.readMissionList(
    JSON.parse(readFileSync(missionListFile, "utf8")) as unknown,
  );
  if (listResult.outcome !== "read" && listResult.outcome !== "partlyRead") {
    console.error(`${missionListFile}: ${listResult.outcome}`);
    return 2;
  }
  const missions = listResult.value;
  console.log(
    `${String(launches.length)} launches from ${String(pages.length)} answers; ${String(missions.length)} missions in the list.`,
  );

  const { matches, unmatchedLaunches, unmatchedMissions } =
    matching.matchLaunchesToMissions(launches, missions);
  console.log(
    `matched: ${String(matches.length)}; launches unmatched: ${String(unmatchedLaunches.length)}; missions unmatched: ${String(unmatchedMissions.length)}`,
  );
  const byForm = { plain: 0, oldForm: 0, oldFormOnly: 0, bareHost: 0 };
  for (const { addresses } of matches) {
    const old = addresses.filter((a) => a.includes("/launches/mission/"));
    if (old.length > 0) byForm.oldForm += 1;
    if (old.length === addresses.length) byForm.oldFormOnly += 1;
    if (old.length < addresses.length) byForm.plain += 1;
    if (addresses.some((a) => /^https?:\/\/spacex\.com\//i.test(a))) {
      byForm.bareHost += 1;
    }
  }
  console.log(
    `  matches naming the page as /launches/<link>: ${String(byForm.plain)}; as /launches/mission/?missionId=<link>: ${String(byForm.oldForm)} (${String(byForm.oldFormOnly)} only so); on spacex.com without www: ${String(byForm.bareHost)}`,
  );
  for (const match of matches) {
    if (match.addressesNamingNoMission.length > 0) {
      console.log(
        `  ${match.mission.link} matched ${describe(match.launch)}, which also names no mission with ${match.addressesNamingNoMission.join(", ")}`,
      );
    }
  }
  for (const { launch, reason } of unmatchedLaunches) {
    console.log(
      `launch unmatched: ${describe(launch)}: ${JSON.stringify(reason)}`,
    );
  }

  // Missions dated before the earliest launch given cannot be among its
  // matches, so they are counted, not listed.
  const earliest = launches[0];
  const from = earliest ? day(earliest.scheduledTZeroMs - 86_400_000) : "";
  let before = 0;
  for (const { mission, reason } of unmatchedMissions) {
    if (mission.launchDate !== null && mission.launchDate < from) {
      before += 1;
      continue;
    }
    console.log(
      `mission unmatched: ${JSON.stringify(mission.link)} (${mission.launchDate ?? "no date"}, ${mission.missionStatus}): ${JSON.stringify(reason)}`,
    );
  }
  console.log(
    `missions unmatched and dated before ${from}, not listed: ${String(before)}`,
  );

  if (values.pairs !== undefined) {
    const pairs = readPairs(values.pairs);
    const matchByLink = new Map(matches.map((m) => [m.mission.link, m]));
    const matchById = new Map(matches.map((m) => [m.launch.id, m]));
    let reproduced = 0;
    for (const [link, id] of pairs) {
      const match = matchByLink.get(link);
      if (match?.launch.id === id) {
        reproduced += 1;
        continue;
      }
      const other = matchById.get(id);
      if (match ?? other) {
        console.log(
          `pair ${link} / ${id} paired differently: ${link} with ${match ? describe(match.launch) : "nothing"}; the launch with ${other?.mission.link ?? "nothing"}`,
        );
        continue;
      }
      const launch = unmatchedLaunches.find((u) => u.launch.id === id);
      console.log(
        `pair ${link} / ${id} missed: the launch ${launch ? `${describe(launch.launch)}: ${JSON.stringify(launch.reason)}` : "is not among those given"}`,
      );
    }
    const pairedLinks = new Set(pairs.keys());
    for (const match of matches) {
      if (!pairedLinks.has(match.mission.link)) {
        console.log(
          `match not among the pairs: ${match.mission.link} with ${describe(match.launch)}`,
        );
      }
    }
    console.log(
      `pairs reproduced: ${String(reproduced)} of ${String(pairs.size)}`,
    );
  }
  return 0;
}

process.exitCode = await main();
