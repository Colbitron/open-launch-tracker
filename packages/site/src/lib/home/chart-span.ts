// How much of the mission clock the home page's chart of altitude covers:
// the first eleven minutes, in seconds. Its own module, so that the chart
// can read it without pulling in the reader of a replay's files
// (read-home.ts), which the page loads only when it needs them.
export const CHART_SECONDS = 660;
