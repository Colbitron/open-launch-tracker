// The sources file, for the status page (StatusOfSources.svelte), read
// every minute while the page is open. The page loads this module only once
// it is on screen, so that the JavaScript it starts with holds none of the
// flight-model library.
import {
  publishedFileAddress,
  SOURCES_FILE_PATH,
} from "#lib/published/area.js";
import { fetchPublishedFile, SOURCES_FILE } from "#lib/published/read-file.js";

/** Reads the sources file from the published area at `root`, as `fetchPublishedFile` does. */
export async function readSourcesFile(root: URL, signal: AbortSignal) {
  return await fetchPublishedFile(
    publishedFileAddress(root, SOURCES_FILE_PATH),
    SOURCES_FILE,
    signal,
  );
}
