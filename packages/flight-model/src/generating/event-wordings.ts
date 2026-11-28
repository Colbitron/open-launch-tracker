import {
  fail,
  readArray,
  readObject,
  readString,
} from "../trajectory-file/read-json";
import type { CanonicalEvent, EventCatalog } from "../plan/event-catalog";
import { at, readDistinctNames } from "../plan/read-data";

/** What the event-name mapping says of one wording. */
export type WordingOutcome =
  | {
      readonly kind: "event";
      readonly event: CanonicalEvent;
      /** The kinds of vehicle the wording concerned where it was seen. */
      readonly vehicleKinds: readonly string[];
    }
  | { readonly kind: "ignored"; readonly reason: string }
  /** Listed in `unmappedWordings`, for the maintainer to rule on. */
  | { readonly kind: "awaiting-ruling"; readonly reason: string };

/** How a description was matched to a wording. */
export type MatchedBy = "exact" | "normalized" | "pattern";

export type DescriptionMatch = WordingOutcome & {
  readonly matchedBy: MatchedBy;
};

/**
 * The wordings of the event-name mapping (`data/event-names.json`), read
 * for matching SpaceX's timeline descriptions: by exact wording, by
 * normalized wording, and by the one pattern for deployments.
 */
export interface EventWordings {
  readonly exact: ReadonlyMap<string, WordingOutcome>;
  readonly normalized: ReadonlyMap<string, WordingOutcome>;
  /**
   * The outcome of a description of the rideshare form, "<payload> deploys,
   * manifested by <who>": the one every listed wording of that form has.
   * Absent if no listed wording has that form.
   */
  readonly manifestedDeployment?: WordingOutcome;
}

/** The file's `matching.normalize`, step by step. */
export function normalizeDescription(description: string): string {
  const key = description.replace(/\s+/g, " ").trim().toLowerCase();
  return key.endsWith(".") ? key.slice(0, -1) : key;
}

/**
 * A payload's deployment as SpaceX words a rideshare's: the payload named,
 * the verb, and who manifested it ("Same event, different words" in
 * data/README.md), matched against a normalized description. Without the
 * manifester the verb alone is not enough: "Fairing deployment" and "Main
 * Parachutes Deploy" are other events.
 */
const MANIFESTED_DEPLOYMENT = /^.+ deploys?, manifested by .+$/;

function sameOutcome(a: WordingOutcome, b: WordingOutcome): boolean {
  if (a.kind === "event" && b.kind === "event") {
    return (
      a.event.name === b.event.name &&
      a.vehicleKinds.join() === b.vehicleKinds.join()
    );
  }
  return a.kind === b.kind;
}

function describeOutcome(outcome: WordingOutcome): string {
  switch (outcome.kind) {
    case "event":
      return `"${outcome.event.name}" for ${outcome.vehicleKinds.join(", ")}`;
    case "ignored":
      return "ignored";
    default:
      return "awaiting the maintainer's ruling";
  }
}

function readWording(
  value: unknown,
  path: string,
  eventCatalog: EventCatalog,
): { readonly wording: string; readonly outcome: WordingOutcome } {
  const json = readObject(
    value,
    path,
    ["wording"],
    ["event", "ignored", "vehicleKinds"],
  );
  const wording = readString(json.wording, `${path}.wording`);
  if (wording.trim() === "") fail(`${path}.wording`, "must not be blank");
  if ((json.event === undefined) === (json.ignored === undefined)) {
    fail(path, 'must have either "event" or "ignored", and not both');
  }
  if (json.ignored !== undefined) {
    return {
      wording,
      outcome: {
        kind: "ignored",
        reason: readString(json.ignored, `${path}.ignored`),
      },
    };
  }
  const name = readString(json.event, `${path}.event`);
  const event = eventCatalog.events.get(name);
  if (event === undefined) {
    fail(`${path}.event`, `"${name}" is not a canonical event name`);
  }
  const vehicleKinds = readDistinctNames(
    json.vehicleKinds,
    `${path}.vehicleKinds`,
  );
  vehicleKinds.forEach((kind, index) => {
    if (!event.vehicleKinds.includes(kind)) {
      fail(
        at(`${path}.vehicleKinds`, index),
        `"${kind}" is not one of the kinds "${name}" concerns (${event.vehicleKinds.join(", ")})`,
      );
    }
  });
  return { wording, outcome: { kind: "event", event, vehicleKinds } };
}

