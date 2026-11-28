// The flight model's own mathematical functions against the runtime's, by
// tolerance, since the two may round differently: the FDLIBM ports within
// one ulp of the runtime's, as measured against Node 24, and `hypot` and
// `hypot3` within two. The ranges cover what the model uses, and beyond.
// The special values ECMAScript fixes exactly (zeros, infinities, NaN) must
// match exactly. A tolerance cannot catch a wrong last bit in a branch these
// draws seldom reach; math-golden.test.ts holds the ports to FDLIBM's own
// results bit for bit. The lint rule lets every test file call the
// runtime's functions; this one does so on purpose, to compare. A lasting
// test.

import { describe, expect, test } from "vitest";
import {
  acos,
  asin,
  atan,
  atan2,
  cos,
  exp,
  hypot,
  hypot3,
  integerPower,
  log,
  powerOfTen,
  sin,
  tan,
} from "./math";

/** For the ports of FDLIBM's functions. */
const TOLERANCE_ULPS = 1;
/** For hypot, a port too, and hypot3, the project's, as measured. */
const HYPOT_TOLERANCE_ULPS = 2;
const SAMPLES = 20_000;

const bits = new DataView(new ArrayBuffer(8));

/** A number's place in the ordered line of all numbers, −0 next to 0. */
function ordinal(x: number): bigint {
  bits.setFloat64(0, x);
  const raw = bits.getBigInt64(0);
  return raw < 0n ? -(raw & 0x7fff_ffff_ffff_ffffn) : raw;
}

/** How many numbers apart `a` and `b` are; 0 when both are NaN. */
function ulpsApart(a: number, b: number): number {
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return Number.isNaN(a) && Number.isNaN(b) ? 0 : Infinity;
  }
  if (a === b) return 0;
  const apart = ordinal(a) - ordinal(b);
  return Number(apart < 0n ? -apart : apart);
}

/** A seeded generator, so every run tries the same numbers. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

const random = generator(20_261_116);

/** Uniform on [from, to]. */
const uniform = (from: number, to: number) => () =>
  from + (to - from) * random();

/** Either sign, with a magnitude spread evenly in its logarithm. */
const anyMagnitude = (smallest: number, largest: number) => () => {
  const magnitude =
    smallest * Math.exp(random() * Math.log(largest / smallest));
  return random() < 0.5 ? -magnitude : magnitude;
};

function worstUlps(
  own: (x: number) => number,
  runtime: (x: number) => number,
  draw: () => number,
): { ulps: number; at: number } {
  let worst = { ulps: 0, at: Number.NaN };
  for (let i = 0; i < SAMPLES; i++) {
    const x = draw();
    const ulps = ulpsApart(own(x), runtime(x));
    if (ulps > worst.ulps) worst = { ulps, at: x };
  }
  return worst;
}

function worstUlps2(
  own: (y: number, x: number) => number,
  runtime: (y: number, x: number) => number,
  draw: () => number,
): { ulps: number; at: readonly number[] } {
  let worst: { ulps: number; at: readonly number[] } = { ulps: 0, at: [] };
  for (let i = 0; i < SAMPLES; i++) {
    const y = draw();
    const x = draw();
    const ulps = ulpsApart(own(y, x), runtime(y, x));
    if (ulps > worst.ulps) worst = { ulps, at: [y, x] };
  }
  return worst;
}

const SPECIAL = [
  0,
  -0,
  Infinity,
  -Infinity,
  Number.NaN,
  1,
  -1,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
];

