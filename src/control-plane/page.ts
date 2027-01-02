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

import { boardLogic } from "./board.js";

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

function column(state: string, name: string, subtitle: string, icon: string): string {
  return `<section class="column" data-state="${state}" aria-labelledby="heading-${state}">
    <header class="column-heading">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>
      <h2 id="heading-${state}" tabindex="-1">${name}</h2>
      <span class="count" aria-label="0 runs">0</span>
      <p>${subtitle}</p>
    </header>
    <ul class="cards"></ul>
  </section>`;
}

function shortcut(state: string, name: string): string {
  return `<button type="button" id="shortcut-${state}">${name} <span id="shortcut-count-${state}">n/a</span></button>`;
}

export const dashboardPage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Software Factory Runs</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: system-ui, sans-serif;
      --background: #0d1117;
      --surface: #161b22;
      --card: #21262d;
      --border: #3d4652;
      --text: #f0f6fc;
      --muted: #a4aebc;
      --accent: #79c0ff;
      --attention: #eac16a;
      --warning-bg: #231d13;
      --success: #7ee787;
      --failure: #ffa198;
      --progress: #ff9e4a;
      --backdrop: #0009;
    }
    @media (prefers-color-scheme: light) {
      :root {
        color-scheme: light;
        --background: #fff;
        --surface: #f6f8fa;
        --card: #fff;
        --border: #c3cbd4;
        --text: #1f2328;
        --muted: #505b68;
        --accent: #075cb0;
        --attention: #785300;
        --warning-bg: #fff7df;
        --success: #17672f;
        --failure: #a92a20;
        --progress: #a44300;
        --backdrop: #1f232866;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--background); color: var(--text); line-height: 1.5; }
    h1, h2, h3, p, dl, dd { margin: 0; }
    h1 { font-size: clamp(1.2rem, 3vw, 1.4rem); }
    h2 { font-size: 1rem; }
    h3 { font-size: .95rem; }
    a { color: var(--accent); }
    button, input { font: inherit; color: inherit; }
    button { cursor: pointer; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    svg { width: 1.1rem; height: 1.1rem; fill: none; stroke: currentColor; stroke-width: 1.7; flex: none; }
    [hidden] { display: none !important; }
    #dashboard { display: flex; flex-direction: column; height: 100vh; height: 100dvh; }
    .page-header {
      display: flex; flex-wrap: wrap; align-items: center; gap: 1rem;
      padding: .75rem clamp(1rem, 4vw, 2.5rem); border-bottom: 1px solid var(--border);
    }
    .summary, .shortcuts { display: flex; flex-wrap: wrap; gap: .75rem; }
    .summary > div { padding: .65rem .85rem; background: var(--surface); border: 1px solid var(--border); border-radius: .6rem; }
    .summary dt, .metadata dt, .muted { color: var(--muted); font-size: .85rem; }
    .summary dd { font-size: 1.25rem; font-weight: 650; font-variant-numeric: tabular-nums; }
    .filter { display: grid; gap: .3rem; flex: 1 1 14rem; max-width: 24rem; font-size: .875rem; }
    .filter input, #clear-filter, .shortcuts button, .filter-notice button, .action { padding: .35rem .65rem; background: var(--card); border: 1px solid var(--border); border-radius: .4rem; }
    .status { padding: 0 clamp(1rem, 4vw, 2.5rem); }
    .status:not(:empty) { padding-top: .75rem; }
    #refresh-warning { color: var(--attention); overflow-wrap: anywhere; }
    .board {
      display: flex; align-items: flex-start; gap: 1rem;
      overflow: auto; flex: 1 1 auto; min-height: 18rem; padding: 1rem clamp(1rem, 4vw, 2.5rem);
    }
    .column {
      flex: 1 0 15rem; min-width: 15rem; min-height: 100%;
      background: var(--surface); border: 1px solid var(--border); border-radius: .7rem;
    }
    .column-heading {
      position: sticky; top: -1rem; z-index: 1; display: flex; flex-wrap: wrap;
      align-items: center; gap: .35rem .5rem; padding: .85rem; overflow-wrap: anywhere;
      border-radius: .7rem .7rem 0 0; background: var(--surface); border-bottom: 1px solid var(--border);
    }
    .column-heading h2:focus { outline: 2px solid var(--accent); outline-offset: 2px; }
    .column-heading svg { color: var(--accent); }
    .column-heading p { flex-basis: 100%; color: var(--muted); font-size: .8rem; }
    .column[data-state="awaiting_human"], .column[data-state="awaiting_human"] .column-heading {
      background: var(--warning-bg); border-color: var(--attention);
    }
    .column[data-state="awaiting_human"] svg, .column[data-state="awaiting_human"] h2 { color: var(--attention); }
    .column[data-state="done"] svg, .passed { color: var(--success); }
    .column[data-state="failed"] svg, .failed { color: var(--failure); }
    .count, .chip, .card-state {
      border: 1px solid var(--border); border-radius: 1rem; padding: 0 .5rem;
      font-size: .78rem; font-variant-numeric: tabular-nums;
    }
    .count { margin-inline-start: auto; }
    .cards, .detail-list { list-style: none; margin: 0; padding: 0; }
    .cards { padding: .6rem; display: grid; gap: .65rem; }
    .filter-notice { display: grid; justify-items: start; gap: .5rem; overflow-wrap: anywhere; }
    .card {
      display: grid; gap: .5rem; overflow-wrap: anywhere; cursor: pointer;
      background: var(--card); border: 1px solid var(--border); border-radius: .55rem; padding: .8rem;
    }
    .card[data-finished] { color: var(--muted); background: var(--surface); border: 1px dashed var(--border); }
    .card[data-finished] a { color: var(--muted); }
    .card:hover, .card:focus-within { border-color: var(--accent); }
    .card[data-card-state] { border-inline-start-width: .3rem; border-inline-start-style: solid; }
    .card[data-card-state="running"] { border-inline-start-color: var(--progress); }
    .card[data-card-state="waiting"] { border-inline-start-color: var(--attention); }
    .card[data-card-state="failed"] { border-inline-start-color: var(--failure); }
    .card[data-card-state="finished"] { border-inline-start-color: var(--muted); }
    .card-title {
      padding: 0; border: 0; background: transparent; text-align: start;
      overflow-wrap: anywhere; font-weight: 650; width: 100%;
    }
    .card-run { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .4rem; }
    .card-title-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    .card-reason { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    .card-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .4rem; }
    .progress { display: grid; gap: .2rem; color: var(--muted); font-size: .85rem; }
    progress { display: block; width: 100%; height: .45rem; accent-color: var(--accent); }
    .commands { display: grid; gap: .35rem; }
    .command { display: flex; align-items: start; justify-content: space-between; gap: .5rem; }
    code { font-family: ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
    .card .commands { gap: .2rem; }
    .card .command { gap: .35rem; }
    .card code { font-size: .75rem; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; }
    .action { font-size: .8rem; flex: none; }
    .decision-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .decision-dialog {
      width: min(calc(100% - 2rem), 28rem); color: var(--text); background: var(--surface);
      border: 1px solid var(--border); border-radius: .7rem; padding: 1rem; overflow-wrap: anywhere;
    }
    .decision-dialog::backdrop { background: var(--backdrop); }
    .decision-dialog[open] { display: grid; gap: .75rem; }
    .decision-dialog label { display: grid; gap: .25rem; }
    .decision-dialog input {
      width: 100%; background: var(--card); border: 1px solid var(--border); border-radius: .4rem;
      padding: .35rem .65rem;
    }
    #decision-error { color: var(--failure); }
    #decision-error:empty { margin-top: -.75rem; }
    .backdrop { position: fixed; inset: 0; z-index: 2; background: var(--backdrop); }
    .panel {
      position: fixed; inset: 0 0 0 auto; z-index: 3; width: min(100%, 55rem);
      display: grid; grid-template-rows: auto minmax(0, 1fr); overflow-wrap: anywhere;
      background: var(--surface); border-inline-start: 1px solid var(--border);
      box-shadow: 0 0 2rem #0004; animation: enter .18s ease-out;
    }
    @keyframes enter { from { transform: translateX(1.5rem); opacity: .75; } }
    @media (prefers-reduced-motion: reduce) { .panel { animation: none; } }
    body:has(.panel:not([hidden])) { overflow: hidden; }
    .panel-header {
      display: flex; align-items: center; justify-content: space-between; gap: 1rem;
      background: var(--card); padding: 1rem; border-bottom: 1px solid var(--border);
    }
    #detail-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    .panel-scroll { overflow: auto; }
    .panel-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); }
    .panel-main, .metadata { display: grid; align-content: start; gap: 1rem; padding: 1rem; }
    .panel-main section { display: grid; gap: .5rem; }
    .detail-identity { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
    .metadata { background: var(--card); border-inline-start: 1px solid var(--border); }
    .full-text { white-space: pre-wrap; }
    .detail-list li {
      display: flex; align-items: baseline; gap: .5rem;
      border-top: 1px solid var(--border); padding: .55rem 0;
    }
    .detail-list svg { align-self: center; }
    .work-items li { align-items: start; padding-inline: .5rem; }
    .work-items svg { align-self: start; margin-top: .2rem; }
    .work-items li[data-status="pending"] { color: var(--muted); }
    .work-items li[data-status="in_progress"] { color: var(--progress); }
    .work-items li[data-status="needs_you"] { color: var(--attention); background: var(--warning-bg); }
    .work-items li[data-status="done"] { color: var(--success); }
    .work-items li[data-status="failed"], .work-items li[data-status="abandoned"] { color: var(--failure); }
    .item-body { flex: 1; min-width: 0; display: grid; justify-items: start; gap: .2rem; }
    .item-id, .item-description { color: var(--text); }
    .item-description {
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
    }
    .item-description.expanded { display: block; }
    .item-meta { display: flex; flex-wrap: wrap; gap: .75rem; font-size: .85rem; }
    .item-attempts { color: var(--muted); }
    @media (max-width: 40rem) {
      .panel-grid { grid-template-columns: minmax(0, 1fr); }
      .metadata { border-inline-start: 0; border-top: 1px solid var(--border); }
    }
  </style>
  <script type="module" src="/app.js"></script>
</head>
<body>
  <main id="dashboard">
    <header class="page-header">
      <h1>Software Factory Runs</h1>
      <dl class="summary" aria-label="Run summary">
        <div><dt>Runs</dt><dd id="summary-runs">n/a</dd></div>
        <div><dt>First-pass rate</dt><dd id="summary-firstPassRate">n/a</dd></div>
        <div><dt>Total reported cost</dt><dd id="summary-cost">n/a</dd></div>
      </dl>
      <div class="shortcuts" role="group" aria-label="Waiting work">
        ${shortcut("awaiting_plan_approval", "Plan approval")}
        ${shortcut("awaiting_human", "Needs you")}
        ${shortcut("failed", "Failed")}
      </div>
      <label class="filter" for="filter">Filter by keyword
        <input id="filter" type="search" placeholder="Search runs">
      </label>
      <button type="button" id="clear-filter" hidden>Clear filter</button>
    </header>
    <p id="status" class="status muted" role="status">Loading runs…</p>
    <p id="refresh-warning" class="status" role="alert"></p>
    <div id="board" class="board" role="region" aria-label="Run board" tabindex="0">
      ${column("planning", "Planning", "Preparing a plan", "M4 3h16v18H4z M8 8h8m-8 4h8m-8 4h5")}
      ${column("awaiting_plan_approval", "Plan approval", "Waiting for plan approval", "M4 3h16v18H4z M8 12l3 3 5-6")}
      ${column("building", "Building", "Implementing and verifying tasks", "M8 6l-6 6 6 6m8-12 6 6-6 6m-2-15-4 18")}
      ${column("awaiting_human", "Needs you", "Waiting for a decision", "M12 3l10 18H2z M12 9v5m0 2v2")}
      ${column("shipping", "Shipping", "Preparing the pull request", "M4 12h15m-6-6 6 6-6 6")}
      ${column("done", "Done", "Completed runs", "M5 12l4 4L19 6")}
      ${column("failed", "Failed", "Runs that ended in failure", "M6 6l12 12M18 6L6 18")}
    </div>
  </main>
  <div id="backdrop" class="backdrop" hidden></div>
  <aside id="details" class="panel" role="dialog" aria-modal="true" aria-labelledby="detail-title" hidden>
    <header class="panel-header">
      <h2 id="detail-title">Run details</h2>
      <input id="detail-close" class="action" type="button" value="Close">
    </header>
    <div id="detail-scroll" class="panel-scroll" role="region" aria-label="Run details" tabindex="0">
      <p id="detail-status" class="status" role="status"></p>
      <div id="detail-content" class="panel-grid" hidden>
        <div id="detail-main" class="panel-main"></div>
        <aside class="metadata" aria-label="Run metadata"><dl id="detail-metadata"></dl></aside>
      </div>
    </div>
  </aside>
  <dialog id="decision-dialog" class="decision-dialog" aria-labelledby="decision-title">
    <h2 id="decision-title"></h2>
    <p id="decision-explanation" hidden></p>
    <p id="decision-warning" hidden></p>
    <label>Your name <input id="decision-name" type="text" required autofocus></label>
    <label id="reason-field">Reason (optional) <input id="decision-reason" type="text"></label>
    <p id="decision-error" role="alert"></p>
    <div class="decision-actions">
      <button id="decision-confirm" class="action" type="button">Confirm</button>
      <button id="decision-cancel" class="action" type="button">Cancel</button>
    </div>
  </dialog>
</body>
</html>`;

// This expression is emitted into the browser module. The server only serves it as text.
const browserFetch = "window.fetch";

export const dashboardScript = boardLogic + String.raw`
const dashboard = document.querySelector("#dashboard");
const status = document.querySelector("#status");
const refreshWarning = document.querySelector("#refresh-warning");
const filter = document.querySelector("#filter");
const clearFilter = document.querySelector("#clear-filter");
const board = document.querySelector("#board");
const panel = document.querySelector('#details[aria-modal="true"]');
const backdrop = document.querySelector("#backdrop");
const closeButton = document.querySelector("#detail-close");
const scrollArea = document.querySelector("#detail-scroll");
const detailTitle = document.querySelector("#detail-title");
const detailStatus = document.querySelector("#detail-status");
const detailContent = document.querySelector("#detail-content");
const detailMain = document.querySelector("#detail-main");
const metadata = document.querySelector("#detail-metadata");
const decisionDialog = document.querySelector("#decision-dialog");
const decisionTitle = document.querySelector("#decision-title");
const decisionExplanation = document.querySelector("#decision-explanation");
const decisionWarning = document.querySelector("#decision-warning");
const decisionName = document.querySelector("#decision-name");
const reasonField = document.querySelector("#reason-field");
const decisionReason = document.querySelector("#decision-reason");
const decisionError = document.querySelector("#decision-error");
const decisionConfirm = document.querySelector("#decision-confirm");
const decisionCancel = document.querySelector("#decision-cancel");
const SHORTCUT_STATES = ["awaiting_plan_approval", "awaiting_human", "failed"];
const detailControls = "button, a[href], input[type=button], [tabindex='0']";
const eventMarkers = new Map(Object.entries({
  gate: "M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6z",
  step: "M13 2L5 14h6l-1 8 9-12h-6z",
  task: "M4 3h16v18H4z M8 12l3 3 5-6",
  run: "M4 12h15m-6-6 6 6-6 6",
}));

const initialFragment = parseFragment(location.hash);
let token = initialFragment.token;
let openId = null;
let openerId = null;
let runs = [];
let cards = new Map();
let detailRequest = 0;
let loadingDetails = false;
let detailScrollTop = 0;
// The detail and events the panel was last filled from.
let filled;
let refreshing;
// When the last successful run list arrived; unset until this token has loaded one.
let lastRefreshed;
let activeDecision;
// The column of the last activated shortcut, while the filter hides every run of it.
let chosenState;
let filterNotice;
const expandedItems = new Set();

async function api(path, options) {
  const response = await ${browserFetch}(path, {
    ...options,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    mode: "same-origin",
    // The page's no-referrer default would otherwise make the POST Origin null.
    referrerPolicy: "same-origin",
    redirect: "error",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = response.status === 401 && !options
      ? "Open the dashboard address printed by the running serve command."
      : body?.error || "The server could not complete this request.";
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.json();
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function announce(node, message) {
  if (node.textContent !== message) node.textContent = message;
}

function icon(pathData, className = "") {
  const ns = "http:" + "//www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function progressBar(done, total) {
  const { ratio, text } = progress(done, total);
  const wrapper = element("div", "", "progress");
  const bar = element("progress");
  bar.value = ratio;
  bar.setAttribute("aria-label", "Tasks completed");
  wrapper.append(bar, element("span", text));
  return wrapper;
}

function pullRequest(url) {
  const href = safeLink(url);
  if (!href) return null;
  const link = element("a", "Pull request");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function commands(entries) {
  const list = element("div", "", "commands");
  for (const [action, command] of Object.entries(entries)) {
    const line = element("div", "", "command");
    const code = element("code", command);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "action";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", "Copy " + action + " command");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(command);
        copy.textContent = "Copied";
        announce(panel.hidden ? status : detailStatus, "Command copied.");
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        announce(panel.hidden ? status : detailStatus, "Command selected. Copy it using your keyboard or device.");
      }
    });
    line.append(code, copy);
    list.append(line);
  }
  return list;
}

function decisionActions(run, onCard) {
  const actions = cardActions(run);
  const group = element("div", "", "decision-actions");
  if (actions.running && !onCard) group.append(element("span", "Running…", "chip"));
  for (const [action, label] of [["approve", "Approve"], ["reject", "Reject"], ["finish", "Finish"]]) {
    if (!actions[action]) continue;
    const button = element("button", label, "action");
    button.type = "button";
    button.setAttribute("aria-label", label + " run");
    button.addEventListener("click", () => openDecision(run.id, action, label));
    group.append(button);
  }
  return group;
}

async function openDecision(id, action, label) {
  const decision = { id, action };
  activeDecision = decision;
  decisionTitle.textContent = label + " run " + id + "?";
  decisionName.value = decisionReason.value = "";
  decisionError.textContent = "";
  reasonField.hidden = action !== "reject";
  const explanation = {
    reject: "Rejecting marks the run as failed. It cannot be reopened. Its branch stays unchanged.",
    finish: "The run's worktrees and local branches will be removed. Its history is kept. The run cannot be continued afterwards.",
  }[action] ?? "";
  decisionExplanation.textContent = explanation;
  decisionExplanation.hidden = !explanation;
  decisionConfirm.textContent = action === "reject" ? "Reject run" : "Confirm";
  decisionWarning.textContent = "";
  decisionWarning.hidden = true;
  decisionCancel.disabled = false;
  // A finish cannot be confirmed before the person has had the chance to see its warning.
  decisionConfirm.disabled = action === "finish";
  decisionDialog.showModal();
  if (action === "finish") showFinishWarning(decision);
  try {
    const { name } = await api("/api/whoami");
    if (decisionDialog.open && activeDecision === decision && !decisionName.value) decisionName.value = name;
  } catch {
    // The person can enter their name even if whoami is unavailable.
  }
}

async function showFinishWarning(decision) {
  const path = "/api/runs/" + encodeURIComponent(decision.id);
  try {
    const [run, events] = await Promise.all([api(path), api(path + "/events")]);
    if (activeDecision !== decision) return;
    decisionWarning.textContent = finishWarning(run, events);
    decisionWarning.hidden = !decisionWarning.textContent;
    decisionConfirm.disabled = false;
  } catch (error) {
    if (activeDecision !== decision) return;
    decisionError.textContent = "Could not check whether the plan is archived: " + error.message
      + " Close this dialog and try again.";
  }
}

async function confirmDecision() {
  const decision = activeDecision;
  const body = { name: decisionName.value.trim() };
  if (decision.action === "reject" && decisionReason.value) body.reason = decisionReason.value;
  const error = validateDecision(body);
  decisionError.textContent = error;
  if (error) return;
  decisionConfirm.disabled = decisionCancel.disabled = true;
  try {
    const actionPath = { approve: "/approve", reject: "/reject", finish: "/finish" }[decision.action];
    await api("/api/runs/" + encodeURIComponent(decision.id) + actionPath, {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (activeDecision === decision && decisionDialog.open) {
      decisionError.textContent = error.message;
      decisionConfirm.disabled = decisionCancel.disabled = false;
    }
    return;
  }
  if (activeDecision === decision && decisionDialog.open) decisionDialog.close();
  await refreshing;
  await refresh();
  await loadDetails();
}

function card(run) {
  const item = element("li", "", "card");
  item.dataset.runId = run.id;
  if (run.finishedAt) item.dataset.finished = "true";
  const title = element("button", "", "card-title");
  title.append(element("span", runTitle(run), "card-title-text"));
  title.type = "button";
  title.setAttribute("aria-haspopup", "dialog");
  title.setAttribute("tabindex", "0");
  const runLine = element("div", "", "card-run");
  runLine.append(element("p", run.id, "muted"));
  const state = cardState(run);
  if (state) {
    item.dataset.cardState = state.key;
    runLine.append(element("span", state.label, "card-state"));
  }
  item.append(title, runLine, progressBar(run.tasksDone, run.tasksTotal));
  if (run.reason) item.append(element("p", run.reason, "card-reason"));

  const footer = element("div", "", "card-footer");
  const updated = element("time", relativeTime(run.updatedAt), "muted");
  updated.dateTime = run.updatedAt;
  updated.title = run.updatedAt;
  footer.append(element("span", run.calls + " calls", "chip"), updated);
  const link = pullRequest(run.pullRequestUrl);
  if (link) footer.append(link);
  item.append(footer);
  const actions = decisionActions(run, true);
  if (actions.childElementCount) item.append(actions);
  if (run.state === "awaiting_human") item.append(commands(decisionCommands(run.id)));
  const planCommands = planApprovalCommands(run);
  if (planCommands.resume) {
    item.append(element("p", "Answer the plan approval in a terminal.", "muted"), commands(planCommands));
  }

  const openCard = () => {
    openerId = run.id;
    showRun(run.id);
  };
  title.addEventListener("click", openCard);
  title.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!event.repeat) openCard();
  });
  item.addEventListener("click", (event) => {
    if (!event.target.closest("button, a, .commands")) openCard();
  });
  return item;
}

function hiddenNotice(state, hidden) {
  if (filterNotice?.state !== state) {
    const item = element("li", "", "filter-notice");
    const text = element("p");
    const button = element("button", "Clear filter");
    button.type = "button";
    button.addEventListener("click", () => {
      changeFilter("");
      document.querySelector("#heading-" + state).focus({ preventScroll: true });
    });
    item.append(text, button);
    filterNotice = { state, item, text, button };
  }
  announce(filterNotice.text, "Runs hidden by the filter: " + hidden + ".");
  return filterNotice.item;
}

function changeFilter(value) {
  filter.value = value;
  chosenState = undefined;
  renderBoard();
}

function showColumn(state) {
  chosenState = state;
  renderBoard();
  board.querySelector('[data-state="' + state + '"]').scrollIntoView({ block: "start", inline: "start" });
  document.querySelector("#heading-" + state).focus({ preventScroll: true });
}

function renderBoard() {
  const groups = groupRuns(runs.filter((run) => matchesFilter(run, filter.value)));
  const allGroups = groupRuns(runs);
  for (const state of SHORTCUT_STATES) {
    // Before a list has loaded, a count of 0 would claim that nothing waits.
    announce(document.querySelector("#shortcut-count-" + state), lastRefreshed ? String(allGroups[state].length) : "n/a");
  }
  const focused = document.activeElement;
  const focusedRun = focused?.closest(".card")?.dataset.runId;
  const noticeState = filterNotice && focused === filterNotice.button ? filterNotice.state : undefined;
  let visible = 0;
  const nextCards = new Map();
  for (const { key } of COLUMNS) {
    const section = board.querySelector('[data-state="' + key + '"]');
    const list = section.querySelector(".cards");
    const count = section.querySelector(".count");
    const columnRuns = groups[key];
    visible += columnRuns.length;
    count.textContent = columnRuns.length;
    count.setAttribute("aria-label", columnRuns.length + " runs");

    const items = columnRuns.map((run) => {
      const previous = cards.get(run.id);
      const data = JSON.stringify(run);
      const item = previous?.data === data ? previous.item : card(run);
      item.querySelector("time").textContent = relativeTime(run.updatedAt);
      nextCards.set(run.id, { item, data });
      return item;
    });
    if (key === chosenState) {
      // A column with no runs, or one that shows a run, ends the selection; only a shortcut starts it again.
      if (items.length === 0 && allGroups[key].length > 0) items.push(hiddenNotice(key, allGroups[key].length));
      else chosenState = undefined;
    }
    if (items.length !== list.children.length || items.some((item, index) => item !== list.children[index])) {
      list.replaceChildren(...items);
    }
  }
  cards = nextCards;
  if (focusedRun !== undefined && document.activeElement !== focused) {
    const replacement = cards.get(focusedRun)?.item.querySelector(".card-title");
    const target = focused.isConnected ? focused : replacement ?? filter;
    target.focus({ preventScroll: true });
  }
  const filtered = Boolean(filter.value.trim()) && runs.length > 0;
  clearFilter.hidden = !filtered || visible > 0;
  if (noticeState && document.activeElement !== focused) {
    document.querySelector("#heading-" + noticeState).focus({ preventScroll: true });
  }
  if (focused === clearFilter && clearFilter.hidden) filter.focus({ preventScroll: true });
  // Before a list has loaded, the page cannot know whether there are runs.
  if (!lastRefreshed) return;
  if (filtered) {
    announce(status, (visible === 0 ? "No runs match the filter. " : "")
      + "Showing " + visible + " of " + runs.length + " runs.");
  } else {
    announce(status, runs.length === 0 ? "No runs yet." : visible + (visible === 1 ? " run shown." : " runs shown."));
  }
}

function section(title, ...content) {
  const block = element("section");
  block.append(element("h3", title), ...content);
  return block;
}

function eventRow(event) {
  const row = element("li");
  const time = element("time", relativeTime(event.ts) + " · " + event.ts);
  time.dateTime = event.ts;
  const verdict = event.ok === false ? "failed" : event.ok === true ? "passed" : "";
  const marker = eventMarkers.get(event.type.split(".")[0]) ?? "M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6";
  const line = element("div");
  line.append(element("strong", [event.type, event.taskId, event.gate].filter(Boolean).join(" · ")));
  if (verdict) line.append(element("span", " · " + verdict, verdict));
  const timestamp = element("div", "", "muted");
  timestamp.append(time);
  line.append(timestamp);
  row.append(icon(marker, verdict), line);
  return row;
}

function itemRow(task, run, trace) {
  const state = itemStatus(task, run, trace);
  const row = element("li");
  row.dataset.status = state.key;
  const body = element("div", "", "item-body");
  body.append(element("strong", task.id, "item-id"));
  let measure = () => {};
  if (task.description) {
    const description = element("p", task.description, "item-description");
    const toggle = element("button", "", "action");
    toggle.type = "button";
    toggle.setAttribute("aria-label", "Full description of " + task.id);
    const showExpanded = () => {
      const expanded = expandedItems.has(task.id);
      description.classList.toggle("expanded", expanded);
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? "Show less" : "Show more";
    };
    toggle.addEventListener("click", () => {
      if (!expandedItems.delete(task.id)) expandedItems.add(task.id);
      showExpanded();
    });
    showExpanded();
    // Only a laid-out row can tell whether its description is cut.
    measure = () => {
      toggle.hidden = !expandedItems.has(task.id) && description.scrollHeight <= description.clientHeight;
    };
    body.append(description, toggle);
  }
  const meta = element("div", "", "item-meta");
  meta.append(element("span", state.label), element("span",
    task.attempts + (task.attempts === 1 ? " attempt" : " attempts"), "item-attempts"));
  body.append(meta);
  row.append(icon(state.icon), body);
  return { row, measure };
}

function fillDetails(run, trace) {
  filled = { run, trace };
  if (!detailContent.hidden) detailScrollTop = scrollArea.scrollTop;
  const focused = document.activeElement;
  const state = columnFor(run.state)?.name ?? run.state;
  detailTitle.textContent = runTitle({ id: run.id, title: run.title, request: run.idea });
  const identity = element("p", "", "detail-identity");
  identity.append(element("span", run.id, "muted"), element("span", state, "chip"));

  const items = run.tasks.map((task) => itemRow(task, run, trace));
  const tasks = element("ul", "", "detail-list work-items");
  tasks.append(...items.map(({ row }) => row));
  // The run detail does not say whether the run is driven; the run list does.
  const summary = runs.find(({ id }) => id === run.id);
  const guidance = [];
  if (run.state === "awaiting_plan_approval" && summary) {
    const planCommands = planApprovalCommands({ ...run, driving: summary.driving });
    if (planCommands.resume) {
      guidance.push(element("p", "Answer the plan approval in a terminal.", "muted"), commands(planCommands));
    } else {
      guidance.push(element("p", "Answer the plan approval in the terminal that runs it.", "muted"));
    }
  }
  detailMain.replaceChildren(identity, ...guidance, section("Request", element("p", run.idea || "—", "full-text")));
  if (run.reason) detailMain.append(section("Reason", element("p", run.reason, "full-text")));
  if (run.coderReport) {
    const { label, text, cut } = run.coderReport;
    const block = section("Coder's last step", element("p", label, "muted"));
    if (text) block.append(element("p", text, "full-text"));
    if (cut) block.append(element("p", "The text was cut; the evidence file holds the rest.", "muted"));
    detailMain.append(block);
  }
  if (run.state === "awaiting_human") {
    const controls = section("Decision commands");
    if (run.resumeTo === "shipping") {
      controls.append(element("p", "Ship approval is decided with these terminal commands.", "muted"));
    }
    controls.append(commands(decisionCommands(run.id)));
    if (summary) controls.append(decisionActions({ ...run, driving: summary.driving }));
    detailMain.append(controls);
  }
  const done = run.tasks.filter((task) => task.status === "done").length;
  detailMain.append(run.tasks.length
    ? section("Tasks", progressBar(done, run.tasks.length), tasks)
    : section("Tasks", element("p", "No tasks yet", "muted")));
  if (run.state !== "done") {
    const current = currentItem(run, trace);
    const events = visibleEvents(run, trace);
    const timeline = element("ol", "", "detail-list");
    for (const event of events) timeline.append(eventRow(event));
    detailMain.append(section(current ? "Events · " + current.id : "Events",
      events.length ? timeline : element("p", "No events yet.", "muted")));
  }

  const fields = [
    ["State", state],
    ["Change", run.change],
    ["Branch", run.workspace?.branch],
    ["Base branch", run.workspace?.baseBranch],
    ["Planner", run.plannerKind],
    ["Created", run.createdAt],
    ["Updated", run.updatedAt],
    ["Calls used", run.calls],
    ["Reported cost", "$" + reportedCost(trace).toFixed(4)],
    ["Pull request", pullRequest(run.pullRequestUrl)],
  ];
  metadata.replaceChildren(...fields.map(([label, value]) => {
    const pair = element("div");
    const dd = element("dd");
    dd.append(value === "" || value == null ? "—" : value);
    pair.append(element("dt", label), dd);
    return pair;
  }));
  detailContent.hidden = false;
  for (const { measure } of items) measure();
  if (focused && !focused.isConnected) {
    const replacement = focused.matches("a[href]")
      ? metadata.querySelector("a[href]")
      : [...detailMain.querySelectorAll("button")].find(
        (button) => button.getAttribute("aria-label") === focused.getAttribute("aria-label"),
      );
    (replacement ?? closeButton).focus({ preventScroll: true });
  }
  scrollArea.scrollTop = detailScrollTop;
}

async function loadDetails() {
  if (!openId || !token || loadingDetails || decisionDialog.open) return;
  const request = detailRequest;
  loadingDetails = true;
  const path = "/api/runs/" + encodeURIComponent(openId);
  try {
    const [run, trace] = await Promise.all([api(path), api(path + "/events")]);
    if (request !== detailRequest || decisionDialog.open) return;
    fillDetails(run, trace);
    announce(detailStatus, "");
  } catch (error) {
    if (request !== detailRequest || decisionDialog.open) return;
    if (error.status === 404) {
      if (!detailContent.hidden) detailScrollTop = scrollArea.scrollTop;
      if (detailContent.contains(document.activeElement)) closeButton.focus();
      detailContent.hidden = true;
      detailTitle.textContent = openId;
    }
    announce(detailStatus, "This run could not be loaded.");
  } finally {
    if (request === detailRequest) loadingDetails = false;
  }
}

function showRun(id, updateFragment = true) {
  const previousId = openId;
  openId = id;
  if (updateFragment) {
    const fragment = buildFragment({ token, run: id });
    history.replaceState(null, "", location.pathname + location.search + (fragment ? "#" + fragment : ""));
  }

  ++detailRequest;
  loadingDetails = false;
  if (id !== previousId) expandedItems.clear();
  panel.hidden = backdrop.hidden = !id;
  dashboard.inert = Boolean(id);
  if (id) {
    detailTitle.textContent = id;
    detailContent.hidden = true;
    announce(detailStatus, token ? "Loading run details…" : "This run could not be loaded.");
    detailScrollTop = scrollArea.scrollTop = 0;
    closeButton.focus();
    loadDetails();
  } else if (previousId) {
    (cards.get(openerId ?? previousId)?.item.querySelector(".card-title") ?? filter).focus();
    openerId = null;
  }
}

function refresh() {
  if (!refreshing) {
    const currentToken = token;
    refreshing = refreshBoard().finally(() => {
      refreshing = undefined;
      if (currentToken !== token) return refresh();
    });
  }
  return refreshing;
}

async function refreshBoard() {
  if (!token) {
    announce(status, "Open the dashboard address printed by the running serve command (#token=…).");
    return;
  }
  const currentToken = token;
  try {
    const listed = api("/api/runs");
    // The board must not wait for the report; only the summary figures need it.
    const reported = api("/api/report").catch(() => null);
    const list = await listed;
    if (token !== currentToken) return;
    const drivingBefore = runs.find(({ id }) => id === openId)?.driving;
    runs = list;
    lastRefreshed = new Date();
    announce(refreshWarning, "");
    renderBoard();
    // The panel's guidance follows the run list, so it must not wait for the report either.
    if (runs.find(({ id }) => id === openId)?.driving !== drivingBefore) {
      // Nor for the detail: a failed or slow request must not leave a stale resume command on screen.
      if (!detailContent.hidden && filled.run.id === openId && filled.run.state === "awaiting_plan_approval") {
        fillDetails(filled.run, filled.trace);
      }
      loadDetails();
    }
    const report = await reported;
    if (token !== currentToken) return;
    const figures = summary(runs, report);
    for (const [key, value] of Object.entries(figures)) {
      document.querySelector("#summary-" + key).textContent = value;
    }
  } catch (error) {
    if (token !== currentToken) return;
    if (lastRefreshed) {
      announce(refreshWarning, "The last refresh failed, so these runs may be out of date. Last successful refresh: "
        + lastRefreshed.toLocaleString() + ". Error: " + error.message);
    } else {
      announce(status, "");
      announce(refreshWarning, "The runs could not be loaded. No refresh has succeeded yet. Error: " + error.message);
    }
  }
}

decisionConfirm.addEventListener("click", confirmDecision);
decisionCancel.addEventListener("click", () => decisionDialog.close());
decisionDialog.addEventListener("cancel", (event) => {
  if (decisionCancel.disabled) event.preventDefault();
});
filter.addEventListener("input", () => changeFilter(filter.value));
clearFilter.addEventListener("click", () => {
  changeFilter("");
  filter.focus();
});
for (const state of SHORTCUT_STATES) {
  document.querySelector("#shortcut-" + state).addEventListener("click", () => showColumn(state));
}
closeButton.addEventListener("click", () => showRun(null));
backdrop.addEventListener("click", () => showRun(null));
document.addEventListener("keydown", (event) => {
  if (panel.hidden || decisionDialog.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    showRun(null);
  }
  if (event.key === "Tab") {
    const controls = [...panel.querySelectorAll(detailControls)].filter((node) => !node.closest("[hidden]"));
    const first = controls[0];
    const last = controls.at(-1);
    if (!controls.includes(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
window.addEventListener("hashchange", () => {
  const fragment = parseFragment(location.hash);
  const tokenChanged = token !== fragment.token;
  token = fragment.token;
  if (decisionDialog.open && (tokenChanged || fragment.run !== openId)) decisionDialog.close();
  if (tokenChanged || fragment.run !== openId) showRun(fragment.run, false);
  if (tokenChanged) {
    runs = [];
    lastRefreshed = undefined;
    announce(refreshWarning, "");
    announce(status, "Loading runs…");
    renderBoard();
    for (const value of document.querySelectorAll(".summary dd")) value.textContent = "n/a";
    refresh();
  }
});
if (initialFragment.run) showRun(initialFragment.run, false);
refresh().then(loadDetails);
setInterval(() => refresh().then(loadDetails), 3000);
`;
