import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
import { cesiumAssets } from "./cesium-assets.js";
import { devLiveStates } from "./dev-live-states.js";
import { devSourcesFile } from "./dev-sources-file.js";
import { launchPadsModule } from "./launch-pads.js";
import { publishedFiles } from "./published-files.js";
import { stagingMarker } from "./staging-marker.js";
import { thirdPartyNotices } from "./third-party-notices.js";

export default defineConfig({
  build: {
    // CesiumJS is one chunk of about 4.2 MB, loaded only when the 3D view
    // starts. Vite warns about any chunk over 500 kB, and its limit is one
    // number for every chunk: Vite 8 has no way to raise it for one chunk
    // alone. Raised to 5 MB so that the CesiumJS chunk does not warn on every
    // build, it also hides any other chunk, the site's own code included,
    // growing up to 5 MB. Check the chunk sizes the build lists instead.
    chunkSizeWarningLimit: 5000,
    rolldownOptions: {
      output: {
        // Keep legal comments (/*! … */ or @license) when minifying, which
        // otherwise drops them: the flight model's FDLIBM port carries Sun's
        // notice, which its license requires to be kept with the code.
        // third-party-notices.ts fails the build without it.
        comments: { legal: true, annotation: false, jsdoc: false },
      },
    },
  },
  plugins: [
    cesiumAssets(),
    // For the dev server alone: a mission whose status file is a hand-made
    // live state, and a page of buttons that chooses it. It stands before
    // publishedFiles(), which answers "not found" for what it does not hold.
    devLiveStates(),
    // For the dev server alone: a hand-made sources file for the status
    // page, chosen at /dev/sources-file/?set=<name>.
    devSourcesFile(),
    // Until milestone 3 publishes them, the build publishes the missions in
    // data/ into the published area the site reads by default.
    publishedFiles(),
    // Every build gets `_headers`. A staging build, and no other, is marked
    // not to be indexed; a production build, and no other, gets a robots.txt
    // that allows everything and a sitemap.
    stagingMarker(),
    // Where each launch pad is, for the home page (launch-pads.ts).
    launchPadsModule(),
    // Every build fails unless the FDLIBM port's notice is in what is served.
    thirdPartyNotices(),
    sveltekit({
      // Cloudflare serves the site as static files, and browsers never talk
      // to a server of ours (docs/adr/0001), so every page is prerendered.
      // In strict mode the build fails if any page cannot be.
      adapter: adapter({ strict: true }),
      compilerOptions: {
        // Runes mode for our components; libraries keep their own mode.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes("node_modules") ? undefined : true,
      },
    }),
  ],
});
