// The flight model's own mathematical functions, so that its results, and
// so the published files' bytes, are the same in every JavaScript runtime.
//
// ECMAScript specifies addition, subtraction, multiplication, division and
// `Math.sqrt` exactly, as IEEE 754 binary64 operations rounded to nearest,
// but leaves `Math.sin`, `Math.cos`, `Math.atan2`, `Math.exp`, `Math.log`,
// `Math.hypot`, `Math.pow` and the `**` operator, among others, to each
// implementation ("implementation-approximated"). Node and Convex's default
// runtime were measured to differ by one bit in `Math.sin` and `Math.cos`
// on 2026-11-16, enough to change a trajectory file. Each function here is
// built only from the exactly specified operations, the exactly specified
// `Math.abs`, `Math.floor`, `Math.trunc` and integer bitwise operators, and
// typed arrays to read and write a number's two 32-bit words, so every
// runtime gives the same result. A lint rule in the root `eslint.config.js`
// keeps the runtime's own versions out of the package's source.
//
// Source. `sin`, `cos`, `tan`, `atan`, `atan2`, `asin`, `acos`, `exp`, `log`
// and `hypot` are line-by-line ports of FDLIBM 5.3
// (https://netlib.org/fdlibm/, read 2026-11-16), files k_sin.c, k_cos.c,
// k_tan.c, e_rem_pio2.c, k_rem_pio2.c, s_scalbn.c, s_sin.c, s_cos.c,
// s_tan.c, s_atan.c, e_atan2.c, e_asin.c, e_acos.c, e_exp.c, e_log.c and
// e_hypot.c, without the code that only raises floating-point exception
// flags, which JavaScript does not have, and with one correction from
// FreeBSD's msun, which carries the same notice, in `atan2`. FDLIBM's stated
// accuracy is under one ulp for each of these; math-golden.test.ts holds
// the ports to FDLIBM's own results bit for bit. `hypot3`, `integerPower`
// and `powerOfTen` are this project's, from the same operations. Each
// constant is written as the two 32-bit words FDLIBM gives as its intended
// value, not as its 21-digit decimal, since ECMAScript lets an
// implementation round a literal of more than 20 significant digits either
// way at the 20th.
//
// FDLIBM's notices, which its license requires to be kept with the code,
// follow in a legal comment (/*! … */), which the site's minified build
// keeps in the chunk it serves; every build of the site fails without it
// (packages/site/third-party-notices.ts). The first is the notice of most
// of FDLIBM's files, the second e_exp.c's and fdlibm.h's, and the third
// k_tan.c's, each as written there.
/*! @license
 * Ported from FDLIBM 5.3 (https://netlib.org/fdlibm/) and, for one line of
 * atan2, FreeBSD's msun.
 *
 * ====================================================
 * Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 *
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 *
 * ====================================================
 * Copyright 2004 Sun Microsystems, Inc.  All Rights Reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 */

// ---------------------------------------------------------------------------
// A number's words, as FDLIBM's __HI and __LO macros read and write them.
// A Float64Array and an Int32Array share one number's 8 bytes. The order of
// the two words in them is the machine's, which ECMAScript leaves to the
// implementation, so it is found once, from the number 1, whose high word
// alone is not zero; every read and write then names the right one. (A
// DataView, which fixes the order, gave the same results and builds about a
// fifth slower.) The bits of a NaN are the one thing a runtime may choose
// here; every test of them below only asks whether a value is NaN, which any
// NaN's bits answer the same way.

const wordsAsNumber = new Float64Array(1);
const wordsAsIntegers = new Int32Array(wordsAsNumber.buffer);
wordsAsNumber[0] = 1;
const HIGH = wordsAsIntegers[1] === 0 ? 0 : 1;
const LOW = 1 - HIGH;

/** The high word of `x`, signed: sign, exponent and 20 bits of fraction. */
function high(x: number): number {
  wordsAsNumber[0] = x;
  return wordsAsIntegers[HIGH] ?? 0;
}

/** The low word of `x`, unsigned: the last 32 bits of the fraction. */
function low(x: number): number {
  wordsAsNumber[0] = x;
  return (wordsAsIntegers[LOW] ?? 0) >>> 0;
}

/** The number whose words are `hi` and `lo`. */
function fromWords(hi: number, lo: number): number {
  wordsAsIntegers[HIGH] = hi;
  wordsAsIntegers[LOW] = lo;
  return wordsAsNumber[0] ?? 0;
}

/** `x` with its low word cleared. */
function withLowWordCleared(x: number): number {
  return fromWords(high(x), 0);
}

/** `x` with its high word replaced by `hi`. */
function withHighWord(x: number, hi: number): number {
  return fromWords(hi, low(x));
}

// ---------------------------------------------------------------------------
// s_scalbn.c: x·2ⁿ, by changing the exponent.

const TWO54 = fromWords(0x43500000, 0); // 2⁵⁴
const TWOM54 = fromWords(0x3c900000, 0); // 2⁻⁵⁴
const HUGE = 1e300;
const TINY = 1e-300;

function scalbn(x: number, n: number): number {
  let hx = high(x);
  const lx = low(x);
  let k = (hx & 0x7ff00000) >> 20;
  if (k === 0) {
    if ((lx | (hx & 0x7fffffff)) === 0) return x; // ±0
    x *= TWO54;
    hx = high(x);
    k = ((hx & 0x7ff00000) >> 20) - 54;
    if (n < -50000) return TINY * x;
  }
  if (k === 0x7ff) return x + x; // NaN or infinite
  k = k + n;
  if (k > 0x7fe) return HUGE * copySign(HUGE, x);
  if (k > 0) return withHighWord(x, (hx & 0x800fffff) | (k << 20));
  if (k <= -54) {
    return n > 50000 ? HUGE * copySign(HUGE, x) : TINY * copySign(TINY, x);
  }
  k += 54;
  return withHighWord(x, (hx & 0x800fffff) | (k << 20)) * TWOM54;
}

