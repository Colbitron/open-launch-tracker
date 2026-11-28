// Which CesiumJS the 3D view is built with, as people name a release: its
// major and minor numbers, such as "1.147". The credits page names it. Only
// the 3D view imports CesiumJS (eslint.config.js), so the version is read
// here, from the package's own package.json, which is all this imports: no
// part of CesiumJS reaches a page that imports this.
import { version } from "cesium/package.json";

export const CESIUM_RELEASE = version.split(".").slice(0, 2).join(".");
