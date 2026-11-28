import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

// The flight model's own mathematics is a port of FDLIBM, whose license
// grants its use "provided that this notice is preserved". The port keeps
// Sun's notices in a legal comment (/*! @license … */) at the head of
// packages/flight-model/src/math/math.ts, and vite.config.ts has the
// minifier keep legal comments, which it otherwise drops. This plugin makes
// every build prove it: it fails the build unless each chunk of the site's
// browser code that holds the port also holds that comment, word for word
// (the minifier takes the space from the start of each of its lines).
// `pnpm check` builds, and so does every deploy, so neither can pass
// without the notice in what is served.

const PORT_MODULE = "/packages/flight-model/src/math/math.ts";

/** Text with the white space at the start of each line taken away. */
function unindented(text: string): string {
  return text.replace(/^[ \t]+/gm, "");
}

/** The port's legal comment, read from its source, unindented. */
function portNotice(): string {
  const source = readFileSync(
    new URL(`../..${PORT_MODULE}`, import.meta.url),
    "utf8",
  );
  const notice = /\/\*! @license[\s\S]*?\*\//.exec(source)?.[0];
  if (notice?.includes("Sun Microsystems") !== true) {
    throw new Error(
      `third-party-notices: ${PORT_MODULE.slice(1)} has no legal comment (/*! @license … */) with Sun's notice, which FDLIBM's license requires to be kept with the code.`,
    );
  }
  return unindented(notice);
}

/** Fails a build whose browser code holds the FDLIBM port without its notice. */
export function thirdPartyNotices(): Plugin {
  return {
    name: "third-party-notices",
    apply: "build",
    writeBundle(_options, bundle) {
      // The browser part's output is what the site serves; the server part
      // only prerenders the pages.
      if (this.environment.name !== "client") return;
      const notice = portNotice();
      const holding = Object.values(bundle).filter(
        (output) =>
          output.type === "chunk" &&
          output.moduleIds.some((id) => id.endsWith(PORT_MODULE)),
      );
      if (holding.length === 0) {
        throw new Error(
          `third-party-notices: no chunk of the browser code holds ${PORT_MODULE.slice(1)}, so this check checks nothing. If the site no longer ships the port, remove the check; if the module moved, update PORT_MODULE.`,
        );
      }
      const without = holding.filter(
        (output) =>
          output.type === "chunk" && !unindented(output.code).includes(notice),
      );
      if (without.length > 0) {
        throw new Error(
          `third-party-notices: ${without.map(({ fileName }) => fileName).join(", ")} holds the FDLIBM port without Sun's notice, which its license requires to be kept with the code. Keep legal comments in the minified output (vite.config.ts, build.rolldownOptions.output.comments.legal).`,
        );
      }
      this.environment.logger.info(
        `third-party-notices: Sun's FDLIBM notice is in ${holding.map(({ fileName }) => fileName).join(", ")}.`,
      );
    },
  };
}
