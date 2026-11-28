// The event-name mapping's wordings are read by name, not by the event
// catalog's reader, so these checks hold the file together: every mapped
// wording names a canonical event, each wording has one outcome, and two
// wordings that a lookup would confuse never name different events.

import { expect, test } from "vitest";
import eventNames from "../../../../data/event-names.json";

interface Wording {
  readonly wording: string;
  readonly event?: string;
  readonly ignored?: string;
}

const canonical = new Set(eventNames.events.map((event) => event.name));
const wordings: readonly Wording[] = eventNames.wordings;
const unmapped: readonly { readonly wording: string }[] =
  eventNames.unmappedWordings;

/** The file's `matching.normalize`, step by step. */
function normalized(wording: string): string {
  const key = wording.replace(/\s+/g, " ").trim().toLowerCase();
  return key.endsWith(".") ? key.slice(0, -1) : key;
}

/** What a lookup of a wording gives: its canonical event, or why it has none. */
function outcome(entry: Wording): string {
  if (entry.event !== undefined) return `event ${entry.event}`;
  return entry.ignored !== undefined ? "ignored" : "unmapped";
}

test("every mapped wording names a canonical event, and has an event or a reason it is ignored, not both", () => {
  const wrong = wordings.filter(
    (entry) =>
      (entry.event === undefined) === (entry.ignored === undefined) ||
      (entry.event !== undefined && !canonical.has(entry.event)),
  );
  expect(wrong).toEqual([]);
});

test("no wording is listed twice, whether mapped, ignored or unmapped", () => {
  const all = [...wordings, ...unmapped].map((entry) => entry.wording);
  const twice = all.filter((wording, index) => all.indexOf(wording) !== index);
  expect(twice).toEqual([]);
});

test("wordings that normalize alike have one outcome", () => {
  const byKey = new Map<string, Set<string>>();
  for (const entry of [...wordings, ...unmapped]) {
    const key = normalized(entry.wording);
    const outcomes = byKey.get(key) ?? new Set<string>();
    outcomes.add(outcome(entry));
    byKey.set(key, outcomes);
  }
  const clashes = [...byKey].filter(([, outcomes]) => outcomes.size > 1);
  expect(clashes).toEqual([]);
});
