import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Imports the history runner's records into Convex's table of history
// records, run by hand (README, "History records"):
//
//   pnpm --filter @open-launch-tracker/convex import-history -- <the runner's output folder>
//
// The folder is what packages/site/history-runner.ts writes (the site's
// README, "Generating past missions"): `report.json`, and the record of
// every mission it published in `missions/<mission id>.json`. Every record
// the report lists as published must be there, and nothing else; then each
// is sent, as written, to `historyRecords:importRecords` through
// `pnpm exec convex run`, on the deployment the Convex CLI chooses from
// this package's folder, a few at a time, so that each command line stays
// under 100 KB. It prints what was imported, replaced, unchanged and
// refused, and what the table holds that the folder does not.
//
// A relative folder is taken from the folder pnpm was run in
// (`INIT_CWD`, which pnpm sets), not from this package's, so the command
// works as written from the repository's root.
//
// It exits 0 once every batch was sent, whatever was refused; 1 for a
// wrong option; 2 for a folder it cannot read as the runner's output,
// before it sends anything; and 3 when a batch failed midway, after
// printing what the batches sent before it gave. Each batch is a
// transaction of its own, so a batch that failed stored all its records
// or none, and running the command again sends every record again,
// changing no row already imported. It reads SpaceX-derived material: keep the folder
// outside the repository.
//
// Node runs this file as it is, with its types stripped.

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/convex import-history -- <the history runner's output folder>";

/** The most bytes of arguments one `convex run` is given, below Linux's 128 KiB for one argument. */
export const MAX_BATCH_ARGUMENT_BYTES = 96_000;

export interface RecordFile {
  missionId: string;
  /** The file within the folder, such as `missions/crew11.json`. */
  file: string;
  text: string;
}

export interface RunnerOutput {
  reportSha256: string;
  records: RecordFile[];
}

export class NotRunnerOutput extends Error {}

/**
 * The runner's output in `folder`: its report's SHA-256, and each record
 * the report lists as published, read as written. Throws
 * `NotRunnerOutput` for a folder that is not the runner's, or whose
 * records and report do not agree.
 */
export function readRunnerOutput(folder: string): RunnerOutput {
  const reportPath = path.join(folder, "report.json");
  let reportBytes: Buffer;
  try {
    reportBytes = readFileSync(reportPath);
  } catch (error) {
    throw new NotRunnerOutput(
      `${reportPath} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let report: {
    writtenBy?: unknown;
    missions?: { link?: unknown; outcome?: unknown; record?: unknown }[];
  };
  try {
    report = JSON.parse(reportBytes.toString("utf8")) as typeof report;
  } catch {
    throw new NotRunnerOutput(`${reportPath} is not JSON`);
  }
  if (report.writtenBy !== "packages/site/history-runner.ts") {
    throw new NotRunnerOutput(
      `${reportPath} was not written by the history runner (its writtenBy is ${JSON.stringify(report.writtenBy ?? null)})`,
    );
  }
  if (!Array.isArray(report.missions)) {
    throw new NotRunnerOutput(`${reportPath} lists no missions`);
  }
  const listed = new Set<string>();
  for (const mission of report.missions) {
    if (mission.outcome !== "published") continue;
    if (
      typeof mission.record !== "string" ||
      !/^missions\/[^/]+\.json$/.test(mission.record)
    ) {
      throw new NotRunnerOutput(
        `${reportPath} gives the published mission ${JSON.stringify(mission.link ?? null)} no record in missions/`,
      );
    }
    listed.add(mission.record);
  }
  const missionsFolder = path.join(folder, "missions");
  let names: string[];
  try {
    names = readdirSync(missionsFolder);
  } catch (error) {
    throw new NotRunnerOutput(
      `${missionsFolder} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const found = new Set(names.map((name) => `missions/${name}`));
  const extra = [...found].filter((file) => !listed.has(file)).sort();
  const missing = [...listed].filter((file) => !found.has(file)).sort();
  if (extra.length > 0 || missing.length > 0) {
    throw new NotRunnerOutput(
      `the records in ${missionsFolder} are not those its report lists as published:${extra.length > 0 ? ` not listed, ${extra.join(", ")};` : ""}${missing.length > 0 ? ` missing, ${missing.join(", ")}` : ""}`,
    );
  }
  const records = [...listed].sort().map((file) => {
    const full = path.join(folder, file);
    if (!lstatSync(full).isFile()) {
      throw new NotRunnerOutput(`${full} is not a plain file`);
    }
    return {
      missionId: path.basename(file, ".json"),
      file,
      text: readFileSync(full, "utf8"),
    };
  });
  return {
    reportSha256: createHash("sha256").update(reportBytes).digest("hex"),
    records,
  };
}

/** The records in batches whose arguments are at most `MAX_BATCH_ARGUMENT_BYTES` as JSON, or one record alone where it is larger. */
export function batches(
  records: readonly RecordFile[],
  reportSha256: string,
  maxBytes = MAX_BATCH_ARGUMENT_BYTES,
): RecordFile[][] {
  const size = (batch: readonly RecordFile[]) =>
    Buffer.byteLength(JSON.stringify({ records: batch, reportSha256 }));
  const out: RecordFile[][] = [];
  let current: RecordFile[] = [];
  for (const record of records) {
    if (current.length > 0 && size([...current, record]) > maxBytes) {
      out.push(current);
      current = [];
    }
    current.push(record);
  }
  if (current.length > 0) out.push(current);
  return out;
}

export interface ImportResult {
  missionId: string;
  file: string;
  outcome: "imported" | "replaced" | "unchanged" | "refused";
  reason: string | null;
  sha256: string;
}

/** Calls `historyRecords:importRecords`; the command line's, or the tests'. */
export type ImportCall = (args: {
  records: RecordFile[];
  reportSha256: string;
}) => Promise<{ results: ImportResult[] }>;

/** Imports every record of the runner's output, batch by batch, and returns what became of each. */
export async function importOutput(
  output: RunnerOutput,
  call: ImportCall,
): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const batch of batches(output.records, output.reportSha256)) {
    const answer = await call({
      records: batch,
      reportSha256: output.reportSha256,
    });
    results.push(...answer.results);
  }
  return results;
}

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

