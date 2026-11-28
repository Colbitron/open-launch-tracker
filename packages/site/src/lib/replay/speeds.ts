/**
 * The speeds a replay can run at, as seconds of mission clock per second of
 * viewing, from real time up to days per second (docs/spec/3d-view.md,
 * "Replay controls"). Each step is a whole number of one time unit per
 * second, so its label can come from Intl without words of our own.
 *
 * | Step   | Per second | A one-hour Starship mission | A month to L2 |
 * |--------|------------|-----------------------------|---------------|
 * | 1      | real time  | 1 h                         |               |
 * | 10     | 10 s       | 6 min                       |               |
 * | 60     | 1 min      | 1 min                       |               |
 * | 600    | 10 min     | 6 s                         |               |
 * | 3600   | 1 h        |                             | 12 min        |
 * | 21600  | 6 h        |                             | 2 min         |
 * | 86400  | 1 day      |                             | 30 s          |
 * | 345600 | 4 days     |                             | 8 s           |
 *
 * Each step is four to ten times the one before (six to ten up to 6 h, and
 * four for the last two), so a mission of minutes has four useful steps and
 * a mission of weeks has four more.
 */
export const REPLAY_SPEEDS = [
  1, 10, 60, 600, 3600, 21_600, 86_400, 345_600,
] as const;

/** One of the speeds in {@link REPLAY_SPEEDS}. */
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/** One second of mission clock per second of viewing. */
export const REAL_TIME = 1 satisfies ReplaySpeed;
