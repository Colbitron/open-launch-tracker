// The dimensions the vehicle models are made from, each with where it comes
// from. vehicle-model-files.ts, at the package's root, shapes the models
// from them, and vehicle-model-catalog.ts reads each vehicle's length and
// width for drawing, so the model's file and the code that places it cannot
// disagree. Plain numbers and words: no CesiumJS, no browser, no Node.
//
// Two kinds of figure, kept apart:
//
// - `sourced`: read on a public page, with the page, the day it was read
//   and its words. These are what make a model the vehicle's: its length,
//   its width, how many engines, fins and flaps it has.
// - `judgedByEye`: placeholders, sourced nowhere. No public page read for
//   this gives how long the ship's nose is, how large a grid fin, a flap or
//   a nozzle is or exactly where it sits, or how far round the heat shield
//   reaches. They are chosen so that the model reads as the vehicle at the
//   size the site draws it, and they can be wrong by meters. A model is a
//   simple shape, not a drawing of the vehicle.
//
// One figure of Falcon 9's is neither: how far its second stage reaches
// down into the booster's interstage, worked out from four sourced ones
// (`FALCON_9_STAGE_IN_INTERSTAGE_M`, below).
//
// Nothing here was traced or taken from an operator's drawing, model or
// image. The models carry no logo, lettering or marking
// (docs/spec/site.md, "Names and marks").

/** A figure read on a public page. */
export interface Sourced<Value> {
  readonly value: Value;
  /** The page's address. */
  readonly source: string;
  /** The day the page was read. */
  readonly read: string;
  /** What the page says, in its words. */
  readonly says: string;
}

const STARSHIP_PAGE = "https://en.wikipedia.org/wiki/SpaceX_Starship";
const STARSHIP_READ = "2026-11-16";
const fromStarshipPage = <Value>(
  value: Value,
  says: string,
): Sourced<Value> => ({
  value,
  source: STARSHIP_PAGE,
  read: STARSHIP_READ,
  says,
});

/**
 * Which Starship these are: Block 3, also called V3. The page says of the
 * twelfth flight, "It was the first flight of the Starship V3 (Block 3)
 * vehicles and Raptor 3 engines", and that "Flight 15 lifted off on the
 * November 13, 2026, with Booster 22 and Ship 42". That Booster 22 and
 * Ship 42 are Block 3 is this project's reading of those two sentences;
 * the page does not say it of them by name.
 */
export const STARSHIP_BLOCK = "Block 3";

/** Both vehicles are this wide. */
const DIAMETER_M = fromStarshipPage(
  9,
  'The infobox gives the rocket\'s diameter as 9 m, and the text "a diameter of 9 m".',
);

/** Super Heavy, the booster, Block 3. */
export const SUPER_HEAVY = {
  sourced: {
    lengthM: fromStarshipPage(
      72.3,
      'The table of versions, row "Booster height (m)": 71 for Blocks 1 and 2, 72.3 for Block 3, 81 for Block 4.',
    ),
    diameterM: DIAMETER_M,
    engines: fromStarshipPage(
      33,
      '"all 33 engines of Super Heavy ignite, and the rocket lifts off"',
    ),
    gridFins: fromStarshipPage(
      3,
      '"Block 3 boosters have an integrated vented interstage/forward dome, three grid fins instead of the prior four, and use the grid fins as tower catch points"',
    ),
  },
  judgedByEye: {
    /** The engines hang below a plate this far up from the nozzles' rims. */
    enginePlateM: 1,
    /** The vented interstage is the top this much of the length. */
    interstageM: 2.1,
    /** The nozzles: three, ten and twenty, in rings of these radii. */
    nozzleRings: [
      { count: 3, radiusM: 0.95, turnedDeg: 0 },
      { count: 10, radiusM: 2.55, turnedDeg: 0 },
      { count: 20, radiusM: 3.85, turnedDeg: 9 },
    ],
    nozzleExitRadiusM: 0.62,
    nozzleLengthM: 1.4,
    /**
     * The grid fins, as flat slabs: how far up the booster, how far out
     * from its side, how wide and how thick. Two are opposite each other
     * and the third is between them, which is a guess from the page's "use
     * the grid fins as tower catch points": two arms, two fins.
     */
    gridFin: {
      fromBaseM: 63.5,
      reachM: 5.2,
      widthM: 6.4,
      thickM: 0.7,
      atDeg: [90, 180, 270],
    },
  },
} as const;

/** The ship, Block 3. */
export const STARSHIP = {
  sourced: {
    lengthM: fromStarshipPage(
      52.1,
      'The table of versions, row "Ship height (m)": 50.3 for Block 1, 52.1 for Blocks 2 and 3, 61 for Block 4. The same table gives the total height for Block 3 as 124.4, which is 72.3 and 52.1.',
    ),
    diameterM: DIAMETER_M,
    seaLevelEngines: fromStarshipPage(
      3,
      'The table of versions, row "Ship sea-level engines": 3 for every block.',
    ),
    vacuumEngines: fromStarshipPage(
      3,
      'The table of versions, row "Ship vacuum engines": 3 for Blocks 1 to 3, 6 for Block 4.',
    ),
    flaps: fromStarshipPage(
      4,
      '"controlling its fall using four flaps at the front and aft of the spacecraft"',
    ),
  },
  judgedByEye: {
    /** The nose begins this far up: a tangent ogive from there to the tip. */
    noseFromM: 35.5,
    /** The ogive is cut this short of its point, for a slightly blunt tip. */
    noseCutM: 0.6,
    /** How far round from the middle of the windward side the heat shield reaches, each way. */
    shieldReachDeg: 97.5,
    /** The engines sit inside the skirt, under a plate this far up. */
    enginePlateM: 1.9,
    nozzleRimM: 0.2,
    nozzleLengthM: 1.7,
    seaLevelNozzle: { ringRadiusM: 1, exitRadiusM: 0.62 },
    vacuumNozzle: { ringRadiusM: 2.95, exitRadiusM: 1.2 },
    /**
     * The flaps, as thin slabs in the plane across the windward side: from
     * and to along the ship at the root, how far out, from and to at the
     * tip, how thick, and how far to leeward of the ship's middle.
     */
    aftFlap: {
      rootFromM: 1.2,
      rootToM: 11,
      spanM: 4,
      tipFromM: 1.2,
      tipToM: 8.6,
      thickM: 0.45,
      leewardM: 1,
    },
    forwardFlap: {
      rootFromM: 39,
      rootToM: 45,
      spanM: 3,
      tipFromM: 39.6,
      tipToM: 43.6,
      thickM: 0.45,
      leewardM: 1.4,
    },
  },
} as const;

const FALCON_9_PAGE = "https://en.wikipedia.org/wiki/Falcon_9";
const FALCON_9_READ = "2026-11-16";
const fromFalcon9Page = <Value>(
  value: Value,
  says: string,
): Sourced<Value> => ({
  value,
  source: FALCON_9_PAGE,
  read: FALCON_9_READ,
  says,
});
/**
 * SpaceX's "Falcon User's Guide", the version of March 2025 (its change
 * log's latest entry, "Version 8, March 2025"), saved once on 2026-11-14
 * and read from the saved copy; nothing here fetched it.
 */