/** `magnitude` with the sign of `sign`, as C's copysign. */
function copySign(magnitude: number, sign: number): number {
  return (high(sign) & 0x80000000) === 0
    ? Math.abs(magnitude)
    : -Math.abs(magnitude);
}

// ---------------------------------------------------------------------------
// k_sin.c, k_cos.c, k_tan.c: the kernels on [−π/4, π/4], for x + y with y
// the tail of x.

const S1 = fromWords(0xbfc55555, 0x55555549);
const S2 = fromWords(0x3f811111, 0x1110f8a6);
const S3 = fromWords(0xbf2a01a0, 0x19c161d5);
const S4 = fromWords(0x3ec71de3, 0x57b1fe7d);
const S5 = fromWords(0xbe5ae5e6, 0x8a2b9ceb);
const S6 = fromWords(0x3de5d93a, 0x5acfd57c);

function kernelSin(x: number, y: number, yIsZero: boolean): number {
  const ix = high(x) & 0x7fffffff;
  if (ix < 0x3e400000) return x; // |x| < 2⁻²⁷
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (yIsZero) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}

const C1 = fromWords(0x3fa55555, 0x5555554c);
const C2 = fromWords(0xbf56c16c, 0x16c15177);
const C3 = fromWords(0x3efa01a0, 0x19cb1590);
const C4 = fromWords(0xbe927e4f, 0x809c52ad);
const C5 = fromWords(0x3e21ee9e, 0xbdb4b1c4);
const C6 = fromWords(0xbda8fae9, 0xbe8838d4);

function kernelCos(x: number, y: number): number {
  const ix = high(x) & 0x7fffffff;
  if (ix < 0x3e400000) return 1; // |x| < 2⁻²⁷
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * y)); // |x| < 0.3
  const qx = ix > 0x3fe90000 ? 0.28125 : fromWords(ix - 0x00200000, 0);
  const hz = 0.5 * z - qx;
  const a = 1 - qx;
  return a - (hz - (z * r - x * y));
}

const T0 = fromWords(0x3fd55555, 0x55555563);
const T1 = fromWords(0x3fc11111, 0x1110fe7a);
const T2 = fromWords(0x3faba1ba, 0x1bb341fe);
const T3 = fromWords(0x3f9664f4, 0x8406d637);
const T4 = fromWords(0x3f8226e3, 0xe96e8493);
const T5 = fromWords(0x3f6d6d22, 0xc9560328);
const T6 = fromWords(0x3f57dbc8, 0xfee08315);
const T7 = fromWords(0x3f4344d8, 0xf2f26501);
const T8 = fromWords(0x3f3026f7, 0x1a8d1068);
const T9 = fromWords(0x3f147e88, 0xa03792a6);
const T10 = fromWords(0x3f12b80f, 0x32f0a7e9);
const T11 = fromWords(0xbef375cb, 0xdb605373);
const T12 = fromWords(0x3efb2a70, 0x74bf7ad4);
const PIO4 = fromWords(0x3fe921fb, 0x54442d18);
const PIO4_LO = fromWords(0x3c81a626, 0x33145c07);

/** tan(x + y) for `k` 1, or −1/tan(x + y) for `k` −1. */
function kernelTan(x: number, y: number, k: 1 | -1): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix < 0x3e300000) {
    // |x| < 2⁻²⁸
    if ((ix | low(x) | (k + 1)) === 0) return 1 / Math.abs(x);
    if (k === 1) return x;
    const w = x + y;
    const z = withLowWordCleared(w);
    const v = y - (z - x);
    const a = -1 / w;
    const t = withLowWordCleared(a);
    const s = 1 + t * z;
    return t + a * (s + t * v);
  }
  const big = ix >= 0x3fe59428; // |x| ≥ 0.6744
  if (big) {
    if (hx < 0) {
      x = -x;
      y = -y;
    }
    x = PIO4 - x + (PIO4_LO - y);
    y = 0;
  }
  let z = x * x;
  let w = z * z;
  let r = T1 + w * (T3 + w * (T5 + w * (T7 + w * (T9 + w * T11))));
  let v = z * (T2 + w * (T4 + w * (T6 + w * (T8 + w * (T10 + w * T12)))));
  const s = z * x;
  r = y + z * (s * (r + v) + y);
  r += T0 * s;
  w = x + r;
  if (big) {
    v = k;
    return (1 - ((hx >> 30) & 2)) * (v - 2 * (x - ((w * w) / (w + v) - r)));
  }
  if (k === 1) return w;
  z = withLowWordCleared(w);
  v = r - (z - x);
  const a = -1 / w;
  const t = withLowWordCleared(a);
  return t + a * (1 + t * z + t * v);
}

// ---------------------------------------------------------------------------
// e_rem_pio2.c, k_rem_pio2.c: x − n·π/2 as reducedHead + reducedTail, in
// [−π/4, π/4], returning n.

