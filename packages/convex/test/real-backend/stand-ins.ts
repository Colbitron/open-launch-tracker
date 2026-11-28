// Servers on the loopback address that stand in for SpaceX, Launch Library
// 2, CelesTrak, Horizons and Resend, each answering from a script the test sets, recording every
// request, and answering a request it has no script for with a 500, which
// the test then sees in `unexpected`; and one for R2 and Cloudflare's purge
// API, which keeps a bucket.
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export interface StandInAnswer {
  status: number;
  /** Text, or bytes as sent, such as a compressed body. */
  body?: string | Uint8Array;
  headers?: Record<string, string>;
}
export type Script = () => StandInAnswer | Promise<StandInAnswer>;

export interface Received {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
  at: number;
}

export class StandIn {
  private server: Server | null = null;
  private scripts = new Map<string, Script[]>();
  private prefixScripts: { prefix: string; script: Script }[] = [];
  received: Received[] = [];
  unexpected: Received[] = [];

  get origin(): string {
    const address = this.server?.address() as AddressInfo | null | undefined;
    if (!address) throw new Error("The stand-in is not listening.");
    return `http://127.0.0.1:${String(address.port)}`;
  }

  /** Answers the next request for `path` with `script`, after those queued before it. */
  queue(path: string, ...scripts: Script[]): void {
    this.scripts.set(path, [...(this.scripts.get(path) ?? []), ...scripts]);
  }

  /**
   * Answers the next request whose path starts with `prefix`, and has no
   * script of its own, with `script`: for a source whose addresses hold
   * the present, as Horizons' do.
   */
  queueByPrefix(prefix: string, ...scripts: Script[]): void {
    this.prefixScripts.push(...scripts.map((script) => ({ prefix, script })));
  }

  /** Requests for `path` received so far. */
  requestsFor(path: string): Received[] {
    return this.received.filter((request) => request.path === path);
  }

  reset(): void {
    this.scripts.clear();
    this.prefixScripts = [];
    this.received = [];
    this.unexpected = [];
  }

  /** Whether every queued answer has been taken. */
  get drained(): boolean {
    return (
      [...this.scripts.values()].every((left) => left.length === 0) &&
      this.prefixScripts.length === 0
    );
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const path = request.url ?? "";
    const received: Received = {
      method: request.method ?? "",
      path,
      headers: request.headers,
      body,
      at: Date.now(),
    };
    this.received.push(received);
    const byPrefix = this.prefixScripts.findIndex(({ prefix }) =>
      path.startsWith(prefix),
    );
    const script =
      this.scripts.get(path)?.shift() ??
      (byPrefix < 0
        ? undefined
        : this.prefixScripts.splice(byPrefix, 1)[0]?.script);
    if (!script) {
      this.unexpected.push(received);
      response.writeHead(500);
      response.end();
      return;
    }
    const answer = await script();
    response.writeHead(answer.status, answer.headers ?? {});
    response.end(answer.body ?? "");
  }

  listen(): Promise<void> {
    return new Promise((resolve) => {
      this.server = createServer((request, response) => {
        void this.handle(request, response);
      });
      this.server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.closeAllConnections();
      this.server.close(() => {
        resolve();
      });
    });
  }
}

/** A JSON answer with status 200. */
export const json =
  (body: string, headers: Record<string, string> = {}): Script =>
  () => ({
    status: 200,
    body,
    headers: { "Content-Type": "application/json", ...headers },
  });

/** An answer with this status and no body. */
export const status =
  (code: number, headers: Record<string, string> = {}): Script =>
  () => ({ status: code, headers });

/** What the Cloudflare stand-in does with the next request it matches. */
export type CloudflareFault =
  /** R2 answers 403 and keeps nothing: a definite refusal. */
  | "accessDenied"
  /** R2 answers 503 and keeps nothing. */
  | "serviceUnavailable"
  /** R2 keeps the file, then answers 503. */
  | "storeThenServiceUnavailable"
  /** R2 keeps the file, then drops the connection before answering. */
  | "storeThenDrop"
  /** Cloudflare refuses the purge. */
  | "purgeRefused";

export interface CloudflareRequest {
  kind: "put" | "purge";
  /** The bucket key, for a purge the key its address names. */
  key: string;
  /** For a purge, the `Origin` of the copy it names, null for none; for a PUT, null. */
  origin: string | null;
  createOnly: boolean;
  status: number | null;
}

/**
 * One server on the loopback address standing in for both R2's
 * S3-compatible API and Cloudflare's purge API: a bucket that keeps what
 * it is sent, honors `If-None-Match: *` as R2 does, and takes every purge,
 * unless a fault is queued for a key. It does not check signatures; the
 * client's own tests do.
 */
