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
import { listen } from "../platform/http.js";
import type { RunStore } from "../run/store.js";
import { readEvents, summarizeRun } from "../trace/events.js";
import { runFiles } from "../trace/paths.js";
import { aggregate } from "../trace/report.js";
import { dashboardCsp, dashboardPage, dashboardScript } from "./page.js";

interface Request {
  method: string;
  path: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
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

export async function startControlPlane({ store, port }: { store: RunStore; port: number }) {
  const token = randomBytes(32).toString("hex");
  const context = { store, token, port };
  const listener = await listen({
    port,
    handler: (request, response) => {
      const { status, headers, body } = handle({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
      }, context);
      response.writeHead(status, headers);
      response.end(body);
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

export function handle({ method, path: target, headers }: Request, { store, token, port }: Context): Response {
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

  if (method !== "GET" && method !== "HEAD") {
    return json(405, { error: "Method not allowed" }, { allow: "GET, HEAD" });
  }

  const requestHeaders = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  if (requestHeaders.host !== `127.0.0.1:${port}` && requestHeaders.host !== `localhost:${port}`) {
    return json(403, { error: "Forbidden" });
  }

  const [path = ""] = target.split("?", 1);
  const pageHeaders = { "content-security-policy": dashboardCsp };
  if (path === "/") return respond(200, "text/html", dashboardPage, pageHeaders);
  if (path === "/app.js") return respond(200, "text/javascript", dashboardScript, pageHeaders);
  if (path !== "/api" && !path.startsWith("/api/")) return notFound();
  if (!authorized(requestHeaders.authorization, token)) {
    return json(401, { error: "Unauthorized" }, { "www-authenticate": "Bearer" });
  }

  if (path === "/api/runs") {
    const summaries = store.list().map((id) => summarizeRun(store.load(id)));
    summaries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return json(200, summaries);
  }

  const events = (id: string) => readEvents(runFiles(store, id).events);
  if (path === "/api/report") {
    return json(200, aggregate(store.list().map((id) => ({ id, events: events(id) }))));
  }

  const match = /^\/api\/runs\/([^/]+)(\/events)?$/.exec(path);
  if (!match?.[1]) return notFound();
  let requestedId: string;
  try {
    requestedId = decodeURIComponent(match[1]);
  } catch {
    return notFound();
  }
  const id = store.list().find((id) => id === requestedId);
  if (id === undefined) return notFound();
  return json(200, match[2] ? events(id) : store.load(id));
}
