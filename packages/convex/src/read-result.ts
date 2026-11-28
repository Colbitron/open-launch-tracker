/**
 * What every source reader returns, and the checking they share. The
 * readers for SpaceX's website files (`spacex/`), Launch Library 2
 * (`launch-library-2/`) and CelesTrak (`celestrak/`) all use it.
 *
 * Any source may change shape without notice, and SpaceX's website files are
 * undocumented, so each reader tells four outcomes apart (see "Rules for
 * every source" in docs/spec/data-sources.md, and the package README for
 * what a caller does with each):
 *
 * - `read`: the file has the shape we rely on; `value` is the typed record.
 * - `partlyRead`: the file is made of entries that stand on their own, such
 *   as the missions in the mission list, and some of them did not read.
 *   `value` holds only the entries that did; `differences` describes the
 *   rest. It needs at least one entry read and nothing wrong outside the
 *   entries. A reader may also read parts of an entry on their own, such
 *   as a launch's landings; a part that did not read is left out of its
 *   entry, which is kept, and that too makes the outcome `partlyRead`.
 * - `shapeChanged`: the file is JSON but a field we rely on is missing, has
 *   another type or holds a value we cannot interpret, outside the entries
 *   or in every one of them. There is no value.
 * - `unusable`: the input is not a parsed JSON value at all, such as
 *   `undefined` from an empty body, so there is no shape to compare.
 *
 * `differences` is grouped so that one renamed field in 700 entries is one
 * difference, not 700.
 *
 * Fields a reader does not rely on are never looked at, so their appearing,
 * disappearing or changing is not a shape change. Readers never throw.
 *
 * Each source names its own files: a result's `file` is that source's name
 * for what was read, such as `"missionList"`, and messages begin with the
 * file's name for the maintainer, such as "SpaceX mission list".
 */

export interface ShapeDifference {
  /**
   * The path of the field, with every array index and every key the file
   * chose (a correlation id, a ship) written as `[*]`, such as
   * `postLaunchTimeline.timelineEntries[*].time`. Differences are grouped by
   * it.
   */
  pattern: string;
  /** The path of the first occurrence, such as `postLaunchTimeline.timelineEntries[3].time`. */
  firstPath: string;
  /** How many places in the file have this difference. */
  occurrences: number;
  expected: string;
  /** What the first occurrence held, quoting at most a few characters of it. */
  found: string;
  /** All of the above as one line for an alert. */
  message: string;
}

/** `F` is the source's names for its files, such as `SpaceXFile`. */
export type ReadResult<T, F extends string = string> =
  | { outcome: "read"; file: F; value: T }
  | {
      outcome: "partlyRead";
      file: F;
      /** Only the entries that read, each without any part that did not. */
      value: T;
      /**
       * How many entries are left out of `value`. It is 0 when only parts of
       * entries were left out.
       */
      entriesNotRead: number;
      differences: readonly ShapeDifference[];
    }
  | {
      outcome: "shapeChanged";
      file: F;
      differences: readonly ShapeDifference[];
    }
  | { outcome: "unusable"; file: F; reason: string };

/** A JSON object as the readers see it. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** One step of a path: a field name we chose, an array index, or a key the file chose. */
export type PathStep = string | number | { key: string };
export type Path = readonly PathStep[];

/** Marks a field that is absent, as distinct from one that holds `null`. */
const MISSING: unique symbol = Symbol("missing");

/** Free text such as a title or an event description. */
export const MAX_TEXT_LENGTH = 2000;
/** Strings quoted in messages are cut to this many characters, counted after escaping. */
const MAX_QUOTED_LENGTH = 24;

/** A rule for one primitive value: what it expects, and the value it yields. */
export interface Rule<T> {
  expected: string;
  /** The accepted value, or `REJECTED`. */
  accept(value: unknown): T | typeof REJECTED;
  /** Stands in for a rejected value. It never leaves a reader, which returns the differences instead. */
  fallback: T;
}
export const REJECTED: unique symbol = Symbol("rejected");

