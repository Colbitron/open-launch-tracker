/**
 * A test fixture in CelesTrak's JSON format for orbit data: a list of
 * element sets, here two, as its supplemental data gives them.
 *
 * Every value here is invented. The field names, and the type of each
 * value, are those of a record of CelesTrak's supplemental data seen on
 * 2026-11-13, but none of its values is copied: the spec allows publishing
 * only positions derived from SpaceX-supplied figures, never the figures
 * ("CelesTrak" in docs/spec/data-sources.md). The values describe
 * physically valid orbits, near-circular at about 414 to 440 km and
 * inclined 53°, like a payload's in low Earth orbit. The catalog
 * numbers are above 99999, as new ones have been since 2026.
 *
 * The fields the reader does not use are kept, so the tests can show that
 * changing them is not a shape change.
 */
export const inventedSupplementalOrbitData = [
  {
    OBJECT_NAME: "INVENTED-SAT 1",
    OBJECT_ID: "2026-999A",
    EPOCH: "2026-11-14T03:25:10.123456",
    MEAN_MOTION: 15.5,
    ECCENTRICITY: 0.0004,
    INCLINATION: 53,
    RA_OF_ASC_NODE: 120.25,
    ARG_OF_PERICENTER: 90.5,
    MEAN_ANOMALY: 269.75,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: "U",
    NORAD_CAT_ID: 123456,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 3,
    BSTAR: 0.0005,
    MEAN_MOTION_DOT: 0.0001,
    MEAN_MOTION_DDOT: 0,
    RMS: "0.5",
    DATA_SOURCE: "INVENTED-SV",
  },
  {
    OBJECT_NAME: "INVENTED-SAT 2",
    OBJECT_ID: "2026-999B",
    EPOCH: "2026-11-14T03:30:00.000000",
    MEAN_MOTION: 15.45,
    ECCENTRICITY: 0.0012,
    INCLINATION: 53,
    RA_OF_ASC_NODE: 120.5,
    ARG_OF_PERICENTER: 85,
    MEAN_ANOMALY: 10,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: "U",
    NORAD_CAT_ID: 123457,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 3,
    BSTAR: 0.0004,
    MEAN_MOTION_DOT: 0.0001,
    MEAN_MOTION_DDOT: 0,
    RMS: "0.5",
    DATA_SOURCE: "INVENTED-SV",
  },
];

/**
 * The same element sets as official orbit data would give them, as far as
 * is known: no official element set has been seen, so this assumes the
 * same fields without `RMS` and `DATA_SOURCE`.
 */
export const inventedOfficialOrbitData = inventedSupplementalOrbitData.map(
  (elementSet) =>
    Object.fromEntries(
      Object.entries(elementSet).filter(
        ([field]) => field !== "RMS" && field !== "DATA_SOURCE",
      ),
    ),
);
