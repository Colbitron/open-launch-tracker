// The view of the Missions page (docs/spec/site.md, "Pages"): which
// missions it shows, by its filters and the name searched for, and in what
// order. The whole view is kept in the page's address, so a view can be
// shared as a link, and going back and forward moves between views:
//
//     /missions/
//     /missions/?state=ended&rocket=Falcon+Heavy&sort=launch-site
//     /missions/?q=crew&from=2026-01-01&to=2026-06-30&order=asc
//
// The default view has an empty query: every mission, Upcoming and Active
// first, then Ended, each by T-zero, latest first. A part of the view at
// its default is left out of the address, and the parts are written in one
// order, so one view has one address. Anything else in the query, such as
// a campaign tag, is kept as it was.
//
// Reading never throws: a value the page does not know, such as a state
// misspelled in a link, is left out, so a link from an older or newer
// version of the site opens as much of its view as this one understands.
import type { LifecycleState } from "@open-launch-tracker/flight-model";

/** The columns the table can be sorted by. Mission state is not one. */
export type SortColumn = "mission" | "t-zero" | "rocket" | "launch-site";

export type SortOrder = "ascending" | "descending";

/**
 * Whether a mission is reviewed (GLOSSARY.md, "Reviewed"), as a value of
 * the filter: or "not-listed", for an entry of the mission list written
 * before the list said so.
 */
export type ReviewedValue = "reviewed" | "not-reviewed" | "not-listed";

/**
 * The value that stands for a rocket or launch site the mission list does
 * not give yet (src/lib/missions-page/missions-table.ts): empty, since no
 * name is.
 */
export const NOT_LISTED = "";

export interface MissionsView {
  /** The mission states chosen; none chosen shows every state. */
  readonly states: readonly LifecycleState[];
  /** The rockets chosen, by name, or NOT_LISTED; none shows every one. */
  readonly rockets: readonly string[];
  /** The launch sites chosen, by name, or NOT_LISTED; none shows every one. */
  readonly launchSites: readonly string[];
  /** Whether reviewed, as chosen; none shows every mission. */
  readonly reviewed: readonly ReviewedValue[];
  /** The first day of T-zero's range, as YYYY-MM-DD, in the viewer's calendar. */
  readonly from?: string;
  /** The last day of T-zero's range, as YYYY-MM-DD, in the viewer's calendar. */
  readonly to?: string;
  /** The name searched for, as typed. */
  readonly search: string;
  readonly sort: SortColumn;
  readonly order: SortOrder;
}

export const DEFAULT_VIEW: MissionsView = {
  states: [],
  rockets: [],
  launchSites: [],
  reviewed: [],
  search: "",
  sort: "t-zero",
  order: "descending",
};

/**
 * The order a column sorts in when it is chosen: T-zero latest first, the
 * names from A to Z.
 */
export function firstOrder(column: SortColumn): SortOrder {
  return column === "t-zero" ? "descending" : "ascending";
}

/** The query's parameters, each in the order it is written. */
const PARAMETER = {
  search: "q",
  states: "state",
  rockets: "rocket",
  launchSites: "site",
  from: "from",
  to: "to",
  reviewed: "reviewed",
  sort: "sort",
  order: "order",
} as const;

const STATE_WORDS: Readonly<Record<LifecycleState, string>> = {
  Upcoming: "upcoming",
  Active: "active",
  Ended: "ended",
};
const REVIEWED_WORDS: Readonly<Record<ReviewedValue, string>> = {
  reviewed: "yes",
  "not-reviewed": "no",
  "not-listed": "not-listed",
};
const SORT_WORDS: Readonly<Record<SortColumn, string>> = {
  mission: "mission",
  "t-zero": "t-zero",
  rocket: "rocket",
  "launch-site": "site",
};
const ORDER_WORDS: Readonly<Record<SortOrder, string>> = {
  ascending: "asc",
  descending: "desc",
};

/** The longest name searched for that is read from an address. */
const MAX_SEARCH_LENGTH = 200;
/** The longest rocket or launch site name read from an address. */
const MAX_NAME_LENGTH = 200;

/** A query as it is read, which SvelteKit's `page.url` gives too. */
type ReadQuery = Pick<URLSearchParams, "get" | "getAll">;

/** The view an address's query gives. */
export function viewFromQuery(query: ReadQuery): MissionsView {
  const sort = fromWord(SORT_WORDS, query.get(PARAMETER.sort));
  const column = sort ?? DEFAULT_VIEW.sort;
  const order =
    fromWord(ORDER_WORDS, query.get(PARAMETER.order)) ??
    (sort === undefined ? DEFAULT_VIEW.order : firstOrder(column));
  const from = dayIn(query.get(PARAMETER.from));
  const to = dayIn(query.get(PARAMETER.to));
  return {
    states: wordsIn(query, PARAMETER.states, STATE_WORDS),
    rockets: namesIn(query, PARAMETER.rockets),
    launchSites: namesIn(query, PARAMETER.launchSites),
    reviewed: wordsIn(query, PARAMETER.reviewed, REVIEWED_WORDS),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    search: (query.get(PARAMETER.search) ?? "").slice(0, MAX_SEARCH_LENGTH),
    sort: column,
    order,
  };
}

