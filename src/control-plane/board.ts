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

// Shared by the browser script and the isolated board logic tests.
export const boardLogic = String.raw`
const COLUMNS = [
  { key: "planning", name: "Planning", subtitle: "Preparing a plan", icon: "M4 3h16v18H4z M8 8h8m-8 4h8m-8 4h5" },
  { key: "awaiting_plan_approval", name: "Plan approval", subtitle: "Waiting for plan approval", icon: "M4 3h16v18H4z M8 12l3 3 5-6" },
  { key: "building", name: "Building", subtitle: "Implementing and verifying tasks", icon: "M8 6l-6 6 6 6m8-12 6 6-6 6m-2-15-4 18" },
  { key: "awaiting_human", name: "Needs you", subtitle: "Waiting for a decision", icon: "M12 3l10 18H2z M12 9v5m0 2v2" },
  { key: "shipping", name: "Shipping", subtitle: "Preparing the pull request", icon: "M4 12h15m-6-6 6 6-6 6" },
  { key: "done", name: "Done", subtitle: "Completed runs", icon: "M5 12l4 4L19 6" },
  { key: "failed", name: "Failed", subtitle: "Runs that ended in failure", icon: "M6 6l12 12M18 6L6 18" },
];

function columnFor(state) {
  return COLUMNS.find((column) => column.key === state);
}

function groupRuns(runs) {
  const groups = Object.fromEntries(COLUMNS.map(({ key }) => [key, []]));
  for (const run of runs) {
    if (Object.hasOwn(groups, run.state)) groups[run.state].push(run);
  }
  for (const column of Object.values(groups)) {
    column.sort((a, b) => Boolean(a.finishedAt) - Boolean(b.finishedAt)
      || Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
  }
  return groups;
}

function matchesFilter(run, text) {
  const keyword = text.trim().toLowerCase();
  return !keyword || [run.id, run.title, run.request, run.state, columnFor(run.state)?.name, run.reason].some(
    (field) => field?.toLowerCase().includes(keyword),
  );
}

function progress(done, total) {
  const ratio = total > 0 ? done / total : 0;
  return { ratio, text: done + " / " + total + " · " + Math.round(ratio * 100) + "%" };
}

function relativeTime(iso, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(minutes)) return "—";
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " hr ago";
  return Math.floor(minutes / 1440) + " d ago";
}

function runTitle(run) {
  return run.title || (run.request?.trim() ? run.request : run.id);
}

function runArgument(id) {
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(id)
    ? id
    : "-- '" + id.replaceAll("'", "'\\''") + "'";
}

function decisionCommands(id) {
  const argument = runArgument(id);
  return {
    approve: "software-factory approve " + argument,
    reject: "software-factory reject " + argument,
  };
}

function cardActions(run) {
  const running = Boolean(run.driving);
  const canDecide = run.state === "awaiting_human" && run.resumeTo !== "shipping" && !running;
  const finish = (run.state === "done" || run.state === "failed") && !run.finishedAt && !running;
  return { approve: canDecide, reject: canDecide, finish, running };
}

function cardState(run) {
  if (run.finishedAt) return { key: "finished", label: "Finished" };
  if (run.driving) return { key: "running", label: "Running…" };
  if (run.state === "awaiting_human" || run.state === "awaiting_plan_approval") return { key: "waiting", label: "Waiting" };
  if (run.state === "failed") return { key: "failed", label: "Failed" };
  return null;
}

function finishWarning(run, events) {
  const unarchived = run.state === "done" && Boolean(run.pullRequestUrl) && (run.plannerKind ?? run.planner) === "openspec"
    && !events.some((event) => event.type === "archive.pr");
  return unarchived
    ? "This run's plan has not been archived. Archive it, before or after finishing, with: software-factory archive-plan " + runArgument(run.id)
    : "";
}

function planApprovalCommands(run) {
  return run.state === "awaiting_plan_approval" && !run.driving
    ? { resume: "software-factory resume " + runArgument(run.id) }
    : {};
}

function validateDecision({ name, reason }) {
  if (!name.trim()) return "Your name is required.";
  if (name.length > 100) return "Your name must be at most 100 characters.";
  if (reason?.length > 500) return "The reason is too long. Use at most 500 characters.";
  return "";
}

function safeLink(url) {
  return typeof url === "string" && /^https?:\/\/[^/\s?#\\]+[^\s]*$/i.test(url) ? url : null;
}

function summary(runs, report) {
  let units = 0;
  let firstPass = 0;
  for (const role of Object.values(report?.firstPass ?? {})) {
    units += role.units;
    firstPass += role.firstPass;
  }
  const totalUsd = report?.cost?.totalUsd;
  return {
    runs: runs.length,
    waiting: runs.filter((run) => run.state === "awaiting_human").length,
    firstPassRate: units ? Math.round(firstPass / units * 100) + "%" : "n/a",
    cost: Number.isFinite(totalUsd) ? "$" + totalUsd.toFixed(4) : "n/a",
  };
}

function parseFragment(hash) {
  const fragment = { token: null, run: null };
  for (const pair of hash.replace(/^#/, "").split("&")) {
    const separator = pair.indexOf("=");
    if (separator === -1) continue;
    const key = pair.slice(0, separator);
    if (!Object.hasOwn(fragment, key) || fragment[key] !== null) continue;
    try {
      fragment[key] = decodeURIComponent(pair.slice(separator + 1).replaceAll("+", " "));
    } catch {
      // A malformed value is missing. Keep parsing the rest of the fragment.
    }
  }
  return fragment;
}

function buildFragment({ token, run }) {
  const params = [];
  if (token != null) params.push("token=" + encodeURIComponent(token));
  if (run != null) params.push("run=" + encodeURIComponent(run));
  return params.join("&");
}

function reportedCost(events) {
  return events.reduce((total, event) => total + (event.costUsd ?? 0), 0);
}

function currentItem(run, events) {
  if (run.state === "done") return null;
  const active = run.tasks.find((task) => task.status === "in_progress");
  if (active) return active;
  if (run.state !== "awaiting_human" && run.state !== "failed") return null;
  let stop = null;
  for (const event of events) {
    if ((event.type === "stopped" || event.type === "escalated") && (!stop || event.seq > stop.seq)) stop = event;
  }
  return run.tasks.find((task) => task.id === stop?.taskId && task.status !== "done") ?? null;
}

const ITEM_STATUSES = {
  pending: { label: "Pending", icon: "M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16" },
  in_progress: { label: "In progress", icon: "M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16 M12 8v4l3 2" },
  needs_you: { label: "Needs you", icon: columnFor("awaiting_human").icon },
  done: { label: "Done", icon: columnFor("done").icon },
  failed: { label: "Failed", icon: columnFor("failed").icon },
  abandoned: { label: "Abandoned", icon: "M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16 M6.5 6.5l11 11" },
};

function itemStatus(task, run, events) {
  let key = task.status;
  if (currentItem(run, events)?.id === task.id) {
    if (run.state === "awaiting_human") key = "needs_you";
    if (run.state === "failed") key = "failed";
  }
  return { key, ...ITEM_STATUSES[key] };
}

function visibleEvents(run, events) {
  if (run.state === "done") return [];
  const newestFirst = [...events].sort((a, b) => b.seq - a.seq);
  const current = currentItem(run, events);
  if (current) return newestFirst.filter((event) => event.taskId === current.id);
  const taskIds = new Set(run.tasks.map((task) => task.id));
  const completed = newestFirst.find((event) => event.type === "task.done")?.seq ?? -Infinity;
  const followUp = newestFirst.find((event) => event.type === "follow-up.start")?.seq ?? -Infinity;
  return newestFirst.filter(
    (event) => !taskIds.has(event.taskId) && event.seq > completed && event.seq >= followUp,
  );
}
`;
