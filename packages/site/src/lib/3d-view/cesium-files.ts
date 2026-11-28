// Where CesiumJS's own files are served, and its stylesheet. This module
// takes only the version from CesiumJS's package file, not CesiumJS itself,
// so the 3D view component imports it directly and starts the stylesheet
// loading while viewer.ts, with CesiumJS in it, is still on its way.
import { version } from "cesium/package.json";

/**
 * The folder of CesiumJS's own files, which the cesiumAssets plugin
 * (cesium-assets.ts) serves and copies into the build.
 */
export function cesiumFiles(siteRoot: string): string {
  return `${siteRoot}cesium-${version}/`;
}

/**
 * Adds CesiumJS's stylesheet to the page, once, and waits for it. It is
 * loaded from CesiumJS's own files, not bundled, so that pages do not carry
 * it before the 3D view starts.
 */
export function loadStyles(siteRoot: string): Promise<void> {
  const href = `${cesiumFiles(siteRoot)}Widgets/widgets.css`;
  if (document.head.querySelector(`link[href="${href}"]`)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.addEventListener("load", () => {
      resolve();
    });
    link.addEventListener("error", () => {
      link.remove();
      reject(new Error(`CesiumJS's stylesheet did not load: ${href}`));
    });
    document.head.append(link);
  });
}
