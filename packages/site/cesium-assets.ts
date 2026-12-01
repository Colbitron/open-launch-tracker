import { cpSync, createReadStream, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

// CesiumJS loads its workers, WebAssembly files, textures and data tables at
// run time, by address. They are served from our own files, never from
// another origin (docs/spec/3d-view.md), and are copied from the installed
// package on every build, so nothing of CesiumJS is committed.

interface PackageFile {
  version: string;
  dependencies?: Record<string, string>;
}

const readPackage = (file: string) =>
  JSON.parse(readFileSync(file, "utf8")) as PackageFile;

const require = createRequire(import.meta.url);
const packageFile = require.resolve("cesium/package.json");
const cesium = readPackage(packageFile);
const { version } = cesium;

/** The four folders of its build that CesiumJS reads at run time. */
const folders = ["Assets", "ThirdParty", "Widgets", "Workers"];
const source = path.join(path.dirname(packageFile), "Build", "Cesium");

/**
 * The files of those folders that are left out: the logos of Cesium, Cesium
 * ion, Bing Maps and Google Earth. The site shows no logos
 * (docs/spec/site.md). CesiumJS 1.147 does not refer to cesium_credit.png at
 * all, and loads each of the other three only to credit a service the site
 * does not use: Bing's or Google's imagery, or Cesium ion, whose logo is in
 * CesiumJS's first credit, which src/lib/3d-view/globe.ts swaps for an empty
 * one before a viewer exists. So none is ever requested.
 */
const leftOut = new Set(
  [
    "cesium_credit.png",
    "ion-credit.png",
    "bing_maps_credit.png",
    "google_earth_credit.png",
  ].map((name) => path.join("Assets", "Images", name).toLowerCase()),
);

/**
 * Whether a file under `source` is one of those left out. Case is ignored,
 * since the disk a developer serves from may ignore it too (macOS's does), and
 * there /Assets/Images/ION-CREDIT.PNG would find the file.
 */
const isLeftOut = (file: string) =>
  leftOut.has(path.relative(source, file).toLowerCase());

/**
 * The folder, under the site's root, that the CesiumJS files are served from.
 * The version is part of the name so that a browser never mixes cached files
 * of one version with the library of another. src/lib/3d-view/cesium-files.ts
 * builds the same name from the same package file.
 */
export const CESIUM_FOLDER = `cesium-${version}`;
const served = CESIUM_FOLDER;

/**
 * Whether a version satisfies a range. Only the forms cesium/package.json
 * uses for its parts are handled: an exact version (1.2.3) and a caret range
 * (^1.2.3, ^0.1.2, ^0.0.3), with no pre-release or build tags. Any other form
 * throws, so that a change of form is noticed instead of passed.
 */
function satisfies(version: string, range: string): boolean {
  const parse = (text: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
    if (!match) {
      throw new Error(
        `cesium-assets: cannot compare "${text}"; only x.y.z and ^x.y.z are handled.`,
      );
    }
    return match.slice(1).map(Number);
  };
  const compare = (a: number[], b: number[]) =>
    a.reduce((order, part, i) => order || part - (b[i] ?? 0), 0);
  const caret = range.startsWith("^");
  const low = parse(caret ? range.slice(1) : range);
  const have = parse(version);
  if (!caret) return compare(have, low) === 0;
  // A caret range allows any change that leaves its first non-zero part.
  const [major = 0, minor = 0, patch = 0] = low;
  const high =
    major > 0
      ? [major + 1, 0, 0]
      : minor > 0
        ? [0, minor + 1, 0]
        : [0, 0, patch + 1];
  return compare(have, low) >= 0 && compare(have, high) < 0;
}

/** The @cesium/* entries of `overrides` in pnpm-workspace.yaml. */
function cesiumOverrides(): Map<string, string> {
  const text = readFileSync(
    new URL("../../pnpm-workspace.yaml", import.meta.url),
    "utf8",
  );
  const block = /^overrides:\n((?:[ \t]+.*\n?)*)/m.exec(text)?.[1] ?? "";
  const overrides = new Map<string, string>();
  for (const [, name, value] of block.matchAll(
    /^\s+'?(@cesium\/[\w-]+)'?:\s*'?([^'\s#]+)/gm,
  )) {
    if (name !== undefined && value !== undefined) overrides.set(name, value);
  }
  return overrides;
}

/**
 * The cesium package is a shell around its @cesium/* parts, which it asks
 * for by range, and pnpm-workspace.yaml holds them at fixed versions with
 * `overrides`. If a part does not match, the code Vite bundles is not the
 * code the copied workers were built with, so the build stops.
 */
function checkCesiumParts(): void {
  const overrides = cesiumOverrides();
  const resolveFromCesium = createRequire(packageFile).resolve;
  const problems: string[] = [];
  for (const [name, range] of Object.entries(cesium.dependencies ?? {})) {
    if (!name.startsWith("@cesium/")) continue;
    const installed = readPackage(
      resolveFromCesium(`${name}/package.json`),
    ).version;
    const override = overrides.get(name);
    if (!satisfies(installed, range) || installed !== override) {
      problems.push(
        `  ${name}: cesium ${version} asks for ${range}, ${installed} is installed, and its override is ${override ?? "missing"}.`,
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(
      [
        "CesiumJS's parts do not match the cesium package:",
        ...problems,
        `Set each @cesium/* override in pnpm-workspace.yaml to the version cesium ${version} asks for in its package.json (the range without its ^), change them together with the catalog's cesium entry, and run pnpm install.`,
      ].join("\n"),
    );
  }
}

const contentTypes: Record<string, string> = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".xml": "text/xml",
};

/**
 * Serves the CesiumJS files from the installed package while developing, and
 * copies them into the static files of a production build.
 */
export function cesiumAssets(): Plugin {
  return {
    name: "cesium-assets",

    configResolved() {
      checkCesiumParts();
    },

    configureServer(server) {
      server.middlewares.use(`/${served}`, (request, response) => {
        const answer = (status: number) => {
          response.statusCode = status;
          response.end();
        };
        const { pathname } = new URL(request.url ?? "/", "http://localhost");
        let decoded: string;
        try {
          decoded = decodeURIComponent(pathname);
        } catch {
          answer(400);
          return;
        }
        // No file name holds a NUL, and Node's file functions throw on one.
        if (decoded.includes("\0")) {
          answer(400);
          return;
        }
        const file = path.join(source, decoded);
        const [folder] = path.relative(source, file).split(path.sep);
        if (
          folder === undefined ||
          !folders.includes(folder) ||
          isLeftOut(file) ||
          !statSync(file, { throwIfNoEntry: false })?.isFile()
        ) {
          answer(404);
          return;
        }
        response.setHeader(
          "Content-Type",
          contentTypes[path.extname(file)] ?? "application/octet-stream",
        );
        const stream = createReadStream(file);
        stream.on("error", (error) => {
          server.config.logger.error(
            `cesium-assets: could not read ${file}: ${error.message}`,
          );
          if (response.headersSent) {
            response.destroy(error);
          } else {
            response.removeHeader("Content-Type");
            answer(500);
          }
        });
        stream.pipe(response);
      });
    },

    // The build has a server part and a browser part. Only the browser part's
    // output becomes the site's static files.
    writeBundle() {
      if (this.environment.name !== "client") return;
      const { root, build } = this.environment.config;
      for (const folder of folders) {
        cpSync(
          path.join(source, folder),
          path.resolve(root, build.outDir, served, folder),
          {
            recursive: true,
            filter: (file) => !isLeftOut(file),
          },
        );
      }
    },
  };
}
