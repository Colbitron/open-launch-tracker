import { expect, test } from "vitest";
import {
  followingResumed,
  FOLLOWING_FROM_START,
  listKnownAt,
  listPutAt,
  stepStarted,
} from "#lib/mission/events-following.js";
import {
  followStart,
  followStep,
  thumbMoved,
  timelineScrolled,
  whereThumbIs,
} from "#lib/replay/timeline-following.js";

// Starship Flight 15 on a phone 390 wide: a timeline 888 CSS pixels long in
// a room of 350, with a margin of 44 at each edge of the part in view. The
// part in view starts 200 along, so it runs from 200 to 550, and the thumb
// is clear of the margins from 244 to 506.
const PHONE = { viewSize: 350, margin: 44, maxStart: 538 };
const VIEW = { ...PHONE, start: 200 };
// Placed before, for a viewer with no preference.
const PLAIN = { viewSize: 350, firstPlacing: false, reducedMotion: false };

test("the timeline steps only when the thumb comes into the margin it is moving toward, or is out of view", () => {
  // As the clock counts, the thumb crosses the part in view and nothing
  // moves, the margin behind it included.
  for (const thumb of [200, 230, 244, 400, 506]) {
    expect(followStart({ ...VIEW, thumb }, "later")).toBeUndefined();
  }
  // Into the margin ahead of it: a step.
  expect(whereThumbIs({ ...VIEW, thumb: 507 })).toBe("end-margin");
  expect(followStart({ ...VIEW, thumb: 507 }, "later")).toBeDefined();
  // The same going back, as with the keys: the margin at the start is the
  // one ahead, and the one at the end is behind.
  expect(followStart({ ...VIEW, thumb: 243 }, "earlier")).toBeDefined();
  expect(followStart({ ...VIEW, thumb: 520 }, "earlier")).toBeUndefined();
  // Out of view either side, as after a jump: a step whichever way.
  expect(whereThumbIs({ ...VIEW, thumb: 120 })).toBe("before");
  expect(whereThumbIs({ ...VIEW, thumb: 700 })).toBe("after");
  expect(followStart({ ...VIEW, thumb: 120 }, "later")).toBeDefined();
  expect(followStart({ ...VIEW, thumb: 700 }, "earlier")).toBeDefined();
});

test("a step puts the thumb a third of the way in from the edge it is moving away from, and the timeline rests at its ends", () => {
  // Moving later, a third of the room is behind the thumb and two thirds,
  // what comes next, ahead of it; moving earlier, the other way around.
  expect(followStart({ ...VIEW, thumb: 507 }, "later")).toBe(390);
  expect(followStart({ ...VIEW, thumb: 243 }, "earlier")).toBe(10);
  // After a jump the same, as far as the timeline goes: 583 would be past
  // its end, and before its start there is nothing.
  expect(followStart({ ...VIEW, thumb: 700 }, "later")).toBe(538);
  expect(followStart({ ...VIEW, thumb: 600 }, "later")).toBe(483);
  expect(followStart({ ...VIEW, thumb: 120 }, "earlier")).toBe(0);

  // At the timeline's start the part in view cannot go back further, so
  // that edge has no margin, and the thumb is clear up to the very start.
  const atStart = { ...PHONE, start: 0 };
  expect(whereThumbIs({ ...atStart, thumb: 0 })).toBe("clear");
  expect(followStart({ ...atStart, thumb: 20 }, "earlier")).toBeUndefined();
  // And at its end: the thumb runs out to the last pixel and nothing moves.
  const atEnd = { ...PHONE, start: 538 };
  expect(whereThumbIs({ ...atEnd, thumb: 888 })).toBe("clear");
  expect(followStart({ ...atEnd, thumb: 880 }, "later")).toBeUndefined();
  // A step that would pass the end goes as far as the end.
  expect(followStart({ ...PHONE, start: 400, thumb: 720 }, "later")).toBe(538);

  // A timeline that fits its room never scrolls.
  const fits = { viewSize: 1358, margin: 48, maxStart: 0, start: 0 };
  expect(followStart({ ...fits, thumb: 1350 }, "later")).toBeUndefined();
  expect(followStart({ ...fits, thumb: 3 }, "earlier")).toBeUndefined();
});

