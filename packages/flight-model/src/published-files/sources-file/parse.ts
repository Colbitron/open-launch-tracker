import { parseJson } from "../../file-json";
import { fail, readObject } from "../../trajectory-file/read-json";
import { readFile, readInstantMs } from "../read";
import { SOURCE_IDS } from "../status-file/mission-status";
import type { SourceId } from "../status-file/mission-status";
import { SOURCES_FILE_FORMAT, SOURCES_FILE_VERSION } from "./format";
import type { SourceRecord, SourcesState } from "./sources-state";

/**
 * The most bytes a sources file may be: far above the seven entries of
 * about 120 bytes each that version 1 can hold, and small enough that a
 * page never reads more than it needs.
 */
export const MAX_SOURCES_FILE_BYTES = 8192;

function readEntry(value: unknown, path: string): SourceRecord {
  const json = readObject(
    value,
    path,
    [],
    ["lastAnswered", "lastNothingToAsk", "shapeChanged"],
  );
  if (
    json.lastAnswered === undefined &&
    json.lastNothingToAsk === undefined &&
    json.shapeChanged === undefined
  ) {
    fail(
      path,
      'needs "lastAnswered", "lastNothingToAsk" or "shapeChanged"; a source with nothing to say has no entry',
    );
  }
  if (json.shapeChanged !== undefined && json.shapeChanged !== true) {
    fail(
      `${path}.shapeChanged`,
      "is true where present; a source whose answer has its usual shape leaves it out",
    );
  }
  return {
    ...(json.lastAnswered === undefined
      ? {}
      : {
          lastAnsweredMs: readInstantMs(
            json.lastAnswered,
            `${path}.lastAnswered`,
          ),
        }),
    ...(json.lastNothingToAsk === undefined
      ? {}
      : {
          lastNothingToAskMs: readInstantMs(
            json.lastNothingToAsk,
            `${path}.lastNothingToAsk`,
          ),
        }),
    ...(json.shapeChanged === true ? { shapeChanged: true } : {}),
  };
}

/**
 * Reads the sources file from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with every path starting at `file`, such as
 * `file.sources.celestrak.lastAnswered`. A source this reader does not
 * know is ignored, so adding one keeps the version, as in a status file's
 * `sourcesLastAnswered`; an entry of a known source that does not read
 * refuses the file, since the status page's whole matter is these entries.
 */
export function parseSourcesFile(text: string): SourcesState {
  if (text.length > MAX_SOURCES_FILE_BYTES) {
    fail(
      "file",
      `is ${String(text.length)} characters long; at most ${String(MAX_SOURCES_FILE_BYTES)} allowed`,
    );
  }
  const file = readFile(
    parseJson(text),
    SOURCES_FILE_FORMAT,
    SOURCES_FILE_VERSION,
    ["sources"],
  );
  const json = readObject(file.sources, "file.sources", [], SOURCE_IDS);
  const sources: Partial<Record<SourceId, SourceRecord>> = {};
  for (const source of SOURCE_IDS) {
    if (json[source] === undefined) continue;
    sources[source] = readEntry(json[source], `file.sources.${source}`);
  }
  return { sources };
}
