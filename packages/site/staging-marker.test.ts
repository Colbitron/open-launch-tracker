// The `_headers` of both builds, read as Cloudflare documents the file
// (https://developers.cloudflare.com/workers/static-assets/headers/): that
// every picture in static/imagery/ is sent with the one-year, never-changes
// cache lifetime and no note there is, in the plain build and the staging
// build alike; that both give every response the same security headers,
// each once; and that the staging build, and only it, marks every response
// not to be indexed.

import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { CESIUM_FOLDER } from "./cesium-assets.js";
import { headersFile, IMAGERY_CACHE_CONTROL } from "./staging-marker.js";

interface Rule {
  readonly pattern: RegExp;
  readonly headers: [string, string][];
}

/**
 * The rules of a `_headers` file: a line that starts a rule is its path, and
 * the indented lines after it are its headers. Only the path patterns
 * Cloudflare documents: a placeholder (`:name`) matches anything but `/`,
 * and a splat (`*`) matches anything.
 */
function readRules(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const source = line
        .split(/(\*|:[A-Za-z]\w*)/)
        .map((part) =>
          part === "*"
            ? ".*"
            : part.startsWith(":")
              ? "[^/]+"
              : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
        )
        .join("");
      rules.push({ pattern: new RegExp(`^${source}$`), headers: [] });
      continue;
    }
    const [name, value] = /^\s+([^:]+):\s*(.*)$/.exec(line)?.slice(1) ?? [];
    const rule = rules.at(-1);
    if (name === undefined || value === undefined || rule === undefined)
      throw new Error(`not a rule's header: ${line}`);
    rule.headers.push([name.toLowerCase(), value]);
  }
  return rules;
}

/**
 * The headers `_headers` gives a path: those of every rule that matches it,
 * a header given twice joined with a comma, as Cloudflare does.
 */
function headersFor(rules: Rule[], pathname: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const rule of rules.filter(({ pattern }) => pattern.test(pathname)))
    for (const [name, value] of rule.headers) {
      const before = found.get(name);
      found.set(name, before === undefined ? value : `${before}, ${value}`);
    }
  return found;
}

/** Every file in static/imagery/, by the path the site serves it at. */
const imageryFolder = fileURLToPath(
  new URL("static/imagery/", import.meta.url),
);
const imagery = readdirSync(imageryFolder, {
  recursive: true,
  withFileTypes: true,
})
  // Skip hidden files, such as the .DS_Store that Finder leaves.
  .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
  .map((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return `/imagery/${path.relative(imageryFolder, file).split(path.sep).join("/")}`;
  });

test.each([
  ["the plain build", false],
  ["the staging build", true],
])(
  "%s keeps the imagery's pictures a year, and only the staging build is not to be indexed",
  (_, staging) => {
    const rules = readRules(headersFile(staging));
    expect(rules.length).toBeLessThanOrEqual(100); // Cloudflare's limit

    // Pictures are never changed in place; notes and manifests may be.
    const isPicture = (pathname: string) =>
      /\.(jpg|avif|png|webp)$/.test(pathname);
    const notes = imagery.filter((pathname) => !isPicture(pathname));
    const pictures = imagery.filter(isPicture);
    expect(notes.length).toBeGreaterThan(0);
    expect(pictures.length).toBeGreaterThan(0);
    for (const pathname of pictures)
      expect(headersFor(rules, pathname).get("cache-control"), pathname).toBe(
        IMAGERY_CACHE_CONTROL,
      );
    for (const pathname of notes)
      expect(headersFor(rules, pathname).has("cache-control"), pathname).toBe(
        false,
      );

    // Code whose name changes with its contents is kept a year too; the
    // pages and the rest of _app/ are not.
    for (const pathname of [
      "/_app/immutable/chunks/x.js",
      `/${CESIUM_FOLDER}/Workers/x.js`,
    ])
      expect(headersFor(rules, pathname).get("cache-control"), pathname).toBe(
        IMAGERY_CACHE_CONTROL,
      );
    for (const pathname of ["/", "/mission/", "/_app/version.json"])
      expect(headersFor(rules, pathname).has("cache-control"), pathname).toBe(
        false,
      );

    for (const pathname of ["/", "/mission/", "/_app/x.js", ...imagery])
      expect(headersFor(rules, pathname).get("x-robots-tag"), pathname).toBe(
        staging ? "noindex" : undefined,
      );
  },
);

/** The security headers every response of every build is sent with. */
const SECURITY_HEADERS = new Map([
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
  ["x-frame-options", "DENY"],
  ["content-security-policy", "frame-ancestors 'none'"],
  [
    "permissions-policy",
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  ],
  ["strict-transport-security", "max-age=31536000"],
]);

test.each([
  ["the plain build", false],
  ["the staging build", true],
])(
  "%s sends every response with the security headers, each once",
  (_, staging) => {
    const rules = readRules(headersFile(staging));
    for (const pathname of ["/", "/mission/", "/_app/x.js", ...imagery]) {
      const headers = headersFor(rules, pathname);
      for (const [name, value] of SECURITY_HEADERS)
        expect(headers.get(name), `${pathname} ${name}`).toBe(value);
    }
  },
);
