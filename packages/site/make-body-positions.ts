import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// Writes the Moon's positions over every mission written by hand,
// data/body-positions/<mission id>.json, from NASA/JPL Horizons' tables of
// the Moon (301) from Earth's center, which it asks Horizons for:
//
//   pnpm --filter @open-launch-tracker/site body-positions -- \
//     [<mission id> …] [--force] [--dry-run] [--cache <folder>]
//     [--horizons-job-off]
//
// With no mission id, every record of data/missions/. For each mission it
// asks for one table, from 14 days before T-zero to 14 days past the
// mission's end, every six hours (body-positions-file.ts), and, where
// neither the record nor the mission's Tracked positions give Earth's
// orientation at T-zero, three reads of the Moon at T-zero from points on
// the WGS 84 ellipsoid. A mission whose file is already of the record's
// T-zero and that span is skipped, and nothing is asked for it, unless
// --force is given; so after a launch slips only that mission is asked
// for again. A file that only falls short of the span, as Roman's does
// while its path grows, is carried on: only the rest is asked for, from
// two steps before its end, and the states fetched again must match it.
// --force asks for the whole table, and asks Horizons for it again even
// where an answer is kept. --dry-run prints the addresses it would ask
// for, and asks nothing.
//
// Nothing is asked of Horizons, for any mission, unless --horizons-job-off
// says the Convex Horizons job is not fetching: its HORIZONS_FETCHING is
// off and any run it started has finished. JPL asks for one request at a
// time from a client, whatever it asks for, and the job asks for Roman's
// tables on its own schedule. Without the flag the command says what it
// would ask, and stops before asking; answers kept in the cache are used
// either way.
//
// Horizons' terms of use (https://ssd-api.jpl.nasa.gov/) are kept: one
// request at a time, 5 s apart, with this command's own User-Agent; no
// redirect followed; on any answer but 200, a rate limit among them, or
// text that is not a table, the run stops with no further request, as
// docs/spec/data-sources.md asks of every source. Every answer that is a
// table is kept in the cache folder, by its address, with `.url` and
// `.meta` (`fetched <instant>`) beside it, and is read from there ever
// after: no address is asked twice, but for the table with --force, whose
// kept answer is replaced. A kept answer that
// is not a table is deleted, and said so. The cache is
// packages/site/node_modules/.cache/horizons/ unless --cache names another.
//
// Node runs this file as it is, with its types stripped. What makes the
// file, body-positions-file.ts, imports the flight-model library, which
// Node cannot load as it is, so it is loaded through Vite's module runner,
// as make-tracked-positions.ts loads its module.

type BodyPositionsFile = typeof import("./body-positions-file.js");
type FetchedTable = import("./body-positions-file.js").FetchedTable;

// The project's repository, where its issues are: the contact Horizons'
// terms ask for. No person's name or address.
const USER_AGENT =
  "open-launch-tracker-body-positions/1.0 (+https://github.com/Colbitron/open-launch-tracker)";
const PAUSE_MS = 5_000;
const TIMEOUT_MS = 60_000;

const siteFolder = fileURLToPath(new URL(".", import.meta.url));
const dataFile = (path: string) =>
  fileURLToPath(new URL(`../../data/${path}`, import.meta.url));

const usage =
  "usage: pnpm --filter @open-launch-tracker/site body-positions -- [<mission id> …] [--force] [--dry-run] [--cache <folder>] [--horizons-job-off]";
const args = process.argv.slice(2);
const given = args[0] === "--" ? args.slice(1) : args;
let force = false;
let dryRun = false;
let jobOff = false;
let cacheFolder = join(siteFolder, "node_modules/.cache/horizons");
const named: string[] = [];
for (let index = 0; index < given.length; index += 1) {
  const arg = given[index] ?? "";
  if (arg === "--force") force = true;
  else if (arg === "--dry-run") dryRun = true;
  else if (arg === "--horizons-job-off") jobOff = true;
  else if (arg === "--cache" && given[index + 1] !== undefined) {
    cacheFolder = resolve(process.env.INIT_CWD ?? ".", given[index + 1] ?? "");
    index += 1;
  } else if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(arg)) named.push(arg);
  else {
    console.error(usage);
    process.exit(1);
  }
}

const handWritten = readdirSync(dataFile("missions"))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -".json".length))
  .sort();
const unknown = named.filter((id) => !handWritten.includes(id));
if (unknown.length > 0) {
  console.error(
    `${unknown.join(", ")}: no such record in data/missions/\n${usage}`,
  );
  process.exit(1);
}
const missionIds = named.length > 0 ? named : handWritten;

const { module } = await runnerImport<BodyPositionsFile>(
  "./body-positions-file.ts",
  { configFile: false, root: siteFolder, logLevel: "error" },
);

const json = (name: string): unknown =>
  JSON.parse(readFileSync(dataFile(name), "utf8"));

/** Where an address's answer is kept: a name from the address's SHA-256. */
function cachePaths(address: string) {
  const stem = join(
    cacheFolder,
    createHash("sha256").update(address).digest("hex").slice(0, 24),
  );
  return { text: `${stem}.txt`, url: `${stem}.url`, meta: `${stem}.meta` };
}

type Request = Parameters<BodyPositionsFile["answerProblem"]>[0];

/**
 * An answer kept from an earlier run, if there is one that is what the
 * address asked for (`answerProblem`). One that is not is deleted, and said
 * so, so that it is asked for again rather than reused; with --dry-run it
 * is only said, and nothing is deleted.
 */
