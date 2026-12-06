// How a page tells the 3D view what to draw. The globe pages' layout mounts
// the 3D view once and keeps it as the globe pages change, so a page cannot
// hand it props. Instead the layout provides one MissionOnGlobe and passes
// its fields to the view, and a page below the layout sets them, and clears
// them when it goes:
//
//   const onGlobe = getMissionOnGlobe();
//   $effect(() => {
//     onGlobe.trajectories = data.trajectories;
//     onGlobe.vehicleNames = data.vehicleNames;
//     onGlobe.vehicleModels = vehicleModelsOf(data.vehicles, data.events, tZeroMs);
//     onGlobe.losses = data.losses;
//   });
//   $effect(() => {
//     onGlobe.missionClockSeconds = clock.seconds;
//     onGlobe.momentOnShowMs = tZeroMs + clock.seconds * 1000;
//   });
//   $effect(() => {
//     onGlobe.viewCenter = center;
//   });
//   onMount(() => () => {
//     onGlobe.clear();
//   });
//
// clear() is called only when the page goes away, never from an effect's
// cleanup: Svelte runs that cleanup before every rerun too, so a page whose
// data changed would lose its mission-clock time, and a paused replay its
// markers.
import type { MissionTrajectories } from "@open-launch-tracker/flight-model";
import { createContext } from "svelte";
import type { Snippet } from "svelte";
import type { ReportedLoss } from "#lib/mission/mission-to-show.js";
import type { VehicleModelChoice } from "#lib/3d-view/vehicle-model-catalog.js";
import type { CenteredView, ViewCenter } from "#lib/mission/view-center.js";

