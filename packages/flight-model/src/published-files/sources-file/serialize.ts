import { instantJson } from "../read";
import { SOURCE_IDS } from "../status-file/mission-status";
import type { SourceId } from "../status-file/mission-status";
import type { SourceEntryJson, SourcesFileJson } from "./format";
import { SOURCES_FILE_FORMAT, SOURCES_FILE_VERSION } from "./format";
import { parseSourcesFile } from "./parse";
import type { SourceRecord, SourcesState } from "./sources-state";

function entryJson(
  record: SourceRecord,
  source: SourceId,
): SourceEntryJson | undefined {
  const { lastAnsweredMs, lastNothingToAskMs, shapeChanged } = record;
  const entry: SourceEntryJson = {
    ...(lastAnsweredMs === undefined
      ? {}
      : {
          lastAnswered: instantJson(
            lastAnsweredMs,
            `sources.${source}.lastAnsweredMs`,
          ),
        }),
    ...(lastNothingToAskMs === undefined
      ? {}
      : {
          lastNothingToAsk: instantJson(
            lastNothingToAskMs,
            `sources.${source}.lastNothingToAskMs`,
          ),
        }),
    ...(shapeChanged === true ? { shapeChanged: true } : {}),
  };
  return Object.keys(entry).length === 0 ? undefined : entry;
}

/**
 * Writes the sources file as a version-1 sources file: compact JSON, the
 * sources in the library's order (`SOURCE_IDS`), each with only the keys
 * it has, and a source with nothing to say left out, so that the same
 * state always gives the same bytes and a publisher can tell a change by
 * them. It holds no time of writing, for the same reason.
 *
 * Throws a `MalformedTrajectoriesError` rather than write a file no reader
 * would accept, naming the path in the model for an instant that is not a
 * whole number of milliseconds a `Date` can hold.
 */
export function serializeSourcesFile(state: SourcesState): string {
  const sources: Partial<Record<SourceId, SourceEntryJson>> = {};
  for (const source of SOURCE_IDS) {
    const record = state.sources[source];
    if (record === undefined) continue;
    const entry = entryJson(record, source);
    if (entry !== undefined) sources[source] = entry;
  }
  const file: SourcesFileJson = {
    format: SOURCES_FILE_FORMAT,
    version: SOURCES_FILE_VERSION,
    sources,
  };
  const text = JSON.stringify(file);
  parseSourcesFile(text);
  return text;
}
