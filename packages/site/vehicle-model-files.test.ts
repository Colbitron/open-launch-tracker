// The vehicle models' files as they are committed, against what the script
// makes: a model changed by hand, or a script changed without making the
// files again, fails here. Nothing is read from outside the repository.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  DRAGON,
  DRONESHIP,
  FALCON_9_BOOSTER,
  FALCON_9_SECOND_STAGE,
  FALCON_HEAVY,
  STARSHIP,
  SUPER_HEAVY,
} from "./src/lib/3d-view/vehicle-dimensions.js";
import {
  ORION_CREW_MODULE,
  ORION_LAUNCH,
  ORION_LAUNCH_LENGTH_M,
  ORION_LENGTH_M,
  ORION_SERVICE_MODULE,
  ORION_STOWED,
  ROMAN,
  SLS_CORE_STAGE,
  SLS_ICPS,
  SLS_LAUNCH_VEHICLE_STAGE_ADAPTER,
  SLS_ORION_STAGE_ADAPTER,
  SLS_SOLID_ROCKET_BOOSTER,
} from "./src/lib/3d-view/vehicle-dimensions.js";
import { FAIRING_NODE_NAME } from "./src/lib/3d-view/vehicle-model-catalog.js";
import {
  LAUNCH_VEHICLE_STAGE_ADAPTER_NODE_NAME,
  ORION_STAGE_ADAPTER_NODE_NAME,
  vehicleModelFiles,
} from "./vehicle-model-files.js";

const modelsFolder = new URL("static/models/", import.meta.url);

test("every committed model file is, byte for byte, what the script makes", () => {
  const made = vehicleModelFiles();
  for (const file of made) {
    const committed = readFileSync(new URL(file.name, modelsFolder));
    expect(
      Buffer.from(file.bytes).equals(committed),
      `static/models/${file.name} is not what vehicle-model-files.ts makes: run "pnpm --filter @open-launch-tracker/site models" and commit the result`,
    ).toBe(true);
  }
  // And no model file is there that the script does not make.
  expect(
    readdirSync(modelsFolder)
      .filter((name) => name.endsWith(".glb"))
      .sort(),
  ).toEqual(made.map(({ name }) => name).sort());
});

test("a model is a small file that names the project as its maker and holds no image", () => {
  for (const file of vehicleModelFiles()) {
    expect(file.bytes.length).toBeLessThan(50_000);
    expect(file.triangles).toBeLessThan(5000);
    const jsonLength = new DataView(file.bytes.buffer).getUint32(12, true);
    const gltf = JSON.parse(
      new TextDecoder().decode(file.bytes.subarray(20, 20 + jsonLength)),
    ) as { asset: { generator: string }; images?: unknown; textures?: unknown };
    expect(gltf.asset.generator).toContain("Open Launch Tracker");
    expect(gltf.images).toBeUndefined();
    expect(gltf.textures).toBeUndefined();
  }
});

type Vector = [number, number, number];

/** A mesh's one primitive, as a model's file holds it. */
interface Primitive {
  /** The mesh's name, which is its node's. */
  name: string;
  /** Each vertex's position, in meters, and normal. */
  positions: Vector[];
  normals: Vector[];
  /** The triangles' indices. */
  indices: number[];
}

/** Each mesh's primitive in a model's file, in the file's order. */
function primitivesOf(bytes: Uint8Array): Primitive[] {
  const data = new DataView(bytes.buffer);
  const jsonLength = data.getUint32(12, true);
  const gltf = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)),
  ) as {
    accessors: { bufferView: number; count: number }[];
    bufferViews: { byteOffset: number }[];
    meshes: {
      name: string;
      primitives: {
        attributes: { POSITION: number; NORMAL: number };
        indices: number;
      }[];
    }[];
  };
  const startOf = (accessorIndex: number) => {
    const accessor = gltf.accessors[accessorIndex];
    const start =
      20 +
      jsonLength +
      8 +
      (gltf.bufferViews[accessor?.bufferView ?? 0]?.byteOffset ?? 0);
    return { start, count: accessor?.count ?? 0 };
  };
  const vectors = (accessorIndex: number): Vector[] => {
    const { start, count } = startOf(accessorIndex);
    return Array.from({ length: count }, (_, index) => [
      data.getFloat32(start + 12 * index, true),
      data.getFloat32(start + 12 * index + 4, true),
      data.getFloat32(start + 12 * index + 8, true),
    ]);
  };
  return gltf.meshes.map((mesh) => {
    const primitive = mesh.primitives[0];
    const { start, count } = startOf(primitive?.indices ?? 0);
    return {
      name: mesh.name,
      positions: vectors(primitive?.attributes.POSITION ?? 0),
      normals: vectors(primitive?.attributes.NORMAL ?? 0),
      indices: Array.from({ length: count }, (_, index) =>
        data.getUint16(start + 2 * index, true),
      ),
    };
  });
}

