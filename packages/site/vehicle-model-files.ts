// Makes the vehicle models' files: binary glTF 2.0, one for each vehicle,
// from the dimensions in src/lib/3d-view/vehicle-dimensions.ts. Simple,
// low-polygon shapes made for this project, with no logo, lettering or
// marking, and no texture. make-vehicle-models.ts writes what this returns
// into static/models/, where the files are committed, and
// vehicle-model-files.test.ts fails if a committed file is not, byte for
// byte, what this makes (vehicle-models.md).
//
// A model is one mesh with one primitive, so one draw call: a position, a
// normal and a color for each vertex. Its long axis is glTF's +Y, from the
// rims of its engines' nozzles at y = 0 to its nose, in meters, so the
// origin is the middle of its base. A ship's windward side, the one with
// the heat shield, faces glTF's +Z. One model has a part that is drawn for
// only some of a flight, Falcon 9's second stage with its payload fairing:
// its file has two meshes, each in a node of its own, named, so that the
// fairing's can be hidden once it has gone (FAIRING_NODE_NAME, in
// src/lib/3d-view/vehicle-model-catalog.ts).
//
// The same bytes in every runtime. ECMAScript specifies addition,
// subtraction, multiplication, division and `Math.sqrt` exactly, and
// leaves `Math.sin`, `Math.cos` and `**`, among others, to each
// implementation (packages/flight-model/src/math/math.ts says what was
// measured). So nothing here uses those: the sines and cosines are a
// series of the exact operations, the colors are whole numbers, and the
// numbers in a file's JSON are written by `JSON.stringify`, which is
// specified too. Every number in the binary part is written low byte
// first, as glTF asks, whichever way round the machine keeps its own. No
// Node and no browser is needed to make the bytes.
import {
  DRAGON,
  DRONESHIP,
  DRONESHIP_COLORS,
  FALCON_9_BOOSTER,
  FALCON_HEAVY,
  FALCON_9_SECOND_STAGE,
  FALCON_9_STAGE_IN_INTERSTAGE_M,
  MODEL_COLORS,
  NOZZLE_TOP_PER_RIM,
  ROMAN,
  ROMAN_COLORS,
  STARSHIP,
  SUPER_HEAVY,
} from "./src/lib/3d-view/vehicle-dimensions.js";
import {
  ORION_CREW_MODULE,
  ORION_LAUNCH,
  ORION_LAUNCH_LENGTH_M,
  ORION_SERVICE_MODULE,
  ORION_STOWED,
  SLS_CORE_STAGE,
  SLS_ICPS,
  SLS_LAUNCH_VEHICLE_STAGE_ADAPTER,
  SLS_ORION_COLORS,
  SLS_ORION_STAGE_ADAPTER,
  SLS_SOLID_ROCKET_BOOSTER,
} from "./src/lib/3d-view/vehicle-dimensions.js";
import { FAIRING_NODE_NAME } from "./src/lib/3d-view/vehicle-model-catalog.js";

type Triple = readonly [number, number, number];

/** A model's file, as it is named in static/models/. */
export interface VehicleModelFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly triangles: number;
  readonly vertices: number;
}

const PI = 3.141592653589793;

/**
 * The sine and cosine of an angle in degrees, from the exact operations
 * alone: the angle is brought within 45° of a quarter turn's multiple, and
 * the rest is a series, whose terms after the ninth are smaller than a
 * double can add.
 */
function sinCos(degrees: number): readonly [sin: number, cos: number] {
  const quarters = Math.round(degrees / 90);
  const x = ((degrees - quarters * 90) * PI) / 180;
  let sin = 0;
  let cos = 0;
  let term = 1;
  for (let n = 0; n < 18; n += 2) {
    cos += term;
    term = (term * x) / (n + 1);
    sin += term;
    term = (-term * x) / (n + 2);
  }
  switch (((quarters % 4) + 4) % 4) {
    case 0:
      return [sin, cos];
    case 1:
      return [cos, -sin];
    case 2:
      return [-sin, -cos];
    default:
      return [-cos, sin];
  }
}

class Mesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  /** Adds a vertex; its normal is made of length 1. Returns its index. */
  vertex(position: Triple, normal: Triple, color: Triple): number {
    const length =
      Math.sqrt(
        normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2],
      ) || 1;
    this.positions.push(...position);
    this.normals.push(
      normal[0] / length,
      normal[1] / length,
      normal[2] / length,
    );
    this.colors.push(...color, 255);
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }
}

/** A radius and how far along the vehicle it is. */
type ProfilePoint = readonly [radiusM: number, alongM: number];

/**
 * A surface of revolution about the Y axis, or about a line beside it
 * through `center` (x, z). The profile runs from the base toward the nose.
 * Angles are measured from +Z toward +X, so 0° is the windward side.
 */
function lathe(
  mesh: Mesh,
  profile: readonly ProfilePoint[],
  color: Triple,
  segments: number,
  fromDeg = 0,
  toDeg = 360,
  center: readonly [number, number] = [0, 0],
): void {
  const rings = profile.map(([radius, along], index) => {
    const before = profile[Math.max(index - 1, 0)] ?? [radius, along];
    const after = profile[Math.min(index + 1, profile.length - 1)] ?? [
      radius,
      along,
    ];
    // The profile's outward normal, as (radius, along).
    const outward = after[1] - before[1];
    const forward = before[0] - after[0];
    const ring: number[] = [];
    for (let step = 0; step <= segments; step += 1) {
      const [sin, cos] = sinCos(
        fromDeg + ((toDeg - fromDeg) * step) / segments,
      );
      ring.push(
        mesh.vertex(
          [center[0] + radius * sin, along, center[1] + radius * cos],
          [outward * sin, forward, outward * cos],
          color,
        ),
      );
    }
    return ring;
  });
  rings.slice(1).forEach((upper, index) => {
    const lower = rings[index] ?? upper;
    for (let step = 0; step < segments; step += 1) {
      const [a, b] = [lower[step] ?? 0, lower[step + 1] ?? 0];
      const [c, d] = [upper[step] ?? 0, upper[step + 1] ?? 0];
      mesh.triangle(a, b, c);
      mesh.triangle(b, d, c);
    }
  });
}

/** A flat disc across the Y axis, facing the nose or the base. */
function disc(
  mesh: Mesh,
  radius: number,
  along: number,
  color: Triple,
  towardNose: boolean,
  segments: number,
): void {
  const normal: Triple = [0, towardNose ? 1 : -1, 0];
  const middle = mesh.vertex([0, along, 0], normal, color);
  const rim: number[] = [];
  for (let step = 0; step < segments; step += 1) {
    const [sin, cos] = sinCos((360 * step) / segments);
    rim.push(mesh.vertex([radius * sin, along, radius * cos], normal, color));
  }
  for (let step = 0; step < segments; step += 1) {
    const [a, b] = [rim[step] ?? 0, rim[(step + 1) % segments] ?? 0];
    if (towardNose) mesh.triangle(middle, a, b);
    else mesh.triangle(middle, b, a);
  }
}

type Quad = readonly [Triple, Triple, Triple, Triple];

/**
 * A solid between two quads, each given counterclockwise as seen from
 * outside the first: its six flat faces, in the colors of the first quad's
 * face, the second's and the sides.
 */
function solid(
  mesh: Mesh,
  first: Quad,
  second: Quad,
  colors: readonly [Triple, Triple, Triple],
): void {
  const face = (corners: Quad, color: Triple) => {
    const [a, b, c] = corners;
    const u: Triple = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Triple = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal: Triple = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const [i, j, k, l] = corners.map((corner) =>
      mesh.vertex(corner, normal, color),
    ) as [number, number, number, number];
    mesh.triangle(i, j, k);
    mesh.triangle(i, k, l);
  };
  face(first, colors[0]);
  face([second[3], second[2], second[1], second[0]], colors[1]);
  for (let index = 0; index < 4; index += 1) {
    const next = (index + 1) % 4;
    face(
      [
        second[index] ?? second[0],
        second[next] ?? second[0],
        first[next] ?? first[0],
        first[index] ?? first[0],
      ],
      colors[2],
    );
  }
}