/**
 * The query for a view: the query given, with the view's parameters in
 * place of whatever it held for them, the rest kept as they were. A part
 * of the view at its default is left out.
 */
export function queryForView(
  view: MissionsView,
  query: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  const written = new URLSearchParams();
  const ours = new Set<string>(Object.values(PARAMETER));
  if (view.search.trim() !== "") written.append(PARAMETER.search, view.search);
  for (const state of unique(view.states)) {
    written.append(PARAMETER.states, STATE_WORDS[state]);
  }
  for (const name of unique(view.rockets)) {
    written.append(PARAMETER.rockets, name);
  }
  for (const name of unique(view.launchSites)) {
    written.append(PARAMETER.launchSites, name);
  }
  if (view.from !== undefined) written.append(PARAMETER.from, view.from);
  if (view.to !== undefined) written.append(PARAMETER.to, view.to);
  for (const value of unique(view.reviewed)) {
    written.append(PARAMETER.reviewed, REVIEWED_WORDS[value]);
  }
  if (view.sort !== DEFAULT_VIEW.sort) {
    written.append(PARAMETER.sort, SORT_WORDS[view.sort]);
  }
  const defaultOrder =
    view.sort === DEFAULT_VIEW.sort
      ? DEFAULT_VIEW.order
      : firstOrder(view.sort);
  if (view.order !== defaultOrder) {
    written.append(PARAMETER.order, ORDER_WORDS[view.order]);
  }
  for (const [name, value] of query) {
    if (!ours.has(name)) written.append(name, value);
  }
  return written;
}

/** Whether a view chooses anything: a filter, a range or a name. */
export function isFiltered(view: MissionsView): boolean {
  return (
    view.states.length > 0 ||
    view.rockets.length > 0 ||
    view.launchSites.length > 0 ||
    view.reviewed.length > 0 ||
    view.from !== undefined ||
    view.to !== undefined ||
    view.search.trim() !== ""
  );
}

/** The view with every filter, the range and the name cleared, its order kept. */
export function withoutFilters(view: MissionsView): MissionsView {
  return { ...DEFAULT_VIEW, sort: view.sort, order: view.order };
}

/**
 * The view with the first or last day of T-zero's range set to `day`,
 * YYYY-MM-DD, or cleared when `day` is empty, as a date field gives it.
 */
export function withTZeroDay(
  view: MissionsView,
  end: "from" | "to",
  day: string,
): MissionsView {
  const { from, to, ...rest } = view;
  const days = { from, to, [end]: day === "" ? undefined : day };
  return {
    ...rest,
    ...(days.from === undefined ? {} : { from: days.from }),
    ...(days.to === undefined ? {} : { to: days.to }),
  };
}

/**
 * The instants T-zero's range runs between, from the start of its first
 * day to the start of the day after its last: `dayStartMs` gives the
 * instant a day starts at in the viewer's calendar, such as
 * {@link localDayStartMs}.
 */
export function tZeroRange(
  view: Pick<MissionsView, "from" | "to">,
  dayStartMs: (day: string) => number,
): { readonly startMs?: number; readonly endMs?: number } {
  return {
    ...(view.from === undefined ? {} : { startMs: dayStartMs(view.from) }),
    ...(view.to === undefined ? {} : { endMs: dayStartMs(nextDay(view.to)) }),
  };
}

/** The instant a day, YYYY-MM-DD, starts in the browser's own time zone. */
export function localDayStartMs(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, date ?? 1).getTime();
}

/** The day after a day, YYYY-MM-DD; the calendar's, not a time zone's. */
function nextDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + 1))
    .toISOString()
    .slice(0, 10);
}

/** A day as YYYY-MM-DD that is in the calendar, or undefined. */
function dayIn(text: string | null): string | undefined {
  if (text === null || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const instant = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(instant) &&
    new Date(instant).toISOString().startsWith(text)
    ? text
    : undefined;
}

function fromWord<Value extends string>(
  words: Readonly<Record<Value, string>>,
  word: string | null,
): Value | undefined {
  return (Object.keys(words) as Value[]).find((value) => words[value] === word);
}

/** Each value of a parameter the page knows, once, in the order of `words`. */
function wordsIn<Value extends string>(
  query: ReadQuery,
  name: string,
  words: Readonly<Record<Value, string>>,
): Value[] {
  const given = new Set(query.getAll(name));
  return (Object.keys(words) as Value[]).filter((value) =>
    given.has(words[value]),
  );
}

/** Each name a parameter gives, once, in the order given. */
function namesIn(query: ReadQuery, name: string): string[] {
  return unique(
    query.getAll(name).filter((value) => value.length <= MAX_NAME_LENGTH),
  );
}

function unique<Value>(values: readonly Value[]): Value[] {
  return [...new Set(values)];
}
