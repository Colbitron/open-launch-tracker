import { expect, test } from "vitest";
import {
  coveredEnd,
  followingResumed,
  followTop,
  FOLLOWING_FROM_START,
  howToStep,
  listKnownAt,
  listPutAt,
  listScrolled,
  STEP_LASTS_MS,
  stepPlace,
  stepStarted,
  stepStopped,
} from "#lib/mission/events-following.js";

// An area 512 tall, placed before, for a viewer with no preference.
const AREA = { viewSize: 512, firstPlacing: false, reducedMotion: false };

test("the list follows until the viewer scrolls it, and again once asked to", () => {
  let state = FOLLOWING_FROM_START;
  expect(state.following).toBe(true);

  // The page puts the list somewhere at once: the scroll the browser then
  // reports finds the list where the page put it.
  state = listScrolled(listPutAt(state, 240), 240.4);
  expect(state.following).toBe(true);

  // A change in the list's size that moves it is not the viewer's either.
  state = listScrolled(listKnownAt(state, 290), 290);
  expect(state.following).toBe(true);

  // Any other scroll is the viewer's, by whatever means: the list stops
  // following, and stays stopped however it is scrolled after that.
  state = listScrolled(state, 180);
  expect(state.following).toBe(false);
  state = listScrolled(state, 290);
  expect(state.following).toBe(false);

  // Asked to, it follows again, and the page's next scroll is its own.
  state = followingResumed(state);
  expect(state.following).toBe(true);
  state = listScrolled(listPutAt(state, 310), 310);
  expect(state.following).toBe(true);
});

test("an animated step is the page's own at every frame, and a scroll that is not is the viewer's", () => {
  // The list is at 862 and the next place is 930: a short step, animated.
  let state = listPutAt(FOLLOWING_FROM_START, 862);
  expect(howToStep(state, 930, AREA)).toBe("animated");
  state = stepStarted(state, 930, 5000);
  const step = state.step;
  if (step === undefined) throw new Error("no step was started");

  // It starts where the list is, moves toward its place without passing
  // it, and is exactly there, and over, once its time is up.
  expect(stepPlace(step, 5000)).toEqual({ top: 862, over: false });
  const places = [50, 100, 150].map((ms) => stepPlace(step, 5000 + ms).top);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(places.every((top) => top > 862 && top < 930)).toBe(true);
  expect(stepPlace(step, 5000 + STEP_LASTS_MS)).toEqual({
    top: 930,
    over: true,
  });
  expect(stepPlace(step, 9000)).toEqual({ top: 930, over: true });

  // Each frame of it is known to the page, so the scroll the browser
  // reports for it stops nothing, and the step goes on.
  for (const top of places) {
    state = listScrolled(listKnownAt(state, top), top);
    expect(state).toMatchObject({ following: true, step });
  }

  // A scroll in the middle of the step that is not the step's own is the
  // viewer's, as at any other time: a key pressed then is not taken for
  // the page's. The list stops following and the step is over.
  const scrolledByViewer = listScrolled(state, 417);
  expect(scrolledByViewer).toEqual({
    following: false,
    step: undefined,
    knownTop: 417,
  });

  // The viewer takes hold without scrolling, as with a press: the step
  // stops where it is, and the list still follows.
  expect(stepStopped(state)).toMatchObject({
    following: true,
    step: undefined,
    knownTop: places.at(-1),
  });

  // Arrived, the step is over, and the next one may be animated again.
  state = listPutAt(state, 930);
  expect(state.step).toBeUndefined();
  expect(howToStep(state, 1001, AREA)).toBe("animated");
});

