// Picks a vehicle on the globe by the pointer: a click of a mouse or a tap
// of a finger or a pen on a marker, or on the text beside it, tells the
// page which vehicles are there, and the page makes one of them the view
// center (ShownMission.svelte), as the button in that vehicle's row does.
// marker-pick.ts has the rules; this module only listens.
//
// CesiumJS's own controls listen to the same pointer and are left alone: a
// press that moves turns the globe, as before, and is no pick. A pick is
// made as the pointer lifts, so a press begun by mistake is called off by
// moving away. Over what a click would pick, a mouse's cursor is a hand.
//
// This module does not need CesiumJS.
import { pointerKind, withinPress } from "#lib/3d-view/marker-pick.js";
import type { CanvasPoint, PointerKind } from "#lib/3d-view/marker-pick.js";

/**
 * Listens for picks on a canvas. `vehiclesAt` says which vehicles are at a
 * place on it, and `onPick` is told of each pick that finds any. A press
 * with a modifier key held is CesiumJS's, or the browser's. `onFailure` is
 * told if either throws for a press. One that throws while a mouse only
 * moves over the canvas, to choose its cursor, is logged once and leaves
 * the cursor plain: the hand is a hint, and the globe stays up for it.
 * Returns a function that stops it.
 */
export function pickByPointer(
  canvas: HTMLCanvasElement,
  vehiclesAt: (point: CanvasPoint, kind: PointerKind) => readonly string[],
  onPick: (vehicleIds: readonly string[]) => void,
  onFailure: (cause: unknown) => void,
): () => void {
  /** The press under way that may still be a pick. */
  let press: { id: number; at: CanvasPoint; kind: PointerKind } | undefined;
  let hoverFailed = false;

  const pointOf = (event: PointerEvent): CanvasPoint => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const guarded = (listener: (event: PointerEvent) => void) => {
    return (event: PointerEvent) => {
      try {
        listener(event);
      } catch (cause) {
        press = undefined;
        onFailure(cause);
      }
    };
  };

  const onDown = guarded((event) => {
    // A second pointer makes it a pinch; another button, or a modifier, is
    // not a pick either.
    const plain =
      press === undefined &&
      event.isPrimary &&
      event.button === 0 &&
      !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);
    press = plain
      ? {
          id: event.pointerId,
          at: pointOf(event),
          kind: pointerKind(event.pointerType),
        }
      : undefined;
  });
  const onMove = guarded((event) => {
    const at = pointOf(event);
    if (press !== undefined) {
      // Once it has moved it is a drag, even if it comes back.
      if (
        event.pointerId !== press.id ||
        !withinPress(press.at, at, press.kind)
      ) {
        press = undefined;
      }
      return;
    }
    // A mouse over what a click would pick shows a hand.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      try {
        canvas.style.cursor =
          vehiclesAt(at, "mouse").length > 0 ? "pointer" : "";
      } catch (cause) {
        canvas.style.cursor = "";
        // For whoever looks into it. A click there goes on to onFailure.
        if (!hoverFailed) {
          hoverFailed = true;
          console.warn(
            "The 3D view could not tell what is under the mouse.",
            cause,
          );
        }
      }
    }
  });
  const onUp = guarded((event) => {
    const pressed = press;
    press = undefined;
    if (event.pointerId !== pressed?.id) return;
    const at = pointOf(event);
    if (!withinPress(pressed.at, at, pressed.kind)) return;
    const vehicleIds = vehiclesAt(at, pressed.kind);
    if (vehicleIds.length > 0) onPick(vehicleIds);
  });
  const onCancel = () => {
    press = undefined;
  };
  const onLeave = () => {
    canvas.style.cursor = "";
  };

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("pointerleave", onLeave);
  return () => {
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onCancel);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.style.cursor = "";
  };
}
