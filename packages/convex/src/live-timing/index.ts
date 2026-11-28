/**
 * Live mode's timing from what the jobs store: version 1 of the rules that
 * read SpaceX's countdown file and Launch Library 2's matched launch, checked
 * against one real liftoff, USSF-317's, and no real hold or scrub. Pure; the
 * status composer calls it. See "Live timing" in the package README.
 */
export {
  COUNTDOWN_LIVE_READ_AGE_LIMIT_MS,
  COUNTDOWN_READ_AGE_LIMIT_MS,
  LIFTOFF_READ_DELAY_MS,
} from "./countdown-rules";
export { COUNTDOWN_SCRUB_REPORTER, interpretTiming } from "./interpret-timing";
export {
  isFinalStatus,
  isLaunchedStatus,
  LAUNCH_LIBRARY_2_HOURLY_READ_AGE_LIMIT_MS,
  LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS,
  LAUNCH_LIBRARY_2_LIVE_READ_AGE_LIMIT_MS,
  LAUNCH_LIBRARY_2_READ_AGE_LIMIT_MS,
} from "./launch-library-2-rules";
export type {
  CountdownSighting,
  Liftoff,
  MatchedLaunch,
  NotRecognized,
  ScrubOutcome,
  SourceNotUsed,
  StatusTiming,
  StoredCountdownEntry,
  TimingInput,
  TimingRule,
  TimingState,
  TZeroChange,
} from "./timing-state";