const FALCON_GUIDE =
  "https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf";
const FALCON_GUIDE_READ = "2026-11-14";
const fromFalconGuide = <Value>(
  value: Value,
  says: string,
): Sourced<Value> => ({
  value,
  source: FALCON_GUIDE,
  read: FALCON_GUIDE_READ,
  says,
});

/** Both Falcon 9 stages are this wide. */
const FALCON_9_DIAMETER_M = fromFalconGuide(
  3.66,
  'Section 2, the table of the stages\' characteristics, row "Diameter": "3.66 m (12 ft)" for the first stage and for the second. Wikipedia\'s "Falcon 9" rounds it to 3.7 m.',
);

/**
 * The whole rocket, from the rims of the booster's nozzles to the tip of
 * the fairing.
 */
export const FALCON_9_HEIGHT_M = fromFalconGuide(
  70,
  'Section 2, the table of the stages\' characteristics, row "Height": "70 m (229.6 ft) including both stages, interstage, and standard fairing".',
);

/** The Falcon 9 booster: its first stage, with its interstage. */
export const FALCON_9_BOOSTER = {
  sourced: {
    lengthM: fromFalcon9Page(
      47.7,
      'Section "Specifications", the first stage\'s table, row "Height (with interstage)": "47.7 m / 156.5 ft".',
    ),
    /** Where the stage ends and the interstage begins. */
    stageLengthM: fromFalcon9Page(
      41.2,
      'Section "Specifications", the first stage\'s table, row "Height": "41.2 m / 135.2 ft".',
    ),
    diameterM: FALCON_9_DIAMETER_M,
    engines: fromFalconGuide(
      9,
      '"Nine SpaceX M1D engines power the Falcon 9 first stage", and "The first stage M1D engines are configured in a circular pattern, with eight engines surrounding a center engine."',
    ),
    gridFins: fromFalconGuide(
      4,
      '"Four grid fins near the top of the first stage along with four deployable legs at the base are nominally flown to support recovery operations."',
    ),
    landingLegs: fromFalconGuide(
      4,
      '"Four grid fins near the top of the first stage along with four deployable legs at the base are nominally flown to support recovery operations."',
    ),
  },
  judgedByEye: {
    /** The engines hang below a plate this far up from the nozzles' rims. */
    enginePlateM: 1.2,
    /** The nozzles: one in the middle and eight round it, at this radius. */
    nozzleRingRadiusM: 1.25,
    nozzleExitRadiusM: 0.46,
    nozzleLengthM: 1.2,
    /**
     * The grid fins, opened, as flat slabs across the booster: how far up,
     * how far out from its side, how wide and how thick, and where round
     * it. They are drawn open at every moment, though a booster climbs
     * with them folded, since folded they lie flat on its side and could
     * not be seen at the size it is drawn.
     */
    gridFin: {
      fromBaseM: 46.3,
      reachM: 1.5,
      widthM: 1.3,
      thickM: 0.35,
      atDeg: [45, 135, 225, 315],
    },
    /**
     * The landing legs, folded against the booster's side, as it climbs
     * with them: from and to along it, how far they stand off it and how
     * wide each is. They are drawn folded at every moment, a landing
     * included: unfolded, a leg's span is a judgment of its own.
     */
    landingLeg: {
      fromM: 1.5,
      toM: 10.5,
      standsOffM: 0.3,
      widthM: 0.9,
      atDeg: [45, 135, 225, 315],
    },
  },
} as const;

/** The Falcon 9 second stage, and its payload fairing. */
export const FALCON_9_SECOND_STAGE = {
  sourced: {
    lengthM: fromFalcon9Page(
      13.8,
      'Section "Specifications", the second stage\'s table, row "Height": "13.8 m / 45.3 ft".',
    ),
    diameterM: FALCON_9_DIAMETER_M,
    engines: fromFalconGuide(
      1,
      '"A single Merlin Vacuum (MVac) engine powers the second stage, using a fixed 165:1 expansion nozzle."',
    ),
    fairingLengthM: fromFalconGuide(
      13.2,
      '"The standard SpaceX Falcon fairing is 5.2 m (17.2 ft) in outer diameter and 13.2 m (43.5 ft) high overall." Wikipedia\'s "Falcon 9" gives "13 m long, 5.2 m in diameter".',
    ),
    fairingDiameterM: fromFalconGuide(
      5.2,
      '"The standard SpaceX Falcon fairing is 5.2 m (17.2 ft) in outer diameter and 13.2 m (43.5 ft) high overall."',
    ),
  },
  judgedByEye: {
    /** The vacuum engine's nozzle, from its rim at the stage's base. */
    nozzleExitRadiusM: 1.5,
    nozzleLengthM: 3.6,
    /** The engine above the nozzle, up to the tank, as a plain cylinder. */
    engineRadiusM: 0.6,
    /**
     * The fairing: a short cone out from the stage's width to its own,
     * a cylinder, and a tangent ogive to a blunt tip, cut this short of
     * its point.
     */
    fairingFlareM: 0.8,
    fairingCylinderM: 5.6,
    fairingNoseCutM: 0.5,
  },
} as const;

/**
 * How far the second stage reaches down into the booster's interstage,
 * the nozzle and engine below its tank: 4.7 m. Worked out, not read: the
 * booster with its interstage, the stage and the fairing, laid end to end,
 * are 47.7 + 13.8 + 13.2 = 74.7 m, and the guide gives the whole as 70 m,
 * so 4.7 m of them overlap. The guide says where: "The first and second
 * stages are mated by mechanical latches at three points between the top
 * of the interstage and the base of the second stage fuel tank", so the
 * stage's tank sits on the interstage and what is below it, its engine,
 * is inside. That the fairing sits on the stage's top, with no overlap of
 * its own, is the project's reading.
 */
export const FALCON_9_STAGE_IN_INTERSTAGE_M =
  FALCON_9_BOOSTER.sourced.lengthM.value +
  FALCON_9_SECOND_STAGE.sourced.lengthM.value +
  FALCON_9_SECOND_STAGE.sourced.fairingLengthM.value -
  FALCON_9_HEIGHT_M.value;

const FALCON_HEAVY_PAGE = "https://en.wikipedia.org/wiki/Falcon_Heavy";
const FALCON_HEAVY_READ = "2026-11-16";
const fromFalconHeavyPage = <Value>(
  value: Value,
  says: string,
): Sourced<Value> => ({
  value,
  source: FALCON_HEAVY_PAGE,
  read: FALCON_HEAVY_READ,
  says,
});

/**
 * Falcon Heavy: three Falcon 9 first stages side by side, the center core
 * and two side boosters, and Falcon 9's second stage and fairing on the
 * center core. Each core is drawn from FALCON_9_BOOSTER's figures, as the
 * guide says it is a Falcon 9 first stage; the Falcon Heavy page's own
 * table gives the "First stage core unit" a height of 42.6 m, from a
 * magazine, where the Falcon 9 page gives 41.2 m, and the Falcon 9 figure
 * is kept so that one shape serves both rockets.
 */
