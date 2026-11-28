// Up-front checks on what the acceptance bar is given besides the
// trajectory. A fact or a tolerance that is not a usable number would make
// every comparison with it meaningless, so the bar refuses to judge rather
// than report on it.

import type { GeodeticPosition } from "../geometry/geodesy";
import {
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
  WGS84_SEMI_MINOR_AXIS_M,
} from "../geometry/wgs84";
import { LIMITS } from "../trajectory/limits";
import type { MissionEvent } from "../trajectory/trajectory";
import { assertWellFormedEvents } from "../trajectory/well-formed";
import type { PlannedEnd } from "./ends";
import type { AcceptanceTolerances } from "./tolerances";
import { ACCEPTANCE_TOLERANCES } from "./tolerances";

function unusable(path: string, problem: string): never {
  throw new RangeError(`${path}: ${problem}`);
}

function checkNumber(
  value: number,
  path: string,
  { min, max }: { readonly min: number; readonly max: number },
): void {
  if (!Number.isFinite(value)) {
    unusable(path, `must be a finite number, got ${String(value)}`);
  }
  if (value < min || value > max) {
    unusable(
      path,
      `must be from ${String(min)} to ${String(max)}, got ${String(value)}`,
    );
  }
}

/** The events are well formed, as `assertWellFormed` checks them. */
export function assertUsableEvents(
  events: readonly MissionEvent[],
  path: string,
): void {
  assertWellFormedEvents(events, path);
}

/** A place with a latitude, a longitude and an altitude that can be used. */
export function assertUsablePlace(place: GeodeticPosition, path: string): void {
  checkNumber(place.latitudeRad, `${path}.latitudeRad`, {
    min: -Math.PI / 2,
    max: Math.PI / 2,
  });
  checkNumber(place.longitudeRad, `${path}.longitudeRad`, {
    min: -2 * Math.PI,
    max: 2 * Math.PI,
  });
  checkNumber(place.altitudeM, `${path}.altitudeM`, {
    min: -LIMITS.maxPositionComponentM,
    max: LIMITS.maxPositionComponentM,
  });
}

/** A planned end of a known kind, with usable numbers. */
export function assertUsablePlannedEnd(end: PlannedEnd, path: string): void {
  switch (end.kind) {
    case "fixed-site":
    case "droneship":
      assertUsablePlace(end.position, `${path}.position`);
      return;
    case "orbit": {
      const { orbit } = end;
      const orbitPath = `${path}.orbit`;
      const altitude = {
        min: -WGS84_SEMI_MAJOR_AXIS_M,
        max: LIMITS.maxPositionComponentM,
      };
      checkNumber(
        orbit.perigeeAltitudeM,
        `${orbitPath}.perigeeAltitudeM`,
        altitude,
      );
      checkNumber(orbit.apogeeAltitudeM, `${orbitPath}.apogeeAltitudeM`, {
        ...altitude,
        min: orbit.perigeeAltitudeM,
      });
      checkNumber(orbit.inclinationRad, `${orbitPath}.inclinationRad`, {
        min: 0,
        max: Math.PI,
      });
      if (orbit.ascendingNode !== undefined) {
        const nodePath = `${orbitPath}.ascendingNode`;
        checkNumber(
          orbit.ascendingNode.longitudeRad,
          `${nodePath}.longitudeRad`,
          {
            min: -2 * Math.PI,
            max: 2 * Math.PI,
          },
        );
        checkNumber(
          orbit.ascendingNode.toleranceRad,
          `${nodePath}.toleranceRad`,
          {
            min: 0,
            max: Math.PI,
          },
        );
      }
      return;
    }
    case "departure-orbit": {
      const { orbit } = end;
      const orbitPath = `${path}.orbit`;
      checkNumber(
        orbit.c3WithOblatenessM2PerS2,
        `${orbitPath}.c3WithOblatenessM2PerS2`,
        {
          min: (-2 * WGS84_GM_M3_PER_S2) / WGS84_SEMI_MINOR_AXIS_M,
          max:
            LIMITS.maxVelocityComponentMPerS * LIMITS.maxVelocityComponentMPerS,
        },
      );
      checkNumber(orbit.perigeeAltitudeM, `${orbitPath}.perigeeAltitudeM`, {
        min: -WGS84_SEMI_MAJOR_AXIS_M,
        max: LIMITS.maxPositionComponentM,
      });
      checkNumber(orbit.inclinationRad, `${orbitPath}.inclinationRad`, {
        min: 0,
        max: Math.PI,
      });
      if (orbit.ascendingNode !== undefined) {
        const nodePath = `${orbitPath}.ascendingNode`;
        checkNumber(
          orbit.ascendingNode.longitudeRad,
          `${nodePath}.longitudeRad`,
          { min: -2 * Math.PI, max: 2 * Math.PI },
        );
        checkNumber(
          orbit.ascendingNode.toleranceRad,
          `${nodePath}.toleranceRad`,
          { min: 0, max: Math.PI },
        );
      }
      if (orbit.passesThrough !== undefined) {
        const throughPath = `${orbitPath}.passesThrough`;
        const { missionClockSeconds, inertial } = orbit.passesThrough;
        checkNumber(missionClockSeconds, `${throughPath}.missionClockSeconds`, {
          min: -LIMITS.maxMissionClockSeconds,
          max: LIMITS.maxMissionClockSeconds,
        });
        inertial.positionM.forEach((component, index) => {
          checkNumber(
            component,
            `${throughPath}.inertial.positionM[${String(index)}]`,
            {
              min: -LIMITS.maxPositionComponentM,
              max: LIMITS.maxPositionComponentM,
            },
          );
        });
        inertial.velocityMPerS.forEach((component, index) => {
          checkNumber(
            component,
            `${throughPath}.inertial.velocityMPerS[${String(index)}]`,
            {
              min: -LIMITS.maxVelocityComponentMPerS,
              max: LIMITS.maxVelocityComponentMPerS,
            },
          );
        });
      }
      return;
    }
    case "separation":
      checkNumber(end.missionClockSeconds, `${path}.missionClockSeconds`, {
        min: -LIMITS.maxMissionClockSeconds,
        max: LIMITS.maxMissionClockSeconds,
      });
      return;
    default:
      // Unreachable for typed callers; a JavaScript caller may still get here.
      unusable(
        `${path}.kind`,
        'must be "fixed-site", "droneship", "orbit", "departure-orbit" or "separation"',
      );
  }
}

/**
 * Tolerances with every number the defaults have, each finite and not
 * negative.
 */
export function assertUsableTolerances(tolerances: AcceptanceTolerances): void {
  const keys = Object.keys(
    ACCEPTANCE_TOLERANCES,
  ) as readonly (keyof AcceptanceTolerances)[];
  for (const key of keys) {
    const value: unknown = tolerances[key];
    const path = `tolerances.${key}`;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      unusable(
        path,
        `must be a finite number, at least 0, got ${typeof value === "number" ? String(value) : typeof value}`,
      );
    }
  }
}