function cached(request: Request, address: string): FetchedTable | undefined {
  const paths = cachePaths(address);
  if (!existsSync(paths.text)) return undefined;
  if (readFileSync(paths.url, "utf8").trim() !== address) {
    throw new Error(`${paths.url} is of another address than ${address}`);
  }
  const text = readFileSync(paths.text, "utf8");
  const problem = module.answerProblem(request, address, text);
  if (problem !== undefined) {
    if (dryRun) {
      console.log(
        `  the kept answer for ${address} is not what was asked, and would be deleted and asked for again: ${problem}`,
      );
      return undefined;
    }
    for (const path of Object.values(paths)) rmSync(path, { force: true });
    console.log(
      `  the kept answer for ${address} is not what was asked, so it is deleted and asked for again: ${problem}`,
    );
    return undefined;
  }
  const fetched = /^fetched (\S+)$/m.exec(
    readFileSync(paths.meta, "utf8"),
  )?.[1];
  if (fetched === undefined) {
    throw new Error(`${paths.meta} has no line "fetched <instant>"`);
  }
  return { url: address, fetched, text };
}

let asked = 0;

/**
 * Asks Horizons for one address, once, and keeps the answer if it is what
 * the address asked for (`answerProblem`). Any answer but 200, a rate
 * limit (429) and a service unavailable (503) among them, or one that is
 * not what was asked, stops the run with no further request (docs/spec/data-sources.md, "Rules for every source").
 */
async function ask(request: Request, address: string): Promise<FetchedTable> {
  if (asked > 0) await sleep(PAUSE_MS);
  asked += 1;
  const fetched = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const response = await fetch(address, {
    headers: { "User-Agent": USER_AGENT },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  console.log(`  ${String(response.status)} ${address}`);
  if (response.status !== 200) {
    throw new Error(
      `Horizons answered ${String(response.status)} ${response.statusText} for ${address}${response.status === 429 ? ", a rate limit" : ""}; the run stops here, with no further request. ${text.slice(0, 300)}`,
    );
  }
  // Its target and span checked now, so that a wrong answer stops the run
  // before anything more is asked.
  const problem = module.answerProblem(request, address, text);
  if (problem !== undefined) {
    throw new Error(
      `${problem}; it is not kept, and the run stops here, with no further request.`,
    );
  }
  const paths = cachePaths(address);
  mkdirSync(cacheFolder, { recursive: true });
  writeFileSync(paths.text, text);
  writeFileSync(paths.url, `${address}\n`);
  writeFileSync(
    paths.meta,
    `fetched ${fetched}\nstatus 200\nuser-agent ${USER_AGENT}\n`,
  );
  return { url: address, fetched, text };
}

const requests = missionIds.map((missionId) => {
  const trackedPath = `tracked-positions/${missionId}.json`;
  const output = dataFile(`body-positions/${missionId}.json`);
  const held = existsSync(output) ? readFileSync(output, "utf8") : undefined;
  // Only what the file held is missing is asked for, unless --force asks
  // for the whole table.
  const request = module.bodyPositionsRequest(
    missionId,
    {
      record: json(`missions/${missionId}.json`),
      eventNames: json("event-names.json"),
      sites: json("sites.json"),
      ...(existsSync(dataFile(trackedPath))
        ? { tracked: json(trackedPath) }
        : {}),
    },
    force ? undefined : held,
  );
  const current = held !== undefined && module.isCurrent(request, held);
  return { request, output, held, skip: current && !force };
});

/**
 * The answer to use for an address: the one kept, but never for the table
 * with --force, which is asked for again and its kept answer replaced.
 */
const reused = (request: Request, address: string) =>
  force && address === request.tableAddress
    ? undefined
    : cached(request, address);

/** The addresses Horizons would be asked for, none of them kept. */
const toAsk: string[] = [];
for (const { request, skip } of requests) {
  const span = `${new Date(request.startMs).toISOString()} to ${new Date(request.stopMs).toISOString()}${request.carriesOn ? `, carrying on the file held from ${new Date(request.tableStartMs).toISOString()}` : ""}, the mission's end ${new Date(request.endMs).toISOString()} (${request.endIs}); Earth's orientation from ${request.orientation.kind}`;
  console.log(`${request.missionId}: ${span}`);
  if (skip) {
    console.log("  current: skipped, nothing asked");
    continue;
  }
  for (const address of request.addresses) {
    const kept = reused(request, address) !== undefined;
    if (!kept) toAsk.push(address);
    console.log(
      `  ${kept ? "cached" : jobOff ? "ask" : "would ask, with --horizons-job-off"} ${address}`,
    );
  }
}
const needsFlag =
  toAsk.length > 0 && !jobOff
    ? `${String(toAsk.length)} address${toAsk.length === 1 ? "" : "es"} above would be asked of Horizons, which needs --horizons-job-off: switch the Convex Horizons job's HORIZONS_FETCHING off, wait for any run it started to finish (a run holds the job for at most 9 minutes), then run this again with --horizons-job-off, and switch HORIZONS_FETCHING back on after (data/README.md).`
    : undefined;
if (dryRun) {
  if (needsFlag !== undefined) console.log(needsFlag);
  process.exit(0);
}
if (needsFlag !== undefined) {
  console.error(`Nothing was asked. ${needsFlag}`);
  process.exit(1);
}

for (const { request, output, held, skip } of requests) {
  if (skip) continue;
  console.log(request.missionId);
  const answers: FetchedTable[] = [];
  for (const address of request.addresses) {
    answers.push(reused(request, address) ?? (await ask(request, address)));
  }
  const text = module.bodyPositionsFile(request, answers, held);
  writeFileSync(output, text);
  console.log(`  ${output}: ${String(Buffer.byteLength(text))} bytes`);
}
