import { expect } from "vitest";
import { MalformedTrajectoriesError } from "../../trajectory/well-formed";

/**
 * A published file's text with the value at a path, written as error
 * messages write it but without the leading `file.`, changed. A change that
 * returns `undefined` removes the key.
 */
export function edited(
  text: string,
  path: string,
  change: (value: unknown) => unknown,
): string {
  const keys = path.match(/[^.[\]]+/g) ?? [];
  const copy = JSON.parse(text) as Record<string, unknown>;
  let parent = copy;
  for (const key of keys.slice(0, -1)) {
    parent = parent[key] as Record<string, unknown>;
  }
  const last = keys.at(-1) ?? "";
  parent[last] = change(parent[last]);
  return JSON.stringify(copy);
}

/**
 * Expects each input to be refused with a `MalformedTrajectoriesError` whose
 * message contains the given text, and never with any other error.
 */
export function expectRefused(
  parse: (text: string) => unknown,
  cases: readonly (readonly [input: string, message: string])[],
): void {
  for (const [input, message] of cases) {
    let thrown: unknown;
    try {
      parse(input);
    } catch (error) {
      thrown = error;
    }
    expect(thrown, message).toBeInstanceOf(MalformedTrajectoriesError);
    expect((thrown as Error).message).toContain(message);
  }
}
