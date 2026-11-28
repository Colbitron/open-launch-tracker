import * as cesium from "cesium";
import { expect, test } from "vitest";
import { throughTwilight } from "#lib/3d-view/day-night.js";

// CesiumJS exports the sources of its shaders, though its types leave them
// out.
const { _shadersGlobeFS: globeShader } = cesium as unknown as {
  _shadersGlobeFS: string;
};

// day-night.ts leans on lines of CesiumJS's globe shader that are not
// settings: how the shade and the layers' day and night opacity follow the
// light's height, that a layer's brightness, which goes up to 11 here,
// multiplies its color and is not held to 1, that the shade is at its full
// strength where `lightingFadeOutDistance` and `lightingFadeInDistance` put
// it, and that the atmosphere can still take its light from the Sun while
// the globe's light is the lamp. If an upgrade of CesiumJS
// changes any of them, the day-night line would look different with
// nothing here failing, so this fails instead. Read "Through twilight" in
// day-night.ts, look at the new shader, and put `LAYERS` and `drawn`
// right before changing what is expected here.
test("CesiumJS's globe shader still shades, and blends day into night, as day-night.ts expects", () => {
  expect(globeShader).toContain(
    "float nightBlend = 1.0 - clamp(czm_getLambertDiffuse(czm_lightDirectionEC, normalEC) * 5.0, 0.0, 1.0);",
  );
  expect(globeShader).toContain(
    "textureAlpha *= mix(textureDayAlpha, textureNightAlpha, nightBlend);",
  );
  expect(globeShader).toContain(
    "float diffuseIntensity = clamp(czm_getLambertDiffuse(czm_lightDirectionEC, normalEC) * 5.0 + 0.3, 0.0, 1.0);",
  );
  expect(globeShader).toContain(
    "diffuseIntensity = mix(1.0, diffuseIntensity, fade);",
  );
  expect(globeShader).toContain(
    "vec3 atmosphereLightDirection = czm_sunDirectionWC;",
  );
  expect(globeShader).toContain(
    "color = mix(vec3(0.0), color, textureBrightness);",
  );
  expect(globeShader).toContain(
    "vec3 outColor = mix(previousColor.rgb * previousColor.a, color, sourceAlpha) / outAlpha;",
  );
});

// The blend follows the twilight line as seen: twilight stays wide, and
// only the points where the layers' translucency changes move, so the
// night imagery comes late in it.
test("the ground's daylight goes slowly through twilight, and the night imagery comes late", () => {
  // Where the Sun is up, and at deep night, nothing is changed.
  for (const degreesDown of [-30, -1, 0]) {
    expect(throughTwilight(degreesDown).ground).toBeCloseTo(1);
    expect(throughTwilight(degreesDown).groundAlone).toBeCloseTo(1);
    expect(throughTwilight(degreesDown).nightImagery).toBe(0);
  }
  for (const degreesDown of [11.6, 30]) {
    expect(throughTwilight(degreesDown).ground).toBeCloseTo(0);
    expect(throughTwilight(degreesDown).groundAlone).toBeCloseTo(0.3);
    expect(throughTwilight(degreesDown).nightImagery).toBeCloseTo(1);
  }
  // 11.5 degrees down, where the README says it is night: the ramp
  // reaches its end at 11.54.
  expect(throughTwilight(11.5).ground).toBeLessThan(0.005);
  expect(throughTwilight(11.5).nightImagery).toBeGreaterThan(0.99);

  // A wide twilight: most of the daylight is left 3 degrees after sunset,
  // about half when civil twilight ends, and some at 9 degrees.
  expect(throughTwilight(3).ground).toBeGreaterThan(0.85);
  expect(throughTwilight(6).ground).toBeGreaterThan(0.45);
  expect(throughTwilight(6).ground).toBeLessThan(0.6);
  expect(throughTwilight(9).ground).toBeGreaterThan(0.1);

  // Late lights: none to speak of until about 4 degrees down, a
  // twenty-fifth when civil twilight ends, under half 9 degrees down, most
  // of them at 11.
  expect(throughTwilight(3).nightImagery).toBeLessThan(0.005);
  expect(throughTwilight(4).nightImagery).toBeLessThan(0.01);
  expect(throughTwilight(6).nightImagery).toBeGreaterThan(0.03);
  expect(throughTwilight(6).nightImagery).toBeLessThan(0.05);
  expect(throughTwilight(9).nightImagery).toBeLessThan(0.5);
  expect(throughTwilight(11).nightImagery).toBeGreaterThan(0.8);

  // Degree by degree: the lights only ever come up, and the ground is
  // never drawn more than a twentieth brighter than by day, nor, with no
  // night imagery, more than a twentieth of its daylight under its night
  // level.
  for (let tenths = 0; tenths <= 120; tenths += 1) {
    const here = throughTwilight(tenths / 10);
    const next = throughTwilight((tenths + 1) / 10);
    expect(next.nightImagery).toBeGreaterThanOrEqual(here.nightImagery);
    expect(here.ground).toBeLessThan(1.05);
    expect(here.groundAlone).toBeLessThan(1.05);
    expect(here.groundAlone).toBeGreaterThan(0.25);
  }
});
