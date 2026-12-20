/**
 * The Moon's table for the Horizons job's tests, which make no request: the
 * header and footer of the table of the Moon (301) from Earth's center that
 * NASA/JPL Horizons answered on 2026-12-06 for Roman
 * (data/body-positions/roman.json, `ephemeris.source`), as received, without
 * the lines "Calling TDBMUT with …" before the header and without the
 * footer's line that named a person's address for inquiries; its Start and
 * Stop lines are replaced by the span asked for.
 *
 * Its states are made up: the Moon on a circle of 384,400 km in the ICRF's
 * x-y plane, once round in a sidereal month, six hours apart over the span
 * asked for, so that a test can ask for any span. NASA/JPL data in its
 * header and footer, credited as in data/body-positions/roman.json.
 */

const HEADER =
  "API VERSION: 1.2\nAPI SOURCE: NASA/JPL Horizons API\n\n\n*******************************************************************************\nEphemeris / API_USER Sat Dec  5 21:40:22 2026 Pasadena, USA      / Horizons\n*******************************************************************************\nTarget body name: Moon (301)                      {source: DE441}\nCenter body name: Earth (399)                     {source: DE441}\nCenter-site name: BODY CENTER\n*******************************************************************************\nStart time      : A.D. 2026-Aug-16 11:26:04.0000 UT \nStop  time      : A.D. 2027-Jan-31 05:26:04.0000 UT \nStep-size       : 360 minutes\n*******************************************************************************\nCenter geodetic : 0.0, 0.0, 0.0                   {E-lon(deg),Lat(deg),Alt(km)}\nCenter cylindric: 0.0, 0.0, 0.0                   {E-lon(deg),Dxy(km),Dz(km)}\nCenter radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}\nOutput units    : KM-S\nCalendar mode   : Mixed Julian/Gregorian\nOutput type     : GEOMETRIC cartesian states\nOutput format   : 2 (position and velocity)\nEOP file        : eop.261204.p270302\nEOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-DEC-04. PREDICTS-> 2027-MAR-01\nReference frame : ICRF\n*******************************************************************************\n            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,\n**************************************************************************************************************************************************************************************************\n$$SOE";

