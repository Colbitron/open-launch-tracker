// The published status file, version 1. The package README documents it for
// readers without this code; change both together. The version policy is
// the trajectory file's: a reader ignores keys it does not know, so adding
// a key keeps the version, and any change that would make a version-1
// reader misread a file raises it, including a new value in a closed set.
// Outcome kinds, outcome reporters and sources are open: a reader keeps an
// outcome or a reporter it does not know and ignores a source it does not
// know. The one exception is before the first publication outside the
// machine it was built on, when no page can hold an older copy: a change that would
// otherwise raise the version was made within version 1 instead, as
// `tZeroPrecision` was (the package README, "Changes kept within version 1
// before the first publication").

import type { LifecycleState } from "../lifecycle-state";
import type { SourceId, TimingSource, TZeroPrecision } from "./mission-status";

export const STATUS_FILE_FORMAT = "open-launch-tracker-status";
export const STATUS_FILE_VERSION = 1;

/**
 * An outcome as written. `kind` and `reportedBy` are present in every
 * outcome of every kind, including kinds added later, and each is a
 * string: a known value, or one a reader keeps as text.
 */
export type StatusOutcomeJson =
  | {
      readonly kind: "scrub";
      readonly reportedBy: string;
      /** An ISO 8601 UTC date-time, as `tZero`. */
      readonly canceledTZero?: string;
    }
  | {
      readonly kind: "vehicle-lost";
      readonly reportedBy: string;
      readonly vehicleId: string;
      readonly missionClockSeconds: number;
    }
  | {
      readonly kind: "vehicle-as-planned";
      readonly reportedBy: string;
      readonly vehicleId: string;
      readonly event: string;
      readonly reportedTime?: ReportedTimeJson;
    }
  | {
      readonly kind: "vehicle-not-as-planned";
      readonly reportedBy: string;
      readonly vehicleId: string;
      readonly reportedTime?: ReportedTimeJson;
    }
  | { readonly kind: string; readonly reportedBy: string };

/**
 * A reported time, written to its precision and no finer, so that it
 * cannot be read as a time known more precisely than its source gives it:
 * `"2026-11-14T21:20:10Z"` to the second, `"2026-11-14T21:20Z"` to the
 * minute. A precision a reader does not know leaves the time out.
 */
export interface ReportedTimeJson {
  readonly utc: string;
  readonly precision: string;
}

export interface TrajectoryFilePointerJson {
  readonly path: string;
  readonly revision: number;
  readonly upgraded: readonly {
    readonly vehicleId: string;
    readonly revision: number;
  }[];
}

export interface StatusFileJson {
  readonly format: typeof STATUS_FILE_FORMAT;
  readonly version: typeof STATUS_FILE_VERSION;
  readonly lifecycleState: LifecycleState;
  readonly missionFileRevision: number;
  /** An ISO 8601 UTC date-time such as 2026-11-13T22:47:36.000Z. */
  readonly tZero?: string;
  /** `"second"` or `"minute"`: present exactly when `tZero` is. */
  readonly tZeroPrecision?: TZeroPrecision;
  readonly hold?: { readonly missionClockSeconds: number };
  readonly timingSource?: TimingSource;
  readonly outcomes: readonly StatusOutcomeJson[];
  readonly trajectoryFile?: TrajectoryFilePointerJson;
  /** Each an ISO 8601 UTC date-time, as `tZero`. */
  readonly sourcesLastAnswered: Readonly<Partial<Record<SourceId, string>>>;
}
