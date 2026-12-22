/**
 * The in-flight upgrade's rules, pure: when to ask CelesTrak's supplemental
 * data for a flying Starship's payloads' post-deployment figures, how to
 * find the file without causing a 404 (from the supplemental index page),
 * and whether the sets found are this mission's. convex/celestrak.ts
 * asks and keeps what this returns; the publisher lays the orbit in at
 * publish time (`withOwnPostDeploymentOrbit` in src/publisher/data-folder.ts).
 */
import {
  measuredOrbitFromElementSets,
  OWN_ORBIT_NODE_TOLERANCE_RAD,
  passAtLaunch,
  starlinkBatchOfLaunchName,
  type MeasuredOrbit,
  type Site,
} from "@open-launch-tracker/flight-model";
import type { SupplementalElementSet } from "./orbit-data";

/** How often one mission's figures are asked for, at most: 2 hours 10 minutes. */
export const POST_DEPLOYMENT_ASK_INTERVAL_MS = 130 * 60_000;

/**
 * How long after T-zero a flight's figures are asked for, Active or Ended:
 * 48 hours. After that a flight without them keeps what it has.
 */
export const POST_DEPLOYMENT_ASK_FOR_MS = 48 * 3_600_000;

/**
 * How long after a flight's planned deployment ends its payloads' figures
 * may be dated, at most: 3 hours. SpaceX's post-deployment figures are for
 * the moment of deployment; one dated much later may be a satellite's
 * after it began raising its orbit, not the orbit the ship reached. The
 * project's choice.
 */
export const POST_DEPLOYMENT_EPOCH_AFTER_END_MS = 3 * 3_600_000;

/** CelesTrak's supplemental data's index page, which answers 200 and links each set. */
export const SUPPLEMENTAL_INDEX_PATH = "/NORAD/elements/supplemental/";

/** The path of one supplemental file, as CSV. */
export function supplementalFilePath(file: string): string {
  return `/NORAD/elements/supplemental/sup-gp.php?FILE=${encodeURIComponent(file)}&FORMAT=csv`;
}

/**
 * The supplemental label of the batch a launch's name names, such as
 * `G31-3` for "Starlink Group 31-3 (Starship Flight 16)", or none, as for
 * a name with two batches (`starlinkBatchOfLaunchName`).
 */
export function batchLabelOfLaunchName(name: string): string | undefined {
  const found = starlinkBatchOfLaunchName(name);
  return found === undefined
    ? undefined
    : `G${String(found.group)}-${String(found.batch)}`;
}

/** What decides whether a mission's figures are asked for now. */
export interface PostDeploymentAskState {
  /** The flight's T-zero. */
  readonly tZeroMs: number;
  /** When the mission's planned deployment ends (its `deployment-end`). */
  readonly deploymentEndMs: number;
  /** When it was last asked, by either request, or `null`. */
  readonly lastAskedAt: number | null;
  /** Whether figures were found and kept; never asked again then. */
  readonly found: boolean;
  /** The file the index named at the last ask, still to be read, or `null`. */
  readonly pendingFile: string | null;
}

/**
 * What to ask next for a mission, if anything: the index page, from the
 * end of its planned deployment and then at most every
 * `POST_DEPLOYMENT_ASK_INTERVAL_MS`; the file the index named, at the next
 * run, which the deployment's one-request-a-minute rule spaces out; or
 * nothing, once found, from 48 hours after T-zero, or before it is due.
 * Whether the mission is Active or Ended does not matter: figures found
 * after it Ended are kept for the next flight's match.
 */
export function postDeploymentAsk(
  state: PostDeploymentAskState,
  nowMs: number,
):
  | { readonly ask: "index" }
  | { readonly ask: "file"; readonly file: string }
  | { readonly ask: "nothing"; readonly reason: string } {
  if (state.found) return { ask: "nothing", reason: "figures already found" };
  if (nowMs >= state.tZeroMs + POST_DEPLOYMENT_ASK_FOR_MS) {
    return { ask: "nothing", reason: "more than 48 hours since T-zero" };
  }
  if (nowMs < state.deploymentEndMs) {
    return { ask: "nothing", reason: "its planned deployment has not ended" };
  }
  if (state.pendingFile !== null)
    return { ask: "file", file: state.pendingFile };
  if (
    state.lastAskedAt !== null &&
    nowMs < state.lastAskedAt + POST_DEPLOYMENT_ASK_INTERVAL_MS
  ) {
    return { ask: "nothing", reason: "asked less than 2 hours 10 minutes ago" };
  }
  return { ask: "index" };
}

/** An HTML link's target and text, tags removed. */
const LINK = /<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/giu;

