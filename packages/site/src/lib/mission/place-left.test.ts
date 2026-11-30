import { describe, expect, test } from "vitest";
import {
  CLOCK_STEP_ALLOWED_MS,
  differsFromFreshOpen,
  PLACE_LASTS_MS,
  PLACES_KEY,
  placesText,
  placeStoreIn,
  readPlaces,
  whatToRestore,
} from "#lib/mission/place-left.js";
import type { PlaceLeft, PlaceStorage } from "#lib/mission/place-left.js";
import type { CameraView } from "#lib/mission/view-center.js";

const NOW_MS = Date.UTC(2026, 10, 16, 12, 0, 0);
const MINUTE_MS = 60_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The camera about a ship, and over Earth, as a viewer may leave it. */
const BESIDE_SHIP: CameraView = {
  kind: "vehicle",
  distanceM: 480_000,
  bearingRad: radians(-25.5),
  elevationRad: radians(12),
};
const OVER_EARTH: CameraView = {
  kind: "earth",
  longitudeRad: radians(-97.2),
  latitudeRad: radians(26),
  heightM: 2_500_000,
  headingRad: radians(10),
  pitchRad: radians(-60),
  rollRad: 0,
};

/** A place left paused at a moment, a number of minutes before now. */
function paused(
  missionId: string,
  seconds: number,
  minutesAgo = 0,
): PlaceLeft & { mode: "paused" } {
  return {
    missionId,
    leftAtMs: NOW_MS - minutesAgo * MINUTE_MS,
    mode: "paused",
    seconds,
    speed: 1,
    centerVehicleId: undefined,
    camera: undefined,
  };
}

/** A storage that holds its items in a map, as a browser's does. */
function storageOf(items = new Map<string, string>()) {
  const storage: PlaceStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
  return { items, store: placeStoreIn(() => storage) };
}

describe("keeping a place", () => {
  test("a place kept is read back as it was, and the storage holds that one item", () => {
    const { items, store } = storageOf();
    const place: PlaceLeft = {
      missionId: "starship-flight-15",
      leftAtMs: NOW_MS,
      mode: "running",
      seconds: -12,
      speed: 10,
      centerVehicleId: "ship",
      camera: BESIDE_SHIP,
    };
    store.keep(place);
    expect(store.placeFor("starship-flight-15", NOW_MS)).toEqual(place);
    // The camera over Earth as well, and to a ten-thousandth of a degree.
    store.keep({
      ...place,
      centerVehicleId: undefined,
      camera: { ...OVER_EARTH, headingRad: radians(10.00004) },
    });
    expect(store.placeFor("starship-flight-15", NOW_MS)?.camera).toEqual(
      OVER_EARTH,
    );
    expect(store.placeFor("sl-10-42", NOW_MS)).toBeUndefined();
    expect([...items.keys()]).toEqual([PLACES_KEY]);
    // Left live, a place holds no moment.
    store.keep({ ...place, mode: "live" });
    expect(items.get(PLACES_KEY)).not.toContain("seconds");
    store.forget("starship-flight-15", NOW_MS);
    expect(items.size).toBe(0);
  });

  test("a place lasts 24 hours from when the mission was last left, and is then removed", () => {
    const { items, store } = storageOf();
    store.keep(paused("starship-flight-15", 395));
    expect(
      store.placeFor("starship-flight-15", NOW_MS + PLACE_LASTS_MS),
    ).toBeDefined();
    expect(
      store.placeFor("starship-flight-15", NOW_MS + PLACE_LASTS_MS + 1),
    ).toBeUndefined();
    expect(items.size).toBe(0);
    // One dated later than the present, as after a device's clock is set
    // back, is not trusted either, beyond a step of a few seconds.
    store.keep(paused("starship-flight-15", 395));
    expect(
      store.placeFor("starship-flight-15", NOW_MS - CLOCK_STEP_ALLOWED_MS),
    ).toBeDefined();
    expect(
      store.placeFor("starship-flight-15", NOW_MS - CLOCK_STEP_ALLOWED_MS - 1),
    ).toBeUndefined();
  });

  test("the three missions most recently left are kept, and leaving one again makes it the most recent", () => {
    const { items, store } = storageOf();
    store.keep(paused("mission-a", 1, 30));
    store.keep(paused("mission-b", 2, 20));
    store.keep(paused("mission-c", 3, 10));
    store.keep(paused("mission-a", 4, 5));
    store.keep(paused("mission-d", 5));
    const kept = readPlaces(items.get(PLACES_KEY), NOW_MS);
    expect(kept.map(({ missionId }) => missionId)).toEqual([
      "mission-d",
      "mission-a",
      "mission-c",
    ]);
    expect(store.placeFor("mission-a", NOW_MS)).toMatchObject({ seconds: 4 });
    expect(store.placeFor("mission-b", NOW_MS)).toBeUndefined();
  });
});

