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
import { rejectRun } from "../orchestrator/drive.js";
import { listen } from "../platform/http.js";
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

interface Context {
  store: RunStore;
  token: string;
  port: number;
}

interface Response {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const maxBodyBytes = 4096;

export async function startControlPlane({ store, port }: { store: RunStore; port: number }) {
  const token = randomBytes(32).toString("hex");
  const context = { store, token, port };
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
  return { ...listener, token, url: `http://127.0.0.1:${listener.port}/#token=${token}` };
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

// Decision requests may await their body. Read requests also support existing synchronous callers.
export function handle({ method, path: target, headers, body }: Request, { store, token, port }: Context): Response | Promise<Response> {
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
    respond(status, "application/json", method === "HEAD" ? "" : JSON.stringify(data), extraHeaders);
  const notFound = () => json(404, { error: "Not found" });

  const requestHeaders = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  if (requestHeaders.host !== `127.0.0.1:${port}` && requestHeaders.host !== `localhost:${port}`) {
    return json(403, { error: "Forbidden" });
  }

  const [path = ""] = target.split("?", 1);
  const decision = /^\/api\/runs\/([^/]+)\/(approve|reject)$/.exec(path);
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
    return decide(decision[1], decision[2] === "reject");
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
  return json(200, match[2] ? events(id) : store.load(id));

  async function decide(encodedId: string, rejecting: boolean): Promise<Response> {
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
    const conflict = (run: Run) => {
      if (run.state !== "awaiting_human") return `run ${id} is ${run.state}; only a run waiting for a person can be decided`;
      if (run.resumeTo === "shipping") return `run ${id} is waiting for ship approval in the terminal`;
    };
    if (isRunDriven(store, id)) return json(409, { error: `run ${id} is already running` });
    const refusal = conflict(store.load(id));
    if (refusal) return json(409, { error: refusal });
    if (!rejecting) return json(501, { error: "Dashboard approval is not available yet" });

    let rejected: Run;
    try {
      const release = acquireRunLock(store, id, "dashboard");
      try {
        const refusal = conflict(store.load(id));
        if (refusal) return json(409, { error: refusal });
        rejected = rejectRun(store, id, typeof reason === "string" ? reason : "no reason given", { by: name, via: "dashboard" });
      } finally {
        release();
      }
    } catch (error) {
      if (error instanceof RunBusyError) return json(409, { error: error.message });
      throw error;
    }
    return json(200, runSummary(store, rejected));
  }
}