/**
 * The file CelesTrak's supplemental index names for a batch's
 * post-deployment set, such as `starlink-g31-3`, or why none: a link to
 * `sup-gp.php?FILE=…` whose row names the batch (`G31-3`) and
 * "Post-Deployment", and nothing pre-launch. Of several, the one named for
 * the batch alone; otherwise exactly one must be named.
 */
export function postDeploymentFileFromIndex(
  html: string,
  batchLabel: string,
): { readonly file: string } | { readonly none: string } {
  const rows = html.split(/<tr\b/iu);
  const files = new Set<string>();
  const batch = new RegExp(`(?:^|[^0-9A-Za-z])${batchLabel}(?![0-9])`, "iu");
  for (const row of rows) {
    const text = row.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ");
    if (!batch.test(text)) continue;
    if (!/post-deployment/iu.test(text) || /pre-launch/iu.test(text)) continue;
    for (const [, href = ""] of row.matchAll(LINK)) {
      const file = /sup-gp\.php\?(?:[^"']*&)?FILE=([A-Za-z0-9._-]+)/iu.exec(
        href.replace(/&amp;/gu, "&"),
      )?.[1];
      if (file !== undefined) files.add(file.toLowerCase());
    }
  }
  const [file, ...others] = files;
  if (file === undefined) {
    return {
      none: `the supplemental index lists no post-deployment set for ${batchLabel} yet`,
    };
  }
  // A row may link each opportunity or satellite too: the batch's own file,
  // named for it alone, is the one.
  const own = `starlink-${batchLabel.toLowerCase()}`;
  if (files.has(own)) return { file: own };
  if (others.length > 0) {
    return {
      none: `the supplemental index lists several files for ${batchLabel}'s post-deployment set (${[...files].join(", ")})`,
    };
  }
  return { file };
}

/**
 * The payloads' orbit from a supplemental file's sets, or why they are not
 * this mission's: only sets named for the batch (`STARLINK-G31-3 …`) and
 * with an epoch within the planned deployment, from its start to 3 hours
 * after its end (`POST_DEPLOYMENT_EPOCH_AFTER_END_MS`) and not after now,
 * all of one launch (`measuredOrbitFromElementSets`, which takes every set
 * not a rocket body or debris as a payload's), and their plane through the
 * pad at T-zero, within `OWN_ORBIT_NODE_TOLERANCE_RAD` of its pass
 * (`passAtLaunch`). The international designator the sets carry is not
 * checked against the launch's: SpaceX's may be a provisional one.
 */
export function postDeploymentOrbit(
  sets: readonly SupplementalElementSet[],
  {
    batchLabel,
    pad,
    tZeroMs,
    deploymentStartMs,
    deploymentEndMs,
    nowMs,
  }: {
    readonly batchLabel: string;
    readonly pad: Site;
    readonly tZeroMs: number;
    readonly deploymentStartMs: number;
    readonly deploymentEndMs: number;
    readonly nowMs: number;
  },
): { readonly measured: MeasuredOrbit } | { readonly none: string } {
  const prefix = `STARLINK-${batchLabel}`.toUpperCase();
  const ours = sets.filter(({ name }) => {
    const upper = name.trim().toUpperCase();
    return upper === prefix || upper.startsWith(`${prefix} `);
  });
  if (ours.length === 0) {
    return { none: `no set in the file is named for ${batchLabel}` };
  }
  const latestMs = Math.min(
    nowMs,
    deploymentEndMs + POST_DEPLOYMENT_EPOCH_AFTER_END_MS,
  );
  const deployed = ours.filter(
    ({ epochMs }) => epochMs >= deploymentStartMs && epochMs <= latestMs,
  );
  if (deployed.length === 0) {
    return {
      none: "its sets have no epoch within the planned deployment (from its start to 3 hours after its end), so they may be pre-launch figures or a satellite's after it raised its orbit",
    };
  }
  const summary = measuredOrbitFromElementSets(deployed, { starlink: false });
  if (summary.kind !== "measured") {
    return { none: `its sets give no orbit (${summary.reason})` };
  }
  const pass = passAtLaunch(summary.measured, { pad, tZeroMs });
  if (pass.kind === "unknown" || pass.offRad > OWN_ORBIT_NODE_TOLERANCE_RAD) {
    return {
      none: `the sets' plane does not pass over ${pad.name} at T-zero within 3° (${pass.kind === "unknown" ? pass.reason : `${(pass.offRad * (180 / Math.PI)).toFixed(1)}°`}), so they may be another launch's`,
    };
  }
  return { measured: summary.measured };
}
