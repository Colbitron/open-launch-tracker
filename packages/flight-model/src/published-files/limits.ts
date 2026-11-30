import { LIMITS } from "../trajectory/limits";

/**
 * The sizes the mission file, the status file and the mission list accept,
 * checked by their readers and so by their writers, which read their own
 * output back. They bound every check to time in proportion to the file's
 * size, and keep any value an error message quotes short.
 *
 * Where a limit is the same fact as one of the trajectory model's `LIMITS`,
 * it is taken from there, so that every vehicle id, event name and time a
 * trajectory file accepts is accepted here too. Each is far beyond any
 * mission we show; raising one is a change to the files (see the package
 * README), so a reader of an older version may refuse a file that uses it.
 */
export const PUBLISHED_FILE_LIMITS = {
  /**
   * The longest mission id, vehicle id, event name, mission name, vehicle
   * name or site name, in UTF-16 code units. Error messages quote ids and
   * names, so they stay short.
   */
  maxNameLength: LIMITS.maxNameLength,
  /**
   * The longest original wording of an event. SpaceX's are a sentence at
   * most; Flight 15's longest is 72 characters.
   */
  maxWordingLength: 500,
  /**
   * The longest address, of another published file or of an external site.
   * The addresses we publish are well under a hundred characters.
   */
  maxAddressLength: 1_000,
  /**
   * The most vehicles in a mission, the same as the most trajectories in a
   * trajectory file, since each vehicle has at most one. It also bounds the
   * reported outcomes and the upgraded trajectories, though the status
   * file's byte budget, below, keeps both far smaller.
   */
  maxVehicles: LIMITS.maxTrajectories,
  /** The most events in a mission, as in a trajectory file. */
  maxEvents: LIMITS.maxEvents,
  /** The most vehicles one event may concern, as in a trajectory file. */
  maxVehicleIdsPerEvent: LIMITS.maxVehicleIdsPerEvent,
  /**
   * The most vehicle ids in all of a mission file's events together: twice
   * the most events. Without it the two limits above would allow ten million
   * ids, a file of over a gigabyte in memory. Flight 15 has 48 in 37 events.
   */
  maxEventVehicleIds: 2 * LIMITS.maxEvents,
  /**
   * The largest mission-clock time, before or after T-zero, as in a
   * trajectory file.
   */
  maxMissionClockSeconds: LIMITS.maxMissionClockSeconds,
  /**
   * The furthest before T-zero a hold may stop the clock: two days. The
   * longest countdowns flown, the Space Shuttle's, began at T-43 hours;
   * SpaceX's run for about an hour.
   */
  maxHoldBeforeTZeroSeconds: 172_800,
  /**
   * The earliest instant a file may hold, 1957-01-01T00:00:00.000Z, the
   * year of the first orbital launch, as UTC milliseconds since the Unix
   * epoch. It bounds T-zero, a scrubbed attempt's T-zero and a source's
   * last answer, and keeps every instant to 24 characters as written.
   */
  earliestInstantMs: Date.UTC(1957, 0, 1),
  /**
   * The first instant a file may no longer hold, 2100-01-01T00:00:00.000Z.
   * Raising it is a change to the files, due well before it matters.
   */
  endOfInstantsMs: Date.UTC(2100, 0, 1),
  /**
   * The most missions in the mission list: decades of SpaceX's present
   * launch rate. Entries like today's are 280 to 310 bytes each with their
   * rocket, launch site and reviewed, so 10 000 of them would be about
   * 3 MB; entries with longer names, which the name limit allows, reach
   * `maxMissionListBytes` first, so that bounds the list, not this.
   */
  maxMissions: 10_000,
  /**
   * The largest mission list, in bytes of UTF-8, 4 MiB: the cap every
   * build of the site has read it with. Its writer refuses to exceed it,
   * so a list a page would refuse is never published, and its reader
   * refuses text longer than that in UTF-16 code units, which are never
   * more than the bytes. Raising it is a change to the files: a site built
   * before would refuse the larger list as malformed.
   */
  maxMissionListBytes: 4 * 1024 * 1024,
  /**
   * The highest revision of a mission file or a trajectory file. A revision
   * is a whole number that stays exact in JavaScript far beyond this.
   */
  maxRevision: 1_000_000_000,
  /**
   * The largest status file, in bytes of UTF-8, which its writer refuses to
   * exceed and its reader refuses to read past (counting UTF-16 code units,
   * which are never more than the bytes). Every viewer reads it every 5
   * seconds in a live window. The largest realistic file, constructed in
   * the status file's tests, is 2875 bytes, about a third of it; see the
   * package README.
   */
  maxStatusFileBytes: 8_192,
} as const;