/**
 * A nozzle: a cone that narrows from its rim, at `rimM`, toward the nose, to
 * NOZZLE_TOP_PER_RIM of the rim's radius, a placeholder; dark as an engine
 * is unless another color is given.
 */
function nozzle(
  mesh: Mesh,
  x: number,
  z: number,
  exitRadiusM: number,
  lengthM: number,
  rimM: number,
  segments: number,
  color: Triple = MODEL_COLORS.engine,
): void {
  lathe(
    mesh,
    [
      [exitRadiusM, rimM],
      [exitRadiusM * NOZZLE_TOP_PER_RIM, rimM + lengthM],
    ],
    color,
    segments,
    0,
    360,
    [x, z],
  );
}

/** How many flat sides stand for a round body. */
const BODY_SEGMENTS = 24;

function superHeavy(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = SUPER_HEAVY;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  const ventFrom = length - eye.interstageM;
  // The tanks, in steel, above the plate the engines hang from.
  lathe(
    mesh,
    [
      [radius, eye.enginePlateM],
      [radius, ventFrom],
    ],
    MODEL_COLORS.steel,
    BODY_SEGMENTS,
  );
  disc(
    mesh,
    radius,
    eye.enginePlateM,
    MODEL_COLORS.engine,
    false,
    BODY_SEGMENTS,
  );
  // The vented interstage: a darker, slightly narrower band, with a rim.
  lathe(
    mesh,
    [
      [radius - 0.25, ventFrom],
      [radius - 0.25, length - 0.3],
    ],
    MODEL_COLORS.vent,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius, length - 0.3],
      [radius, length],
    ],
    MODEL_COLORS.steelDark,
    BODY_SEGMENTS,
  );
  disc(mesh, radius, ventFrom, MODEL_COLORS.steelDark, true, BODY_SEGMENTS);
  disc(mesh, radius, length, MODEL_COLORS.steelDark, true, BODY_SEGMENTS);
  for (const ring of eye.nozzleRings) {
    for (let index = 0; index < ring.count; index += 1) {
      const [sin, cos] = sinCos(ring.turnedDeg + (360 * index) / ring.count);
      nozzle(
        mesh,
        ring.radiusM * sin,
        ring.radiusM * cos,
        eye.nozzleExitRadiusM,
        eye.nozzleLengthM,
        0,
        8,
      );
    }
  }
  const fin = eye.gridFin;
  slabs(
    mesh,
    fin.atDeg,
    {
      fromM: fin.fromBaseM,
      toM: fin.fromBaseM + fin.thickM,
      inner: radius - 0.2,
      outer: radius + fin.reachM,
      width: fin.widthM,
    },
    [MODEL_COLORS.steelDark, MODEL_COLORS.steelDark, MODEL_COLORS.engine],
  );
  return mesh;
}

function ship(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = STARSHIP;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  // A tangent ogive from the tanks to a slightly blunt tip.
  const ogiveLength = length - eye.noseFromM + eye.noseCutM;
  const rho = (radius * radius + ogiveLength * ogiveLength) / (2 * radius);
  const profile: ProfilePoint[] = [
    [radius, 0],
    [radius, eye.noseFromM],
  ];
  const noseRings = 9;
  for (let ring = 1; ring <= noseRings; ring += 1) {
    const along = ((length - eye.noseFromM) * ring) / noseRings;
    profile.push([
      Math.max(Math.sqrt(rho * rho - along * along) - (rho - radius), 0),
      eye.noseFromM + along,
    ]);
  }
  const radiusAt = (alongM: number): number => {
    for (let index = 1; index < profile.length; index += 1) {
      const [r0, y0] = profile[index - 1] ?? [0, 0];
      const [r1, y1] = profile[index] ?? [0, 0];
      if (alongM >= y0 && alongM <= y1) {
        return y1 > y0 ? r0 + ((r1 - r0) * (alongM - y0)) / (y1 - y0) : r0;
      }
    }
    return 0;
  };

  // The heat shield on the windward side, and steel round the rest.
  lathe(
    mesh,
    profile,
    MODEL_COLORS.shield,
    13,
    -eye.shieldReachDeg,
    eye.shieldReachDeg,
  );
  lathe(
    mesh,
    profile,
    MODEL_COLORS.steel,
    11,
    eye.shieldReachDeg,
    360 - eye.shieldReachDeg,
  );
  const [tipRadius, tipAlong] = profile.at(-1) ?? [0, length];
  disc(mesh, tipRadius, tipAlong, MODEL_COLORS.shield, true, 12);

  // The engines, inside the skirt: sea-level ones in the middle and
  // vacuum ones, with their wider nozzles, between them and the skirt.
  disc(
    mesh,
    radius,
    eye.enginePlateM,
    MODEL_COLORS.engine,
    false,
    BODY_SEGMENTS,
  );
  const engines = [
    { ...eye.seaLevelNozzle, count: sourced.seaLevelEngines.value, turn: 0 },
    { ...eye.vacuumNozzle, count: sourced.vacuumEngines.value, turn: 60 },
  ];
  for (const { ringRadiusM, exitRadiusM, count, turn } of engines) {
    for (let index = 0; index < count; index += 1) {
      const [sin, cos] = sinCos(turn + (360 * index) / count);
      nozzle(
        mesh,
        ringRadiusM * sin,
        ringRadiusM * cos,
        exitRadiusM,
        eye.nozzleLengthM,
        eye.nozzleRimM,
        exitRadiusM > 1 ? 10 : 8,
      );
    }
  }

  // Four flaps: an aft one and a smaller forward one on each side. Their
  // windward faces carry the heat shield.
  for (const side of [1, -1]) {
    for (const flap of [eye.aftFlap, eye.forwardFlap]) {
      const rootFrom = radiusAt(flap.rootFromM) - 0.25;
      const rootTo = radiusAt(flap.rootToM) - 0.25;
      const outline: readonly (readonly [number, number])[] = [
        [side * rootFrom, flap.rootFromM],
        [side * (rootFrom + flap.spanM), flap.tipFromM],
        [side * (rootTo + flap.spanM * 0.85), flap.tipToM],
        [side * rootTo, flap.rootToM],
      ];
      const face = (z: number, reversed: boolean): Quad => {
        const corners = outline.map(([x, y]): Triple => [x, y, z]);
        if (reversed) corners.reverse();
        return corners as unknown as Quad;
      };
      // Counterclockwise as seen from the windward side, on either side.
      const windward = -flap.leewardM + flap.thickM / 2;
      const leeward = -flap.leewardM - flap.thickM / 2;
      solid(mesh, face(windward, side < 0), face(leeward, side < 0), [
        MODEL_COLORS.shield,
        MODEL_COLORS.steel,
        MODEL_COLORS.steelDark,
      ]);
    }
  }
  return mesh;
}

// SLS Block 1 and Orion, as flown on Artemis I and II: the same simple
// shapes, white, orange and gray where the vehicles are, and nothing
// painted on them. A model's base, at y = 0, is the rims of its nozzles,
// or the crew module's heat shield where it has none.

/**
 * A nozzle with its opening closed by a dark disc, so that it reads as a
 * nozzle from below too, where only its outside would show.
 */
