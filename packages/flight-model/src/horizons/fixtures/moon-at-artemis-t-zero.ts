// NASA/JPL Horizons: the Moon (301) at Artemis I's and Artemis II's T-zeros,
// 2022-11-16 06:47:44 UTC and 2026-04-01 22:35:12 UTC, from Earth's center and
// from three points on the WGS 84 ellipsoid, read on 2026-11-18 for the two
// missions' records (data/missions/artemis-i.json and artemis-ii.json,
// earthOrientationAtTZero). See README.md beside this file for their source
// and terms.

export const ARTEMIS_I_MOON_GEOCENTRIC = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:51:42 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: BODY CENTER
*******************************************************************************
Start time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
Stop  time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 0.0, 0.0, 0.0                   {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 0.0, 0.0, 0.0                   {E-lon(deg),Dxy(km),Dz(km)}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2459899.783148148, A.D. 2022-Nov-16 06:47:44.0000, -3.092667622097615E+05,  2.192000494419122E+05,  1.349994343477833E+05, -5.953187868944469E-01, -6.979047551311330E-01, -3.181103416785883E-01,
$$EOE
`;

export const ARTEMIS_I_MOON_FROM_LONGITUDE_0_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:51:52 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
Stop  time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2459899.783148148, A.D. 2022-Nov-16 06:47:44.0000, -3.033969400388261E+05,  2.167049233253504E+05,  1.349865916527404E+05, -4.133717820853336E-01, -2.698695398603187E-01, -3.185216001009554E-01,
$$EOE
`;

export const ARTEMIS_I_MOON_FROM_LONGITUDE_90_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:03 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
Stop  time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2459899.783148148, A.D. 2022-Nov-16 06:47:44.0000, -3.067716424483049E+05,  2.250698856600179E+05,  1.349938005771189E+05, -1.023352978750166E+00, -5.159572859492287E-01, -3.171742513351649E-01,
$$EOE
`;

export const ARTEMIS_I_MOON_FROM_NORTH_POLE = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:13 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
Stop  time      : A.D. 2022-Nov-16 06:47:44.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2459899.783148148, A.D. 2022-Nov-16 06:47:44.0000, -3.092807383291920E+05,  2.191998892489655E+05,  1.286426973997033E+05, -5.953193493896425E-01, -6.979049641168338E-01, -3.181103404366023E-01,
$$EOE
`;

export const ARTEMIS_II_MOON_GEOCENTRIC = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:23 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: BODY CENTER
*******************************************************************************
Start time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
Stop  time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
Step-size       : DISCRETE TIME-LIST
*******************************************************************************
Center geodetic : 0.0, 0.0, 0.0                   {E-lon(deg),Lat(deg),Alt(km)}
Center cylindric: 0.0, 0.0, 0.0                   {E-lon(deg),Dxy(km),Dz(km)}
Center radii    : 6378.137, 6378.137, 6356.752 km {Equator_a, b, pole_c}
Output units    : KM-S
Calendar mode   : Mixed Julian/Gregorian
Output type     : GEOMETRIC cartesian states
Output format   : 2 (position and velocity)
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461132.441111111, A.D. 2026-Apr-01 22:35:12.0000, -3.865703855951487E+05, -5.563125451149433E+04, -4.454966205747046E+04,  1.404023763620980E-01, -8.790851370813099E-01, -4.672060867112354E-01,
$$EOE
`;

export const ARTEMIS_II_MOON_FROM_LONGITUDE_0_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:34 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
Stop  time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461132.441111111, A.D. 2026-Apr-01 22:35:12.0000, -3.803145931108822E+05, -5.687441033056982E+04, -4.456564936685814E+04,  2.310543894687843E-01, -4.229040600333523E-01, -4.674549220688775E-01,
$$EOE
`;

export const ARTEMIS_II_MOON_FROM_LONGITUDE_90_LATITUDE_0 = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:44 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
Stop  time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461132.441111111, A.D. 2026-Apr-01 22:35:12.0000, -3.853272344058579E+05, -4.937544160248712E+04, -4.455306188581265E+04, -3.157772119902243E-01, -7.884327840272636E-01, -4.660405346257776E-01,
$$EOE
`;

export const ARTEMIS_II_MOON_FROM_NORTH_POLE = `*******************************************************************************
Ephemeris / API_USER Wed Nov 18 09:52:54 2026 Pasadena, USA      / Horizons
*******************************************************************************
Target body name: Moon (301)                      {source: DE441}
Center body name: Earth (399)                     {source: DE441}
Center-site name: (user defined site below)
*******************************************************************************
Start time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
Stop  time      : A.D. 2026-Apr-01 22:35:12.0000 UT 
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
EOP file        : eop.261117.p270213
EOP coverage    : DATA-BASED 1962-JAN-20 TO 2026-NOV-17. PREDICTS-> 2027-FEB-12
Reference frame : ICRF
*******************************************************************************
            JDUT ,            Calendar Date (UT ),                      X,                      Y,                      Z,                     VX,                     VY,                     VZ,
**************************************************************************************************************************************************************************************************
$$SOE
2461132.441111111, A.D. 2026-Apr-01 22:35:12.0000, -3.865866741501619E+05, -5.563147233437397E+04, -5.090639349903618E+04,  1.404014302949710E-01, -8.790852142036679E-01, -4.672060842843804E-01,
$$EOE
`;