/** Collects the differences found while one file is read. */
export class ShapeCheck<F extends string = string> {
  readonly #file: F;
  readonly #fileName: string;
  readonly #groups = new Map<string, ShapeDifference>();
  #reported = 0;
  /** Differences that left out only a part of an entry, not the entry. */
  #excused = 0;
  #inEntry = false;
  #outsideEntries = false;
  #entriesRead = 0;
  #entriesNotRead = 0;
  #partsNotRead = 0;

  /** `fileName` names the file in messages, such as "SpaceX mission list". */
  constructor(file: F, fileName: string) {
    this.#file = file;
    this.#fileName = fileName;
  }

  /** How many differences have been reported so far, counting every occurrence. */
  get reported(): number {
    return this.#reported;
  }

  /**
   * Records a difference. `foundText` replaces the usual description of
   * `found` where that would mislead.
   */
  report(
    path: Path,
    expected: string,
    found: unknown,
    foundText: string = describe(found),
  ): void {
    this.#reported += 1;
    if (!this.#inEntry) this.#outsideEntries = true;
    const pattern = renderPath(path, true);
    const key = `${pattern}\u0000${expected}`;
    const group = this.#groups.get(key);
    if (group) {
      group.occurrences += 1;
      return;
    }
    this.#groups.set(key, {
      pattern,
      firstPath: renderPath(path, false),
      occurrences: 1,
      expected,
      found: foundText,
      message: "",
    });
  }

  /**
   * Reads one entry that stands on its own, such as one mission in the
   * mission list, with `read`. The entry is left out, and counted as not
   * read, if reading it reported any difference; `read` returns `undefined`
   * only after reporting one. Entries do not nest.
   */
  entry<T>(read: () => T | undefined): T | undefined {
    const reportedBefore = this.#reported;
    const excusedBefore = this.#excused;
    this.#inEntry = true;
    const value = read();
    this.#inEntry = false;
    const unexcused =
      this.#reported - reportedBefore - (this.#excused - excusedBefore);
    if (value === undefined || unexcused > 0) {
      this.#entriesNotRead += 1;
      return undefined;
    }
    this.#entriesRead += 1;
    return value;
  }

  /**
   * Reads one part of an entry that the entry can do without, such as a
   * launch's landing, with `read`. If reading it reported any difference,
   * the part is left out (this returns `undefined`) and counted, and the
   * difference does not leave out the entry around it. Parts may nest, and
   * are only read inside an entry.
   */
  part<T>(read: () => T): T | undefined {
    const reportedBefore = this.#reported;
    const excusedBefore = this.#excused;
    const value = read();
    const unexcused =
      this.#reported - reportedBefore - (this.#excused - excusedBefore);
    if (unexcused === 0) return value;
    this.#excused += unexcused;
    this.#partsNotRead += 1;
    return undefined;
  }

  /** The outcome of a read that ran to the end and produced `value`. */
  outcome<T>(value: T): Exclude<ReadResult<T, F>, { outcome: "unusable" }> {
    const file = this.#file;
    const differences = this.#differences();
    if (!this.#outsideEntries) {
      if (this.#entriesNotRead === 0 && this.#partsNotRead === 0) {
        return { outcome: "read", file, value };
      }
      if (this.#entriesRead > 0) {
        return {
          outcome: "partlyRead",
          file,
          value,
          entriesNotRead: this.#entriesNotRead,
          differences,
        };
      }
    }
    return { outcome: "shapeChanged", file, differences };
  }

  #differences(): ShapeDifference[] {
    const name = this.#fileName;
    return [...this.#groups.values()].map((group) => ({
      ...group,
      message:
        group.occurrences === 1
          ? `${name}, ${group.firstPath}: expected ${group.expected}, found ${group.found}.`
          : `${name}, ${group.pattern}: expected ${group.expected}, found ${group.found} at ${group.firstPath} and ${String(group.occurrences - 1)} other places.`,
    }));
  }

  /**
   * Reports that the file has a key it should not have, such as a new key
   * beside the vehicle tracker's vehicles, holding `value`.
   */
  unexpectedKey(path: Path, expected: string, value: unknown): void {
    this.report(
      path,
      expected,
      value,
      `an unexpected key holding ${describe(value)}`,
    );
  }

  /** Whether `object` has its own field `name`. Never runs a getter. */
  has(object: JsonObject, name: string): boolean {
    return this.field(object, name) !== MISSING;
  }

  /** The value of an own field, or `MISSING`. Never runs a getter. */
  field(object: JsonObject, name: string): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    return descriptor && "value" in descriptor ? descriptor.value : MISSING;
  }

  /** The object at `path`, or `undefined` after reporting what was there instead. */
  object(value: unknown, path: Path): JsonObject | undefined {
    if (isJsonObject(value)) return value;
    this.report(path, "an object", value);
    return undefined;
  }

  /** The object at `path`, `null`, or `undefined` after reporting what was there instead. */
  objectOrNull(value: unknown, path: Path): JsonObject | null | undefined {
    if (value === null || isJsonObject(value)) return value;
    this.report(path, "an object or null", value);
    return undefined;
  }

  /**
   * A copy of the array at `path`, or `undefined` after reporting what was
   * there instead. Its length is read once and the copy stops there, so the
   * readers never walk further than the bound they checked.
   */
  array(
    value: unknown,
    path: Path,
    maxItems: number,
  ): readonly unknown[] | undefined {
    if (!Array.isArray(value)) {
      this.report(path, "an array", value);
      return undefined;
    }
    const items: readonly unknown[] = value;
    const length = items.length;
    if (length > maxItems) {
      this.report(path, `an array of at most ${String(maxItems)} items`, value);
      return undefined;
    }
    const copy: unknown[] = [];
    for (let index = 0; index < length; index += 1) copy.push(items[index]);
    return copy;
  }

  /**
   * The own keys of a keyed object, such as the countdown file's correlation
   * ids, or none after reporting that there are too many.
   */
  keys(object: JsonObject, path: Path, maxKeys: number): string[] {
    const keys = Object.keys(object);
    if (keys.length > maxKeys) {
      this.report(
        path,
        `an object of at most ${String(maxKeys)} entries`,
        object,
      );
      return [];
    }
    return keys;
  }

  /** The value at `path` if `rule` accepts it, or the rule's fallback after reporting it. */
  take<T>(value: unknown, path: Path, rule: Rule<T>): T {
    const accepted = rule.accept(value);
    if (accepted !== REJECTED) return accepted;
    this.report(path, rule.expected, value);
    return rule.fallback;
  }

  /** Reads field `name` of `object` with `rule`. */
  takeField<T>(object: JsonObject, path: Path, name: string, rule: Rule<T>): T {
    return this.take(this.field(object, name), [...path, name], rule);
  }
}