function nozzleWithExit(
  mesh: Mesh,
  x: number,
  z: number,
  exitRadiusM: number,
  lengthM: number,
  segments: number,
  color: Triple = MODEL_COLORS.engine,
): void {
  nozzle(mesh, x, z, exitRadiusM, lengthM, 0, segments, color);
  const normal: Triple = [0, -1, 0];
  const middle = mesh.vertex([x, 0, z], normal, MODEL_COLORS.vent);
  const rim: number[] = [];
  for (let step = 0; step < segments; step += 1) {
    const [sin, cos] = sinCos((360 * step) / segments);
    rim.push(
      mesh.vertex(
        [x + exitRadiusM * sin, 0, z + exitRadiusM * cos],
        normal,
        MODEL_COLORS.vent,
      ),
    );
  }
  for (let step = 0; step < segments; step += 1) {
    mesh.triangle(middle, rim[(step + 1) % segments] ?? 0, rim[step] ?? 0);
  }
}

/** One solid rocket booster: two are flown, and this model serves both. */
function slsSolidRocketBooster(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = SLS_SOLID_ROCKET_BOOSTER;
  const colors = SLS_ORION_COLORS;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  nozzleWithExit(mesh, 0, 0, eye.nozzleExitRadiusM, eye.nozzleLengthM, 16);
  disc(
    mesh,
    eye.aftSkirtFootRadiusM,
    eye.aftSkirtFootM,
    colors.gray,
    false,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [eye.aftSkirtFootRadiusM, eye.aftSkirtFootM],
      [radius, eye.aftSkirtTopM],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  // The motor case: its segments, end to end, with a band at each joint.
  const segments = sourced.segments.value;
  const segmentM = (eye.forwardSkirtFromM - eye.aftSkirtTopM) / segments;
  for (let index = 0; index < segments; index += 1) {
    const from = eye.aftSkirtTopM + segmentM * index;
    const to = from + segmentM;
    const half = eye.jointM / 2;
    lathe(
      mesh,
      [
        [radius, index === 0 ? from : from + half],
        [radius, index === segments - 1 ? to : to - half],
      ],
      colors.white,
      BODY_SEGMENTS,
    );
    if (index > 0) {
      lathe(
        mesh,
        [
          [radius, from - half],
          [radius, from + half],
        ],
        colors.joint,
        BODY_SEGMENTS,
      );
    }
  }
  // The forward skirt, the frustum and the nose cone.
  lathe(
    mesh,
    [
      [radius, eye.forwardSkirtFromM],
      [radius, eye.frustumFromM],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius, eye.frustumFromM],
      [eye.noseFromRadiusM, eye.noseFromM],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [eye.noseFromRadiusM, eye.noseFromM],
      [eye.tipRadiusM, length],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  // As many sides as the nose, so that no crack opens between them.
  disc(mesh, eye.tipRadiusM, length, colors.white, true, BODY_SEGMENTS);
  return mesh;
}

/** The core stage, with its four RS-25 engines. */
function slsCoreStage(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = SLS_CORE_STAGE;
  const colors = SLS_ORION_COLORS;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  const engines = sourced.engines.value;
  for (let index = 0; index < engines; index += 1) {
    const [sin, cos] = sinCos(eye.turnedDeg + (360 * index) / engines);
    nozzleWithExit(
      mesh,
      eye.engineRingRadiusM * sin,
      eye.engineRingRadiusM * cos,
      sourced.nozzleExitDiameterM.value / 2,
      sourced.nozzleLengthM.value,
      12,
    );
  }
  disc(
    mesh,
    eye.boatTailFromRadiusM,
    eye.boatTailFromM,
    colors.gray,
    false,
    BODY_SEGMENTS,
  );
  // The boat-tail and the engine section, white; the tanks, orange.
  lathe(
    mesh,
    [
      [eye.boatTailFromRadiusM, eye.boatTailFromM],
      [radius, eye.engineSectionFromM],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius, eye.engineSectionFromM],
      [radius, eye.tanksFromM],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius, eye.tanksFromM],
      [radius, length],
    ],
    colors.orange,
    BODY_SEGMENTS,
  );
  return mesh;
}

/**
 * The launch vehicle stage adapter on the core stage's top: a cone from the
 * core stage's width to its own top's. Its opening, where the ICPS stands
 * in it until the core stage separates, is closed by a dark disc, so that
 * it reads as an opening once the ICPS has gone.
 */
function slsLaunchVehicleStageAdapter(): Mesh {
  const mesh = new Mesh();
  const { sourced } = SLS_LAUNCH_VEHICLE_STAGE_ADAPTER;
  const from = SLS_CORE_STAGE.sourced.lengthM.value;
  const to = from + sourced.heightM.value;
  const topRadius = sourced.topDiameterM.value / 2;
  lathe(
    mesh,
    [
      [sourced.bottomDiameterM.value / 2, from],
      [topRadius, to],
    ],
    SLS_ORION_COLORS.orange,
    BODY_SEGMENTS,
  );
  disc(mesh, topRadius, to, MODEL_COLORS.vent, true, BODY_SEGMENTS);
  return mesh;
}

/**
 * Part of an ellipse's outline about the Y axis, as a profile from
 * `fromDeg` toward `toDeg`, where -90 is its lowest point and 90 its
 * highest. Its poles are left out, each to be closed by a flat disc, so
 * that no triangle has no area.
 */
function ellipse(
  radiusM: number,
  halfHeightM: number,
  middleM: number,
  fromDeg: number,
  toDeg: number,
  steps: number,
): ProfilePoint[] {
  const profile: ProfilePoint[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const [sin, cos] = sinCos(fromDeg + ((toDeg - fromDeg) * step) / steps);
    profile.push([radiusM * cos, middleM + halfHeightM * sin]);
  }
  return profile;
}

/** The ICPS, with its RL10's nozzle extension out. */
function slsIcps(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = SLS_ICPS;
  const colors = SLS_ORION_COLORS;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  // The engine: its nozzle extension, a flat ring across the extension's
  // top around the engine's narrower body, and the body, reaching up to the
  // oxygen tank, with as many sides as the ring, so that no crack opens
  // between them.
  const extensionTopRadius =
    eye.engineBodyRadiusM * eye.nozzleExtensionTopPerBody;
  lathe(
    mesh,
    [
      [sourced.nozzleExitDiameterM.value / 2, 0],
      [extensionTopRadius, eye.nozzleExtensionM],
    ],
    colors.engine,
    16,
  );
  lathe(
    mesh,
    [
      [extensionTopRadius, eye.nozzleExtensionM],
      [eye.engineBodyRadiusM, eye.nozzleExtensionM],
    ],
    colors.engine,
    16,
  );
  disc(
    mesh,
    sourced.nozzleExitDiameterM.value / 2,
    0,
    MODEL_COLORS.vent,
    false,
    16,
  );
  lathe(
    mesh,
    [
      [eye.engineBodyRadiusM, eye.nozzleExtensionM],
      [eye.engineBodyRadiusM, sourced.engineLengthM.value],
    ],
    colors.engine,
    16,
  );
  // The oxygen tank, an oblate spheroid under the hydrogen tank.
  const oxygenTank = ellipse(
    sourced.oxygenTankDiameterM.value / 2,
    eye.oxygenTankHeightM / 2,
    eye.oxygenTankMiddleM,
    -eye.oxygenTankReachDeg,
    eye.oxygenTankReachDeg,
    eye.oxygenTankSteps,
  );
  lathe(mesh, oxygenTank, colors.gray, 20);
  for (const [[poleRadius, poleAlong], towardNose] of [
    [oxygenTank[0] ?? [0, 0], false],
    [oxygenTank.at(-1) ?? [0, 0], true],
  ] as const) {
    disc(mesh, poleRadius, poleAlong, colors.gray, towardNose, 20);
  }
  // The hydrogen tank: its aft dome, then the cylinder to the top.
  const hydrogenDome = ellipse(
    radius,
    eye.hydrogenTankFromM - eye.hydrogenDomeFromM,
    eye.hydrogenTankFromM,
    -eye.hydrogenDomeReachDeg,
    0,
    eye.hydrogenDomeSteps,
  );
  lathe(mesh, hydrogenDome, colors.white, BODY_SEGMENTS);
  const [domeRadius, domeAlong] = hydrogenDome[0] ?? [0, 0];
  disc(mesh, domeRadius, domeAlong, colors.white, false, BODY_SEGMENTS);
  lathe(
    mesh,
    [
      [radius, eye.hydrogenTankFromM],
      [radius, length],
    ],
    colors.white,
    BODY_SEGMENTS,
  );
  disc(mesh, radius, length, colors.white, true, BODY_SEGMENTS);
  return mesh;
}