/** Runs a function on the deployment the Convex CLI chooses from this package's folder, and returns what it gave. */
function convexRun(name: string, args: unknown): unknown {
  const run = spawnSync(
    "pnpm",
    ["exec", "convex", "run", name, JSON.stringify(args)],
    { cwd: PACKAGE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(
      `convex run ${name} failed (exit ${String(run.status)}):\n${run.stderr}`,
    );
  }
  return JSON.parse(run.stdout) as unknown;
}

async function main(argv: readonly string[]): Promise<number> {
  const given = argv.filter((arg) => arg !== "--");
  const [folder, ...rest] = given;
  if (folder === undefined || rest.length > 0 || folder.startsWith("-")) {
    console.error(USAGE);
    return 1;
  }
  let output: RunnerOutput;
  try {
    output = readRunnerOutput(
      path.resolve(process.env.INIT_CWD ?? process.cwd(), folder),
    );
  } catch (error) {
    if (error instanceof NotRunnerOutput) {
      console.error(`import-history: ${error.message}; nothing was sent`);
      return 2;
    }
    throw error;
  }
  const total = batches(output.records, output.reportSha256).length;
  console.error(
    `import-history: ${String(output.records.length)} records, report ${output.reportSha256}, in ${String(total)} batches`,
  );
  const results: ImportResult[] = [];
  let sentBatches = 0;
  const counts = { imported: 0, replaced: 0, unchanged: 0, refused: 0 };
  const printResults = () => {
    for (const result of results) {
      counts[result.outcome] += 1;
      if (result.outcome !== "unchanged") {
        console.log(
          `${result.outcome}\t${result.missionId}${result.reason === null ? "" : `\t${result.reason}`}`,
        );
      }
    }
  };
  try {
    await importOutput(output, (args) => {
      const answer = convexRun("historyRecords:importRecords", args) as {
        results: ImportResult[];
      };
      results.push(...answer.results);
      sentBatches += 1;
      return Promise.resolve(answer);
    });
  } catch (error) {
    printResults();
    console.log(
      JSON.stringify({ ...counts, batchesSent: sentBatches, batches: total }),
    );
    console.error(
      `import-history: stopped midway, after ${String(sentBatches)} of ${String(total)} batches, ${String(results.length)} of ${String(output.records.length)} records answered as above; the batch that failed stored all its records or none, as one transaction. Run the command again: what was imported is unchanged. ${error instanceof Error ? error.message : String(error)}`,
    );
    return 3;
  }
  printResults();
  const status = convexRun("historyRecords:status", {}) as {
    counts: Record<string, number>;
    missions: { missionId: string }[];
  };
  const sent = new Set(output.records.map(({ missionId }) => missionId));
  const notInFolder = status.missions
    .map(({ missionId }) => missionId)
    .filter((missionId) => !sent.has(missionId));
  for (const missionId of notInFolder) {
    console.log(`kept, not in this folder\t${missionId}`);
  }
  console.log(
    JSON.stringify({
      ...counts,
      keptNotInThisFolder: notInFolder.length,
      table: status.counts,
    }),
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
