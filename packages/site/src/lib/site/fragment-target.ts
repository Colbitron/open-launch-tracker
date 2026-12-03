// What the page's header (PageHeader.svelte) brings clear of itself once it
// is first measured. Until then the browser kept clear of a guess at its
// height, or of nothing, so the target of the address's fragment, or what
// already has the keyboard's focus, can be left under it; but a reader who
// has scrolled or pressed anything since keeps their place.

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

/** Where an element is in the window, in CSS pixels from its top. */
export interface Place {
  readonly top: number;
  readonly bottom: number;
}

/**
 * Whether an element is under the header, which covers `covered` CSS pixels
 * from the window's top: some of it is in view and its top is behind the
 * header. A header that scrolls away with the page covers nothing, and an
 * element cut by the window's own top is not under it.
 */
export function isUnderHeader(place: Place, covered: number): boolean {
  return covered > 0 && place.bottom > 0 && place.top < covered;
}

/**
 * Whether to scroll the fragment's target clear of the header: where it is
 * under it, and the reader has not scrolled or pressed anything since the
 * page loaded, which would make where they are their own choice.
 */
export function bringsTargetClear(
  place: Place,
  covered: number,
  readerActed: boolean,
): boolean {
  return !readerActed && isUnderHeader(place, covered);
}

/**
 * Where the browser scrolls the page to show a fragment's target, in CSS
 * pixels from the page's top: the target's start less the padding kept
 * clear and its own scroll margin, held between the page's top and the
 * furthest the page scrolls, which a target near the page's end cannot
 * reach. A page somewhere else was scrolled by the reader before the
 * page's scripts ran.
 */
export function browserLanding(
  targetStart: number,
  keptClear: number,
  maxScroll: number,
): number {
  return Math.min(Math.max(targetStart - keptClear, 0), Math.max(maxScroll, 0));
}
