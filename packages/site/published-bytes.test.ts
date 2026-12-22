// A guard on the published files' bytes: the eighteen files the build
// publishes from data/missions/ at a fixed instant, each pinned by the first
// 16 hexadecimal digits of its SHA-256, as the project compares published
// files everywhere (packages/flight-model/README.md, "Same bytes in every
// runtime"). Nothing else pins them, so without it a change to the flight
// model, such as to its mathematics, could move a published position in
// silence. A lasting test.
//
// When a change is meant to change published bytes, such as a new or edited
// mission record or vehicle profile, or a change to the builder: run this
// test, check that only the files you meant changed, and paste the table it
// prints in place of PINNED, in the same commit as the change. A new mission
// record adds its three files; that is meant too. The Convex package's
// test/real-backend/publisher.real.ts holds a copy of PINNED, to check the
// same bytes in Convex's default runtime; change it with this one.

import { createHash } from "node:crypto";
import { expect, test, vi } from "vitest";
import { publishDataFolder } from "./published-files.js";

// The instant the project's digests are taken at: SOURCE_DATE_EPOCH
// 1794700000, 2026-11-14T23:46:40Z.
const SOURCE_DATE_EPOCH = "1794700000";

const PINNED: Readonly<Record<string, string>> = {
  "missions/artemis-i/mission.json": "0b27c9a0a8f22fcc",
  "missions/artemis-i/status.json": "f6ed82ac8f889a59",
  "missions/artemis-i/trajectories-1-002a235bb6c738.json": "b964c57afdd4f044",
  "missions/artemis-ii/mission.json": "eac313400582bc7f",
  "missions/artemis-ii/status.json": "81b5ed05bac2e5e9",
  "missions/artemis-ii/trajectories-1-081f591179c7d6.json": "0a6abf2207c9f0f6",
  "missions/nrol97/mission.json": "533945222da2def2",
  "missions/nrol97/status.json": "6e0b381ef4708ace",
  "missions/nrol97/trajectories-1-000eb21f14610f.json": "e949fbbe5415359d",
  "missions/roman/mission.json": "a5ca4d2dfb4f0dc9",
  "missions/roman/status.json": "045dd528268176f1",
  "missions/roman/trajectories-1-0729ac4cc3ad1a.json": "773d8847f0f9e4ca",
  "missions/sl-10-42/mission.json": "2606507d955df81a",
  "missions/sl-10-42/status.json": "b1c0021db76f9f22",
  "missions/sl-10-42/trajectories-1-093968d44fba16.json": "b33571676f4c480c",
  "missions/starship-flight-15/mission.json": "87d74baf1f733ec3",
  "missions/starship-flight-15/status.json": "4207d737cce587c8",
  "missions/starship-flight-15/trajectories-1-1ebdb39c704bd1.json":
    "b27e947152d350a3",
  "missions/starship-flight-16/mission.json": "4effe1a57e28dfde",
  "missions/starship-flight-16/status.json": "d3cd46ecfcdb8476",
  "missions/starship-flight-16/trajectories-1-0f096e4248d60c.json":
    "12252455740fa480",
};

// Publishing builds every mission's trajectories, Flight 15's among them.
const PUBLISHING_TIMEOUT_MS = 60_000;

test(
  "the missions of data/missions/ publish the bytes pinned for them",
  async () => {
    vi.stubEnv("SOURCE_DATE_EPOCH", SOURCE_DATE_EPOCH);
    vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
    try {
      const area = await publishDataFolder();
      const entries = area.missions
        .flatMap(({ files }) => files)
        .map(({ path, text }): [string, string] => [
          path,
          createHash("sha256").update(text).digest("hex").slice(0, 16),
        ])
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const published = Object.fromEntries(entries);
      const table = entries
        .map(([path, digest]) => `  "${path}": "${digest}",`)
        .join("\n");
      expect(
        published,
        `The published bytes changed. If you meant them to, paste this as PINNED:\n{\n${table}\n}\n`,
      ).toEqual(PINNED);
    } finally {
      vi.unstubAllEnvs();
    }
  },
  PUBLISHING_TIMEOUT_MS,
);