/**
 * The Orion stage adapter on the ICPS's top: a short ring, wider than the
 * stage, closed underneath where it overhangs the stage and on top by its
 * diaphragm.
 */
function slsOrionStageAdapter(): Mesh {
  const mesh = new Mesh();
  const { sourced } = SLS_ORION_STAGE_ADAPTER;
  const from = SLS_ICPS.sourced.lengthM.value;
  const to = from + sourced.heightM.value;
  const radius = sourced.diameterM.value / 2;
  lathe(
    mesh,
    [
      [radius, from],
      [radius, to],
    ],
    SLS_ORION_COLORS.white,
    BODY_SEGMENTS,
  );
  disc(mesh, radius, from, SLS_ORION_COLORS.gray, false, BODY_SEGMENTS);
  disc(mesh, radius, to, SLS_ORION_COLORS.gray, true, BODY_SEGMENTS);
  return mesh;
}

/** Orion's crew module, with the lowest point of its heat shield at `baseM`. */
function crewModule(mesh: Mesh, baseM: number): void {
  const { sourced, judgedByEye: eye } = ORION_CREW_MODULE;
  const colors = SLS_ORION_COLORS;
  const radius = sourced.diameterM.value / 2;
  const rim = radius - eye.shoulderM;
  // The heat shield, white, bulging below its rim, flat in its middle, and
  // its rounded shoulder.
  const flat = eye.heatShieldFlatShare;
  const heatShield: ProfilePoint[] = [flat, ...eye.heatShieldShares].map(
    (share) => [
      rim * share,
      baseM +
        (eye.heatShieldBulgeM * (share * share - flat * flat)) /
          (1 - flat * flat),
    ],
  );
  heatShield.push([radius, baseM + eye.heatShieldBulgeM + eye.shoulderM]);
  lathe(mesh, heatShield, colors.white, BODY_SEGMENTS);
  disc(mesh, rim * flat, baseM, colors.white, false, BODY_SEGMENTS);
  // The back shell: its side, at the sourced angle to the base, then the
  // forward bulkhead and the docking tunnel.
  const sideFromM = eye.heatShieldBulgeM + eye.shoulderM;
  const [sin, cos] = sinCos(90 - sourced.sideDeg.value);
  const sideTopRadius = radius - (sin / cos) * (eye.sideToM - sideFromM);
  lathe(
    mesh,
    [
      [radius, baseM + sideFromM],
      [sideTopRadius, baseM + eye.sideToM],
    ],
    colors.backshell,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [sideTopRadius, baseM + eye.sideToM],
      [eye.tunnelRadiusM, baseM + eye.tunnelFromM],
    ],
    colors.backshell,
    BODY_SEGMENTS,
  );
  // The tunnel has as many sides as the bulkhead it stands in, so that no
  // crack opens between them.
  const top = baseM + sourced.lengthM.value;
  lathe(
    mesh,
    [
      [eye.tunnelRadiusM, baseM + eye.tunnelFromM],
      [eye.tunnelRadiusM, top],
    ],
    colors.gray,
    BODY_SEGMENTS,
  );
  disc(mesh, eye.tunnelRadiusM, top, colors.gray, true, BODY_SEGMENTS);
}

/** The crew module alone, as it flies after leaving the service module. */
function orionCrewModule(): Mesh {
  const mesh = new Mesh();
  crewModule(mesh, 0);
  return mesh;
}

/**
 * Orion's service module with the crew module on it, and no wings: the
 * main engine, the module, the crew module adapter flaring to the rim of
 * the heat shield, and the crew module.
 */
function orionModules(mesh: Mesh): void {
  const { sourced, judgedByEye: eye } = ORION_SERVICE_MODULE;
  const crew = ORION_CREW_MODULE;
  const colors = SLS_ORION_COLORS;
  const radius = sourced.diameterM.value / 2;
  const height = sourced.heightM.value;
  // The main engine, and the module above it.
  nozzleWithExit(mesh, 0, 0, eye.nozzleExitRadiusM, eye.nozzleLengthM, 12);
  disc(mesh, radius, eye.nozzleLengthM, colors.gray, false, BODY_SEGMENTS);
  lathe(
    mesh,
    [
      [radius, eye.nozzleLengthM],
      [radius, height],
    ],
    colors.serviceModule,
    BODY_SEGMENTS,
  );
  // The crew module adapter, flaring to the rim of the heat shield, and the
  // crew module on it.
  const crewBase = height + eye.adapterM;
  lathe(
    mesh,
    [
      [radius, height],
      [
        crew.sourced.diameterM.value / 2 - crew.judgedByEye.shoulderM,
        crewBase + crew.judgedByEye.heatShieldBulgeM,
      ],
    ],
    colors.gray,
    BODY_SEGMENTS,
  );
  crewModule(mesh, crewBase);
}

/**
 * Orion with its service module and the four solar array wings out, as it
 * is in flight, after its wings deploy.
 */
function orion(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = ORION_SERVICE_MODULE;
  const colors = SLS_ORION_COLORS;
  const radius = sourced.diameterM.value / 2;
  orionModules(mesh);
  // The wings, flat, each a boom and its panels, cells toward the nose.
  const panels = sourced.panelsPerWing.value;
  const panelM = sourced.panelM.value;
  const rootM = radius + eye.wingRootGapM;
  const panelsFromM = rootM + sourced.wingLengthM.value - panels * panelM;
  const top = eye.wingAlongM + eye.wingThickM / 2;
  const bottom = eye.wingAlongM - eye.wingThickM / 2;
  for (const deg of eye.wingsAtDeg.slice(0, sourced.wings.value)) {
    const [sin, cos] = sinCos(deg);
    const at = (across: number, along: number, out: number): Triple => [
      across * cos + out * sin,
      along,
      out * cos - across * sin,
    ];
    // Counterclockwise as seen from the nose.
    const slab = (inner: number, outer: number, half: number) => {
      const face = (along: number): Quad => [
        at(-half, along, outer),
        at(half, along, outer),
        at(half, along, inner),
        at(-half, along, inner),
      ];
      return [face(top), face(bottom)] as const;
    };
    const [boomTop, boomBottom] = slab(
      radius - eye.boomInsetM,
      panelsFromM,
      eye.boomWidthM / 2,
    );
    solid(mesh, boomTop, boomBottom, [
      colors.wingBack,
      colors.wingBack,
      colors.wingBack,
    ]);
    for (let index = 0; index < panels; index += 1) {
      const [panelTop, panelBottom] = slab(
        panelsFromM + panelM * index + eye.panelGapM,
        panelsFromM + panelM * (index + 1),
        panelM / 2,
      );
      solid(mesh, panelTop, panelBottom, [
        colors.cells,
        colors.wingBack,
        colors.wingBack,
      ]);
    }
  }
  return mesh;
}

/**
 * Orion with its wings stowed, folded against the service module, from the
 * launch abort system's jettison until they deploy: the same modules as
 * `orion()`, and each wing a slab against the module's side, pointing the
 * way it will deploy.
 */
