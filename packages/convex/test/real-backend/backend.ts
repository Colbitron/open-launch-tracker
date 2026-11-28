// Starts Convex's local backend on the loopback address, pushes the
// functions to it, and stops it. Nothing here talks to Convex's cloud:
//
// - The backend binary the Convex CLI already downloaded is run directly,
//   rather than through `convex dev`, which asks version.convex.dev for the
//   latest version, and starts the backend with Convex's crash reporting
//   and its usage beacon. Here the beacon is off, the control plane is a
//   refused loopback port, and no crash-reporting address is given.
// - The CLI pushes with `--url` and `--admin-key`, so it selects no cloud
//   deployment, with its crash reporting off (`CI`), and its version and
//   provisioning hosts pointed at a refused loopback port.
// - HOME, for both, is a fresh scratch folder, so this machine's own Convex
//   login and settings are never read.
//
// The functions pushed are those in convex/, copied without crons.ts, so
// that no cron job runs a planner or a watchdog the tests did not start.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../..", import.meta.url));
/** A port nothing listens on, so a request meant for the cloud is refused. */
const REFUSED = "http://127.0.0.1:9";

/**
 * The local backend binary: `CONVEX_LOCAL_BACKEND_BINARY` if set, else the
 * newest one the Convex CLI has downloaded. Never downloads one.
 */
export function findBackendBinary(): string {
  const given = process.env.CONVEX_LOCAL_BACKEND_BINARY;
  if (given !== undefined && given !== "") return given;
  const binaries = join(homedir(), ".cache", "convex", "binaries");
  const versions = existsSync(binaries)
    ? readdirSync(binaries)
        .filter((name) =>
          existsSync(join(binaries, name, "convex-local-backend")),
        )
        .sort()
    : [];
  const newest = versions.at(-1);
  if (newest === undefined) {
    throw new Error(
      `No Convex local backend binary in ${binaries}. Run \`pnpm dev\` once to download one (see "Run it locally without an account" in the README), or set CONVEX_LOCAL_BACKEND_BINARY. This test never downloads it.`,
    );
  }
  return join(binaries, newest, "convex-local-backend");
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") {
          reject(new Error("No port was given."));
        } else resolve(address.port);
      });
    });
  });
}

async function waitUntilRunning(url: string, name: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/instance_name`);
      if (response.ok && (await response.text()) === name) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The local backend did not start at ${url}.`);
}

/** Only what the backend and the CLI need: no Convex settings leak in. */
function scratchEnv(home: string): NodeJS.ProcessEnv {
  return {
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: home,
  };
}

/**
 * Copies convex/ without its cron jobs into `project`, beside links to
 * src/ and node_modules/ so the copies' imports resolve as the originals do.
 */
function copyFunctions(project: string): void {
  const functions = join(project, "convex");
  cpSync(join(PACKAGE, "convex"), functions, {
    recursive: true,
    filter: (source) =>
      !source.endsWith("crons.ts") && !source.includes("_generated"),
  });
  symlinkSync(join(PACKAGE, "src"), join(project, "src"));
  symlinkSync(join(PACKAGE, "node_modules"), join(project, "node_modules"));
  writeFileSync(
    join(project, "convex.json"),
    JSON.stringify({ aiFiles: { enabled: false } }),
  );
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({
      name: "olt-real-backend-test",
      private: true,
      type: "module",
      dependencies: { convex: "*" },
    }),
  );
}

export interface LocalBackend {
  url: string;
  adminKey: string;
  stop: () => Promise<void>;
}

/** Starts a fresh local backend and pushes the functions to it. */
export async function startLocalBackend(): Promise<LocalBackend> {
  const binary = findBackendBinary();
  const scratch = mkdtempSync(join(tmpdir(), "olt-real-backend-"));
  const home = join(scratch, "home");
  const data = join(scratch, "data");
  const project = join(scratch, "project");
  for (const folder of [home, data, project]) {
    mkdirSync(folder, { recursive: true });
  }
  const name = "olt-real-backend-test";
  const secret = randomBytes(32).toString("hex");
  let backend: ChildProcess | null = null;
  let exited: Promise<void> = Promise.resolve();
  // Stops the backend if it was started, and deletes the scratch folder.
  const stop = async () => {
    if (backend?.exitCode === null && backend.signalCode === null) {
      backend.kill("SIGTERM");
      await exited;
    }
    rmSync(scratch, { recursive: true, force: true });
  };
  // Everything that can throw comes after the scratch folder exists, so a
  // failure anywhere stops what was started and deletes the folder.
  try {
    const keygen = spawnSync(
      binary,
      [
        "keygen",
        "admin-key",
        "--instance-name",
        name,
        "--instance-secret",
        secret,
      ],
      { env: scratchEnv(home), encoding: "utf8" },
    );
    if (keygen.status !== 0) {
      throw new Error(`Could not make an admin key: ${keygen.stderr}`);
    }
    const adminKey = keygen.stdout.trim();
    const port = await freePort();
    const sitePort = await freePort();
    const url = `http://127.0.0.1:${String(port)}`;
    const started = spawn(
      binary,
      [
        "--interface",
        "127.0.0.1",
        "--port",
        String(port),
        "--site-proxy-port",
        String(sitePort),
        "--disable-beacon",
        "--control-plane-url",
        REFUSED,
        "--instance-name",
        name,
        "--instance-secret",
        secret,
        "--local-storage",
        join(data, "storage"),
        join(data, "convex_local_backend.sqlite3"),
      ],
      { cwd: data, env: scratchEnv(home), stdio: "ignore" },
    );
    backend = started;
    exited = new Promise<void>((resolve) => {
      started.once("exit", () => {
        resolve();
      });
    });
    // Never left running, even if the test run dies.
    process.once("exit", () => started.kill("SIGTERM"));
    await waitUntilRunning(url, name);
    copyFunctions(project);
    const cli = join(
      dirname(createRequire(import.meta.url).resolve("convex/package.json")),
      "bin",
      "main.js",
    );
    const push = spawnSync(
      process.execPath,
      [
        cli,
        "dev",
        "--once",
        "--url",
        url,
        "--admin-key",
        adminKey,
        "--typecheck",
        "disable",
      ],
      {
        cwd: project,
        env: {
          ...scratchEnv(home),
          CI: "1",
          CONVEX_PROVISION_HOST: REFUSED,
          CONVEX_VERSION_API_ORIGIN: REFUSED,
        },
        encoding: "utf8",
      },
    );
    if (push.status !== 0) {
      throw new Error(
        `Pushing the functions failed:\n${push.stdout}\n${push.stderr}`,
      );
    }
    return { url, adminKey, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