export const FALCON_HEAVY = {
  sourced: {
    /** The whole rocket at launch, from the center core's nozzles to the fairing's tip. */
    heightM: fromFalconHeavyPage(
      70,
      'The infobox, "height": 229.6 ft (70.0 m), citing SpaceX\'s page "Falcon Heavy".',
    ),
    /** Across the three cores. */
    widthM: fromFalconHeavyPage(
      12.2,
      'The infobox, "width": 12.2 m, with no source of its own on the page; "diameter": 3.7 m "(each booster)".',
    ),
    cores: fromFalconGuide(
      3,
      '"The first stage comprises three Falcon 9 first stages: a center core and two side boosters; each booster and the core has nine Merlin 1D (M1D) engines."',
    ),
    /** Where the side boosters are: either side of the plane the rocket flies in. */
    sideBoostersAcross: fromFalconGuide(
      "either side of the flight plane",
      '"The figure below shows the nomenclature for the center core and side boosters (center, plus y-axis, and minus y-axis.) Structurally, the plus y-axis and minus y-axis boosters are identical. [...] The z-axis points to zenith when the vehicle is horizontal." So the side boosters lie along y, square to z, which points up when the rocket flies level: across the upright plane it flies in. That reading is the project\'s.',
    ),
  },
  judgedByEye: {
    /**
     * A side booster's nose cone, in place of the interstage: a tangent
     * ogive this long on the stage's top, cut this short of its point, so
     * that its tip is level with the top of the center core's interstage.
     */
    sideBoosterNoseConeM: 6.5,
    sideBoosterNoseCutM: 0.4,
    /** A side booster's grid fins, just below its nose cone. */
    sideBoosterGridFinFromBaseM: 39.6,
  },
} as const;

/**
 * How far a side booster's middle is from the center core's, across: half
 * the width less half a core's, (12.2 - 3.66) / 2 = 4.27 m. Worked out
 * from the two sourced figures, so the gap between the cores is 0.61 m.
 */
export const FALCON_HEAVY_SIDE_BOOSTER_OFFSET_M =
  (FALCON_HEAVY.sourced.widthM.value -
    FALCON_9_BOOSTER.sourced.diameterM.value) /
  2;

const DRAGON_PAGE = "https://en.wikipedia.org/wiki/SpaceX_Dragon_2";
const DRAGON_READ = "2026-11-16";
const fromDragonPage = <Value>(value: Value, says: string): Sourced<Value> => ({
  value,
  source: DRAGON_PAGE,
  read: DRAGON_READ,
  says,
});

/**
 * Dragon 2, Crew and Cargo alike: the capsule on its trunk. The two are
 * one model; at the size the site draws them they look the same (the
 * crew capsule's escape thrusters and windows are not drawn).
 */
export const DRAGON = {
  sourced: {
    lengthM: fromDragonPage(
      8.1,
      'The infobox, "height": "26.7 ft (8.1 m) capsule with trunk", citing SpaceX\'s page on Dragon.',
    ),
    capsuleLengthM: fromDragonPage(
      4.5,
      'The infobox, "height": "4.5 m capsule only", citing Orbital Velocity.',
    ),
    diameterM: fromDragonPage(
      4,
      'The infobox, "diameter": 4 m, citing SpaceX\'s page on Dragon.',
    ),
    /**
     * The trunk's width. The infobox gives Dragon a "width" of 3.7 m as
     * well as its "diameter" of 4 m; that the 3.7 m is the trunk's, the
     * capsule's heat shield being the 4 m, is the project's reading.
     */
    trunkWidthM: fromDragonPage(
      3.7,
      'The infobox, "width": 3.7 m, citing Orbital Velocity.',
    ),
  },
  judgedByEye: {
    /**
     * The capsule's outline, from its base on the trunk: the heat shield's
     * rim, a short straight side, the cone, and the rounded nose, as
     * (radius, height above the capsule's base).
     */
    capsuleProfile: [
      [2, 0],
      [2, 0.3],
      [1.15, 3.7],
      [0.9, 4.2],
      [0.45, 4.45],
      [0.2, 4.5],
    ],
    /** How far round the trunk its solar cells reach, each way from +Z. */
    solarCellsReachDeg: 90,
  },
} as const;

/**
 * Falcon 9 with Dragon at launch, from the booster's nozzles to Dragon's
 * nose: 65.7 m, Wikipedia's "Falcon 9" (read 2026-11-16), the height
 * "with Dragon 2". Drawn, the booster with its interstage, the stage above
 * it and Dragon on the stage are 47.7 - 4.7 + 13.8 + 8.1 = 64.9 m: the
 * other 0.8 m is not drawn. No source read says what it is; an adapter
 * under Dragon's trunk is the project's guess. The stack is scaled by
 * the 64.9 m drawn (vehicle-model-catalog.ts, ROCKET_STACK_LENGTH_M).
 */
export const FALCON_9_DRAGON_HEIGHT_M: Sourced<number> = {
  value: 65.7,
  source: "https://en.wikipedia.org/wiki/Falcon_9",
  read: "2026-11-16",
  says: 'The infobox, "height", Full Thrust, a note: "Height is 65.7 m with Dragon 2".',
};

/**
 * How far every nozzle narrows from its rim toward the engine: to this share
 * of its rim's radius, in a straight cone. A placeholder, judged by eye and
 * sourced nowhere, for every model's nozzles but the ICPS's, whose narrowing
 * is its own (`SLS_ICPS`).
 */
export const NOZZLE_TOP_PER_RIM = 0.45;

/**
 * The colors, as the red, green and blue a glTF file holds, each from 0 to
 * 255 on its linear scale. All judged by eye: bare steel, the darker steel
 * of a fin or an edge, the heat shield, an engine and the open interstage;
 * and, for Falcon 9, its white paint and the black of its interstage and
 * landing legs. On a screen they come out near #cccfd4, #8f9199, #1c1c21,
 * #42424a, #33333b, #ebedf0 and #26262a. That Falcon 9's interstage and
 * legs are black is sourced: Wikipedia's "Falcon 9 Block 5" (read
 * 2026-11-16) lists "a black thermal protection layer on the landing legs,
 * raceway, and interstage". That the rest is white is the project's eye.
 */
export const MODEL_COLORS = {
  steel: [156, 160, 169],
  steelDark: [71, 74, 83],
  shield: [2, 2, 3],
  engine: [13, 13, 17],
  vent: [7, 7, 10],
  paint: [212, 216, 222],
  black: [5, 5, 6],
} as const;

// SLS Block 1, as flown on Artemis I and II, and Orion: the same two kinds
// of figure. The pages were read on 2026-11-18, NASA's first (nasa.gov),
// then Wikipedia's where NASA's give no figure. Where a page gives a figure
// in feet, the value is that figure in meters, to the centimeter. Pages
// were read only: no model, drawing or image of NASA's or anyone's was
// downloaded, traced or converted, NASA's own 3D files included.

const SLS_READ = "2026-11-18";
const sourcedOn =
  (source: string) =>
  <Value>(value: Value, says: string): Sourced<Value> => ({
    value,
    source,
    read: SLS_READ,
    says,
  });
