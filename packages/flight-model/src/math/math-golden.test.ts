// The flight model's FDLIBM ports held to FDLIBM's own results, bit for
// bit, at arguments chosen for its rarely used branches: n·π/2 and the
// numbers either side, for small n and for large ones that take the second
// and third steps of the medium reduction, the long reduction and its
// recomputation; π/2 and π; log at 2, at powers of two, near 1, and where
// its short series for |f| < 2⁻²⁰ is at its largest f; exp near zero and at
// its overflow and underflow thresholds; asin and acos at ±1, ±0 and either
// side of 0.975; atan2 on the axes, in every quadrant, and with |y/x| above
// 2⁶⁰ and x negative, the case of msun's correction; tan of tiny arguments,
// and of a tiny reduced one where it returns −1/tan.
// math.test.ts compares with the runtime by tolerance, which cannot catch a
// wrong last bit in a branch that seldom runs; this can.
//
// How the numbers were made: netlib's FDLIBM 5.3 sources (with the one line
// of FreeBSD msun's atan2 that the port carries) were compiled with clang
// in two independent builds, one of them with
// -O0 -ffp-contract=off -fno-builtin, and each argument was run through
// both; they agreed on every result, and the port matched every one. Each
// line is the function, its arguments and FDLIBM's result, each number as
// its IEEE 754 bits in hexadecimal, then what the case is. A lasting test.

import { describe, expect, test } from "vitest";
import {
  acos,
  asin,
  atan,
  atan2,
  cos,
  exp,
  hypot,
  log,
  sin,
  tan,
} from "./math";

const ONE_ARGUMENT: Readonly<Record<string, (x: number) => number>> = {
  acos,
  asin,
  atan,
  cos,
  exp,
  log,
  sin,
  tan,
};
const TWO_ARGUMENTS: Readonly<
  Record<string, (a: number, b: number) => number>
> = { atan2, hypot };

