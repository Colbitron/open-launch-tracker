// The words for the state of each source (source-state.ts), as the
// mission page says them and the status page does too: the
// source's name in words, its state, and how long ago it last answered,
// in the shape of live-mode.md's example, "SpaceX timing: OK, updated
// 4 s ago". The length of time is the site's own (`timeSpan`), as the
// text view and the timeline say one: "4 sec", "12 min 5 sec".
//
// A source is named only by the message file: every source the
// flight-model library knows has words there, and the message file's keys
// are types, so a source the library comes to know does not compile here
// until it has words. Nothing shows a source's identifier.
import type { Formatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import type { SourceJudged, StatusPageLine } from "#lib/source-state.js";

/** One source's line, such as "SpaceX timing: OK, updated 4 sec ago". */
export function sourceLine(
  t: Translator,
  formatters: Formatters,
  { source, state, ageMs }: SourceJudged,
): string {
  return t(`sourceState.line.${state}`, {
    source: t(`sourceState.source.${source}`),
    age: formatters.timeSpan(ageMs / 1000),
  });
}

/**
 * One line of the status page: a judged source in the mission page's own
 * words, or one of the lines that are no state, such as "SpaceX vehicle
 * tracker: read only while a mission is Active".
 */
export function statusPageLine(
  t: Translator,
  formatters: Formatters,
  line: StatusPageLine,
): string {
  if (line.kind === "state") return sourceLine(t, formatters, line.judged);
  return t(`status.line.${line.kind}`, {
    source: t(`sourceState.source.${line.source}`),
  });
}

/**
 * How long a source's new state must stand before a screen reader is told
 * of it, in milliseconds: a little more than one read of the status file
 * inside a live window, 5 seconds. The present runs on between reads, so
 * a source can pass a threshold a moment before the status file that
 * says it answered again arrives; without the wait, such a source would
 * be said to be not answering and then late again within a second.
 */
export const STATE_STANDS_MS = 6000;

/** What has been said of each source's state, and what may be said next. */
export interface SourcesHeard {
  /** Each source's state as last said, or as first seen. */
  readonly said: ReadonlyMap<string, SourceJudged["state"]>;
  /** A state that differs from what was said, and since when it has. */
  readonly pending: ReadonlyMap<
    string,
    { readonly state: SourceJudged["state"]; readonly sinceMs: number }
  >;
}

export const NOTHING_HEARD: SourcesHeard = {
  said: new Map(),
  pending: new Map(),
};

/**
 * The sources whose state has changed and stood for
 * {@link STATE_STANDS_MS} at `presentMs`, for a screen reader to hear
 * once, and what is then remembered. A source new to the list, or gone
 * from it, is no change of state, and the age alone, which moves every
 * second, never is.
 */
export function sourcesChanged(
  heard: SourcesHeard,
  judged: readonly SourceJudged[],
  presentMs: number,
): { readonly heard: SourcesHeard; readonly changed: SourceJudged[] } {
  const said = new Map<string, SourceJudged["state"]>();
  const pending = new Map<
    string,
    { readonly state: SourceJudged["state"]; readonly sinceMs: number }
  >();
  const changed: SourceJudged[] = [];
  for (const one of judged) {
    const { source, state } = one;
    const before = heard.said.get(source);
    if (before === undefined || before === state) {
      said.set(source, state);
      continue;
    }
    const waiting = heard.pending.get(source);
    const sinceMs = waiting?.state === state ? waiting.sinceMs : presentMs;
    if (presentMs - sinceMs >= STATE_STANDS_MS) {
      said.set(source, state);
      changed.push(one);
    } else {
      said.set(source, before);
      pending.set(source, { state, sinceMs });
    }
  }
  return { heard: { said, pending }, changed };
}
