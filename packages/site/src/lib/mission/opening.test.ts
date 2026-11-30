// The view center a mission page starts with, and whether the place it is
// left at is worth keeping: the decisions ShownMission.svelte takes as it
// opens and as it is left, judged against the opening it worked out once.
import { describe, expect, test } from "vitest";
import {
  cameraGoesWithPlace,
  differsFromOpening,
  handOverOf,
  openingKept,
  startingCenter,
} from "#lib/mission/opening.js";
import type { HandedOver, Opening } from "#lib/mission/opening.js";
import type { PlaceLeft } from "#lib/mission/place-left.js";
import type { ViewCenter } from "#lib/mission/view-center.js";

const EARTH: ViewCenter = { kind: "earth" };
const L2: ViewCenter = { kind: "l2" };
const SHIP: ViewCenter = { kind: "vehicle", vehicleId: "ship" };
const ON_L2_LIVE: Opening = { center: L2, clock: { mode: "live" } };
const hasAll = () => true;

/** A place left live, at one second a second, with no camera. */
function leftLive(fields: Partial<PlaceLeft> = {}): PlaceLeft {
  return {
    missionId: "roman",
    leftAtMs: 0,
    speed: 1,
    centerVehicleId: undefined,
    camera: undefined,
    mode: "live",
    ...fields,
  } as PlaceLeft;
}

describe("the view center a page starts with", () => {
  test("a mission that starts again keeps the center on show; else a place left, else Earth for a camera moved before the mission arrived, else the opening center", () => {
    const handedOver: HandedOver = {
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      touched: true,
    };
    // Started again while on show with no place kept, as an untouched page
    // has none: the center stays, and the camera with it.
    expect(
      startingCenter({
        handedOver,
        restored: undefined,
        cameraTouched: false,
        opening: { ...ON_L2_LIVE, center: EARTH },
        has: hasAll,
      }),
    ).toEqual({ center: L2, cameraAsOpened: true });
    // A place left wins over the opening center.
    const restored = {
      moment: undefined,
      speed: 1,
      centerVehicleId: undefined,
      camera: undefined,
    } as const;
    expect(
      startingCenter({
        handedOver: undefined,
        restored,
        cameraTouched: false,
        opening: ON_L2_LIVE,
        has: hasAll,
      }).center,
    ).toEqual(EARTH);
    // The viewer moved the camera over the bare globe while the mission's
    // files loaded: it stays theirs.
    expect(
      startingCenter({
        handedOver: undefined,
        restored: undefined,
        cameraTouched: true,
        opening: ON_L2_LIVE,
        has: hasAll,
      }).center,
    ).toEqual(EARTH);
    expect(
      startingCenter({
        handedOver: undefined,
        restored: undefined,
        cameraTouched: false,
        opening: ON_L2_LIVE,
        has: hasAll,
      }),
    ).toEqual({ center: L2, cameraAsOpened: true });
    // A center the mission no longer has is Earth.
    expect(
      startingCenter({
        handedOver,
        restored: undefined,
        cameraTouched: false,
        opening: ON_L2_LIVE,
        has: (center) => center.kind === "earth",
      }).center,
    ).toEqual(EARTH);
  });
});

