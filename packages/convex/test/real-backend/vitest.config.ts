// The tests against Convex's local backend, kept out of `pnpm test` and so
// out of `pnpm check`: they need the backend binary and take minutes. Run
// them with `pnpm test:real-backend` (see the README).
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["*.real.ts"],
    globalSetup: ["./global-setup.ts"],
    // One file, run in order: the sequences share one deployment.
    fileParallelism: false,
    // The conflict tests print what the log showed.
    silent: false,
    reporters: ["verbose"],
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
});
