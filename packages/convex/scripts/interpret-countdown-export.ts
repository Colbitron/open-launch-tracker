import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

// Runs the live timing interpreter (src/live-timing/) over tables exported
// from a deployment with `convex data <table> --format jsonLines`, one file
// per table, and prints what it concludes for each countdown entry
// (README, "Live timing"):
//
//   pnpm --filter @open-launch-tracker/convex interpret-countdown-export -- \
//     <folder> [--present <ISO 8601 instant>]
//
// The folder holds spacexCountdown.jsonl, spacexCountdownSightings.jsonl,
// spacexFileStates.jsonl, spacexMissionList.jsonl, launchLibrary2Launches.jsonl
// and launchLibrary2QueryStates.jsonl. --present defaults to when the newest
// sighting was answered. Nothing is fetched and nothing is written.
//
// An export holds no raw answers' bodies, so a sighting is resolved only when
// its raw answer is the stored content's: the countdown file's state names
// the request whose content is stored (`storedVersion`), complete and read
// in full, and raw answers are kept once per distinct content, so every
// sighting pointing to that request's raw answer gave the stored entries.
// The others stay unresolved, and the interpreter falls back on the stored
// entry for them.

type LiveTiming = typeof import("../src/live-timing/index.js");
type Matching = typeof import("../src/launch-matching.js");
type CountdownEntry = import("../src/spacex/countdown.js").CountdownEntry;
type MissionListEntry =
  import("../src/spacex/mission-list.js").MissionListEntry;
type Launch = import("../src/launch-library-2/index.js").LaunchLibrary2Launch;
type Sighting = import("../src/live-timing/index.js").CountdownSighting;

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/convex interpret-countdown-export -- <folder> [--present <ISO 8601 instant>]";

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

function rows<T>(folder: string, table: string): T[] {
  return readFileSync(path.join(folder, `${table}.jsonl`), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as T);
}

interface CountdownRow {
  correlationId: string;
  entry: CountdownEntry;
  listed: boolean;
}
interface SightingRow {
  triedAt: number;
  answeredAt: number;
  outcomeKind: string;
  rawAnswerId: string | null;
  stale: boolean;
}
interface FileStateRow {
  file: string;
  storedVersion: number | null;
  storedSha256: string | null;
  pendingStore: unknown;
  batchInProgress: number | null;
}
interface MissionListRow {
  entry: MissionListEntry;
}
interface LaunchRow {
  launch: Launch;
  changedIn: string;
}
interface QueryStateRow {
  query: string;
  storedFetchedAt: number | null;
}

const iso = (ms: number) => new Date(ms).toISOString();

