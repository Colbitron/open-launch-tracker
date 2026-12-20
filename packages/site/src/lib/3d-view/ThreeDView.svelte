<!--
  The 3D view: one CesiumJS viewer that fills the element it is placed in.
  The globe pages' layout (src/routes/(globe)/+layout.svelte) mounts it
  once, so it stays as the globe pages around it change
  (docs/adr/0002-sveltekit-for-the-site.md). A text page has no globe:
  going to one unmounts the view, and coming back mounts it again.

  Given a mission's trajectories it draws them, and given a mission-clock
  time as well it shows where each vehicle is at that time and which part of
  its trajectory it has flown. Given the live moment too, for a mission
  viewed in preview, it marks where each vehicle is at the live moment,
  draws nothing after that as flown, and says "Preview" beside the marker
  at the moment on show, which stands between brackets. Given neither it shows the bare globe. Given
  a view center it keeps the camera with it: Earth, which is where it
  starts, a vehicle of the mission, or, for a mission given a frame center,
  the Sun-Earth L2 point or the Moon, with the paths of the vehicles named
  for it drawn about it in the Sun-Earth rotating frame, or, with the Moon,
  relative to Earth in a frame that does not turn. With Earth or a vehicle as the
  center, a vehicle far from Earth has its path drawn in the frame that
  does not turn with Earth. Where the mission's trajectories place the
  Moon, as every mission's do, the Moon is drawn with its orbit, with its
  4K map fetched as the mission arrives where the mission offers the Moon
  as a center, and a small map otherwise. A click or a tap on a vehicle's
  marker is told to whoever mounted it, who may make that vehicle the
  center. Given a camera to restore it puts the camera there about the
  center, once, and it tells whoever mounted it when the viewer's own move
  of the camera has come to rest, and where the camera is when asked. It
  tells them too which vehicles are out of view, behind Earth or outside
  the part of the canvas the interface leaves free, and shows a notice
  they hand it at the end of that part.

  The globe is lit from the Sun: from where it is at the moment on show,
  given that, and otherwise from where it is at the present. Its night side
  shows the Earth at night, unless the viewer has switched that off
  (day-night.ts).

  CesiumJS is loaded in the browser only, by a dynamic import, so pages
  prerender without it and start without waiting for it. When WebGL is
  unavailable, CesiumJS does not load, or drawing stops for good, a short
  message takes the viewer's place.