const fromNasaBoosterPage = sourcedOn(
  "https://www.nasa.gov/reference/space-launch-system-solid-rocket-booster/",
);
const fromNasaCoreStagePage = sourcedOn(
  "https://www.nasa.gov/reference/space-launch-system-core-stage/",
);
const fromWikipediaCoreStagePage = sourcedOn(
  "https://en.wikipedia.org/wiki/Space_Launch_System_core_stage",
);
const fromWikipediaRs25Page = sourcedOn("https://en.wikipedia.org/wiki/RS-25");
const fromNasaIcpsPage = sourcedOn(
  "https://www.nasa.gov/reference/space-launch-system-interim-cryogenic-propulsion-stage-icps/",
);
const fromWikipediaSlsPage = sourcedOn(
  "https://en.wikipedia.org/wiki/Space_Launch_System",
);
const fromWikipediaIcpsPage = sourcedOn(
  "https://en.wikipedia.org/wiki/Delta_Cryogenic_Second_Stage",
);
const fromWikipediaRl10Page = sourcedOn("https://en.wikipedia.org/wiki/RL10");
const fromNasaCrewModulePage = sourcedOn(
  "https://www.nasa.gov/reference/crew-module/",
);
const fromWikipediaOrionPage = sourcedOn(
  "https://en.wikipedia.org/wiki/Orion_(spacecraft)",
);
const fromNasaServiceModulePage = sourcedOn(
  "https://www.nasa.gov/reference/european-service-module/",
);
const fromWikipediaServiceModulePage = sourcedOn(
  "https://en.wikipedia.org/wiki/European_Service_Module",
);
const fromNasaLvsaPage = sourcedOn(
  "https://www.nasa.gov/reference/space-launch-system-launch-vehicle-stage-adapter-lvsa/",
);
const fromNasaOsaPage = sourcedOn(
  "https://www.nasa.gov/reference/sls-space-launch-system-orion-stage-adapter/",
);
const fromNasaLaunchAbortSystemPage = sourcedOn(
  "https://www.nasa.gov/reference/launch-abort-system/",
);
/** A page of NASA's photographs, read once for the ICPS's color. */
const fromNasaIcpsPhotoPage = sourcedOn(
  "https://www.nasa.gov/image-article/artemis-ii-upper-stage-delivered-to-kennedy/",
);
const fromArtemisIPressKit = sourcedOn(
  "https://www.nasa.gov/wp-content/uploads/2026/01/artemis-i-press-kit.pdf",
);

/**
 * One of SLS's two solid rocket boosters: one model serves both. The
 * attach struts, the booster separation motors and the systems tunnel are
 * left out.
 */
export const SLS_SOLID_ROCKET_BOOSTER = {
  sourced: {
    lengthM: fromNasaBoosterPage(53.95, '"Length: 177 feet"'),
    diameterM: fromNasaBoosterPage(3.66, '"Diameter: 12 feet"'),
    segments: fromNasaBoosterPage(
      5,
      '"the addition of a fifth propellant segment to the four-segment shuttle booster"',
    ),
    /** The page names the parts the model's nose is made of; no size. */
    nose: fromNasaBoosterPage(
      "frustum and nose cone",
      '"The frustum and nose cone serve as the aerodynamic fairing for the booster."',
    ),
  },
  judgedByEye: {
    /** The nozzle: its rim at the base, narrowing into the aft skirt. */
    nozzleExitRadiusM: 1.5,
    nozzleLengthM: 1.4,
    /** The aft skirt flares from the case to this radius at its foot. */
    aftSkirtFootM: 0.9,
    aftSkirtFootRadiusM: 2.45,
    aftSkirtTopM: 4,
    /** The motor case's five segments end, and the forward skirt begins, here. */
    forwardSkirtFromM: 46.6,
    /** The frustum, from the forward skirt to the nose cone. */
    frustumFromM: 48.8,
    noseFromM: 51.3,
    noseFromRadiusM: 1.1,
    tipRadiusM: 0.12,
    /** The joints between segments, as thin bands this long. */
    jointM: 0.35,
  },
} as const;

/**
 * SLS's core stage, Block 1. Its model carries the launch vehicle stage
 * adapter on top (`SLS_LAUNCH_VEHICLE_STAGE_ADAPTER`), which falls with it.
 */
export const SLS_CORE_STAGE = {
  sourced: {
    lengthM: fromNasaCoreStagePage(
      64.6,
      '"Length: Approximately 212 feet (64.6 meters)"',
    ),
    diameterM: fromNasaCoreStagePage(8.4, '"Diameter: 27.6 feet (8.4 meters)"'),
    engines: fromNasaCoreStagePage(4, '"the stage\'s four RS-25 engines"'),
    nozzleExitDiameterM: fromWikipediaRs25Page(
      2.3,
      'The RS-25\'s nozzle: "90.7 inches (2.30 m) at its exit"',
    ),
    nozzleLengthM: fromWikipediaRs25Page(
      3.1,
      'The RS-25\'s nozzle: "121 in (3.1 m) long"',
    ),
    /** Which part is orange, and which white. */
    foam: fromNasaCoreStagePage(
      "orange",
      '"covered with an orange spray-on foam to insulate the cryogenic propellants"',
    ),
    engineSection: fromWikipediaCoreStagePage(
      "white",
      'The engine section is covered in cork sheets, "painted over with white Hypalon paint which forms a moisture barrier"; the tanks\' spray-on foam "gives the stage its distinctive orange appearance".',
    ),
  },
  judgedByEye: {
    /** The four engines, in a square, on a ring of this radius. */
    engineRingRadiusM: 2.3,
    turnedDeg: 45,
    /** The boat-tail, the base of the engine section, flares from here. */
    boatTailFromM: 3.1,
    boatTailFromRadiusM: 3.55,
    /** The engine section, white, from the boat-tail's top to the tanks. */
    engineSectionFromM: 5.2,
    tanksFromM: 9.6,
  },
} as const;

/**
 * The Interim Cryogenic Propulsion Stage, SLS Block 1's upper stage. Its
 * model carries the Orion stage adapter on top (`SLS_ORION_STAGE_ADAPTER`),
 * which stays on it. Its lower part, the engine, the oxygen tank and the
 * hydrogen tank's aft dome, sits inside the launch vehicle stage adapter
 * until the core stage separates (`SLS_STACK`).
 */
