<!--
  The settings: a button in the header of every page, and a small popup
  under it with the viewer's choices that belong to the whole site, each
  kept in their browser.

  What is in it:
  - the units, which the text view's own switch also shows and changes
    (src/lib/units.svelte.ts): one choice, in two places;
  - whether Earth's night side shows the night imagery
    (src/lib/night-imagery-choice.svelte.ts), which has no other place.
    It is left out where the 3D view cannot be shown;
  - the data saver, which keeps the globe's maps to what the site holds
    (src/lib/data-saver-choice.svelte.ts). Left out with the night imagery;
  - how vehicles are drawn on the globe: markers, 3D models or both, how
    large the models are and how they are lit (src/lib/vehicle-display.ts).
    Left out with the night imagery, where there is no 3D view.

  The timeline's scale is not here: it is chosen beside the timeline, which
  is the one thing it changes and is on a mission's page only.

  The popup is the browser's own popover, opened by its button
  (`popovertarget`). So it lies over everything else, Escape closes it, as
  does a press anywhere outside it, the button again or "Done", and none of
  that is code of ours. It is not modal: the globe stays in view and in
  reach behind it, so that what a switch changes there is seen at once. To
  the keyboard and to assistive technology it is a disclosure: the button
  says whether it is expanded, and the popup follows the button in the
  page, so Tab goes from the button into it and on from it to the 3D view.
  Nothing in it is animated.
-->
<script lang="ts">
  import type { UnitSystem } from "#lib/format.js";
  import { getTranslator } from "#lib/i18n.js";
  import { getDataSaverChoice } from "#lib/data-saver-choice.svelte.js";
  import { getNightImageryChoice } from "#lib/night-imagery-choice.svelte.js";
  import OptionSwitch from "#lib/OptionSwitch.svelte";
  import { getUnitsPreference } from "#lib/units.svelte.js";
  import { MODEL_LENGTH_PX } from "#lib/3d-view/vehicle-model-placing.js";
  import { markersStandIn } from "#lib/vehicle-display.js";
  import type { VehicleLighting } from "#lib/vehicle-display.js";
  import { getVehicleDisplayChoice } from "#lib/vehicle-display-choice.svelte.js";

  interface Props {
    /** Whether to offer what only the 3D view shows: the night imagery. */
    viewOffered: boolean;
    /**
     * Whether the button stands alone at the end of a page's header, with
     * an edge of its own, rather than in the site name's box; false if
     * omitted.
     */
    alone?: boolean;
  }

  const { viewOffered, alone = false }: Props = $props();

  const t = getTranslator();
  const id = $props.id();
  const units = getUnitsPreference();
  const nightImagery = getNightImageryChoice();
  const dataSaver = getDataSaverChoice();
  const vehicles = getVehicleDisplayChoice();

  let button = $state<HTMLButtonElement>();
  let popup = $state<HTMLElement>();
  let open = $state(false);
  // Whether the browser lets the site keep anything: tried when the popup
  // opens, so that its last line says what is true here.
  let kept = $state(true);

  /** The room kept between the popup and its button, and the screen's edges. */
  const GAP_PX = 8;

  /**
   * Puts the popup under the header its button is in. In the site name's
   * box the popup's start is at the box's start; for a button alone at the
   * end of a page's header, its end is at the button's end. The popup is
   * placed against the page, not the screen, so it stays with the header
   * if the page scrolls under it.
   */
  function place() {
    if (button === undefined || popup === undefined) return;
    const box = (button.closest("header") ?? button).getBoundingClientRect();
    const own = button.getBoundingClientRect();
    const screenInline = document.documentElement.clientWidth;
    const rtl = getComputedStyle(button).direction === "rtl";
    popup.style.insetBlockStart = `${String(box.bottom + window.scrollY + GAP_PX)}px`;
    // How far the popup's edge is from the screen's edge it is placed
    // against.
    let offset: number;
    if (alone) {
      offset = Math.max(rtl ? own.left : screenInline - own.right, GAP_PX);
      popup.style.insetInlineStart = "auto";
      popup.style.insetInlineEnd = `${String(offset)}px`;
    } else {
      offset = Math.max(rtl ? screenInline - box.right : box.left, GAP_PX);
      popup.style.insetInlineEnd = "auto";
      popup.style.insetInlineStart = `${String(offset)}px`;
    }
    // No wider than the screen leaves beside it, its scrollbar left out,
    // which the stylesheet's 100vw counts in.
    popup.style.maxInlineSize = `${String(Math.max(screenInline - offset - GAP_PX, 0))}px`;
    // No taller than the screen leaves under the header: it scrolls within
    // itself on a screen too short for it.
    popup.style.maxBlockSize = `${String(Math.max(window.innerHeight - box.bottom - 2 * GAP_PX, 96))}px`;
  }

  /** An item written and taken away at once, to try the storage. */
  const PROBE_KEY = "open-launch-tracker:storage-probe";

  /**
   * Whether the browser keeps what the site writes. A read is not enough:
   * some browsers let a page read its storage and refuse every write, as
   * Safari did in private windows, or when the storage is full.
   */
  function browserKeepsChoices(): boolean {
    try {
      localStorage.setItem(PROBE_KEY, "1");
      localStorage.removeItem(PROBE_KEY);
      return true;
    } catch {
      return false;
    }
  }

  function onBeforeToggle(event: ToggleEvent) {
    if (event.newState !== "open") return;
    kept = browserKeepsChoices();
    place();
  }

  function onToggle(event: ToggleEvent) {
    open = event.newState === "open";
    if (open) return;
    // The focus goes back to the button when the popup closes with the
    // focus in it, as on Escape or "Done". Browsers do that themselves
    // only where the button had the focus when it opened, which a click
    // does not give it in Safari; the focus was then dropped.
    const focused = document.activeElement;
    if (
      focused === null ||
      focused === document.body ||
      popup?.contains(focused) === true
    ) {
      button?.focus();
    }
  }

  // The header moves when the window changes size.
  $effect(() => {
    if (!open) return;
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
    };
  });