async function main(): Promise<number> {
  let parsed;
  try {
    const args = process.argv.slice(2);
    parsed = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: { present: { type: "string" } },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 1;
  }
  const [folder, ...rest] = parsed.positionals;
  if (folder === undefined || rest.length > 0) {
    console.error(USAGE);
    return 1;
  }

  const [{ interpretTiming }, { matchLaunchesToMissions }] = await Promise.all([
    load<LiveTiming>("../src/live-timing/index.ts"),
    load<Matching>("../src/launch-matching.ts"),
  ]);

  const countdown = rows<CountdownRow>(folder, "spacexCountdown");
  const sightingRows = rows<SightingRow>(folder, "spacexCountdownSightings");
  const fileState = rows<FileStateRow>(folder, "spacexFileStates").find(
    (state) => state.file === "countdown",
  );
  const missions = rows<MissionListRow>(folder, "spacexMissionList").map(
    (row) => row.entry,
  );
  const launchRows = rows<LaunchRow>(folder, "launchLibrary2Launches");
  const queryStates = rows<QueryStateRow>(folder, "launchLibrary2QueryStates");

  const newest = Math.max(...sightingRows.map((row) => row.answeredAt));
  const presentMs =
    parsed.values.present === undefined
      ? newest
      : Date.parse(parsed.values.present);
  if (!Number.isFinite(presentMs)) {
    console.error(
      `--present is not an instant: ${String(parsed.values.present)}`,
    );
    return 1;
  }

  // The stored content's raw answer, when the stored record is complete and
  // was read in full.
  const storedVersion =
    fileState?.storedSha256 != null &&
    fileState.pendingStore === null &&
    fileState.batchInProgress === null
      ? fileState.storedVersion
      : null;
  const storedRawAnswer =
    storedVersion === null
      ? undefined
      : sightingRows.find((row) => row.triedAt === storedVersion)?.rawAnswerId;
  const resolved = sightingRows.filter(
    (row) => storedRawAnswer != null && row.rawAnswerId === storedRawAnswer,
  ).length;
  const listedEntries = new Map(
    countdown
      .filter((row) => row.listed)
      .map((row) => [row.correlationId, row.entry]),
  );

  const { matches } = matchLaunchesToMissions(
    launchRows.map((row) => row.launch),
    missions,
  );
  const lastRead = new Map(
    queryStates.map((state) => [state.query, state.storedFetchedAt]),
  );

  console.log(
    `present: ${iso(presentMs)}; ${String(countdown.length)} countdown entries; ${String(sightingRows.length)} sightings, from ${iso(Math.min(...sightingRows.map((row) => row.triedAt)))} to ${iso(Math.max(...sightingRows.map((row) => row.triedAt)))}, ${String(new Set(sightingRows.map((row) => row.rawAnswerId)).size)} distinct raw answers, ${String(resolved)} resolved to the stored content`,
  );
  const outcomes = new Map<string, number>();
  for (const row of sightingRows) {
    outcomes.set(row.outcomeKind, (outcomes.get(row.outcomeKind) ?? 0) + 1);
  }
  console.log(
    `sighting outcomes: ${JSON.stringify(Object.fromEntries(outcomes))}`,
  );

  let notRecognized = 0;
  for (const row of countdown) {
    const mission = missions.find(
      (entry) => entry.correlationId === row.correlationId,
    );
    const match =
      mission === undefined
        ? undefined
        : matches.find((m) => m.mission.link === mission.link);
    const launchRow =
      match === undefined
        ? undefined
        : launchRows.find((r) => r.launch.id === match.launch.id);
    const lastReadAtMs =
      launchRow === undefined ? undefined : lastRead.get(launchRow.changedIn);
    const sightings: Sighting[] = sightingRows.map((sighting) => {
      const base = {
        triedAt: sighting.triedAt,
        outcomeKind: sighting.outcomeKind,
      };
      return storedRawAnswer != null && sighting.rawAnswerId === storedRawAnswer
        ? { ...base, entry: listedEntries.get(row.correlationId) ?? null }
        : base;
    });
    const state = interpretTiming({
      presentMs,
      countdown: {
        stored: { entry: row.entry, listed: row.listed },
        sightings,
      },
      launchLibrary2:
        match === undefined || lastReadAtMs == null
          ? null
          : { launch: match.launch, lastReadAtMs },
    });
    if (state.notRecognized !== null) notRecognized += 1;
    const window = row.entry.launchWindow;
    console.log("");
    console.log(
      `${row.correlationId.slice(0, 16)}… ${mission ? `"${mission.link}"` : "(no mission list entry)"}; entry: TZeroLaunchDate ${row.entry.tZeroMs === null ? "null" : iso(row.entry.tZeroMs)}, TZeroPaused ${String(row.entry.tZeroPaused)}, TZeroStale ${String(row.entry.tZeroStale)}, TZeroValue ${String(row.entry.tZeroValue)}, PrimaryLaunchWindow ${window === null ? "null" : `${iso(window.openMs)} to ${iso(window.closeMs)}`}`,
    );
    console.log(
      `  Launch Library 2: ${match ? `"${match.launch.name}", net ${iso(match.launch.scheduledTZeroMs)}, net_precision ${JSON.stringify(match.launch.scheduledTZeroPrecision)}, status ${JSON.stringify(match.launch.status)}, last read ${lastReadAtMs == null ? "unknown" : iso(lastReadAtMs)}` : "no matched launch"}`,
    );
    console.log(`  timing state: ${JSON.stringify(state)}`);
  }
  console.log("");
  console.log(
    `entries with something not recognized: ${String(notRecognized)} of ${String(countdown.length)}`,
  );
  return 0;
}

process.exitCode = await main();
