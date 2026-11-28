// Helpers for the readers' tests: edit a copy of a snapshot file at a path.
import { expect } from "vitest";
import type { ReadResult, ShapeDifference } from "./read-result";

type Edit =
  | { set: unknown }
  | { rename: string }
  | { remove: true }
  | { addField: string; value: unknown };

/** A deep copy of `json` with one change at `path`, leaving the original alone. */
export function edited(
  json: unknown,
  path: readonly (string | number)[],
  edit: Edit,
): unknown {
  const copy: unknown = JSON.parse(JSON.stringify(json));
  let parent: unknown = copy;
  for (const step of path.slice(0, -1)) {
    parent = (parent as Record<string | number, unknown>)[step];
  }
  const container = parent as Record<string | number, unknown>;
  const last = path.at(-1);
  if (last === undefined) throw new Error("A path must name a field.");
  if ("set" in edit) {
    container[last] = edit.set;
  } else if ("rename" in edit) {
    container[edit.rename] = container[last];
    Reflect.deleteProperty(container, last);
  } else if ("remove" in edit) {
    Reflect.deleteProperty(container, last);
  } else {
    (container[last] as Record<string, unknown>)[edit.addField] = edit.value;
  }
  return copy;
}

/** The value of a result that must have been read. */
export function readValue<T>(result: ReadResult<T>): T {
  if (result.outcome !== "read") {
    throw new Error(`Expected the file to be read: ${JSON.stringify(result)}`);
  }
  return result.value;
}

/**
 * The differences of a result that must report a shape change, or, when
 * `outcome` says so, of one that must have read only some entries.
 */
export function differencesOf(
  result: ReadResult<unknown>,
  outcome: "shapeChanged" | "partlyRead" = "shapeChanged",
): readonly ShapeDifference[] {
  expect(result.outcome).toBe(outcome);
  return result.outcome === outcome ? result.differences : [];
}
