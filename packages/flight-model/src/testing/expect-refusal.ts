import { expect } from "vitest";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";

/** Asserts that a call throws a MalformedTrajectoriesError at a path. */
export function expectRefusal(
  call: () => unknown,
  path: string,
  problem: RegExp,
): void {
  let thrown: unknown;
  try {
    call();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(MalformedTrajectoriesError);
  expect((thrown as MalformedTrajectoriesError).path).toBe(path);
  expect((thrown as Error).message).toMatch(problem);
}