/**
 * Reads the wordings of the event-name mapping (`data/event-names.json`,
 * parsed), which `readEventCatalog` leaves out: `wordings`, each mapped
 * to a canonical event with the vehicle kinds it concerned or marked
 * ignored, and `unmappedWordings`, awaiting the maintainer's ruling. Throws a
 * `MalformedTrajectoriesError` with a path starting `eventNames` for a
 * wording listed twice, a wording with both or neither of `event` and
 * `ignored`, an event that is not in the catalog, a vehicle kind the
 * event does not concern, two wordings that normalize alike with different
 * outcomes, and listed wordings of the rideshare deployment form that do
 * not all have one outcome, since the pattern rule gives that outcome to
 * every new wording of the form.
 */
export function readEventWordings(
  json: unknown,
  eventCatalog: EventCatalog,
): EventWordings {
  const file = readObject(
    json,
    "eventNames",
    ["wordings"],
    ["unmappedWordings"],
  );
  const listed = readArray(file.wordings, "eventNames.wordings").map(
    (value, index) => ({
      path: at("eventNames.wordings", index),
      ...readWording(value, at("eventNames.wordings", index), eventCatalog),
    }),
  );
  const awaiting =
    file.unmappedWordings === undefined
      ? []
      : readArray(file.unmappedWordings, "eventNames.unmappedWordings").map(
          (value, index) => {
            const path = at("eventNames.unmappedWordings", index);
            const entry = readObject(value, path, ["wording", "reason"]);
            const outcome: WordingOutcome = {
              kind: "awaiting-ruling",
              reason: readString(entry.reason, `${path}.reason`),
            };
            return {
              path,
              wording: readString(entry.wording, `${path}.wording`),
              outcome,
            };
          },
        );

  const exact = new Map<string, WordingOutcome>();
  const normalized = new Map<
    string,
    { readonly outcome: WordingOutcome; readonly path: string }
  >();
  for (const { path, wording, outcome } of [...listed, ...awaiting]) {
    if (exact.has(wording)) fail(`${path}.wording`, "is listed twice");
    exact.set(wording, outcome);
    const key = normalizeDescription(wording);
    const earlier = normalized.get(key);
    if (earlier !== undefined && !sameOutcome(earlier.outcome, outcome)) {
      fail(
        `${path}.wording`,
        `normalizes like the wording at ${earlier.path}, but is ${describeOutcome(outcome)} where that one is ${describeOutcome(earlier.outcome)}`,
      );
    }
    if (earlier === undefined) normalized.set(key, { outcome, path });
  }

  let manifestedDeployment:
    { readonly outcome: WordingOutcome; readonly path: string } | undefined;
  for (const { path, wording, outcome } of listed) {
    if (!MANIFESTED_DEPLOYMENT.test(normalizeDescription(wording))) continue;
    if (manifestedDeployment === undefined) {
      manifestedDeployment = { outcome, path };
    } else if (!sameOutcome(manifestedDeployment.outcome, outcome)) {
      fail(
        `${path}.wording`,
        `has the rideshare deployment form, "<payload> deploys, manifested by <who>", but is ${describeOutcome(outcome)} where the wording at ${manifestedDeployment.path} is ${describeOutcome(manifestedDeployment.outcome)}; the pattern rule needs every wording of that form to have one outcome`,
      );
    }
  }

  return {
    exact,
    normalized: new Map(
      [...normalized].map(([key, { outcome }]) => [key, outcome]),
    ),
    ...(manifestedDeployment === undefined
      ? {}
      : { manifestedDeployment: manifestedDeployment.outcome }),
  };
}

/**
 * What the mapping says of a timeline description: its exact wording
 * first, then its normalized form, then the rideshare deployment pattern.
 * `undefined` for a description the mapping does not know.
 */
export function matchDescription(
  wordings: EventWordings,
  description: string,
): DescriptionMatch | undefined {
  const exact = wordings.exact.get(description);
  if (exact !== undefined) return { ...exact, matchedBy: "exact" };
  const key = normalizeDescription(description);
  const normalized = wordings.normalized.get(key);
  if (normalized !== undefined)
    return { ...normalized, matchedBy: "normalized" };
  const { manifestedDeployment } = wordings;
  if (manifestedDeployment !== undefined && MANIFESTED_DEPLOYMENT.test(key)) {
    return { ...manifestedDeployment, matchedBy: "pattern" };
  }
  return undefined;
}
