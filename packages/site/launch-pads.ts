import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { loadFlightModel } from "./published-files.js";

// Where each launch pad is, for the home page's marker of the next launch
// (src/lib/home/HomeEarth.svelte): the module `virtual:launch-pads`, which
// gives the name, latitude and longitude of every site in the data
// folder's list of sites (data/sites.json) that is a launch pad. A mission
// names its launch site as that list does (GLOSSARY.md, "Launch site"), so
// the mission list's name is enough to find it. The list is read by the
// flight-model library's own reader (`readSites`), which refuses a malformed
// one, as the trajectory builder does; which sites are launch pads is the
// list's `kinds`, which that reader does not keep. Only the three fields
// reach the page, a few hundred bytes, not the list's notes.

const MODULE = "virtual:launch-pads";
const RESOLVED = `\0${MODULE}`;

const sitesFile = fileURLToPath(
  new URL("../../data/sites.json", import.meta.url),
);

/** The launch pads of the data folder's list of sites. */
export async function launchPads(): Promise<
  { name: string; latitudeDeg: number; longitudeDeg: number }[]
> {
  const json: unknown = JSON.parse(readFileSync(sitesFile, "utf8"));
  const catalog = (await loadFlightModel()).readSites(json);
  const { sites } = json as {
    sites: readonly { id: string; kinds?: readonly string[] }[];
  };
  const degrees = 180 / Math.PI;
  return sites
    .filter(({ kinds }) => kinds?.includes("launch-pad") === true)
    .flatMap(({ id }) => {
      const site = catalog.get(id);
      return site === undefined
        ? []
        : [
            {
              name: site.name,
              latitudeDeg: site.position.latitudeRad * degrees,
              longitudeDeg: site.position.longitudeRad * degrees,
            },
          ];
    });
}

export function launchPadsModule(): Plugin {
  return {
    name: "launch-pads",
    resolveId(id) {
      return id === MODULE ? RESOLVED : undefined;
    },
    async load(id) {
      if (id !== RESOLVED) return undefined;
      this.addWatchFile(sitesFile);
      return `export default ${JSON.stringify(await launchPads())};`;
    },
  };
}
