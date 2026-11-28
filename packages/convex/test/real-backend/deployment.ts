// Calls into the local backend with its admin key, over the same HTTP API
// the Convex CLI uses: internal functions, environment variables, the
// dashboard's system functions to read and clear tables, and the function
// log, which says when Convex retried a mutation after a conflict.
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";
import { convexToJson, jsonToConvex, type Value } from "convex/values";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

type Kind = "query" | "mutation" | "action";
type Internal<K extends Kind> = FunctionReference<K, "internal">;

/** One execution in the function log. */
export interface LogEntry {
  kind: string;
  udfType?: string;
  identifier?: string;
  /** Set on an attempt that conflicted with a concurrent write. */
  occInfo?: {
    tableName?: string;
    documentId?: string;
    retryCount?: number;
  } | null;
  willRetry?: boolean;
  /** What the execution read and wrote, documents and bytes, as Convex counts its database I/O. */
  usageStats?: {
    databaseReadDocuments?: number;
    databaseReadBytes?: number;
    databaseWriteDocuments?: number;
    databaseWriteBytes?: number;
    /** The database I/O the free plan meters. */
    databaseIoReadBytes?: number;
    databaseIoWriteBytes?: number;
  };
  error?: string | null;
  timestamp: number;
}

/** Base addresses the deployment may be pointed at: the loopback address only. */
const LOOPBACK = /^http:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?$/;

export class Deployment {
  constructor(
    readonly url: string,
    private readonly adminKey: string,
  ) {}

