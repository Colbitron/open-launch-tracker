import { describe, expect, test } from "vitest";
import {
  chooseLinkMethod,
  passOnLink,
  type LinkPlatform,
} from "#lib/mission/link-method.js";

const LINK =
  "http://192.168.1.24:5174/mission/?id=starship-flight-15&t=00:06:10";

const TITLE = "Starship Flight 15";
const PASSED = { title: TITLE, url: LINK };

const nothing: LinkPlatform = {
  secure: false,
  touch: false,
  share: undefined,
  writeClipboard: undefined,
  copyCommand: undefined,
};

const ok = () => Promise.resolve();

describe("the method of passing on a link", () => {
  test("is the share sheet on a touch device in a secure context that has one, and never with a mouse", () => {
    const phone: LinkPlatform = {
      secure: true,
      touch: true,
      share: ok,
      writeClipboard: ok,
      copyCommand: () => true,
    };
    expect(chooseLinkMethod(phone)).toBe("share");
    expect(chooseLinkMethod({ ...phone, touch: false })).toBe("clipboard");
  });

  test("is the clipboard in a secure context that has one", () => {
    expect(
      chooseLinkMethod({
        ...nothing,
        secure: true,
        touch: true,
        writeClipboard: ok,
        copyCommand: () => true,
      }),
    ).toBe("clipboard");
  });

  test("is the older copy command on plain http, which has no clipboard and no share sheet", () => {
    const phone = { ...nothing, touch: true, copyCommand: () => true };
    expect(chooseLinkMethod(phone)).toBe("copy-command");
  });

  test("is none where the browser offers neither, so no button is shown", () => {
    expect(chooseLinkMethod(nothing)).toBeUndefined();
  });
});

describe("a press", () => {
  test("with the clipboard copies the link, and is refused, without throwing, where the clipboard refuses", async () => {
    const written: string[] = [];
    const clipboard: LinkPlatform = {
      ...nothing,
      secure: true,
      writeClipboard: (text) => {
        written.push(text);
        return Promise.resolve();
      },
    };
    expect(await passOnLink("clipboard", clipboard, PASSED)).toBe("copied");
    expect(written).toEqual([LINK]);

    const refusing: LinkPlatform = {
      ...clipboard,
      writeClipboard: () =>
        Promise.reject(new DOMException("", "NotAllowedError")),
    };
    expect(await passOnLink("clipboard", refusing, PASSED)).toBe("refused");
  });

  test("with the older command copies inside the press, before anything is awaited", async () => {
    const copied: string[] = [];
    const platform: LinkPlatform = {
      ...nothing,
      copyCommand: (text) => {
        copied.push(text);
        return true;
      },
    };
    const passed = passOnLink("copy-command", platform, PASSED);
    // Copied already, in the same task as the press.
    expect(copied).toEqual([LINK]);
    expect(await passed).toBe("copied");
  });

  test("with the older command is refused, without throwing, where the browser does not copy", async () => {
    expect(
      await passOnLink(
        "copy-command",
        { ...nothing, copyCommand: () => false },
        PASSED,
      ),
    ).toBe("refused");
    const throwing: LinkPlatform = {
      ...nothing,
      copyCommand: () => {
        throw new Error("SecurityError");
      },
    };
    expect(await passOnLink("copy-command", throwing, PASSED)).toBe("refused");
  });

  test("with the share sheet hands it the mission's name and the link; one the viewer closes says nothing", async () => {
    const shared: unknown[] = [];
    const platform: LinkPlatform = {
      ...nothing,
      secure: true,
      touch: true,
      share: (data) => {
        shared.push(data);
        return Promise.resolve();
      },
    };
    expect(await passOnLink("share", platform, PASSED)).toBe("shared");
    expect(shared).toEqual([{ title: TITLE, url: LINK }]);

    const closed: LinkPlatform = {
      ...platform,
      share: () => Promise.reject(new DOMException("", "AbortError")),
      writeClipboard: () => Promise.reject(new Error("not to be called")),
    };
    expect(await passOnLink("share", closed, PASSED)).toBe("cancelled");
  });

  test("with the share sheet copies the link instead where sharing fails for another reason", async () => {
    const written: string[] = [];
    const platform: LinkPlatform = {
      ...nothing,
      secure: true,
      touch: true,
      share: () => Promise.reject(new DOMException("", "NotAllowedError")),
      writeClipboard: (text) => {
        written.push(text);
        return Promise.resolve();
      },
    };
    expect(await passOnLink("share", platform, PASSED)).toBe("copied");
    expect(written).toEqual([LINK]);

    // With no clipboard, the older command, as a plain copy would.
    const copied: string[] = [];
    const noClipboard: LinkPlatform = {
      ...platform,
      writeClipboard: undefined,
      copyCommand: (text) => {
        copied.push(text);
        return true;
      },
    };
    expect(await passOnLink("share", noClipboard, PASSED)).toBe("copied");
    expect(copied).toEqual([LINK]);
  });
});
