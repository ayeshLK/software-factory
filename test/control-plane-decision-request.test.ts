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

import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";

// scenario: requests-that-read-change-nothing/only-decision-posts-from-the-dashboard, decision-endpoints/reject-from-the-dashboard
it("sends a decision POST with the bearer token and a policy that preserves its Origin", async () => {
  const token = "a".repeat(64);
  const script = await handle(
    { method: "GET", path: "/app.js", headers: { host: "127.0.0.1:43212" } },
    { store: new RunStore("unused"), token, port: 43212 },
  );
  expect(script.status).toBe(200);

  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  const addEventListener = vi.fn();
  const api: (path: string, options: RequestInit) => Promise<unknown> = runInNewContext(
    script.body + "\napi;",
    {
      document: { querySelector: () => ({ addEventListener }), addEventListener },
      window: { fetch, addEventListener },
      location: { hash: "#token=" + token },
      setInterval: vi.fn(),
    },
  );

  fetch.mockClear();
  const path = "/api/runs/run-1/reject";
  const body = JSON.stringify({ name: "Ada", reason: "not needed" });
  await api(path, { method: "POST", body });

  expect(fetch).toHaveBeenCalledExactlyOnceWith(path, expect.objectContaining({
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body,
    mode: "same-origin",
    referrerPolicy: "same-origin",
  }));
});