/**
 * Runs a reader on untrusted input and turns what it found into one of the
 * four outcomes. Anything the reader throws, which can only come from input
 * that is not a parsed JSON value (such as a proxy), makes the input
 * unusable.
 */
export function readSourceFile<T, F extends string>(
  file: F,
  fileName: string,
  input: unknown,
  read: (check: ShapeCheck<F>, input: unknown) => T,
): ReadResult<T, F> {
  if (!isJsonTopLevel(input)) {
    return {
      outcome: "unusable",
      file,
      reason: `${fileName}: the input is ${describe(input)}, not a parsed JSON value.`,
    };
  }
  try {
    const check = new ShapeCheck(file, fileName);
    return check.outcome(read(check, input));
  } catch {
    // The error itself is not quoted: it came from the input.
    return {
      outcome: "unusable",
      file,
      reason: `${fileName}: inspecting the input failed, so it is not a parsed JSON value.`,
    };
  }
}

// ---- Rules ----

/** A UTF-16 surrogate without its other half. */
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Whether a string is well-formed Unicode: JSON can carry a lone surrogate
 * as an escape such as "\udc00", which no Unicode text holds and which
 * Convex refuses to store.
 */
export function isWellFormed(value: string): boolean {
  return !LONE_SURROGATE.test(value);
}

export const text: Rule<string> = {
  expected: `a string of at most ${String(MAX_TEXT_LENGTH)} characters of well-formed Unicode`,
  accept: (value) =>
    typeof value === "string" &&
    value.length <= MAX_TEXT_LENGTH &&
    isWellFormed(value)
      ? value
      : REJECTED,
  fallback: "",
};

