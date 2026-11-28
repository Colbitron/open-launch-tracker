import type { IncomingMessage, ServerResponse } from "node:http";
import type { MissionStatus } from "@open-launch-tracker/flight-model";
import type { Plugin } from "vite";
import { loadFlightModel, publishDataFolder } from "./published-files.js";
import {
  LIVE_STATE_WALK,
  LIVE_STATES,
  liveStateStatus,
  SOURCE_SETS,
  sourcesAnsweredMs,
  UNKNOWN_SOURCE,
} from "./src/lib/mission-page/live-state-files.js";
import type {
  LiveState,
  SourceSet,
} from "./src/lib/mission-page/live-state-files.js";

// A development aid, for the dev server alone: one more mission in the
// published area it serves, whose status file is whichever of the hand-made
// live states is chosen (src/lib/mission-page/live-state-files.ts), and a
// page of buttons that chooses it, so that a hold, a scrub and "live timing
// unavailable" can be watched on the mission page, and the change from each
// to the next, without editing a file. Nothing publishes such states yet
// (docs/spec/live-mode.md, "Holds, scrubs and failures"). Beside the state,
// a second choice says how the mission's sources last answered
// (`SOURCE_SETS`), for the line that says how each stands: those times are
// made afresh at each read of the status file, from the dev server's
// clock, so that a source that is OK stays OK.
//
// It is no part of the site. The plugin applies to `vite dev` only
// (`apply: "serve"`), has no build hook and writes no file, so a build
// holds neither the mission, nor the page of buttons, nor a word of this
// file: the built site's published area is what published-files.ts writes,
// and its pages are what SvelteKit prerenders.
//
// The mission is Starlink Group 10-42's, a Falcon 9 whose booster lands on
// a droneship, as the data folder publishes it: the same mission file but
// for its identity and name, and the same trajectory file. Its status file
// is written by the flight-model library's own writer, and the three files
// are checked against each other with the library's check before any is
// served, so a state the format does not allow is refused here, loudly,
// and never reaches the page.

/** The mission's identity: the address is `/mission/?id=dev-live-states`. */
export const DEV_MISSION_ID = "dev-live-states";

/** The mission in the data folder whose files it is made from. */
const MADE_FROM = "sl-10-42";

/** Where the page of buttons is, and what it asks of the dev server. */
const CONTROL_PATH = "/dev/live-states/";

const missionFolder = `missions/${DEV_MISSION_ID}/`;
const trajectoryPath = `${missionFolder}trajectories-1.json`;

interface DevMission {
  /** The address of the published area's folder, such as `/published/v1/`. */
  readonly areaPath: string;
  readonly missionText: string;
  readonly trajectoryText: string;
  /** The status the first state is made from. */
  readonly first: MissionStatus;
  /** Writes a status, refusing one the three files do not agree on. */
  readonly statusText: (status: MissionStatus) => string;
}

/** The mission's files, made once from the data folder's. */
async function makeDevMission(): Promise<DevMission> {
  const [library, area] = await Promise.all([
    loadFlightModel(),
    publishDataFolder(),
  ]);
  const from = (file: string) => {
    const text = area.files.get(file);
    if (text === undefined) {
      throw new Error(`dev-live-states: ${file} is not published.`);
    }
    return text;
  };
  const basedOn = library.parseMissionFile(
    from(`missions/${MADE_FROM}/mission.json`),
  );
  const basedOnStatus = library.parseStatusFile(
    from(`missions/${MADE_FROM}/status.json`),
  );
  if (basedOnStatus.trajectoryFile === undefined) {
    throw new Error(`dev-live-states: ${MADE_FROM} has no trajectory file.`);
  }
  const trajectoryText = from(basedOnStatus.trajectoryFile.path);
  const mission = {
    ...basedOn,
    missionId: DEV_MISSION_ID,
    name: "Live states (development aid)",
    statusFile: `${missionFolder}status.json`,
  };
  const trajectories = library.parseTrajectoryFile(trajectoryText);
  return {
    areaPath: `/${area.folder}/`,
    missionText: library.serializeMissionFile(mission),
    trajectoryText,
    first: {
      ...basedOnStatus,
      trajectoryFile: { path: trajectoryPath, revision: 1, upgraded: [] },
    },
    statusText: (status) => {
      const text = library.serializeStatusFile(status);
      const disagreements = library.crossFileInconsistencies({
        mission,
        status: library.parseStatusFile(text),
        trajectories,
      });
      if (disagreements.length > 0) {
        throw new Error(
          `dev-live-states: the files do not agree: ${disagreements.map(({ path: where, message }) => `${where}: ${message}`).join("; ")}`,
        );
      }
      return text;
    },
  };
}