export const SLS_ICPS = {
  sourced: {
    lengthM: fromNasaIcpsPage(
      13.7,
      'The page\'s introduction: "Measuring 45 ft (13.7 m) tall and 16.7-foot (5.1 m) in diameter". Its list of details gives "Height: 43 feet (13 meters)" instead; Wikipedia\'s page "Space Launch System" gives 13.7 m.',
    ),
    diameterM: fromNasaIcpsPage(
      5.1,
      'The page\'s introduction: "16.7-foot (5.1 m)". Its list of details gives "Diameter: 17 feet (5 meters)"; Wikipedia\'s page "Space Launch System" gives "LH2 tank: 5 m (16 ft)".',
    ),
    oxygenTankDiameterM: fromWikipediaSlsPage(3.2, '"LOX tank: 3.2 m (10 ft)"'),
    oxygenTankShape: fromWikipediaIcpsPage(
      "oblate spheroid",
      '"An oblate spheroid tank filled with liquid oxygen (LOX)"; the cylindrical hydrogen tank "forms the upper section".',
    ),
    engineLengthM: fromWikipediaRl10Page(
      4.15,
      'The table of versions, row "RL10B-2", column "Length": "Stowed: 2.2 m (7 ft 2.5 in)", "Deployed: 4.15 m (13 ft 7.5 in)". NASA\'s ICPS page names "one Aerojet Rocketdyne RL10 engine" and no variant; the RL10 page says the ICPS\'s "engine is an RL10B-2".',
    ),
    nozzleExitDiameterM: fromWikipediaRl10Page(
      2.15,
      'The table of versions, row "RL10B-2", column "Nozzle diameter": "2.15 m (7 ft 0.5 in)"',
    ),
    /** The hydrogen tank's color: white, not orange foam. */
    hydrogenTank: fromNasaIcpsPhotoPage(
      "white",
      "Its first photograph (credit United Launch Alliance), of the Artemis II stage arriving on March 9, 2025, upright on its transporter: the hydrogen tank, above the stand around its lower part, is white. The page's words say no color: \"NASA received the upper stage for the agency's Artemis II SLS (Space Launch System) rocket on Mar. 9\". NASA's ICPS page names no color either.",
    ),
  },
  judgedByEye: {
    /**
     * The nozzle extension, and the engine's narrower body above it. The
     * extension narrows from the sourced exit to this many times the
     * body's radius at its top.
     */
    nozzleExtensionM: 2.5,
    engineBodyRadiusM: 0.38,
    nozzleExtensionTopPerBody: 1.6,
    /**
     * The oxygen tank: an oblate spheroid this tall, its middle this high,
     * flattened at its poles: its outline runs from this far below its
     * middle's plane to as far above, in degrees of the ellipse, in this
     * many steps.
     */
    oxygenTankHeightM: 2,
    oxygenTankMiddleM: 5.05,
    oxygenTankReachDeg: 67.5,
    oxygenTankSteps: 6,
    /**
     * The hydrogen tank's aft dome: a half ellipse from where its lowest
     * point would be to the cylinder, flattened at the bottom: its outline
     * runs from this far below the cylinder's plane, in degrees of the
     * ellipse, in this many steps.
     */
    hydrogenDomeFromM: 5.75,
    hydrogenTankFromM: 7.3,
    hydrogenDomeReachDeg: 67.5,
    hydrogenDomeSteps: 3,
  },
} as const;

/**
 * Orion's crew module, alone and on its service module. Under the launch
 * abort system's fairing, in the first minutes, it is hidden and left out of
 * that model (`ORION_LAUNCH`).
 */
export const ORION_CREW_MODULE = {
  sourced: {
    diameterM: fromNasaCrewModulePage(
      5.03,
      'The heat shield, "measuring 16.5 feet in diameter". Wikipedia\'s page "Orion (spacecraft)" gives "5.02 meters (16 ft 6 in) in diameter".',
    ),
    lengthM: fromWikipediaOrionPage(
      3.3,
      '"3.3 meters (10 ft 10 in) in length"',
    ),
    /**
     * The side's angle to the base, read here as 57.5° from the heat
     * shield's plane, so 32.5° from the long axis. The page does not say
     * which angle it gives.
     */
    sideDeg: fromWikipediaOrionPage(57.5, '"57.5° frustum shape"'),
    heatShield: fromNasaCrewModulePage(
      "white",
      'The heat shield is "given a coat of white epoxy paint".',
    ),
  },
  judgedByEye: {
    /** How far the heat shield bulges below its rim. */
    heatShieldBulgeM: 0.28,
    /**
     * The heat shield's outline: flat out to this share of its rim's
     * radius, then curving up through these shares of it to the rim.
     */
    heatShieldFlatShare: 0.35,
    heatShieldShares: [0.6, 0.8, 0.93, 1],
    /** The rounded shoulder around the heat shield's rim. */
    shoulderM: 0.12,
    /** The side ends, and the forward bulkhead begins, this far up. */
    sideToM: 2.85,
    /** The docking tunnel on top. */
    tunnelRadiusM: 0.68,
    tunnelFromM: 2.92,
  },
} as const;

/** Orion's European Service Module, with its four solar array wings out. */
export const ORION_SERVICE_MODULE = {
  sourced: {
    diameterM: fromWikipediaServiceModulePage(
      4.1,
      '"4.1 m (13 ft 5 in) excluding solar panels"',
    ),
    heightM: fromNasaServiceModulePage(
      3.96,
      '"about 13 feet high, including the main engine and tanks for gas and propellant". Wikipedia\'s page gives "Length 4 m (13 ft 1 in)".',
    ),
    wings: fromNasaServiceModulePage(4, '"the four solar-array wings"'),
    panelsPerWing: fromNasaServiceModulePage(
      3,
      '"Each solar array wing consists of three panel sections"',
    ),
    panelM: fromNasaServiceModulePage(
      2,
      'Each panel is "approximately 6.5 by 6.5 feet (2 by 2 meters)"',
    ),
    wingLengthM: fromNasaServiceModulePage(
      7,
      '"The total length of each wing is nearly 23 feet (7 meters)." Wikipedia\'s page gives "4 × 7.375 m (24.20 ft) wings".',
    ),
    spanM: fromWikipediaServiceModulePage(
      19,
      '"19 m (62 ft 4 in) with solar panels deployed"',
    ),
  },
  judgedByEye: {
    /**
     * The main engine's nozzle. NASA's page says only that it is "an
     * orbital maneuvering system engine previously flown on space shuttle
     * missions".
     */
    nozzleExitRadiusM: 0.55,
    nozzleLengthM: 1,
    /**
     * The crew module adapter, from the service module's top to the crew
     * module's lowest point. It flares to the rim of the heat shield. No
     * page read gives its size, so Orion's length, this and the two
     * modules' sourced heights, is part placeholder.
     */
    adapterM: 0.5,
    /**
     * The wings: how high on the module, how wide the boom from the module
     * to the first panel is, and which ways they point (0° is +Z). Each
     * lies flat, square to the long axis, its cells toward the nose: how
     * they are turned in flight changes, and no page read says. The wing
     * starts this far out from the module's side, so that the span is the
     * sourced 19 m: (19 / 2) - 7 - (4.1 / 2).
     */
    wingAlongM: 2.4,
    wingRootGapM: 0.45,
    boomWidthM: 0.3,
    wingThickM: 0.1,
    wingsAtDeg: [0, 90, 180, 270],
    /**
     * The boom starts this far inside the module's side, so that it meets
     * it, and each panel this far from the one before it.
     */
    boomInsetM: 0.05,
    panelGapM: 0.04,
  },
} as const;

/**
 * Orion's whole length in flight, from its main engine's nozzle to the top of
 * its docking tunnel: 7.76 m. No one figure: the service module's and the
 * crew module's sourced heights, and the crew module adapter's placeholder
 * between them.
 */
export const ORION_LENGTH_M =
  ORION_SERVICE_MODULE.sourced.heightM.value +
  ORION_SERVICE_MODULE.judgedByEye.adapterM +
  ORION_CREW_MODULE.sourced.lengthM.value;

/**
 * Orion's wings stowed, folded against the service module, from the launch
 * abort system's jettison until they deploy.
 */