function orionStowed(): Mesh {
  const mesh = new Mesh();
  const module = ORION_SERVICE_MODULE;
  const { sourced, judgedByEye: eye } = ORION_STOWED;
  const radius = module.sourced.diameterM.value / 2;
  orionModules(mesh);
  slabs(
    mesh,
    module.judgedByEye.wingsAtDeg.slice(0, module.sourced.wings.value),
    {
      fromM: eye.fromM,
      toM: eye.toM,
      inner: radius - eye.insetM,
      outer: sourced.diameterM.value / 2,
      width: module.sourced.panelM.value,
    },
    [
      SLS_ORION_COLORS.wingBack,
      SLS_ORION_COLORS.wingBack,
      SLS_ORION_COLORS.wingBack,
    ],
  );
  return mesh;
}

/**
 * Orion at launch, until the launch abort system's jettison: the main
 * engine's nozzle below; the service module's fairing panels, one cylinder,
 * narrowing at the top to the abort system's fairing; the fairing, an
 * ogive over the crew module; and the tower on it, the abort motor with its
 * manifold and four nozzles, the attitude control motor, the jettison motor
 * and the nose cone. The modules inside are hidden, and left out.
 */
function orionLaunch(): Mesh {
  const mesh = new Mesh();
  const module = ORION_SERVICE_MODULE;
  const crew = ORION_CREW_MODULE;
  const { sourced, judgedByEye: eye } = ORION_LAUNCH;
  const colors = SLS_ORION_COLORS;
  const panelsFrom = module.judgedByEye.nozzleLengthM;
  const panelsRadius = eye.panelsDiameterM / 2;
  const crewBase = module.sourced.heightM.value + module.judgedByEye.adapterM;
  const fairingFrom =
    crewBase + crew.judgedByEye.heatShieldBulgeM + crew.judgedByEye.shoulderM;
  const fairingRadius =
    crew.sourced.diameterM.value / 2 + eye.fairingClearanceM;
  const fairingTo = fairingFrom + eye.fairingLengthM;
  nozzleWithExit(
    mesh,
    0,
    0,
    module.judgedByEye.nozzleExitRadiusM,
    module.judgedByEye.nozzleLengthM,
    12,
  );
  disc(mesh, panelsRadius, panelsFrom, colors.gray, false, BODY_SEGMENTS);
  // The panels, then the abort system's fairing, in one outline.
  const fairing: ProfilePoint[] = [
    [panelsRadius, panelsFrom],
    [panelsRadius, crewBase],
    [fairingRadius, fairingFrom],
    ...ogive(fairingRadius, fairingFrom, fairingTo, eye.fairingCutM, 9),
  ];
  lathe(mesh, fairing, colors.white, BODY_SEGMENTS);
  const [fairingTopRadius] = fairing.at(-1) ?? [0, fairingTo];
  disc(mesh, fairingTopRadius, fairingTo, colors.white, true, BODY_SEGMENTS);
  // The tower: the abort motor's case up to its manifold, then the
  // manifold, the attitude control motor, the jettison motor and the nose
  // cone, each as many sides as the next, closed where it steps in or out.
  const caseRadius = sourced.abortMotorDiameterM.value / 2;
  const motorTo = fairingTo + sourced.abortMotorLengthM.value;
  const manifoldFrom = motorTo - eye.manifoldM;
  const attitudeTo = motorTo + eye.attitudeMotorM;
  const jettisonTo = attitudeTo + eye.jettisonMotorM;
  const tip = ORION_LAUNCH_LENGTH_M;
  const tower: readonly (readonly [number, number, number])[] = [
    [caseRadius, fairingTo, manifoldFrom],
    [eye.manifoldRadiusM, manifoldFrom, motorTo],
    [eye.attitudeMotorRadiusM, motorTo, attitudeTo],
    [eye.jettisonMotorRadiusM, attitudeTo, jettisonTo],
  ];
  for (const [index, [radius, from, to]] of tower.entries()) {
    // The abort motor's case has a ring at its middle too, where nothing
    // else is, so that its sourced width can be checked there.
    const profile: ProfilePoint[] =
      index === 0
        ? [
            [radius, from],
            [radius, (from + to) / 2],
            [radius, to],
          ]
        : [
            [radius, from],
            [radius, to],
          ];
    const color = index === 1 ? colors.gray : colors.white;
    lathe(mesh, profile, color, 16);
    const [below] = tower[index - 1] ?? [fairingTopRadius];
    const [above] = tower[index + 1] ?? [eye.jettisonMotorRadiusM];
    // A step out from below is closed underneath, and a step in above it
    // on top.
    if (radius > below) disc(mesh, radius, from, color, false, 16);
    if (radius > above) disc(mesh, radius, to, color, true, 16);
  }
  lathe(
    mesh,
    [
      [eye.jettisonMotorRadiusM, jettisonTo],
      [eye.tipRadiusM, tip],
    ],
    colors.white,
    16,
  );
  disc(mesh, eye.tipRadiusM, tip, colors.white, true, 16);
  // The abort motor's four nozzles, hanging below the manifold, pointing
  // back.
  const nozzles = sourced.abortMotorNozzles.value;
  for (let index = 0; index < nozzles; index += 1) {
    const [sin, cos] = sinCos(45 + (360 * index) / nozzles);
    nozzle(
      mesh,
      eye.nozzleRingRadiusM * sin,
      eye.nozzleRingRadiusM * cos,
      eye.nozzleExitRadiusM,
      eye.nozzleLengthM,
      manifoldFrom - eye.nozzleRimBelowManifoldM,
      8,
    );
  }
  return mesh;
}

// Falcon 9's booster and second stage, with its payload fairing.

/**
 * A tangent ogive from a cylinder of `radius`, starting `from` along the
 * vehicle and reaching `to`, cut `cut` short of its point: its profile, in
 * `rings` steps, without its first point.
 */
function ogive(
  radius: number,
  from: number,
  to: number,
  cut: number,
  rings: number,
): ProfilePoint[] {
  const length = to - from + cut;
  const rho = (radius * radius + length * length) / (2 * radius);
  const profile: ProfilePoint[] = [];
  for (let ring = 1; ring <= rings; ring += 1) {
    const along = ((to - from) * ring) / rings;
    profile.push([
      Math.max(Math.sqrt(rho * rho - along * along) - (rho - radius), 0),
      from + along,
    ]);
  }
  return profile;
}

/**
 * Slabs standing out from a round body at angles round it, each between
 * two heights: grid fins, between which is their thickness, or folded
 * legs, their length. `inner` and `outer` are how far from the middle each
 * reaches, and `width` how wide it is. Angles are measured from +Z toward
 * +X, as in `lathe`.
 */
function slabs(
  mesh: Mesh,
  atDeg: readonly number[],
  slab: {
    readonly fromM: number;
    readonly toM: number;
    readonly inner: number;
    readonly outer: number;
    readonly width: number;
  },
  colors: readonly [Triple, Triple, Triple],
): void {
  for (const deg of atDeg) {
    const [sin, cos] = sinCos(deg);
    // A point given across the slab and out from the middle, turned to
    // where the slab is.
    const at = (across: number, along: number, out: number): Triple => [
      across * cos + out * sin,
      along,
      out * cos - across * sin,
    ];
    const half = slab.width / 2;
    const face = (along: number): Quad => [
      at(-half, along, slab.inner),
      at(half, along, slab.inner),
      at(half, along, slab.outer),
      at(-half, along, slab.outer),
    ];
    // The face toward the base first: solid() takes its first quad
    // counterclockwise as seen from outside, and these corners go round
    // counterclockwise seen from below. Given the other way round, every
    // face of the slab faced into it, and with back faces hidden a fin
    // was drawn by its far inside walls, as Super Heavy's were until
    // 2026-11-18.
    solid(mesh, face(slab.fromM), face(slab.toM), colors);
  }
}

