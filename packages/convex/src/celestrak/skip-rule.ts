/**
 * Which launches the CelesTrak job never asks about: those whose payloads
 * are unlikely to have public GP data, decided from the stored Launch
 * Library 2 launch alone. CelesTrak answers a launch with no public data
 * with a 404, and its usage policy asks a program to stop on any answer
 * but a 200, so each such launch asked about stops the source until the
 * maintainer clears it.
 *
 * A skipped launch is never asked about, so a wrong skip loses its data,
 * while a wrong ask costs only a stop the maintainer clears. So the rule skips
 * only what is clearly classified or clearly suborbital, and asks about
 * everything else. It reads these fields of the stored launch:
 *
 * - `mission.orbit`, for a suborbital flight: an orbit whose `abbrev` is
 *   "Sub" or whose `name` is "Suborbital", as Launch Library 2 gives
 *   Starship's test flights 10 to 13. Nothing of a suborbital flight stays
 *   up to be cataloged.
 * - `name` and `mission.name`, for a classified national security launch:
 *   a name with "NROL-" and a number (the National Reconnaissance Office's
 *   launches, such as "NROL-97"), "USSF-" and a number (the US Space
 *   Force's, such as "USSF-627", or "OTV-8 (X-37B) (USSF-36)"), or the
 *   words "National Reconnaissance Office".
 * - `mission.type`, to confirm it: such a name is skipped only when the
 *   type is "Government/Top Secret", or unknown (`null`, or missing on a
 *   launch stored before the type was kept). A known type of another kind,
 *   such as "Navigation", is asked about.
 *
 * "Government/Top Secret" alone is not enough: Launch Library 2 gives it to
 * every military launch, among them the Space Development Agency's
 * Transport Layer launches and Luxembourg's NAOS, which are not clearly
 * classified, so those are asked about.
 */

/** What the rule reads of a stored Launch Library 2 launch. */
export interface LaunchToJudge {
  name: string;
  mission: {
    name: string;
    orbit: { name: string; abbrev: string } | null;
    type?: string | null;
  } | null;
}

/** Why a launch is skipped: `classified` or `suborbital`, and a sentence for the maintainer. */
export interface SkipReason {
  kind: "classified" | "suborbital";
  reason: string;
}

/** Launch Library 2's mission type for national security launches. */
export const CLASSIFIED_MISSION_TYPE = "Government/Top Secret";

const NATIONAL_SECURITY_NAME =
  /\b(?:NROL|USSF)-\d+\b|\bNational Reconnaissance Office\b/i;

/**
 * Why the job never asks about `launch`, or `null` if it asks. Pure: the
 * same launch always gives the same answer.
 */
export function skipReason(launch: LaunchToJudge): SkipReason | null {
  const orbit = launch.mission?.orbit ?? null;
  if (
    orbit !== null &&
    (orbit.abbrev.trim().toLowerCase() === "sub" ||
      orbit.name.trim().toLowerCase() === "suborbital")
  ) {
    return {
      kind: "suborbital",
      reason: `Launch Library 2 gives its orbit as "${orbit.name}", so nothing of it stays in orbit to be cataloged.`,
    };
  }
  const type = launch.mission?.type ?? null;
  const named = [launch.name, launch.mission?.name ?? ""]
    .map((name) => NATIONAL_SECURITY_NAME.exec(name)?.[0])
    .find((match) => match !== undefined);
  if (
    named !== undefined &&
    (type === null || type === CLASSIFIED_MISSION_TYPE)
  ) {
    return {
      kind: "classified",
      reason:
        type === null
          ? `Its name, with "${named}", marks a classified national security launch, whose payloads are unlikely to have public GP data; Launch Library 2's mission type is not stored for it.`
          : `Its name, with "${named}", and its mission type, "${type}", mark a classified national security launch, whose payloads are unlikely to have public GP data.`,
    };
  }
  return null;
}