export const ORION_STOWED = {
  sourced: {
    diameterM: fromWikipediaServiceModulePage(
      5.2,
      'The infobox and the table of dimensions: "5.2 m (17 ft 1 in) with solar panels stowed".',
    ),
  },
  judgedByEye: {
    /**
     * Each wing, its three panels folded flat on one another, as one slab
     * one panel wide and one panel tall against the module's side, in the
     * ways the wings point once out: from and to along the model. Its inner
     * face is this far inside the module's side, so that it meets it.
     */
    fromM: 1.25,
    toM: 3.25,
    insetM: 0.3,
  },
} as const;

/**
 * Orion at launch, under its launch abort system and its service module's
 * fairing panels, until the abort system's jettison. The crew module and the
 * service module are hidden under them, and are left out of this model; the
 * main engine's nozzle shows below. The service module's panels go a few
 * seconds before the abort system on Artemis I (+3:11 and +3:16 in the
 * press kit), and Artemis II's kit lists only the abort system's: this one
 * shape serves until the abort system goes.
 */
export const ORION_LAUNCH = {
  sourced: {
    /**
     * The abort system's whole length, taken here from the lower edge of
     * its fairing, at the crew module's widest, to its tip. Of the abort
     * system flown on Pad Abort-1 in 2010, not Artemis's: no page read gives
     * Artemis's. The source's word is "tower"; the model takes its figure
     * for the whole abort system, fairing and tower together.
     */
    abortSystemLengthM: fromWikipediaOrionPage(
      13.7,
      'A reference\'s quotation, of Space.com, May 7, 2010, on the Pad Abort-1 test: "a boilerplate 16-foot (4.9-meter) wide, 18,000-pound (8,160-kg) Orion capsule under a nearly 45-foot (13.7-meter)long launch abort system (LAS) tower".',
    ),
    /** The fairing over the crew module: a shell of ogive panels. */
    abortSystemFairing: fromNasaLaunchAbortSystemPage(
      "ogive",
      '"The fairing assembly is a shell of ogive panels surrounding the crew module." and "The launch abort tower sits on top of the crew module and includes the system\'s three motors."',
    ),
    abortMotorLengthM: fromNasaLaunchAbortSystemPage(
      5.18,
      '"The 17-foot-long, 3-foot-diameter abort motor"',
    ),
    abortMotorDiameterM: fromNasaLaunchAbortSystemPage(
      0.91,
      '"The 17-foot-long, 3-foot-diameter abort motor"',
    ),
    abortMotorNozzles: fromNasaLaunchAbortSystemPage(
      4,
      'The abort motor "has a manifold with four exhaust nozzles"',
    ),
    serviceModuleFairingPanels: fromWikipediaServiceModulePage(
      3,
      '"the three fairing panels that are jettisoned after protecting the service module during launch and ascent"',
    ),
  },
  judgedByEye: {
    /**
     * The service module's fairing panels, drawn as one cylinder as wide as
     * the Orion stage adapter under them, from the module's base to the
     * crew module adapter's top, then narrowing to the abort system's
     * fairing.
     */
    panelsDiameterM: 5.4,
    /**
     * The abort system's fairing: from the crew module's widest, this much
     * wider, a tangent ogive this long, cut this far short of its point, and
     * closed at its top.
     */
    fairingClearanceM: 0.05,
    fairingLengthM: 5,
    fairingCutM: 0.6,
    /**
     * The tower above it, from the fairing's top: the abort motor's case,
     * the manifold at its top, as tall and as wide as these, with the four
     * nozzles hanging below it, pointing back, on a ring of this radius;
     * then the attitude control motor and the jettison motor, as cylinders
     * this tall and wide; then the nose cone, to a tip this wide.
     */
    manifoldM: 0.6,
    manifoldRadiusM: 0.7,
    nozzleRingRadiusM: 0.62,
    nozzleExitRadiusM: 0.22,
    nozzleLengthM: 0.55,
    nozzleRimBelowManifoldM: 0.45,
    attitudeMotorM: 1.3,
    attitudeMotorRadiusM: 0.55,
    jettisonMotorM: 1.2,
    jettisonMotorRadiusM: 0.45,
    tipRadiusM: 0.08,
  },
} as const;

/**
 * Orion's length at launch, from its main engine's nozzle to the tip of its
 * abort system: the crew module's widest, where the abort system's fairing
 * begins, and the abort system's length above it (Pad Abort-1's 2010
 * figure, not Artemis's: see ORION_LAUNCH).
 */
export const ORION_LAUNCH_LENGTH_M =
  ORION_SERVICE_MODULE.sourced.heightM.value +
  ORION_SERVICE_MODULE.judgedByEye.adapterM +
  ORION_CREW_MODULE.judgedByEye.heatShieldBulgeM +
  ORION_CREW_MODULE.judgedByEye.shoulderM +
  ORION_LAUNCH.sourced.abortSystemLengthM.value;

/**
 * The launch vehicle stage adapter, the cone between the core stage and the
 * ICPS. It is drawn in the core stage's file, as a node of its own, since it
 * goes where the core stage goes from liftoff to the ocean.
 */
export const SLS_LAUNCH_VEHICLE_STAGE_ADAPTER = {
  sourced: {
    heightM: fromNasaLvsaPage(
      8.4,
      'The table "Launch Vehicle Stage Adapter Facts", row "Height": "27.5 ft. (8.4 m)".',
    ),
    topDiameterM: fromNasaLvsaPage(
      5,
      'The same table, row "Top Diameter": "16.5 ft. (5 m)".',
    ),
    bottomDiameterM: fromNasaLvsaPage(
      8.4,
      'The same table, row "Bottom Diameter": "Tapers down to 27.5 ft. (8.4 m)".',
    ),
    /** It stays on the core stage, and partly encloses the ICPS. */
    fallsWith: fromArtemisIPressKit(
      "core stage",
      'Page 8: "The core stage and launch vehicle stage adapter will fall into the Pacific Ocean". NASA\'s page: "a frangible joint assembly at the top of the adapter instantaneously separates the LVSA and core stage from the upper part of the rocket", and the adapter connects the core stage to the ICPS, "partially enclosing it".',
    ),
  },
} as const;

/**
 * The Orion stage adapter, the ring between the ICPS and Orion. It is drawn
 * in the ICPS's file, as a node of its own, since it stays on the ICPS.
 */
export const SLS_ORION_STAGE_ADAPTER = {
  sourced: {
    heightM: fromNasaOsaPage(
      1.5,
      'The table "Orion Stage Adapter Facts", row "Height": "5 ft. (1.5 m)".',
    ),
    diameterM: fromNasaOsaPage(
      5.4,
      'The same table, row "Diameter": "18 ft. (5.4 m)".',
    ),
    staysOn: fromArtemisIPressKit(
      "ICPS",
      'Page 20: "the Orion stage adapter attached to the ICPS". NASA\'s page: "The small ring structure is the topmost portion of the SLS rocket."',
    ),
  },
} as const;