/** The longest `link` in the mission list of 2026-11-14 had 27 characters. */
const MAX_IDENTIFIER_LENGTH = 128;
/** C0 controls, DEL and C1 controls. */
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * An identifier a source chose, such as SpaceX's `link` for a mission, a
 * webcast's `videoId` or a vehicle's key, kept verbatim. It must only be safe
 * to store, log and quote: SpaceX's own `link`s include capitals and, once, a
 * trailing space ("echostar105-ses11 "), and other platforms' video ids can
 * start with "-" or "_". Whoever places one in an address encodes it there.
 */
export const identifier: Rule<string> = {
  expected: `a non-empty string of at most ${String(MAX_IDENTIFIER_LENGTH)} characters of well-formed Unicode without control characters`,
  accept: (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_IDENTIFIER_LENGTH &&
    !CONTROL_CHARACTER.test(value) &&
    isWellFormed(value)
      ? value
      : REJECTED,
  fallback: "",
};

export const boolean: Rule<boolean> = {
  expected: "true or false",
  accept: (value) => (typeof value === "boolean" ? value : REJECTED),
  fallback: false,
};

export function exactly<const T extends string>(expected: T): Rule<T> {
  return {
    expected: `the string ${JSON.stringify(expected)}`,
    accept: (value) => (value === expected ? expected : REJECTED),
    fallback: expected,
  };
}

export function finiteNumber(
  description = "a finite number",
  min = -Number.MAX_VALUE,
  max = Number.MAX_VALUE,
): Rule<number> {
  return {
    expected: description,
    accept: (value) =>
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max
        ? value
        : REJECTED,
    fallback: 0,
  };
}

export function integer(
  description: string,
  min: number,
  max: number,
): Rule<number> {
  return {
    expected: description,
    accept: (value) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
        ? value
        : REJECTED,
    fallback: 0,
  };
}

export function orNull<T>(rule: Rule<T>): Rule<T | null> {
  return {
    expected: `${rule.expected}, or null`,
    accept: (value) => (value === null ? null : rule.accept(value)),
    fallback: null,
  };
}

// ---- Describing what was found, boundedly ----

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonTopLevel(value: unknown): boolean {
  switch (typeof value) {
    case "object":
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    default:
      return false;
  }
}

/**
 * `value` as a JSON string whose text between the quotes, escapes included,
 * is at most `MAX_QUOTED_LENGTH` characters, followed by "…" when cut. An
 * escape such as `\u0000` is never split.
 */
function quote(value: string): { quoted: string; whole: boolean } {
  let body = "";
  let used = 0;
  // Each character escapes to at least one, so no more than this is needed.
  for (const character of value.slice(0, MAX_QUOTED_LENGTH + 1)) {
    const escaped = JSON.stringify(character).slice(1, -1);
    if (body.length + escaped.length > MAX_QUOTED_LENGTH) break;
    body += escaped;
    used += character.length;
  }
  const whole = used === value.length;
  return { quoted: whole ? `"${body}"` : `"${body}"…`, whole };
}

function describe(value: unknown): string {
  if (value === MISSING) return "nothing (the field is missing)";
  if (value === null) return "null";
  if (Array.isArray(value)) {
    return `an array of ${String(value.length)} items`;
  }
  switch (typeof value) {
    case "string": {
      const { quoted, whole } = quote(value);
      return whole
        ? `the string ${quoted}`
        : `a string of ${String(value.length)} characters starting ${quoted}`;
    }
    case "number":
      return Number.isFinite(value)
        ? `the number ${String(value)}`
        : String(value);
    case "boolean":
      return String(value);
    case "object":
      return "an object";
    case "undefined":
      return "undefined";
    default:
      return `a value of type ${typeof value}`;
  }
}

function renderPath(path: Path, asPattern: boolean): string {
  if (path.length === 0) return "the top level";
  let rendered = "";
  for (const step of path) {
    if (typeof step === "string") {
      rendered += rendered === "" ? step : `.${step}`;
    } else if (typeof step === "number") {
      rendered += asPattern ? "[*]" : `[${String(step)}]`;
    } else {
      rendered += asPattern ? "[*]" : `[${quote(step.key).quoted}]`;
    }
  }
  return rendered;
}