test("a second step that arrives while an animated one is under way is made at once, and ends it", () => {
  // Two jumps 100 ms apart: the step to 930 is at 910 when the list is
  // wanted at 1001.
  let state = stepStarted(listPutAt(FOLLOWING_FROM_START, 862), 930, 5000);
  state = listKnownAt(state, 910);
  expect(howToStep(state, 1001, AREA)).toBe("at-once");
  state = listPutAt(state, 1001);
  // Nothing of the first step is left: none is under way, and the page
  // accounts for the list at the one place it put it.
  expect(state).toEqual({ following: true, step: undefined, knownTop: 1001 });
  expect(listScrolled(state, 1001).following).toBe(true);
  // So a list that moved on after that would not be the page's doing. In
  // Chrome it did, by one more frame of the browser's own animation, when
  // the browser was left to animate the step: to 1011 here.
  expect(listScrolled(state, 1011).following).toBe(false);

  // A third jump finds no step under way, and is animated again.
  expect(howToStep(state, 1070, AREA)).toBe("animated");
});

test("a step is made at once the first time, for reduced motion, and where it is long", () => {
  const state = listPutAt(FOLLOWING_FROM_START, 862);
  expect(howToStep(state, 930, { ...AREA, firstPlacing: true })).toBe(
    "at-once",
  );
  expect(howToStep(state, 930, { ...AREA, reducedMotion: true })).toBe(
    "at-once",
  );
  // No longer than the area is tall, either way.
  expect(howToStep(state, 862 + 512, AREA)).toBe("animated");
  expect(howToStep(state, 862 - 512, AREA)).toBe("animated");
  expect(howToStep(state, 862 + 513, AREA)).toBe("at-once");
  expect(howToStep(state, 0, AREA)).toBe("at-once");
});

test("the list is put with the current event first, or, without room, with the next event whole at its end", () => {
  // An area 300 tall, of which the column headings cover 30 at the start
  // and the fade 24 at the end, over a list 2000 tall.
  const area = {
    viewSize: 300,
    coveredStart: 30,
    coveredEnd: 24,
    maxTop: 1700,
  };
  // The current event's row starts at 500 and the next event's ends at
  // 640: both fit, and the current one is just under the headings.
  expect(followTop({ ...area, fromStart: 500, toEnd: 640 })).toBe(470);
  // The next event's row ends at 900: it is kept whole above the fade.
  expect(followTop({ ...area, fromStart: 500, toEnd: 900 })).toBe(624);
  // With the text view as a sheet, three events not flown as planned lie
  // between them: the first row that leaves the next event's whole above
  // the fade is put first, so that no row is cut through under the
  // headings. Where the next event's row alone does not fit, its start is
  // what is seen.
  const rows = { fromStart: 500, laterStarts: [570, 660, 750, 830] };
  expect(followTop({ ...area, ...rows, toEnd: 640 })).toBe(470);
  expect(followTop({ ...area, ...rows, toEnd: 900 })).toBe(630);
  expect(followTop({ ...area, ...rows, toEnd: 1200 })).toBe(800);
  // Never before the list's start, nor past its end.
  expect(followTop({ ...area, fromStart: 0, toEnd: 60 })).toBe(0);
  expect(followTop({ ...area, fromStart: 1950, toEnd: 2000 })).toBe(1700);
  // A list that all fits does not scroll.
  expect(followTop({ ...area, maxTop: 0, fromStart: 120, toEnd: 200 })).toBe(0);
});

test("with its end out of view under the replay controls, the list follows in the part that is seen", () => {
  const list = { fade: 24, viewSize: 320, coveredStart: 30 };
  // All of it in view: only its own fade covers its end.
  expect(coveredEnd({ ...list, hiddenEnd: 0 })).toBe(24);
  // The sheet is up, and the list's first 144 are above the controls: the
  // rest counts as covered, and the fade above the controls with it.
  expect(coveredEnd({ ...list, hiddenEnd: 176 })).toBe(200);
  // The next event's row, 80 tall, is then kept in the part that is seen:
  // the row before it does not fit there with it.
  expect(
    followTop({
      viewSize: 320,
      coveredStart: 30,
      coveredEnd: 200,
      maxTop: 1700,
      fromStart: 500,
      laterStarts: [590],
      toEnd: 670,
    }),
  ).toBe(560);
  // Too little of it in view to follow within, or none, as with the sheet
  // at rest: it follows as if all of it were seen.
  expect(coveredEnd({ ...list, hiddenEnd: 230 })).toBe(24);
  expect(coveredEnd({ ...list, hiddenEnd: 320 })).toBe(24);
});