-->
<script lang="ts">
  import {
    asFlownSourceOfLabel,
    lastMeasurementMsOfLabel,
  } from "@open-launch-tracker/flight-model";
  import type {
    BodyPath,
    MissionTrajectories,
    PositionLabel,
  } from "@open-launch-tracker/flight-model";
  import { onMount, untrack } from "svelte";
  import type { Snippet } from "svelte";
  import { resolve } from "$app/paths";
  import { PUBLISHED_FILES_ADDRESS } from "$app/env/public";
  import { loadStyles } from "#lib/3d-view/cesium-files.js";
  import { imageryDataRoot } from "#lib/3d-view/earth-tiles.js";
  import { webglAvailable } from "#lib/3d-view/webgl-available.js";
  import type {
    DrawnLine,
    Marker,
    MissionDrawing,
  } from "#lib/3d-view/mission-drawing.js";
  import type { FarPaths, FrameCenter } from "#lib/3d-view/frame-center.js";
  import type { ReportedLoss } from "#lib/mission/mission-to-show.js";
  import type { VehicleModelChoice } from "#lib/3d-view/vehicle-model-catalog.js";
  import { DEFAULT_VEHICLE_DISPLAY } from "#lib/vehicle-display.js";
  import type { VehicleDisplay } from "#lib/vehicle-display.js";
  import type { CenteredView, ViewCenter } from "#lib/mission/view-center.js";
  import type {
    CameraState,
    FrameCenterOnShow,
    MarkerRole,
    MissionOnShow,
    MoonOnShow,
    ViewerHandle,
  } from "#lib/3d-view/viewer.js";
  import { viewerFormatters } from "#lib/format.js";
  import { breakBetweenNames } from "#lib/3d-view/marker-text.js";
  import { getTranslator, isolated } from "#lib/i18n.js";

  interface Props {
    /**
     * The mission's trajectories, well formed, as parseTrajectoryFile
     * returns them. Undefined shows the bare globe.
     */
    trajectories?: MissionTrajectories | undefined;
    /**
     * The name shown beside each vehicle's marker, by vehicle id, from the
     * mission's data. A vehicle without one shows its id.
     */
    vehicleNames?: Readonly<Record<string, string>> | undefined;
    /**
     * The mission-clock time to show the mission at, in seconds. Undefined
     * shows each trajectory from its start, with no vehicle on it.
     */
    missionClockSeconds?: number | undefined;
    /**
     * The live moment on the mission clock, in seconds, while the mission
     * is viewed in preview; undefined otherwise. See `MissionOnGlobe`.
     */
    liveClockSeconds?: number | undefined;
    /**
     * What a preview shows, which the canvas's label says: the plan, or the
     * projection of Tracked positions from their last measurement, or both.
     * The plan if omitted.
     */
    previewShows?: "plan" | "projection" | "both" | undefined;
    /**
     * The moment on show, in milliseconds since the Unix epoch, which the
     * globe is lit for. Undefined, as with no mission, lights it for the
     * present.
     */
    momentOnShowMs?: number | undefined;
    /**
     * Whether Earth's night side shows the night imagery: the viewer's
     * choice. On if omitted.
     */
    nightImagery?: boolean | undefined;
    /**
     * Whether the viewer's "Data saver" is on: nothing sharper than what
     * the site holds is asked for while it is. Off if omitted.
     */
    dataSaver?: boolean | undefined;
    /**
     * The 3D model each vehicle is drawn with, by vehicle id
     * (vehicle-model-catalog.ts). A vehicle with none keeps its marker.
     * None if omitted.
     */
    vehicleModels?: Readonly<Record<string, VehicleModelChoice>> | undefined;
    /**
     * How vehicles are drawn, as markers, as 3D models or as both, and how
     * large the models are: the viewer's choices (vehicle-display.ts).
     * Both on, at the size the setting starts with, if omitted.
     */
    vehicleDisplay?: VehicleDisplay | undefined;
    /**
     * The vehicles reported lost: from its loss on, a vehicle has no
     * marker. None if omitted.
     */
    losses?: readonly ReportedLoss[] | undefined;
    /**
     * The view center: Earth, or a vehicle of the mission by its id. The
     * camera stays with it. Earth if omitted.
     */
    viewCenter?: ViewCenter | undefined;
    /**
     * The frame center the mission offers, beyond Earth and its vehicles:
     * the Sun-Earth L2 point, placed by the mission's T-zero, or the Moon,
     * placed by its path in `trajectories` (`bodies`), with the vehicles
     * whose paths are drawn about it. None if omitted.
     */
    frameCenter?:
      | {
          readonly kind: "l2" | "moon";
          readonly tZeroMs: number;
          readonly vehicleIds: readonly string[];
        }
      | undefined;
    /**
     * The mission's T-zero, as milliseconds since 1970 UTC, by which the
     * Moon is turned; without it the Moon is not drawn.
     */
    tZeroMs?: number | undefined;
    /**
     * What tells the mission on show from another. When it changes, a
     * mission has arrived: the whole Earth is shown, turned to the side its
     * vehicles are on, unless the camera has been moved by hand.
     */
    missionKey?: string | undefined;
    /**
     * Told whether the 3D view cannot be shown, when that is known and when
     * it changes, so that a page offers nothing that only the view can do.
     */
    onUnavailable?: ((unavailable: boolean) => void) | undefined;
    /**
     * Told when the viewer clicks or taps a vehicle on the globe: the
     * vehicles at that marker, in the mission's order, several while they
     * have not separated. The view changes nothing by itself; whoever is
     * told chooses the view center.
     */
    onPick?: ((vehicleIds: readonly string[]) => void) | undefined;
    /**
     * Where to put the camera about a view center, once, as a viewer left
     * it, with that center; `onCameraRestored` is told when it has been
     * given to the camera, which takes it once that center is its own. See
     * `MissionOnGlobe`.
     */
    cameraToRestore?: CenteredView | undefined;
    onCameraRestored?: (() => void) | undefined;
    /**
     * Told when the viewer has moved the camera by hand and it has come to
     * rest. See `MissionOnGlobe`.
     */
    onCameraMoved?: (() => void) | undefined;
    /**
     * Told which vehicles are out of view, in the mission's order, when
     * that changes, and that none is when the view has no viewer. See
     * `MissionOnGlobe`.
     */
    onOutOfView?: ((vehicleIds: readonly string[]) => void) | undefined;
    /**
     * A short notice shown over the canvas, at the end of the part the
     * interface leaves free. See `MissionOnGlobe`.
     */
    notice?: Snippet | undefined;
  }

  const {
    trajectories,
    vehicleNames,
    missionClockSeconds,
    liveClockSeconds,
    previewShows = "plan",
    momentOnShowMs,
    nightImagery = true,
    dataSaver = false,
    vehicleModels,
    vehicleDisplay = DEFAULT_VEHICLE_DISPLAY,
    losses,
    viewCenter,
    frameCenter,
    tZeroMs,
    missionKey,
    onUnavailable,
    onPick,
    cameraToRestore,
    onCameraRestored,
    onCameraMoved,
    onOutOfView,
    notice,
  }: Props = $props();

  /**
   * The camera's zoom and angle about the view center now, with the center
   * they are about; undefined where the camera places itself, or with no
   * viewer. Never throws.
   */
  export function cameraView(): CenteredView | undefined {
    try {
      return viewer?.cameraView();
    } catch (cause) {
      // For whoever looks into it: the place is kept without the camera.
      console.warn("The camera could not be read.", cause);
      return undefined;
    }
  }

  /**
   * Whether the viewer has moved the camera by hand since the view center
   * was last set; false with no viewer. Never throws.
   */
  export function cameraMovedByHand(): boolean {
    try {
      return viewer?.cameraMovedByHand() ?? false;
    } catch (cause) {
      console.warn("The camera could not be read.", cause);
      return false;
    }
  }

  /**
   * Gives the canvas the keyboard's focus, without scrolling the page to
   * it; does nothing with no viewer. Never throws.
   */
  export function focus(): void {
    try {
      viewer?.focus();
    } catch (cause) {
      console.warn("The 3D view could not take the focus.", cause);
    }
  }

  const t = getTranslator();
  const id = $props.id();

  type Status = "waiting" | "loading" | "ready" | "noWebgl" | "failed";

  // Prerendered pages carry "waiting", which shows nothing: a page that
  // never runs its JavaScript must not say that the 3D view is loading.
  let status = $state<Status>("waiting");
  let container = $state<HTMLElement>();
  let credits = $state<HTMLElement>();
  // How tall the credits are, for the free part to end above them below
  // the width of the wide layout, where they are a line over the canvas.
  let creditsBlockSize = $state(0);
  // How wide they are, for the page's notice beside them in the wide
  // layout to leave them room, published on the document's root as
  // --credits-inline-size, since the notice is not inside the view.
  let creditsInlineSize = $state(0);
  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      "--credits-inline-size",
      `${String(creditsInlineSize)}px`,
    );
    return () => {
      root.style.removeProperty("--credits-inline-size");
    };
  });
  // Laid over the part of the canvas the interface does not cover.
  let freeArea = $state<HTMLElement>();

  $effect(() => {
    onUnavailable?.(status === "noWebgl" || status === "failed");
  });

  const message = $derived(
    status === "loading"
      ? t("view3d.loading")
      : status === "noWebgl"
        ? t("view3d.noWebgl")
        : status === "failed"
          ? t("view3d.failed")
          : "",
  );

  // The viewer in use. After a lost WebGL context it is a new one, which
  // starts empty; the effects below then draw the mission on it again.
  let viewer = $state.raw<ViewerHandle>();

  // A viewer says which vehicles are out of view as it draws. With a new
  // one, or none, none is known to be, until it draws.
  let toldOutOfViewFor: ViewerHandle | undefined;
  $effect(() => {
    if (viewer === toldOutOfViewFor) return;
    toldOutOfViewFor = viewer;
    untrack(() => onOutOfView?.([]));
  });

  // The planning of a mission's drawing. It arrives with viewer.ts, so
  // that the flight-model library's sampling is not in the JavaScript every
  // page starts with.
  let planMissionDrawing =
    $state.raw<
      (
        mission: MissionTrajectories,
        losses: readonly ReportedLoss[],
      ) => MissionDrawing
    >();

  // The planning of the paths about a frame center, which arrives with
  // viewer.ts for the same reason.
  let framePlanning = $state.raw<{
    planFramePath: (
      trajectory: MissionTrajectories["trajectories"][number],
      center: FrameCenter,
      vehicleIndex: number,
    ) => DrawnLine[];
    sunEarthL2Center: (tZeroMs: number) => FrameCenter;
    moonCenter: (moon: BodyPath, tZeroMs: number) => FrameCenter;
    moonPathOf: (
      trajectories: MissionTrajectories | undefined,
    ) => BodyPath | undefined;
    farPathsOf: (
      trajectories: MissionTrajectories["trajectories"],
      vehicleIds: readonly string[],
    ) => FarPaths;
    forVehicle: (line: DrawnLine, vehicleIndex: number) => DrawnLine;
  }>();

  // Sampling every trajectory is the costly part of drawing a mission, so
  // it is done once for each mission, not once for each viewer or time.
  const drawing = $derived.by(() => {
    if (trajectories === undefined || planMissionDrawing === undefined) {
      return undefined;
    }
    try {
      return planMissionDrawing(trajectories, losses ?? []);
    } catch (cause) {
      // For whoever looks into it; the globe stays, without the mission.
      console.warn("The mission's trajectories could not be drawn.", cause);
      return undefined;
    }
  });

  // The Moon, where the trajectories place it, as every mission's do: drawn
  // at its published place, turned by the moment on show, with the 4K map
  // where the mission offers it as a center and a small one otherwise.
  const moon = $derived.by((): MoonOnShow | undefined => {
    const bodies = trajectories?.bodies;
    const path = framePlanning?.moonPathOf(trajectories);
    const at = frameCenter?.tZeroMs ?? tZeroMs;
    if (bodies === undefined || path === undefined || at === undefined) {
      return undefined;
    }
    return {
      path,
      inertialAxesInIcrf: bodies.inertialAxesInIcrf,
      tZeroMs: at,
      map: frameCenter?.kind === "moon" ? "4k" : "small",
    };
  });

  // The paths of the vehicles that go far from Earth, each planned only
  // when a view first draws it, once for each mission: Earth and vehicle
  // views draw them point by point, and the Moon view the same lines in
  // the frame that does not turn with Earth.
  const farPaths = $derived.by((): FarPaths | undefined => {
    if (
      framePlanning === undefined ||
      drawing === undefined ||
      trajectories === undefined
    ) {
      return undefined;
    }
    try {
      const paths = framePlanning.farPathsOf(
        trajectories.trajectories,
        drawing.vehicleIds,
      );
      return paths.vehicleIds.length === 0 ? undefined : paths;
    } catch (cause) {
      // For whoever looks into it; the paths stay over the turning Earth.
      console.warn("The paths far from Earth could not be drawn.", cause);
      return undefined;
    }
  });

  // The paths about the frame center, planned once for each mission and
  // T-zero, when the center is first drawn, like the mission's own lines.
  const frameLines = $derived.by(() => {
    if (
      frameCenter === undefined ||
      framePlanning === undefined ||
      drawing === undefined ||
      trajectories === undefined
    ) {
      return undefined;
    }
    const { kind, tZeroMs, vehicleIds } = frameCenter;
    const planning = framePlanning;
    const { trajectories: all } = trajectories;
    try {
      // The Moon is placed by its path in the trajectories, where they
      // have one; with none it is not offered.
      const moonPath = moon?.path;
      if (kind === "moon" && moonPath === undefined) return undefined;
      const shownIds = vehicleIds.filter((vehicleId) =>
        drawing.vehicleIds.includes(vehicleId),
      );
      const center =
        kind === "moon" && moonPath !== undefined
          ? planning.moonCenter(moonPath, tZeroMs)
          : planning.sunEarthL2Center(tZeroMs);
      // About the Moon, the lines far from Earth in the inertial frame,
      // planned once for this view and the others.
      const paths =
        kind === "moon"
          ? (farPaths ?? planning.farPathsOf(all, drawing.vehicleIds))
          : undefined;
      let planned: readonly DrawnLine[] | undefined;
      const lines = () => {
        try {
          planned ??= shownIds.flatMap((vehicleId, index) => {
            if (paths !== undefined) {
              return (paths.pathOf(vehicleId)?.inertial ?? []).map((line) =>
                planning.forVehicle(line, index),
              );
            }
            const trajectory = all.find((each) => each.vehicleId === vehicleId);
            return trajectory === undefined
              ? []
              : planning.planFramePath(trajectory, center, index);
          });
        } catch (cause) {
          // For whoever looks into it; the center is offered without its
          // paths.
          console.warn(
            "The paths about the frame center could not be drawn.",
            cause,
          );
          planned = [];
        }
        return planned;
      };
      return { kind, center, lines, vehicleIds: shownIds };
    } catch (cause) {
      // For whoever looks into it; the center is offered without its paths.
      console.warn(
        "The paths about the frame center could not be drawn.",
        cause,
      );
      return undefined;
    }
  });

  const frameDrawing = $derived.by((): FrameCenterOnShow | undefined => {
    if (frameLines === undefined) return undefined;
    // Read here, so that a change of language gives the marks new words.
    return {
      center: frameLines.center,
      lines: frameLines.lines,
      vehicleIds: frameLines.vehicleIds,
      words: {
        earth: t("view3d.frame.earth"),
        center:
          frameLines.kind === "moon"
            ? t("view3d.frame.moon")
            : t("view3d.frame.l2"),
        sun: t("view3d.frame.sun"),
      },
    };
  });

  function markerMessage(label: PositionLabel) {
    const { kind, approximate } = label;
    // As-flown data names its source where a last measurement would be:
    // every position is measured as of its own moment (docs/spec/
    // product.md, "Position labels").
    if (asFlownSourceOfLabel(label) !== undefined) {
      return approximate
        ? ("view3d.marker.trackedAsFlownApproximate" as const)
        : ("view3d.marker.trackedAsFlown" as const);
    }
    if (kind === "Tracked") {
      return approximate
        ? ("view3d.marker.trackedApproximate" as const)
        : ("view3d.marker.tracked" as const);
    }
    return approximate
      ? ("view3d.marker.predictedApproximate" as const)
      : ("view3d.marker.predicted" as const);
  }

  /** The names of vehicles, for those the mission's data names. */
  function named(
    vehicleIds: readonly string[],
    names: Readonly<Record<string, string>> = {},
  ) {
    return vehicleIds.map((id) =>
      Object.hasOwn(names, id) ? (names[id] ?? id) : id,
    );
  }

  const mission = $derived.by((): MissionOnShow | undefined => {
    if (drawing === undefined) return undefined;
    // Read here, so that new names make new text beside the markers.
    const names = vehicleNames;
    const models = vehicleModels;
    // The text itself is made later, by the viewer, where Svelte does not
    // follow what it reads. The translator reads the interface language at
    // each lookup, so this one makes a change of language, like new names,
    // give the markers new text.
    t("view3d.marker.predicted", { vehicles: [] });
    return {
      drawing,
      vehicleModels: models,
      // A Tracked position shows the date of its last measurement
      // (docs/spec/product.md, "Position labels"): beside a marker, in the
      // text view's words, short, the day alone in UTC, since the source
      // gives a day with no time of day. The viewer calls this in the
      // browser, where the viewer's formatters exist.
      //
      // In a preview the text begins with what the marker stands for:
      // "Live" where the vehicle is at the live moment, "Preview" where
      // the plan puts it at the moment on show.
      //
      // The text of vehicles that have not separated names them all, and
      // where one line of it is wider than the free part, as Falcon Heavy's
      // four are on a phone, the names go on as many lines as it takes.
      markerText: (
        marker: Marker,
        role: MarkerRole,
        fits: (line: string) => boolean,
      ) =>
        breakBetweenNames(
          (vehicles) => {
            const measuredMs = lastMeasurementMsOfLabel(marker.label);
            const text = t(markerMessage(marker.label), {
              vehicles,
              date:
                measuredMs === undefined
                  ? ""
                  : viewerFormatters().utcShortDate(measuredMs),
              // As the text view passes it: a source's name may be
              // written in another direction from the words around it.
              source: isolated(asFlownSourceOfLabel(marker.label) ?? ""),
            });
            return role === "on-show"
              ? text
              : t(`view3d.marker.${role}`, { marker: text });
          },
          named(marker.vehicleIds, names),
          fits,
        ),
    };
  });

  // Whether the mission on show is being viewed in preview.
  const preview = $derived(
    drawing !== undefined &&
      missionClockSeconds !== undefined &&
      liveClockSeconds !== undefined &&
      missionClockSeconds > liveClockSeconds,
  );

  // The canvas is described by what it shows, and what its camera stays
  // with. Where each vehicle is, and how that is known, is for the text
  // view to say.
  const canvasLabel = $derived.by(() => {
    if (drawing === undefined) return t("view3d.canvasLabel");
    const vehicles = named(drawing.vehicleIds, vehicleNames);
    const centered =
      viewCenter?.kind === "vehicle" &&
      drawing.vehicleIds.includes(viewCenter.vehicleId)
        ? named([viewCenter.vehicleId], vehicleNames)[0]
        : viewCenter?.kind === "l2" && frameCenter?.kind === "l2"
          ? t("view3d.frame.l2Center")
          : viewCenter?.kind === "moon" && frameCenter?.kind === "moon"
            ? t("view3d.frame.moonCenter")
            : undefined;
    const label =
      centered === undefined
        ? t("view3d.canvasLabelMission", { vehicles })
        : t("view3d.canvasLabelCentered", {
            vehicles,
            // A name from the mission's data, in whatever direction it runs.
            center: isolated(centered),
          });
    // In a preview the canvas says so: what it shows has not happened.
    if (!preview) return label;
    return t(
      previewShows === "projection"
        ? "view3d.canvasLabelPreviewProjected"
        : previewShows === "both"
          ? "view3d.canvasLabelPreviewMixed"
          : "view3d.canvasLabelPreview",
      { label },
    );
  });

  /**
   * Ends the 3D view for good and shows the message in its place. The rest
   * of the page, the replay controls and the text view included, carries on.
   */
  function fail(cause: unknown) {
    if (status === "failed") return;
    // For whoever looks into it; the page itself shows the message.
    console.warn("The 3D view failed.", cause);
    const failed = viewer;
    viewer = undefined;
    status = "failed";
    // Taking down a viewer that has failed can throw in turn. That must
    // not escape into the effect or callback that called this, where it
    // would take the page down: the view has ended either way.
    try {
      failed?.destroy();
    } catch (more) {
      console.warn("The failed 3D view could not be taken down.", more);
    }
  }

  // Each of these calls into CesiumJS, which can throw. A throw here must
  // end the 3D view, like any other failure of it, and not reach Svelte,
  // where it would take the page down with it.
  $effect(() => {
    try {
      viewer?.setCanvasLabel(canvasLabel);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.drawMission(mission, missionKey, frameDrawing, moon, farPaths);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setMissionClockSeconds(missionClockSeconds);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setLiveClockSeconds(liveClockSeconds);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setMomentOnShow(momentOnShowMs);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setNightImagery(nightImagery);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setDataSaver(dataSaver);
    } catch (cause) {
      fail(cause);
    }
  });
  $effect(() => {
    try {
      viewer?.setVehicleDisplay(vehicleDisplay);
    } catch (cause) {
      fail(cause);
    }
  });
  // After those above, so that the viewer knows the mission and the
  // moment when it is told the center.
  $effect(() => {
    try {
      viewer?.setViewCenter(viewCenter ?? { kind: "earth" });
    } catch (cause) {
      fail(cause);
    }
  });

  // Given once, with its center, which the camera waits for, so the order
  // of this and the center's effect does not matter. A viewer made after a
  // lost WebGL context carries on from the last one's camera instead.
  $effect(() => {
    const restore = cameraToRestore;
    if (viewer === undefined || restore === undefined) return;
    try {
      viewer.restoreCameraView(restore);
    } catch (cause) {
      fail(cause);
    }
    onCameraRestored?.();
  });

  onMount(() => {
    // Without WebGL there is no reason to download CesiumJS at all.
    if (!webglAvailable()) {
      status = "noWebgl";
      return;
    }
    status = "loading";

    const unmount = new AbortController();

    void (async () => {
      try {
        const siteRoot = resolve("/");
        // The stylesheet and CesiumJS load side by side.
        const [
          {
            createViewer,
            planMissionDrawing: plan,
            planFramePath,
            sunEarthL2Center,
            moonCenter,
            moonPathOf,
            farPathsOf,
            forVehicle,
          },
        ] = await Promise.all([
          import("#lib/3d-view/viewer.js"),
          loadStyles(siteRoot),
        ]);
        if (unmount.signal.aborted || !container || !credits || !freeArea) {
          return;
        }
        planMissionDrawing = plan;
        framePlanning = {
          planFramePath,
          sunEarthL2Center,
          moonCenter,
          moonPathOf,
          farPathsOf,
          forVehicle,
        };
        const elements = { container, creditContainer: credits, freeArea };
        const start = (onContextLost: () => void, camera?: CameraState) =>
          createViewer({
            ...elements,
            siteRoot,
            imageryDataRoot: imageryDataRoot(
              PUBLISHED_FILES_ADDRESS,
              location.origin,
            ),
            canvasLabel,
            keysHintId: `${id}-keys`,
            imageryCredit: t("view3d.imageryCredit"),
            moonImageryCredit: t("view3d.moonImageryCredit"),
            nightImagery,
            dataSaver,
            vehicleDisplay,
            onFailure: fail,
            onPick: (vehicleIds) => onPick?.(vehicleIds),
            onCameraMoved: () => onCameraMoved?.(),
            onOutOfView: (vehicleIds) => onOutOfView?.(vehicleIds),
            onContextLost,
            camera,
          });
        // The browser can take the WebGL context away, when the graphics
        // driver restarts for instance, and then give a new one. The view
        // stays while the globe pages are on show, so after a loss the viewer is made again, once,
        // with its camera where the last one's was: the same view center,
        // at the viewer's distance and angle. If that fails, or the context
        // is lost again, the view ends. The viewer reports a loss after
        // CesiumJS's own callbacks have returned, so it is safe to destroy
        // it here.
        viewer = start(() => {
          let camera: CameraState | undefined;
          try {
            camera = viewer?.cameraState();
          } catch {
            // The new viewer starts with the whole Earth.
          }
          viewer?.destroy();
          viewer = undefined;
          try {
            viewer = start(() => {
              fail(new Error("The WebGL context was lost again."));
            }, camera);
          } catch (cause) {
            fail(cause);
          }
        });
        status = "ready";
      } catch (cause) {
        fail(cause);
      }
    })();

    return () => {
      unmount.abort();
      viewer?.destroy();
    };
  });
