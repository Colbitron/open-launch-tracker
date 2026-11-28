import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

// Runs the status composer (src/status-composer/) over tables exported from
// a deployment, as `statusComposer:compose` runs it over what the stores
// hold (README, "The status composer"):
//
//   pnpm --filter @open-launch-tracker/convex compose-status -- \
//     --tables <folder> [--details <folder>] [--generated-at <ISO 8601 instant>] \
//     [--present <ISO 8601 instant>]... [--around-t-zero] [--launch-library-2-read-at-present] [--full]
//
// --tables holds spacexFileStates, spacexMissionList, spacexCountdown,
// spacexCountdownSightings, spacexMissionDetails, launchLibrary2Launches
// and launchLibrary2QueryStates, each `<table>.jsonl` as `convex data
// <table> --format jsonLines` writes it. --details is a folder of saved
// mission details, as for run-generation, since an export of today's
// development deployment holds none. The records are generated once, at
// --generated-at (the newest sighting's answer unless given), as the
// generation job would have kept them then; the composer then runs at each
// --present (the same instant unless given) and, with --around-t-zero, at
// 30 seconds before each mission's T-zero, 30 seconds after it and a day
// after it, from the record's T-zero.
//
// --launch-library-2-read-at-present is a what-if, and the output says so:
// it takes the matched launch's query as having answered again at each
// present, with the same answer, so that the composer can be seen where a
// fresh read would leave it. The sightings are never moved.
//
// It fetches nothing and writes nothing. What it prints is made from
// SpaceX's and Launch Library 2's data: keep it outside the repository,
// beyond a short quotation.

type Generation = typeof import("../src/generation/index.js");
type DataFolder = typeof import("../src/publisher/data-folder.js");
type SpaceX = typeof import("../src/spacex/index.js");
type LiveTiming = typeof import("../src/live-timing/index.js");
type Composer = typeof import("../src/status-composer/index.js");
type StoredListEntry = import("../src/generation/index.js").StoredListEntry;
type StoredLaunch = import("../src/generation/index.js").StoredLaunch;
type StoredDetail = import("../src/generation/index.js").StoredDetail;
type CountdownEntry = import("../src/spacex/index.js").CountdownEntry;
type Sighting = import("../src/live-timing/index.js").CountdownSighting;
type ComposerAnswer = import("../src/status-composer/index.js").ComposerAnswer;

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/convex compose-status -- --tables <folder> [--details <folder>] [--generated-at <instant>] [--present <instant>]... [--around-t-zero] [--launch-library-2-read-at-present] [--full]";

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