/** 2/π in 24-bit pieces, 396 hexadecimal digits. */
const TWO_OVER_PI = Int32Array.of(
  0xa2f983,
  0x6e4e44,
  0x1529fc,
  0x2757d1,
  0xf534dd,
  0xc0db62,
  0x95993c,
  0x439041,
  0xfe5163,
  0xabdebb,
  0xc561b7,
  0x246e3a,
  0x424dd2,
  0xe00649,
  0x2eea09,
  0xd1921c,
  0xfe1deb,
  0x1cb129,
  0xa73ee8,
  0x8235f5,
  0x2ebb44,
  0x84e99c,
  0x7026b4,
  0x5f7e41,
  0x3991d6,
  0x398353,
  0x39f49c,
  0x845f8b,
  0xbdf928,
  0x3b1ff8,
  0x97ffde,
  0x05980f,
  0xef2f11,
  0x8b5a0a,
  0x6d1f6d,
  0x367ecf,
  0x27cb09,
  0xb74f46,
  0x3f669e,
  0x5fea2d,
  0x7527ba,
  0xc7ebe5,
  0xf17b3d,
  0x0739f7,
  0x8a5292,
  0xea6bfb,
  0x5fb11f,
  0x8d5d08,
  0x560330,
  0x46fc7b,
  0x6babf0,
  0xcfbc20,
  0x9af436,
  0x1da9e3,
  0x91615e,
  0xe61b08,
  0x659985,
  0x5f14a0,
  0x68408d,
  0xffd880,
  0x4d7327,
  0x310606,
  0x1556ca,
  0x73a8c9,
  0x60e27b,
  0xc08c6b,
);

/** The high words of n·π/2 for n from 1 to 32. */
const NPIO2_HIGH_WORDS = Int32Array.of(
  0x3ff921fb,
  0x400921fb,
  0x4012d97c,
  0x401921fb,
  0x401f6a7a,
  0x4022d97c,
  0x4025fdbb,
  0x402921fb,
  0x402c463a,
  0x402f6a7a,
  0x4031475c,
  0x4032d97c,
  0x40346b9c,
  0x4035fdbb,
  0x40378fdb,
  0x403921fb,
  0x403ab41b,
  0x403c463a,
  0x403dd85a,
  0x403f6a7a,
  0x40407e4c,
  0x4041475c,
  0x4042106c,
  0x4042d97c,
  0x4043a28c,
  0x40446b9c,
  0x404534ac,
  0x4045fdbb,
  0x4046c6cb,
  0x40478fdb,
  0x404858eb,
  0x404921fb,
);

const TWO24 = fromWords(0x41700000, 0); // 2²⁴
const TWON24 = fromWords(0x3e700000, 0); // 2⁻²⁴
const INV_PIO2 = fromWords(0x3fe45f30, 0x6dc9c883);
const PIO2_1 = fromWords(0x3ff921fb, 0x54400000);
const PIO2_1T = fromWords(0x3dd0b461, 0x1a626331);
const PIO2_2 = fromWords(0x3dd0b461, 0x1a600000);
const PIO2_2T = fromWords(0x3ba3198a, 0x2e037073);
const PIO2_3 = fromWords(0x3ba3198a, 0x2e000000);
const PIO2_3T = fromWords(0x397b839a, 0x252049c1);

// The reduced argument, written by remPio2 and kernelRemPio2 to spare an
// array for every call.
let reducedHead = 0;
let reducedTail = 0;

function remPio2(x: number): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    // |x| ≤ π/4
    reducedHead = x;
    reducedTail = 0;
    return 0;
  }
  if (ix < 0x4002d97c) {
    // |x| < 3π/4: n is ±1
    if (hx > 0) {
      let z = x - PIO2_1;
      if (ix !== 0x3ff921fb) {
        reducedHead = z - PIO2_1T;
        reducedTail = z - reducedHead - PIO2_1T;
      } else {
        z -= PIO2_2;
        reducedHead = z - PIO2_2T;
        reducedTail = z - reducedHead - PIO2_2T;
      }
      return 1;
    }
    let z = x + PIO2_1;
    if (ix !== 0x3ff921fb) {
      reducedHead = z + PIO2_1T;
      reducedTail = z - reducedHead + PIO2_1T;
    } else {
      z += PIO2_2;
      reducedHead = z + PIO2_2T;
      reducedTail = z - reducedHead + PIO2_2T;
    }
    return -1;
  }
  if (ix <= 0x413921fb) {
    // |x| ≤ 2¹⁹·π/2
    const t = Math.abs(x);
    const n = Math.trunc(t * INV_PIO2 + 0.5);
    const fn = n;
    let r = t - fn * PIO2_1;
    let w = fn * PIO2_1T;
    if (n < 32 && ix !== (NPIO2_HIGH_WORDS[n - 1] ?? 0)) {
      reducedHead = r - w;
    } else {
      const j = ix >> 20;
      reducedHead = r - w;
      let i = j - ((high(reducedHead) >> 20) & 0x7ff);
      if (i > 16) {
        let t2 = r;
        w = fn * PIO2_2;
        r = t2 - w;
        w = fn * PIO2_2T - (t2 - r - w);
        reducedHead = r - w;
        i = j - ((high(reducedHead) >> 20) & 0x7ff);
        if (i > 49) {
          t2 = r;
          w = fn * PIO2_3;
          r = t2 - w;
          w = fn * PIO2_3T - (t2 - r - w);
          reducedHead = r - w;
        }
      }
    }
    reducedTail = r - reducedHead - w;
    if (hx < 0) {
      reducedHead = -reducedHead;
      reducedTail = -reducedTail;
      return -n;
    }
    return n;
  }
  if (ix >= 0x7ff00000) {
    // NaN or infinite
    reducedHead = x - x;
    reducedTail = reducedHead;
    return 0;
  }
  // Large: z = |x|·2^−e0, in [2²³, 2²⁴), cut into 24-bit pieces.
  const e0 = (ix >> 20) - 1046;
  let z = fromWords(ix - (e0 << 20), low(x));
  const pieces = new Float64Array(3);
  for (let i = 0; i < 2; i++) {
    const piece = Math.trunc(z);
    pieces[i] = piece;
    z = (z - piece) * TWO24;
  }
  pieces[2] = z;
  let count = 3;
  while ((pieces[count - 1] ?? 0) === 0) count--;
  const n = kernelRemPio2(pieces, e0, count);
  if (hx < 0) {
    reducedHead = -reducedHead;
    reducedTail = -reducedTail;
    return -n;
  }
  return n;
}

