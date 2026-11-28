// Picking a vehicle on the globe: which press of a pointer is a pick, and
// which vehicles are at the place picked. Plain functions, with no
// CesiumJS and no page in them; pick-by-pointer.ts listens to the pointer
// and mission-layer.ts says where the markers are.
//
// A pick is a press that does not move: a click of a mouse, a tap of a
// finger or of a pen. A press that moves is a drag, which turns the globe,
// and picks nothing. What can be picked is a marker and the text beside
// it, which is the larger target and names its vehicles, and the 3D model
// of a vehicle at the marker, where one is drawn: a pick on a model does
// what a pick on its marker does. A trajectory's line cannot be picked:
// before vehicles separate one line stands for several.

/** A place on the canvas, in CSS pixels from its top left corner. */
export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

/** A marker in sight, as it can be picked. */
export interface PickTarget {
  /** The vehicles at the marker, in the mission's order. */
  readonly vehicleIds: readonly string[];
  /** The marker's middle. */
  readonly middle: CanvasPoint;
  /** How far the marker as drawn, its disc or rings or a preview's brackets, reaches from its middle; 0 where it is not drawn. */
  readonly radiusPx: number;
  /** The surface of the text beside it. */
  readonly text: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  /**
   * The 3D models of the marker's vehicles that are on show, as they lie
   * on the canvas: each a line from its base to its nose, with half its
   * width. None if omitted.
   */
  readonly models?: readonly {
    readonly from: CanvasPoint;
    readonly to: CanvasPoint;
    readonly radiusPx: number;
  }[];
}

/** The kind of pointer, as a pointer event names it. */
export type PointerKind = "mouse" | "pen" | "touch";

/**
 * How far a press may move and still be a pick, in CSS pixels. A hand on a
 * mouse holds still; a finger rolls a little as it lifts.
 */
export const PRESS_SLOP_PX: Readonly<Record<PointerKind, number>> = {
  mouse: 4,
  pen: 6,
  touch: 10,
};

/**
 * How near a marker's middle a press must be to pick it, in CSS pixels: a
 * little beyond the marker for a mouse, and for a finger 22, so that the
 * target is 44 across, the size the site gives every control on a phone.
 */
export const PICK_REACH_PX: Readonly<Record<PointerKind, number>> = {
  mouse: 16,
  pen: 18,
  touch: 22,
};

/**
 * Markers whose middles are this near each other are in one place on the
 * screen: no pointer can tell them apart.
 */
const ONE_PLACE_PX = 4;

export function pointerKind(pointerType: string): PointerKind {
  return pointerType === "touch" || pointerType === "pen"
    ? pointerType
    : "mouse";
}

function distance(a: CanvasPoint, b: CanvasPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** How far a point is from the nearest point of the line between two others. */
function distanceToLine(
  point: CanvasPoint,
  from: CanvasPoint,
  to: CanvasPoint,
): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const lengthSquared = dx * dx + dy * dy;
  const share =
    lengthSquared === 0
      ? 0
      : Math.min(
          Math.max(
            ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared,
            0,
          ),
          1,
        );
  return distance(point, { x: from.x + dx * share, y: from.y + dy * share });
}

/** Whether a pointer that went down at one place is still within a press of it. */
export function withinPress(
  down: CanvasPoint,
  now: CanvasPoint,
  kind: PointerKind,
): boolean {
  return distance(down, now) <= PRESS_SLOP_PX[kind];
}

/**
 * The vehicles at a place on the canvas, among the markers in sight; none
 * where there is no marker.
 *
 * - On the text beside a marker: that marker's vehicles, since the text
 *   names them. Text is drawn over markers, and no text lies over another.
 * - Otherwise the marker whose middle is nearest, if it is within reach,
 *   and with it every marker in the same place on the screen, as those of
 *   a vehicle's live and previewed positions are when they coincide. A
 *   marker is also as near as the nearest of its vehicles' models, counted
 *   from the model's edge, so a press on a model, or within reach of it,
 *   picks its marker: a model drawn 140 pixels long is a larger target
 *   than the marker in its middle. A press on a marker's image counts as
 *   no way from it, as one inside a model does. Where a press is as near
 *   two markers, as inside both their models, or on one marker standing
 *   beside its own model and over another vehicle's, the one whose middle
 *   is nearer is picked, so a press on a marker picks that marker whatever
 *   model lies under it.
 *
 * They are given in the mission's order (`vehicleOrder`), each once. One
 * marker stands for several vehicles until they separate, so the answer
 * can be several: `centerFromPick`, in view-center.ts, chooses among them.
 */
export function vehiclesPickedAt(
  point: CanvasPoint,
  targets: readonly PickTarget[],
  kind: PointerKind,
  vehicleOrder: readonly string[],
): readonly string[] {
  const inOrder = (picked: readonly PickTarget[]) => {
    const ids = new Set(picked.flatMap(({ vehicleIds }) => vehicleIds));
    return vehicleOrder.filter((vehicleId) => ids.has(vehicleId));
  };
  const onText = targets.findLast(
    ({ text }) =>
      point.x >= text.left &&
      point.x <= text.right &&
      point.y >= text.top &&
      point.y <= text.bottom,
  );
  if (onText !== undefined) return inOrder([onText]);

  let nearest: PickTarget | undefined;
  let nearestPx = Number.POSITIVE_INFINITY;
  let nearestMiddlePx = Number.POSITIVE_INFINITY;
  for (const target of targets) {
    const fromMiddle = distance(point, target.middle);
    // A press on the marker as drawn is no way from it, as a press inside a
    // model is from the model: a marker standing beside its own model
    // (marker-beside.ts) can lie on another vehicle's, and of the two the
    // nearer middle, its own, then wins.
    let away = fromMiddle <= target.radiusPx ? 0 : fromMiddle;
    let reach = Math.max(PICK_REACH_PX[kind], target.radiusPx);
    for (const model of target.models ?? []) {
      const fromModel = Math.max(
        distanceToLine(point, model.from, model.to) - model.radiusPx,
        0,
      );
      if (
        fromModel <= PICK_REACH_PX[kind] &&
        (away > reach || fromModel < away)
      ) {
        away = fromModel;
        reach = PICK_REACH_PX[kind];
      }
    }
    // Of two as near, the one whose marker's middle is nearer: a press
    // inside a model is no way from it, and just after two vehicles
    // separate their models lie over each other, so a press on one's
    // marker is as near the other's model as its own.
    if (
      away <= reach &&
      (away < nearestPx || (away === nearestPx && fromMiddle < nearestMiddlePx))
    ) {
      nearest = target;
      nearestPx = away;
      nearestMiddlePx = fromMiddle;
    }
  }
  if (nearest === undefined) return [];
  const { middle } = nearest;
  return inOrder(
    targets.filter((target) => distance(target.middle, middle) <= ONE_PLACE_PX),
  );
}
