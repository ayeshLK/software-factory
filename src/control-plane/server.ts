// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { userInfo } from "node:os";
import { ApprovalRefusedError, approveRun, rejectRun } from "../orchestrator/drive.js";
import { FinishRefusedError } from "../orchestrator/finish.js";
import type { BackgroundProcess } from "../platform/index.js";
import { listen } from "../platform/http.js";
import { readCoderReport } from "../run/coder-report.js";
import { acquireRunLock, isRunDriven, RunBusyError } from "../run/lock.js";
import type { RunStore } from "../run/store.js";
import type { Run } from "../schemas/run.js";
import { readEvents, summarizeRun } from "../trace/events.js";
import { runFiles } from "../trace/paths.js";
import { aggregate } from "../trace/report.js";
import { dashboardCsp, dashboardPage, dashboardScript } from "./page.js";

interface Request {
  method: string;
  path: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body?: string | Buffer | AsyncIterable<Buffer>;
}

type Launch = (runId: string) => BackgroundProcess | Promise<BackgroundProcess>;
type Finish = (runId: string, name: string) => Promise<{ run: Run }>;

interface Context {
  store: RunStore;
  token: string;
  port: number;
  launch?: Launch;
  finish?: Finish;
}

interface Response {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const maxBodyBytes = 4096;

export async function startControlPlane({ store, port, launch, finish }: { store: RunStore; port: number; launch?: Launch; finish?: Finish }) {
  const token = randomBytes(32).toString("hex");
  const children = new Set<BackgroundProcess>();
  const launching = new Set<Promise<BackgroundProcess>>();
  let closing: Promise<void> | undefined;
  const context: Context = { store, token, port, finish };
  if (launch) {
    context.launch = async (runId) => {
      if (closing) throw new Error("Dashboard is shutting down");
      const started = Promise.resolve(launch(runId)).then((child) => {
        children.add(child);
        const forget = () => { children.delete(child); };
        void child.exited.then(forget, forget);
        if (closing) child.stop();
        return child;
      });
      launching.add(started);
      try {
        return await started;
      } finally {
        launching.delete(started);
      }
    };
  }
  const listener = await listen({
    port,
    handler: async (request, response) => {
      try {
        const { status, headers, body } = await handle({
          method: request.method ?? "",
          path: request.url ?? "",
          headers: request.headers,
          body: request.iterator({ destroyOnReturn: false }),
        }, context);
        response.writeHead(status, headers);
        response.end(body);
      } catch {
        response.writeHead(500, { "cache-control": "no-store", connection: "close" });
        response.end();
      }
    },
  });
  context.port = listener.port;
  async function shutdown() {
    const stoppedListening = listener.close();
    for (const child of children) child.stop();
    // A launcher can still be resolving even if its HTTP client disconnected.
    await Promise.allSettled(launching);
    await stoppedListening;
    await Promise.allSettled([...children].map((child) => child.exited));
  }
  return { ...listener, close: () => closing ??= shutdown(), token, url: `http://127.0.0.1:${listener.port}/#token=${token}` };
}

function authorized(header: string | string[] | undefined, token: string): boolean {
  if (typeof header !== "string") return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readBody(body: Request["body"]): Promise<string | undefined> {
  if (typeof body === "string") return Buffer.byteLength(body) <= maxBodyBytes ? body : undefined;
  if (Buffer.isBuffer(body)) return body.length <= maxBodyBytes ? body.toString("utf8") : undefined;
  if (!body) return "";

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > maxBodyBytes) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

function runSummary(store: RunStore, run: Run) {
  return { ...summarizeRun(run), resumeTo: run.resumeTo, driving: isRunDriven(store, run.id) };
}

function knownRun(store: RunStore, encodedId: string): string | undefined {
  let id: string;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    return undefined;
  }
  return store.list().find((knownId) => knownId === id);
}

/**
 * JSON for a response body, with the characters that can open markup written as \u escapes. Values a person typed (a name, a
 * reason) are stored with the run and served back, so this keeps them inert even if a client ever mishandled the content
 * type. These characters can only occur inside JSON strings, so the result parses to the same value.
 */
export function safeJson(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// Decision requests may await their body. Read requests also support existing synchronous callers.
export function handle({ method, path: target, headers, body }: Request, { store, token, port, launch, finish }: Context): Response | Promise<Response> {
  const respond = (status: number, contentType: string, body: string, extraHeaders?: Record<string, string>): Response => ({
    status,
    headers: {
      "content-type": `${contentType}; charset=utf-8`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...extraHeaders,
    },
    body: method === "HEAD" ? "" : body,
  });
  const json = (status: number, data: unknown, extraHeaders?: Record<string, string>) =>
    respond(status, "application/json", method === "HEAD" ? "" : safeJson(data), extraHeaders);
  const notFound = () => json(404, { error: "Not found" });

  const requestHeaders = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  if (requestHeaders.host !== `127.0.0.1:${port}` && requestHeaders.host !== `localhost:${port}`) {
    return json(403, { error: "Forbidden" });
  }

  const [path = ""] = target.split("?", 1);
  const decision = /^\/api\/runs\/([^/]+)\/(approve|reject|finish)$/.exec(path);
  if (decision ? method !== "POST" : method !== "GET" && method !== "HEAD") {
    return json(405, { error: "Method not allowed" }, { allow: decision ? "POST" : "GET, HEAD" });
  }

  const pageHeaders = { "content-security-policy": dashboardCsp };
  if (path === "/") return respond(200, "text/html", dashboardPage, pageHeaders);
  if (path === "/app.js") return respond(200, "text/javascript", dashboardScript, pageHeaders);
  if (path !== "/api" && !path.startsWith("/api/")) return notFound();
  if (!authorized(requestHeaders.authorization, token)) {
    return json(401, { error: "Unauthorized" }, { "www-authenticate": "Bearer" });
  }

  if (decision?.[1]) {
    const { origin, "content-type": contentType } = requestHeaders;
    if (origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
      return json(403, { error: "Forbidden origin" });
    }
    if (typeof contentType !== "string" || contentType.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
      return json(415, { error: "Expected application/json" });
    }
    return decide(decision[1], decision[2]);
  }

  if (path === "/api/whoami") return json(200, { name: userInfo().username });

  if (path === "/api/runs") {
    const summaries = store.list().map((id) => runSummary(store, store.load(id)));
    summaries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return json(200, summaries);
  }

  const events = (id: string) => readEvents(runFiles(store, id).events);
  if (path === "/api/report") {
    return json(200, aggregate(store.list().map((id) => ({ id, events: events(id) }))));
  }

  const match = /^\/api\/runs\/([^/]+)(\/events)?$/.exec(path);
  if (!match?.[1]) return notFound();
  const id = knownRun(store, match[1]);
  if (id === undefined) return notFound();
  if (match[2]) return json(200, events(id));
  // The run also holds changed test lines for the pull request. The dashboard serves metadata only, and the cut text
  // of the coder's last step while the run waits on the stop that kept it, in place of the stored reference.
  const run = store.load(id);
  const { testChanges: _lines, coderReport: _reference, ...shown } = run;
  const report = readCoderReport(store, run);
  if (!report) return json(200, shown);
  const { label, text, cut, missing } = report;
  return json(200, { ...shown, coderReport: { label, text: missing ? "the file is missing" : text, cut } });

  async function decide(encodedId: string, action: string | undefined): Promise<Response> {
    const rejecting = action === "reject";
    const input = await readBody(body);
    if (input === undefined) {
      return json(400, { error: "Request body exceeds 4096 bytes" }, { connection: "close" });
    }
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch {
      return json(400, { error: "Expected a JSON object" });
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return json(400, { error: "Expected a JSON object" });
    }
    const { name, reason } = data as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.length > 100) {
      return json(400, { error: "A name of at most 100 characters is required" });
    }
    if (rejecting && reason !== undefined && (typeof reason !== "string" || reason.length > 500)) {
      return json(400, { error: "The reason must be a string of at most 500 characters" });
    }

    const id = knownRun(store, encodedId);
    if (id === undefined) return notFound();
    if (action === "finish") return finishing(id, name);
    const conflict = (run: Run) => {
      if (run.state !== "awaiting_human") return `run ${id} is ${run.state}; only a run waiting for a person can be decided`;
      if (run.resumeTo === "shipping") return `run ${id} is waiting for ship approval in the terminal`;
    };
    if (isRunDriven(store, id)) return json(409, { error: `run ${id} is already running` });
    const refusal = conflict(store.load(id));
    if (refusal) return json(409, { error: refusal });
    if (!rejecting && !launch) return json(501, { error: "Dashboard approval is not available yet" });

    let updated: Run;
    try {
      const release = acquireRunLock(store, id, "dashboard");
      try {
        const refusal = conflict(store.load(id));
        if (refusal) return json(409, { error: refusal });
        const decider = { by: name, via: "dashboard" } as const;
        updated = rejecting
          ? rejectRun(store, id, typeof reason === "string" ? reason : "no reason given", decider)
          : await approveRun({ store }, id, decider);
      } finally {
        release();
      }
    } catch (error) {
      if (error instanceof RunBusyError || error instanceof ApprovalRefusedError) return json(409, { error: error.message });
      throw error;
    }
    if (!rejecting) await launch?.(id);
    return json(200, runSummary(store, updated));
  }

  /** Finishing checks everything itself, under the driver lock. Only the name is taken from the body. */
  async function finishing(id: string, name: string): Promise<Response> {
    if (!finish) return json(501, { error: "Dashboard finishing is not available" });
    try {
      return json(200, runSummary(store, (await finish(id, name)).run));
    } catch (error) {
      if (error instanceof FinishRefusedError || error instanceof RunBusyError) return json(409, { error: error.message });
      throw error;
    }
  }
}