/** The mission the globe shows, and the moment it shows it at. */
export class MissionOnGlobe {
  /**
   * The mission's trajectories, well formed, as parseTrajectoryFile returns
   * them. Undefined shows the bare globe. The value is taken as it is and
   * never changed: replace it to show something else.
   */
  trajectories = $state.raw<MissionTrajectories>();
  /**
   * The name shown beside each vehicle's marker, by vehicle id, from the
   * mission's data. A vehicle without one shows its id.
   */
  vehicleNames = $state.raw<Readonly<Record<string, string>>>();
  /**
   * The 3D model each vehicle is drawn with, and when its fairing goes, by vehicle id
   * (vehicle-model-catalog.ts, `vehicleModelsOf`). A vehicle with none
   * keeps its marker. Undefined is none.
   */
  vehicleModels = $state.raw<Readonly<Record<string, VehicleModelChoice>>>();
  /**
   * The mission-clock time to show the mission at, in seconds. Undefined
   * shows each trajectory from its start, with no vehicle on it.
   */
  missionClockSeconds = $state<number>();
  /**
   * The live moment on the mission clock, in seconds, while the mission is
   * viewed in preview, so that `missionClockSeconds` is later than it:
   * each vehicle is then marked where it is at the live moment too, its
   * marker at the moment on show stands between brackets, and nothing
   * after the live moment is drawn as flown. Undefined otherwise.
   */
  liveClockSeconds = $state<number>();
  /**
   * What a preview shows: the plan, or, where every position on show is
   * Tracked, the projection from the last measurement, or both
   * (text-view.ts, `previewShows`), which the canvas's label says. The
   * plan if undefined.
   */
  previewShows = $state<"plan" | "projection" | "both">();
  /**
   * The moment on show, in milliseconds since the Unix epoch: T-zero plus
   * `missionClockSeconds`. The globe is lit from where the Sun is then.
   * Undefined, as with no mission or no T-zero, lights it for the present.
   */
  momentOnShowMs = $state<number>();
  /**
   * The vehicles reported lost, from the mission's data: from its loss on,
   * a vehicle has no marker. Undefined is none.
   */
  losses = $state.raw<readonly ReportedLoss[]>();
  /**
   * The view center, which the camera stays with: Earth, or a vehicle of
   * the mission by its id, as `{ kind: "vehicle", vehicleId }`. Undefined
   * is Earth. The camera moves to a new center, keeping it in view, or is
   * put there at once if reduced motion is asked for. A vehicle that has
   * no position at the moment on show stays the center, with the camera
   * where its trajectory ends.
   */
  viewCenter = $state.raw<ViewCenter>();
  /**
   * The frame center the mission offers beyond Earth and its vehicles, as
   * its mission file names it: the Sun-Earth L2 point, placed by the
   * mission's T-zero, or the Moon, placed by its published path in the
   * mission's trajectories and turned by the moment on show, with the
   * vehicles whose paths are drawn about it, its followed payloads, in the
   * Sun-Earth rotating frame or, with the Moon, relative to Earth in a
   * frame that does not turn. Undefined for a
   * mission that offers none; a view center of that kind then shows Earth.
   */
  frameCenter = $state.raw<{
    readonly kind: "l2" | "moon";
    readonly tZeroMs: number;
    readonly vehicleIds: readonly string[];
  }>();
  /**
   * The mission's T-zero, as milliseconds since 1970 UTC, by which the
   * Moon its trajectories place is turned. Undefined draws no Moon.
   */
  tZeroMs = $state<number>();
  /**
   * What tells this mission from another, such as its id. When it changes
   * a mission has arrived, and the whole Earth is shown, turned to the
   * side its vehicles are on at the moment on show. Without one, a mission
   * arrives when trajectories are set where there were none.
   */
  missionKey = $state<string>();
  /**
   * Whether the 3D view cannot be shown: without WebGL, or once it has
   * failed. The view sets it; a page reads it, to offer nothing that only
   * the view can do.
   */
  viewUnavailable = $state(false);
  /**
   * Called when the viewer clicks or taps a vehicle on the globe, with the
   * vehicles at that marker, in the mission's order: several while they
   * have not separated. A page sets it to act on the pick, as by making
   * one of them the view center; with none set a pick does nothing.
   */
  onVehiclesPicked: ((vehicleIds: readonly string[]) => void) | undefined;
  /**
   * Where to put the camera about a view center, once, as the viewer left
   * it, with that center: a page sets it as the mission comes on show. The
   * view hands it to the camera as soon as there is one, and sets it back
   * to undefined; the camera holds it until that center is its own, and
   * lets it go if the center changes away from it first. A view of the
   * wrong kind for its center is not taken. Until it is taken, the camera
   * does as it would without it.
   */
  cameraToRestore = $state.raw<CenteredView>();
  /**
   * Called when the viewer has moved the camera by hand and it has come to
   * rest: after a drag, a pinch, the wheel or the keys, and whatever the
   * camera's inertia did after them. Never called for the camera's own
   * moves, nor as it follows a vehicle. A page sets it, to keep the camera
   * with the place the viewer leaves the mission at.
   */
  onCameraMoved: (() => void) | undefined;
  /**
   * The camera's zoom and angle about the view center now, with the center
   * they are about; undefined where the camera places itself, as with the
   * whole Earth fitted to the view, or where there is no 3D view. The
   * layout sets it; a page reads it.
   */
  cameraView: () => CenteredView | undefined = () => undefined;
  /**
   * Whether the viewer has moved the camera by hand since the view center
   * was last set, from the first frame the move shows in; false where there
   * is no 3D view. The layout sets it; a page reads it.
   */
  cameraMovedByHand: () => boolean = () => false;
  /**
   * The vehicles out of view, by their ids, in the mission's order: those
   * with a position at the moment on show whose marker is behind Earth, as
   * the camera sees it, or outside the part of the canvas the interface
   * leaves free (in-view.ts). None while there is no 3D view. The view
   * sets it, as it draws; a page reads it.
   */
  vehiclesOutOfView = $state.raw<readonly string[]>([]);
  /**
   * What a page shows over the globe, at the end of the part of the canvas
   * the interface leaves free: a short notice about what the globe shows,
   * such as that a vehicle is out of view. It comes just after the canvas
   * in the page's order, so a control in it is the next Tab stop from the
   * globe. Undefined shows nothing. A page sets it.
   */
  notice = $state.raw<Snippet>();
  /**
   * Gives the 3D view the keyboard's focus, without scrolling to it; does
   * nothing where there is none. For a control in `notice` that goes while
   * it has the focus, so that the focus is not dropped with it. The layout
   * sets it; a page calls it.
   */
  focusView: () => void = () => undefined;

  /** Goes back to the bare globe, with Earth as the view center. */
  clear(): void {
    this.trajectories = undefined;
    this.vehicleNames = undefined;
    this.vehicleModels = undefined;
    this.missionClockSeconds = undefined;
    this.liveClockSeconds = undefined;
    this.previewShows = undefined;
    this.momentOnShowMs = undefined;
    this.losses = undefined;
    this.viewCenter = undefined;
    this.frameCenter = undefined;
    this.tZeroMs = undefined;
    this.missionKey = undefined;
    this.onVehiclesPicked = undefined;
    this.cameraToRestore = undefined;
    this.onCameraMoved = undefined;
    this.notice = undefined;
  }
}

const [getContext, setContext] = createContext<MissionOnGlobe>();

/** For the globe pages' layout: makes the mission on the globe settable below it. */
export function provideMissionOnGlobe(): MissionOnGlobe {
  return setContext(new MissionOnGlobe());
}

/**
 * The mission on the globe, for a page to set. Call it while a component
 * initializes.
 */
export function getMissionOnGlobe(): MissionOnGlobe {
  return getContext();
}
