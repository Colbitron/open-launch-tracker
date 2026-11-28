// What the tests of history records share: an invented history record,
// a folder laid out as the history runner writes one, the import through
// the import command's own code with the local backend standing in for
// `convex run`, and the R2 client's settings pointed at the stand-in.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { internal } from "../../convex/_generated/api";
import {
  importOutput,
  readRunnerOutput,
  type ImportResult,
} from "../../scripts/import-history";
import type { Deployment } from "./deployment";
import type { CloudflareStandIn } from "./stand-ins";

/** The data folder's Starlink Group 10-42, on which every invented record is built. */
const BASE = JSON.parse(
  readFileSync(
    new URL("../../../../data/missions/sl-10-42.json", import.meta.url),
    "utf8",
  ),
) as Record<string, unknown> & { mission: Record<string, unknown> };

/**
 * An invented history record: Starlink Group 10-42's, under another link
 * and title, with the generator's history marker and without what was
 * known as flown, as the runner writes one. Not SpaceX's material.
 */
export function inventedRecord(
  missionId: string,
  title = `Invented History Mission ${missionId}`,
  marker = true,
): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...BASE };
  delete rest.flown;
  return {
    ...rest,
    ...(marker
      ? { generated: { fromHistory: true, eventTimes: "published" } }
      : {}),
    mission: { ...BASE.mission, title, spacexLink: missionId },
  };
}

/** A folder laid out as the runner writes one, outside the repository, with each record as `JSON.stringify` writes it with two spaces. */
export function runnerFolder(records: Record<string, unknown>): string {
  const folder = mkdtempSync(join(tmpdir(), "olt-history-"));
  mkdirSync(join(folder, "missions"));
  for (const [missionId, record] of Object.entries(records)) {
    writeFileSync(
      join(folder, "missions", `${missionId}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
    );
  }
  writeFileSync(
    join(folder, "report.json"),
    JSON.stringify({
      about: "An invented report, as the history runner writes one.",
      writtenBy: "packages/site/history-runner.ts",
      missions: Object.keys(records).map((link) => ({
        link,
        outcome: "published",
        record: `missions/${link}.json`,
      })),
    }),
  );
  return folder;
}

/** Imports the folder with the import command's own code, the local backend in place of `convex run`. */
export async function importFolder(
  deployment: Deployment,
  folder: string,
): Promise<ImportResult[]> {
  return await importOutput(readRunnerOutput(folder), (args) =>
    deployment.mutation(internal.historyRecords.importRecords, args),
  );
}

/** The R2 client's settings, its endpoints first, pointed at the stand-in. */
export async function pointAt(
  deployment: Deployment,
  cloudflare: CloudflareStandIn,
): Promise<void> {
  await deployment.setEnv({
    R2_ENDPOINT: cloudflare.origin,
    CLOUDFLARE_API_BASE_URL: cloudflare.origin,
  });
  await deployment.setEnv({
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET: cloudflare.bucket,
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret-access-key",
    CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
    CLOUDFLARE_PURGE_TOKEN: "test-purge-token",
    PUBLISHED_FILES_ORIGIN: cloudflare.publishedOrigin,
    SITE_ORIGINS: "https://site.example.org",
  });
}

/** Every setting `pointAt` and the scheduled publisher's switch set, removed. */
export const UNSET = {
  PUBLISHER_SCHEDULED: null,
  R2_ACCOUNT_ID: null,
  R2_BUCKET: null,
  R2_ACCESS_KEY_ID: null,
  R2_SECRET_ACCESS_KEY: null,
  CLOUDFLARE_ZONE_ID: null,
  CLOUDFLARE_PURGE_TOKEN: null,
  PUBLISHED_FILES_ORIGIN: null,
  SITE_ORIGINS: null,
  R2_ENDPOINT: null,
  CLOUDFLARE_API_BASE_URL: null,
} as const;
