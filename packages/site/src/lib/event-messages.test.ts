// The site shows each canonical event through its message under "event", so
// the data folder's list and the messages must name the same events: an
// event added to one alone would show without a name, or a message would
// name an event that no longer exists.

import { expect, test } from "vitest";
import eventNames from "../../../../data/event-names.json";
import en from "#lib/messages/en.json";

test("every canonical event has a message, and every event message names a canonical event", () => {
  const canonical = eventNames.events.map((event) => event.name).sort();
  expect(Object.keys(en.event).sort()).toEqual(canonical);
});
