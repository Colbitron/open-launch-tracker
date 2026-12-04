// The wordings whose reading rests on the entries around them (data/README.md,
// "Outcomes and events from Launch Library 2"). Each check takes the mission's
// events in the order listed, pre-launch timeline first, and says whether
// one event's reading holds there. An event whose check fails is left out
// and reported, never attached under another reading.

import type { DraftEvent } from "./generated-event";
import type { ReportCode } from "./reports";
import type { GeneratedVehicle } from "./vehicles";

interface NeighborCheck {
  /** The description it applies to, normalized. */
  readonly key: string;
  readonly code: ReportCode;
  /** Why the reading fails at `index`, or `undefined` if it holds. */
  readonly fails: (
    events: readonly DraftEvent[],
    index: number,
    vehicles: readonly GeneratedVehicle[],
  ) => string | undefined;
}

const SECOND_ENGINE_START = /^second-engine-start-\d+$/;

function concernsKind(
  event: DraftEvent,
  kind: string,
  vehicles: readonly GeneratedVehicle[],
): boolean {
  return event.vehicleIds.some(
    (id) => vehicles.find((vehicle) => vehicle.id === id)?.kind === kind,
  );
}

/** The events listed after `index`, up to the first named one of `until`. */
function listedAfterUntil(
  events: readonly DraftEvent[],
  index: number,
  until: readonly string[],
): readonly DraftEvent[] {
  const after = events.slice(index + 1);
  const stop = after.findIndex(({ name }) => until.includes(name));
  return stop === -1 ? after : after.slice(0, stop);
}

const NEIGHBOR_CHECKS: readonly NeighborCheck[] = [
  {
    key: "2nd stage engine starts",
    code: "unnumbered-engine-start-out-of-place",
    fails: (events, index) => {
      const before = events.slice(0, index).map(({ name }) => name);
      if (!before.includes("stage-separation")) {
        return "is the first start, SES-1, only after stage separation, and no stage separation is listed before it";
      }
      if (before.some((name) => SECOND_ENGINE_START.test(name))) {
        return "is the first start, SES-1, only with no numbered start before it, and one is listed before it";
      }
      if (before.includes("second-engine-cutoff-1")) {
        return "is the first start, SES-1, only before the first cutoff, SECO-1, which is listed before it";
      }
      return undefined;
    },
  },
  {
    key: "landing burn start",
    code: "ship-landing-burn-start-out-of-place",
    fails: (events, index, vehicles) =>
      events
        .slice(0, index)
        .some(
          (event) =>
            event.name === "entry" && concernsKind(event, "ship", vehicles),
        )
        ? undefined
        : "is the ship's only after the ship's entry, and no entry of a ship is listed before it",
  },
  {
    key: "boostback burn",
    code: "single-time-burn-has-an-end",
    fails: (events, index) =>
      listedAfterUntil(events, index, ["entry-burn-start"]).some(
        ({ name }) => name === "boostback-burn-end",
      )
        ? "is taken as the boostback burn's start only if no end of that burn follows before the entry burn, and one does"
        : undefined,
  },
  {
    key: "deorbit burn",
    code: "single-time-burn-has-an-end",
    fails: (events, index) =>
      listedAfterUntil(events, index, ["trunk-jettison", "entry"]).some(
        ({ name }) => name === "deorbit-burn-end",
      )
        ? "is taken as the deorbit burn's start only if no end of that burn follows before the trunk jettison or entry, and one does"
        : undefined,
  },
  {
    key: "landing flip",
    code: "landing-flip-before-landing-burn",
    fails: (events, index, vehicles) => {
      const flip = events[index];
      if (flip === undefined) return undefined;
      const burnIndex = events.findIndex(
        (event) =>
          event.name === "landing-burn-start" &&
          concernsKind(event, "ship", vehicles),
      );
      const burn = events[burnIndex];
      if (burn === undefined) return undefined;
      return burnIndex < index &&
        burn.missionClockSeconds < flip.missionClockSeconds
        ? undefined
        : `comes before the ship's landing burn start at ${String(burn.missionClockSeconds)} s, where the Starship vehicle profile orders it after`;
    },
  },
];

/** The events whose reading fails a neighbor check, with the reason. */
export function failedNeighborChecks(
  events: readonly DraftEvent[],
  vehicles: readonly GeneratedVehicle[],
): ReadonlyMap<
  DraftEvent,
  { readonly code: ReportCode; readonly why: string }
> {
  const failed = new Map<
    DraftEvent,
    { readonly code: ReportCode; readonly why: string }
  >();
  events.forEach((event, index) => {
    for (const check of NEIGHBOR_CHECKS) {
      if (check.key !== event.key) continue;
      const why = check.fails(events, index, vehicles);
      if (why !== undefined) failed.set(event, { code: check.code, why });
    }
  });
  return failed;
}
