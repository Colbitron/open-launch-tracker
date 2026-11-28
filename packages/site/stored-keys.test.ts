import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  ANALYTICS_KEY,
  LOCAL_KEYS,
  PROBE_KEY,
  SESSION_KEY,
} from "./src/lib/site/stored-keys.js";

const source = fileURLToPath(new URL("src/", import.meta.url));

/**
 * A file's text with its comments taken out: block comments (JSDoc's
 * included), HTML comments in a component, and line comments, so that a
 * key a comment still names, after the code that used it has gone, is not
 * counted as used. A `//` after a colon, as in an address, is left alone.
 */
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

// The privacy page lists what the browser keeps for the site. Every key the
// site's code names, in a string of any kind and outside its comments,
// tests and the list itself, must be on it, and every key on it must be
// one the code names.
test("the privacy page lists every key the site keeps in the browser, and no other", () => {
  const named = new Set<string>();
  for (const entry of readdirSync(source, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !/\.(ts|svelte)$/.test(entry.name)) continue;
    if (entry.name.endsWith(".test.ts") || entry.name === "stored-keys.ts")
      continue;
    const text = withoutComments(
      readFileSync(path.join(entry.parentPath, entry.name), "utf8"),
    );
    for (const [, key] of text.matchAll(
      /["'`](open-launch-tracker:[a-z0-9._-]*)/g,
    ))
      named.add(key ?? "");
  }
  const listed = [
    ...LOCAL_KEYS.map(({ key }) => key),
    ANALYTICS_KEY,
    PROBE_KEY,
    SESSION_KEY,
  ];
  expect([...named].sort()).toEqual([...listed].sort());
});
