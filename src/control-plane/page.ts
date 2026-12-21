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

export const dashboardCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self'",
  "font-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const dashboardPage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Software Factory Runs</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0 auto; padding: 2rem 1rem; max-width: 56rem; line-height: 1.5; }
    #runs { list-style: none; padding: 0; }
    #runs > li { border-block-start: 1px solid GrayText; padding-block: 1rem; }
    p { margin-block: .5rem; }
    pre { white-space: pre-wrap; }
    main { overflow-wrap: anywhere; }
    select { font: inherit; max-width: 100%; }
  </style>
  <script type="module" src="/app.js"></script>
</head>
<body>
  <main>
    <h1>Software Factory Runs</h1>
    <p id="status" role="status">Loading runs…</p>
    <ul id="runs" aria-label="Runs"></ul>
    <section id="details" hidden>
      <h2>Run details</h2>
      <label for="run-selection">Run</label>
      <select id="run-selection"></select>
      <p id="detail-status" role="status"></p>
      <h3>Tasks</h3>
      <ul id="tasks"></ul>
      <h3>Events</h3>
      <ol id="events"></ol>
    </section>
    <template id="decision-commands"><pre><code>software-factory approve </code>
<code>software-factory reject </code></pre></template>
  </main>
</body>
</html>`;

export const dashboardScript = String.raw`
"use strict";

const status = document.querySelector("#status");
const runList = document.querySelector("#runs");
const details = document.querySelector("#details");
const selection = document.querySelector("#run-selection");
const detailStatus = document.querySelector("#detail-status");
const tasks = document.querySelector("#tasks");
const events = document.querySelector("#events");
const commands = document.querySelector("#decision-commands");
const token = new URLSearchParams(window.location.hash.slice(1)).get("token");

// This client runs in the browser. Its requests stay on the dashboard origin.
const send = window.fetch.bind(window);

async function read(path) {
  const response = await send(path, {
    headers: { Authorization: "Bearer " + token },
    mode: "same-origin",
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error(response.status === 401
      ? "Open the dashboard address printed by the running serve command."
      : "The server could not load this data.");
  }
  return response.json();
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function renderRun(run) {
  const item = element("li", "");
  item.append(
    element("strong", run.id),
    element("p", run.state + " · " + run.tasksDone + "/" + run.tasksTotal + " tasks · " + run.calls + " calls"),
  );
  if (run.request) item.append(element("p", run.request));
  if (run.reason) item.append(element("p", run.reason));
  if (run.pullRequestUrl) {
    const url = URL.parse(run.pullRequestUrl);
    if (url && (url.protocol === "https:" || url.protocol === "http:")) {
      const link = element("a", "Pull request");
      link.href = url.href;
      item.append(link);
    }
  }
  if (run.waiting) {
    const decision = commands.content.cloneNode(true);
    const argument = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(run.id)
      ? run.id
      : "-- '" + run.id.replaceAll("'", "'\\''") + "'";
    for (const command of decision.querySelectorAll("code")) {
      command.textContent += argument;
    }
    item.append(decision);
  }
  return item;
}

let detailRequest = 0;

async function loadDetails() {
  const id = selection.value;
  const request = ++detailRequest;
  tasks.replaceChildren();
  events.replaceChildren();
  detailStatus.textContent = id ? "Loading run details…" : "";
  if (!id) return;

  const path = "/api/runs/" + encodeURIComponent(id);
  try {
    const [run, trace] = await Promise.all([read(path), read(path + "/events")]);
    if (request !== detailRequest) return;

    const cost = trace.reduce((total, event) => total + (event.costUsd ?? 0), 0);
    detailStatus.textContent = "Reported cost $" + cost.toFixed(4);
    tasks.replaceChildren(...run.tasks.map((task) =>
      element("li", task.id + " · " + task.status + " · " + task.attempts + " attempts")
    ));
    events.replaceChildren(...trace.map((event) => element("li",
      [event.ts, event.type, event.taskId, event.gate, event.ok === false ? "failed" : ""]
        .filter(Boolean).join(" · ")
    )));
  } catch (error) {
    if (request === detailRequest) detailStatus.textContent = error.message;
  }
}

async function refresh() {
  try {
    const runs = await read("/api/runs");
    runList.replaceChildren(...runs.map(renderRun));
    status.textContent = runs.length ? "" : "No runs yet.";

    const selected = selection.value;
    selection.replaceChildren(element("option", "Choose a run"), ...runs.map((run) => {
      const option = element("option", run.id);
      option.value = run.id;
      return option;
    }));
    selection.options[0].value = "";
    selection.value = runs.some((run) => run.id === selected) ? selected : "";
    if (selection.value !== selected) loadDetails();
    details.hidden = runs.length === 0;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setTimeout(refresh, 3000);
  }
}

selection.addEventListener("change", loadDetails);
if (token) {
  refresh();
} else {
  status.textContent = "Open the dashboard address printed by the running serve command (#token=…).";
}
`;
