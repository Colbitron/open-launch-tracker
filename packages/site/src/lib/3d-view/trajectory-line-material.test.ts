// The polyline vertex shader of the installed CesiumJS, with the span's
// place along the line handed on to the material, so that an upgrade that
// changes the shader fails here and not when a mission is first shown.
//
// `new PolylineMaterialAppearance()` cannot be made under Vitest: its
// default material needs an HTMLCanvasElement. So the shader is taken from
// the installed package, which exports it under the name below (its type
// declarations leave it out); PolylineMaterialAppearance's own vertex
// shader is this source after CesiumJS's common polyline functions.
import * as Cesium from "cesium";
import { expect, test } from "vitest";
import { trajectoryLineVertexShader } from "#lib/3d-view/trajectory-line-material.js";

const count = (text: string, part: string) => text.split(part).length - 1;

test("the installed CesiumJS's polyline vertex shader takes the span's place along the line", () => {
  const installed: unknown = Reflect.get(
    Cesium,
    "_shadersPolylineMaterialAppearanceVS",
  );
  if (typeof installed !== "string") {
    throw new Error("CesiumJS no longer exports its polyline vertex shader.");
  }
  const patched = trajectoryLineVertexShader(installed);
  expect(count(patched, "in float spanSteps;")).toBe(1);
  expect(count(patched, "out float v_spanSteps;")).toBe(1);
  expect(count(patched, "v_spanSteps = spanSteps;")).toBe(1);
  // Nothing else of CesiumJS's shader is changed.
  expect(
    patched
      .replace("\nin float spanSteps;\nout float v_spanSteps;", "")
      .replace(/\n\s*v_spanSteps = spanSteps;/, ""),
  ).toBe(installed);
});
