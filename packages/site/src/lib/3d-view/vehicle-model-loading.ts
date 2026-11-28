// When a vehicle's model file is fetched: the first time it is wanted, and
// never before. A mission with no models asks for no file, and neither
// does a viewer who has switched 3D models off, as one who has switched
// the night imagery off is never sent its tiles. Plain code, with no
// CesiumJS in it, so that vehicle-model-loading.test.ts can test exactly
// that; vehicle-models.ts gives it CesiumJS's own loader.
//
// It also says how long the frames must keep coming on a model's account:
// a model that has arrived is made ready to draw over a few frames, and
// nothing else asks for those frames. Every model that arrives is waited
// for, whether or not it is ever drawn, and one that fails on the way is
// let go, so the wait always ends.

/** What loads a model's file and what becomes of the result. */
export interface ModelLoader<Loaded> {
  /** Fetches a file of static/models/ and makes of it what is drawn. */
  load: (file: string) => Promise<Loaded>;
  /**
   * Told when a vehicle's model has arrived for the mission on show. It
   * is then the loader's to make ready, drawn or not.
   */
  onLoaded: (vehicleId: string, loaded: Loaded) => void;
  /** Whether a model that has arrived is ready to draw. */
  ready: (loaded: Loaded) => boolean;
  /**
   * Told when a vehicle's model could not be loaded, or failed while it
   * was made ready: the vehicle keeps its marker.
   */
  onFailed: (vehicleId: string, cause: unknown) => void;
  /** Lets go of a loaded model that is no longer shown. */
  discard: (loaded: Loaded) => void;
}

export interface ModelLoading<Loaded> {
  /**
   * The models of the mission now on show, as the file of each, by a key
   * of the caller's: a vehicle's id, or, for a vehicle drawn with several
   * models, one for each (vehicle-models.ts). Those of the mission before
   * are let go. The rest of this module calls each key a vehicle's.
   */
  show: (files: ReadonlyMap<string, string>) => void;
  /**
   * Whether the models are wanted: the viewer's switch. The first time
   * they are, for a mission, each vehicle's file is asked for, once.
   */
  want: (wanted: boolean) => void;
  /** A vehicle's model, once it has arrived. */
  loaded: (vehicleId: string) => Loaded | undefined;
  /**
   * Whether frames are still needed on a model's account: a file asked
   * for has neither arrived nor failed, or a model that arrived is not
   * yet ready. It ends for every model, drawn or not.
   */
  settling: () => boolean;
  /**
   * A model that arrived has failed while it was made ready: it is let
   * go, and its vehicle keeps its marker, as when its file fails to
   * arrive.
   */
  failed: (vehicleId: string, cause: unknown) => void;
  /** Lets go of everything. */
  clear: () => void;
}

export function createModelLoading<Loaded>(
  loader: ModelLoader<Loaded>,
): ModelLoading<Loaded> {
  let files: ReadonlyMap<string, string> = new Map();
  let wanted = false;
  let asked = new Set<string>();
  let arrived = new Map<string, Loaded>();
  // How many files asked for, for this mission, have neither arrived nor failed.
  let awaited = 0;
  // Tells one mission's models from the next's, for a file that arrives late.
  let mission = 0;

  const ask = () => {
    if (!wanted) return;
    for (const [vehicleId, file] of files) {
      if (asked.has(vehicleId)) continue;
      asked.add(vehicleId);
      const askedFor = mission;
      awaited += 1;
      loader.load(file).then(
        (loaded) => {
          if (askedFor !== mission) {
            loader.discard(loaded);
            return;
          }
          awaited -= 1;
          arrived.set(vehicleId, loaded);
          loader.onLoaded(vehicleId, loaded);
        },
        (cause: unknown) => {
          if (askedFor !== mission) return;
          awaited -= 1;
          loader.onFailed(vehicleId, cause);
        },
      );
    }
  };
  const letGo = () => {
    mission += 1;
    for (const loaded of arrived.values()) loader.discard(loaded);
    asked = new Set();
    arrived = new Map();
    awaited = 0;
  };

  return {
    show(shown) {
      letGo();
      files = shown;
      ask();
    },
    want(now) {
      wanted = now;
      ask();
    },
    loaded: (vehicleId) => arrived.get(vehicleId),
    settling: () =>
      awaited > 0 ||
      [...arrived.values()].some((loaded) => !loader.ready(loaded)),
    failed(vehicleId, cause) {
      const loaded = arrived.get(vehicleId);
      if (loaded === undefined) return;
      arrived.delete(vehicleId);
      loader.discard(loaded);
      loader.onFailed(vehicleId, cause);
    },
    clear() {
      letGo();
      files = new Map();
    },
  };
}
