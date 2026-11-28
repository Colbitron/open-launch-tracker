/**
 * How the page passes on a link to the moment on show, and what came of
 * it ("The moment in the address" in the site's README).
 *
 * The method is chosen when the page loads, never on a press, so that the
 * button's words are always true and the button is there only where
 * something can work. On a touch device in a secure context whose browser
 * has a share sheet, the share sheet, which has its own Copy and is what
 * phone users expect; with a mouse,
 * copying is the quicker thing, and share is not offered. Otherwise, where
 * the context is secure and the browser gives the page its clipboard, the
 * clipboard. On plain http, as on the
 * development server reached at a network address, Chrome gives the page
 * no clipboard but still runs the older copy command
 * (`document.execCommand("copy")`), so that. With neither there is no
 * button at all.
 *
 * The older command must run inside the press itself, not after waiting on
 * the clipboard's refusal, or Safari may refuse it: so the method is
 * chosen beforehand, and `passOnLink` runs the command before it awaits
 * anything. A share the viewer cancels says nothing; one that fails for
 * another reason copies the link instead. Nothing here throws: every way
 * of failing is "refused", and the page then shows the link to copy by
 * hand.
 */

/** What the browser offers for passing on a link, as the page found it. */
export interface LinkPlatform {
  /** Whether the page is in a secure context: https, or localhost. */
  readonly secure: boolean;
  /** Whether the device is worked by touch, its main pointer coarse. */
  readonly touch: boolean;
  /** Opens the system's share sheet; undefined where the browser has none. */
  readonly share:
    ((data: { title: string; url: string }) => Promise<void>) | undefined;
  /** Writes text to the clipboard; undefined where the browser gives the page none. */
  readonly writeClipboard: ((text: string) => Promise<void>) | undefined;
  /**
   * Copies text with the older copy command, inside the press; says whether
   * the browser copied it. Undefined where the browser says it has no such
   * command.
   */
  readonly copyCommand: ((text: string) => boolean) | undefined;
}

/** How a press passes the link on. */
export type LinkMethod = "share" | "clipboard" | "copy-command";

/**
 * What came of a press: copied; handed to the share sheet; the share sheet
 * closed by the viewer, which says nothing; or refused.
 */
export type LinkPassed = "copied" | "shared" | "cancelled" | "refused";

/** The method to offer, or undefined where nothing would work and no button is shown. */
export function chooseLinkMethod(
  platform: LinkPlatform,
): LinkMethod | undefined {
  if (platform.touch && platform.secure && platform.share !== undefined) {
    return "share";
  }
  if (platform.secure && platform.writeClipboard !== undefined) {
    return "clipboard";
  }
  if (platform.copyCommand !== undefined) return "copy-command";
  return undefined;
}

/**
 * Passes the link on by the chosen method. The older copy command runs at
 * once, inside the press; the clipboard and the share sheet are awaited.
 * Never throws.
 */
export async function passOnLink(
  method: LinkMethod,
  platform: LinkPlatform,
  link: { title: string; url: string },
): Promise<LinkPassed> {
  const { url } = link;
  switch (method) {
    case "share": {
      try {
        if (platform.share === undefined) return "refused";
        await platform.share(link);
        return "shared";
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return "cancelled";
        }
        // Sharing failed for another reason: the link is copied instead,
        // by the method a plain copy would have, and shown to copy by hand
        // where there is none.
        const copy = chooseLinkMethod({ ...platform, share: undefined });
        return copy === undefined
          ? "refused"
          : passOnLink(copy, platform, link);
      }
    }
    case "copy-command": {
      try {
        return platform.copyCommand?.(url) === true ? "copied" : "refused";
      } catch {
        return "refused";
      }
    }
    case "clipboard": {
      try {
        if (platform.writeClipboard === undefined) return "refused";
        await platform.writeClipboard(url);
        return "copied";
      } catch {
        return "refused";
      }
    }
  }
}

/** What this browser offers, read in the browser only. */
export function browserLinkPlatform(): LinkPlatform {
  const clipboard = (navigator as Partial<Navigator>).clipboard;
  return {
    secure: window.isSecureContext,
    touch: window.matchMedia("(pointer: coarse)").matches,
    share: canShare() ? (data) => navigator.share(data) : undefined,
    writeClipboard:
      typeof clipboard?.writeText !== "function"
        ? undefined
        : (text) => clipboard.writeText(text),
    copyCommand: copyCommandSupported() ? copyWithCommand : undefined,
  };
}

// Whether the browser has a share sheet that takes a link.
function canShare(): boolean {
  const browser = navigator as Partial<Navigator>;
  if (typeof browser.share !== "function") return false;
  try {
    return (
      typeof browser.canShare !== "function" ||
      browser.canShare({ title: document.title, url: location.href })
    );
  } catch {
    return false;
  }
}

// The older copy command is deprecated, and still the only way to copy on
// plain http. Reached through a looser type so the deprecation does not
// fail the lint.
interface OlderCommands {
  queryCommandSupported?: (command: string) => boolean;
  execCommand?: (command: string) => boolean;
}

function copyCommandSupported(): boolean {
  try {
    return (document as OlderCommands).queryCommandSupported?.("copy") === true;
  } catch {
    return false;
  }
}

/**
 * Copies with the older command: the text is put in a field out of sight,
 * selected and copied, and the field taken away, with the focus given back
 * to where it was without scrolling.
 */
function copyWithCommand(text: string): boolean {
  const returnTo =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  // Out of sight and out of the way, but not hidden, which would leave
  // nothing to select. Its size keeps iOS from zooming in on it.
  Object.assign(field.style, {
    position: "fixed",
    insetBlockStart: "0",
    insetInlineStart: "0",
    inlineSize: "1px",
    blockSize: "1px",
    padding: "0",
    border: "0",
    opacity: "0",
    fontSize: "16px",
  });
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    return (document as OlderCommands).execCommand?.("copy") === true;
  } catch {
    return false;
  } finally {
    field.remove();
    returnTo?.focus({ preventScroll: true });
  }
}