describe("whether the place a page is left at is worth keeping", () => {
  test("not where it shows only what the page opened with, judged by the opening worked out as it opened", () => {
    expect(
      differsFromOpening(leftLive({ centerPoint: "l2" }), ON_L2_LIVE),
    ).toBe(false);
    // Opened on a ship; the ship has landed since, so a new page would open
    // on Earth, but this one opened on the ship and was not touched.
    expect(
      differsFromOpening(leftLive({ centerVehicleId: "ship" }), {
        center: SHIP,
        clock: { mode: "live" },
      }),
    ).toBe(false);
    // An untouched link to a moment.
    const atMoment: Opening = {
      center: SHIP,
      clock: { mode: "paused", seconds: 600 },
    };
    expect(
      differsFromOpening(
        leftLive({ centerVehicleId: "ship", mode: "paused", seconds: 600 }),
        atMoment,
      ),
    ).toBe(false);
    // Anything the viewer changed is worth keeping: Earth where the page
    // opened on L2, another moment, a speed, a camera; and every place where
    // the present could not be read as the page opened.
    expect(differsFromOpening(leftLive(), ON_L2_LIVE)).toBe(true);
    expect(
      differsFromOpening(
        leftLive({ centerVehicleId: "ship", mode: "paused", seconds: 601 }),
        atMoment,
      ),
    ).toBe(true);
    expect(
      differsFromOpening(
        leftLive({ centerPoint: "l2", speed: 10 }),
        ON_L2_LIVE,
      ),
    ).toBe(true);
    expect(
      differsFromOpening(
        leftLive({
          centerPoint: "l2",
          camera: {
            kind: "l2",
            distanceM: 4e9,
            bearingRad: 2,
            elevationRad: 0.8,
          },
        }),
        ON_L2_LIVE,
      ),
    ).toBe(true);
    expect(
      differsFromOpening(leftLive({ centerPoint: "l2" }), {
        center: L2,
        clock: undefined,
      }),
    ).toBe(true);
  });

  test("a mission that starts again keeps how the page opened, so a pause the viewer made before is still worth keeping", () => {
    // Opened live on L2; the viewer paused at 300, which the address now
    // carries; then a change of the replay span started the mission again.
    const handedOver: HandedOver = {
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      touched: true,
    };
    const fromTheAddress: Opening = {
      center: L2,
      clock: { mode: "paused", seconds: 300 },
    };
    const pausedThere = leftLive({
      centerPoint: "l2",
      mode: "paused",
      seconds: 300,
    });
    expect(openingKept(handedOver, fromTheAddress)).toBe(ON_L2_LIVE);
    expect(
      differsFromOpening(pausedThere, openingKept(handedOver, fromTheAddress)),
    ).toBe(true);
    // A page newly on show keeps the opening it worked out.
    expect(openingKept(undefined, fromTheAddress)).toBe(fromTheAddress);
  });

  test("a clock that paused by itself at the end of its coverage is no viewer input: the page that takes over keeps no place", () => {
    // Live on L2, untouched; the coverage ran out, so the clock paused at
    // its end by itself, which differs from the live opening; then the
    // mission became Ended and started again.
    const handed = handOverOf({
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      viewerInput: false,
      cameraMovedByHand: false,
    });
    expect(handed.touched).toBe(false);
    const endedOpens: Opening = {
      center: EARTH,
      clock: { mode: "paused", seconds: -15 },
    };
    const kept = openingKept(handed, endedOpens);
    expect(
      differsFromOpening(
        leftLive({ centerPoint: "l2", mode: "paused", seconds: -15 }),
        kept,
      ),
    ).toBe(false);
    // A pause the viewer gave, or a camera moved by hand, is input.
    const paused = handOverOf({
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      viewerInput: true,
      cameraMovedByHand: false,
    });
    expect(openingKept(paused, endedOpens)).toBe(ON_L2_LIVE);
    expect(
      handOverOf({
        missionId: "roman",
        center: L2,
        opening: ON_L2_LIVE,
        cameraAsOpened: true,
        viewerInput: false,
        cameraMovedByHand: true,
      }),
    ).toMatchObject({ touched: true, cameraAsOpened: false });
  });

  test("two restarts in a row keep the viewer's pause", () => {
    // Opened live on L2; the viewer paused at T+50; the mission started
    // again twice, with no input to the copy in between.
    const first = handOverOf({
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      viewerInput: true,
      cameraMovedByHand: false,
    });
    const atThePause: Opening = {
      center: L2,
      clock: { mode: "paused", seconds: 50 },
    };
    const second = handOverOf({
      missionId: "roman",
      center: L2,
      opening: openingKept(first, atThePause),
      cameraAsOpened: first.cameraAsOpened,
      handedOver: first,
      viewerInput: false,
      cameraMovedByHand: false,
    });
    expect(second.touched).toBe(true);
    const kept = openingKept(second, atThePause);
    expect(kept).toBe(ON_L2_LIVE);
    expect(
      differsFromOpening(
        leftLive({ centerPoint: "l2", mode: "paused", seconds: 50 }),
        kept,
      ),
    ).toBe(true);
  });

  test("an untouched page that the mission started again, live to Ended, keeps no place", () => {
    // Opened live on L2 and left alone; the mission became Ended, which
    // started it again paused 15 s before T-zero, with L2 kept.
    const untouched: HandedOver = {
      missionId: "roman",
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      touched: false,
    };
    const endedOpens: Opening = {
      center: EARTH,
      clock: { mode: "paused", seconds: -15 },
    };
    const kept = openingKept(untouched, endedOpens);
    expect(kept).toEqual({
      center: L2,
      clock: { mode: "paused", seconds: -15 },
    });
    expect(
      differsFromOpening(
        leftLive({ centerPoint: "l2", mode: "paused", seconds: -15 }),
        kept,
      ),
    ).toBe(false);
  });

  test("the camera goes with the place once the viewer has moved it, before it comes to rest, or chosen a center", () => {
    const asOpened = {
      center: L2,
      opening: ON_L2_LIVE,
      cameraAsOpened: true,
      movedByHand: false,
    };
    expect(cameraGoesWithPlace(asOpened)).toBe(false);
    expect(cameraGoesWithPlace({ ...asOpened, movedByHand: true })).toBe(true);
    expect(cameraGoesWithPlace({ ...asOpened, cameraAsOpened: false })).toBe(
      true,
    );
    expect(cameraGoesWithPlace({ ...asOpened, center: EARTH })).toBe(true);
  });
});
