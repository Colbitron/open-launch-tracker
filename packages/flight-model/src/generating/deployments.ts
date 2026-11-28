// How a mission's deployments become vehicles and events. Which of the ways
// of doing it is best is an open choice, so it is made here and nowhere
// else: `deploymentRule` is the only place another variant
// would change. The generator asks it which payload vehicles the mission
// has, which payload a deployment concerns, and how the deployments are
// attached once every event has its vehicles.
//
// The reason a choice is needed: the plan reader refuses a vehicle with two
// events of one name (data/README.md, "Two events with one name for one
// vehicle"), and a rideshare lists one `deployment` per payload, all carried
// by the upper stage.

import type { EventCatalog } from "../plan/event-catalog";
import type { DraftEvent, EntryEvent } from "./generated-event";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { GeneratedVehicle } from "./vehicles";

const DEPLOYMENTS: readonly string[] = [
  "deployment",
  "deployment-start",
  "deployment-end",
];

const PAYLOAD_BATCH_ID = "payload-batch";

function payloadId(number: number): string {
  return `payload-${String(number)}`;
}

/** What the deployment rule says of one mission. */
export interface DeploymentRule {
  /**
   * The payload vehicles, after the rocket's own: the payload batch
   * (`payload-batch`) if a deployment concerns one, then a `payload` for
   * each deployment of a single payload (`payload-1`, `payload-2`, … in the
   * order listed).
   */
  readonly payloads: readonly GeneratedVehicle[];
  /**
   * Whether an event concerns a payload vehicle of its wording's kind, where
   * the rule decides it: a deployment concerns its own payload alone among
   * the payloads. `undefined` where it is not the rule's to decide.
   */
  readonly concerns: (
    event: EntryEvent,
    vehicle: GeneratedVehicle,
  ) => boolean | undefined;
  /**
   * The events, once each has its vehicles, with the deployments attached:
   * events placed for the carrying vehicle follow, in the list, the
   * deployment they are placed at, and point at its entry.
   */
  readonly attach: (events: readonly DraftEvent[]) => {
    readonly events: readonly DraftEvent[];
    readonly reports: readonly GenerationReport[];
  };
}

/**
 * The rule in use, the scoping's variant E, for a mission whose kept entries
 * are `entries`: each payload, or the payload batch, has its own
 * `deployment`. A mission with one `deployment` keeps it for the carrying
 * vehicle too, as its wording's kinds say. A mission with two or more gives
 * them to their payloads alone, and gives the carrying vehicle one
 * `deployment-start` at the first of them and one `deployment-end` at the
 * last, so that its last event is still its last deployment.
 * `deployment-start` and `deployment-end` entries that SpaceX itself lists,
 * as for Starship Flight 15's batch, are left as they are.
 */
export function deploymentRule(
  entries: readonly EntryEvent[],
  eventCatalog: EventCatalog,
): DeploymentRule {
  const deploymentEntries = entries.filter(({ name }) =>
    DEPLOYMENTS.includes(name),
  );
  const batch = deploymentEntries.some(({ wordingKinds }) =>
    wordingKinds.includes("payload-batch"),
  );
  const payloadAt = new Map<number, string>();
  for (const entry of deploymentEntries) {
    if (entry.name === "deployment" && entry.wordingKinds.includes("payload")) {
      payloadAt.set(entry.listedAt, payloadId(payloadAt.size + 1));
    }
  }
  const payloads: readonly GeneratedVehicle[] = [
    ...(batch ? [{ id: PAYLOAD_BATCH_ID, kind: "payload-batch" }] : []),
    ...[...payloadAt.values()].map((id) => ({ id, kind: "payload" })),
  ];
  const isPayload = (id: string) =>
    payloads.some((vehicle) => vehicle.id === id);

  return {
    payloads,
    concerns: (event, vehicle) =>
      vehicle.kind === "payload" && DEPLOYMENTS.includes(event.name)
        ? payloadAt.get(event.listedAt) === vehicle.id
        : undefined,
    attach: (events) => {
      const deployments = events.filter(({ name }) => name === "deployment");
      if (deployments.length < 2) return { events, reports: [] };

      const carriers = [
        ...new Set(
          deployments.flatMap(({ vehicleIds }) =>
            vehicleIds.filter((id) => !isPayload(id)),
          ),
        ),
      ];
      const first = deployments.reduce((earliest, event) =>
        event.missionClockSeconds < earliest.missionClockSeconds
          ? event
          : earliest,
      );
      const last = deployments.reduce((latest, event) =>
        event.missionClockSeconds >= latest.missionClockSeconds
          ? event
          : latest,
      );
      const reports: GenerationReport[] = [];
      const placed = (at: DraftEvent, name: string): readonly DraftEvent[] => {
        if (carriers.length === 0) return [];
        const canonical = eventCatalog.events.get(name);
        if (canonical === undefined) {
          reports.push(
            report(
              "event-not-in-the-catalog",
              `the deployment rule places "${name}" for ${carriers.map((id) => `"${id}"`).join(", ")} here, and the event catalog passed has no such event`,
              { entries: [at.source], vehicleIds: carriers },
            ),
          );
          return [];
        }
        return [
          {
            ...at,
            name,
            canonical,
            vehicleIds: carriers,
            basis: "deployment-rule",
          },
        ];
      };

      return {
        events: events.flatMap((event) => {
          if (event.name !== "deployment") return [event];
          const own = event.vehicleIds.filter(isPayload);
          return [
            own.length === 0 ? event : { ...event, vehicleIds: own },
            ...(event === first ? placed(event, "deployment-start") : []),
            ...(event === last ? placed(event, "deployment-end") : []),
          ];
        }),
        reports,
      };
    },
  };
}
