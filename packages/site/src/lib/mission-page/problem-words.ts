// The words for why a mission could not be loaded, as message keys: a
// heading that names the problem and a sentence or two that say what it
// means, and what, if anything, the viewer can do. A malformed file is
// named by its kind and never quoted.
import type { Problem } from "#lib/mission-page/load-mission.js";

/** What a viewer can do about a problem, beyond leaving the page. */
export type Remedy =
  /** Try again; the page also tries by itself. */
  | "try-again"
  /** Reload the page, for a newer copy of the site. */
  | "reload"
  /** Nothing: the address itself is at fault. */
  | "none";

export function problemWords(problem: Problem | { kind: "no-mission" }) {
  switch (problem.kind) {
    case "no-mission":
      return {
        heading: "missionPage.problem.noMission.heading",
        body: "missionPage.problem.noMission.body",
        remedy: "none",
      } as const;
    case "not-found":
      return {
        heading: "missionPage.problem.notFound.heading",
        body: "missionPage.problem.notFound.body",
        remedy: "try-again",
      } as const;
    case "unreachable":
      return {
        heading: "missionPage.problem.unreachable.heading",
        body: "missionPage.problem.unreachable.body",
        remedy: "try-again",
      } as const;
    case "malformed":
      return {
        heading: "missionPage.problem.malformed.heading",
        body: `missionPage.problem.malformed.${problem.file}`,
        remedy: "try-again",
      } as const;
    case "newer-version":
      return {
        heading: "missionPage.problem.newerVersion.heading",
        body: "missionPage.problem.newerVersion.body",
        remedy: "reload",
      } as const;
    case "inconsistent":
      return {
        heading: "missionPage.problem.inconsistent.heading",
        body: "missionPage.problem.inconsistent.body",
        remedy: "try-again",
      } as const;
    case "trajectories-not-found":
      return {
        heading: "missionPage.problem.trajectoriesNotFound.heading",
        body: "missionPage.problem.trajectoriesNotFound.body",
        remedy: "try-again",
      } as const;
  }
}
