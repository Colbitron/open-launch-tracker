// The target of the address's fragment, and whether the page's header
// (PageHeader.svelte) should bring it clear of itself once it is measured.
// The browser scrolls to the target before the header is measured, keeping
// clear of the header's guessed height only, so the target can be left
// under it; but the reader may have scrolled on since, and their place is
// theirs.

/**
 * The id the address's fragment names, as `location.hash` gives it, with
 * its `#`: undefined for no fragment. Percent-encoding is decoded, as the
 * browser does in finding the target; a fragment that is not valid
 * percent-encoding, such as `#%`, is taken as it is written.
 */
export function fragmentId(hash: string): string | undefined {
  const written = hash.startsWith("#") ? hash.slice(1) : hash;
  if (written === "") return undefined;
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}

/** Where a fragment's target is in the window, in CSS pixels from its top. */
export interface TargetPlace {
  readonly top: number;
  readonly bottom: number;
}

/**
 * Whether to scroll the target clear of the header: only where it is under
 * the header (`covered` CSS pixels from the window's top), and only where it
 * is still where the browser put it (`landedTop`, the padding the browser
 * kept clear of then and the target's own scroll margin), so that a reader
 * who has scrolled since keeps their place.
 */
export function bringsTargetClear(
  place: TargetPlace,
  covered: number,
  landedTop: number,
): boolean {
  const under = place.bottom > 0 && place.top < covered;
  const whereLanded = Math.abs(place.top - landedTop) <= 1;
  return under && whereLanded;
}
