// @ts-check
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import tseslint from "typescript-eslint";

// What the flight model must not depend on.
const notInFlightModel = [
  {
    name: "cesium",
    scope: "@cesium",
    message: "The flight model must not depend on the 3D engine (CesiumJS).",
  },
  {
    name: "convex",
    scope: "@convex-dev",
    message: "The flight model must not depend on Convex.",
  },
];

// What the site may import only in its 3D view.
const notInSite = [
  {
    name: "cesium",
    scope: "@cesium",
    message:
      "Only the 3D view (src/lib/3d-view) may import CesiumJS: it only draws, so the engine stays replaceable. See docs/spec/3d-view.md.",
  },
];

// A selector regex matching the package, its subpaths and its scope. esquery,
// which parses selectors, ends a regex at the first slash, even an escaped
// one, so the slash is written as the RegExp escape /.
/** @param {{ name: string, scope: string }} forbidden */
const sourceRegex = ({ name, scope }) =>
  `/^(${name}($|\\u002F)|${scope}\\u002F)/`;

// The runtime's own mathematical functions, whose results ECMAScript leaves
// to each implementation, and Math.random. The flight model uses its own
// (packages/flight-model/src/math/math.ts), so that the files it publishes
// have the same bytes in every runtime. Math.sqrt, abs, floor, ceil, round,
// trunc, sign, min, max, fround, imul and clz32 are exactly specified.
const RUNTIME_MATH = [
  "acos",
  "acosh",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "cbrt",
  "cos",
  "cosh",
  "exp",
  "expm1",
  "hypot",
  "log",
  "log10",
  "log1p",
  "log2",
  "pow",
  "random",
  "sin",
  "sinh",
  "tan",
  "tanh",
];
const runtimeMathMessage =
  'The flight model uses its own mathematical functions (src/math/math.ts), so its published files have the same bytes in every runtime. See packages/flight-model/README.md, "Same bytes in every runtime".';

// The rules that keep the runtime's mathematics out of the flight model: its
// Math functions, and the ** operator, which ECMAScript also leaves to each
// implementation. Whole powers are multiplication or integerPower.
const forbidRuntimeMath = {
  "no-restricted-properties": [
    "error",
    ...RUNTIME_MATH.map((property) => ({
      object: "Math",
      property,
      message: runtimeMathMessage,
    })),
  ],
  syntax: [
    // Math only as `Math.name`: not as a value, so that an alias such as
    // `const m = Math; m.sin(x)` cannot hide a call, and not with a
    // computed name.
    {
      selector:
        "Identifier[name='Math']:not(MemberExpression[computed=false] > Identifier.object):not(MemberExpression[computed=false] > Identifier.property):not(Property[computed=false] > Identifier.key)",
      message: runtimeMathMessage,
    },
    // The same functions reached through another object, such as
    // globalThis.Math.sin, and that object's Math as a value.
    {
      selector: `MemberExpression[object.type='MemberExpression'][object.property.name='Math'][property.name=/^(${RUNTIME_MATH.join("|")})$/]`,
      message: runtimeMathMessage,
    },
    {
      selector:
        "MemberExpression[property.name='Math']:not(MemberExpression[computed=false] > MemberExpression.object)",
      message: runtimeMathMessage,
    },
    {
      selector: "BinaryExpression[operator='**']",
      message: runtimeMathMessage,
    },
    {
      selector: "AssignmentExpression[operator='**=']",
      message: runtimeMathMessage,
    },
  ],
};

// The two rules that forbid a list of packages in every import form. Both are
// built from the one list, so they cannot drift apart. `syntax` adds other
// selectors to the same no-restricted-syntax rule, which a later block would
// otherwise replace.
/**
 * @param {{ name: string, scope: string, message: string }[]} forbidden
 * @param {{ selector: string, message: string }[]} [syntax]
 */
