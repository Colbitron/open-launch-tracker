/**
 * Changes the address the browser shows for the page it is on, without
 * anything navigating: no entry is added to the browser's history, no load
 * function runs and no navigation hook fires. The replay uses it to keep
 * the moment in the address while paused (moment-in-address.ts).
 *
 * It calls the browser's History API itself. SvelteKit's own way to change
 * the address in place is a shallow `goto`, which runs every
 * `beforeNavigate`, `onNavigate` and `afterNavigate` callback each time,
 * as if the viewer had gone somewhere; its older `replaceState` does not,
 * and is deprecated. The entry's state, where SvelteKit keeps its own
 * record of the entry, is handed back unchanged, so going back and forward
 * work as before. Two things follow, and both are accepted:
 *
 * - `page.url` from `$app/state` does not learn of the change, so read the
 *   address from `location` wherever the moment in it matters;
 * - while developing, SvelteKit prints one warning that the History API
 *   was called directly.
 *
 * Browsers limit how often the address may change (Safari allows 100
 * changes in 30 seconds), so callers must not call this as a clock counts.
 * A change the browser refuses is left unmade.
 */
export function replaceAddress(address: URL): void {
  if (address.href === location.href) return;
  try {
    history.replaceState(history.state, "", address);
  } catch (cause) {
    // For whoever looks into it; the page works without it.
    console.warn("The address could not be changed.", cause);
  }
}
