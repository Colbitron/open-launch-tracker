// When the status page reads the sources file: at once if the page is seen
// and the browser online, and otherwise as soon as it is, as the mission
// page's loader does (mission-loader.svelte.ts, `due`). A read that falls
// due while the page is hidden, as for a page opened in a background tab,
// or while offline, is remembered, so that seeing the page again, or the
// connection coming back, makes it.

/** Whether the page may read now: it is seen, and the browser online. */
export type MayRead = () => boolean;

export class ReadWhenSeen {
  private due = false;

  constructor(private readonly mayRead: MayRead) {}

  /** A read is wanted: true if it is to be made now, false if it waits. */
  wanted(): boolean {
    if (this.mayRead()) {
      this.due = false;
      return true;
    }
    this.due = true;
    return false;
  }

  /** The page is seen again, or online again: true if a read waits to be made. */
  resumed(): boolean {
    return this.due && this.wanted();
  }
}
