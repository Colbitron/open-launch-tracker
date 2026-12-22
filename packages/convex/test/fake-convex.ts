// An in-memory stand-in for a Convex deployment, enough to drive the real
// SpaceX, Launch Library 2, CelesTrak, Horizons, publisher and generation handlers (each registered function's `_handler`) through a
// sequence without a backend. Queries follow the schema's indexes; a
// mutation that throws leaves the database as it was, as in Convex. It can
// also record what a mutation read and wrote, to tell whether two that ran
// at once would conflict (`mutationAccess` and `conflicts`).
import { getFunctionName } from "convex/server";
import schema from "../convex/schema";
import * as alertEmail from "../convex/alertEmail";
import * as alerts from "../convex/alerts";
import * as celestrak from "../convex/celestrak";
import * as celestrakRecords from "../convex/celestrakRecords";
import * as generation from "../convex/generation";
import * as generationRecords from "../convex/generationRecords";
import * as generationSchedule from "../convex/generationSchedule";
import * as horizons from "../convex/horizons";
import * as horizonsRecords from "../convex/horizonsRecords";
import * as launchLibrary2 from "../convex/launchLibrary2";
import * as launchLibrary2Records from "../convex/launchLibrary2Records";
import * as launchLibrary2Schedule from "../convex/launchLibrary2Schedule";
import * as launchReports from "../convex/launchReports";
import * as missionSettings from "../convex/missionSettings";
import * as publisher from "../convex/publisher";
import * as publisherInputs from "../convex/publisherInputs";
import * as publisherRecords from "../convex/publisherRecords";
import * as publisherSchedule from "../convex/publisherSchedule";
import * as sourceStops from "../convex/sourceStops";
import * as sourcesFile from "../convex/sourcesFile";
import * as spacex from "../convex/spacex";
import * as spacexData from "../convex/spacexData";
import * as spacexRecords from "../convex/spacexRecords";
import * as spacexSchedule from "../convex/spacexSchedule";

type Doc = Record<string, unknown> & { _id: string; _creationTime: number };
type Value = unknown;

const modules: Record<string, Record<string, unknown>> = {
  alertEmail,
  alerts,
  celestrak,
  celestrakRecords,
  generation,
  generationRecords,
  generationSchedule,
  horizons,
  horizonsRecords,
  launchLibrary2,
  launchLibrary2Records,
  launchLibrary2Schedule,
  launchReports,
  missionSettings,
  publisher,
  publisherInputs,
  publisherRecords,
  publisherSchedule,
  sourceStops,
  sourcesFile,
  spacex,
  spacexData,
  spacexRecords,
  spacexSchedule,
};

/** A document's value at an index field, which may be a dotted path. */
function valueAt(doc: Doc, field: string): Value {
  let value: unknown = doc;
  for (const part of field.split(".")) {
    value =
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[part]
        : undefined;
  }
  return value;
}