/** Every vertex's position in a model's file, in meters, all its meshes. */
function positionsOf(bytes: Uint8Array): Vector[] {
  return primitivesOf(bytes).flatMap(({ positions }) => positions);
}

/**
 * The SpaceX models, checked against their sourced lengths and widths: for
 * each mesh in a file, by its name, how far it reaches from the model's
 * base and how wide its body is.
 */
const stage = FALCON_9_SECOND_STAGE.sourced;
const SPACEX_SOURCED: Record<
  string,
  Record<string, readonly [lengthM: number, diameterM: number]>
> = {
  "super-heavy.glb": {
    "Super Heavy": [
      SUPER_HEAVY.sourced.lengthM.value,
      SUPER_HEAVY.sourced.diameterM.value,
    ],
  },
  "starship.glb": {
    Starship: [
      STARSHIP.sourced.lengthM.value,
      STARSHIP.sourced.diameterM.value,
    ],
  },
  "falcon-9-booster.glb": {
    "Falcon 9 booster": [
      FALCON_9_BOOSTER.sourced.lengthM.value,
      FALCON_9_BOOSTER.sourced.diameterM.value,
    ],
  },
  "dragon.glb": {
    Dragon: [DRAGON.sourced.lengthM.value, DRAGON.sourced.diameterM.value],
  },
  "falcon-heavy-side-booster.glb": {
    "Falcon Heavy side booster": [
      FALCON_9_BOOSTER.sourced.stageLengthM.value +
        FALCON_HEAVY.judgedByEye.sideBoosterNoseConeM,
      FALCON_9_BOOSTER.sourced.diameterM.value,
    ],
  },
  "falcon-9-second-stage.glb": {
    "Falcon 9 second stage": [stage.lengthM.value, stage.diameterM.value],
    [FAIRING_NODE_NAME]: [
      stage.lengthM.value + stage.fairingLengthM.value,
      stage.fairingDiameterM.value,
    ],
  },
};

