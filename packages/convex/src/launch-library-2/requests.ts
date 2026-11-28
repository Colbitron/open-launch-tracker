/**
 * What the Launch Library 2 job asks for, and how long and how large an
 * answer may be. The origin is a deployment setting (fetch-settings.ts).
 */

/**
 * The two questions the job asks, by Launch Library 2's own names for its
 * lists: SpaceX's next launches (`upcoming`) and its most recent
 * (`previous`).
 */
export type LaunchLibrary2Query = "upcoming" | "previous";

export const LAUNCH_LIBRARY_2_QUERIES: readonly LaunchLibrary2Query[] = [
  "upcoming",
  "previous",
];

/** How each query is named for the maintainer, in alerts and results. */
export const launchLibrary2QueryNames: Readonly<
  Record<LaunchLibrary2Query, string>
> = {
  upcoming: "Launch Library 2 upcoming SpaceX launches",
  previous: "Launch Library 2 previous SpaceX launches",
};

/**
 * Launches per answer. Launch Library 2 listed 207 SpaceX launches from
 * 2025-07-17 to 2026-11-13, about one every 2.3 days, so 10 reach about
 * three weeks each way. A detailed launch was 53 to 57 KB on 2026-11-15,
 * so an answer is about 0.6 MB.
 */
export const LAUNCHES_PER_ANSWER = 10;

/**
 * Detailed mode alone lists the stages, their landings, the info URLs and
 * the editors' updates the reader needs. `format=json` asks for JSON
 * rather than the browsable page.
 */
const PATHS: Readonly<Record<LaunchLibrary2Query, string>> = {
  upcoming: `/2.3.0/launches/upcoming/?lsp__name=SpaceX&mode=detailed&limit=${String(LAUNCHES_PER_ANSWER)}&ordering=net&format=json`,
  previous: `/2.3.0/launches/previous/?lsp__name=SpaceX&mode=detailed&limit=${String(LAUNCHES_PER_ANSWER)}&ordering=-net&format=json`,
};

/** The address of a query. */
export function launchLibrary2Address(
  baseUrl: string,
  query: LaunchLibrary2Query,
): string {
  return `${baseUrl}${PATHS[query]}`;
}

/**
 * The whole request must finish within this. A page of 100 took about 20
 * seconds from the main service on 2026-11-15; this asks for 10.
 */
export const REQUEST_TIMEOUT_MS = 30_000;
/**
 * A body larger than this is not read, and is unusable: about seven times
 * the expected 0.6 MB, and small enough to parse in an action's 64 MiB.
 */
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