  private async post(path: string, body: unknown): Promise<unknown> {
    const response = await fetch(`${this.url}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Convex ${this.adminKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${path} answered ${String(response.status)}: ${text}`);
    }
    return text === "" ? null : (JSON.parse(text) as unknown);
  }

  private async call(
    kind: Kind,
    path: string,
    args: unknown,
  ): Promise<unknown> {
    const answer = (await this.post(`/api/${kind}`, {
      path,
      args: convexToJson(args as Value),
      format: "convex_encoded_json",
    })) as { status: string; value?: unknown; errorMessage?: string };
    if (answer.status !== "success") {
      throw new Error(answer.errorMessage ?? `${path} failed`);
    }
    return jsonToConvex(answer.value as never);
  }

  async query<F extends Internal<"query">>(
    fn: F,
    args: FunctionArgs<F>,
  ): Promise<FunctionReturnType<F>> {
    return await this.call("query", getFunctionName(fn), args);
  }

  async mutation<F extends Internal<"mutation">>(
    fn: F,
    args: FunctionArgs<F>,
  ): Promise<FunctionReturnType<F>> {
    return await this.call("mutation", getFunctionName(fn), args);
  }

  async action<F extends Internal<"action">>(
    fn: F,
    args: FunctionArgs<F>,
  ): Promise<FunctionReturnType<F>> {
    return await this.call("action", getFunctionName(fn), args);
  }

  /**
   * Sets environment variables, or removes those given `null`. A variable
   * ending in `_BASE_URL`, and `R2_ENDPOINT`, must be a loopback address, so
   * no setting here can send a request to a real host.
   */
  async setEnv(changes: Record<string, string | null>): Promise<void> {
    for (const [name, value] of Object.entries(changes)) {
      if (
        (name.endsWith("_BASE_URL") || name === "R2_ENDPOINT") &&
        value !== null &&
        !LOOPBACK.test(value)
      ) {
        throw new Error(`${name} must be a loopback address, not ${value}.`);
      }
    }
    await this.post("/api/update_environment_variables", {
      changes: Object.entries(changes).map(([name, value]) =>
        value === null ? { name } : { name, value },
      ),
    });
  }

  /** Every document of a table, oldest first. System tables too, such as `_scheduled_functions`. */
  async all(table: string): Promise<Record<string, unknown>[]> {
    const docs: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = (await this.call("query", "_system/cli/tableData", {
        table,
        order: "asc",
        paginationOpts: { numItems: 1000, cursor },
      })) as {
        page: Record<string, unknown>[];
        isDone: boolean;
        continueCursor: string;
      };
      docs.push(...page.page);
      if (page.isDone) return docs;
      cursor = page.continueCursor;
    }
  }

  /** Patches documents with the dashboard's own system function. */
  async patch(
    table: string,
    ids: string[],
    fields: Record<string, unknown>,
  ): Promise<void> {
    await this.call("mutation", "_system/frontend/patchDocumentsFields", {
      table,
      ids,
      fields,
    });
  }

  /** Inserts documents with the dashboard's own system function. */
  async insert(
    table: string,
    documents: Record<string, unknown>[],
  ): Promise<void> {
    await this.call("mutation", "_system/frontend/addDocument", {
      table,
      documents,
    });
  }

  /** Empties every table the schema defines. */
  async clearTables(): Promise<void> {
    for (const table of Object.keys(schema.tables)) {
      for (;;) {
        const result = (await this.call(
          "mutation",
          "_system/frontend/clearTablePage",
          { tableName: table, cursor: null },
        )) as { hasMore: boolean };
        if (!result.hasMore) break;
      }
    }
  }

  /**
   * Cancels every scheduled function still waiting, such as the reads in the
   * last three seconds before a T-zero, so none fires into a later test.
   * The dashboard's own route.
   */
  async cancelScheduled(): Promise<void> {
    await this.post("/api/cancel_all_jobs", {});
  }

  /**
   * Waits until no scheduled function due within `withinMs` is waiting or
   * running, so one test's jobs never run into the next.
   */
  async settle(withinMs = 5_000, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const busy = (await this.all("_scheduled_functions")).filter((job) => {
        const state = (job.state as { kind: string }).kind;
        return (
          (state === "pending" || state === "inProgress") &&
          (job.scheduledTime as number) <= Date.now() + withinMs
        );
      });
      if (busy.length === 0) return;
      if (Date.now() > deadline) {
        throw new Error(
          `Scheduled functions still busy: ${JSON.stringify(busy)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /**
   * Starts a window of the log: a cursor a little before now, and a start
   * marker, a mutation that changes nothing. `completionsSince` returns what
   * completed between this marker and its own end marker, so a call that
   * completed just before the window, but was logged a moment later, is
   * never counted in it.
   */
  async logCursor(): Promise<number> {
    const cursor = Date.now() - 5_000;
    await this.mutation(internal.alerts.markAllDelivered, { raisedBefore: 0 });
    return cursor;
  }

  /**
   * Entries logged after `cursor`. The log waits for a new entry before it
   * answers, so this is called only when one is known to come.
   */
  async logsSince(
    cursor: number,
  ): Promise<{ entries: LogEntry[]; newCursor: number }> {
    const response = await fetch(
      `${this.url}/api/stream_function_logs?cursor=${String(cursor)}`,
      { headers: { Authorization: `Convex ${this.adminKey}` } },
    );
    if (!response.ok)
      throw new Error(`The log answered ${String(response.status)}.`);
    return (await response.json()) as {
      entries: LogEntry[];
      newCursor: number;
    };
  }

  /**
   * Every execution completed between the start marker `logCursor` ran and
   * an end marker, a mutation that changes nothing, run now. The log is
   * read from `cursor` up to the end marker; anything before the last start
   * marker, such as an earlier window's markers, is left out, and an
   * earlier window's end marker, logged before this one was run, does not
   * end the window. The backend is local, so its clock is this one.
   */
  async completionsSince(cursor: number): Promise<LogEntry[]> {
    const endRunAt = Date.now();
    await this.mutation(internal.alerts.markDelivered, { ids: [] });
    let entries: LogEntry[] | null = null;
    let at = cursor;
    for (;;) {
      const page = await this.logsSince(at);
      for (const entry of page.entries) {
        if (entry.kind !== "Completion") continue;
        if (entry.identifier === "alerts:markAllDelivered") entries = [];
        else if (entry.identifier === "alerts:markDelivered") {
          if (entries !== null && entry.timestamp * 1000 >= endRunAt) {
            return entries;
          }
        } else entries?.push(entry);
      }
      at = page.newCursor;
    }
  }
}