/** π/2 in 24-bit pieces. */
const PIO2_PIECES = Float64Array.of(
  fromWords(0x3ff921fb, 0x40000000),
  fromWords(0x3e74442d, 0x00000000),
  fromWords(0x3cf84698, 0x80000000),
  fromWords(0x3b78cc51, 0x60000000),
  fromWords(0x39f01b83, 0x80000000),
  fromWords(0x387a2520, 0x40000000),
  fromWords(0x36e38222, 0x80000000),
  fromWords(0x3569f31d, 0x00000000),
);

/**
 * __kernel_rem_pio2 at FDLIBM's `prec` 2, the precision e_rem_pio2.c asks
 * for: jk is 4. `x` holds the argument's 24-bit pieces, the first scaled by
 * 2^e0.
 */
function kernelRemPio2(x: Float64Array, e0: number, nx: number): number {
  const at = (a: Float64Array | Int32Array, i: number): number => a[i] ?? 0;
  const jk = 4;
  const jp = jk;
  const jx = nx - 1;
  let jv = Math.trunc((e0 - 3) / 24);
  if (jv < 0) jv = 0;
  let q0 = e0 - 24 * (jv + 1);
  const f = new Float64Array(20);
  const q = new Float64Array(20);
  const fq = new Float64Array(20);
  const iq = new Int32Array(20);

  let j = jv - jx;
  const m = jx + jk;
  for (let i = 0; i <= m; i++, j++) f[i] = j < 0 ? 0 : at(TWO_OVER_PI, j);
  for (let i = 0; i <= jk; i++) {
    let fw = 0;
    for (j = 0; j <= jx; j++) fw += at(x, j) * at(f, jx + i - j);
    q[i] = fw;
  }

  let jz = jk;
  let z: number;
  let n: number;
  let ih: number;
  for (;;) {
    // Distill q[] into iq[] reversingly.
    let i = 0;
    z = at(q, jz);
    for (j = jz; j > 0; i++, j--) {
      const fw = Math.trunc(TWON24 * z);
      iq[i] = Math.trunc(z - TWO24 * fw);
      z = at(q, j - 1) + fw;
    }
    // Compute n.
    z = scalbn(z, q0);
    z -= 8 * Math.floor(z * 0.125);
    n = Math.trunc(z);
    z -= n;
    ih = 0;
    if (q0 > 0) {
      i = at(iq, jz - 1) >> (24 - q0);
      n += i;
      iq[jz - 1] = at(iq, jz - 1) - (i << (24 - q0));
      ih = at(iq, jz - 1) >> (23 - q0);
    } else if (q0 === 0) {
      ih = at(iq, jz - 1) >> 23;
    } else if (z >= 0.5) {
      ih = 2;
    }
    if (ih > 0) {
      // q > 0.5
      n += 1;
      let carry = 0;
      for (i = 0; i < jz; i++) {
        const piece = at(iq, i);
        if (carry === 0) {
          if (piece !== 0) {
            carry = 1;
            iq[i] = 0x1000000 - piece;
          }
        } else {
          iq[i] = 0xffffff - piece;
        }
      }
      if (q0 === 1) iq[jz - 1] = at(iq, jz - 1) & 0x7fffff;
      else if (q0 === 2) iq[jz - 1] = at(iq, jz - 1) & 0x3fffff;
      if (ih === 2) {
        z = 1 - z;
        if (carry !== 0) z -= scalbn(1, q0);
      }
    }
    // Recompute with more terms of 2/π if needed.
    if (z === 0) {
      let bits = 0;
      for (i = jz - 1; i >= jk; i--) bits |= at(iq, i);
      if (bits === 0) {
        let k = 1;
        while (at(iq, jk - k) === 0) k++;
        for (i = jz + 1; i <= jz + k; i++) {
          f[jx + i] = at(TWO_OVER_PI, jv + i);
          let fw = 0;
          for (j = 0; j <= jx; j++) fw += at(x, j) * at(f, jx + i - j);
          q[i] = fw;
        }
        jz += k;
        continue;
      }
    }
    break;
  }

  // Chop off zero terms.
  if (z === 0) {
    jz -= 1;
    q0 -= 24;
    while (at(iq, jz) === 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    // Break z into 24-bit pieces if needed.
    z = scalbn(z, -q0);
    if (z >= TWO24) {
      const fw = Math.trunc(TWON24 * z);
      iq[jz] = Math.trunc(z - TWO24 * fw);
      jz += 1;
      q0 += 24;
      iq[jz] = fw;
    } else {
      iq[jz] = Math.trunc(z);
    }
  }

  // Convert the integer pieces to floating point.
  let fw = scalbn(1, q0);
  for (let i = jz; i >= 0; i--) {
    q[i] = fw * at(iq, i);
    fw *= TWON24;
  }
  // PIO2_PIECES[0..jp] · q[jz..0].
  for (let i = jz; i >= 0; i--) {
    let sum = 0;
    for (let k = 0; k <= jp && k <= jz - i; k++) {
      sum += at(PIO2_PIECES, k) * at(q, i + k);
    }
    fq[jz - i] = sum;
  }
  // Compress fq[] into head and tail.
  fw = 0;
  for (let i = jz; i >= 0; i--) fw += at(fq, i);
  reducedHead = ih === 0 ? fw : -fw;
  fw = at(fq, 0) - fw;
  for (let i = 1; i <= jz; i++) fw += at(fq, i);
  reducedTail = ih === 0 ? fw : -fw;
  return n & 7;
}

// ---------------------------------------------------------------------------
// s_sin.c, s_cos.c, s_tan.c

/** The sine of `x` radians, as FDLIBM's sin. */
export function sin(x: number): number {
  const ix = high(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kernelSin(x, 0, true);
  if (ix >= 0x7ff00000) return x - x; // NaN
  const n = remPio2(x);
  switch (n & 3) {
    case 0:
      return kernelSin(reducedHead, reducedTail, false);
    case 1:
      return kernelCos(reducedHead, reducedTail);
    case 2:
      return -kernelSin(reducedHead, reducedTail, false);
    default:
      return -kernelCos(reducedHead, reducedTail);
  }
}

/** The cosine of `x` radians, as FDLIBM's cos. */
export function cos(x: number): number {
  const ix = high(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kernelCos(x, 0);
  if (ix >= 0x7ff00000) return x - x; // NaN
  const n = remPio2(x);
  switch (n & 3) {
    case 0:
      return kernelCos(reducedHead, reducedTail);
    case 1:
      return -kernelSin(reducedHead, reducedTail, false);
    case 2:
      return -kernelCos(reducedHead, reducedTail);
    default:
      return kernelSin(reducedHead, reducedTail, false);
  }
}

/** The tangent of `x` radians, as FDLIBM's tan. */
export function tan(x: number): number {
  const ix = high(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kernelTan(x, 0, 1);
  if (ix >= 0x7ff00000) return x - x; // NaN
  const n = remPio2(x);
  return kernelTan(reducedHead, reducedTail, (n & 1) === 0 ? 1 : -1);
}

// ---------------------------------------------------------------------------
// s_atan.c, e_atan2.c

const ATAN_HI_0 = fromWords(0x3fddac67, 0x0561bb4f); // atan(0.5)
const ATAN_HI_1 = fromWords(0x3fe921fb, 0x54442d18); // atan(1)
const ATAN_HI_2 = fromWords(0x3fef730b, 0xd281f69b); // atan(1.5)
const ATAN_HI_3 = fromWords(0x3ff921fb, 0x54442d18); // atan(∞)
const ATAN_LO_0 = fromWords(0x3c7a2b7f, 0x222f65e2);
const ATAN_LO_1 = fromWords(0x3c81a626, 0x33145c07);
const ATAN_LO_2 = fromWords(0x3c700788, 0x7af0cbbd);
const ATAN_LO_3 = fromWords(0x3c91a626, 0x33145c07);
const AT0 = fromWords(0x3fd55555, 0x5555550d);
const AT1 = fromWords(0xbfc99999, 0x9998ebc4);
const AT2 = fromWords(0x3fc24924, 0x920083ff);
const AT3 = fromWords(0xbfbc71c6, 0xfe231671);
const AT4 = fromWords(0x3fb745cd, 0xc54c206e);
const AT5 = fromWords(0xbfb3b0f2, 0xaf749a6d);
const AT6 = fromWords(0x3fb10d66, 0xa0d03d51);
const AT7 = fromWords(0xbfadde2d, 0x52defd9a);
const AT8 = fromWords(0x3fa97b4b, 0x24760deb);
const AT9 = fromWords(0xbfa2b444, 0x2c6a6c2f);
const AT10 = fromWords(0x3f90ad3a, 0xe322da11);

/** The arctangent of `x`, in radians, as FDLIBM's atan. */
export function atan(x: number): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  let hi: number;
  let lo: number;
  if (ix >= 0x44100000) {
    // |x| ≥ 2⁶⁶
    if (ix > 0x7ff00000 || (ix === 0x7ff00000 && low(x) !== 0)) return x + x;
    return hx > 0 ? ATAN_HI_3 + ATAN_LO_3 : -ATAN_HI_3 - ATAN_LO_3;
  }
  if (ix < 0x3fdc0000) {
    // |x| < 0.4375
    if (ix < 0x3e200000) return x; // |x| < 2⁻²⁹
    const z = x * x;
    const w = z * z;
    const s1 =
      z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
    const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
    return x - x * (s1 + s2);
  }
  x = Math.abs(x);
  if (ix < 0x3ff30000) {
    // |x| < 1.1875
    if (ix < 0x3fe60000) {
      // 7/16 ≤ |x| < 11/16
      hi = ATAN_HI_0;
      lo = ATAN_LO_0;
      x = (2 * x - 1) / (2 + x);
    } else {
      // 11/16 ≤ |x| < 19/16
      hi = ATAN_HI_1;
      lo = ATAN_LO_1;
      x = (x - 1) / (x + 1);
    }
  } else if (ix < 0x40038000) {
    // |x| < 2.4375
    hi = ATAN_HI_2;
    lo = ATAN_LO_2;
    x = (x - 1.5) / (1 + 1.5 * x);
  } else {
    // 2.4375 ≤ |x| < 2⁶⁶
    hi = ATAN_HI_3;
    lo = ATAN_LO_3;
    x = -1 / x;
  }
  const z = x * x;
  const w = z * z;
  const s1 =
    z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  const result = hi - (x * (s1 + s2) - lo - x);
  return hx < 0 ? -result : result;
}

const PI_O_4 = fromWords(0x3fe921fb, 0x54442d18);
const PI_O_2 = fromWords(0x3ff921fb, 0x54442d18);
const PI = fromWords(0x400921fb, 0x54442d18);
const PI_LO = fromWords(0x3ca1a626, 0x33145c07);

/** The angle of the point (x, y) from the x axis, in radians, as FDLIBM's atan2. */
export function atan2(y: number, x: number): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  const lx = low(x);
  const hy = high(y);
  const iy = hy & 0x7fffffff;
  const ly = low(y);
  if (Number.isNaN(x) || Number.isNaN(y)) return x + y;
  if (((hx - 0x3ff00000) | lx) === 0) return atan(y); // x = 1
  const m = ((hy >> 31) & 1) | ((hx >> 30) & 2); // 2·sign(x) + sign(y)

  if ((iy | ly) === 0) {
    // y = ±0
    switch (m) {
      case 0:
      case 1:
        return y;
      case 2:
        return PI;
      default:
        return -PI;
    }
  }
  if ((ix | lx) === 0) return hy < 0 ? -PI_O_2 : PI_O_2; // x = ±0
  if (ix === 0x7ff00000) {
    // x infinite
    if (iy === 0x7ff00000) {
      switch (m) {
        case 0:
          return PI_O_4;
        case 1:
          return -PI_O_4;
        case 2:
          return 3 * PI_O_4;
        default:
          return -3 * PI_O_4;
      }
    }
    switch (m) {
      case 0:
        return 0;
      case 1:
        return -0;
      case 2:
        return PI;
      default:
        return -PI;
    }
  }
  if (iy === 0x7ff00000) return hy < 0 ? -PI_O_2 : PI_O_2; // y infinite

  const k = (iy - ix) >> 20;
  let z: number;
  let quadrant = m;
  if (k > 60) {
    // |y/x| > 2⁶⁰: ±π/2 whatever x's sign. FDLIBM 5.3 went on to work out
    // π − π/2 for a negative x, a result 0.7 ulp off; this is FreeBSD
    // msun's correction (lib/msun/src/e_atan2.c, `m&=1`).
    z = PI_O_2 + 0.5 * PI_LO;
    quadrant = m & 1;
  } else if (hx < 0 && k < -60) {
    z = 0; // |y|/x < −2⁶⁰
  } else {
    z = atan(Math.abs(y / x));
  }
  switch (quadrant) {
    case 0:
      return z;
    case 1:
      return -z;
    case 2:
      return PI - (z - PI_LO);
    default:
      return z - PI_LO - PI;
  }
}

// ---------------------------------------------------------------------------
// e_asin.c, e_acos.c

const PIO2_HI = fromWords(0x3ff921fb, 0x54442d18);
const PIO2_LO = fromWords(0x3c91a626, 0x33145c07);
const PIO4_HI = fromWords(0x3fe921fb, 0x54442d18);
const PS0 = fromWords(0x3fc55555, 0x55555555);
const PS1 = fromWords(0xbfd4d612, 0x03eb6f7d);
const PS2 = fromWords(0x3fc9c155, 0x0e884455);
const PS3 = fromWords(0xbfa48228, 0xb5688f3b);
const PS4 = fromWords(0x3f49efe0, 0x7501b288);
const PS5 = fromWords(0x3f023de1, 0x0dfdf709);
const QS1 = fromWords(0xc0033a27, 0x1c8a2d4b);
const QS2 = fromWords(0x40002ae5, 0x9c598ac8);
const QS3 = fromWords(0xbfe6066c, 0x1b8d0159);
const QS4 = fromWords(0x3fb3b8c5, 0xb12e9282);

function asinNumerator(t: number): number {
  return t * (PS0 + t * (PS1 + t * (PS2 + t * (PS3 + t * (PS4 + t * PS5)))));
}

function asinDenominator(t: number): number {
  return 1 + t * (QS1 + t * (QS2 + t * (QS3 + t * QS4)));
}

/** The arcsine of `x`, in radians, as FDLIBM's asin. */
export function asin(x: number): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x3ff00000) {
    // |x| ≥ 1
    if (((ix - 0x3ff00000) | low(x)) === 0) return x * PIO2_HI + x * PIO2_LO;
    return (x - x) / (x - x); // NaN
  }
  if (ix < 0x3fe00000) {
    // |x| < 0.5
    if (ix < 0x3e400000) return x; // |x| < 2⁻²⁷
    const t = x * x;
    return x + x * (asinNumerator(t) / asinDenominator(t));
  }
  // 0.5 ≤ |x| < 1
  const w = 1 - Math.abs(x);
  const t = w * 0.5;
  const p = asinNumerator(t);
  const q = asinDenominator(t);
  const s = Math.sqrt(t);
  let result: number;
  if (ix >= 0x3fef3333) {
    // |x| > 0.975
    result = PIO2_HI - (2 * (s + s * (p / q)) - PIO2_LO);
  } else {
    const f = withLowWordCleared(s);
    const c = (t - f * f) / (s + f);
    const r = p / q;
    result = PIO4_HI - (2 * s * r - (PIO2_LO - 2 * c) - (PIO4_HI - 2 * f));
  }
  return hx > 0 ? result : -result;
}

