// Starts one local backend for the whole run, and stops it after.
import type { TestProject } from "vitest/node";
import { startLocalBackend } from "./backend";

declare module "vitest" {
  export interface ProvidedContext {
    backend: { url: string; adminKey: string };
  }
}

export default async function setup(project: TestProject) {
  const backend = await startLocalBackend();
  project.provide("backend", { url: backend.url, adminKey: backend.adminKey });
  return async () => {
    await backend.stop();
  };
}