const VECTORS = `
sin   3ff921fb54442d17                  3ff0000000000000  sin: the number nearest 1·π/2 − 1 ulp
sin   3ff921fb54442d18                  3ff0000000000000  sin: the number nearest 1·π/2
sin   3ff921fb54442d19                  3ff0000000000000  sin: the number nearest 1·π/2 + 1 ulp
sin   400921fb54442d17                  3cc469898cc51702  sin: the number nearest 2·π/2 − 1 ulp
sin   400921fb54442d18                  3ca1a62633145c07  sin: the number nearest 2·π/2
sin   400921fb54442d19                  bcb72cece675d1fd  sin: the number nearest 2·π/2 + 1 ulp
sin   4012d97c7f3321d1                  bff0000000000000  sin: the number nearest 3·π/2 − 1 ulp
sin   4012d97c7f3321d2                  bff0000000000000  sin: the number nearest 3·π/2
sin   4012d97c7f3321d3                  bff0000000000000  sin: the number nearest 3·π/2 + 1 ulp
sin   401921fb54442d17                  bcd469898cc51702  sin: the number nearest 4·π/2 − 1 ulp
sin   401921fb54442d18                  bcb1a62633145c07  sin: the number nearest 4·π/2
sin   401921fb54442d19                  3cc72cece675d1fd  sin: the number nearest 4·π/2 + 1 ulp
sin   401f6a7a2955385d                  3ff0000000000000  sin: the number nearest 5·π/2 − 1 ulp
sin   401f6a7a2955385e                  3ff0000000000000  sin: the number nearest 5·π/2
sin   401f6a7a2955385f                  3ff0000000000000  sin: the number nearest 5·π/2 + 1 ulp
sin   4022d97c7f3321d1                  3ce34f272993d141  sin: the number nearest 6·π/2 − 1 ulp
sin   4022d97c7f3321d2                  3cba79394c9e8a0a  sin: the number nearest 6·π/2
sin   4022d97c7f3321d3                  bcd961b1acd85d7d  sin: the number nearest 6·π/2 + 1 ulp
sin   404858eb79a20bae                  bff0000000000000  sin: the number nearest 31·π/2 − 1 ulp
sin   404858eb79a20baf                  bff0000000000000  sin: the number nearest 31·π/2
sin   404858eb79a20bb0                  bff0000000000000  sin: the number nearest 31·π/2 + 1 ulp
sin   404921fb54442d17                  bd0469898cc51702  sin: the number nearest 32·π/2 − 1 ulp
sin   404921fb54442d18                  bce1a62633145c07  sin: the number nearest 32·π/2
sin   404921fb54442d19                  3cf72cece675d1fd  sin: the number nearest 32·π/2 + 1 ulp
sin   4049eb0b2ee64e80                  3ff0000000000000  sin: the number nearest 33·π/2 − 1 ulp
sin   4049eb0b2ee64e81                  3ff0000000000000  sin: the number nearest 33·π/2
sin   4049eb0b2ee64e82                  3ff0000000000000  sin: the number nearest 33·π/2 + 1 ulp
sin   40988b2f704a9408                  bd5b4f1053787878  sin: the number nearest 1000·π/2 − 1 ulp
sin   40988b2f704a9409                  bd469e20a6f0f0ef  sin: the number nearest 1000·π/2
sin   40988b2f704a940a                  3d32c3beb21e1e21  sin: the number nearest 1000·π/2 + 1 ulp
sin   41291983a157091f                  3de152acfe2d699b  sin: the number nearest 523598·π/2 − 1 ulp
sin   41291983a1570920                  3da52acfe2d699ab  sin: the number nearest 523598·π/2
sin   41291983a1570921                  bddd5aa603a52ccb  sin: the number nearest 523598·π/2 + 1 ulp
sin   c012d97c7f3321d1                  3ff0000000000000  sin: −(the number nearest 3·π/2) − 1 ulp
sin   c012d97c7f3321d2                  3ff0000000000000  sin: −(the number nearest 3·π/2)
sin   c012d97c7f3321d3                  3ff0000000000000  sin: −(the number nearest 3·π/2) + 1 ulp
sin   412921fb54442d17                  bde469898cc51702  sin: the number nearest 2¹⁹·π/2, the last medium-size reduction − 1 ulp
sin   412921fb54442d18                  bdc1a62633145c07  sin: the number nearest 2¹⁹·π/2, the last medium-size reduction
sin   412921fb54442d19                  3dd72cece675d1fd  sin: the number nearest 2¹⁹·π/2, the last medium-size reduction + 1 ulp
sin   413921fb54442d17                  bdf469898cc51702  sin: the number nearest 2²⁰·π/2, the long reduction, which recomputes − 1 ulp
sin   413921fb54442d18                  bdd1a62633145c07  sin: the number nearest 2²⁰·π/2, the long reduction, which recomputes
sin   413921fb54442d19                  3de72cece675d1fd  sin: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 1 ulp
sin   413921fb54442d1a                  3dfb9676733ae8fe  sin: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 2 ulp
sin   43b921fb54442d17                  3fc0895ff7988aa5  sin: the number nearest 2⁶⁰·π/2 − 1 ulp
sin   43b921fb54442d18                  bfefdf06b916c886  sin: the number nearest 2⁶⁰·π/2
sin   43b921fb54442d19                  bfa990937c8859cc  sin: the number nearest 2⁶⁰·π/2 + 1 ulp
sin   7506ac5b262ca1ff                  3ff0000000000000  sin: 6381956970095103·2⁷⁹⁷, the hardest reduction, which recomputes
sin   4480f0cf064dd592                  bfeb453ab76bf397  sin: 1e22
sin   7fefffffffffffff                  3f7452fc98b34e97  sin: the largest number
sin   3fe0000000000000                  3fdeaee8744b05f0  sin: 0.5
sin   3e40000000000000                  3e40000000000000  sin: 2⁻²⁷
cos   3ff921fb54442d17                  3cb469898cc51702  cos: the number nearest 1·π/2 − 1 ulp
cos   3ff921fb54442d18                  3c91a62633145c07  cos: the number nearest 1·π/2
cos   3ff921fb54442d19                  bca72cece675d1fd  cos: the number nearest 1·π/2 + 1 ulp
cos   400921fb54442d17                  bff0000000000000  cos: the number nearest 2·π/2 − 1 ulp
cos   400921fb54442d18                  bff0000000000000  cos: the number nearest 2·π/2
cos   400921fb54442d19                  bff0000000000000  cos: the number nearest 2·π/2 + 1 ulp
cos   4012d97c7f3321d1                  bcd34f272993d141  cos: the number nearest 3·π/2 − 1 ulp
cos   4012d97c7f3321d2                  bcaa79394c9e8a0a  cos: the number nearest 3·π/2
cos   4012d97c7f3321d3                  3cc961b1acd85d7d  cos: the number nearest 3·π/2 + 1 ulp
cos   401921fb54442d17                  3ff0000000000000  cos: the number nearest 4·π/2 − 1 ulp
cos   401921fb54442d18                  3ff0000000000000  cos: the number nearest 4·π/2
cos   401921fb54442d19                  3ff0000000000000  cos: the number nearest 4·π/2 + 1 ulp
cos   401f6a7a2955385d                  3cd583ebeff65cc2  cos: the number nearest 5·π/2 − 1 ulp
cos   401f6a7a2955385e                  3cb60fafbfd97309  cos: the number nearest 5·π/2
cos   401f6a7a2955385f                  bcc4f8282013467c  cos: the number nearest 5·π/2 + 1 ulp
cos   4022d97c7f3321d1                  bff0000000000000  cos: the number nearest 6·π/2 − 1 ulp
cos   4022d97c7f3321d2                  bff0000000000000  cos: the number nearest 6·π/2
cos   4022d97c7f3321d3                  bff0000000000000  cos: the number nearest 6·π/2 + 1 ulp
cos   404858eb79a20bae                  bd08463d405eee4a  cos: the number nearest 31·π/2 − 1 ulp
cos   404858eb79a20baf                  bcf08c7a80bddc93  cos: the number nearest 31·π/2
cos   404858eb79a20bb0                  3ceee70afe8446d9  cos: the number nearest 31·π/2 + 1 ulp
cos   404921fb54442d17                  3ff0000000000000  cos: the number nearest 32·π/2 − 1 ulp
cos   404921fb54442d18                  3ff0000000000000  cos: the number nearest 32·π/2
cos   404921fb54442d19                  3ff0000000000000  cos: the number nearest 32·π/2 + 1 ulp
cos   4049eb0b2ee64e80                  3d008cd5d92b3fba  cos: the number nearest 33·π/2 − 1 ulp
cos   4049eb0b2ee64e81                  3cb19abb2567f739  cos: the number nearest 33·π/2
cos   4049eb0b2ee64e82                  bcfee6544da9808c  cos: the number nearest 33·π/2 + 1 ulp
cos   40988b2f704a9408                  3ff0000000000000  cos: the number nearest 1000·π/2 − 1 ulp
cos   40988b2f704a9409                  3ff0000000000000  cos: the number nearest 1000·π/2
cos   40988b2f704a940a                  3ff0000000000000  cos: the number nearest 1000·π/2 + 1 ulp
cos   41291983a157091f                  bff0000000000000  cos: the number nearest 523598·π/2 − 1 ulp
cos   41291983a1570920                  bff0000000000000  cos: the number nearest 523598·π/2
cos   41291983a1570921                  bff0000000000000  cos: the number nearest 523598·π/2 + 1 ulp
cos   c012d97c7f3321d1                  bcd34f272993d141  cos: −(the number nearest 3·π/2) − 1 ulp
cos   c012d97c7f3321d2                  bcaa79394c9e8a0a  cos: −(the number nearest 3·π/2)
cos   c012d97c7f3321d3                  3cc961b1acd85d7d  cos: −(the number nearest 3·π/2) + 1 ulp
cos   412921fb54442d17                  3ff0000000000000  cos: the number nearest 2¹⁹·π/2, the last medium-size reduction − 1 ulp
cos   412921fb54442d18                  3ff0000000000000  cos: the number nearest 2¹⁹·π/2, the last medium-size reduction
cos   412921fb54442d19                  3ff0000000000000  cos: the number nearest 2¹⁹·π/2, the last medium-size reduction + 1 ulp
cos   413921fb54442d17                  3ff0000000000000  cos: the number nearest 2²⁰·π/2, the long reduction, which recomputes − 1 ulp
cos   413921fb54442d18                  3ff0000000000000  cos: the number nearest 2²⁰·π/2, the long reduction, which recomputes
cos   413921fb54442d19                  3ff0000000000000  cos: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 1 ulp
cos   413921fb54442d1a                  3ff0000000000000  cos: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 2 ulp
cos   43b921fb54442d17                  3fefbb58ed912d36  cos: the number nearest 2⁶⁰·π/2 − 1 ulp
cos   43b921fb54442d18                  3fb6f22bc9948f49  cos: the number nearest 2⁶⁰·π/2
cos   43b921fb54442d19                  bfeff5c824885baa  cos: the number nearest 2⁶⁰·π/2 + 1 ulp
cos   7506ac5b262ca1ff                  bc214ae72e6ba22f  cos: 6381956970095103·2⁷⁹⁷, the hardest reduction, which recomputes
cos   4480f0cf064dd592                  3fe0be2cef01c8f4  cos: 1e22
cos   7fefffffffffffff                  bfefffe62ecfab75  cos: the largest number
cos   3fe0000000000000                  3fec1528065b7d50  cos: 0.5
cos   3e40000000000000                  3ff0000000000000  cos: 2⁻²⁷
tan   3ff921fb54442d17                  4329153d9443ed0b  tan: the number nearest 1·π/2 − 1 ulp
tan   3ff921fb54442d18                  434d02967c31cdb5  tan: the number nearest 1·π/2
tan   3ff921fb54442d19                  c33617a15494767a  tan: the number nearest 1·π/2 + 1 ulp
tan   400921fb54442d17                  bcc469898cc51702  tan: the number nearest 2·π/2 − 1 ulp
tan   400921fb54442d18                  bca1a62633145c07  tan: the number nearest 2·π/2
tan   400921fb54442d19                  3cb72cece675d1fd  tan: the number nearest 2·π/2 + 1 ulp
tan   4012d97c7f3321d1                  430a8410087262e4  tan: the number nearest 3·π/2 − 1 ulp
tan   4012d97c7f3321d2                  4333570efd768923  tan: the number nearest 3·π/2
tan   4012d97c7f3321d3                  c3142c0d64d5de51  tan: the number nearest 3·π/2 + 1 ulp
tan   401921fb54442d17                  bcd469898cc51702  tan: the number nearest 4·π/2 − 1 ulp
tan   401921fb54442d18                  bcb1a62633145c07  tan: the number nearest 4·π/2
tan   401921fb54442d19                  3cc72cece675d1fd  tan: the number nearest 4·π/2 + 1 ulp
tan   401f6a7a2955385d                  4307cc080f895856  tan: the number nearest 5·π/2 − 1 ulp
tan   401f6a7a2955385e                  432735453027d7c4  tan: the number nearest 5·π/2
tan   401f6a7a2955385f                  c3186aa4a3a127a4  tan: the number nearest 5·π/2 + 1 ulp
tan   4022d97c7f3321d1                  bce34f272993d141  tan: the number nearest 6·π/2 − 1 ulp
tan   4022d97c7f3321d2                  bcba79394c9e8a0a  tan: the number nearest 6·π/2
tan   4022d97c7f3321d3                  3cd961b1acd85d7d  tan: the number nearest 6·π/2 + 1 ulp
tan   404858eb79a20bae                  42d5179aa85984bb  tan: the number nearest 31·π/2 − 1 ulp
tan   404858eb79a20baf                  42eef05bf9893ed3  tan: the number nearest 31·π/2
tan   404858eb79a20bb0                  c2f09177b1d50c73  tan: the number nearest 31·π/2 + 1 ulp
tan   404921fb54442d17                  bd0469898cc51702  tan: the number nearest 32·π/2 − 1 ulp
tan   404921fb54442d18                  bce1a62633145c07  tan: the number nearest 32·π/2
tan   404921fb54442d19                  3cf72cece675d1fd  tan: the number nearest 32·π/2 + 1 ulp
tan   4049eb0b2ee64e80                  42deefb13694d06c  tan: the number nearest 33·π/2 − 1 ulp
tan   4049eb0b2ee64e81                  432d15675983ce20  tan: the number nearest 33·π/2
tan   4049eb0b2ee64e82                  c2e091d9a6fd8b74  tan: the number nearest 33·π/2 + 1 ulp
tan   40988b2f704a9408                  bd5b4f1053787878  tan: the number nearest 1000·π/2 − 1 ulp
tan   40988b2f704a9409                  bd469e20a6f0f0ef  tan: the number nearest 1000·π/2
tan   40988b2f704a940a                  3d32c3beb21e1e21  tan: the number nearest 1000·π/2 + 1 ulp
tan   41291983a157091f                  bde152acfe2d699b  tan: the number nearest 523598·π/2 − 1 ulp
tan   41291983a1570920                  bda52acfe2d699ab  tan: the number nearest 523598·π/2
tan   41291983a1570921                  3ddd5aa603a52ccb  tan: the number nearest 523598·π/2 + 1 ulp
tan   c012d97c7f3321d1                  c30a8410087262e4  tan: −(the number nearest 3·π/2) − 1 ulp
tan   c012d97c7f3321d2                  c333570efd768923  tan: −(the number nearest 3·π/2)
tan   c012d97c7f3321d3                  43142c0d64d5de51  tan: −(the number nearest 3·π/2) + 1 ulp
tan   412921fb54442d17                  bde469898cc51702  tan: the number nearest 2¹⁹·π/2, the last medium-size reduction − 1 ulp
tan   412921fb54442d18                  bdc1a62633145c07  tan: the number nearest 2¹⁹·π/2, the last medium-size reduction
tan   412921fb54442d19                  3dd72cece675d1fd  tan: the number nearest 2¹⁹·π/2, the last medium-size reduction + 1 ulp
tan   413921fb54442d17                  bdf469898cc51702  tan: the number nearest 2²⁰·π/2, the long reduction, which recomputes − 1 ulp
tan   413921fb54442d18                  bdd1a62633145c07  tan: the number nearest 2²⁰·π/2, the long reduction, which recomputes
tan   413921fb54442d19                  3de72cece675d1fd  tan: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 1 ulp
tan   413921fb54442d1a                  3dfb9676733ae8fe  tan: the number nearest 2²⁰·π/2, the long reduction, which recomputes + 2 ulp
tan   43b921fb54442d17                  3fc0ad26fbadf4be  tan: the number nearest 2⁶⁰·π/2 − 1 ulp
tan   43b921fb54442d18                  c0263934d75ec339  tan: the number nearest 2⁶⁰·π/2
tan   43b921fb54442d19                  3fa998bfe6975239  tan: the number nearest 2⁶⁰·π/2 + 1 ulp
tan   7506ac5b262ca1ff                  c3bd9ba9a7975636  tan: 6381956970095103·2⁷⁹⁷, the hardest reduction, which recomputes
tan   4480f0cf064dd592                  bffa0f79c1b6b258  tan: 1e22
tan   7fefffffffffffff                  bf74530cfe729484  tan: the largest number
tan   3fe0000000000000                  3fe17b4f5bf3474a  tan: 0.5
tan   3e40000000000000                  3e40000000000000  tan: 2⁻²⁷
tan   3e30000000000000                  3e30000000000000  tan: 3.725290298461914e-9
tan   3e20000000000000                  3e20000000000000  tan: 1.862645149230957e-9
tan   be20000000000000                  be20000000000000  tan: -1.862645149230957e-9
tan   0000000000000001                  0000000000000001  tan: 5e-324
tan   3fe594af4f0d844d                  3fe995054ea00c37  tan: 0.6744
tan   3fe595810624dd2f                  3fe9965d147d8180  tan: 0.6745
tan   bfe6666666666666                  bfeaf406c2fc78ae  tan: -0.7
tan   bff921fb54442d17                  c329153d9443ed0b  tan: −(the number nearest π/2), a tiny reduced argument and −1/tan − 1 ulp
tan   bff921fb54442d18                  c34d02967c31cdb5  tan: −(the number nearest π/2), a tiny reduced argument and −1/tan
tan   bff921fb54442d19                  433617a15494767a  tan: −(the number nearest π/2), a tiny reduced argument and −1/tan + 1 ulp
log   4000000000000000                  3fe62e42fefa39ef  log: 2
log   0000000000000001                  c0874385446d71c3  log: 2^-1074
log   0010000000000000                  c086232bdd7abcd2  log: 2^-1022
log   3fe0000000000000                  bfe62e42fefa39ef  log: 2^-1
log   4000000000000000                  3fe62e42fefa39ef  log: 2^1
log   4090000000000000                  401bb9d3beb8c86b  log: 2^10
log   7fe0000000000000                  408628b76e3a7b61  log: 2^1023
log   3ff0000000400000                  3e0fffffffc00000  log: 1 + 2⁻³⁰
log   3fefffffff800000                  be10000000200000  log: 1 − 2⁻³⁰
log   4000000000400000                  3fe62e42ff7a39ef  log: 2·(1 + 2⁻³⁰)
log   3ff0000200000000                  3ebffffe00002aab  log: 1 + 2⁻¹⁹
log   3ff0000010000000                  3e6ffffff000000b  log: 1 + 1·2⁻²⁴, a small f for its short series
log   3ff0000030000000                  3e87ffffdc000048  log: 1 + 3·2⁻²⁴, a small f for its short series
log   3ff0000070000000                  3e9bffff9e0001c9  log: 1 + 7·2⁻²⁴, a small f for its short series
log   3ff00000b0000000                  3ea5ffff87000377  log: 1 + 11·2⁻²⁴, a small f for its short series
log   3ff00000f0000000                  3eadffff1f0008ca  log: 1 + 15·2⁻²⁴, a small f for its short series
log   3feffffff0000000                  be60000004000001  log: 1 − 1·2⁻²⁵, a small f for its short series
log   3fefffffb0000000                  be8400001900002a  log: 1 − 5·2⁻²⁵, a small f for its short series
log   3fefffff70000000                  be9200002880007a  log: 1 − 9·2⁻²⁵, a small f for its short series
log   3fefffff30000000                  be9a00005480016e  log: 1 − 13·2⁻²⁵, a small f for its short series
log   3fefffff00000000                  bea0000040000155  log: 1 − 16·2⁻²⁵, a small f for its short series
log   3ff00000ffffffff                  3eaffffeffe00aad  log: 1 + 2⁻²⁰ − 2⁻⁵², the largest f of its short series
log   4008000000000000                  3ff193ea7aad030a  log: 3
log   0018000000000000                  c0861fed78fd24df  log: the smallest normal number · 1.5
log   4024000000000000                  40026bb1bbb55516  log: 10
exp   3ddb7cdfd9d7bdbb                  3ff000000006df38  exp: 1e-10
exp   3e20000000000000                  3ff0000000800000  exp: 2⁻²⁹
exp   be20000000000000                  3fefffffff000000  exp: −2⁻²⁹
exp   3ff0000000000000                  4005bf0a8b14576a  exp: 1
exp   bff0000000000000                  3fd78b56362cef38  exp: −1
exp   3fe0000000000000                  3ffa61298e1e069c  exp: 0.5
exp   bfe0000000000000                  3fe368b2fc6f960a  exp: −0.5
exp   4034000000000000                  41bceb088b68e804  exp: 20
exp   40862e42fefa39ee                  7feffffffffffb2a  exp: the overflow threshold − 1 ulp
exp   40862e42fefa39ef                  7fefffffffffff2a  exp: the overflow threshold
exp   40862e42fefa39f0                  7ff0000000000000  exp: the overflow threshold + 1 ulp
exp   c0874910d52d3050                  0000000000000001  exp: the underflow threshold − 1 ulp
exp   c0874910d52d3051                  0000000000000001  exp: the underflow threshold
exp   c0874910d52d3052                  0000000000000000  exp: the underflow threshold + 1 ulp
exp   c087200000000000                  0000000000000055  exp: −740, a subnormal result
exp   c086280000000000                  0008bfe55de02338  exp: −709, near the smallest normal result
exp   c086240000000000                  000e6cf6d08897ac  exp: −708.5
asin  3ff0000000000000                  3ff921fb54442d18  asin: 1
asin  bff0000000000000                  bff921fb54442d18  asin: -1
asin  0000000000000000                  0000000000000000  asin: 0
asin  8000000000000000                  8000000000000000  asin: 0
asin  3fe0000000000000                  3fe0c152382d7366  asin: 0.5
asin  bfe0000000000000                  bfe0c152382d7366  asin: -0.5
asin  3e40000000000000                  3e40000000000000  asin: 7.450580596923828e-9
asin  3c50000000000000                  3c50000000000000  asin: 3.469446951953614e-18
asin  bfe3333333333333                  bfe4978fa3269ee1  asin: -0.6
asin  3fe3333333333333                  3fe4978fa3269ee1  asin: 0.6
asin  3feccccccccccccd                  3ff1ea93705fa172  asin: 0.9
asin  3fef333333333332                  3ff58c2b5ce0c3e3  asin: 0.975 − 1 ulp
asin  3fef333333333333                  3ff58c2b5ce0c3e5  asin: 0.975
asin  3fef333333333334                  3ff58c2b5ce0c3e7  asin: 0.975 + 1 ulp
asin  bfef333333333332                  bff58c2b5ce0c3e3  asin: −0.975 − 1 ulp
asin  bfef333333333333                  bff58c2b5ce0c3e5  asin: −0.975
asin  bfef333333333334                  bff58c2b5ce0c3e7  asin: −0.975 + 1 ulp
asin  3fefffffffffffff                  3ff921fb50442d18  asin: the number below 1
acos  3ff0000000000000                  0000000000000000  acos: 1
acos  bff0000000000000                  400921fb54442d18  acos: -1
acos  0000000000000000                  3ff921fb54442d18  acos: 0
acos  8000000000000000                  3ff921fb54442d18  acos: 0
acos  3fe0000000000000                  3ff0c152382d7366  acos: 0.5
acos  bfe0000000000000                  4000c152382d7366  acos: -0.5
acos  3e40000000000000                  3ff921fb52442d18  acos: 7.450580596923828e-9
acos  3c50000000000000                  3ff921fb54442d18  acos: 3.469446951953614e-18
acos  bfe3333333333333                  4001b6e192ebbe44  acos: -0.6
acos  3fe3333333333333                  3fedac670561bb50  acos: 0.6
acos  3feccccccccccccd                  3fdcdd9f8f922e98  acos: 0.9
acos  3fef333333333332                  3fccae7fbb1b49ac  acos: 0.975 − 1 ulp
acos  3fef333333333333                  3fccae7fbb1b499a  acos: 0.975
acos  3fef333333333334                  3fccae7fbb1b4988  acos: 0.975 + 1 ulp
acos  bfef333333333332                  400757135892787e  acos: −0.975 − 1 ulp
acos  bfef333333333333                  400757135892787f  acos: −0.975
acos  bfef333333333334                  4007571358927880  acos: −0.975 + 1 ulp
acos  3fefffffffffffff                  3e50000000000000  acos: the number below 1
atan  0000000000000000                  0000000000000000  atan: 0
atan  3fdc000000000000                  3fda64eec3cc23fd  atan: 0.4375
atan  3fe0000000000000                  3fddac670561bb4f  atan: 0.5
atan  3fe6000000000000                  3fe345f01cce37bb  atan: 0.6875
atan  3ff0000000000000                  3fe921fb54442d18  atan: 1
atan  3ff3000000000000                  3febde70ed439fe7  atan: 1.1875
atan  3ff8000000000000                  3fef730bd281f69b  atan: 1.5
atan  4003800000000000                  3ff2e75728833a54  atan: 2.4375
atan  4008000000000000                  3ff3fc176b7a8560  atan: 3
atan  4415af1d78b58c40                  3ff921fb54442d18  atan: 100000000000000000000
atan  4410000000000000                  3ff921fb54442d18  atan: 73786976294838210000
atan  bfd3333333333333                  bfd2a73a661eaf06  atan: -0.3
atan  c000000000000000                  bff1b6e192ebbe44  atan: -2
atan2 0000000000000000 3ff0000000000000 0000000000000000  atan2: (0, 1)
atan2 0000000000000000 bff0000000000000 400921fb54442d18  atan2: (0, -1)
atan2 8000000000000000 3ff0000000000000 8000000000000000  atan2: (−0, 1)
atan2 8000000000000000 bff0000000000000 c00921fb54442d18  atan2: (−0, -1)
atan2 3ff0000000000000 0000000000000000 3ff921fb54442d18  atan2: (1, 0)
atan2 bff0000000000000 0000000000000000 bff921fb54442d18  atan2: (-1, 0)
atan2 3ff0000000000000 8000000000000000 3ff921fb54442d18  atan2: (1, −0)
atan2 0000000000000000 0000000000000000 0000000000000000  atan2: (0, 0)
atan2 8000000000000000 8000000000000000 c00921fb54442d18  atan2: (−0, −0)
atan2 0000000000000000 8000000000000000 400921fb54442d18  atan2: (0, −0)
atan2 8000000000000000 0000000000000000 8000000000000000  atan2: (−0, 0)
atan2 3ff0000000000000 3ff0000000000000 3fe921fb54442d18  atan2: (1, 1)
atan2 3ff0000000000000 bff0000000000000 4002d97c7f3321d2  atan2: (1, -1)
atan2 bff0000000000000 bff0000000000000 c002d97c7f3321d2  atan2: (-1, -1)
atan2 bff0000000000000 3ff0000000000000 bfe921fb54442d18  atan2: (-1, 1)
atan2 4000000000000000 4008000000000000 3fe2d0ead6066395  atan2: (2, 3)
atan2 c000000000000000 c008000000000000 c0046dc09ec29433  atan2: (-2, -3)
atan2 3ff0000000000000 bbc79ca10c924223 3ff921fb54442d18  atan2: (1, -1e-20)
atan2 bff0000000000000 bbc79ca10c924223 bff921fb54442d18  atan2: (-1, -1e-20)
atan2 7e37e43c8800759c bff0000000000000 3ff921fb54442d18  atan2: (1e+300, -1)
atan2 fe37e43c8800759c bff0000000000000 bff921fb54442d18  atan2: (-1e+300, -1)
atan2 3ff0000000000000 3bc79ca10c924223 3ff921fb54442d18  atan2: (1, 1e-20)
atan2 bff0000000000000 3bc79ca10c924223 bff921fb54442d18  atan2: (-1, 1e-20)
atan2 3bc79ca10c924223 bff0000000000000 400921fb54442d18  atan2: (1e-20, -1)
atan2 bbc79ca10c924223 bff0000000000000 c00921fb54442d18  atan2: (-1e-20, -1)
atan2 3bc79ca10c924223 3ff0000000000000 3bc79ca10c924223  atan2: (1e-20, 1)
atan2 4008000000000000 3ff0000000000000 3ff3fc176b7a8560  atan2: (3, 1)
atan2 7ff0000000000000 7ff0000000000000 3fe921fb54442d18  atan2: (Infinity, Infinity)
atan2 fff0000000000000 fff0000000000000 c002d97c7f3321d2  atan2: (-Infinity, -Infinity)
atan2 7ff0000000000000 fff0000000000000 4002d97c7f3321d2  atan2: (Infinity, -Infinity)
atan2 3ff0000000000000 7ff0000000000000 0000000000000000  atan2: (1, Infinity)
atan2 3ff0000000000000 fff0000000000000 400921fb54442d18  atan2: (1, -Infinity)
atan2 bff0000000000000 fff0000000000000 c00921fb54442d18  atan2: (-1, -Infinity)
atan2 7ff0000000000000 3ff0000000000000 3ff921fb54442d18  atan2: (Infinity, 1)
hypot 4008000000000000 4010000000000000 4014000000000000  hypot: (3, 4)
hypot 7e37e43c8800759c 7e37e43c8800759c 7e40e4d50f99b211  hypot: (1e+300, 1e+300)
hypot 01a56e1fc2f8f359 01a56e1fc2f8f359 01ae4e8d12762225  hypot: (1e-300, 1e-300)
hypot 0000000000000001 0000000000000000 0000000000000001  hypot: (5e-324, 0)
hypot 3ff0000000000000 3bc79ca10c924223 3ff0000000000000  hypot: (1, 1e-20)
hypot 3fe8000000000000 3fe6666666666666 3ff06a25093092dc  hypot: (0.75, 0.7)
hypot 6974e718d7d7625a 16687e92154ef7ac 6974e718d7d7625a  hypot: (1e+200, 1e-200)
`;