/** The arccosine of `x`, in radians, as FDLIBM's acos. */
export function acos(x: number): number {
  const hx = high(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x3ff00000) {
    // |x| ≥ 1
    if (((ix - 0x3ff00000) | low(x)) === 0) {
      return hx > 0 ? 0 : PI + 2 * PIO2_LO;
    }
    return (x - x) / (x - x); // NaN
  }
  if (ix < 0x3fe00000) {
    // |x| < 0.5
    if (ix <= 0x3c600000) return PIO2_HI + PIO2_LO; // |x| < 2⁻⁵⁷
    const z = x * x;
    const r = asinNumerator(z) / asinDenominator(z);
    return PIO2_HI - (x - (PIO2_LO - x * r));
  }
  if (hx < 0) {
    // x < −0.5
    const z = (1 + x) * 0.5;
    const s = Math.sqrt(z);
    const r = asinNumerator(z) / asinDenominator(z);
    const w = r * s - PIO2_LO;
    return PI - 2 * (s + w);
  }
  // x > 0.5
  const z = (1 - x) * 0.5;
  const s = Math.sqrt(z);
  const df = withLowWordCleared(s);
  const c = (z - df * df) / (s + df);
  const r = asinNumerator(z) / asinDenominator(z);
  const w = r * s + c;
  return 2 * (df + w);
}

