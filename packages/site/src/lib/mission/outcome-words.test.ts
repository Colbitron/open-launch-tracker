import { createInstance } from "i18next";
import { expect, test } from "vitest";
import { createFormatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import en from "#lib/messages/en.json";
import {
  announcementLines,
  announceWhenDue,
  heldAfterJump,
  NOTHING_HELD,
  outcomesSeenAtStart,
  outcomesToAnnounce,
} from "#lib/mission/announcements.js";
import { takeInMission } from "#lib/mission/mission-to-show.js";
import type { Change } from "#lib/mission/announcements.js";
import type {
  OutcomeToSay,
  ReportedEnd,
  ReportedLoss,
} from "#lib/mission/mission-to-show.js";
import {
  endAnnouncedWords,
  endWords,
  reportedTimeWords,
} from "#lib/mission/outcome-words.js";
import type { EndToSay } from "#lib/mission/outcome-words.js";
import { missionToShow } from "#lib/mission/test-mission.js";
import { outcomeSaidAt, vehicleStatusAt } from "#lib/mission/text-view.js";

const i18n = createInstance();
void i18n.init({
  lng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  interpolation: { escapeValue: false },
});
const t: Translator = i18n.getFixedT("en");

/**
 * The test mission taken in with outcomes. Its booster's catch, at 200 s
 * where the booster's trajectory ends at rest, is recorded as not flown;
 * here it is an ordinary event, so that it can be an end reached as
 * planned. The ship's trajectory ends at 300 s.
 */
function takenWith(
  reportedEnds: readonly ReportedEnd[],
  losses: readonly ReportedLoss[] = [],
) {
  const mission = missionToShow();
  return takeInMission({
    ...mission,
    events: mission.events.map(({ name, vehicleIds, ...rest }) =>
      name === "catch" ? { name, vehicleIds } : { name, vehicleIds, ...rest },
    ),
    reportedEnds,
    losses,
  });
}

const BOOSTER_AS_PLANNED: ReportedEnd = {
  kind: "as-planned",
  vehicleId: "booster",
  event: "catch",
  reportedBy: "hand-entered-report",
  // The minute that starts 180 s after T-zero, in which the catch planned
  // for 200 s falls, as Flight 15's ship's does.
  reportedTime: {
    startMs: Date.UTC(2026, 10, 13, 22, 3),
    precision: "minute",
  },
};

function only<Item>(items: readonly Item[]): Item {
  const [first] = items;
  if (first === undefined || items.length !== 1) throw new Error("not one");
  return first;
}

test("an outcome is said from its own moment on, and never at an earlier moment on show", () => {
  const taken = takenWith(
    [
      BOOSTER_AS_PLANNED,
      {
        kind: "not-as-planned",
        vehicleId: "ship",
        reportedBy: "launch-library-2",
        reportedTime: undefined,
      },
    ],
    [],
  );
  expect(taken.refusal).toBeUndefined();
  const [asPlanned, notAsPlanned] = taken.outcomes;
  if (asPlanned === undefined || notAsPlanned === undefined) {
    throw new Error("not placed");
  }
  const said = (outcome: OutcomeToSay, seconds: number | undefined) =>
    outcomeSaidAt(outcome, seconds);
  // As planned: from the second of the end's planned event, with the
  // event's own status, whatever the way of viewing.
  expect(
    [undefined, 150, 199.99, 200, 200.5, 300].map((at) => said(asPlanned, at)),
  ).toEqual([false, false, false, true, true, true]);
  // Not as planned: from the end of the vehicle's trajectory.
  expect([299.99, 300].map((at) => said(notAsPlanned, at))).toEqual([
    false,
    true,
  ]);
  // Its corrected trajectory is pointed to only where a hand correction,
  // which always comes with one, reports it.
  expect(
    (["launch-library-2", "hand-correction"] as const).map((reportedBy) =>
      endWords(t, createFormatters("en-US"), {
        ...notAsPlanned,
        reportedBy,
      } as EndToSay).includes("corrected trajectory"),
    ),
  ).toEqual([false, true]);
  // A source's name from the file keeps no control of direction: a pop
  // and an override in it cannot end the page's isolate or turn the words
  // after it, so the only controls left are the isolate's own pair.
  expect(
    endWords(t, createFormatters("en-US"), {
      ...notAsPlanned,
      reportedBy: { otherSource: "Some\u2069\u202E Outlet\u200F\u2067" },
    } as EndToSay).match(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu),
  ).toEqual(["\u2068", "\u2069"]);
  // Lost: from the reported time itself, where the position ends.
  const lost = only(
    takenWith(
      [],
      [
        {
          vehicleId: "booster",
          missionClockSeconds: 200.4,
          reportedBy: "hand-correction",
        },
      ],
    ).outcomes,
  );
  expect([200.39, 200.4].map((at) => said(lost, at))).toEqual([false, true]);

  // The report changes nothing of what the trajectory says: the booster
  // reported as planned is where its Predicted trajectory puts it.
  const booster = taken.vehicles.find((one) => one.vehicleId === "booster");
  if (booster?.shown !== "trajectory") throw new Error("no trajectory");
  expect(vehicleStatusAt(booster.positions, 250)).toMatchObject({
    state: "at-rest",
    label: { kind: "Predicted", approximate: false },
  });
});

test("an outcome reported at a time later than its plan is not said before that time, and is said by the end of the replay span", () => {
  const T_ZERO_MS = Date.UTC(2026, 10, 13, 22, 0);
  const saidFrom = (end: ReportedEnd) => only(takenWith([end]).outcomes);
  const said = (outcome: OutcomeToSay, moments: readonly number[]) =>
    moments.map((at) => outcomeSaidAt(outcome, at));

  // Reported in the minute that begins at 240 s, though the catch was
  // planned for 200 s: said from 240 s, never with the moment on show
  // before the minute it gives.
  const late = saidFrom({
    ...BOOSTER_AS_PLANNED,
    reportedTime: { startMs: T_ZERO_MS + 240_000, precision: "minute" },
  });
  expect(said(late, [200, 239.9, 240, 260])).toEqual([
    false,
    false,
    true,
    true,
  ]);
  // Reported in the minute the planned catch falls in, as Flight 15's
  // ship is: said from the planned catch, as before.
  expect(said(saidFrom(BOOSTER_AS_PLANNED), [199.9, 200])).toEqual([
    false,
    true,
  ]);
  // Reported to the second, later than the plan: from that second.
  expect(
    said(
      saidFrom({
        ...BOOSTER_AS_PLANNED,
        reportedTime: { startMs: T_ZERO_MS + 245_000, precision: "second" },
      }),
      [244.9, 245],
    ),
  ).toEqual([false, true]);

  // Reported at a time after the end of the replay span, 300 s, which the
  // clock cannot pass: said at the end, and not before it.
  expect(
    said(
      saidFrom({
        kind: "not-as-planned",
        vehicleId: "ship",
        reportedBy: "launch-library-2",
        reportedTime: { startMs: T_ZERO_MS + 310_000, precision: "second" },
      }),
      [299, 299.9, 300],
    ),
  ).toEqual([false, false, true]);
  expect(
    said(
      saidFrom({
        ...BOOSTER_AS_PLANNED,
        reportedTime: { startMs: T_ZERO_MS + 360_000, precision: "minute" },
      }),
      [299, 300],
    ),
  ).toEqual([false, true]);
});

test("a time reported to the minute is never said with seconds, in the viewer's time or in UTC, and never on the mission clock", () => {
  const outcome = only(takenWith([BOOSTER_AS_PLANNED]).outcomes) as EndToSay;
  const { reportedTime } = outcome;
  if (reportedTime === undefined) throw new Error("no time");
  // The same minute, 59 seconds on: words that show no seconds are the
  // same for both, in any locale's way of writing a time.
  const later = { ...reportedTime, startMs: reportedTime.startMs + 59_000 };
  for (const locale of ["en-US", "en-GB", "de-DE", "fi-FI"]) {
    const formats = createFormatters(locale);
    expect(reportedTimeWords(formats, later), locale).toEqual(
      reportedTimeWords(formats, reportedTime),
    );
    expect(endWords(t, formats, { ...outcome, reportedTime: later })).toBe(
      endWords(t, formats, outcome),
    );
    // The one time with seconds in what the text view says is the plan's,
    // on the mission clock: the planned time of the catch, 200 s.
    expect(endWords(t, formats, outcome), locale).toContain(
      formats.missionClock(200).time,
    );
    // The announcement gives the report alone: no mission clock time.
    const announced = endAnnouncedWords(t, formats, outcome, "Booster");
    expect(
      endAnnouncedWords(
        t,
        formats,
        { ...outcome, reportedTime: later },
        "Booster",
      ),
    ).toBe(announced);
    expect(announced, locale).not.toContain("T+");
    // A viewer whose time zone is UTC is given the time once.
    const inUtc = {
      ...formats,
      localShortTime: formats.utcShortTime,
      localTime: formats.utcTime,
    };
    const { utc } = reportedTimeWords(formats, reportedTime);
    expect(endWords(t, inUtc, outcome).split(utc), locale).toHaveLength(2);

    // A time reported to the second keeps its seconds, in both.
    const toTheSecond = { ...reportedTime, precision: "second" } as const;
    const aSecondOn = { ...toTheSecond, startMs: reportedTime.startMs + 1000 };
    const [first, next] = [toTheSecond, aSecondOn].map((time) =>
      reportedTimeWords(formats, time),
    );
    expect(first?.local, locale).not.toBe(next?.local);
    expect(first?.utc, locale).not.toBe(next?.utc);
  }
});

test("an outcome is announced once each time it comes to be said: when the status file brings it, or when the running clock reaches it", () => {
  const outcomes = takenWith([BOOSTER_AS_PLANNED]).outcomes;
  const outcome = only(outcomes);
  const said = [{ kind: "outcome", outcome }];

  // A mission opened with its outcome already there announces nothing:
  // not at a moment after it, and not at one before it.
  const opened = outcomesSeenAtStart(undefined, outcomes);
  expect(outcomesToAnnounce(opened, outcomes, 250, false).changes).toEqual([]);
  const before = outcomesToAnnounce(opened, outcomes, 150, false);
  expect(before.changes).toEqual([]);
  // The running clock reaches the catch: once, and not again as it runs on.
  const reached = outcomesToAnnounce(before.seen, outcomes, 200.2, true);
  expect(reached.changes).toEqual(said);
  expect(outcomesToAnnounce(reached.seen, outcomes, 201, true).changes).toEqual(
    [],
  );
  // A jump past it announces nothing, as it announces no vehicle's change.
  expect(outcomesToAnnounce(before.seen, outcomes, 250, false).changes).toEqual(
    [],
  );
  // Back before it, and the clock runs past it again: announced again, as
  // an event the clock runs past again is, since the text view says it
  // again from that moment.
  const back = outcomesToAnnounce(reached.seen, outcomes, 150, false);
  expect(back.changes).toEqual([]);
  expect(outcomesToAnnounce(back.seen, outcomes, 200.1, true).changes).toEqual(
    said,
  );

  // The status file brings it while the moment on show is later than it,
  // live or held: once, and reading the file again announces nothing.
  const without = outcomesToAnnounce(
    outcomesSeenAtStart(undefined, []),
    [],
    250,
    true,
  );
  const brought = outcomesToAnnounce(without.seen, outcomes, 250, false);
  expect(brought.changes).toEqual(said);
  expect(
    outcomesToAnnounce(brought.seen, outcomes, 250.1, true).changes,
  ).toEqual([]);
  // So is a loss the status file brings while the moment on show is
  // already past it, which no vehicle's change will say.
  const lost = takenWith(
    [],
    [
      {
        vehicleId: "booster",
        missionClockSeconds: 200,
        reportedBy: "hand-correction",
      },
    ],
  ).outcomes;
  expect(outcomesToAnnounce(without.seen, lost, 250, false).changes).toEqual([
    { kind: "outcome", outcome: only(lost) },
  ]);
  // Brought while the moment on show is before it, it waits for the clock.
  const early = outcomesToAnnounce(without.seen, outcomes, 100, false);
  expect(early.changes).toEqual([]);
  expect(outcomesToAnnounce(early.seen, outcomes, 200, true).changes).toEqual(
    said,
  );
  // A mission that starts again as the outcome arrives, as when it becomes
  // Ended, is told what it carried before, and still announces the new one.
  expect(
    outcomesToAnnounce(
      outcomesSeenAtStart(new Set(), outcomes),
      outcomes,
      250,
      false,
    ).changes,
  ).toEqual(said);

  // Held while another announcement is fresh, it is held once.
  const held = announceWhenDue(
    { saidAtMs: 1000, held: [] },
    [...brought.changes, ...brought.changes],
    2000,
  );
  expect(held.say).toEqual([]);
  expect(held.next.held).toEqual(said);
  expect(announceWhenDue(NOTHING_HELD, brought.changes, 0).say).toEqual(said);
});

test("an outcome held back by the spacing is still announced after a jump that lands where it is said", () => {
  const outcome = only(takenWith([BOOSTER_AS_PLANNED]).outcomes);
  if (outcome.kind !== "as-planned") throw new Error("not as planned");
  const said: Change = { kind: "outcome", outcome };
  // Something was announced at 1 000 ms; the outcome arrives at 2 000 ms,
  // with the moment on show at 250 s, and is held back.
  const held = announceWhenDue({ saidAtMs: 1000, held: [] }, [said], 2000);
  expect(held.next.held).toEqual([said]);

  // The viewer jumps to the catch at 200 s, where it is still said: the
  // jump's line, then the outcome.
  const toCatch: Change = { kind: "arrived", events: [outcome.event] };
  const there = announceWhenDue(heldAfterJump(held.next, 200), [toCatch], 2500);
  expect(there.say).toEqual([toCatch, said]);
  expect(announcementLines(there.say).map(({ kind }) => kind)).toEqual([
    "arrived",
    "outcome",
  ]);
  // A jump to a moment before it lets it go: it is not said there.
  const toLiftoff: Change = {
    kind: "arrived",
    events: [{ ...outcome.event, name: "liftoff", missionClockSeconds: 0 }],
  };
  expect(
    announceWhenDue(heldAfterJump(held.next, 0), [toLiftoff], 2500).say,
  ).toEqual([toLiftoff]);
  expect(heldAfterJump(held.next, 150).held).toEqual([]);
});
