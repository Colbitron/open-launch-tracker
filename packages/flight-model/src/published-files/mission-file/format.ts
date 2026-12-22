// The published mission file, version 1. docs/published-files.md documents
// it for readers without this code; change both together. The version policy is
// the trajectory file's: a reader ignores keys it does not know, so adding
// a key keeps the version, and any change that would make a version-1
// reader misread a file raises it, including a new value in a closed set.

import type {
  EventTimes,
  FlownState,
  LaunchDirectionHalf,
  LaunchDirectionQuadrant,
  OrbitFiguresBy,
  OrbitMeasurer,
  VehicleKind,
} from "./mission-description";

export const MISSION_FILE_FORMAT = "open-launch-tracker-mission";
export const MISSION_FILE_VERSION = 1;

export interface VehicleJson {
  readonly id: string;
  readonly kind: VehicleKind;
  readonly name: string;
  /** Payloads only, and required for them. */
  readonly followed?: boolean;
  /**
   * Followed payloads only, where a source states the arrival: an ISO 8601
   * UTC date-time, as `Date.prototype.toISOString` writes it.
   */
  readonly arrivesAt?: string;
  /** Payload batches only, and required for them. */
  readonly shownAtEvent?: string;
}

export interface MissionEventJson {
  readonly name: string;
  readonly vehicleIds: readonly string[];
  readonly missionClockSeconds?: number;
  readonly wording?: string;
  readonly flownState?: FlownState;
}

export interface MissionFileJson {
  readonly format: typeof MISSION_FILE_FORMAT;
  readonly version: typeof MISSION_FILE_VERSION;
  readonly missionId: string;
  readonly revision: number;
  readonly name: string;
  readonly launchSite: { readonly name: string };
  readonly launchDirectionKnownOnlyAs?: LaunchDirectionQuadrant;
  readonly launchDirectionEstimatedAs?: LaunchDirectionHalf;
  /** Present only where true. */
  readonly drawnOnlyToStaging?: true;
  /** Present only where not empty. */
  readonly reportedNotSuccessful?: readonly {
    readonly vehicleId: string;
    readonly reported: string;
    readonly reportedBy: string;
  }[];
  /** `tZero` an ISO 8601 UTC date-time, as `Date.prototype.toISOString` writes it. */
  readonly orbitTakenFrom?: { readonly name: string; readonly tZero: string };
  /** `epoch` an ISO 8601 UTC date-time, as `Date.prototype.toISOString` writes it. Never with `orbitTakenFrom`. */
  readonly orbitFromMeasurement?: {
    readonly by: OrbitMeasurer;
    readonly epoch: string;
    /** Present only for SpaceX's figures; a reader that does not know it ignores it. */
    readonly figuresBy?: OrbitFiguresBy;
  };
  /** Present only where not empty. A reader leaves out a name it does not know. */
  readonly viewCenters?: readonly string[];
  readonly vehicles: readonly VehicleJson[];
  readonly eventTimes: EventTimes;
  readonly events: readonly MissionEventJson[];
  readonly generatedFromHistory: boolean;
  /** Present only for a mission generated automatically, and then false. */
  readonly reviewed?: false;
  readonly officialStream?: { readonly url: string };
  readonly stillRunByOperator?: { readonly operatorSiteUrl: string };
  readonly statusFile: string;
}
