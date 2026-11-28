import { hypot } from "../math/math";

/** Why Newton's method stopped without a solution. */
export type SolveFailure =
  /** The step from the last guess made the residual no smaller, even halved. */
  | "no-improvement"
  /** The Jacobian could not be inverted. */
  | "singular"
  /** The iterations ran out before the residual was small enough. */
  | "no-convergence";

export type SolveResult =
  | { readonly solved: true; readonly x: readonly number[] }
  | {
      readonly solved: false;
      readonly failure: SolveFailure;
      /** The last iterate, the guess the search had reached when it stopped. */
      readonly x: readonly number[];
    };

export interface SolveOptions {
  /**
   * The step for the finite differences that estimate the Jacobian: one
   * for every unknown, or one each when the unknowns differ in scale.
   */
  readonly differenceStep: number | readonly number[];
  /** The largest residual accepted as a solution, by its length. */
  readonly tolerance: number;
  readonly maxIterations: number;
  /**
   * The most each unknown may change in one step, if limited: a longer step
   * is shortened, whole, until every change is within its limit, so that a
   * search far from its answer cannot leap to where the model means
   * nothing.
   */
  readonly largestStep?: readonly number[];
}

/** The longest a halved step may get before the search gives up. */
const MOST_HALVINGS = 20;

function size(vector: readonly number[]): number {
  let size = 0;
  for (const component of vector) size = hypot(size, component);
  return size;
}

/**
 * The solution x of the square linear system A x = b, by Gaussian
 * elimination with partial pivoting; undefined when A is singular. `columns`
 * holds A by column.
 */
function solveLinear(
  columns: readonly (readonly number[])[],
  b: readonly number[],
): number[] | undefined {
  const n = b.length;
  const rows = b.map((value, row) => [
    ...columns.map((column) => column[row] ?? Number.NaN),
    value,
  ]);
  for (let pivot = 0; pivot < n; pivot += 1) {
    let best = pivot;
    for (let row = pivot + 1; row < n; row += 1) {
      if (
        Math.abs(rows[row]?.[pivot] ?? 0) > Math.abs(rows[best]?.[pivot] ?? 0)
      ) {
        best = row;
      }
    }
    const pivotRow = rows[best];
    if (pivotRow === undefined) return undefined;
    rows[best] = rows[pivot] ?? pivotRow;
    rows[pivot] = pivotRow;
    const pivotValue = pivotRow[pivot] ?? 0;
    if (!Number.isFinite(pivotValue) || pivotValue === 0) return undefined;
    for (let row = pivot + 1; row < n; row += 1) {
      const current = rows[row];
      if (current === undefined) continue;
      const factor = (current[pivot] ?? 0) / pivotValue;
      for (let column = pivot; column <= n; column += 1) {
        current[column] =
          (current[column] ?? 0) - factor * (pivotRow[column] ?? 0);
      }
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    const current = rows[row] ?? [];
    let sum = current[n] ?? 0;
    for (let column = row + 1; column < n; column += 1) {
      sum -= (current[column] ?? 0) * (x[column] ?? 0);
    }
    x[row] = sum / (current[row] ?? Number.NaN);
  }
  return x.every(Number.isFinite) ? x : undefined;
}

/**
 * Finds x with `residual(x)` no longer than `tolerance`, by Newton's method
 * from a first guess, with a Jacobian from forward differences. A step that
 * would make the residual larger is halved, up to twenty times; if none
 * helps, the search stops and says so rather than accept a worse answer,
 * giving the last guess it reached.
 * Deterministic: the same inputs give the same answer, bit for bit.
 */
export function solveNewton(
  residual: (x: readonly number[]) => readonly number[],
  guess: readonly number[],
  { differenceStep, tolerance, maxIterations, largestStep }: SolveOptions,
): SolveResult {
  let x = guess;
  let r = residual(x);
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    if (size(r) <= tolerance) return { solved: true, x };
    const base = r;
    const columns = x.map((_, axis) => {
      const stepSize =
        typeof differenceStep === "number"
          ? differenceStep
          : (differenceStep[axis] ?? Number.NaN);
      const nudged = x.map((value, i) =>
        i === axis ? value + stepSize : value,
      );
      return residual(nudged).map(
        (value, i) => (value - (base[i] ?? Number.NaN)) / stepSize,
      );
    });
    const fullStep = solveLinear(
      columns,
      base.map((value) => -value),
    );
    if (fullStep === undefined)
      return { solved: false, failure: "singular", x };
    const shortening = Math.max(
      1,
      ...fullStep.map(
        (change, i) => Math.abs(change) / (largestStep?.[i] ?? Infinity),
      ),
    );
    const step = fullStep.map((change) => change / shortening);
    let fraction = 1;
    let next = x.map((value, i) => value + (step[i] ?? 0));
    let nextResidual = residual(next);
    let halvings = 0;
    while (!(size(nextResidual) < size(base))) {
      if (halvings === MOST_HALVINGS) {
        return { solved: false, failure: "no-improvement", x };
      }
      halvings += 1;
      fraction /= 2;
      next = x.map((value, i) => value + fraction * (step[i] ?? 0));
      nextResidual = residual(next);
    }
    x = next;
    r = nextResidual;
  }
  return size(r) <= tolerance
    ? { solved: true, x }
    : { solved: false, failure: "no-convergence", x };
}

/**
 * Finds x with `residual(x, 1)` no longer than `tolerance`, by solving
 * `residual(x, k / steps)` for k = 1 to `steps` in turn, each from the
 * last one's answer: a continuation, for a problem whose first guess is too
 * far from its answer for Newton's method alone. The residual is meant to
 * move its target from wherever the first guess leads, at 0, to the real
 * target, at 1. Stops at the first step that fails, and says why, with
 * that step's last iterate.
 */
export function solveByContinuation(
  residual: (x: readonly number[], fraction: number) => readonly number[],
  guess: readonly number[],
  steps: number,
  options: SolveOptions,
): SolveResult {
  let x = guess;
  for (let step = 1; step <= steps; step += 1) {
    const result = solveNewton((y) => residual(y, step / steps), x, options);
    if (!result.solved) return result;
    x = result.x;
  }
  return { solved: true, x };
}