/**
 * How SLS's and Orion's models stand on one another at launch, each base on
 * the one below: the core stage's base, the rims of its engines' nozzles, at
 * 0. Both joins are placeholders, sourced nowhere, as Falcon 9's second
 * stage's place in its interstage is not.
 *
 * - The ICPS stands with the base of its hydrogen tank's cylinder on the
 *   top of the launch vehicle stage adapter, its lower part inside the
 *   adapter, which NASA's page says partly encloses it.
 * - Orion's service module stands on the top of the Orion stage adapter,
 *   its main engine's nozzle inside it.
 *
 * So the stack is 98.5 m, from the core stage's nozzles to the abort
 * system's tip, of which the abort system's 13.7 m is Pad Abort-1's 2010
 * figure, not Artemis's. The adapter's top, 5.0 m across, meets an ICPS
 * 5.1 m across, so its top 0.25 m lies hidden inside the tank: one more
 * reason the join is a placeholder. Wikipedia's "Space Launch System" gives the rocket's height
 * as 322 ft, 98.1 m, without saying from where; read for this project on
 * 2026-11-18, in notes kept outside this repository.
 */
export const SLS_STACK = {
  judgedByEye: {
    icpsBaseM:
      SLS_CORE_STAGE.sourced.lengthM.value +
      SLS_LAUNCH_VEHICLE_STAGE_ADAPTER.sourced.heightM.value -
      SLS_ICPS.judgedByEye.hydrogenTankFromM,
    orionBaseM:
      SLS_CORE_STAGE.sourced.lengthM.value +
      SLS_LAUNCH_VEHICLE_STAGE_ADAPTER.sourced.heightM.value -
      SLS_ICPS.judgedByEye.hydrogenTankFromM +
      SLS_ICPS.sourced.lengthM.value +
      SLS_ORION_STAGE_ADAPTER.sourced.heightM.value -
      ORION_SERVICE_MODULE.judgedByEye.nozzleLengthM,
  },
} as const;

/**
 * The core stage's model, with the launch vehicle stage adapter on its top:
 * 64.6 + 8.4 = 73.0 m, from its engines' nozzles to the adapter's top. The
 * length the site places it by (vehicle-model-catalog.ts).
 */
export const SLS_CORE_STAGE_WITH_ADAPTER_M =
  SLS_CORE_STAGE.sourced.lengthM.value +
  SLS_LAUNCH_VEHICLE_STAGE_ADAPTER.sourced.heightM.value;

/**
 * The ICPS's model, with the Orion stage adapter on its top: 13.7 + 1.5 =
 * 15.2 m, from its nozzle's rim to the adapter's top.
 */
export const SLS_ICPS_WITH_ADAPTER_M =
  SLS_ICPS.sourced.lengthM.value +
  SLS_ORION_STAGE_ADAPTER.sourced.heightM.value;

/**
 * How far up Orion its crew module's base, the lowest point of its heat
 * shield, is: the service module's sourced height and the crew module
 * adapter's placeholder, 3.96 + 0.5 = 4.46 m. The crew module's own model
 * has its base there, so it does not take Orion's place in place.
 */
export const ORION_CREW_MODULE_FROM_M =
  ORION_SERVICE_MODULE.sourced.heightM.value +
  ORION_SERVICE_MODULE.judgedByEye.adapterM;

/**
 * How far a solid rocket booster's middle is from the core stage's, across:
 * half of each one's sourced diameter and a gap between them judged by eye,
 * sourced nowhere: 4.2 + 1.83 + 0.8 = 6.83 m. No page read gives the width
 * of the whole rocket. The two bases are drawn level, the nozzles' rims at
 * one height, which is a placeholder too.
 */
export const SLS_SOLID_ROCKET_BOOSTER_GAP_M = 0.8;
export const SLS_SOLID_ROCKET_BOOSTER_OFFSET_M =
  SLS_CORE_STAGE.sourced.diameterM.value / 2 +
  SLS_SOLID_ROCKET_BOOSTER.sourced.diameterM.value / 2 +
  SLS_SOLID_ROCKET_BOOSTER_GAP_M;

/**
 * The colors of SLS and Orion, in the form of MODEL_COLORS. That the core
 * stage's tanks are orange, its engine section white, the ICPS's hydrogen
 * tank white (observed in a NASA photograph, above), the launch vehicle
 * stage adapter orange like the core stage (observed in the cover
 * photograph of NASA's Artemis I press kit, whose words name no color) and
 * the heat shield white is sourced above; the shades, and
 * every other color, are judged by eye: the white of the boosters, the
 * engine section, the ICPS's hydrogen tank, the heat shield, the Orion stage
 * adapter, the service module's fairing panels and the launch abort
 * system; the darker bands of the boosters' joints; the core stage's
 * orange; the gray of the ICPS's oxygen tank, the plates under the
 * engines, the crew module adapter, the docking tunnel, the Orion stage
 * adapter's diaphragm and the abort motor's manifold; the crew module's
 * light gray; the service module's off-white; the solar cells' dark blue;
 * and the back of a wing. On a screen they come out near #e8e9eb, #b9bcc1,
 * #ce702e, #9a9da3, #c4c7cc, #dfe1e4, #385c9b and #8f9199. The cells are as
 * light as a dark blue can be and still stand 3 to 1 against black, so that
 * the wings show against space; until 2026-11-18 they were #1c2642, 1.4 to
 * 1. Engines are MODEL_COLORS.engine, and the openings of their nozzles and
 * of the launch vehicle stage adapter MODEL_COLORS.vent.
 */
export const SLS_ORION_COLORS = {
  white: [207, 209, 213],
  joint: [126, 130, 138],
  orange: [160, 42, 6],
  gray: [84, 88, 95],
  backshell: [143, 148, 156],
  serviceModule: [190, 194, 199],
  cells: [10, 27, 84],
  wingBack: [71, 74, 83],
  engine: MODEL_COLORS.engine,
} as const;

// The Nancy Grace Roman Space Telescope, as it flies once deployed: the
// same two kinds of figure. NASA's pages were read on 2026-11-18. Pages
// were read only: no model, drawing or image of NASA's or anyone's was
// traced or converted for this file. NASA's own model of Roman, "Nancy Grace Roman Space
// Telescope (B)", was converted for a prototype that was not kept,
// and measured only as a cross-check of the length and width below, which
// are NASA's pages' figures, not the file's: scaled to 12.7 m, it is
// 4.05 m across its solar array's face.

const ROMAN_READ = "2026-11-18";
const romanSourcedOn =
  (source: string) =>
  <Value>(value: Value, says: string): Sourced<Value> => ({
    value,
    source,
    read: ROMAN_READ,
    says,
  });
const fromRomanFaqPage = romanSourcedOn(
  "https://science.nasa.gov/mission/roman-space-telescope/frequently-asked-questions/",
);
const fromRomanPressKit = romanSourcedOn(
  "https://assets.science.nasa.gov/content/dam/science/missions/rst/education/aug%20Roman%20Press%20Kit-508compliant.pdf",
);
const fromRomanBuildingPage = romanSourcedOn(
  "https://science.nasa.gov/missions/roman-space-telescope/building-roman/",
);
const fromRomanObservatoryPage = romanSourcedOn(
  "https://science.nasa.gov/mission/roman-space-telescope/roman-observatory/",
);

