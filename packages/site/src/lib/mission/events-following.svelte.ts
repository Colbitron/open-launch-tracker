/**
 * The list of events following the mission, for a component: the rules of
 * events-following.ts joined to the scrolling area's own events.
 *
 * The area scrolls by itself to keep the next event in view, and only the
 * area: it is scrolled by its own offset, never by bringing a row into
 * view, which would scroll the panel and the page too. It moves no focus.
 *
 * It scrolls by itself only when the rows to keep in view change, or the
 * list's size does, never as the clock counts. It waits while the viewer
 * has hold of the list, and catches up when they let go without having
 * scrolled it:
 *
 * - while the keyboard's focus is in the area, shown by the focus ring
 *   (`:focus-visible`), so that nothing moves under someone reading there
 *   or about to scroll with the keys. A pointer's press leaves focus there
 *   too, without the ring, and holds nothing once it is let go: the list
 *   would otherwise stand still, with nothing to say why, until the viewer
 *   pressed somewhere else;
 * - while a mouse button or a pen is down on the area, or a finger is on
 *   it, so that no row is pulled out from under a press, a selection or
 *   the start of a swipe.
 *
 * A step of its own is made at once or animated, as events-following.ts
 * decides (`howToStep`). An animated one is the page's own work, a frame at
 * a time: each frame the list is put where the step has it (`stepPlace`)
 * and the place is noted, so every place the list passes through is one the
 * page put it at. The browser's animated scroll is never used
 * (events-following.ts says why), so nothing the browser is doing by itself
 * is ever under way in the list, and nothing has to be stopped but the
 * page's own next frame.
 *
 * Before the page moves the list, in a step's frame or to a new place, it
 * looks whether the list is where it last put it. If it is not, and the
 * list's size has not changed, the viewer has scrolled it, whether or not
 * the browser has said so yet: the list stops following and is not moved.
 *
 * The area must not let the browser keep its content in place as rows
 * above change height (`overflow-anchor: none` in TextView.svelte): that
 * moves the list by itself, which would be taken for the viewer's doing.
 * Following measures the rows afresh at every step instead.
 */
import {
  coveredEnd,
  followingResumed,
  followTop,
  FOLLOWING_FROM_START,
  howToStep,
  listKnownAt,
  listPutAt,
  listScrolled,
  samePlace,
  stepPlace,
  stepStarted,
  stepStopped,
} from "#lib/mission/events-following.js";
import { reducedMotion } from "#lib/reduced-motion.js";

export interface EventsFollowing {
  /** Whether the list keeps the next event in view by itself. */
  readonly following: boolean;
  /** Follows again, after the viewer scrolled the list. */
  resume(): void;
}

/** What the list is told of the page, each read when it is wanted. */
export interface EventsToFollow {
  /** The scrolling area; undefined until it is in the page. */
  area(): HTMLElement | undefined;
  /**
   * The places in the list of the first and the last event to keep in
   * view; undefined while there is nothing to follow, as before the
   * mission clock starts. Their rows, and any row that belongs to one,
   * carry the place as `data-event`.
   */
  from(): number | undefined;
  to(): number | undefined;
  /**
   * How much of the area's end is out of view, in CSS pixels: under the
   * replay controls, with the text view as a sheet over the globe, until
   * the page is scrolled further, or past the end of a wide screen's
   * panel. The list then follows within the part that is seen
   * (events-following.ts, `coveredEnd`). Read as the others are, so the
   * list is placed again when what it depends on changes, as when the
   * page comes to rest somewhere else. Nothing if omitted.
   */
  hiddenEnd?(): number;
  /**
   * Whether the list may be seen through a short part of it only: with the
   * text view as a sheet over the globe, or in a wide screen's panel that
   * cuts the list off. The list then keeps a row from being cut through
   * under its headings when it follows (events-following.ts, `followTop`).
   * Not if omitted.
   */
  shortView?(): boolean;
}

/**
 * Makes the list of events follow the mission. Call it while the component
 * initializes.
 */
