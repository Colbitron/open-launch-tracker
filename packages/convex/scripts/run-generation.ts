import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

// Runs the generation job's rules (src/generation/) over tables exported
// from a deployment and, if given, saved mission details, as the job runs
// them over what it stores (README, "The generation job"):
//
//   pnpm --filter @open-launch-tracker/convex run-generation -- \
//     --tables <folder> [--details <folder>] [--present <ISO 8601 instant>] [--out <folder>]
//
// --tables is a folder of tables as `convex data <table> --format jsonLines`
// writes them: spacexFileStates, spacexMissionList, spacexCountdown and
// launchLibrary2Launches, each `<table>.jsonl`. --details is a folder of
// SpaceX mission detail files as fetched, each `.json` file one detail,
// read with the fetch job's reader and taken as stored for the mission its
// `missionId` names; without it, the details are those the tables hold,
// none when spacexMissionDetails is empty. --present is the moment
// Upcoming is judged against, the clock's unless given. Each generated
// record is also built into published files, as `generation:dryRun` does,
// at the present and the first revisions, checked with
// crossFileInconsistencies, and their digests and any inconsistency
// reported.
//
// It fetches nothing. It prints a summary; with --out, a folder outside
// the repository, it also writes `report.json` and each record to
// `records/<link>.json` there. What it reads and writes is SpaceX's and
// Launch Library 2's material: keep it outside the repository.
//
// Node runs this file as it is, with its types stripped, and loads src/
// through Vite's module runner, as check-launch-matching.ts does.

type Generation = typeof import("../src/generation/index.js");
type DataFolder = typeof import("../src/publisher/data-folder.js");
type SpaceX = typeof import("../src/spacex/index.js");
type FlightModel = typeof import("@open-launch-tracker/flight-model");
type StoredListEntry = import("../src/generation/index.js").StoredListEntry;
type StoredLaunch = import("../src/generation/index.js").StoredLaunch;
type StoredDetail = import("../src/generation/index.js").StoredDetail;
type CountdownEntry = import("../src/spacex/index.js").CountdownEntry;

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/convex run-generation -- --tables <folder> [--details <folder>] [--present <ISO 8601 instant>] [--out <folder>]";

const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