/**
 * A Falcon 9 first stage: with its interstage on top, as Falcon 9's booster
 * and Falcon Heavy's center core fly, or with a nose cone in its place, as
 * Falcon Heavy's side boosters do. Everything else is the same.
 */
function falcon9FirstStage(top: "interstage" | "nose cone"): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = FALCON_9_BOOSTER;
  const stageLength = sourced.stageLengthM.value;
  const length =
    top === "interstage"
      ? sourced.lengthM.value
      : stageLength + FALCON_HEAVY.judgedByEye.sideBoosterNoseConeM;
  const radius = sourced.diameterM.value / 2;
  // The stage, painted, above the plate the engines hang from; the
  // interstage, black, above it, closed at the top, or a painted nose
  // cone.
  lathe(
    mesh,
    [
      [radius, eye.enginePlateM],
      [radius, stageLength],
    ],
    MODEL_COLORS.paint,
    BODY_SEGMENTS,
  );
  const noseCone: ProfilePoint[] = [
    [radius, stageLength],
    ...ogive(
      radius,
      stageLength,
      length,
      FALCON_HEAVY.judgedByEye.sideBoosterNoseCutM,
      9,
    ),
  ];
  if (top === "interstage") {
    lathe(
      mesh,
      [
        [radius, stageLength],
        [radius, length],
      ],
      MODEL_COLORS.black,
      BODY_SEGMENTS,
    );
  } else {
    lathe(mesh, noseCone, MODEL_COLORS.paint, BODY_SEGMENTS);
  }
  // The plate in the darker steel, so that the engines show against it.
  disc(
    mesh,
    radius,
    eye.enginePlateM,
    MODEL_COLORS.steelDark,
    false,
    BODY_SEGMENTS,
  );
  if (top === "interstage") {
    disc(mesh, radius, length, MODEL_COLORS.vent, true, BODY_SEGMENTS);
  } else {
    const [tipRadius, tipAlong] = noseCone.at(-1) ?? [0, length];
    disc(mesh, tipRadius, tipAlong, MODEL_COLORS.paint, true, 12);
  }
  // Nine engines: one in the middle, eight round it.
  const ring = sourced.engines.value - 1;
  const places: (readonly [number, number])[] = [[0, 0]];
  for (let index = 0; index < ring; index += 1) {
    const [sin, cos] = sinCos((360 * index) / ring);
    places.push([eye.nozzleRingRadiusM * sin, eye.nozzleRingRadiusM * cos]);
  }
  for (const [x, z] of places) {
    nozzleWithExit(mesh, x, z, eye.nozzleExitRadiusM, eye.nozzleLengthM, 8);
  }
  const fin = eye.gridFin;
  const finFromM =
    top === "interstage"
      ? fin.fromBaseM
      : FALCON_HEAVY.judgedByEye.sideBoosterGridFinFromBaseM;
  slabs(
    mesh,
    fin.atDeg.slice(0, sourced.gridFins.value),
    {
      fromM: finFromM,
      toM: finFromM + fin.thickM,
      inner: radius - 0.1,
      outer: radius + fin.reachM,
      width: fin.widthM,
    },
    [MODEL_COLORS.steelDark, MODEL_COLORS.steelDark, MODEL_COLORS.engine],
  );
  const leg = eye.landingLeg;
  slabs(
    mesh,
    leg.atDeg.slice(0, sourced.landingLegs.value),
    {
      fromM: leg.fromM,
      toM: leg.toM,
      inner: radius - 0.05,
      outer: radius + leg.standsOffM,
      width: leg.widthM,
    },
    [MODEL_COLORS.black, MODEL_COLORS.black, MODEL_COLORS.black],
  );
  return mesh;
}

/** The Falcon 9 second stage, bare: its engine below its tank. */
function falcon9SecondStage(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = FALCON_9_SECOND_STAGE;
  const length = sourced.lengthM.value;
  const radius = sourced.diameterM.value / 2;
  const tankFrom = FALCON_9_STAGE_IN_INTERSTAGE_M;
  lathe(
    mesh,
    [
      [radius, tankFrom],
      [radius, length],
    ],
    MODEL_COLORS.paint,
    BODY_SEGMENTS,
  );
  disc(mesh, radius, tankFrom, MODEL_COLORS.steelDark, false, BODY_SEGMENTS);
  disc(mesh, radius, length, MODEL_COLORS.steelDark, true, BODY_SEGMENTS);
  lathe(
    mesh,
    [
      [eye.engineRadiusM, eye.nozzleLengthM],
      [eye.engineRadiusM, tankFrom],
    ],
    MODEL_COLORS.engine,
    12,
  );
  // The bell in the darker steel, not an engine's near black, so that the
  // bare stage on a black sky reads as a stage with a nozzle, not a stub;
  // its opening keeps the dark disc.
  nozzleWithExit(
    mesh,
    0,
    0,
    eye.nozzleExitRadiusM,
    eye.nozzleLengthM,
    16,
    MODEL_COLORS.steelDark,
  );
  return mesh;
}

/** Falcon 9's payload fairing, on the second stage's top. */
function falcon9Fairing(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = FALCON_9_SECOND_STAGE;
  const from = sourced.lengthM.value;
  const to = from + sourced.fairingLengthM.value;
  const stageRadius = sourced.diameterM.value / 2;
  const radius = sourced.fairingDiameterM.value / 2;
  const cylinderFrom = from + eye.fairingFlareM;
  const noseFrom = cylinderFrom + eye.fairingCylinderM;
  const profile: ProfilePoint[] = [
    [stageRadius, from],
    [radius, cylinderFrom],
    [radius, noseFrom],
    ...ogive(radius, noseFrom, to, eye.fairingNoseCutM, 9),
  ];
  lathe(mesh, profile, MODEL_COLORS.paint, BODY_SEGMENTS);
  const [tipRadius, tipAlong] = profile.at(-1) ?? [0, to];
  disc(mesh, tipRadius, tipAlong, MODEL_COLORS.paint, true, 12);
  return mesh;
}

/**
 * The Nancy Grace Roman Space Telescope, deployed,
 * from NASA's published figures (ROMAN in vehicle-dimensions.ts): the bus
 * at the base, the barrel to the aperture, the aperture cover open above it
 * on the Sun side, the six panels of the solar array on the Sun side (+Z),
 * and the high-gain antenna beside the bus. Its long axis, +Y, is the
 * telescope's, toward the aperture.
 */