/** Convex's order of values: null, numbers, booleans, strings. */
function compare(a: Value, b: Value): number {
  const rank = (value: Value) =>
    value === null || value === undefined
      ? 0
      : typeof value === "number"
        ? 1
        : typeof value === "boolean"
          ? 2
          : 3;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (a === b || rank(a) === 0) return 0;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

class Query {
  private fields: string[] = [];
  private filters: { field: string; op: string; value: Value }[] = [];
  private descending = false;

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  withIndex(name: string, range?: (q: unknown) => unknown): this {
    // Convex keeps each table's indexes in a private field.
    const tables = schema.tables as unknown as Record<
      string,
      { indexes: { indexDescriptor: string; fields: string[] }[] }
    >;
    const index = tables[this.table]?.indexes.find(
      (candidate) => candidate.indexDescriptor === name,
    );
    if (!index) throw new Error(`No index ${name} on ${this.table}`);
    this.fields = index.fields;
    const builder: Record<string, (field: string, value: Value) => unknown> =
      {};
    for (const op of ["eq", "lt", "lte", "gt", "gte"]) {
      builder[op] = (field, value) => {
        this.filters.push({ field, op, value });
        return builder;
      };
    }
    range?.(builder);
    return this;
  }

  order(direction: "asc" | "desc"): this {
    this.descending = direction === "desc";
    return this;
  }

  private docs(): Doc[] {
    const matches = (doc: Doc) =>
      this.filters.every(({ field, op, value }) => {
        const c = compare(valueAt(doc, field), value);
        return op === "eq"
          ? c === 0
          : op === "lt"
            ? c < 0
            : op === "lte"
              ? c <= 0
              : op === "gt"
                ? c > 0
                : c >= 0;
      });
    // The whole range is recorded, even where `first` or `take` stops
    // early, which can only find more conflicts than Convex would.
    this.db.accessLog?.reads.push({ table: this.table, matches });
    const docs = [...this.db.table(this.table).values()].filter(matches);
    docs.sort((a, b) => {
      for (const field of [...this.fields, "_creationTime"]) {
        const c = compare(valueAt(a, field), valueAt(b, field));
        if (c !== 0) return c;
      }
      return 0;
    });
    if (this.descending) docs.reverse();
    return docs.map((doc) => structuredClone(doc));
  }

  first(): Promise<Doc | null> {
    return Promise.resolve(this.docs()[0] ?? null);
  }
  /** The one document, or null; more than one throws, as in Convex. */
  unique(): Promise<Doc | null> {
    const docs = this.docs();
    if (docs.length > 1) {
      return Promise.reject(
        new Error(
          `unique() found ${String(docs.length)} documents in ${this.table}`,
        ),
      );
    }
    return Promise.resolve(docs[0] ?? null);
  }
  collect(): Promise<Doc[]> {
    return Promise.resolve(this.docs());
  }
  take(n: number): Promise<Doc[]> {
    return Promise.resolve(this.docs().slice(0, n));
  }
  paginate(options: { numItems: number; cursor: string | null }) {
    const start = options.cursor === null ? 0 : Number(options.cursor);
    const docs = this.docs();
    const end = start + options.numItems;
    return Promise.resolve({
      page: docs.slice(start, end),
      isDone: end >= docs.length,
      continueCursor: String(end),
    });
  }
}

/** What one mutation read (ranges of a table) and wrote (each document before and after). */
export interface Access {
  reads: { table: string; matches: (doc: Doc) => boolean }[];
  writes: { table: string; before: Doc | null; after: Doc | null }[];
}

/**
 * The documents `writer` wrote that `reader` read, as `table|id`: for each,
 * Convex would retry `reader` if `writer` committed while it ran.
 */
export function conflicts(reader: Access, writer: Access): string[] {
  const found = new Set<string>();
  for (const write of writer.writes) {
    const doc = write.after ?? write.before;
    if (!doc) continue;
    const hit = reader.reads.some(
      (read) =>
        read.table === write.table &&
        [write.before, write.after].some(
          (version) => version !== null && read.matches(version),
        ),
    );
    if (hit) found.add(doc._id);
  }
  return [...found];
}

/** A function scheduled by a mutation, kept until a test runs it. */
export interface Scheduled {
  reference: unknown;
  args: unknown;
  atMs: number;
}

export class FakeDb {
  private tables = new Map<string, Map<string, Doc>>();
  /** What mutations scheduled, in order; kept only if the mutation commits. */
  scheduled: Scheduled[] = [];
  /** Tables whose every insert and patch throws, to simulate a failing write. */
  failWritesTo = new Set<string>();
  /** While set, what the running mutation reads and writes. */
  accessLog: Access | null = null;
  private files = new Map<string, Blob>();
  private next = 1;

  table(name: string): Map<string, Doc> {
    let table = this.tables.get(name);
    if (!table) {
      table = new Map();
      this.tables.set(name, table);
    }
    return table;
  }

  /** All documents of a table, in insertion order. */
  all(name: string): Doc[] {
    return [...this.table(name).values()].map((doc) => structuredClone(doc));
  }

  fileCount(): number {
    return this.files.size;
  }

  /** The text of every stored file. */
  async fileTexts(): Promise<string[]> {
    return await Promise.all(
      [...this.files.values()].map((blob) => blob.text()),
    );
  }

  private snapshot() {
    return {
      tables: new Map(
        [...this.tables].map(([name, docs]) => [name, structuredClone(docs)]),
      ),
      files: new Map(this.files),
      scheduled: [...this.scheduled],
    };
  }

  /** Runs `body` as one transaction: a throw undoes its writes. */
  async transaction<T>(body: () => Promise<T>): Promise<T> {
    const before = this.snapshot();
    try {
      return await body();
    } catch (error) {
      this.tables = before.tables;
      this.files = before.files;
      this.scheduled = before.scheduled;
      throw error;
    }
  }

  ctx() {
    const tableOf = (id: string) => id.split("|")[0] ?? "";
    const readById = (id: string) =>
      this.accessLog?.reads.push({
        table: tableOf(id),
        matches: (doc) => doc._id === id,
      });
    const wrote = (id: string, before: Doc | null, after: Doc | null) =>
      this.accessLog?.writes.push({
        table: tableOf(id),
        before: structuredClone(before),
        after: structuredClone(after),
      });
    const db = {
      query: (table: string) => new Query(this, table),
      get: (id: string) => {
        readById(id);
        return Promise.resolve(
          structuredClone(this.table(tableOf(id)).get(id) ?? null),
        );
      },
      insert: (table: string, value: Record<string, unknown>) => {
        if (this.failWritesTo.has(table))
          throw new Error(`writing ${table} failed`);
        const id = `${table}|${String(this.next)}`;
        const doc = {
          ...structuredClone(value),
          _id: id,
          _creationTime: this.next,
        };
        this.table(table).set(id, doc);
        wrote(id, null, doc);
        this.next += 1;
        return Promise.resolve(id);
      },
      patch: (id: string, fields: Record<string, unknown>) => {
        if (this.failWritesTo.has(tableOf(id)))
          throw new Error(`writing ${tableOf(id)} failed`);
        const doc = this.table(tableOf(id)).get(id);
        if (!doc) throw new Error(`No document ${id}`);
        readById(id);
        const before = structuredClone(doc);
        for (const [key, value] of Object.entries(fields)) {
          if (value === undefined) Reflect.deleteProperty(doc, key);
          else doc[key] = structuredClone(value);
        }
        wrote(id, before, doc);
        return Promise.resolve();
      },
      /** The whole document but its system fields, as Convex's `replace`. */
      replace: (id: string, value: Record<string, unknown>) => {
        if (this.failWritesTo.has(tableOf(id)))
          throw new Error(`writing ${tableOf(id)} failed`);
        const doc = this.table(tableOf(id)).get(id);
        if (!doc) throw new Error(`No document ${id}`);
        readById(id);
        const after = {
          ...structuredClone(value),
          _id: doc._id,
          _creationTime: doc._creationTime,
        };
        this.table(tableOf(id)).set(id, after);
        wrote(id, doc, after);
        return Promise.resolve();
      },
      delete: (id: string) => {
        readById(id);
        wrote(id, this.table(tableOf(id)).get(id) ?? null, null);
        this.table(tableOf(id)).delete(id);
        return Promise.resolve();
      },
    };
    const storage = {
      store: (blob: Blob) => {
        const id = `_storage|${String(this.next)}`;
        this.next += 1;
        this.files.set(id, blob);
        return Promise.resolve(id);
      },
      delete: (id: string) => {
        this.files.delete(id);
        return Promise.resolve();
      },
      get: (id: string) => Promise.resolve(this.files.get(id) ?? null),
    };
    const scheduler = {
      runAt: (atMs: number, reference: unknown, args: unknown) => {
        this.scheduled.push({ reference, args, atMs });
        return Promise.resolve(null);
      },
      runAfter: (delayMs: number, reference: unknown, args: unknown) => {
        this.scheduled.push({ reference, args, atMs: Date.now() + delayMs });
        return Promise.resolve(null);
      },
    };
    return { db, storage, scheduler };
  }
}

interface Registered {
  _handler: (ctx: unknown, args: unknown) => unknown;
  isAction?: boolean;
  isMutation?: boolean;
}

function handlerOf(reference: unknown): Registered {
  const name = getFunctionName(reference as never);
  const [module, exported] = name.split(":");
  const fn = modules[module ?? ""]?.[exported ?? ""] as Registered | undefined;
  if (!fn) throw new Error(`No function ${name}`);
  return fn;
}

/**
 * Runs Convex functions against a FakeDb. `beforeMutation` sees each
 * mutation's name and arguments before it runs, and may throw to simulate a
 * failure or a job that died.
 */
export class FakeConvex {
  readonly db = new FakeDb();
  beforeMutation: (name: string, args: unknown) => void = () => undefined;

  mutation(reference: unknown, args: unknown): Promise<unknown> {
    const name = getFunctionName(reference as never);
    return this.db.transaction(async () => {
      this.beforeMutation(name, args);
      return await handlerOf(reference)._handler(this.db.ctx(), args);
    });
  }

  /** Runs a mutation and returns what it read and wrote. */
  async mutationAccess(
    reference: unknown,
    args: unknown,
  ): Promise<{ result: unknown; access: Access }> {
    const access: Access = { reads: [], writes: [] };
    this.db.accessLog = access;
    try {
      return { result: await this.mutation(reference, args), access };
    } finally {
      this.db.accessLog = null;
    }
  }

  query(reference: unknown, args: unknown): Promise<unknown> {
    return Promise.resolve(handlerOf(reference)._handler(this.db.ctx(), args));
  }

  /**
   * Runs, one after another, every scheduled function due by now, including
   * those they schedule in turn. Returns how many ran.
   */
  async runDue(): Promise<number> {
    let ran = 0;
    for (;;) {
      const index = this.db.scheduled.findIndex(
        (call) => call.atMs <= Date.now(),
      );
      if (index < 0) return ran;
      const [call] = this.db.scheduled.splice(index, 1);
      if (!call) return ran;
      const fn = handlerOf(call.reference);
      if (fn.isAction) await this.action(call.reference, call.args);
      else if (fn.isMutation) await this.mutation(call.reference, call.args);
      else throw new Error("Only mutations and actions are scheduled.");
      ran += 1;
    }
  }

  action(reference: unknown, args: unknown): Promise<unknown> {
    const ctx = {
      ...this.db.ctx(),
      runQuery: (ref: unknown, a: unknown) => this.query(ref, a),
      runMutation: (ref: unknown, a: unknown) => this.mutation(ref, a),
    };
    return Promise.resolve(handlerOf(reference)._handler(ctx, args));
  }
}
