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
  "missions/artemis-i/status.json": "d466c0cc9bd39234",
  "missions/artemis-i/trajectories-1-18ee08ef644478.json": "bac08d1ada3b7fb5",
  "missions/artemis-ii/mission.json": "eac313400582bc7f",
  "missions/artemis-ii/status.json": "7027518e0bae2539",
  "missions/artemis-ii/trajectories-1-0c85d914bd47b3.json": "e4f641b66e8c1949",
  "missions/nrol97/mission.json": "533945222da2def2",
  "missions/nrol97/status.json": "78737bde4c473dda",
  "missions/nrol97/trajectories-1-16b581ccebf2a2.json": "d69b23e871b246bf",
  "missions/roman/mission.json": "a5ca4d2dfb4f0dc9",
  "missions/roman/status.json": "222d6c781fa27496",
  "missions/roman/trajectories-1-09fe60cac95ffa.json": "91a60395d3011dcb",
  "missions/sl-10-42/mission.json": "2606507d955df81a",
  "missions/sl-10-42/status.json": "47647eed61f2925c",
  "missions/sl-10-42/trajectories-1-04f7bfd40feda8.json": "38aba26368656f7e",
  "missions/starship-flight-15/mission.json": "87d74baf1f733ec3",
  "missions/starship-flight-15/status.json": "1208282582e06028",
  "missions/starship-flight-15/trajectories-1-0f47e55a729069.json":
    "a747a31d75fb22af",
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