export function createEventsFollowing(list: EventsToFollow): EventsFollowing {
  let state = FOLLOWING_FROM_START;
  let following = $state(true);
  let heldByFocus = $state(false);
  let heldByPress = $state(false);
  let placedOnce = false;
  // How far the list could scroll when the page last looked.
  let knownExtent: number | undefined;
  // The next frame of an animated step, while one is under way.
  let stepFrame: number | undefined;

  function know(next: typeof state) {
    state = next;
    following = next.following;
    if (next.step === undefined && stepFrame !== undefined) {
      cancelAnimationFrame(stepFrame);
      stepFrame = undefined;
    }
  }

  /**
   * Looks at how far the list can scroll, and says whether that has
   * changed. Where less of it is left to scroll through, the browser moves
   * the list back to its new end, and that is not the viewer's doing; it
   * may be reported before or after the change in size is. So every place
   * that reads the list's scroll looks here first.
   */
  function extentChanged(area: HTMLElement): boolean {
    const extent = area.scrollHeight - area.clientHeight;
    if (extent === knownExtent) return false;
    knownExtent = extent;
    know(listKnownAt(state, area.scrollTop));
    return true;
  }

  /**
   * Looks whether the list is where the page last put it, before the page
   * moves it: if the viewer has scrolled it, it stops following.
   */
  function look(area: HTMLElement) {
    if (!extentChanged(area)) know(listScrolled(state, area.scrollTop));
  }

  /** Puts the list at a place, at once, and notes where it then is. */
  function put(area: HTMLElement, top: number): number {
    area.scrollTop = top;
    return area.scrollTop;
  }

  /** One frame of an animated step: the list is put where the step has it. */
  function stepOn(area: HTMLElement) {
    stepFrame = undefined;
    look(area);
    const { step } = state;
    if (step === undefined) return;
    const place = stepPlace(step, performance.now());
    const top = put(area, place.top);
    if (place.over) {
      know(listPutAt(state, top));
      return;
    }
    know(listKnownAt(state, top));
    stepFrame = requestAnimationFrame(() => {
      stepOn(area);
    });
  }

  function follow(area: HTMLElement, from: number, to: number) {
    const rows = (place: number) =>
      area.querySelectorAll(`[data-event="${String(place)}"]`);
    const [first] = rows(from);
    const last = [...rows(to)].at(-1);
    if (first === undefined || last === undefined) return;
    look(area);
    if (!following) return;
    // Offsets from the start of the list, whatever it is scrolled to.
    const origin =
      area.getBoundingClientRect().top + area.clientTop - area.scrollTop;
    const coveredStart =
      area.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    // Where the list may be seen through a short part of it, the first row
    // of each event after the first one, as far as the last.
    let laterStarts: number[] | undefined;
    if (list.shortView?.() === true) {
      laterStarts = [];
      for (let place = from + 1; place <= to; place += 1) {
        const [row] = rows(place);
        if (row !== undefined) {
          laterStarts.push(row.getBoundingClientRect().top - origin);
        }
      }
    }
    const top = followTop({
      fromStart: first.getBoundingClientRect().top - origin,
      toEnd: last.getBoundingClientRect().bottom - origin,
      laterStarts,
      viewSize: area.clientHeight,
      coveredStart,
      coveredEnd: coveredEnd({
        fade:
          Number.parseFloat(getComputedStyle(area).scrollPaddingBlockEnd) || 0,
        hiddenEnd: list.hiddenEnd?.() ?? 0,
        viewSize: area.clientHeight,
        coveredStart,
      }),
      maxTop: area.scrollHeight - area.clientHeight,
    });
    const firstPlacing = !placedOnce;
    placedOnce = true;
    // Already there, or on its way there.
    if (samePlace(top, state.step?.to ?? state.knownTop)) return;
    const how = howToStep(state, top, {
      viewSize: area.clientHeight,
      firstPlacing,
      reducedMotion: reducedMotion().matches,
    });
    if (how === "at-once") {
      know(listPutAt(state, put(area, top)));
      return;
    }
    know(stepStarted(state, top, performance.now()));
    stepFrame = requestAnimationFrame(() => {
      stepOn(area);
    });
  }

  /** Places the list, unless it does not follow or the viewer has hold of it. */
  function followIfFree() {
    const area = list.area();
    const from = list.from();
    const to = list.to();
    if (!following || heldByFocus || heldByPress) return;
    if (area === undefined || from === undefined || to === undefined) return;
    follow(area, from, to);
  }

  // The area's own events, for as long as it is in the page.
  $effect(() => {
    const area = list.area();
    if (area === undefined) return;

    const onScroll = () => {
      if (extentChanged(area)) followIfFree();
      else know(listScrolled(state, area.scrollTop));
    };
    // The viewer takes hold of the list, with the keyboard's focus or a
    // press: a step under way stops where it is. That alone does not stop
    // the list following; a scroll does. A wheel or a key needs nothing
    // here: the scroll it makes is found by the step's next frame, which
    // looks before it moves the list, and is the viewer's.
    const takeHold = () => {
      know(stepStopped(state));
    };
    const onFocus = () => {
      const focused = document.activeElement;
      heldByFocus =
        focused !== null &&
        area.contains(focused) &&
        focused.matches(":focus-visible");
      if (heldByFocus) takeHold();
    };
    const press = () => {
      heldByPress = true;
      takeHold();
    };
    const letGo = () => {
      heldByPress = false;
    };
    // A finger is followed by its touch events: the browser cancels its
    // pointer when it starts to scroll, while the finger is still down.
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") press();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== "touch") letGo();
    };
    // A button let go over the scrollbar is not always reported: a mouse
    // that moves over the list with no button down has let go.
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && event.buttons === 0) letGo();
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.targetTouches.length === 0) letGo();
    };

    const passive = { passive: true } as const;
    area.addEventListener("scroll", onScroll, passive);
    area.addEventListener("focusin", onFocus);
    area.addEventListener("focusout", onFocus);
    area.addEventListener("pointerdown", onPointerDown);
    area.addEventListener("pointermove", onPointerMove, passive);
    area.addEventListener("touchstart", press, passive);
    area.addEventListener("touchend", onTouchEnd, passive);
    area.addEventListener("touchcancel", onTouchEnd, passive);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    // A change in the list's size may move its rows, and the list itself:
    // it is measured and placed again.
    const sizes = new ResizeObserver(() => {
      extentChanged(area);
      followIfFree();
    });
    sizes.observe(area);
    const table = area.querySelector("table");
    if (table !== null) sizes.observe(table);

    return () => {
      area.removeEventListener("scroll", onScroll);
      area.removeEventListener("focusin", onFocus);
      area.removeEventListener("focusout", onFocus);
      area.removeEventListener("pointerdown", onPointerDown);
      area.removeEventListener("pointermove", onPointerMove);
      area.removeEventListener("touchstart", press);
      area.removeEventListener("touchend", onTouchEnd);
      area.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      sizes.disconnect();
      know(stepStopped(state));
    };
  });

  // Following: whenever the rows to keep in view change, or the viewer
  // lets go or asks for it again. It runs after the rows are drawn, so it
  // measures them as they now are. A change in the list's size asks for it
  // too, above.
  $effect(followIfFree);

  return {
    get following() {
      return following;
    },
    resume() {
      // Asked for, it follows at once, wherever the keyboard's focus was
      // left; focus that comes into the list after this holds it again.
      heldByFocus = false;
      know(followingResumed(state));
    },
  };
}
