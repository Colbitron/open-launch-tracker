import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

// The history runner's command (README, "Generating past missions"):
//
//   pnpm --filter @open-launch-tracker/site history -- \
//     --mission-list <file> --details <folder> --matches <file> \
//     [--launches <folder>] [--output <folder>]
//
// Node runs this file as it is, with its types stripped. The runner itself
// imports the flight-model library, which ships its TypeScript source with
// imports Node cannot resolve, so it is loaded through Vite's module
// runner, as published-files.ts loads the library for the site's build.

type HistoryRunner = typeof import("./history-runner.js");

const USAGE =
  "usage: pnpm --filter @open-launch-tracker/site history -- --mission-list <file> --details <folder> --matches <file> [--launches <folder>] [--output <folder>]";

/** The latest instant a JavaScript date can hold, in seconds since the epoch. */
const LATEST_DATE_SECONDS = 8.64e12;

/** `SOURCE_DATE_EPOCH` where it is set, as for the site's build, or now. */
function publishingInstantMs(): number {
  const epoch = process.env.SOURCE_DATE_EPOCH?.trim();
  if (epoch === undefined || epoch === "") return Date.now();
  const seconds = Number(epoch);
  if (!/^\d+$/.test(epoch) || !(seconds <= LATEST_DATE_SECONDS)) {
    throw new Error(
      `history-runner: SOURCE_DATE_EPOCH must be whole seconds since 1970-01-01T00:00:00Z, got "${epoch}".`,
    );
  }
  return seconds * 1000;
}

async function main(): Promise<number> {
  let values;
  try {
    // pnpm passes on the `--` that separates its own options from the script's.
    const args = process.argv.slice(2);
    ({ values } = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: {
        "mission-list": { type: "string" },
        details: { type: "string" },
        matches: { type: "string" },
        launches: { type: "string" },
        output: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 1;
  }
  const missionList = values["mission-list"];
  const { details, matches } = values;
  if (
    missionList === undefined ||
    details === undefined ||
    matches === undefined
  ) {
    console.error(USAGE);
    return 1;
  }

  const { module: runner } = await runnerImport<HistoryRunner>(
    fileURLToPath(new URL("./history-runner.ts", import.meta.url)),
    {
      configFile: false,
      root: fileURLToPath(new URL(".", import.meta.url)),
      logLevel: "error",
    },
  );
  const output = values.output ?? runner.DEFAULT_OUTPUT_FOLDER;
  try {
    const started = performance.now();
    const report = runner.runHistory({
      missionList,
      details,
      matches,
      ...(values.launches === undefined ? {} : { launches: values.launches }),
      output,
      publishedAtMs: publishingInstantMs(),
    });
    const { counts } = report;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(
      `history-runner: ${String(counts.missions)} missions with a saved detail: ${String(counts.published)} published, ${String(counts.refused)} refused, in ${seconds} s.`,
    );
    if (report.inputs.launches !== null) {
      const { missions, asPlanned, notAsPlanned, lost } =
        counts.launchLibrary2Outcomes;
      console.log(
        `  outcomes from Launch Library 2, on ${String(missions)} published missions: ${String(asPlanned)} as planned, ${String(notAsPlanned)} not as planned, ${String(lost)} lost`,
      );
    }
    for (const [stage, count] of Object.entries(counts.refusedAt)) {
      console.log(`  refused at ${stage}: ${String(count)}`);
    }
    for (const [code, { severity, missions }] of Object.entries(
      counts.byCode,
    )) {
      const each = missions === 1 ? "mission" : "missions";
      console.log(`  ${code} (${severity}): ${String(missions)} ${each}`);
    }
    console.log(`history-runner: wrote ${output}`);
    return 0;
  } catch (error) {
    if (!(error instanceof runner.HistoryRunError)) throw error;
    console.error(error.message);
    return 2;
  }
}

process.exitCode = await main();