const ONE_ARGUMENT = [
  // Angles of every kind, Earth's turn over the longest mission-clock time
  // (7.3 × 10⁴ rad), and arguments large enough for the long reduction.
  [
    "sin",
    sin,
    Math.sin,
    [uniform(-8, 8), uniform(-1e5, 1e5), anyMagnitude(1e-300, 1e300)],
  ],
  [
    "cos",
    cos,
    Math.cos,
    [uniform(-8, 8), uniform(-1e5, 1e5), anyMagnitude(1e-300, 1e300)],
  ],
  ["tan", tan, Math.tan, [uniform(-1.6, 1.6), anyMagnitude(1e-300, 1e300)]],
  ["atan", atan, Math.atan, [uniform(-3, 3), anyMagnitude(1e-300, 1e300)]],
  ["asin", asin, Math.asin, [uniform(-1, 1), anyMagnitude(1e-300, 1)]],
  ["acos", acos, Math.acos, [uniform(-1, 1), anyMagnitude(1e-300, 1)]],
  // The atmosphere's densities and the rocket equation, then everything
  // from underflow to overflow.
  ["exp", exp, Math.exp, [uniform(-25, 1), uniform(-746, 710)]],
  [
    "log",
    log,
    Math.log,
    [
      uniform(1e-9, 2),
      () => Math.abs(anyMagnitude(Number.MIN_VALUE, Number.MAX_VALUE)()),
    ],
  ],
] as const;

describe("the flight model's own mathematical functions", () => {
  test.each(ONE_ARGUMENT)(
    "agree with the runtime's %s within one ulp",
    (name, own, runtime, draws) => {
      for (const draw of draws) {
        const worst = worstUlps(own, runtime, draw);
        expect(worst.ulps, `${name}(${String(worst.at)})`).toBeLessThanOrEqual(
          TOLERANCE_ULPS,
        );
      }
    },
  );

  test("agree with the runtime's atan2 within one ulp, and hypot within two", () => {
    for (const draw of [
      anyMagnitude(1e-12, 1e12),
      anyMagnitude(1e-300, 1e300),
    ]) {
      for (const [name, own, runtime, tolerance] of [
        ["atan2", atan2, Math.atan2, TOLERANCE_ULPS],
        ["hypot", hypot, Math.hypot, HYPOT_TOLERANCE_ULPS],
        [
          "hypot3",
          (y: number, x: number) => hypot3(y, x, 0.7 * y - x),
          (y: number, x: number) => Math.hypot(y, x, 0.7 * y - x),
          HYPOT_TOLERANCE_ULPS,
        ],
      ] as const) {
        const worst = worstUlps2(own, runtime, draw);
        expect(
          worst.ulps,
          `${name}(${worst.at.join(", ")})`,
        ).toBeLessThanOrEqual(tolerance);
      }
    }
  });

  test("give exactly ECMAScript's results for zeros, infinities and NaN", () => {
    for (const [name, own, runtime] of ONE_ARGUMENT) {
      for (const x of SPECIAL) {
        const expected = runtime(x);
        const actual = own(x);
        // Only the cases ECMAScript fixes are compared exactly; the rest of
        // these are held to the tolerance above.
        const fixed =
          Number.isNaN(expected) ||
          !Number.isFinite(expected) ||
          expected === 0 ||
          expected === 1;
        if (fixed) expect(actual, `${name}(${String(x)})`).toBe(expected);
      }
    }
    for (const y of SPECIAL) {
      for (const x of SPECIAL) {
        for (const [name, own, runtime] of [
          ["atan2", atan2, Math.atan2],
          ["hypot", hypot, Math.hypot],
          [
            "hypot3",
            (a: number, b: number) => hypot3(a, b, 0),
            (a: number, b: number) => Math.hypot(a, b, 0),
          ],
        ] as const) {
          const expected = runtime(y, x);
          const fixed =
            Number.isNaN(expected) ||
            !Number.isFinite(expected) ||
            expected === 0;
          if (fixed) {
            expect(own(y, x), `${name}(${String(y)}, ${String(x)})`).toBe(
              expected,
            );
          } else {
            expect(ulpsApart(own(y, x), expected)).toBeLessThanOrEqual(
              HYPOT_TOLERANCE_ULPS,
            );
          }
        }
      }
    }
  });

  test("give powers of ten exactly, and whole powers by multiplying", () => {
    for (let n = 0; n <= 22; n++) {
      expect(powerOfTen(n)).toBe(Number(`1e${String(n)}`));
    }
    expect(() => powerOfTen(23)).toThrow(RangeError);
    expect(() => powerOfTen(0.5)).toThrow(RangeError);
    expect(integerPower(1.1, 1)).toBe(1.1);
    expect(integerPower(1.1, 4)).toBe(1.1 * 1.1 * 1.1 * 1.1);
    expect(() => integerPower(2, 0)).toThrow(RangeError);
  });
});
