// NASA/JPL Horizons: the Moon (301) at Roman's T-zero, 2026-08-30 11:26:04 UTC, from
// Earth's center and from three points on the WGS 84 ellipsoid, read on
// 2026-11-16 for Roman's record (data/missions/roman.json, departureOrbit.derivation).
// See README.md beside this file for its source and terms.

export const MOON_GEOCENTRIC = `*******************************************************************************
Ephemeris / API_USER Mon Nov 16 11:37:51 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: BODY CENTER
*******************************************************************************
Start time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Stop  time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 0.0, 0.0, 0.0                   {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 0.0, 0.0, 0.0                   {E-lon(deg),Dxy(km),Dz(km)}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261113.p270209
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-13. PREDICTS-> 2027-FEB-08
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461282.976435185, A.D. 2026-Aug-30 11:26:04.0000,  3.806715109460228E+05,  1.941959750646077E+04,  3.047764604415171E+04, -1.220353580466804E-01,  9.068961789123542E-01,  4.753566024100798E-01,
$$EOE
`;

export const MOON_FROM_LONGITUDE_0_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Mon Nov 16 11:37:51 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Stop  time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 0.0, 0.0, 0.0                   {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 0.0, 6378.137, 0.0              {E-lon(deg),Dxy(km),Dz(km)}
Center pole/equ : ITRF93                          {East-longitude positive}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261113.p270209
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-13. PREDICTS-> 2027-FEB-08
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461282.976435185, A.D. 2026-Aug-30 11:26:04.0000,  3.861865594777327E+05,  1.621574557976563E+04,  3.046335914576970E+04,  1.115923826925169E-01,  1.309061214187668E+00,  4.747340330053559E-01,
$$EOE
`;

export const MOON_FROM_LONGITUDE_90_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Mon Nov 16 11:37:52 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Stop  time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 90.0, 0.0, 3.90548E-13          {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 90.0, 6378.137, 0.0             {E-lon(deg),Dxy(km),Dz(km)}
Center pole/equ : ITRF93                          {East-longitude positive}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261113.p270209
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-13. PREDICTS-> 2027-FEB-08
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461282.976435185, A.D. 2026-Aug-30 11:26:04.0000,  3.838753515309644E+05,  2.493466453994863E+04,  3.046911884148112E+04, -5.241990453839240E-01,  1.140524748662882E+00,  4.763979557783746E-01,
$$EOE
`;

export const MOON_FROM_NORTH_POLE = `*******************************************************************************
Ephemeris / API_USER Mon Nov 16 11:37:52 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Stop  time      : A.D. 2026-Aug-30 11:26:04.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 0.0, 90.0, 3.91862E-13          {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 0.0, 3.91862E-13, 6356.75231    {E-lon(deg),Dxy(km),Dz(km)}
Center pole/equ : ITRF93                          {East-longitude positive}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261113.p270209
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-13. PREDICTS-> 2027-FEB-08
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461282.976435185, A.D. 2026-Aug-30 11:26:04.0000,  3.806549297217782E+05,  1.941940140155596E+04,  2.412091535855500E+04, -1.220362416773205E-01,  9.068961577644371E-01,  4.753566047156400E-01,
$$EOE
`;