const FOOTER =
  '$$EOE\n**************************************************************************************************************************************************************************************************\n \nTIME\n\n Times PRIOR to 1962 are UT1, a mean-solar time closely related to the\nprior but now-deprecated GMT. Times AFTER 1962 are in UTC, the current\ncivil or "wall-clock" atomic time-scale. UTC is kept within 0.9 seconds\nof UT1 using integer leap-seconds for 1972 and later years.\n\n  Conversion from the internal Barycentric Dynamical Time (TDB) of solar\nsystem dynamics to the discontinuous civil UT time-scale has not been\ndetermined for UTC times after the next July or January 1st. Therefore,\nthe last known leap-second is used as a constant over future intervals,\na condition noted here as "UT~".\n\n  Future but as yet undetermined leap-seconds can be expected to change\ntime-tags in the "UT~" interval and, in general, the UT scale may not be\nsuitable for purposes that assume time-tag continuity in the ephemeris.\nOutput in continuous TDB and TT timescales may instead be requested,\nthough these are not linked to Earth\'s rotation.\n\n  Time-tags refer to the UT time-scale conversion from TDB on Earth\nregardless of observer location within the solar system, although clock\nrates may differ due to the local gravity field and no analog to "UT"\nmay be defined for that location.\n \nCALENDAR SYSTEM\n\n  Mixed calendar mode was active such that calendar dates after AD 1582-Oct-15\n(if any) are in the modern Gregorian system. Dates prior to 1582-Oct-5 (if any)\nare in the Julian calendar system, which is automatically extended for dates\nprior to its adoption on 45-Jan-1 BC.  The Julian calendar is useful for\nmatching historical dates. The Gregorian calendar more accurately corresponds\nto the Earth\'s orbital motion and seasons. A "Gregorian-only" calendar mode is\navailable if such physical events are the primary interest.\n\nREFERENCE FRAME AND COORDINATES\n\n  International Celestial Reference Frame (ICRF)\n\n    The ICRF is an adopted reference frame whose axes are defined relative to \n    fixed extragalactic radio sources distributed across the sky.\n\n    The ICRF was aligned with the prior FK5/J2000 dynamical system at the ~0.02 \n    arcsecond level but is not identical and has no associated standard epoch.\n\n  Symbol meaning:\n\n    JDUT     Julian Day Number, Universal Time\n      X      X-component of position vector (km)\n      Y      Y-component of position vector (km)\n      Z      Z-component of position vector (km)\n      VX     X-component of velocity vector (km/sec)                           \n      VY     Y-component of velocity vector (km/sec)                           \n      VZ     Z-component of velocity vector (km/sec)                           \n\nABERRATIONS AND CORRECTIONS\n\n Geometric state vectors have NO corrections or aberrations applied.\n\nComputations by ...\n\n    Solar System Dynamics Group, Horizons On-Line Ephemeris System\n    4800 Oak Grove Drive, Jet Propulsion Laboratory\n    Pasadena, CA  91109   USA\n\n    General site: https://ssd.jpl.nasa.gov/\n    Mailing list: https://ssd.jpl.nasa.gov/email_list.html\n    System news : https://ssd.jpl.nasa.gov/horizons/news.html\n    User Guide  : https://ssd.jpl.nasa.gov/horizons/manual.html\n    Connect     : browser        https://ssd.jpl.nasa.gov/horizons/app.html#/x\n                  API            https://ssd-api.jpl.nasa.gov/doc/horizons.html\n                  command-line   telnet ssd.jpl.nasa.gov 6775\n                  e-mail/batch   https://ssd.jpl.nasa.gov/ftp/ssd/horizons_batch.txt\n                  scripts        https://ssd.jpl.nasa.gov/ftp/ssd/SCRIPTS\n*******************************************************************************\n';

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const STEP_MS = 6 * 3_600_000;
const RADIUS_KM = 384_400;
const SIDEREAL_MONTH_S = 27.321661 * 86_400;

/** A UTC instant as Horizons' calendar dates write it, to the second. */
function calendar(ms: number): string {
  const date = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `A.D. ${String(date.getUTCFullYear())}-${MONTHS[date.getUTCMonth()] ?? ""}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}.0000`;
}

/** A number as Horizons' CSV writes it. */
const e = (value: number) => {
  const [mantissa = "", exponent = "0"] = value.toExponential(15).split("e");
  const power = Number(exponent);
  return `${value < 0 ? "" : " "}${mantissa}E${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
};

/** The made-up state at an instant, in kilometers and kilometers per second. */
export function madeUpMoonState(ms: number): number[] {
  const angle = (ms / 1000 / SIDEREAL_MONTH_S) * 2 * Math.PI;
  const speed = (2 * Math.PI * RADIUS_KM) / SIDEREAL_MONTH_S;
  return [
    RADIUS_KM * Math.cos(angle),
    RADIUS_KM * Math.sin(angle),
    0,
    -speed * Math.sin(angle),
    speed * Math.cos(angle),
    0,
  ];
}

/**
 * The Moon's table over a span, as Horizons' text: real header, made-up
 * states, each `offsetKm` further along x, as a revised ephemeris would
 * move them.
 */
export function recordedMoonTable(
  startMs: number,
  stopMs: number,
  offsetKm = 0,
): string {
  const rows: string[] = [];
  for (let ms = startMs; ms <= stopMs; ms += STEP_MS) {
    const [x = 0, ...rest] = madeUpMoonState(ms);
    const jd = ms / 86_400_000 + 2_440_587.5;
    rows.push(
      [jd.toFixed(9), calendar(ms), ...[x + offsetKm, ...rest].map(e)].join(
        ", ",
      ) + ",",
    );
  }
  const header = HEADER.replace(
    /^Start time {6}: .*$/m,
    `Start time      : ${calendar(startMs)} UT `,
  ).replace(
    /^Stop {2}time {6}: .*$/m,
    `Stop  time      : ${calendar(stopMs)} UT `,
  );
  return `${header}\n${rows.join("\n")}\n${FOOTER}`;
}