</script>

<button
  class="open"
  class:alone
  type="button"
  bind:this={button}
  popovertarget="{id}-popup"
  aria-label={t("settings.name")}
  title={t("settings.name")}
  aria-expanded={open}
  aria-controls="{id}-popup"
>
  <!-- A gear. -->
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path
      fill-rule="evenodd"
      d="M6.64 3.09 6.84 1.1h2.32l.2 1.99 1.15.47 1.55-1.26 1.64 1.64-1.26 1.55.47 1.15 1.99.2v2.32l-1.99.2-.47 1.15 1.26 1.55-1.64 1.64-1.55-1.26-1.15.47-.2 1.99H6.84l-.2-1.99-1.15-.47-1.55 1.26-1.64-1.64 1.26-1.55-.47-1.15-1.99-.2V6.84l1.99-.2.47-1.15L2.3 3.94 3.94 2.3l1.55 1.26ZM8 5.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 1 0 0-4.6Z"
    />
  </svg>
</button>

<div
  class="popup"
  id="{id}-popup"
  popover
  role="group"
  aria-labelledby="{id}-name"
  bind:this={popup}
  onbeforetoggle={onBeforeToggle}
  ontoggle={onToggle}
>
  <h2 id="{id}-name">{t("settings.name")}</h2>

  <div class="choice">
    <span id="{id}-units">{t("units.name")}</span>
    <OptionSwitch
      labelledBy="{id}-units"
      options={[
        { value: "metric", label: t("units.metric") },
        { value: "imperial", label: t("units.imperial") },
      ]}
      value={units.units}
      onChoose={(system: UnitSystem) => {
        units.choose(system);
      }}
    />
  </div>

  {#if viewOffered}
    <div class="choice">
      <span id="{id}-night">{t("settings.nightImagery")}</span>
      <OptionSwitch
        labelledBy="{id}-night"
        options={[
          { value: "on", label: t("settings.on") },
          { value: "off", label: t("settings.off") },
        ]}
        value={nightImagery.on ? "on" : "off"}
        onChoose={(value: "on" | "off") => {
          nightImagery.choose(value === "on");
        }}
      />
    </div>
    <p class="hint">{t("settings.nightImageryHint")}</p>

    <div class="choice">
      <span id="{id}-saver">{t("settings.dataSaver")}</span>
      <OptionSwitch
        labelledBy="{id}-saver"
        options={[
          { value: "on", label: t("settings.on") },
          { value: "off", label: t("settings.off") },
        ]}
        value={dataSaver.on ? "on" : "off"}
        onChoose={(value: "on" | "off") => {
          dataSaver.choose(value === "on");
        }}
      />
    </div>
    <p class="hint">{t("settings.dataSaverHint")}</p>

    <div class="choice">
      <span id="{id}-markers">{t("settings.vehicleMarkers")}</span>
      <OptionSwitch
        labelledBy="{id}-markers"
        options={[
          { value: "on", label: t("settings.on") },
          { value: "off", label: t("settings.off") },
        ]}
        value={vehicles.display.markers ? "on" : "off"}
        onChoose={(value: "on" | "off") => {
          vehicles.choose("markers", value === "on");
        }}
      />
    </div>
    <div class="choice">
      <span id="{id}-models">{t("settings.vehicleModels")}</span>
      <OptionSwitch
        labelledBy="{id}-models"
        options={[
          { value: "on", label: t("settings.on") },
          { value: "off", label: t("settings.off") },
        ]}
        value={vehicles.display.models ? "on" : "off"}
        onChoose={(value: "on" | "off") => {
          vehicles.choose("models", value === "on");
        }}
      />
    </div>
    <p class="hint">{t("settings.vehicleDisplayHint")}</p>
    <!-- Always present, so that assistive technology says it when it
         appears: with both switched off, markers are drawn all the same. -->
    <p class="hint" role="status">
      {markersStandIn(vehicles.display)
        ? t("settings.vehicleDisplayBothOff")
        : ""}
    </p>

    <!-- The size of the models: a slider, named by the words before it,
         whose value is said as a length. It is out of use while 3D models
         are off, when it would change nothing on show. The size written
         beside it is for the eye alone: the slider says its own value, and
         an `output` element is a status, which would have it said twice
         at every step. -->
    <div class="choice">
      <label for="{id}-size">{t("settings.modelSize")}</label>
      <span class="value" aria-hidden="true"
        >{t("settings.modelSizeValue", {
          pixels: vehicles.display.modelLengthPx,
        })}</span
      >
      <input
        id="{id}-size"
        class="slider"
        type="range"
        min={MODEL_LENGTH_PX.least}
        max={MODEL_LENGTH_PX.most}
        step={MODEL_LENGTH_PX.step}
        value={vehicles.display.modelLengthPx}
        aria-valuetext={t("settings.modelSizeSpoken", {
          pixels: vehicles.display.modelLengthPx,
        })}
        disabled={!vehicles.display.models}
        oninput={(event) => {
          vehicles.choose("modelLengthPx", Number(event.currentTarget.value));
        }}
      />
    </div>
    <p class="hint">{t("settings.modelSizeHint")}</p>

    <!-- The light on the models (vehicle-display.ts, VehicleLighting):
         three options, named by the words before them, like the
         switches above. Out of use while 3D models are off, as the size's
         slider is, when it would change nothing on show. -->
    <div class="choice">
      <span id="{id}-lighting">{t("settings.modelLighting")}</span>
      <OptionSwitch
        labelledBy="{id}-lighting"
        options={[
          { value: "camera", label: t("settings.lightingCamera") },
          { value: "sun-dim-night", label: t("settings.lightingDayAndNight") },
          { value: "sun-only", label: t("settings.lightingSunOnly") },
        ]}
        value={vehicles.display.lighting}
        disabled={!vehicles.display.models}
        onChoose={(value: VehicleLighting) => {
          vehicles.choose("lighting", value);
        }}
      />
    </div>
    <p class="hint">{t("settings.modelLightingHint")}</p>
  {/if}

  <div class="end">
    <p class="hint">{t(kept ? "settings.kept" : "settings.notKept")}</p>
    <button
      class="button"
      type="button"
      popovertarget="{id}-popup"
      popovertargetaction="hide">{t("settings.close")}</button
    >
  </div>
</div>

<style>
  /* On a globe page the button is part of the site name's box, beside the
     name and as tall as it, so the box is no taller for it: a line sets the
     two apart. It is 44 CSS pixels wide. */
  .open {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--control-size);
    margin: 0;
    padding: 0;
    border: 0;
    border-inline-start: 1px solid var(--color-border);
    border-start-end-radius: var(--radius);
    border-end-end-radius: var(--radius);
    background-color: transparent;
    color: var(--color-text);
    cursor: pointer;
  }

  .open:hover {
    background-color: var(--color-control-hover);
  }

  .open:active,
  .open[aria-expanded="true"] {
    background-color: var(--color-control-active);
  }

  /* The focus ring is drawn inside the surface, so that it never lies on
     the globe. */
  .open:focus-visible {
    outline-offset: -0.25rem;
  }

  /* Alone at the end of a page's header: a control of its own, with its
     edge and fill, 44 CSS pixels square. */
  .open.alone {
    block-size: var(--control-size);
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-control);
  }

  .open.alone:hover {
    background-color: var(--color-control-hover);
  }

  .open.alone:active,
  .open.alone[aria-expanded="true"] {
    background-color: var(--color-control-active);
  }

  .open.alone:focus-visible {
    outline-offset: 0.125rem;
  }

  .open svg {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    fill: currentcolor;
  }

  /* The popup: a surface, as wide as a phone's screen leaves and no wider
     than the panel of a wide screen. The browser's own styles for a
     popover center it on the screen; it is placed under the header
     instead (`place`, above). */
  .popup {
    position: absolute;
    inset: auto;
    box-sizing: border-box;
    inline-size: min(20rem, 100vw - 1rem);
    margin: 0;
    padding: var(--space-s) var(--space-m) var(--space-m);
    overflow-y: auto;
    border: 1px solid var(--color-control-edge);
    border-radius: var(--radius);
    background-color: var(--color-surface);
    color: var(--color-text);
  }

  h2 {
    margin: 0 0 var(--space-xs);
    font-size: var(--text-m);
    line-height: 1.5;
  }

  /* A choice: its name, and its switch at the row's end, or under the
     name where the two do not fit on one line. */
  .choice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-xs) var(--space-s);
    margin-block-start: var(--space-s);
    font-size: var(--text-m);
  }

  /* A slider takes the row under its name and its value, and is as tall
     as every other control, so that a finger finds it. */
  .slider {
    flex: 1 0 100%;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: var(--control-size);
    margin: 0;
    accent-color: var(--color-link);
    cursor: pointer;
  }

  .slider:disabled {
    cursor: default;
  }

  .value {
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-variant-numeric: tabular-nums;
  }

  .hint:empty {
    display: none;
  }

  .hint {
    margin: var(--space-xs) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-s);
    line-height: 1.4;
  }

  .end {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: var(--space-s);
    margin-block-start: var(--space-m);
  }

  .end .hint {
    margin: 0;
  }

  .end .button {
    flex: none;
  }

  /* A browser without popovers would show the popup open in the page, and
     its button would do nothing, so neither is shown: the units' switch
     stays in the text view, and the night imagery is on. The site's
     baseline has popovers (README.md, "The settings"). */
  @supports not selector(:popover-open) {
    .open,
    .popup {
      display: none;
    }
  }

  /* Windows high contrast: the open button's state is its fill here, so
     it takes the system's. */
  @media (forced-colors: active) {
    .open[aria-expanded="true"] {
      background-color: Highlight;
      color: HighlightText;
    }
  }
</style>