function roman(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = ROMAN;
  const colors = ROMAN_COLORS;
  const length = sourced.lengthM.value;
  const radius = eye.barrelRadiusM;
  const wall = 0.04;
  // The bus, a short six-sided box.
  lathe(
    mesh,
    [
      [eye.busRadiusM, 0],
      [eye.busRadiusM, eye.busHeightM],
    ],
    colors.bus,
    6,
  );
  disc(mesh, eye.busRadiusM, 0, colors.bus, false, 6);
  disc(mesh, eye.busRadiusM, eye.busHeightM, colors.bus, true, 6);
  // The barrel, open at the top: its outside, its rim, its inside down to
  // the dark opening.
  lathe(
    mesh,
    [
      [radius, eye.busHeightM],
      [radius, eye.barrelTopM],
    ],
    colors.barrel,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius, eye.barrelTopM],
      [radius - wall, eye.barrelTopM],
    ],
    colors.barrel,
    BODY_SEGMENTS,
  );
  lathe(
    mesh,
    [
      [radius - wall, eye.barrelTopM],
      [radius - wall, eye.barrelTopM - eye.apertureDepthM],
    ],
    colors.opening,
    BODY_SEGMENTS,
  );
  disc(
    mesh,
    radius - wall,
    eye.barrelTopM - eye.apertureDepthM,
    colors.opening,
    true,
    BODY_SEGMENTS,
  );
  // The aperture cover, open: a half tube on the Sun side, from the rim to
  // the sourced length, its outside, its top edge and its inside.
  const half = BODY_SEGMENTS / 2;
  lathe(
    mesh,
    [
      [radius, eye.barrelTopM],
      [radius, length],
    ],
    colors.barrel,
    half,
    -90,
    90,
  );
  lathe(
    mesh,
    [
      [radius, length],
      [radius - wall, length],
    ],
    colors.barrel,
    half,
    -90,
    90,
  );
  lathe(
    mesh,
    [
      [radius - wall, length],
      [radius - wall, eye.barrelTopM],
    ],
    colors.barrel,
    half,
    -90,
    90,
  );
  // The solar array: three columns of two panels, each panel 2 m across
  // and 3 m along, cells to the Sun. The middle column is flat; the outer
  // two turn back so that the three span the sourced width.
  const [across, along] = sourced.panelM.value;
  const front = radius + eye.arrayStandoffM;
  const cos = (sourced.widthM.value - across) / (2 * across);
  const sin = Math.sqrt(1 - cos * cos);
  // Each column by its left edge, seen from the front, and the way across.
  const columns: readonly (readonly [Triple, Triple])[] = [
    [
      [-across / 2 - across * cos, 0, front - across * sin],
      [cos, 0, sin],
    ],
    [
      [-across / 2, 0, front],
      [1, 0, 0],
    ],
    [
      [across / 2, 0, front],
      [cos, 0, -sin],
    ],
  ];
  const rows = sourced.panels.value / columns.length;
  const gap = 0.04;
  for (const [edge, way] of columns) {
    // The front faces a × Y, out of the array.
    const out: Triple = [-way[2], 0, way[0]];
    for (let row = 0; row < rows; row += 1) {
      const from = eye.arrayFromM + along * row + gap / 2;
      const to = eye.arrayFromM + along * (row + 1) - gap / 2;
      const corner = (by: number, height: number, back: number): Triple => [
        edge[0] + way[0] * by - out[0] * back,
        height,
        edge[2] + way[2] * by - out[2] * back,
      ];
      const face = (back: number): Quad => [
        corner(0, from, back),
        corner(across, from, back),
        corner(across, to, back),
        corner(0, to, back),
      ];
      solid(mesh, face(0), face(eye.panelThickM), [
        colors.cells,
        colors.panelBack,
        colors.panelBack,
      ]);
    }
  }
  // The high-gain antenna: a boom from the bus, and the dish under it,
  // opening toward the base.
  const [dishX, rimM, dishZ] = eye.antennaAtM;
  const dishRadius = sourced.antennaDiameterM.value / 2;
  const depth = eye.antennaDepthM;
  slabs(
    mesh,
    [180],
    {
      fromM: rimM + depth - 0.06,
      toM: rimM + depth + 0.06,
      inner: eye.busRadiusM - 0.1,
      outer: -dishZ,
      width: 0.12,
    },
    [colors.bus, colors.bus, colors.bus],
  );
  lathe(
    mesh,
    [
      [dishRadius, rimM],
      [dishRadius * 0.55, rimM + depth * 0.7],
      [dishRadius * 0.1, rimM + depth],
    ],
    colors.dish,
    16,
    0,
    360,
    [dishX, dishZ],
  );
  lathe(
    mesh,
    [
      [dishRadius * 0.1, rimM + depth - wall],
      [dishRadius * 0.55, rimM + depth * 0.7 - wall],
      [dishRadius - wall, rimM],
    ],
    colors.dish,
    16,
    0,
    360,
    [dishX, dishZ],
  );
  return mesh;
}

/**
 * The names of the stage adapters' nodes: each in the file of the stage it
 * stays on, and drawn with it throughout.
 */
export const LAUNCH_VEHICLE_STAGE_ADAPTER_NODE_NAME =
  "launch vehicle stage adapter";
export const ORION_STAGE_ADAPTER_NODE_NAME = "Orion stage adapter";

/**
 * Dragon: its trunk, 3.7 m across, with solar cells over half its side,
 * and the capsule on it, white, its heat shield underneath.
 */
function dragon(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = DRAGON;
  const trunkTop = sourced.lengthM.value - sourced.capsuleLengthM.value;
  const trunkRadius = sourced.trunkWidthM.value / 2;
  const trunk: ProfilePoint[] = [
    [trunkRadius, 0],
    [trunkRadius, trunkTop],
  ];
  const reach = eye.solarCellsReachDeg;
  lathe(mesh, trunk, MODEL_COLORS.steelDark, 12, -reach, reach);
  lathe(mesh, trunk, MODEL_COLORS.paint, 12, reach, 360 - reach);
  // The trunk's bottom, in its light paint, sunk 1 m into the trunk:
  // CesiumJS draws a model's dark edge by pushing its faces out a pixel
  // along their normals, and a bottom level with the trunk's rim pushed a
  // broken dark line onto the stage below the seam. Sunk, its edge lies
  // inside the trunk's walls, at the slider's start (where 1 m is about
  // 2 pixels) and above.
  disc(mesh, trunkRadius, 1, MODEL_COLORS.paint, false, BODY_SEGMENTS);
  const capsule: ProfilePoint[] = eye.capsuleProfile.map(([radius, along]) => [
    radius,
    trunkTop + along,
  ]);
  lathe(mesh, capsule, MODEL_COLORS.paint, BODY_SEGMENTS);
  const [baseRadius] = capsule[0] ?? [0, 0];
  disc(mesh, baseRadius, trunkTop, MODEL_COLORS.black, false, BODY_SEGMENTS);
  const [tipRadius, tipAlong] = capsule.at(-1) ?? [0, 0];
  disc(mesh, tipRadius, tipAlong, MODEL_COLORS.paint, true, 12);
  return mesh;
}

/** A named part of a model, each a mesh of its own in the file. */
interface ModelPart {
  readonly name: string;
  readonly mesh: Mesh;
}

/**
 * The bytes of a binary glTF file holding a model's parts: one mesh, of one
 * primitive, for each, in a node of its own that bears its name. Their
 * buffers follow one another: each part's positions, normals, colors and
 * indices, in that order.
 */
