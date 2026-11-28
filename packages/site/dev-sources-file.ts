import type { IncomingMessage, ServerResponse } from "node:http";
import type { SourcesState } from "@open-launch-tracker/flight-model";
import type { Plugin } from "vite";
import { loadFlightModel } from "./published-files.js";

// A development aid, for the dev server alone: a hand-made sources file in
// the published area it serves, for the status page, chosen at
// `/dev/sources-file/?set=<name>`, so that each state the page shows can be
// seen without a publisher. The times are made afresh at each read from the
// dev server's clock, as the hand-made live states' sources are
// (dev-live-states.ts), so that a source that is OK stays OK. With no
// choice the file is not there, as in a build, whose published area has
// none.
//
// It is no part of the site. The plugin applies to `vite dev` only
// (`apply: "serve"`), has no build hook and writes no file.

const S = 1000;
const MIN = 60 * S;
const HR = 60 * MIN;
const DAY = 24 * HR;

/** Each set's sources, as how long ago each answered. */
const SETS = {
  /** Every source being read OK; the tracker not read, as between launches. */
  ok: {
    "spacex-countdown": { answered: 4 * S },
    "spacex-mission-list": { answered: 23 * MIN + 10 * S },
    "spacex-mission-detail": { answered: 23 * MIN + 10 * S },
    "launch-library-2": { answered: 3 * HR + 12 * MIN },
    celestrak: { answered: 2 * DAY, nothingToAsk: HR + 4 * MIN },
    "jpl-horizons": { answered: 5 * HR + 40 * MIN },
  },
  /** One late, one not answering, and the tracker read during a mission. */
  pressing: {
    "spacex-countdown": { answered: 4 * S },
    "spacex-mission-list": { answered: 23 * MIN + 10 * S },
    "spacex-mission-detail": { answered: HR + 8 * MIN },
    "spacex-vehicle-tracker": { answered: 30 * S },
    "launch-library-2": { answered: 3 * HR + 12 * MIN },
    celestrak: { answered: 2 * DAY, nothingToAsk: DAY + 2 * HR },
    "jpl-horizons": { answered: 5 * HR + 40 * MIN },
  },
  /** The mission list answering in another form. */
  changed: {
    "spacex-countdown": { answered: 4 * S },
    "spacex-mission-list": { answered: 2 * HR, shapeChanged: true },
    "spacex-mission-detail": { answered: 23 * MIN + 10 * S },
    "launch-library-2": { answered: 3 * HR + 12 * MIN },
    celestrak: { answered: 2 * DAY, nothingToAsk: HR + 4 * MIN },
    "jpl-horizons": { answered: 5 * HR + 40 * MIN },
  },
  /** SpaceX's files alone, as on a deployment whose other jobs are off. */
  "not-read": {
    "spacex-countdown": { answered: 4 * S },
    "spacex-mission-list": { answered: 23 * MIN + 10 * S },
    "spacex-mission-detail": { answered: 23 * MIN + 10 * S },
  },
} as const satisfies Record<
  string,
  Record<
    string,
    { answered: number; nothingToAsk?: number; shapeChanged?: true }
  >
>;

type Choice = keyof typeof SETS | "missing" | "unreadable";
const CHOICES: readonly Choice[] = [
  ...(Object.keys(SETS) as (keyof typeof SETS)[]),
  "missing",
  "unreadable",
];

const CONTROL_PATH = "/dev/sources-file/";

function stateOf(set: keyof typeof SETS, nowMs: number): SourcesState {
  const sources: Record<string, Record<string, unknown>> = {};
  for (const [source, ago] of Object.entries(SETS[set]) as [
    string,
    { answered: number; nothingToAsk?: number; shapeChanged?: true },
  ][]) {
    sources[source] = {
      lastAnsweredMs: nowMs - ago.answered,
      ...(ago.nothingToAsk === undefined
        ? {}
        : { lastNothingToAskMs: nowMs - ago.nothingToAsk }),
      ...(ago.shapeChanged === true ? { shapeChanged: true } : {}),
    };
  }
  return { sources };
}

export function devSourcesFile(): Plugin {
  let chosen: Choice = "missing";
  const send = (
    response: ServerResponse,
    status: number,
    type: string,
    body: string,
  ) => {
    response.statusCode = status;
    response.setHeader("Content-Type", type);
    response.setHeader("Cache-Control", "no-store");
    response.end(body);
  };
  return {
    name: "open-launch-tracker-dev-sources-file",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request: IncomingMessage, response, next) => {
        const url = new URL(request.url ?? "/", "http://dev.invalid");
        if (url.pathname === CONTROL_PATH) {
          const set = url.searchParams.get("set");
          if (set !== null && (CHOICES as readonly string[]).includes(set)) {
            chosen = set as Choice;
          }
          send(
            response,
            200,
            "text/plain; charset=utf-8",
            `sources file: ${chosen}\n`,
          );
          return;
        }
        if (!url.pathname.endsWith("/v1/sources.json")) {
          next();
          return;
        }
        if (chosen === "missing") {
          send(response, 404, "text/plain; charset=utf-8", "Not found\n");
          return;
        }
        if (chosen === "unreadable") {
          send(
            response,
            200,
            "application/json",
            '{"format":"something else"}',
          );
          return;
        }
        const set = chosen;
        loadFlightModel()
          .then(({ serializeSourcesFile }) => {
            send(
              response,
              200,
              "application/json",
              serializeSourcesFile(stateOf(set, Date.now())),
            );
          })
          .catch(next);
      });
    },
  };
}