async function load<T>(module: string): Promise<T> {
  const { module: loaded } = await runnerImport<T>(
    module.startsWith(".")
      ? fileURLToPath(new URL(module, import.meta.url))
      : module,
    {
      configFile: false,
      root: fileURLToPath(new URL("..", import.meta.url)),
      logLevel: "error",
    },
  );
  return loaded;
}

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** The documents of an exported table, one JSON object a line. */
function rows(folder: string, table: string): Record<string, unknown>[] {
  const text = readFileSync(path.join(folder, `${table}.jsonl`), "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** Refuses an output folder inside the repository, which must not hold SpaceX's material. */
function outsideRepository(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const real = realpathSync(folder);
  const root = realpathSync(repositoryRoot);
  if (real === root || real.startsWith(`${root}${path.sep}`)) {
    throw new Error(
      `--out ${folder} is inside the repository; give a folder outside it`,
    );
  }
  return real;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const { values } = parseArgs({
    // pnpm passes the `--` before the script's own arguments on.
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      tables: { type: "string" },
      details: { type: "string" },
      present: { type: "string" },
      out: { type: "string" },
    },
  });
  if (values.tables === undefined) throw new Error(USAGE);
  const presentMs =
    values.present === undefined ? Date.now() : Date.parse(values.present);
  if (Number.isNaN(presentMs)) {
    throw new Error(`--present ${String(values.present)} is not an instant`);
  }
  const out =
    values.out === undefined ? undefined : outsideRepository(values.out);

  const [generation, dataFolder, spacex, flightModel] = await Promise.all([
    load<Generation>("../src/generation/index.ts"),
    load<DataFolder>("../src/publisher/data-folder.ts"),
    load<SpaceX>("../src/spacex/index.ts"),
    load<FlightModel>("@open-launch-tracker/flight-model"),
  ]);

  // The stored state of the mission list and the countdown file, read as
  // spacexData.ts reads it: complete, and read in full or not.
  const states = rows(values.tables, "spacexFileStates");
  const stateOf = (file: string) =>
    states.find((state) => state.file === file && state.link === null);
  const listState = stateOf("missionList");
  const countdownState = stateOf("countdown");
  const complete = (state: Record<string, unknown> | undefined) =>
    state !== undefined &&
    typeof state.storedVersion === "number" &&
    state.pendingStore === null &&
    state.batchInProgress === null;
  if (!complete(listState) || listState === undefined) {
    throw new Error("the tables hold no completely stored mission list");
  }
  const entries: StoredListEntry[] = rows(
    values.tables,
    "spacexMissionList",
  ).map((doc) => ({
    link: doc.link as string,
    occurrence: doc.occurrence as number,
    listed: doc.listed as boolean,
    entry: doc.entry as StoredListEntry["entry"],
  }));
  const countdown =
    complete(countdownState) && countdownState !== undefined
      ? {
          version: countdownState.storedVersion as number,
          fetchedAt: (countdownState.storedFetchedAt as number | null) ?? null,
          entries: rows(values.tables, "spacexCountdown")
            .filter((doc) => doc.listed === true)
            .map((doc) => doc.entry as CountdownEntry),
        }
      : null;
  const launches: StoredLaunch[] = rows(
    values.tables,
    "launchLibrary2Launches",
  ).map((doc) => ({
    launchId: doc.launchId as string,
    changedAt: doc.changedAt as number,
    launch: doc.launch as StoredLaunch["launch"],
  }));
  if (rows(values.tables, "spacexMissionDetails").length > 0) {
    throw new Error(
      "the tables hold mission details, whose timelines are in spacexMissionDetailTimelines, which this script does not read yet; pass them as --details instead",
    );
  }
  const details = new Map<string, StoredDetail>();
  if (values.details !== undefined) {
    for (const file of readdirSync(values.details)
      .filter((name) => name.endsWith(".json"))
      .sort()) {
      const json = JSON.parse(
        readFileSync(path.join(values.details, file), "utf8"),
      ) as { missionId?: unknown };
      const read = spacex.readMissionDetail(json);
      if (read.outcome !== "read" || typeof json.missionId !== "string") {
        console.error(`left out ${file}: ${read.outcome}`);
        continue;
      }
      details.set(json.missionId, {
        version: 0,
        changedAt: 0,
        detail: read.value,
      });
    }
  }

  const references = dataFolder.generationReferences();
  const sha256Async = (text: string) => Promise.resolve(sha256(text));
  const result = await generation.generateUpcoming(
    {
      presentMs,
      missionList: {
        version: listState.storedVersion as number,
        readInFull: listState.storedSha256 !== null,
        fetchedAt: (listState.storedFetchedAt as number | null) ?? null,
        entries,
      },
      countdown,
      launches,
      details,
      heldMatches: null,
    },
    references,
    sha256Async,
  );

  const missions = result.missions.map((mission) => {
    let published: unknown = null;
    if (mission.recordText !== null) {
      try {
        const read = dataFolder.fromGeneratedRecord(
          mission.link,
          JSON.parse(mission.recordText),
        );
        const made = flightModel.publishMission(read.input, {
          publishedAtMs: presentMs,
          revisions: flightModel.FIRST_REVISIONS,
        });
        // In the library's order: the trajectory file, the mission file, the status file.
        const [trajectory, missionFile, status] = made.files;
        published = {
          inconsistencies: flightModel.crossFileInconsistencies({
            mission: flightModel.parseMissionFile(missionFile.text),
            status: flightModel.parseStatusFile(status.text),
            trajectories: flightModel.parseTrajectoryFile(trajectory.text),
            presentMs,
          }),
          dataSha256: sha256(read.data),
          lifecycleState: made.status.lifecycleState,
          withoutTrajectory: made.withoutTrajectory,
          files: made.files.map(({ path: file, text }) => ({
            path: file,
            bytes: Buffer.byteLength(text),
            sha256: sha256(text),
          })),
        };
      } catch (error) {
        published = {
          refusal: error instanceof Error ? error.message : String(error),
        };
      }
    }
    const record =
      mission.recordText === null
        ? null
        : (JSON.parse(mission.recordText) as {
            mission: { title: string };
            events: unknown[];
            vehicles: { id: string }[];
          });
    return {
      link: mission.link,
      outcome: mission.outcome,
      timing: mission.timing,
      reports: mission.reports.map(({ code, severity, message }) => ({
        code,
        severity,
        message,
      })),
      record:
        record === null || mission.recordText === null
          ? null
          : {
              name: record.mission.title,
              vehicles: record.vehicles.map(({ id }) => id),
              events: record.events.length,
              bytes: Buffer.byteLength(mission.recordText),
              sha256: sha256(mission.recordText),
            },
      published,
    };
  });

  const listed = entries.filter(({ listed: isListed }) => isListed);
  const report = {
    about:
      "The generation job's rules run over exported tables by scripts/run-generation.ts. Made from SpaceX's and Launch Library 2's data: keep it outside the repository.",
    presentUtc: new Date(presentMs).toISOString(),
    inputs: {
      missionList: {
        entries: entries.length,
        listed: listed.length,
        readInFull: listState.storedSha256 !== null,
        upcomingStatus: listed.filter(
          ({ entry }) => entry.missionStatus === "upcoming",
        ).length,
      },
      countdownEntries: countdown?.entries.length ?? null,
      launches: launches.length,
      details: details.size,
    },
    matching: {
      held: result.matching.held,
      matches: result.matching.matches.length,
    },
    pastTZero: result.pastTZero,
    otherRockets: result.otherRockets,
    refused: result.refused,
    matchingNotAlerted: result.matchingNotAlerted,
    alerts: result.alerts,
    missions,
  };
  if (out !== undefined) {
    writeFileSync(
      path.join(out, "report.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    mkdirSync(path.join(out, "records"), { recursive: true });
    for (const mission of result.missions) {
      if (mission.recordText === null) continue;
      writeFileSync(
        path.join(out, "records", `${mission.link}.json`),
        mission.recordText,
      );
    }
  }
  console.log(
    JSON.stringify(
      {
        ...report,
        missions: missions.map(
          ({ link, outcome, timing, reports, record, published }) => ({
            link,
            outcome,
            timing:
              `${timing.source} ${timing.tZeroUtc ?? "-"} ${timing.precision ?? ""}`.trim(),
            reports: reports.map(({ code, severity }) => `${severity}:${code}`),
            record,
            published,
          }),
        ),
      },
      null,
      2,
    ),
  );
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