</script>

<!-- The attribute tells the layout that there is no globe to make room for,
     only the message. -->
<div
  class="view"
  style:--credits-block-size="{creditsBlockSize}px"
  data-view3d-unavailable={status === "noWebgl" || status === "failed"
    ? ""
    : undefined}
>
  <!-- Removed with whatever CesiumJS left in them when the view fails. -->
  {#if status === "loading" || status === "ready"}
    <div class="viewer" bind:this={container}></div>
    <!-- What the interface leaves free of the canvas; free-area.ts measures
         it. It shows the keyboard's focus on the canvas, which may itself
         reach under the page's panel, and which keys move the camera. -->
    <div class="to-free-end">
      <div class="free" bind:this={freeArea}>
        <p class="keys" id="{id}-keys">{t("view3d.keys")}</p>
        <!-- A page's notice about what the globe shows. It is after the
             canvas in the page's order, so a control in it is the next Tab
             stop from the globe, and it alone here takes the pointer. -->
        {#if status === "ready" && notice !== undefined}
          <div class="notice">{@render notice()}</div>
        {/if}
      </div>
    </div>
    <div
      class="credits"
      bind:this={credits}
      bind:offsetHeight={creditsBlockSize}
      bind:offsetWidth={creditsInlineSize}
    ></div>
  {/if}
  <!-- Always present, so that assistive technology announces a message
       when one appears. -->
  <p class="message" role="status">{message}</p>
</div>

<style>
  .view {
    position: relative;
    block-size: 100%;
    overflow: hidden;

    /*
     * The colors a mission is drawn in, from the identity in app.css;
     * mission-look.ts reads them for CesiumJS. Lines and markers lie on the
     * globe, whose colors run from black space to white ice, so each has a
     * dark casing, and nothing is told by color alone: flown and ahead
     * differ in width, Predicted and Tracked in dashes, approximate in a
     * parted line. Text beside a marker sits on a surface, as all text
     * does, with the contrast app.css gives for text on a surface.
     *
     * The flown part and the markers are in the marker color
     * (docs/spec/site.md, "Look").
     *
     * Contrast of the line colors against the casing: flown 10.1:1, ahead
     * 15.6:1.
     */
    --view3d-flown: var(--color-marker);
    --view3d-ahead: var(--color-text);
    --view3d-casing: var(--color-surface);
    --view3d-label-text: var(--color-text);
    --view3d-label-surface: var(--color-surface);
  }

  .viewer {
    position: absolute;
    inset: 0;
    /* The type of the text beside a marker, also read by mission-look.ts. */
    font-size: var(--text-s);
    font-weight: 600;
  }

  /* The part of the canvas that the interface does not cover: the page's
     layout says how much its panel, the replay controls, the sheet and the
     site name take of the canvas's ends. Nothing here takes the pointer. */
  .to-free-end {
    position: absolute;
    inset-block: 0 var(--view3d-covered-block-end);
    inset-inline: 0 var(--view3d-covered-inline-end);
    pointer-events: none;
  }

  /* Laid in an element from the canvas's top to the free part's end, which
     free-area.ts watches with it: the free part can move without changing
     size, as when the site name's box scrolls away while the sheet rises
     by as much, and the element above it then changes size. */
  .free {
    position: absolute;
    inset-block: var(--view3d-covered-block-start) 0;
    inset-inline: 0;
  }

  /* The keyboard's focus on the canvas: a ring just inside the free part,
     cased in the surface's color so that it shows on bright ground and on
     the dark sky alike (the ring against its casing: 10.0:1). */
  .view:has(:global(canvas:focus-visible)) .free {
    outline: 0.125rem solid var(--color-focus);
    outline-offset: -0.375rem;
    box-shadow: inset 0 0 0 0.5rem var(--color-surface);
  }

  /* The canvas's own ring would lie partly under the interface. */
  .viewer :global(canvas:focus-visible) {
    outline: none;
  }

  /* Which keys move the camera: shown while the canvas has the keyboard's
     focus, at the free part's end, away from the site's name. It is the
     canvas's description at all times. */
  .keys {
    display: none;
    position: absolute;
    inset-block-start: var(--space-m);
    inset-inline-end: var(--space-m);
    max-inline-size: min(20rem, 50%);
    margin: 0;
    padding: var(--space-xs) var(--space-s);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    font-size: var(--text-s);
    line-height: 1.35;
  }

  .view:has(:global(canvas:focus-visible)) .keys {
    display: block;
  }

  /* A page's notice: at the free part's block end, above the replay
     controls on a wide screen and above the sheet and the credits' line on
     a narrow one, so it covers none of them, nor the timeline's hint, which
     lies over the controls' first corner: on a wide screen the notice is
     at the free part's inline end, beside the panel, and below that width,
     where the hint lies over the sheet, in the middle. The keys' note is
     at the free part's start. Around the notice the pointer reaches the
     globe. */
  .notice {
    position: absolute;
    inset-block-end: var(--space-s);
    inset-inline: var(--space-s);
    display: flex;
    justify-content: flex-end;
  }

  .notice > :global(*) {
    pointer-events: auto;
  }

  @media (width < 80rem) {
    .notice {
      inset-block-end: var(--space-xs);
      justify-content: center;
    }
  }

  .message {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    margin: 0;
    padding: var(--space-l);
    text-align: center;
    color: var(--color-text-muted);
    /* The message is not in the way of the globe once the viewer is ready. */
    pointer-events: none;
  }

  .message:empty {
    display: none;
  }

  /* CesiumJS writes the credits of what is on show into this element. Its
     own styles place them over the globe in small white text; here they
     sit on a surface, at the corner of the view, in the interface's type. */
  .credits {
    position: absolute;
    inset-block-end: var(--space-m);
    inset-inline-end: var(--space-m);
    max-inline-size: calc(100% - 2 * var(--space-m));
    padding: var(--space-xs) var(--space-s);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }

  .credits:empty {
    display: none;
  }

  /* Below the width of the wide layout the credits are one small line at
     the start of the free part's end: on a phone that is just above the
     sheet, clear of Earth's disc, where a box across the canvas's corner
     lay over it. */
  @media (width < 80rem) {
    .credits {
      inset-block-end: calc(var(--view3d-covered-block-end) + var(--space-xs));
      inset-inline: var(--space-xs) auto;
      max-inline-size: calc(100% - 2 * var(--space-xs));
      padding: 0.125rem var(--space-xs);
      border: 0;
      line-height: 1.35;
    }

    /* The free part ends above them, so that Earth's disc is fitted clear
       of them. */
    .view:has(.credits:not(:empty)) .to-free-end {
      inset-block-end: calc(
        var(--view3d-covered-block-end) + var(--space-xs) +
          var(--credits-block-size)
      );
    }
  }

  .credits :global(.cesium-widget-credits) {
    position: static;
    display: block;
    padding: 0;
    color: inherit;
    font: inherit;
    text-shadow: none;
  }

  .credits :global(.cesium-credit-textContainer .cesium-credit-wrapper) {
    padding: 0;
  }

  /* On a narrow screen each credit is a line of its own, so that a line
     breaks between credits and never inside one; Earth's, which stands as
     long as the globe does (globe.ts), is the first line, and the Moon's
     comes and goes below it. CesiumJS writes display: inline on each
     wrapper's own style, which only !important overrides. */
  @media (width < 80rem) {
    .credits :global(.cesium-credit-textContainer .cesium-credit-wrapper) {
      display: block !important;
    }

    .credits :global(.cesium-credit-delimiter) {
      display: none;
    }
  }

  .credits :global(.cesium-credit-text) {
    color: inherit;
  }

  .credits :global(:any-link) {
    color: var(--color-link);
  }
</style>