export const ROMAN = {
  sourced: {
    lengthM: fromRomanFaqPage(
      12.7,
      '"Roman is over 42 feet (12.7 meters) long – about the length of a semi-truck trailer – and more than 14 feet (4.4 meters) wide when fully deployed." The press kit: "With all components fully deployed, Roman is over 42 feet (12.7 meters long) and over 14 feet (4.4 meters) wide".',
    ),
    /**
     * Its width once deployed, taken here as the span of its deployed
     * solar array, the widest part: the project's reading, since the page
     * says only "wide".
     */
    widthM: fromRomanFaqPage(
      4.4,
      '"more than 14 feet (4.4 meters) wide when fully deployed"',
    ),
    shape: fromRomanObservatoryPage(
      "barrel",
      '"Roman\'s barrel-like shape will help block out unwanted light from the Sun, Earth, and Moon"',
    ),
    panels: fromRomanBuildingPage(
      6,
      '"Roman\'s Solar Array Sun Shield is made up of six panels, each covered in solar cells. The two central panels will remain fixed to the Outer Barrel Assembly while the other four will deploy once Roman is in space, swinging up to align with the center panels."',
    ),
    fixedPanels: fromRomanBuildingPage(
      2,
      '"The two central panels will remain fixed to the Outer Barrel Assembly"',
    ),
    /** Each panel's size: 2 m across and 3 m along the barrel here. */
    panelM: fromRomanPressKit(
      [2, 3] as const,
      '"Roman\'s six solar panels each measure about 7 by 10 feet (2 by 3 meters)."',
    ),
    /** The panels face the Sun: which way the model's +Z points. */
    panelsFaceTheSun: fromRomanBuildingPage(
      true,
      '"The panels will spend the entirety of the mission facing the Sun to provide a steady supply of power to the observatory\'s electronics. This orientation will also shade much of the observatory".',
    ),
    apertureCover: fromRomanBuildingPage(
      "visor",
      '"Deployable Aperture Cover — a visor-like sunshade"; and "the outer portion consisted of the outer barrel assembly, deployable aperture cover, and solar panels."',
    ),
    antennaDiameterM: fromRomanPressKit(
      1.7,
      '"High-Gain Antenna: The carbon composite radio dish spans 5.6 feet (1.7 meters) in diameter".',
    ),
    mirrorDiameterM: fromRomanObservatoryPage(
      2.4,
      '"Roman\'s primary mirror is 7.9 feet (2.4 meters) across."',
    ),
  },
  judgedByEye: {
    /**
     * The spacecraft bus at the base, a short six-sided box: its height
     * and how far its corners reach from the axis. No page read gives
     * either.
     */
    busHeightM: 1.6,
    busRadiusM: 1.9,
    /**
     * The outer barrel, a round tube from the bus to the aperture: its
     * radius, wider than the sourced 2.4 m mirror, and where its rim is.
     * The aperture cover, open, stands from the rim to the sourced length,
     * a half tube on the Sun side.
     */
    barrelRadiusM: 1.65,
    barrelTopM: 10.4,
    /** How far inside the rim the dark opening is drawn. */
    apertureDepthM: 0.6,
    /**
     * The solar array: three columns of two panels, the middle column
     * flat on the barrel's Sun side and the outer two turned back toward
     * the barrel, so that the three span the sourced width: 2 + 2 × 2 ×
     * cos(angle) = 4.4, an angle of 53.1°. How the six are laid out, how
     * far from the barrel and how high are not given on any page read;
     * NASA's words say only that two are fixed and four swing up to align
     * with them. The panels from this height up.
     */
    arrayFromM: 2.0,
    arrayStandoffM: 0.25,
    panelThickM: 0.08,
    /**
     * The high-gain antenna: where it is, on a short boom beside the bus
     * on the side away from the Sun, its dish opening toward the base, as
     * [across, the height of its rim, out]; and how deep the dish is. Only
     * its diameter is sourced.
     */
    antennaAtM: [0, 0.05, -2.95] as const,
    antennaDepthM: 0.35,
  },
} as const;

/**
 * Roman's colors, every one judged by eye: the barrel and aperture cover a
 * light gray, the bus a darker gray, the solar cells SLS_ORION_COLORS'
 * blue, the back of the panels and the opening dark.
 */
export const ROMAN_COLORS = {
  barrel: [180, 184, 190],
  bus: [96, 100, 108],
  cells: SLS_ORION_COLORS.cells,
  panelBack: SLS_ORION_COLORS.wingBack,
  dish: [200, 202, 206],
  opening: MODEL_COLORS.vent,
} as const;

// A droneship, the deck a Falcon booster lands on at sea: from Wikipedia's
// "Autonomous spaceport drone ship", read on 2026-11-16 as the page's raw
// wikitext, saved then and read from the saved copy; nothing here fetched
// it. The line numbers are the saved wikitext's. The page gives the first
// ship's figures, Just Read the Instructions (Marmac 300), and says of the
// second, Of Course I Still Love You, "While the dimensions of the ship are
// nearly identical to the original JRTI" (line 147); it gives no size for
// the later two. So one model serves every droneship, the project's
// proposal. Figures in feet are given here in meters, to the centimeter.
const DRONESHIP_PAGE =
  "https://en.wikipedia.org/wiki/Autonomous_spaceport_drone_ship";
const DRONESHIP_READ = "2026-11-16";
const fromDroneshipPage = <Value>(
  value: Value,
  says: string,
): Sourced<Value> => ({
  value,
  source: DRONESHIP_PAGE,
  read: DRONESHIP_READ,
  says,
});

/** A droneship: its deck, the hull under it, and two blocks at its stern. */
export const DRONESHIP = {
  sourced: {
    /** Along the deck, bow to stern: 300 ft. */
    lengthM: fromDroneshipPage(
      91.44,
      'The infobox, "length = {{cvt|300|ft|m}}" (line 198); and section "Just Read the Instructions (Marmac 300)": "The landing platform of the upper deck of the first barge named \'\'Just Read the Instructions\'\' was {{cvt|170|x|300|ft|m}}" (line 220).',
    ),
    /** Across the deck: 170 ft. */
    beamM: fromDroneshipPage(
      51.82,
      'The infobox, "beam = {{cvt|170|ft|m}}" (line 199); and the landing platform\'s "{{cvt|170|x|300|ft|m}}" (line 220).',
    ),
    /** The hull, from its keel to the deck: 19.8 ft. */
    depthM: fromDroneshipPage(
      6.04,
      'The infobox, "depth = {{cvt|19.8|ft|m}}" (line 201).',
    ),
  },
  judgedByEye: {
    /**
     * Two blocks at the stern, either side, for the housings of the
     * thrusters and their generators that the page mentions ("propulsion = 4
     * × {{cvt|300|hp|kW}} [[azimuth thruster]]s", line 203; "power =
     * Generator units", line 202), which it gives no size or place for: how
     * long, wide and tall, and how far in from the side, all placeholders.
     */
    sternBlock: { lengthM: 10, widthM: 14, heightM: 5, inFromSideM: 2 },
  },
} as const;

/**
 * The droneship's colors, in the form of MODEL_COLORS: a mid gray deck; the
 * shades, the darker hull and the light stern blocks are judged by eye. No marking: the
 * circle and the stylized "X" at the deck's center (line 214) are left out,
 * as every model's marks are.
 */
export const DRONESHIP_COLORS = {
  deck: [118, 122, 130],
  hull: [45, 48, 56],
  block: [196, 200, 207],
} as const;
