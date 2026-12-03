import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createServer, runnerImport } from "vite";
import type { Plugin } from "vite";

// Makes the home page's prepared pictures of Earth
// (static/imagery/earth-pictures-2/, whose note says what they are), one
// for each place of the Sun overhead in the set, with the site's own 3D
// view in headless Chrome:
//
//   pnpm --filter @open-launch-tracker/site earth-pictures [--only <name>] [--missing]
//
// --missing makes only the pictures not yet in the folder, as after a run
// that was stopped.
//
// To try another size or quality without touching the set: --size
// <pixels>, --quality <1 to 100> and --out <folder>.
//
// It runs Vite's dev server for the site with one page more,
// /dev/earth-picture/ (src/lib/3d-view/earth-picture-page.ts), opens it in
// Chrome once for each picture, and writes what the page gives back. Chrome
// is found at CHROME, or where macOS or Linux installs it. Run it on a
// computer with a graphics processor: Chrome's software WebGL draws the
// same pictures, far more slowly. Nothing here reaches beyond this
// computer: the imagery is the site's own levels 0 to 3.
//
// The pictures depend on the camera, the look of the globe and the
// imagery, so make them again when any of those changes, into a new
// folder (earth-pictures-3, and so on), and point the home page there
// (src/lib/home/HomeEarth.svelte, PICTURES): a picture's address never
// changes what it holds, because browsers keep the pictures for a year.

const siteFolder = fileURLToPath(new URL(".", import.meta.url));

// The home page's own view of Earth, through Vite's module runner, as
// make-vehicle-models.ts loads the site's code.
type EarthView = typeof import("./src/lib/home/earth-view.js");
const { module: earthView } = await runnerImport<EarthView>(
  "./src/lib/home/earth-view.ts",
  { configFile: false, root: siteFolder, logLevel: "error" },
);
const {
  pictureName,
  PICTURE_SUN_LATITUDES,
  PICTURE_SUN_LONGITUDES,
  sunOverhead,
} = earthView;
const FOLDER = "earth-pictures-2";
/** The side of each picture, in pixels, and the folder of the set it is in. */
const SIZE_DEFAULT = 1200;

const args = process.argv.slice(2);
const option = (name: string) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const only = option("--only");
const outFolder =
  option("--out") ??
  path.join(siteFolder, "static", "imagery", FOLDER, String(SIZE_DEFAULT));

/**
 * The side of each picture, in pixels, and the AVIF encoder's quality and
 * effort, as chosen by trial (the pictures' note). Chrome draws each
 * picture and gives it back as a PNG; sharp encodes it.
 */
const SIZE = Number(option("--size") ?? String(SIZE_DEFAULT));
const QUALITY = Number(option("--quality") ?? "50");
const EFFORT = 6;

const CHROME_PATHS = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

/**
 * A moment in 2027 when the Sun is overhead at a latitude and longitude of
 * the set, to the minute: the first day of the year whose noon declination
 * is nearest the latitude, then the minute of that day nearest the
 * longitude. The year is fixed so that the same moments are drawn each
 * time.
 */
function momentFor(latitudeDeg: number, longitudeDeg: number): number {
  const yearStart = Date.UTC(2027, 0, 1, 12);
  let bestDay = yearStart;
  for (let day = 0; day < 365; day += 1) {
    const at = yearStart + day * 86_400_000;
    if (
      Math.abs(sunOverhead(at).latitudeDeg - latitudeDeg) <
      Math.abs(sunOverhead(bestDay).latitudeDeg - latitudeDeg)
    ) {
      bestDay = at;
    }
  }
  const gap = (at: number) => {
    const degrees = Math.abs(sunOverhead(at).longitudeDeg - longitudeDeg);
    return Math.min(degrees, 360 - degrees);
  };
  let best = bestDay;
  for (let minute = -720; minute <= 720; minute += 1) {
    const at = bestDay + minute * 60_000;
    if (gap(at) < gap(best)) best = at;
  }
  return best;
}

/** The page, for Vite's dev server: its HTML, with the module Vite serves. */
function earthPicturePage(): Plugin {
  return {
    name: "earth-picture-page",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!(request.url ?? "").startsWith("/dev/earth-picture/")) {
          next();
          return;
        }
        const html =
          '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
          '<script type="module" src="/src/lib/3d-view/earth-picture-page.ts"></script>' +
          "</body></html>";
        void server
          .transformIndexHtml(request.url ?? "/", html)
          .then((page) => {
            response.setHeader("Content-Type", "text/html; charset=utf-8");
            response.end(page);
          }, next);
      });
    },
  };
}