const words = new DataView(new ArrayBuffer(8));

function fromBits(bits: string): number {
  words.setBigUint64(0, BigInt(`0x${bits}`));
  return words.getFloat64(0);
}

function bitsOf(x: number): string {
  words.setFloat64(0, x);
  return words.getBigUint64(0).toString(16).padStart(16, "0");
}

/** Each line as what it is, the port's result and FDLIBM's, in bits. */
const CASES = VECTORS.trim()
  .split("\n")
  .map((line): [string, string, string] => {
    const [name = "", first = "", ...rest] = line.split(/ +/);
    const one = ONE_ARGUMENT[name];
    const two = TWO_ARGUMENTS[name];
    if (one !== undefined) {
      const [bits = "", ...what] = rest;
      return [what.join(" "), bitsOf(one(fromBits(first))), bits];
    }
    if (two !== undefined) {
      const [second = "", bits = "", ...what] = rest;
      return [
        what.join(" "),
        bitsOf(two(fromBits(first), fromBits(second))),
        bits,
      ];
    }
    throw new Error(`math-golden: no function "${name}": ${line}`);
  });

describe("the flight model's FDLIBM ports", () => {
  test("are held to FDLIBM's own results at 295 arguments", () => {
    expect(CASES).toHaveLength(295);
  });

  test.each(CASES)("give FDLIBM's result for %s", (_what, own, fdlibm) => {
    expect(own).toBe(fdlibm);
  });
});
