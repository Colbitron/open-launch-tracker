/**
 * The viewer's choice of the timeline's scale (timeline-scale.ts),
 * remembered in their browser. It is a convenience of one viewer's, like
 * the units, so it is not in the address: a link to a moment opens on the
 * scale of whoever opens it.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:timeline-scale", whose value is the name of a scale,
 * such as "to-scale". It is written only when the viewer chooses, stays on
 * their device, is sent nowhere and says nothing about who they are. It is
 * a setting, not analytics, so it needs no consent.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * choice lasts until the page is left. A stored value that names no scale,
 * as one left by a scale since removed would, is passed over.
 */
import {
  DEFAULT_TIMELINE_SCALE_KIND,
  isTimelineScaleKind,
  type TimelineScaleKind,
} from "#lib/replay/timeline-scale.js";

const STORAGE_KEY = "open-launch-tracker:timeline-scale";

export interface TimelineScaleChoice {
  /** The scale to draw the timeline on. */
  readonly kind: TimelineScaleKind;
  /** Changes the scale, and remembers the choice. */
  choose(kind: TimelineScaleKind): void;
}

/**
 * The scale the browser remembers the viewer chose, or undefined: when none
 * is stored, when what is stored names no scale, and when the browser
 * refuses its storage.
 */
export function rememberedTimelineScaleKind(): TimelineScaleKind | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isTimelineScaleKind(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

/** Remembers the viewer's choice, where the browser allows it. */
export function rememberTimelineScaleKind(kind: TimelineScaleKind): void {
  try {
    localStorage.setItem(STORAGE_KEY, kind);
  } catch {
    // No storage: the choice lasts while the page does.
  }
}

/**
 * The viewer's scale, for a component. Call it while the component
 * initializes. It is the default until the browser's remembered choice has
 * been read, which happens once the component is mounted, so a prerendered
 * page and the browser's first render agree. The read is in an effect,
 * which runs before the browser paints what the component first drew: a
 * timeline on a remembered scale is never seen on the default first.
 */
export function createTimelineScaleChoice(): TimelineScaleChoice {
  let kind = $state<TimelineScaleKind>(DEFAULT_TIMELINE_SCALE_KIND);

  $effect(() => {
    const remembered = rememberedTimelineScaleKind();
    if (remembered !== undefined) kind = remembered;
  });

  return {
    get kind() {
      return kind;
    },
    choose(chosen) {
      kind = chosen;
      rememberTimelineScaleKind(chosen);
    },
  };
}