/** The state chosen, with its status as published. */
interface Chosen {
  readonly state: LiveState;
  readonly status: MissionStatus;
  readonly statusText: string;
  /** Where in the walk it stands, for "next". */
  readonly walkIndex: number;
}

const isLiveState = (value: string | null): value is LiveState =>
  LIVE_STATES.some((state) => state === value);

const isSourceSet = (value: string | null): value is SourceSet =>
  SOURCE_SETS.some((set) => set === value);

/** The page of buttons. Its words are for a developer, and are not the site's. */
function controlPage(): string {
  const buttons = LIVE_STATES.map(
    (state) =>
      `<button type="button" data-to="${state}">${state.replaceAll("-", " ")}</button>`,
  ).join("");
  const sourceButtons = SOURCE_SETS.map(
    (set) =>
      `<button type="button" data-sources="${set}">${set.replaceAll("-", " ")}</button>`,
  ).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Development aid: live states</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { display: flex; flex-direction: column; font: 14px/1.4 system-ui, sans-serif; color: #111; background: #ffe9a8; }
  header { padding: 6px 10px; border-bottom: 2px dashed #7a5b00; }
  h1 { margin: 0 0 4px; font-size: 14px; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  button { font: inherit; min-height: 32px; padding: 0 10px; border: 1px solid #7a5b00; border-radius: 4px; background: #fff; color: #111; }
  button[aria-pressed="true"] { background: #7a5b00; color: #fff; font-weight: 600; }
  p { margin: 4px 0 0; }
  pre { margin: 4px 0 0; padding: 6px; max-height: 30vh; overflow: auto; background: #fff; white-space: pre-wrap; word-break: break-all; font-size: 12px; }
  iframe { flex: 1; width: 100%; min-height: 0; border: 0; background: #000; }
</style>
</head>
<body>
<header>
  <h1>Development aid: live states. Not part of the site, and absent from every build.</h1>
  <div class="row">
    <button type="button" data-to="next">Next in the walk</button>
    ${buttons}
    <button type="button" data-to="counting&start-over">start over</button>
    <button type="button" id="reload">Reload the mission page</button>
    <a href="/mission/?id=${DEV_MISSION_ID}" target="_blank" rel="noopener">The mission page alone</a>
  </div>
  <div class="row">Sources: ${sourceButtons}</div>
  <p id="said" role="status"></p>
  <details><summary>The status file now</summary><pre id="status"></pre></details>
</header>
<iframe title="The mission page" src="/mission/?id=${DEV_MISSION_ID}"></iframe>
<script>
  const said = document.getElementById("said");
  const shown = document.getElementById("status");
  const frame = document.querySelector("iframe");
  function show({ state, walk, sources, status }) {
    for (const button of document.querySelectorAll("button[data-to]")) {
      if (button.dataset.to.includes("&")) continue;
      button.setAttribute("aria-pressed", String(button.dataset.to === state));
    }
    for (const button of document.querySelectorAll("button[data-sources]")) {
      button.setAttribute("aria-pressed", String(button.dataset.sources === sources));
    }
    said.textContent = "Now: " + state.replaceAll("-", " ") + ". Then, by the walk: " + walk.replaceAll("-", " ") +
      ". The mission page reads its status file again every 5 seconds in its live window and every 60 outside it, as with no T-zero: reload it to see a change at once.";
    shown.textContent = JSON.stringify(JSON.parse(status), null, 2);
  }
  async function ask(query) {
    const answer = await fetch("${CONTROL_PATH}state" + (query ? "?" + query : ""), { method: query ? "POST" : "GET" });
    if (answer.ok) show(await answer.json());
    else said.textContent = await answer.text();
  }
  document.addEventListener("click", (event) => {
    const data = event.target.dataset || {};
    if (data.to) ask("to=" + data.to);
    else if (data.sources) ask("sources=" + data.sources);
  });
  document.getElementById("reload").addEventListener("click", () => { frame.contentWindow.location.reload(); });
  ask();
</script>
</body>
</html>
`;
}

/**
 * Serves the development aid from the dev server: the mission's files in
 * the published area, and the page of buttons at `/dev/live-states/`. It
 * must stand before `publishedFiles()` among the plugins, whose own
 * answer for the area's folder is "not found".
 */
export function devLiveStates(): Plugin {
  let made: Promise<DevMission> | undefined;
  let chosen: Chosen | undefined;
  let sources: SourceSet = "none";

  /**
   * The status file's text as served now: the state chosen, with its
   * sources' answers made as of now, and the unknown source added to the
   * text after the library's writer, where that is chosen.
   */
  function servedText(mission: DevMission, now: Chosen): string {
    if (sources === "none") return now.statusText;
    const text = mission.statusText({
      ...now.status,
      sourcesLastAnsweredMs: sourcesAnsweredMs(sources, Date.now()),
    });
    if (sources !== "unknown-source") return text;
    const json = JSON.parse(text) as {
      sourcesLastAnswered: Record<string, string>;
    };
    json.sourcesLastAnswered[UNKNOWN_SOURCE] = new Date().toISOString();
    return JSON.stringify(json);
  }

  /**
   * Chooses a state, made as of now from the status chosen before it, or,
   * starting over, from none: no scrub is then on record.
   */
  function choose(
    mission: DevMission,
    to: LiveState | "next",
    startOver = false,
  ): Chosen {
    if (startOver) chosen = undefined;
    const nextIndex =
      chosen === undefined
        ? 0
        : (chosen.walkIndex + 1) % LIVE_STATE_WALK.length;
    const state =
      to === "next" ? (LIVE_STATE_WALK[nextIndex] ?? "counting") : to;
    const status = liveStateStatus(
      state,
      chosen?.status ?? mission.first,
      Date.now(),
    );
    // "Next" moves along the walk; a state chosen by name stands where the
    // walk next has it, so that "next" carries on from there.
    const walkIndex =
      to === "next"
        ? nextIndex
        : Math.max(LIVE_STATE_WALK.indexOf(state, chosen?.walkIndex ?? 0), 0);
    chosen = {
      state,
      status,
      statusText: mission.statusText(status),
      walkIndex,
    };
    return chosen;
  }

  const send = (
    response: ServerResponse,
    type: string,
    text: string,
    status = 200,
  ) => {
    response.statusCode = status;
    response.setHeader("Content-Type", type);
    response.setHeader("Cache-Control", "no-store");
    response.end(text);
  };

  async function answer(
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): Promise<void> {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    const mission = await (made ??= makeDevMission());
    const now = chosen ?? choose(mission, "counting");
    const inArea = `${mission.areaPath}${missionFolder}`;
    if (pathname === `${inArea}mission.json`) {
      send(response, "application/json", mission.missionText);
    } else if (pathname === `${inArea}status.json`) {
      send(response, "application/json", servedText(mission, now));
    } else if (pathname === `${mission.areaPath}${trajectoryPath}`) {
      send(response, "application/json", mission.trajectoryText);
    } else if (pathname === CONTROL_PATH) {
      send(response, "text/html; charset=utf-8", controlPage());
    } else if (pathname === `${CONTROL_PATH}state`) {
      const to = searchParams.get("to");
      const sourcesTo = searchParams.get("sources");
      if (request.method === "POST" && (to === "next" || isLiveState(to))) {
        choose(mission, to, searchParams.has("start-over"));
      } else if (request.method === "POST" && isSourceSet(sourcesTo)) {
        sources = sourcesTo;
      } else if (request.method !== "GET") {
        send(response, "text/plain", "No such state.", 400);
        return;
      }
      const shown = chosen ?? now;
      const { state, walkIndex } = shown;
      send(
        response,
        "application/json",
        JSON.stringify({
          state,
          walk:
            LIVE_STATE_WALK[(walkIndex + 1) % LIVE_STATE_WALK.length] ??
            "counting",
          sources,
          status: servedText(mission, shown),
        }),
      );
    } else {
      next();
    }
  }

  return {
    name: "dev-live-states",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? "/";
        if (!url.startsWith(CONTROL_PATH) && !url.includes(missionFolder)) {
          next();
          return;
        }
        answer(request, response, next).catch((error: unknown) => {
          made = undefined;
          send(
            response,
            "text/plain; charset=utf-8",
            error instanceof Error ? error.message : String(error),
            500,
          );
        });
      });
    },
  };
}