test("each model is as long and as wide as its source says, from its base at 0", () => {
  const sourced = SPACEX_SOURCED;
  for (const file of vehicleModelFiles().filter(
    ({ name }) => name in sourced,
  )) {
    const meshes = primitivesOf(file.bytes);
    const expected = sourced[file.name] ?? {};
    expect(meshes.map(({ name }) => name).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    expect(Math.min(...positionsOf(file.bytes).map(([, y]) => y))).toBe(0);
    for (const { name, positions } of meshes) {
      const [lengthM, diameterM] = expected[name] ?? [0, 0];
      expect(Math.max(...positions.map(([, y]) => y))).toBeCloseTo(lengthM, 4);
      // Its body, where no fin or flap is: the ring of its lowest full width.
      const bodyFrom = Math.min(
        ...positions
          .filter(([x, , z]) => Math.hypot(x, z) > diameterM / 2 - 0.01)
          .map(([, y]) => y),
      );
      const ring = positions.filter(([, y]) => y === bodyFrom);
      expect(
        Math.max(...ring.map(([x, , z]) => 2 * Math.hypot(x, z))),
      ).toBeCloseTo(diameterM, 4);
    }
  }
});

test("each model has as many engines, fins, legs and flaps as its source says", () => {
  const triangles = Object.fromEntries(
    vehicleModelFiles().map((file) => [file.name, file.triangles]),
  );
  // A nozzle is 16 triangles, a vacuum engine's wider one 20, and a grid
  // fin, a leg or a flap, a slab, 12; the rest is the body. So a count
  // changed in the dimensions without the shape, or the shape without the
  // count, fails here. A ring of n sides is 2n triangles as a band of a
  // body and n as a disc.
  const booster = SUPER_HEAVY.sourced;
  expect(triangles["super-heavy.glb"]).toBe(
    216 + 16 * booster.engines.value + 12 * booster.gridFins.value,
  );
  const ship = STARSHIP.sourced;
  expect(triangles["starship.glb"]).toBe(
    516 +
      16 * ship.seaLevelEngines.value +
      20 * ship.vacuumEngines.value +
      12 * ship.flaps.value,
  );
  // Falcon 9's booster: its body is two bands of 24 sides, the stage and
  // the interstage, 96, and two discs of 24, the engine plate and the top,
  // 48: 144. Each nozzle is a cone of 8 sides, 16, with a disc of 8 in its
  // opening (nozzleWithExit): 24.
  const falcon = FALCON_9_BOOSTER.sourced;
  expect(triangles["falcon-9-booster.glb"]).toBe(
    144 +
      24 * falcon.engines.value +
      12 * falcon.gridFins.value +
      12 * falcon.landingLegs.value,
  );
  // Falcon Heavy's side booster: the booster with a nose cone in place
  // of its interstage: the stage, a band of 24 sides, 48, the engine
  // plate, a disc of 24, the nose cone, nine bands of 24 to its tip,
  // 432, and a disc of 12 at the tip: 516.
  expect(triangles["falcon-heavy-side-booster.glb"]).toBe(
    516 +
      24 * falcon.engines.value +
      12 * falcon.gridFins.value +
      12 * falcon.landingLegs.value,
  );
  // Its second stage: the stage's tank, a band of 24 sides, 48, its two
  // discs of 24, 48, and its engine above the nozzle, a band of 12, 24:
  // 120; the fairing, eleven bands of 24 from its flare to its tip, 528,
  // and a disc of 12 at the tip: 540; together 660. The vacuum engine's
  // nozzle is a cone of 16 sides, 32, with a disc of 16 in its opening: 48.
  expect(triangles["falcon-9-second-stage.glb"]).toBe(
    660 + 48 * FALCON_9_SECOND_STAGE.sourced.engines.value,
  );
});

const crewLength = ORION_CREW_MODULE.sourced.lengthM.value;
const crewWidth = ORION_CREW_MODULE.sourced.diameterM.value;
// Orion's length is no one figure: the two modules' sourced heights and
// the crew module adapter's placeholder between them.
const orionLength = ORION_LENGTH_M;
const coreLength = SLS_CORE_STAGE.sourced.lengthM.value;
const lvsa = SLS_LAUNCH_VEHICLE_STAGE_ADAPTER.sourced;
const icpsLength = SLS_ICPS.sourced.lengthM.value;
const osa = SLS_ORION_STAGE_ADAPTER.sourced;
// The middle of the abort motor's case, from the top of the abort
// system's fairing to its manifold.
const abortMotorFrom =
  ORION_LAUNCH_LENGTH_M -
  ORION_LAUNCH.sourced.abortSystemLengthM.value +
  ORION_LAUNCH.judgedByEye.fairingLengthM;
const abortMotorMiddle =
  abortMotorFrom +
  (ORION_LAUNCH.sourced.abortMotorLengthM.value -
    ORION_LAUNCH.judgedByEye.manifoldM) /
    2;

/**
 * Each model of SLS and Orion: its length, and its width where its source
 * measures it, the widest point between two heights, where nothing else is
 * wider.
 */
const SLS_ORION_EXPECTED: Record<
  string,
  { lengthM: number; widthM: number; fromM: number; toM: number }
> = {
  "sls-solid-rocket-booster.glb": {
    lengthM: SLS_SOLID_ROCKET_BOOSTER.sourced.lengthM.value,
    widthM: SLS_SOLID_ROCKET_BOOSTER.sourced.diameterM.value,
    fromM: SLS_SOLID_ROCKET_BOOSTER.judgedByEye.aftSkirtTopM,
    toM: SLS_SOLID_ROCKET_BOOSTER.judgedByEye.frustumFromM,
  },
  // With its adapters, each in a node of its own, checked below.
  "sls-core-stage.glb": {
    lengthM: coreLength + lvsa.heightM.value,
    widthM: SLS_CORE_STAGE.sourced.diameterM.value,
    fromM: SLS_CORE_STAGE.judgedByEye.engineSectionFromM,
    toM: coreLength,
  },
  "sls-icps.glb": {
    lengthM: icpsLength + osa.heightM.value,
    widthM: SLS_ICPS.sourced.diameterM.value,
    fromM: SLS_ICPS.judgedByEye.hydrogenTankFromM,
    toM: icpsLength - 0.01,
  },
  // The abort motor's case, at its middle.
  "orion-launch.glb": {
    lengthM: ORION_LAUNCH_LENGTH_M,
    widthM: ORION_LAUNCH.sourced.abortMotorDiameterM.value,
    fromM: abortMotorMiddle - 1e-4,
    toM: abortMotorMiddle + 1e-4,
  },
  "orion-stowed.glb": {
    lengthM: orionLength,
    widthM: crewWidth,
    fromM: orionLength - crewLength,
    toM: orionLength,
  },
  "orion.glb": {
    lengthM: orionLength,
    widthM: crewWidth,
    fromM: orionLength - crewLength,
    toM: orionLength,
  },
  "orion-crew-module.glb": {
    lengthM: crewLength,
    widthM: crewWidth,
    fromM: 0,
    toM: crewLength,
  },
};

test("each model of SLS and Orion is as long and as wide as its sources say, from its base at 0", () => {
  const expected = SLS_ORION_EXPECTED;
  const files = vehicleModelFiles().filter(({ name }) => name in expected);
  for (const file of files) {
    const { lengthM, widthM, fromM, toM } = expected[file.name] ?? {
      lengthM: 0,
      widthM: 0,
      fromM: 0,
      toM: 0,
    };
    const positions = positionsOf(file.bytes);
    const along = positions.map(([, y]) => y);
    expect(Math.min(...along), file.name).toBe(0);
    expect(Math.max(...along), file.name).toBeCloseTo(lengthM, 4);
    const between = positions.filter(([, y]) => y >= fromM && y <= toM);
    expect(
      Math.max(...between.map(([x, , z]) => 2 * Math.hypot(x, z))),
      file.name,
    ).toBeCloseTo(widthM, 4);
  }
  // And Orion's wings, tip to tip, both ways, out and stowed.
  for (const [name, spanM] of [
    ["orion.glb", ORION_SERVICE_MODULE.sourced.spanM.value],
    ["orion-stowed.glb", ORION_STOWED.sourced.diameterM.value],
  ] as const) {
    const orion = files.find((file) => file.name === name);
    const positions = positionsOf(orion?.bytes ?? new Uint8Array());
    for (const axis of [0, 2]) {
      const across = positions.map((position) => position[axis] ?? 0);
      expect(Math.max(...across) - Math.min(...across), name).toBeCloseTo(
        spanM,
        4,
      );
    }
  }
});

test("each stage adapter is in its stage's file, as tall and as wide as its source says", () => {
  // The core stage and the ICPS each keep their own sourced length, in a
  // mesh of their own, and the adapter stands on its top.
  const adapters = [
    {
      file: "sls-core-stage.glb",
      stage: "SLS core stage",
      stageLengthM: coreLength,
      adapter: LAUNCH_VEHICLE_STAGE_ADAPTER_NODE_NAME,
      heightM: lvsa.heightM.value,
      bottomDiameterM: lvsa.bottomDiameterM.value,
      topDiameterM: lvsa.topDiameterM.value,
    },
    {
      file: "sls-icps.glb",
      stage: "SLS ICPS",
      stageLengthM: icpsLength,
      adapter: ORION_STAGE_ADAPTER_NODE_NAME,
      heightM: osa.heightM.value,
      bottomDiameterM: osa.diameterM.value,
      topDiameterM: osa.diameterM.value,
    },
  ];
  const files = new Map(
    vehicleModelFiles().map((file) => [file.name, file.bytes]),
  );
  for (const expected of adapters) {
    const meshes = primitivesOf(files.get(expected.file) ?? new Uint8Array());
    expect(meshes.map(({ name }) => name)).toEqual([
      expected.stage,
      expected.adapter,
    ]);
    const [stage, adapter] = meshes.map(({ positions }) => positions);
    const along = (positions: Vector[] = []) => positions.map(([, y]) => y);
    expect(Math.max(...along(stage))).toBeCloseTo(expected.stageLengthM, 4);
    expect(Math.min(...along(adapter))).toBeCloseTo(expected.stageLengthM, 4);
    const top = expected.stageLengthM + expected.heightM;
    expect(Math.max(...along(adapter))).toBeCloseTo(top, 4);
    const widthAt = (y: number) =>
      Math.max(
        ...(adapter ?? [])
          .filter(([, at]) => Math.abs(at - y) < 1e-4)
          .map(([x, , z]) => 2 * Math.hypot(x, z)),
      );
    expect(widthAt(expected.stageLengthM)).toBeCloseTo(
      expected.bottomDiameterM,
      4,
    );
    expect(widthAt(top)).toBeCloseTo(expected.topDiameterM, 4);
  }
});

test("Roman's model is as long as NASA gives it, and as wide across its solar array", () => {
  const file = vehicleModelFiles().find(({ name }) => name === "roman.glb");
  const positions = positionsOf(file?.bytes ?? new Uint8Array());
  const along = positions.map(([, y]) => y);
  expect(Math.min(...along)).toBe(0);
  expect(Math.max(...along)).toBeCloseTo(ROMAN.sourced.lengthM.value, 4);
  const across = positions.map(([x]) => x);
  expect(Math.max(...across) - Math.min(...across)).toBeCloseTo(
    ROMAN.sourced.widthM.value,
    4,
  );
});

test("the droneship is as long, as wide and as deep as its source says, its deck at 0", () => {
  const file = vehicleModelFiles().find(({ name }) => name === "droneship.glb");
  const positions = positionsOf(file?.bytes ?? new Uint8Array());
  const extent = (axis: 0 | 1 | 2) => {
    const values = positions.map((position) => position[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const { lengthM, beamM, depthM } = DRONESHIP.sourced;
  const [sternM, bowM] = extent(2);
  expect((bowM ?? 0) - (sternM ?? 0)).toBeCloseTo(lengthM.value, 4);
  const [portM, starboardM] = extent(0);
  expect((starboardM ?? 0) - (portM ?? 0)).toBeCloseTo(beamM.value, 4);
  expect(extent(1)[0]).toBeCloseTo(-depthM.value, 4);
  // The deck, the whole of it at 0, is what a booster lands on.
  const deck = positions.filter(([, y]) => y === 0);
  expect(Math.min(...deck.map(([x]) => x))).toBeCloseTo(-beamM.value / 2, 4);
  expect(Math.max(...deck.map(([, , z]) => z))).toBeCloseTo(
    lengthM.value / 2,
    4,
  );
});

test("the length and width checks above cover every file the script makes", () => {
  // A model added to vehicleModelFiles() with no entry in either list
  // would otherwise get no length check at all.
  expect(
    [
      ...Object.keys(SPACEX_SOURCED),
      ...Object.keys(SLS_ORION_EXPECTED),
      "roman.glb",
      "droneship.glb",
    ].sort(),
  ).toEqual(
    vehicleModelFiles()
      .map(({ name }) => name)
      .sort(),
  );
});

test("every triangle faces the way its vertices' normals do, and has area", () => {
  // CesiumJS draws only a triangle's front face, the side its corners run
  // counterclockwise round, so a triangle wound against its normals is
  // drawn from inside: a hole from outside. And one with no area is drawn
  // as nothing. A part wound inside out as a whole, its normals with it,
  // agrees with itself and passes.
  const minus = (a: Vector, b: Vector): Vector => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ];
  const cross = (u: Vector, v: Vector): Vector => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const dot = (u: Vector, v: Vector) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  for (const file of vehicleModelFiles()) {
    for (const { positions, normals, indices } of primitivesOf(file.bytes)) {
      const wrong: number[] = [];
      for (let index = 0; index < indices.length; index += 3) {
        const corners = [0, 1, 2].map((corner) => indices[index + corner] ?? 0);
        const [a, b, c] = corners.map(
          (corner) => positions[corner] ?? [0, 0, 0],
        ) as [Vector, Vector, Vector];
        const face = cross(minus(b, a), minus(c, a));
        const hasArea = Math.hypot(...face) / 2 > 1e-6;
        const agrees = corners.every(
          (corner) => dot(normals[corner] ?? [0, 0, 0], face) > 0,
        );
        if (!hasArea || !agrees) wrong.push(index / 3);
      }
      expect(wrong, `${file.name}: these triangles`).toEqual([]);
    }
  }
});

test("every face of a grid fin, a folded leg or a stowed wing faces out of it", () => {
  // CesiumJS draws a face only from the side its corners go round
  // counterclockwise. Each slab's faces are found by where they are: all
  // three corners between its two heights, one at least out from the body,
  // and the nearest of its angles.
  const slabs = [
    {
      file: "super-heavy.glb",
      radius: SUPER_HEAVY.sourced.diameterM.value / 2,
      from: SUPER_HEAVY.judgedByEye.gridFin.fromBaseM,
      to:
        SUPER_HEAVY.judgedByEye.gridFin.fromBaseM +
        SUPER_HEAVY.judgedByEye.gridFin.thickM,
      atDeg: SUPER_HEAVY.judgedByEye.gridFin.atDeg,
    },
    {
      file: "falcon-9-booster.glb",
      radius: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
      from: FALCON_9_BOOSTER.judgedByEye.gridFin.fromBaseM,
      to:
        FALCON_9_BOOSTER.judgedByEye.gridFin.fromBaseM +
        FALCON_9_BOOSTER.judgedByEye.gridFin.thickM,
      atDeg: FALCON_9_BOOSTER.judgedByEye.gridFin.atDeg,
    },
    {
      file: "falcon-9-booster.glb",
      radius: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
      from: FALCON_9_BOOSTER.judgedByEye.landingLeg.fromM,
      to: FALCON_9_BOOSTER.judgedByEye.landingLeg.toM,
      atDeg: FALCON_9_BOOSTER.judgedByEye.landingLeg.atDeg,
    },
    {
      file: "falcon-heavy-side-booster.glb",
      radius: FALCON_9_BOOSTER.sourced.diameterM.value / 2,
      from: FALCON_HEAVY.judgedByEye.sideBoosterGridFinFromBaseM,
      to:
        FALCON_HEAVY.judgedByEye.sideBoosterGridFinFromBaseM +
        FALCON_9_BOOSTER.judgedByEye.gridFin.thickM,
      atDeg: FALCON_9_BOOSTER.judgedByEye.gridFin.atDeg,
    },
    {
      file: "orion-stowed.glb",
      radius: ORION_SERVICE_MODULE.sourced.diameterM.value / 2,
      from: ORION_STOWED.judgedByEye.fromM,
      to: ORION_STOWED.judgedByEye.toM,
      atDeg: ORION_SERVICE_MODULE.judgedByEye.wingsAtDeg,
    },
  ];
  const files = new Map(
    vehicleModelFiles().map((file) => [file.name, file.bytes]),
  );
  const sub = (a: Vector, b: Vector): Vector => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ];
  for (const slab of slabs) {
    const [mesh] = primitivesOf(files.get(slab.file) ?? new Uint8Array());
    const triangles: [Vector, Vector, Vector][] = [];
    const indices = mesh?.indices ?? [];
    for (let index = 0; index < indices.length; index += 3) {
      const corner = (k: number) =>
        mesh?.positions[indices[index + k] ?? 0] ?? [0, 0, 0];
      triangles.push([corner(0), corner(1), corner(2)]);
    }
    const faces = triangles.filter(
      (corners) =>
        corners.every(
          ([, y]) => y >= slab.from - 1e-4 && y <= slab.to + 1e-4,
        ) && corners.some(([x, , z]) => Math.hypot(x, z) > slab.radius + 0.01),
    );
    for (const deg of slab.atDeg) {
      const turned = (corners: [Vector, Vector, Vector]) => {
        const x = (corners[0][0] + corners[1][0] + corners[2][0]) / 3;
        const z = (corners[0][2] + corners[1][2] + corners[2][2]) / 3;
        const off = Math.abs(
          (((((Math.atan2(x, z) * 180) / Math.PI - deg) % 360) + 540) % 360) -
            180,
        );
        return off < 360 / slab.atDeg.length / 2;
      };
      const own = faces.filter(turned);
      // Five faces of six stand out from the body, two triangles each,
      // and a wide fin's inner face does too at its corners.
      expect(own.length).toBeGreaterThanOrEqual(10);
      const corners = own.flat();
      const middle = corners
        .reduce<Vector>(
          (sum, [x, y, z]) => [sum[0] + x, sum[1] + y, sum[2] + z],
          [0, 0, 0],
        )
        .map((part) => part / corners.length) as Vector;
      for (const [a, b, c] of own) {
        const u = sub(b, a);
        const v = sub(c, a);
        const normal: Vector = [
          u[1] * v[2] - u[2] * v[1],
          u[2] * v[0] - u[0] * v[2],
          u[0] * v[1] - u[1] * v[0],
        ];
        const out = sub(
          [
            (a[0] + b[0] + c[0]) / 3,
            (a[1] + b[1] + c[1]) / 3,
            (a[2] + b[2] + c[2]) / 3,
          ],
          middle,
        );
        expect(
          normal[0] * out[0] + normal[1] * out[1] + normal[2] * out[2],
        ).toBeGreaterThan(0);
      }
    }
  }
});
