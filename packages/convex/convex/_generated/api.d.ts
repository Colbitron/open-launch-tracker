/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as alertEmail from "../alertEmail.js";
import type * as alerts from "../alerts.js";
import type * as celestrak from "../celestrak.js";
import type * as celestrakRecords from "../celestrakRecords.js";
import type * as cloudflareProbe from "../cloudflareProbe.js";
import type * as cloudflareTarget from "../cloudflareTarget.js";
import type * as crons from "../crons.js";
import type * as fetchAnswer from "../fetchAnswer.js";
import type * as generation from "../generation.js";
import type * as generationRecords from "../generationRecords.js";
import type * as generationSchedule from "../generationSchedule.js";
import type * as historyRecords from "../historyRecords.js";
import type * as horizons from "../horizons.js";
import type * as horizonsRecords from "../horizonsRecords.js";
import type * as launchLibrary2 from "../launchLibrary2.js";
import type * as launchLibrary2Records from "../launchLibrary2Records.js";
import type * as launchLibrary2Schedule from "../launchLibrary2Schedule.js";
import type * as launchReports from "../launchReports.js";
import type * as missionClock from "../missionClock.js";
import type * as missionSettings from "../missionSettings.js";
import type * as publisher from "../publisher.js";
import type * as publisherInputs from "../publisherInputs.js";
import type * as publisherRecords from "../publisherRecords.js";
import type * as publisherSchedule from "../publisherSchedule.js";
import type * as sourceStops from "../sourceStops.js";
import type * as sourcesFile from "../sourcesFile.js";
import type * as sourcesNotes from "../sourcesNotes.js";
import type * as spacex from "../spacex.js";
import type * as spacexData from "../spacexData.js";
import type * as spacexRecords from "../spacexRecords.js";
import type * as spacexSchedule from "../spacexSchedule.js";
import type * as statusComposer from "../statusComposer.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  alertEmail: typeof alertEmail;
  alerts: typeof alerts;
  celestrak: typeof celestrak;
  celestrakRecords: typeof celestrakRecords;
  cloudflareProbe: typeof cloudflareProbe;
  cloudflareTarget: typeof cloudflareTarget;
  crons: typeof crons;
  fetchAnswer: typeof fetchAnswer;
  generation: typeof generation;
  generationRecords: typeof generationRecords;
  generationSchedule: typeof generationSchedule;
  historyRecords: typeof historyRecords;
  horizons: typeof horizons;
  horizonsRecords: typeof horizonsRecords;
  launchLibrary2: typeof launchLibrary2;
  launchLibrary2Records: typeof launchLibrary2Records;
  launchLibrary2Schedule: typeof launchLibrary2Schedule;
  launchReports: typeof launchReports;
  missionClock: typeof missionClock;
  missionSettings: typeof missionSettings;
  publisher: typeof publisher;
  publisherInputs: typeof publisherInputs;
  publisherRecords: typeof publisherRecords;
  publisherSchedule: typeof publisherSchedule;
  sourceStops: typeof sourceStops;
  sourcesFile: typeof sourcesFile;
  sourcesNotes: typeof sourcesNotes;
  spacex: typeof spacex;
  spacexData: typeof spacexData;
  spacexRecords: typeof spacexRecords;
  spacexSchedule: typeof spacexSchedule;
  statusComposer: typeof statusComposer;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