function rows(folder: string, table: string): Record<string, unknown>[] {
  return readFileSync(path.join(folder, `${table}.jsonl`), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const iso = (ms: number) => new Date(ms).toISOString();
const instant = (text: string, flag: string) => {
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw new Error(`${flag} ${text} is not an instant`);
  return ms;
};

/** One line per field, then the alerts and the project's choices. */
function summary(answer: ComposerAnswer): string[] {
  const lines: string[] = [];
  if (answer.outcome === "refused") {
    lines.push(`    refused: ${answer.code}: ${answer.message}`);
  } else {
    lines.push(`    status file: ${answer.text}`);
    for (const field of answer.account.fields) {
      lines.push(`    ${field.field} = ${field.value}: ${field.why}`);
    }
  }
  const { interpreter } = answer.account;
  lines.push(
    `    interpreter: liftoff ${interpreter.liftoff}; rules [${interpreter.rules.join(", ")}]; not used [${interpreter.sourcesNotUsed.map(({ source, reason }) => `${source}: ${reason}`).join("; ")}]; not recognized ${interpreter.notRecognized === null ? "none" : `${interpreter.notRecognized.source}: ${interpreter.notRecognized.reason}`}`,
  );
  if (answer.account.record !== null) {
    lines.push(`    record: ${answer.account.record.note}`);
    lines.push(
      `    the library alone, from the record's T-zero: ${answer.account.record.libraryLifecycleFromRecordTZero}`,
    );
  }
  lines.push(
    `    to alert: [${answer.account.toAlert.map(({ kind }) => kind).join(", ")}]; project's choices: [${answer.account.projectChoices.join(", ")}]`,
  );
  return lines;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const { values } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      tables: { type: "string" },
      details: { type: "string" },
      "generated-at": { type: "string" },
      present: { type: "string", multiple: true },
      "around-t-zero": { type: "boolean" },
      "launch-library-2-read-at-present": { type: "boolean" },
      full: { type: "boolean" },
    },
  });
  if (values.tables === undefined) throw new Error(USAGE);
  const tables = values.tables;

  const [generation, dataFolder, spacex, liveTiming, composer] =
    await Promise.all([
      load<Generation>("../src/generation/index.ts"),
      load<DataFolder>("../src/publisher/data-folder.ts"),
      load<SpaceX>("../src/spacex/index.ts"),
      load<LiveTiming>("../src/live-timing/index.ts"),
      load<Composer>("../src/status-composer/index.ts"),
    ]);

  const states = rows(tables, "spacexFileStates");
  const stateOf = (file: string, link: string | null = null) =>
    states.find((state) => state.file === file && state.link === link);
  const complete = (state: Record<string, unknown> | undefined) =>
    state !== undefined &&
    typeof state.storedVersion === "number" &&
    state.pendingStore === null &&
    state.batchInProgress === null;
  const fetchedAt = (state: Record<string, unknown> | undefined) =>
    (state?.storedFetchedAt as number | null | undefined) ?? null;
  const listState = stateOf("missionList");
  const countdownState = stateOf("countdown");
  if (!complete(listState) || listState === undefined) {
    throw new Error("the tables hold no completely stored mission list");
  }

  const entries: StoredListEntry[] = rows(tables, "spacexMissionList").map(
    (doc) => ({
      link: doc.link as string,
      occurrence: doc.occurrence as number,
      listed: doc.listed as boolean,
      entry: doc.entry as StoredListEntry["entry"],
    }),
  );
  const countdownRows = rows(tables, "spacexCountdown");
  const countdown =
    complete(countdownState) && countdownState !== undefined
      ? {
          version: countdownState.storedVersion as number,
          fetchedAt: fetchedAt(countdownState),
          entries: countdownRows
            .filter((doc) => doc.listed === true)
            .map((doc) => doc.entry as CountdownEntry),
        }
      : null;
  const launchRows = rows(tables, "launchLibrary2Launches");
  const launches: StoredLaunch[] = launchRows.map((doc) => ({
    launchId: doc.launchId as string,
    changedAt: doc.changedAt as number,
    launch: doc.launch as StoredLaunch["launch"],
  }));
  const queryStates = rows(tables, "launchLibrary2QueryStates");
  if (rows(tables, "spacexMissionDetails").length > 0) {
    throw new Error(
      "the tables hold mission details, which this script does not read; pass them as --details instead",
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
        continue;
      }
      details.set(json.missionId, {
        version: 0,
        changedAt: 0,
        detail: read.value,
      });
    }
  }

  // The sightings, resolved as interpret-countdown-export resolves them:
  // only those whose raw answer is the stored content's.
  const sightingRows = rows(tables, "spacexCountdownSightings");
  const generatedAtMs =
    values["generated-at"] === undefined
      ? Math.max(...sightingRows.map((row) => row.answeredAt as number))
      : instant(values["generated-at"], "--generated-at");
  const storedVersion =
    countdownState?.storedSha256 != null && complete(countdownState)
      ? (countdownState.storedVersion as number)
      : null;
  const storedRawAnswer =
    storedVersion === null
      ? undefined
      : sightingRows.find((row) => row.triedAt === storedVersion)?.rawAnswerId;
  const listedEntries = new Map(
    countdownRows
      .filter((row) => row.listed === true)
      .map((row) => [row.correlationId as string, row.entry as CountdownEntry]),
  );

  // The records, as the generation job would have kept them at --generated-at.
  const references = dataFolder.generationReferences();
  const result = await generation.generateUpcoming(
    {
      presentMs: generatedAtMs,
      missionList: {
        version: listState.storedVersion as number,
        readInFull: listState.storedSha256 !== null,
        fetchedAt: fetchedAt(listState),
        entries,
      },
      countdown,
      launches,
      details,
      heldMatches: null,
    },
    references,
    (text) => Promise.resolve(`${String(text.length)} characters`),
  );

  const fixed = values.present?.map((text) => instant(text, "--present")) ?? [];
  const whatIf = values["launch-library-2-read-at-present"] === true;
  console.log(
    `records generated at ${iso(generatedAtMs)}; ${String(sightingRows.length)} sightings, ${String(sightingRows.filter((row) => storedRawAnswer != null && row.rawAnswerId === storedRawAnswer).length)} resolved${whatIf ? "; WHAT-IF: Launch Library 2's query taken as answering again, with the same answer, at each present" : ""}`,
  );
  const full: unknown[] = [];
  for (const mission of result.missions) {
    const listed = entries.find(
      ({ link, listed: isListed }) => link === mission.link && isListed,
    );
    const correlationId = listed?.entry.correlationId ?? null;
    const countdownRow = countdownRows.find(
      (row) => row.correlationId === correlationId,
    );
    const match = result.matching.matches.find(
      ({ link }) => link === mission.link,
    );
    const launchRow = launchRows.find(
      (row) => row.launchId === match?.launchId,
    );
    const queryAnsweredAt =
      launchRow === undefined
        ? null
        : fetchedAt(
            queryStates.find((state) => state.query === launchRow.changedIn),
          );
    const record =
      mission.recordText === null
        ? null
        : {
            text: mission.recordText,
            sha256: `${String(mission.recordText.length)} characters`,
            runId: "export-run",
            firstMadeAt: generatedAtMs,
            lastMadeAt: generatedAtMs,
            timing: mission.timing,
            inputs: { fetchedAt: mission.inputs.fetchedAt },
          };
    const generated = {
      latest: {
        runId: "export-run",
        at: generatedAtMs,
        presentMs: generatedAtMs,
        outcome: mission.outcome,
        timing: mission.timing,
        inputs: {
          fetchedAt: mission.inputs.fetchedAt,
          launch: match === undefined ? null : { launchId: match.launchId },
        },
      },
      notConsidered: null,
      record,
    };
    const recordTZeroMs =
      mission.timing.tZeroUtc === null
        ? null
        : Date.parse(mission.timing.tZeroUtc);
    const presents = [
      ...(fixed.length === 0 ? [generatedAtMs] : fixed),
      ...(values["around-t-zero"] === true && recordTZeroMs !== null
        ? [
            recordTZeroMs - 30_000,
            recordTZeroMs + 30_000,
            recordTZeroMs + 86_400_000,
          ]
        : []),
    ];
    console.log("");
    console.log(
      `${mission.link}: generation ${mission.outcome}, record T-zero ${mission.timing.tZeroUtc ?? "none"} (${mission.timing.source}, ${mission.timing.precision ?? "-"}); Launch Library 2 ${launchRow === undefined ? "not matched" : `${(launchRow.launch as { status: { name: string } }).status.name}, query last answered ${queryAnsweredAt === null ? "never" : iso(queryAnsweredAt)}`}`,
    );
    for (const presentMs of presents) {
      const sightings: Sighting[] = sightingRows.map((row) => {
        const base = {
          triedAt: row.triedAt as number,
          outcomeKind: row.outcomeKind as string,
        };
        return storedRawAnswer != null &&
          row.rawAnswerId === storedRawAnswer &&
          correlationId !== null
          ? { ...base, entry: listedEntries.get(correlationId) ?? null }
          : base;
      });
      const lastReadAtMs = whatIf ? presentMs : queryAnsweredAt;
      const timing = liveTiming.interpretTiming({
        presentMs,
        countdown: {
          stored:
            countdownRow === undefined
              ? null
              : {
                  entry: countdownRow.entry as CountdownEntry,
                  listed: countdownRow.listed as boolean,
                },
          sightings,
        },
        launchLibrary2:
          launchRow === undefined || lastReadAtMs === null
            ? null
            : {
                launch: launchRow.launch as StoredLaunch["launch"],
                lastReadAtMs,
              },
      });
      const answer = composer.composeStatus({
        missionId: mission.link,
        presentMs,
        generated,
        timing,
        sourcesLastAnsweredMs: {
          "spacex-countdown": fetchedAt(countdownState),
          "spacex-mission-list": fetchedAt(listState),
          "spacex-mission-detail": fetchedAt(
            stateOf("missionDetail", mission.link),
          ),
          "launch-library-2": lastReadAtMs,
        },
        settings: null,
        previousText: null,
      });
      console.log(`  at ${iso(presentMs)}: ${answer.outcome}`);
      for (const line of summary(answer)) console.log(line);
      full.push({ link: mission.link, presentUtc: iso(presentMs), answer });
    }
  }
  if (values.full === true) {
    console.log("");
    console.log(JSON.stringify(full, null, 2));
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