const forbidImports = (forbidden, syntax = []) => ({
  // Static imports and exports, including type-only ones.
  "@typescript-eslint/no-restricted-imports": [
    "error",
    {
      patterns: forbidden.map(({ name, scope, message }) => ({
        group: [name, `${name}/*`, `${scope}/*`],
        message,
      })),
    },
  ],
  // Dynamic imports, with a string or template literal, and type-position
  // imports such as import("cesium").Viewer.
  "no-restricted-syntax": [
    "error",
    ...forbidden.flatMap((one) => [
      {
        selector: `:matches(ImportExpression, TSImportType)[source.value=${sourceRegex(one)}]`,
        message: one.message,
      },
      {
        selector: `ImportExpression[source.quasis.0.value.cooked=${sourceRegex(one)}]`,
        message: one.message,
      },
    ]),
    ...syntax,
  ],
});

export default defineConfig(
  // Not our code: raw third-party files, the files Convex generates from the
  // functions (committed, never edited) and those SvelteKit and Vite generate
  // for the site.
  globalIgnores([
    "data/snapshots/",
    "packages/convex/convex/_generated/",
    "packages/site/.svelte-kit/",
    "packages/site/build/",
    "packages/site/.wrangler/",
  ]),

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Configuration files at the root belong to no package's TypeScript project.
  {
    files: ["*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Every Convex function is internal. The public builders cannot be imported,
  // from the generated server module by any relative path or as the generic
  // builders from convex/server.
  {
    files: ["packages/convex/convex/**", "packages/convex/src/**"],
    ignores: ["packages/convex/convex/_generated/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "^(convex/server|\\.{1,2}/(.*/)?_generated/server(\\.js)?)$",
              importNames: [
                "query",
                "mutation",
                "action",
                "httpAction",
                "queryGeneric",
                "mutationGeneric",
                "actionGeneric",
                "httpActionGeneric",
              ],
              message:
                "Convex functions must be internal (internalQuery, internalMutation, internalAction): browsers never connect to Convex, they read published files only. See docs/adr/0001-viewers-read-published-files-only.md.",
            },
          ],
        },
      ],
    },
  },

  // The site's Svelte components and rune modules (.svelte.ts, .svelte.js),
  // linted with type information like the TypeScript around them. The Svelte
  // plugin gives all three its own parser, which hands the script to this one.
  svelte.configs.recommended,
  {
    files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: [".svelte"],
      },
    },
    rules: {
      // TypeScript already rejects undefined names, and this rule does not
      // know the browser's globals.
      "no-undef": "off",
    },
  },

  // The site's build tooling (vite.config.ts and what it imports) runs in
  // Node and has its own TypeScript project, apart from the browser code.
  {
    files: ["packages/site/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: "packages/site/tsconfig.node.json",
      },
    },
  },

  // CesiumJS only draws, and stays replaceable (docs/spec/3d-view.md), so
  // only the 3D view imports it, and the build plugin that copies its files.
  // Like the block below, it must follow any block that sets these two rules
  // for the same files.
  {
    files: ["packages/site/**"],
    ignores: [
      "packages/site/src/lib/3d-view/**",
      "packages/site/cesium-assets.ts",
    ],
    rules: forbidImports(notInSite),
  },

  // The flight model must not depend on the 3D engine or on Convex, and its
  // source must not use the runtime's mathematics. Tests may, to compare the
  // model's own functions and results with an independent reckoning; they
  // publish nothing. Keep these blocks last: a later block that sets
  // no-restricted-syntax for these files would replace their selectors.
  {
    files: ["packages/flight-model/**"],
    linterOptions: {
      // Inline comments cannot switch the boundary off. ESLint warns about
      // each one it ignores, and `pnpm lint` fails on any warning.
      noInlineConfig: true,
    },
    rules: forbidImports(notInFlightModel),
  },
  {
    files: ["packages/flight-model/src/**"],
    ignores: ["packages/flight-model/src/**/*.test.ts"],
    rules: {
      ...forbidImports(notInFlightModel, forbidRuntimeMath.syntax),
      "no-restricted-properties": forbidRuntimeMath["no-restricted-properties"],
    },
  },
);
