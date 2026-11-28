# Horizons excerpts for the tests

Small excerpts of NASA/JPL Horizons vector tables, kept as TypeScript strings so that the tests can import them in every runtime. They are NASA/JPL data, which keeps its own terms and is credited to JPL Horizons (https://ssd.jpl.nasa.gov/horizons/); the project's license does not cover them. Each excerpt keeps Horizons' text as it came, cut only where said below.

## Roman and the Sun, fetched on 2026-11-18

Both were asked for from `https://ssd.jpl.nasa.gov/api/horizons.api`, by hand with curl, with `format=text`, `MAKE_EPHEM='YES'`, `EPHEM_TYPE='VECTORS'`, `CENTER='500@399'`, `REF_PLANE='FRAME'`, `REF_SYSTEM='ICRF'`, `VEC_TABLE='2'`, `TIME_TYPE='UT'` and `OUT_UNITS='KM-S'`, and:

| File | Also asked for | Fetched (UTC) | Cut |
| --- | --- | --- | --- |
| `roman-first-half-hour.ts` | `COMMAND='-211'`, `OBJ_DATA='YES'`, `START_TIME='2026-08-30 11:58'`, `STOP_TIME='2026-08-31 11:58'`, `STEP_SIZE='1 m'` | 2026-11-18 16:40:54 | The first 31 states, 11:58 to 12:28 UTC, of 1,441; the text after `$$EOE`; and the header's 1,441 lines of Horizons' own diagnostics, "Calling TDBMUT with LBND,LMJD= …", one for each state |
| `sun-excerpt.ts` | `COMMAND='10'`, `OBJ_DATA='NO'`, `START_TIME='2026-08-30'`, `STOP_TIME='2027-01-17'`, `STEP_SIZE='1 d'` | 2026-11-18 16:40:36 | 16 of 141 states: every tenth day from 2026-08-30, 2026-10-18, where the flight model's Sun is farthest off, and 2027-01-17; the text after `$$EOE`; and the header's 141 "Calling TDBMUT …" lines, one for each state |

## The Moon at Roman's T-zero, fetched on 2026-11-16

`moon-at-roman-t-zero.ts` holds the four reads that Roman's record took Earth's orientation at T-zero from (`data/missions/roman.json`, `departureOrbit.derivation`, which gives the first of them as `https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='301'&EPHEM_TYPE='VECTORS'&CENTER='coord@399'&COORD_TYPE='GEODETIC'&SITE_COORD='0,0,0'&REF_PLANE='FRAME'&REF_SYSTEM='ICRF'&TLIST='2026-08-30 11:26:04'&TIME_TYPE='UT'&OUT_UNITS='KM-S'&VEC_TABLE='2'`). They are the Moon from Earth's center and from the ellipsoid at longitude 0 and latitude 0, longitude 90° east and latitude 0, and the north pole, fetched at 19:37 UTC. Their text is in Horizons' CSV layout, which that address does not show being asked for. Each excerpt runs from the "Ephemeris" banner to `$$EOE`.

## The Moon at Artemis I's and Artemis II's T-zeros, fetched on 2026-11-18

`moon-at-artemis-t-zero.ts` holds the eight reads that the two Artemis records take Earth's orientation at T-zero from (`data/missions/artemis-i.json` and `artemis-ii.json`, `earthOrientationAtTZero`, which hold each read's position of the Moon and give the first request's address). They are the Moon from Earth's center and from the ellipsoid at longitude 0 and latitude 0, longitude 90° east and latitude 0, and the north pole, at 2022-11-16 06:47:44 UTC and at 2026-04-01 22:35:12 UTC, fetched by hand with curl, from 17:51:42 to 17:52:54 UTC, each with status 200, with `CSV_FORMAT='YES'`, `MAKE_EPHEM='YES'` and `OBJ_DATA='NO'` beside the parameters above. Each excerpt runs from the "Ephemeris" banner to `$$EOE`; the whole texts are kept outside this repository. `builder/sls.test.ts` holds the records' positions to these texts.

What is cut includes Horizons' own note on its frame, which every one of the eight texts ends with, verbatim: "The ICRF was aligned with the prior FK5/J2000 dynamical system at the ~0.02 arcsecond level but is not identical and has no associated standard epoch." That is the published figure the flight model's README rests on for taking NASA's EME2000 states of Orion as the ICRF's ("SLS and Artemis I and II", "The frame").