describe("what is taken up", () => {
  const leftPaused: PlaceLeft = {
    ...paused("starship-flight-15", 395),
    speed: 10,
    centerVehicleId: "ship",
    camera: BESIDE_SHIP,
  };

  test("a moment in the address wins: nothing kept is taken up, but for the page's own paused address", () => {
    expect(whatToRestore(leftPaused, 139)).toBeUndefined();
    expect(
      whatToRestore({ ...leftPaused, mode: "running" }, 395),
    ).toBeUndefined();
    expect(whatToRestore({ ...leftPaused, mode: "live" }, 395)).toBeUndefined();
    // The same second, left paused: a reload, which keeps the address's
    // moment and takes up the speed, the view center and the camera.
    expect(whatToRestore(leftPaused, 395)).toEqual({
      moment: undefined,
      speed: 10,
      centerVehicleId: "ship",
      camera: BESIDE_SHIP,
    });
  });

  test("left live it opens live; left at a chosen moment it opens there, running or paused as it was", () => {
    expect(whatToRestore({ ...leftPaused, mode: "live" }, undefined)).toEqual({
      moment: undefined,
      speed: 10,
      centerVehicleId: "ship",
      camera: BESIDE_SHIP,
    });
    expect(whatToRestore(leftPaused, undefined)?.moment).toEqual({
      seconds: 395,
      running: false,
    });
    expect(
      whatToRestore({ ...leftPaused, mode: "running" }, undefined)?.moment,
    ).toEqual({ seconds: 395, running: true });
    expect(whatToRestore(undefined, undefined)).toBeUndefined();
  });

  test("a mission left as a newly opened page shows it has no place to keep", () => {
    const earth = { kind: "earth" } as const;
    const live = { canGoLive: true, opensAtSeconds: -15, center: earth };
    const ended = { canGoLive: false, opensAtSeconds: -15, center: earth };
    const atOpening = paused("starship-flight-15", -15);
    expect(differsFromFreshOpen({ ...atOpening, mode: "live" }, live)).toBe(
      false,
    );
    expect(differsFromFreshOpen(atOpening, live)).toBe(true);
    expect(differsFromFreshOpen(atOpening, ended)).toBe(false);
    expect(differsFromFreshOpen({ ...atOpening, seconds: 395 }, ended)).toBe(
      true,
    );
    // A replay left paused at the start of its span is somewhere to come back to.
    expect(differsFromFreshOpen({ ...atOpening, seconds: -3000 }, ended)).toBe(
      true,
    );
    expect(differsFromFreshOpen({ ...atOpening, mode: "running" }, ended)).toBe(
      true,
    );
    expect(differsFromFreshOpen({ ...atOpening, speed: 10 }, ended)).toBe(true);
    expect(
      differsFromFreshOpen({ ...atOpening, centerVehicleId: "ship" }, ended),
    ).toBe(true);
    // A camera moved over Earth, with nothing else changed.
    expect(
      differsFromFreshOpen({ ...atOpening, camera: OVER_EARTH }, ended),
    ).toBe(true);
    // Where a new page would open on a vehicle or on L2, the whole Earth is
    // somewhere to come back to, and that center without a camera is not.
    const onShip = { kind: "vehicle", vehicleId: "ship" } as const;
    expect(
      differsFromFreshOpen(
        { ...atOpening, mode: "live" },
        { ...live, center: onShip },
      ),
    ).toBe(true);
    expect(
      differsFromFreshOpen(
        { ...atOpening, mode: "live", centerVehicleId: "ship" },
        { ...live, center: onShip },
      ),
    ).toBe(false);
    expect(
      differsFromFreshOpen(
        { ...atOpening, mode: "live", centerPoint: "l2" },
        { ...live, center: { kind: "l2" } },
      ),
    ).toBe(false);
  });
});

