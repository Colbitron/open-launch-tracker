// The installed CesiumJS's `Primitive` still reads the uniforms of an
// appearance by name, each frame, from `appearance.uniforms`, which is how
// moon-layer.ts hands each patch of the Moon its picture. The field is not
// in CesiumJS's public types or documentation, so an upgrade could drop it
// without a word; this fails then, and not when the Moon is first drawn
// wrong.
//
// A `Primitive` cannot be drawn under Vitest, which has no WebGL, so the
// installed source is read instead.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "vitest";

test("the installed CesiumJS's Primitive reads an appearance's uniforms by name, each frame", () => {
  const fromSite = createRequire(import.meta.url);
  const fromCesium = createRequire(fromSite.resolve("cesium/package.json"));
  const engine = path.dirname(
    fromCesium.resolve("@cesium/engine/package.json"),
  );
  const source = readFileSync(
    path.join(engine, "Source", "Scene", "Primitive.js"),
    "utf8",
  );
  // The uniform map is made from `appearance.uniforms`, name by name...
  expect(source).toContain("const appearanceUniforms = appearance.uniforms;");
  expect(source).toMatch(
    /appearanceUniformMap\[name\] = getUniformFunction\(\s*appearanceUniforms,\s*name,?\s*\)/,
  );
  // ...each a function that reads the object's field when the frame is
  // drawn, so a texture put there later is the one drawn.
  expect(source).toMatch(
    /function getUniformFunction\(uniforms, name\) \{\s*return function \(\) \{\s*return uniforms\[name\];\s*\};\s*\}/,
  );
});