/** The little of the Chrome DevTools Protocol this needs. */
class Browser {
  #socket: WebSocket;
  #next = 1;
  #waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (cause: Error) => void }
  >();

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: { message: string };
      };
      if (message.id === undefined) return;
      const waiting = this.#waiting.get(message.id);
      this.#waiting.delete(message.id);
      if (message.error) waiting?.reject(new Error(message.error.message));
      else waiting?.resolve(message.result);
    });
  }

  static async open(address: string): Promise<Browser> {
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new Browser(socket);
  }

  send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = this.#next++;
    this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise<T>((resolve, reject) => {
      this.#waiting.set(id, {
        resolve: (value) => {
          resolve(value as T);
        },
        reject,
      });
    });
  }

  close(): void {
    this.#socket.close();
  }
}

async function startChrome(): Promise<{
  address: string;
  stop: () => Promise<void>;
}> {
  const executable = CHROME_PATHS.find((candidate) => {
    if (candidate === undefined) return false;
    try {
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
  if (executable === undefined) {
    throw new Error("Chrome was not found. Say where it is with CHROME=….");
  }
  const profile = mkdtempSync(path.join(tmpdir(), "earth-pictures-"));
  const chrome = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      "--no-first-run",
      // One page draws every picture, and must never be throttled as a
      // page out of sight is: CesiumJS draws on animation frames.
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let tries = 0; ; tries += 1) {
    try {
      const [port, browserPath] = readFileSync(portFile, "utf8").split("\n");
      if (port && browserPath) {
        return {
          address: `ws://127.0.0.1:${port}${browserPath}`,
          stop: async () => {
            const exited = new Promise((resolve) => {
              chrome.once("exit", resolve);
            });
            chrome.kill();
            await exited;
            rmSync(profile, {
              recursive: true,
              force: true,
              maxRetries: 5,
              retryDelay: 200,
            });
          },
        };
      }
    } catch {
      // Not written yet.
    }
    if (tries > 100) throw new Error("Chrome did not start.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const server = await createServer({
  configFile: path.join(siteFolder, "vite.config.ts"),
  root: siteFolder,
  logLevel: "error",
  // No reloading while pictures are drawn: an edit to the site's code
  // would otherwise reload the page under the tool.
  server: { port: 0, host: "127.0.0.1", hmr: false, watch: null },
  plugins: [earthPicturePage()],
});
await server.listen();
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
if (origin === undefined) throw new Error("Vite's dev server has no address.");
const chrome = await startChrome();
const browser = await Browser.open(chrome.address);

mkdirSync(outFolder, { recursive: true });
const missing = args.includes("--missing");

// One page, in front, draws every picture in turn.
const { targetId } = await browser.send<{ targetId: string }>(
  "Target.createTarget",
  { url: "about:blank" },
);
const { sessionId } = await browser.send<{ sessionId: string }>(
  "Target.attachToTarget",
  { targetId, flatten: true },
);
await browser.send("Page.bringToFront", {}, sessionId);
await browser.send(
  "Emulation.setDeviceMetricsOverride",
  { width: SIZE, height: SIZE, deviceScaleFactor: 1, mobile: false },
  sessionId,
);
const started = Date.now();
let total = 0;
let made = 0;
try {
  for (const latitude of PICTURE_SUN_LATITUDES) {
    for (const longitude of PICTURE_SUN_LONGITUDES) {
      const name = pictureName(latitude, longitude);
      if (only !== undefined && name !== only) continue;
      if (missing && existsSync(path.join(outFolder, name))) continue;
      const momentMs = momentFor(latitude, longitude);
      const query = new URLSearchParams({
        size: String(SIZE),
        ms: String(momentMs),
      });
      await browser.send(
        "Page.navigate",
        { url: `${origin}/dev/earth-picture/?${query.toString()}` },
        sessionId,
      );
      const result = await browser.send<{
        result: { value?: string };
        exceptionDetails?: { exception?: { description?: string } };
      }>(
        "Runtime.evaluate",
        {
          // Waits for the new page: the one before, with its picture, may
          // still be there when this is first evaluated.
          expression: `new Promise((resolve, reject) => { const look = () => location.search === ${JSON.stringify(`?${query.toString()}`)} && window.earthPicture ? window.earthPicture.then(resolve, (e) => reject(String(e))) : setTimeout(look, 100); look(); })`,
          awaitPromise: true,
          returnByValue: true,
          timeout: 120_000,
        },
        sessionId,
      );
      if (result.result.value === undefined) {
        throw new Error(
          `${name}: ${result.exceptionDetails?.exception?.description ?? "no picture"}`,
        );
      }
      const bytes = await sharp(Buffer.from(result.result.value, "base64"))
        .avif({ quality: QUALITY, effort: EFFORT })
        .toBuffer();
      writeFileSync(path.join(outFolder, name), bytes);
      total += bytes.length;
      made += 1;
      console.log(
        `${name}: lit for ${new Date(momentMs).toISOString()}, ${String(bytes.length)} bytes`,
      );
    }
  }
} finally {
  browser.close();
  await chrome.stop();
  await server.close();
}
console.log(
  `Made ${String(made)} pictures, ${(total / 1e6).toFixed(2)} MB, in ${String(Math.round((Date.now() - started) / 1000))} s.`,
);