describe("what cannot be relied on", () => {
  test("a stored value that is malformed is ignored, whole or place by place, and tidied away", () => {
    const good = {
      mission: "starship-flight-15",
      leftAt: NOW_MS,
      mode: "paused",
      seconds: 395,
      speed: 10,
    };
    const stored = (places: unknown) => JSON.stringify({ version: 1, places });
    for (const text of [
      null,
      "",
      "not JSON",
      "[]",
      '"text"',
      JSON.stringify({ version: 2, places: [good] }),
      stored({ 0: good }),
    ]) {
      expect(readPlaces(text, NOW_MS)).toEqual([]);
    }
    for (const bad of [
      null,
      "starship-flight-15",
      { ...good, mission: "../etc" },
      { ...good, mission: 15 },
      { ...good, leftAt: "today" },
      { ...good, leftAt: null },
      { ...good, mode: "rewinding" },
      { ...good, seconds: "395" },
      { ...good, seconds: Number.MAX_VALUE },
      { ...good, seconds: 0.5 },
      { ...good, seconds: undefined },
      { ...good, speed: 7 },
      { ...good, center: 3 },
      { ...good, center: "x".repeat(201) },
    ]) {
      expect(readPlaces(stored([bad]), NOW_MS)).toEqual([]);
      // A good place beside a bad one is still read.
      expect(readPlaces(stored([bad, good]), NOW_MS)).toHaveLength(1);
    }
    // A place written before the camera was kept has none, and the rest of
    // it is read as it was; so is one whose camera is not as this version
    // writes it.
    const read = {
      missionId: "starship-flight-15",
      leftAtMs: NOW_MS,
      mode: "paused",
      seconds: 395,
      speed: 10,
      centerVehicleId: undefined,
      camera: undefined,
    };
    for (const camera of [
      undefined,
      "near",
      // A number that was not finite, as JSON writes it.
      { distance: null, bearing: 0, elevation: 10 },
      // A vehicle's camera with Earth as the center.
      { distance: 1000, bearing: 0, elevation: 10 },
      // One field short, as a later version might write it.
      { longitude: 0, latitude: 0, height: 1e6, heading: 0, pitch: 0 },
    ]) {
      expect(readPlaces(stored([{ ...good, camera }]), NOW_MS)).toEqual([read]);
    }
    for (const camera of [
      { distance: 0, bearing: 0, elevation: 10 },
      { distance: 1000, bearing: 0, elevation: 91 },
    ]) {
      expect(
        readPlaces(stored([{ ...good, center: "ship", camera }]), NOW_MS),
      ).toEqual([{ ...read, centerVehicleId: "ship" }]);
    }
    // And a camera that is not finite is not written.
    expect(
      placesText([
        {
          ...paused("starship-flight-15", 395),
          camera: { ...OVER_EARTH, heightM: Number.NaN },
        },
      ]),
    ).not.toContain("camera");
    // More than three, or one mission twice: the first three, each once.
    const many = ["a", "a", "b", "c", "d"].map((mission) => ({
      ...good,
      mission,
    }));
    expect(
      readPlaces(stored(many), NOW_MS).map(({ missionId }) => missionId),
    ).toEqual(["a", "b", "c"]);

    const { items, store } = storageOf(new Map([[PLACES_KEY, "not JSON"]]));
    expect(store.placeFor("starship-flight-15", NOW_MS)).toBeUndefined();
    expect(items.size).toBe(0);
  });

  test("a browser that refuses storage, or has no room, keeps nothing and breaks nothing", () => {
    const refused = (): never => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    const blocked = placeStoreIn(refused);
    blocked.keep(paused("starship-flight-15", 395));
    blocked.forget("starship-flight-15", NOW_MS);
    expect(blocked.placeFor("starship-flight-15", NOW_MS)).toBeUndefined();

    // With room for one place, the one just left is kept alone; with room
    // for none, a place written before the latest change is removed, not
    // restored.
    const { items, store } = storageOf();
    store.keep(paused("mission-a", 1, 5));
    let room = placesText([paused("mission-b", 2)])?.length ?? 0;
    const full = placeStoreIn(() => ({
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => {
        if (value.length > room) {
          throw new DOMException("No room.", "QuotaExceededError");
        }
        items.set(key, value);
      },
      removeItem: (key) => items.delete(key),
    }));
    full.keep(paused("mission-b", 2));
    expect(
      readPlaces(items.get(PLACES_KEY), NOW_MS).map(
        ({ missionId }) => missionId,
      ),
    ).toEqual(["mission-b"]);
    room = 0;
    full.keep(paused("mission-b", 395));
    expect(full.placeFor("mission-b", NOW_MS)).toBeUndefined();
  });
});

test("a place left with the L2 point as the view center comes back with it and its camera, and an earlier reader takes it as Earth", () => {
  const atL2: PlaceLeft = {
    ...paused("roman", 6_912_000),
    centerPoint: "l2",
    camera: {
      kind: "l2",
      distanceM: 6_250_000_000,
      bearingRad: radians(140),
      elevationRad: radians(35),
    },
  };
  const text = placesText([atL2]);
  expect(text).toContain('"centerPoint":"sun-earth-l2"');
  expect(text).not.toContain('"center"');
  expect(readPlaces(text, NOW_MS)).toEqual([atL2]);
  // Its camera with no center point is not Earth's, and is let go.
  const withoutPoint = (text ?? "").replace(
    '"centerPoint":"sun-earth-l2",',
    "",
  );
  expect(readPlaces(withoutPoint, NOW_MS)).toEqual([
    { ...paused("roman", 6_912_000) },
  ]);
});
