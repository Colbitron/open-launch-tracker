/**
 * GPS time to UTC.
 *
 * GPS time counts SI seconds from its epoch, 1980-01-06 00:00:00 UTC, without
 * leap seconds, so it runs ahead of UTC by the leap seconds inserted since.
 * That offset has been 18 s since the leap second at the end of 2016-12-31,
 * per IERS Bulletin C (https://hpiers.obspm.fr/eoppc/bul/bulc/bulletinc.dat).
 * IERS announces each leap second about six months ahead in Bulletin C; when
 * one is announced, this file needs a second offset from that date on.
 */

/** GPS time minus UTC, in seconds, from 2017-01-01 00:00:00 UTC on. */
export const GPS_MINUS_UTC_SECONDS = 18;

/** The GPS epoch, 1980-01-06 00:00:00 UTC, in seconds since the Unix epoch. */
const GPS_EPOCH_UNIX_SECONDS = 315_964_800;

/**
 * The first GPS second the offset above holds for: 2017-01-01 00:00:00 UTC.
 * Earlier times would need earlier offsets, which nothing here reads.
 */
export const OFFSET_VALID_FROM_GPS_SECONDS = utcMsToGpsSeconds(
  Date.UTC(2017, 0, 1),
);

/**
 * A GPS time, in seconds since the GPS epoch, as a UTC instant in
 * milliseconds since the Unix epoch. Valid from 2017-01-01 UTC onwards.
 */
export function gpsSecondsToUtcMs(gpsSeconds: number): number {
  return (gpsSeconds + GPS_EPOCH_UNIX_SECONDS - GPS_MINUS_UTC_SECONDS) * 1000;
}

/** The inverse of `gpsSecondsToUtcMs`, valid over the same range. */
export function utcMsToGpsSeconds(utcMs: number): number {
  return utcMs / 1000 - GPS_EPOCH_UNIX_SECONDS + GPS_MINUS_UTC_SECONDS;
}
