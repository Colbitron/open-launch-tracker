import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { FDLIBM_NOTICES } from "./src/lib/site/fdlibm-notices.js";

// The credits page quotes FDLIBM's notices; they must be the port's own,
// word for word, so that a change to one is a change to the other.
test("the credits page's FDLIBM notices are the port's legal comment's, word for word", () => {
  const source = readFileSync(
    new URL("../flight-model/src/math/math.ts", import.meta.url),
    "utf8",
  );
  const comment = /\/\*! @license([\s\S]*?)\*\//.exec(source)?.[1] ?? "";
  // Each notice stands between two rules of "=" signs; the white space,
  // the comment's stars and the line breaks are not part of its words.
  const notices = comment
    .split(/^\s*\*\s*=+\s*$/m)
    .filter((_, index) => index % 2 === 1)
    .map((part) =>
      part
        .replace(/^\s*\*/gm, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
  expect(notices).toEqual(
    FDLIBM_NOTICES.map((notice) => notice.replace(/\s+/g, " ")),
  );
});
