// The place the layout keeps for the replay controls, along the bottom.
// The globe pages' layout owns the place and a page's content is rendered
// elsewhere in it, so a component below cannot put anything there itself.
// Instead the layout provides one PlayerArea and renders whatever snippet
// it holds, and the component showing a mission hands over a snippet with
// its controls, and takes it back when it goes:
//
//   const removeControls = getPlayerArea().show(controls);
//   onMount(() => removeControls);
import { createContext } from "svelte";
import type { Snippet } from "svelte";

export class PlayerArea {
  #content = $state.raw<Snippet>();
  /**
   * Whose content it is. Kept apart from the content and not reactive:
   * when one component showing a mission replaces another, the new one
   * hands over its controls before the old one is told to go, and the old
   * one, on its way out, reads reactive state as it was before the change,
   * so it could not tell from the content that the place is no longer its.
   */
  #holder: object | undefined;

  /** What the layout renders in the place; undefined leaves it out. */
  get content(): Snippet | undefined {
    return this.#content;
  }

  /**
   * Puts content in the place, instead of whatever was there. Returns a
   * function that takes it out again, unless other content has been put
   * there since.
   */
  show(content: Snippet): () => void {
    const holder = {};
    this.#holder = holder;
    this.#content = content;
    return () => {
      if (this.#holder !== holder) return;
      this.#holder = undefined;
      this.#content = undefined;
    };
  }
}

const [getContext, setContext] = createContext<PlayerArea>();

/** For the globe pages' layout: makes the place for the replay controls fillable below it. */
export function providePlayerArea(): PlayerArea {
  return setContext(new PlayerArea());
}

/** The place for the replay controls. Call it while a component initializes. */
export function getPlayerArea(): PlayerArea {
  return getContext();
}