function glb(parts: readonly ModelPart[]): Uint8Array {
  for (const { name, mesh } of parts) {
    if (mesh.positions.length / 3 >= 65_536) {
      throw new Error(
        `${name} has more vertices than a 16-bit index can name.`,
      );
    }
  }
  // glTF's numbers are little-endian. A typed array's are the machine's
  // own, so each is written through a DataView, which is told.
  const floats = (values: readonly number[]) => {
    const bytes = new Uint8Array(4 * values.length);
    const data = new DataView(bytes.buffer);
    values.forEach((value, index) => {
      data.setFloat32(4 * index, value, true);
    });
    return bytes;
  };
  const shorts = (values: readonly number[]) => {
    const bytes = new Uint8Array(2 * values.length);
    const data = new DataView(bytes.buffer);
    values.forEach((value, index) => {
      data.setUint16(2 * index, value, true);
    });
    return bytes;
  };
  const chunks = parts.flatMap(({ mesh }) => [
    floats(mesh.positions),
    floats(mesh.normals),
    new Uint8Array(mesh.colors),
    shorts(mesh.indices),
  ]);
  // Each chunk starts on a multiple of four bytes.
  const padded = (length: number) => Math.ceil(length / 4) * 4;
  const offsets: number[] = [];
  let binaryLength = 0;
  for (const chunk of chunks) {
    offsets.push(binaryLength);
    binaryLength += padded(chunk.length);
  }
  // What a glTF reader checks positions against: their least and greatest,
  // as the 32-bit numbers the file holds.
  const bounds = (mesh: Mesh, pick: (a: number, b: number) => number) =>
    [0, 1, 2].map((axis) => {
      let found = Math.fround(mesh.positions[axis] ?? 0);
      for (let index = axis; index < mesh.positions.length; index += 3) {
        found = pick(found, Math.fround(mesh.positions[index] ?? 0));
      }
      return found;
    });
  const view = (index: number, target: number) => ({
    buffer: 0,
    byteOffset: offsets[index] ?? 0,
    byteLength: chunks[index]?.length ?? 0,
    target,
  });
  const ARRAY_BUFFER = 34_962;
  const ELEMENT_ARRAY_BUFFER = 34_963;
  const FLOAT = 5126;
  const json = JSON.stringify({
    asset: {
      version: "2.0",
      generator: "Open Launch Tracker, packages/site/vehicle-model-files.ts",
    },
    scene: 0,
    scenes: [{ nodes: parts.map((_, index) => index) }],
    nodes: parts.map(({ name }, index) => ({ mesh: index, name })),
    meshes: parts.map(({ name }, index) => ({
      name,
      primitives: [
        {
          attributes: {
            POSITION: 4 * index,
            NORMAL: 4 * index + 1,
            COLOR_0: 4 * index + 2,
          },
          indices: 4 * index + 3,
          material: 0,
        },
      ],
    })),
    materials: [
      {
        name: "painted",
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
    accessors: parts.flatMap(({ mesh }, index) => {
      const vertices = mesh.positions.length / 3;
      return [
        {
          bufferView: 4 * index,
          componentType: FLOAT,
          count: vertices,
          type: "VEC3",
          min: bounds(mesh, Math.min),
          max: bounds(mesh, Math.max),
        },
        {
          bufferView: 4 * index + 1,
          componentType: FLOAT,
          count: vertices,
          type: "VEC3",
        },
        {
          bufferView: 4 * index + 2,
          // Unsigned bytes, read as shares of 255.
          componentType: 5121,
          normalized: true,
          count: vertices,
          type: "VEC4",
        },
        {
          bufferView: 4 * index + 3,
          // Unsigned 16-bit numbers.
          componentType: 5123,
          count: mesh.indices.length,
          type: "SCALAR",
        },
      ];
    }),
    bufferViews: parts.flatMap((_, index) => [
      view(4 * index, ARRAY_BUFFER),
      view(4 * index + 1, ARRAY_BUFFER),
      view(4 * index + 2, ARRAY_BUFFER),
      view(4 * index + 3, ELEMENT_ARRAY_BUFFER),
    ]),
    buffers: [{ byteLength: binaryLength }],
  });
  // The JSON is plain ASCII, padded with spaces; the binary part with zeros.
  const jsonLength = padded(json.length);
  const bytes = new Uint8Array(12 + 8 + jsonLength + 8 + binaryLength);
  const data = new DataView(bytes.buffer);
  const GLTF = 0x46546c67;
  const JSON_CHUNK = 0x4e4f534a;
  const BINARY_CHUNK = 0x004e4942;
  data.setUint32(0, GLTF, true);
  data.setUint32(4, 2, true);
  data.setUint32(8, bytes.length, true);
  data.setUint32(12, jsonLength, true);
  data.setUint32(16, JSON_CHUNK, true);
  bytes.fill(0x20, 20, 20 + jsonLength);
  for (let index = 0; index < json.length; index += 1) {
    bytes[20 + index] = json.charCodeAt(index);
  }
  const binaryStart = 20 + jsonLength;
  data.setUint32(binaryStart, binaryLength, true);
  data.setUint32(binaryStart + 4, BINARY_CHUNK, true);
  chunks.forEach((chunk, index) => {
    bytes.set(chunk, binaryStart + 8 + (offsets[index] ?? 0));
  });
  return bytes;
}

/**
 * A droneship. Unlike the vehicles, it lies flat: its deck is glTF's X-Z
 * plane at y = 0, its origin the deck's middle, its length along Z, bow to
 * +Z, its width along X, its hull below the deck to its keel, and two
 * blocks on the deck at its stern (DRONESHIP).
 */
function droneship(): Mesh {
  const mesh = new Mesh();
  const { sourced, judgedByEye: eye } = DRONESHIP;
  const halfLength = sourced.lengthM.value / 2;
  const halfWidth = sourced.beamM.value / 2;
  /** A box between two corners, its top, bottom and sides in three colors. */
  const box = (
    from: Triple,
    to: Triple,
    colors: readonly [top: Triple, bottom: Triple, sides: Triple],
  ) => {
    const [x0, y0, z0] = from;
    const [x1, y1, z1] = to;
    // The bottom first, counterclockwise as seen from below.
    solid(
      mesh,
      [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
      ],
      [
        [x0, y1, z0],
        [x1, y1, z0],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      [colors[1], colors[0], colors[2]],
    );
  };
  box(
    [-halfWidth, -sourced.depthM.value, -halfLength],
    [halfWidth, 0, halfLength],
    [DRONESHIP_COLORS.deck, DRONESHIP_COLORS.hull, DRONESHIP_COLORS.hull],
  );
  const block = eye.sternBlock;
  for (const side of [-1, 1]) {
    const outer = side * (halfWidth - block.inFromSideM);
    const inner = side * (halfWidth - block.inFromSideM - block.widthM);
    box(
      [Math.min(outer, inner), 0, -halfLength],
      [Math.max(outer, inner), block.heightM, -halfLength + block.lengthM],
      [DRONESHIP_COLORS.block, DRONESHIP_COLORS.block, DRONESHIP_COLORS.block],
    );
  }
  return mesh;
}

/** Every vehicle model's file, as it belongs in static/models/. */
export function vehicleModelFiles(): readonly VehicleModelFile[] {
  const one = (name: string, label: string, mesh: Mesh) => ({
    name,
    parts: [{ name: label, mesh }],
  });
  return [
    one("super-heavy.glb", "Super Heavy", superHeavy()),
    one("starship.glb", "Starship", ship()),
    one(
      "sls-solid-rocket-booster.glb",
      "SLS solid rocket booster",
      slsSolidRocketBooster(),
    ),
    {
      name: "sls-core-stage.glb",
      parts: [
        { name: "SLS core stage", mesh: slsCoreStage() },
        {
          name: LAUNCH_VEHICLE_STAGE_ADAPTER_NODE_NAME,
          mesh: slsLaunchVehicleStageAdapter(),
        },
      ],
    },
    {
      name: "sls-icps.glb",
      parts: [
        { name: "SLS ICPS", mesh: slsIcps() },
        { name: ORION_STAGE_ADAPTER_NODE_NAME, mesh: slsOrionStageAdapter() },
      ],
    },
    one("orion-launch.glb", "Orion at launch", orionLaunch()),
    one("orion-stowed.glb", "Orion, wings stowed", orionStowed()),
    one("orion.glb", "Orion", orion()),
    one("orion-crew-module.glb", "Orion crew module", orionCrewModule()),
    one("roman.glb", "Roman Space Telescope", roman()),
    one(
      "falcon-9-booster.glb",
      "Falcon 9 booster",
      falcon9FirstStage("interstage"),
    ),
    one("dragon.glb", "Dragon", dragon()),
    one("droneship.glb", "Droneship", droneship()),
    one(
      "falcon-heavy-side-booster.glb",
      "Falcon Heavy side booster",
      falcon9FirstStage("nose cone"),
    ),
    {
      name: "falcon-9-second-stage.glb",
      parts: [
        { name: "Falcon 9 second stage", mesh: falcon9SecondStage() },
        { name: FAIRING_NODE_NAME, mesh: falcon9Fairing() },
      ],
    },
  ].map(({ name, parts }) => ({
    name,
    bytes: glb(parts),
    triangles: parts.reduce(
      (sum, { mesh }) => sum + mesh.indices.length / 3,
      0,
    ),
    vertices: parts.reduce(
      (sum, { mesh }) => sum + mesh.positions.length / 3,
      0,
    ),
  }));
}
