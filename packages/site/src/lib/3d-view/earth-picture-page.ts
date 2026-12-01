// The page that draws one prepared picture of Earth for the home page, for
// make-earth-pictures.ts alone, which serves it from Vite's dev server at
// /dev/earth-picture/. No page of the site imports it, so no build holds
// it.
//
// It draws the home page's globe (home-globe.ts) on a see-through square
// canvas, `size` pixels a side, lit for the moment `ms`, with the night
// imagery on, waits until every tile of the view and the night imagery
// are in, and gives the picture back as `window.earthPicture`: a promise
// of the canvas's pixels as a PNG, in base64, which the tool encodes.
import { loadStyles } from "#lib/3d-view/cesium-files.js";
import { createHomeGlobe } from "#lib/3d-view/home-globe.js";

declare global {
  interface Window {
    earthPicture?: Promise<string>;
  }
}

const query = new URLSearchParams(location.search);
const size = Number(query.get("size"));
const momentMs = Number(query.get("ms"));

async function draw(): Promise<string> {
  if (!(size > 0) || !Number.isFinite(momentMs)) {
    throw new Error("Give the picture's size and moment: ?size=…&ms=….");
  }
  document.documentElement.style.background = "transparent";
  document.body.style.margin = "0";
  const container = document.createElement("div");
  container.style.inlineSize = `${String(size)}px`;
  container.style.blockSize = `${String(size)}px`;
  const credits = document.createElement("div");
  credits.hidden = true;
  document.body.append(container, credits);
  await loadStyles("/");
  let failure: unknown;
  const globe = createHomeGlobe({
    container,
    creditContainer: credits,
    siteRoot: "/",
    // Levels 0 to 3, which the site holds, are all a picture of this
    // size needs.
    imageryDataRoot: undefined,
    imageryCredit: "",
    dataSaver: false,
    nightImagery: true,
    turnable: false,
    canvasLabel: "",
    keysHintId: undefined,
    momentMs,
    readableCanvas: true,
    onFailure: (cause) => {
      failure = cause;
    },
  });
  await globe.ready;
  // The last of the night imagery's fade, and any tile that came with it.
  await new Promise((resolve) => setTimeout(resolve, 500));
  globe.draw();
  if (failure !== undefined) {
    throw failure instanceof Error
      ? failure
      : new Error("CesiumJS failed while drawing.", { cause: failure });
  }
  // One canvas pixel per CSS pixel: the page is drawn at a density of 1.
  const blob = await new Promise<Blob | null>((resolve) => {
    globe.canvas.toBlob(resolve, "image/png");
  });
  if (blob === null) throw new Error("The canvas gave no picture.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(text);
}

window.earthPicture = draw();
