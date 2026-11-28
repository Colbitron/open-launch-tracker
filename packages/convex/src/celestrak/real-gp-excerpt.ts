/**
 * A test fixture: the header and first two rows, exactly as received with
 * their CRLF line endings, of CelesTrak's answer to
 * `https://celestrak.org/NORAD/elements/gp.php?INTDES=2026-157&FORMAT=CSV`,
 * fetched by hand on 2026-11-17 at 19:40:55 UTC (Starlink Group 10-42,
 * the launch of data/missions/sl-10-42.json). The whole answer held 29
 * element sets, each a Starlink satellite, and is kept outside the
 * repository.
 *
 * These are official element sets, from the US Space Force's catalog
 * through CelesTrak, not SpaceX's own figures. CelesTrak states no terms
 * for them; Space-Track, their source, allows basic orbit data to be
 * republished with a credit ("Space-Track" in docs/spec/data-sources.md),
 * so this short excerpt is kept, credited here: orbit data from the US
 * Space Force via CelesTrak (celestrak.org).
 */
export const realGpExcerpt2026157 =
  "OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT\r\n" +
  "STARLINK-37886,2026-157A,2026-11-16T23:46:25.624704,15.34396063,.00008288,53.1584,64.6381,81.2786,278.8311,0,U,69943,999,2020,.60182937E-3,.20009E-3,0\r\n" +
  "STARLINK-37937,2026-157B,2026-11-17T00:10:40.207584,15.34405151,.00017285,53.1587,64.7498,83.0573,277.0626,0,U,69944,999,2020,.82355475E-3,.27556E-3,0\r\n";

/** CelesTrak's body for a launch with no GP data, which it sends with HTTP 404, as received for `INTDES=2026-228` on 2026-11-17. */
export const REAL_NO_DATA_BODY = "No GP data found";