export class CloudflareStandIn {
  private server: Server | null = null;
  objects = new Map<string, string>();
  requests: CloudflareRequest[] = [];
  unexpected: string[] = [];
  private faults: {
    matches: (key: string, origin: string | null) => boolean;
    fault: CloudflareFault;
  }[] = [];

  constructor(
    readonly bucket: string,
    readonly publishedOrigin: string,
  ) {}

  get origin(): string {
    const address = this.server?.address() as AddressInfo | null | undefined;
    if (!address) throw new Error("The stand-in is not listening.");
    return `http://127.0.0.1:${String(address.port)}`;
  }

  /**
   * Queues a fault for the next request of its kind to a key that
   * `matches`; for a purge, `origin` is the `Origin` of the copy it names,
   * null for none.
   */
  fault(
    fault: CloudflareFault,
    matches: (key: string, origin: string | null) => boolean,
    times = 1,
  ) {
    for (let i = 0; i < times; i++) this.faults.push({ matches, fault });
  }

  reset(): void {
    this.objects.clear();
    this.requests = [];
    this.unexpected = [];
    this.faults = [];
  }

  private takeFault(
    key: string,
    kinds: CloudflareFault[],
    origin: string | null = null,
  ) {
    const index = this.faults.findIndex(
      ({ matches, fault }) => kinds.includes(fault) && matches(key, origin),
    );
    if (index < 0) return null;
    return this.faults.splice(index, 1)[0]?.fault ?? null;
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const path = request.url ?? "";
    const prefix = `/${this.bucket}/`;
    if (request.method === "PUT" && path.startsWith(prefix)) {
      const key = decodeURIComponent(path.slice(prefix.length));
      const createOnly = request.headers["if-none-match"] === "*";
      const fault = this.takeFault(key, [
        "accessDenied",
        "serviceUnavailable",
        "storeThenServiceUnavailable",
        "storeThenDrop",
      ]);
      const answer = (status: number | null) =>
        this.requests.push({
          kind: "put",
          key,
          origin: null,
          createOnly,
          status,
        });
      const error = (status: number, code: string) => {
        answer(status);
        response.writeHead(status, { "Content-Type": "application/xml" });
        response.end(`<Error><Code>${code}</Code></Error>`);
      };
      if (fault === "accessDenied") {
        error(403, "AccessDenied");
        return;
      }
      if (fault === "serviceUnavailable") {
        error(503, "ServiceUnavailable");
        return;
      }
      if (createOnly && this.objects.has(key)) {
        answer(412);
        response.writeHead(412, { "Content-Type": "application/xml" });
        response.end(
          "<?xml version='1.0' encoding='UTF-8'?><Error><Code>PreconditionFailed</Code><Message>At least one of the pre-conditions you specified did not hold.</Message></Error>",
        );
        return;
      }
      this.objects.set(key, body);
      if (fault === "storeThenServiceUnavailable") {
        error(503, "ServiceUnavailable");
        return;
      }
      if (fault === "storeThenDrop") {
        answer(null);
        response.destroy();
        return;
      }
      answer(200);
      response.writeHead(200);
      response.end();
      return;
    }
    if (request.method === "POST" && path.endsWith("/purge_cache")) {
      // One copy a request, as the client sends them: the address alone,
      // or as `{ url, headers }` naming an `Origin`.
      const { files } = JSON.parse(body) as {
        files: (string | { url: string; headers: { Origin: string } })[];
      };
      const [file] = files;
      if (files.length !== 1 || file === undefined) {
        this.unexpected.push(`a purge of ${String(files.length)} files`);
      }
      const url = typeof file === "string" ? file : (file?.url ?? "");
      const origin = typeof file === "object" ? file.headers.Origin : null;
      const key = url.replace(`${this.publishedOrigin}/`, "");
      const refused = this.takeFault(key, ["purgeRefused"], origin) !== null;
      this.requests.push({
        kind: "purge",
        key,
        origin,
        createOnly: false,
        status: refused ? 400 : 200,
      });
      response.writeHead(refused ? 400 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify(
          refused
            ? { success: false, errors: [{ code: 1012 }] }
            : { success: true, errors: [] },
        ),
      );
      return;
    }
    this.unexpected.push(`${request.method ?? ""} ${path}`);
    response.writeHead(500);
    response.end();
  }

  listen(): Promise<void> {
    return new Promise((resolve) => {
      this.server = createServer((request, response) => {
        void this.handle(request, response);
      });
      this.server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.closeAllConnections();
      this.server.close(() => {
        resolve();
      });
    });
  }
}