test("a short step is animated, one at a time, and judged against where the step under way ends", () => {
  let state = listPutAt(FOLLOWING_FROM_START, 200);
  // The clock brings the thumb into the margin ahead: 190 pixels, animated.
  expect(followStep(state, { ...VIEW, thumb: 507 }, "later", PLAIN)).toEqual({
    to: 390,
    how: "animated",
  });
  state = stepStarted(state, 390, 5000);
  // A frame later the timeline is on its way, at 260, and the thumb has
  // moved on a little: against where the step ends it is clear, so no
  // second step is started.
  state = listKnownAt(state, 260);
  expect(
    followStep(state, { ...VIEW, start: 260, thumb: 509 }, "later", PLAIN),
  ).toBeUndefined();
  // At the fastest speed the thumb is in the margin ahead again before the
  // step is over: the next is made at once, so the timeline keeps up.
  expect(
    followStep(state, { ...VIEW, start: 260, thumb: 700 }, "later", PLAIN),
  ).toEqual({ to: 538, how: "at-once" });

  // A jump further than the room, the first placing and reduced motion are
  // made at once.
  state = listPutAt(FOLLOWING_FROM_START, 0);
  const far = { ...PHONE, start: 0, thumb: 860 };
  expect(followStep(state, far, "later", PLAIN)?.how).toBe("at-once");
  const near = { ...PHONE, start: 0, thumb: 320 };
  expect(followStep(state, near, "later", PLAIN)?.how).toBe("animated");
  expect(
    followStep(state, near, "later", { ...PLAIN, firstPlacing: true })?.how,
  ).toBe("at-once");
  expect(
    followStep(state, near, "later", { ...PLAIN, reducedMotion: true })?.how,
  ).toBe("at-once");
});

test("scrolled away by the viewer it stops, and follows again once the thumb is back in the clear", () => {
  let state = listPutAt(FOLLOWING_FROM_START, 200);
  const thumb = 400;

  // The scroll the browser reports for the page's own step stops nothing.
  expect(timelineScrolled(state, { ...VIEW, thumb })).toBe(state);
  // The viewer scrolls a little: the thumb is still in view, clear of the
  // margins, and nothing changes but where the timeline is known to be.
  state = timelineScrolled(state, { ...PHONE, start: 120, thumb });
  expect(state).toEqual({ following: true, step: undefined, knownTop: 120 });
  // Further, and the thumb is in a margin: the timeline stops following.
  state = timelineScrolled(state, { ...PHONE, start: 370, thumb });
  expect(state.following).toBe(false);
  // Further still, and it is out of view. Nothing brings the timeline back:
  // not the clock, and not a jump that takes the thumb further off.
  state = timelineScrolled(state, { ...PHONE, start: 520, thumb });
  const away = { ...PHONE, start: 520 };
  expect(whereThumbIs({ ...away, thumb })).toBe("before");
  expect(followStep(state, { ...away, thumb }, "later", PLAIN)).toBeUndefined();
  state = thumbMoved(state, { ...away, thumb: 90 });
  expect(state.following).toBe(false);
  expect(
    followStep(state, { ...away, thumb: 90 }, "earlier", PLAIN),
  ).toBeUndefined();

  // A jump that lands in the part in view, clear of the margins, makes it
  // follow again; one that lands in a margin does not.
  expect(thumbMoved(state, { ...away, thumb: 540 }).following).toBe(false);
  expect(thumbMoved(state, { ...away, thumb: 700 }).following).toBe(true);
  // So does the viewer scrolling back to the thumb.
  expect(
    timelineScrolled(state, { ...PHONE, start: 300, thumb }).following,
  ).toBe(true);
  // And "Resume following", wherever the thumb is: the next step is the
  // page's, back to the thumb.
  state = followingResumed(state);
  expect(followStep(state, { ...away, thumb }, "later", PLAIN)).toEqual({
    to: 283,
    how: "animated",
  });
});
