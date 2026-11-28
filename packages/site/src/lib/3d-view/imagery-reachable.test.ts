// The rules for when a set of imagery outside the site may be asked for.
import { describe, expect, test, vi } from "vitest";
import {
  BACK_OFF,
  createImageryReachable,
} from "#lib/3d-view/imagery-reachable.js";

const EARTH = "blue-marble-2004-08-500m";
const NIGHT = "black-marble-2016-500m";
const MOON = "moon-svs-4720-tiles";

function make(
  avifDecodes: Promise<boolean>,
  {
    webgl2 = true,
    data = true,
    dataSaver = false,
    now = undefined as (() => number) | undefined,
    random = undefined as (() => number) | undefined,
  } = {},
) {
  const root = data ? "https://data.example.org/imagery/" : undefined;
  return createImageryReachable({
    webgl2,
    avifDecodes,
    addresses: {
      [EARTH]: root && `${root}${EARTH}/`,
      [NIGHT]: root && `${root}${NIGHT}/`,
      [MOON]: root && `${root}${MOON}/`,
    },
    needWebgl2: [MOON],
    dataSaver,
    now,
    random,
  });
}

describe("createImageryReachable", () => {
  test("nothing is asked for until AVIF is known to decode, and then every set with an address is", async () => {
    let answer!: (decodes: boolean) => void;
    const reachable = make(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    let changes = 0;
    reachable.onChange(() => {
      changes += 1;
    });
    expect(reachable.reachable(EARTH)).toBe(false);
    expect(reachable.pending(EARTH)).toBe(true);
    answer(true);
    await Promise.resolve();
    expect(changes).toBe(1);
    expect([EARTH, NIGHT, MOON].map((set) => reachable.reachable(set))).toEqual(
      [true, true, true],
    );
    expect(reachable.pending(EARTH)).toBe(false);
  });

  test("without AVIF, an address, or WebGL 2 for a set that needs it, a set is never asked for", async () => {
    for (const avif of [Promise.resolve(false), Promise.reject(new Error())]) {
      const reachable = make(avif);
      await Promise.resolve();
      await Promise.resolve();
      expect(reachable.reachable(EARTH)).toBe(false);
      expect(reachable.pending(EARTH)).toBe(false);
    }
    const noHost = make(Promise.resolve(true), { data: false });
    // Ruled out before the AVIF test settles: not even pending.
    expect(noHost.pending(EARTH)).toBe(false);
    await Promise.resolve();
    expect(noHost.reachable(EARTH)).toBe(false);
    expect(noHost.reachable("a set it was not given")).toBe(false);
    const webgl1 = make(Promise.resolve(true), { webgl2: false });
    await Promise.resolve();
    expect(webgl1.reachable(MOON)).toBe(false);
    expect(webgl1.reachable(EARTH)).toBe(true);
  });

  test("a listener unsubscribed or thrown from during a change stops no other, and is not called after", async () => {
    const reachable = make(Promise.resolve(true));
    await Promise.resolve();
    const called: string[] = [];
    /** The second listener's unsubscribe, once it is subscribed. */
    const stops: (() => void)[] = [];
    reachable.onChange(() => {
      called.push("first");
      stops[0]?.();
      throw new Error("the first listener fails");
    });
    stops.push(
      reachable.onChange(() => {
        called.push("second");
      }),
    );
    reachable.onChange(() => {
      called.push("third");
    });
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    reachable.asked(EARTH)("404");
    await Promise.resolve();
    expect(called).toEqual(["first", "third"]);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  test("a 404 or a failed decode stops that set alone, once, for good", async () => {
    const reachable = make(Promise.resolve(true));
    await Promise.resolve();
    const changes: boolean[][] = [];
    const stop = reachable.onChange(() => {
      changes.push([reachable.reachable(EARTH), reachable.reachable(NIGHT)]);
    });
    reachable.asked(NIGHT)("404");
    reachable.asked(NIGHT)("decode");
    expect(changes).toEqual([[true, false]]);
    stop();
    reachable.asked(EARTH)("decode");
    expect(changes).toHaveLength(1);
    expect(reachable.reachable(EARTH)).toBe(false);
    expect(reachable.pending(EARTH)).toBe(false);
  });

  test("the data saver holds every set back while it is on, and changes nothing else", async () => {
    const reachable = make(Promise.resolve(true), { dataSaver: true });
    // Refused at once, not left waiting for the AVIF test.
    expect(reachable.pending(EARTH)).toBe(false);
    await Promise.resolve();
    expect([EARTH, NIGHT, MOON].map((set) => reachable.reachable(set))).toEqual(
      [false, false, false],
    );
    let changes = 0;
    reachable.onChange(() => {
      changes += 1;
    });
    reachable.setDataSaver(false);
    reachable.setDataSaver(false);
    expect(changes).toBe(1);
    expect(reachable.dataSaver).toBe(false);
    expect(reachable.reachable(EARTH)).toBe(true);
    // A set stopped for good stays stopped across the saver's changes.
    reachable.asked(NIGHT)("404");
    reachable.setDataSaver(true);
    reachable.setDataSaver(false);
    expect(reachable.reachable(NIGHT)).toBe(false);
    expect(reachable.reachable(EARTH)).toBe(true);
  });

  test("a set failing again and again is paused, then tried with one tile, each pause twice the last", async () => {
    let clock = 0;
    // The spread at its longest, then its shortest, then none.
    const draws = [0.999_999, 0, 0.5];
    let draw = 0;
    const reachable = make(Promise.resolve(true), {
      now: () => clock,
      random: () => draws[Math.min(draw++, draws.length - 1)] ?? 0.5,
    });
    await Promise.resolve();
    const failInARow = (count: number) => {
      for (let i = 0; i < count; i += 1) reachable.asked(EARTH)("failed");
    };
    // An arrival between failures starts the count again; a cancelled tile
    // counts for nothing.
    failInARow(BACK_OFF.failuresInARow - 1);
    reachable.asked(EARTH)("arrived");
    failInARow(BACK_OFF.failuresInARow - 1);
    reachable.asked(EARTH)("cancelled");
    expect(reachable.reachable(EARTH)).toBe(true);
    // Asked before the pause, answered during it: counted for nothing.
    const late = reachable.asked(EARTH);
    failInARow(1);
    expect(reachable.reachable(EARTH)).toBe(false);
    expect(reachable.pending(EARTH)).toBe(false);
    // The other sets go on.
    expect(reachable.reachable(NIGHT)).toBe(true);
    late("failed");

    // The first pause, 60 s made a fifth longer.
    clock += 71_999;
    expect(reachable.reachable(EARTH)).toBe(false);
    clock += 1;
    expect(reachable.reachable(EARTH)).toBe(true);
    // One tile is let through, and the set waits for it.
    const trial = reachable.asked(EARTH);
    expect(reachable.reachable(EARTH)).toBe(false);
    // Called off, it lets another through in its place.
    trial("cancelled");
    expect(reachable.reachable(EARTH)).toBe(true);
    reachable.asked(EARTH)("failed");

    // The second pause, 120 s made a fifth shorter, and the rest twice
    // the one before, to the longest.
    expect(reachable.reachable(EARTH)).toBe(false);
    clock += 96_000;
    expect(reachable.reachable(EARTH)).toBe(true);
    const pauses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      reachable.asked(EARTH)("failed");
      const start = clock;
      while (!reachable.reachable(EARTH)) clock += 1_000;
      pauses.push((clock - start) / 1_000);
    }
    expect(pauses).toEqual([240, 480, 960, 1_800, 1_800, 1_800]);
    // Spread at its longest, the longest pause is still the longest.
    draws.push(0.999_999, 0.5);
    draw = draws.length - 2;
    reachable.asked(EARTH)("failed");
    const capped = clock;
    while (!reachable.reachable(EARTH)) clock += 1_000;
    expect(clock - capped).toBe(BACK_OFF.longestPauseMs);

    // A tile that arrives ends it: the set goes on, and a later pause is
    // the first's length again.
    let changes = 0;
    reachable.onChange(() => {
      changes += 1;
    });
    reachable.asked(EARTH)("arrived");
    expect(changes).toBe(1);
    expect(reachable.reachable(EARTH)).toBe(true);
    reachable.asked(EARTH)("arrived");
    failInARow(BACK_OFF.failuresInARow);
    const start = clock;
    while (!reachable.reachable(EARTH)) clock += 1_000;
    expect(clock - start).toBe(BACK_OFF.firstPauseMs);
  });
});