// ---------------------------------------------------------------------------
// e_exp.c, e_log.c

const TWOM1000 = fromWords(0x01700000, 0); // 2⁻¹⁰⁰⁰
const EXP_OVERFLOW = fromWords(0x40862e42, 0xfefa39ef);
const EXP_UNDERFLOW = fromWords(0xc0874910, 0xd52d3051);
const LN2_HI = fromWords(0x3fe62e42, 0xfee00000);
const LN2_LO = fromWords(0x3dea39ef, 0x35793c76);
const INV_LN2 = fromWords(0x3ff71547, 0x652b82fe);
const P1 = fromWords(0x3fc55555, 0x5555553e);
const P2 = fromWords(0xbf66c16c, 0x16bebd93);
const P3 = fromWords(0x3f11566a, 0xaf25de2c);
const P4 = fromWords(0xbebbbd41, 0xc5d26bf1);
const P5 = fromWords(0x3e663769, 0x72bea4d0);

/** e to the power `x`, as FDLIBM's exp. */
export function exp(x: number): number {
  const hxSigned = high(x);
  const negative = hxSigned < 0;
  const hx = hxSigned & 0x7fffffff;
  if (hx >= 0x40862e42) {
    // |x| ≥ 709.78…
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | low(x)) !== 0) return x + x; // NaN
      return negative ? 0 : x; // exp(±∞)
    }
    if (x > EXP_OVERFLOW) return HUGE * HUGE;
    if (x < EXP_UNDERFLOW) return TWOM1000 * TWOM1000;
  }
  let hi = 0;
  let lo = 0;
  let k = 0;
  if (hx > 0x3fd62e42) {
    // |x| > 0.5·ln 2
    if (hx < 0x3ff0a2b2) {
      // and |x| < 1.5·ln 2
      hi = negative ? x + LN2_HI : x - LN2_HI;
      lo = negative ? -LN2_LO : LN2_LO;
      k = negative ? -1 : 1;
    } else {
      k = Math.trunc(INV_LN2 * x + (negative ? -0.5 : 0.5));
      hi = x - k * LN2_HI; // exact
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) {
    // |x| < 2⁻²⁸
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (lo - (x * c) / (2 - c) - hi);
  if (k >= -1021) return withHighWord(y, high(y) + (k << 20));
  return withHighWord(y, high(y) + ((k + 1000) << 20)) * TWOM1000;
}

const LG1 = fromWords(0x3fe55555, 0x55555593);
const LG2 = fromWords(0x3fd99999, 0x9997fa04);
const LG3 = fromWords(0x3fd24924, 0x94229359);
const LG4 = fromWords(0x3fcc71c5, 0x1d8e78af);
const LG5 = fromWords(0x3fc74664, 0x96cb03de);
const LG6 = fromWords(0x3fc39a09, 0xd078c69f);
const LG7 = fromWords(0x3fc2f112, 0xdf3e5244);
/**
 * FDLIBM's 0.33333333333333333, written as the shortest decimal of the same
 * number: within 20 digits, so ECMAScript fixes its value.
 */
const ONE_THIRD = 0.3333333333333333;

/** The natural logarithm of `x`, as FDLIBM's log. */
export function log(x: number): number {
  let hx = high(x);
  const lx = low(x);
  let k = 0;
  if (hx < 0x00100000) {
    // x < 2⁻¹⁰²²
    if (((hx & 0x7fffffff) | lx) === 0) return -Infinity; // log(±0)
    if (hx < 0) return Number.NaN; // log(negative)
    k -= 54;
    x *= TWO54; // subnormal: scale up
    hx = high(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = withHighWord(x, hx | (i ^ 0x3ff00000)); // normalize x or x/2
  k += i >> 20;
  const f = x - 1;
  if ((0x000fffff & (2 + hx)) < 3) {
    // |f| < 2⁻²⁰
    if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
    const r = f * f * (0.5 - ONE_THIRD * f);
    return k === 0 ? f - r : k * LN2_HI - (r - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const dk = k;
  const z = s * s;
  let i2 = hx - 0x6147a;
  const w = z * z;
  const j = 0x6b851 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i2 |= j;
  const r = t2 + t1;
  if (i2 > 0) {
    const hfsq = 0.5 * f * f;
    return k === 0
      ? f - (hfsq - s * (hfsq + r))
      : dk * LN2_HI - (hfsq - (s * (hfsq + r) + dk * LN2_LO) - f);
  }
  return k === 0
    ? f - s * (f - r)
    : dk * LN2_HI - (s * (f - r) - dk * LN2_LO - f);
}

// ---------------------------------------------------------------------------
// e_hypot.c, and the length of a three-dimensional vector from it.

/** √(x² + y²) without undue overflow or underflow, as FDLIBM's hypot. */
export function hypot(x: number, y: number): number {
  let ha = high(x) & 0x7fffffff;
  let hb = high(y) & 0x7fffffff;
  let a: number;
  let b: number;
  if (hb > ha) {
    a = y;
    b = x;
    const swap = ha;
    ha = hb;
    hb = swap;
  } else {
    a = x;
    b = y;
  }
  a = withHighWord(a, ha); // |a|
  b = withHighWord(b, hb); // |b|
  if (ha - hb > 0x3c00000) return a + b; // a/b > 2⁶⁰
  let k = 0;
  if (ha > 0x5f300000) {
    // a > 2⁵⁰⁰
    if (ha >= 0x7ff00000) {
      // Infinite or NaN: ∞ if either is infinite, else NaN.
      let w = a + b;
      if (((ha & 0xfffff) | low(a)) === 0) w = a;
      if (((hb ^ 0x7ff00000) | low(b)) === 0) w = b;
      return w;
    }
    // Scale a and b by 2⁻⁶⁰⁰.
    ha -= 0x25800000;
    hb -= 0x25800000;
    k += 600;
    a = withHighWord(a, ha);
    b = withHighWord(b, hb);
  }
  if (hb < 0x20b00000) {
    // b < 2⁻⁵⁰⁰
    if (hb <= 0x000fffff) {
      // b subnormal or zero
      if ((hb | low(b)) === 0) return a;
      const t1 = fromWords(0x7fd00000, 0); // 2¹⁰²²
      b *= t1;
      a *= t1;
      k -= 1022;
    } else {
      // Scale a and b by 2⁶⁰⁰.
      ha += 0x25800000;
      hb += 0x25800000;
      k -= 600;
      a = withHighWord(a, ha);
      b = withHighWord(b, hb);
    }
  }
  let w = a - b;
  if (w > b) {
    const t1 = fromWords(ha, 0);
    const t2 = a - t1;
    w = Math.sqrt(t1 * t1 - (b * -b - t2 * (a + t1)));
  } else {
    a = a + a;
    const y1 = fromWords(hb, 0);
    const y2 = b - y1;
    const t1 = fromWords(ha + 0x00100000, 0);
    const t2 = a - t1;
    w = Math.sqrt(t1 * y1 - (w * -w - (t1 * y2 + t2 * b)));
  }
  if (k !== 0) return fromWords(0x3ff00000 + (k << 20), 0) * w;
  return w;
}

/** 2⁻⁹⁶⁸: a sum of squares above it lost nothing that matters to underflow. */
const SMALLEST_PLAIN_SUM = fromWords(0x03700000, 0);

/**
 * √(x² + y² + z²). FDLIBM has no hypot of three. Where the sum of squares
 * neither overflows nor comes near underflow, which covers every length the
 * flight model measures, it is the square root of that sum, rounded four
 * times; otherwise `hypot(hypot(x, y), z)`. Either way it is within two ulps.
 */
export function hypot3(x: number, y: number, z: number): number {
  const sum = x * x + y * y + z * z;
  if (sum > SMALLEST_PLAIN_SUM && sum < Infinity) return Math.sqrt(sum);
  return hypot(hypot(x, y), z);
}

// ---------------------------------------------------------------------------
// Powers.

/**
 * xⁿ for a whole number n ≥ 1, as x·x·…·x multiplied from the left: n − 1
 * roundings, so within about n/2 ulps, where `**` would leave the result to
 * the runtime.
 */
export function integerPower(x: number, n: number): number {
  if (!(Number.isInteger(n) && n >= 1)) {
    throw new RangeError(
      `integerPower: expected a whole number of at least 1, got ${String(n)}`,
    );
  }
  let power = x;
  for (let i = 1; i < n; i++) power *= x;
  return power;
}

/** 10⁰ to 10²²: 10ⁿ is 2ⁿ·5ⁿ, exact as a number while 5ⁿ < 2⁵³. */
const POWERS_OF_TEN = Float64Array.of(
  1,
  1e1,
  1e2,
  1e3,
  1e4,
  1e5,
  1e6,
  1e7,
  1e8,
  1e9,
  1e10,
  1e11,
  1e12,
  1e13,
  1e14,
  1e15,
  1e16,
  1e17,
  1e18,
  1e19,
  1e20,
  1e21,
  1e22,
);

/**
 * 10ⁿ for a whole number n from 0 to 22, exactly: each is a number with no
 * rounding. Use `1 / powerOfTen(n)` for 10⁻ⁿ, rounded once.
 */
export function powerOfTen(n: number): number {
  const power = Number.isInteger(n) ? POWERS_OF_TEN[n] : undefined;
  if (power === undefined) {
    throw new RangeError(
      `powerOfTen: expected a whole number from 0 to 22, got ${String(n)}`,
    );
  }
  return power;
}
