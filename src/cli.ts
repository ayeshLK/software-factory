#!/usr/bin/env node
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

import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CliChannel, NoPromptChannel, type ApprovalChannel } from "./approval/channel.js";
import { ConfigError, factoryHome, PROJECT_DIR, resolveConfig, type ResolveOptions } from "./config/load.js";
import { startControlPlane } from "./control-plane/server.js";
import { defaultAdapters, type AdapterSet } from "./harness/preflight.js";
import { approveAndContinue, rejectFollowUpRound, rejectRun, resumeRun, startRun, StartError, type DriveDeps } from "./orchestrator/drive.js";
import { openTerminalChat } from "./planning/terminal-chat.js";
import { startBackground } from "./platform/index.js";
import { HARNESS_VARIANTS } from "./prompts/core.js";
import { loadPromptSet, PromptError, type Harness } from "./prompts/load.js";
import { showPrompt } from "./prompts/show.js";
import { acquireRunLock, RunBusyError } from "./run/lock.js";
import { reopenRun, budgetStopKind } from "./run/reopen.js";
import { RunStore } from "./run/store.js";
import type { Config } from "./schemas/config.js";
import { readEvents, summarizeRun } from "./trace/events.js";
import { EventLog } from "./trace/log.js";
import { archiveRun, exportRun, sessionStatus } from "./trace/export.js";
import { runFiles } from "./trace/paths.js";
import { aggregate, renderAggregate, runTimeline, type RunData } from "./trace/report.js";
import { renderSuggestions, suggest } from "./trace/suggest.js";
import { FACTORY_VERSION } from "./version.js";
import { factoryDir, git } from "./workspace/git.js";
import { archivePlan } from "./orchestrator/archive-plan.js";
import { isEnrolled } from "./watch/registry.js";
import { watchRuns } from "./watch/watcher.js";
import { GhPullRequestClient, type PullRequestClient } from "./workspace/ship.js";

export { startControlPlane };

interface Command {
  name: string;
  usage: string;
  summary: string;
  /** A runnable example. `<run>` stands for a run id. */
  example: string;
}

export const COMMANDS: Command[] = [
  { name: "init", usage: "init [--user]", summary: "Write a starter .software-factory/config.json, or with --user ~/.software-factory/config.json (never overwrites).", example: "init" },
  { name: "run", usage: "run \"<request>\" [--interactive|--headless] [--planning-ui chat|native] [--planner openspec|builtin] [--base <branch>] [--probe]", summary: "Plan, build, verify, review and open a pull request for a request.", example: "run \"add a slugify helper\"" },
  { name: "resume", usage: "resume <run> [--no-prompt]", summary: "Continue an interrupted run. Use --no-prompt for headless planning and to leave plan and ship approvals pending.", example: "resume <run>" },
  { name: "watch", usage: "watch [--once]", summary: "Check enrolled pull requests across repositories for follow-up work.", example: "watch --once" },
  { name: "status", usage: "status [<run>]", summary: "Show one run, or list all runs.", example: "status" },
  { name: "approve", usage: "approve <run>", summary: "Let a run that stopped for a person continue (retries are renewed).", example: "approve <run>" },
  { name: "reopen", usage: "reopen <run>", summary: "Let a run that a call or time budget stopped continue, with a fresh budget (then approve it).", example: "reopen <run>" },
  { name: "reject", usage: "reject <run> [--reason <text>]", summary: "Give up on a run that stopped for a person. The branch and trace stay.", example: "reject <run> --reason \"not needed\"" },
  { name: "prompts", usage: "prompts show <role> [--harness claude|codex] [--planning-ui chat|native]", summary: "Print the assembled prompt for a role, layer by layer.", example: "prompts show coder" },
  { name: "export", usage: "export <run> --out <dir> [--include-sessions]", summary: "Write a redacted copy of a run to a directory.", example: "export <run> --out ./bundle" },
  { name: "archive-plan", usage: "archive-plan <run>", summary: "After the run's pull request has merged, archive its OpenSpec plan on a fresh branch and open a pull request for it.", example: "archive-plan <run>" },
  { name: "archive", usage: "archive <run> [--include-sessions]", summary: "Keep a redacted copy of a finished run under the factory directory.", example: "archive <run>" },
  { name: "report", usage: "report [<run>] [--all] [--suggest]", summary: "A run's timeline, or first-pass rate, failures per gate and cost across runs with optional tuning suggestions.", example: "report --all" },
  { name: "serve", usage: "serve [--port <n>]", summary: "Serve a dashboard on loopback (default port 7420).", example: "serve --port 0" },
];

export function helpText(): string {
  const width = Math.max(...COMMANDS.map((c) => c.usage.length));
  return [
    "software-factory: a spec-driven control plane for Claude Code and Codex",
    "",
    "Usage: software-factory <command> [options]",
    "",
    ...COMMANDS.flatMap((c) => [`  software-factory ${c.usage.padEnd(width)}  ${c.summary}`, `  ${" ".repeat(width + "software-factory ".length)}  e.g. software-factory ${c.example}`]),
    "",
    "Planning defaults to interactive with a terminal and headless without one. Use --interactive or --headless to override planning.mode.",
    "Interactive planning uses the factory chat by default. Use --planning-ui to override planning.ui.",
    "",
    "Options for every command: --repo <dir> (default: the current repository), --config <file> (default: .software-factory/config.json; your ~/.software-factory/config.json applies underneath)",
    "",
    "Runs never merge anything: the last step is an opened pull request.",
    "",
  ].join("\n");
}

const STARTER_CONFIG = {
  roles: {
    planner: { harness: "claude", model: "opus" },
    coder: { harness: "codex", model: "gpt-6.2-sol" },
    reviewer: { harness: "claude", model: "sonnet" },
  },
  policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
  budgets: { maxCalls: 60, maxRetriesPerTask: 3 },
};

/** What the CLI needs from outside. Tests replace these; the real entry point uses the defaults. */
export interface CliEnv {
  cwd: string;
  stdout: { write(s: string): unknown; isTTY?: boolean };
  stderr: { write(s: string): unknown };
  stdin: NodeJS.ReadableStream;
  terminal?: boolean;
  adapters?: AdapterSet;
  channel?: ApprovalChannel;
  prClient?: PullRequestClient;
  userPromptDir?: string;
  parentEnv?: NodeJS.ProcessEnv;
  verifyTimeoutMs?: number;
  signal?: AbortSignal;
}

class UsageError extends Error {}

export async function main(argv: string[], env: CliEnv): Promise<number> {
  const out = (s: string) => env.stdout.write(`${s}\n`);
  const [command, ...rest] = argv;
  try {
    if (!command || command === "--help" || command === "-h" || command === "help") {
      env.stdout.write(helpText());
      return command ? 0 : 2;
    }
    if (command === "--version") {
      out(FACTORY_VERSION);
      return 0;
    }
    const known = COMMANDS.find((c) => c.name === command);
    if (!known) throw new UsageError(`unknown command "${command}". Run with --help to see the commands.`);
    if (command === "watch") {
      const { values } = parseArgs({ args: rest, options: { once: { type: "boolean" } } });
      const parentEnv = env.parentEnv ?? process.env;
      const home = factoryHome(parentEnv);
      await watchRuns({
        home, env: parentEnv, once: values.once ?? false, signal: env.signal, out,
        report: (line) => env.stderr.write(`${line}\n`),
        deps: {
          adapters: env.adapters ?? defaultAdapters(), prClient: env.prClient, verifyTimeoutMs: env.verifyTimeoutMs,
          userPromptDir: env.userPromptDir ?? join(home, "prompts"),
          channel: { request: async () => { throw new Error("watch cannot request approval"); } },
        },
      });
      return 0;
    }
    if (command === "serve") {
      const { values } = parseArgs({
        args: rest,
        options: { repo: { type: "string" }, config: { type: "string" }, port: { type: "string" } },
      });
      const port = values.port ?? "7420";
      if (!/^\d+$/.test(port) || Number(port) > 65535) throw new UsageError("--port must be an integer from 0 to 65535");
      const repo = await repoRoot(resolve(env.cwd, values.repo ?? "."));
      const store = new RunStore(join(await factoryDir(repo), "runs"));
      await serve(repo, store, Number(port), out, env.signal);
      return 0;
    }
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        repo: { type: "string" }, config: { type: "string" }, interactive: { type: "boolean" }, headless: { type: "boolean" }, planner: { type: "string" }, base: { type: "string" },
        "planning-ui": { type: "string" },
        probe: { type: "boolean" }, reason: { type: "string" }, out: { type: "string" }, "include-sessions": { type: "boolean" }, all: { type: "boolean" },
        ...(command === "report" ? { suggest: { type: "boolean" } as const } : {}),
        ...(command === "resume" ? { "no-prompt": { type: "boolean" } as const } : {}),
        harness: { type: "string" }, "project-dir": { type: "string" }, "user-dir": { type: "string" }, user: { type: "boolean" },
      },
    });
    if (values.suggest && positionals.length) throw new UsageError("--suggest covers all runs. Omit the run id.");
    const uiFlag = values["planning-ui"];
    const planningUi = uiFlag === "chat" || uiFlag === "native" ? uiFlag : undefined;
    if ((command === "run" || command === "prompts") && uiFlag !== undefined && planningUi === undefined) {
      throw new UsageError("--planning-ui must be chat or native");
    }
    const repo = await repoRoot(resolve(env.cwd, values.repo ?? "."));
    const penv = env.parentEnv ?? process.env;
    const home = factoryHome(penv);
    const explicitConfig = values.config ? resolve(repo, values.config) : undefined;
    const resolveOpts = { repo, configFile: explicitConfig, env: penv };
    const userPromptDir = env.userPromptDir ?? join(home, "prompts");
    const store = new RunStore(join(await factoryDir(repo), "runs"));
    const needRun = (): string => {
      const id = positionals[0];
      if (!id) throw new UsageError(`usage: software-factory ${known.usage}`);
      if (!store.list().includes(id)) throw new UsageError(`no run "${id}". \`status\` lists the runs.`);
      return id;
    };
    const deps = (resolved = resolveConfig(resolveOpts)): DriveDeps => {
      return {
        repo, home, store, config: resolved.config, loosened: resolved.loosened, adapters: env.adapters ?? defaultAdapters(),
        channel: env.channel ?? new CliChannel({ input: env.stdin as NodeJS.ReadableStream & import("node:stream").Readable, output: env.stdout as unknown as import("node:stream").Writable }),
        prClient: env.prClient ?? new GhPullRequestClient(), out, terminal: env.terminal, userPromptDir, verifyTimeoutMs: env.verifyTimeoutMs,
        openPlanningChat: () => openTerminalChat(env.stdin, env.stdout),
      };
    };

    switch (command) {
      case "init": {
        const target = values.user ? join(home, "config.json") : (explicitConfig ?? join(repo, PROJECT_DIR, "config.json"));
        if (existsSync(target)) throw new UsageError(`${target} already exists; it is not overwritten`);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, JSON.stringify(STARTER_CONFIG, null, 2) + "\n");
        out(`wrote ${target}. Check the role bindings and the approval policy, then try: software-factory run "<request>"`);
        return 0;
      }
      case "run": {
        const idea = positionals.join(" ").trim();
        if (!idea) throw new UsageError(`usage: software-factory ${known.usage}`);
        if (values.interactive && values.headless) throw new UsageError("choose either --interactive or --headless");
        if (values.interactive && !env.terminal) throw new UsageError("--interactive requires a terminal; use --headless without one");
        if (values.planner && values.planner !== "openspec" && values.planner !== "builtin") throw new UsageError(`--planner must be openspec or builtin`);
        const resolved = resolveConfig(resolveOpts);
        const runDeps = deps(resolved);
        const plannerAdapter = env.adapters?.[resolved.config.roles.planner.harness];
        // An injected adapter that only supports native sessions can still use the default interactive mode.
        const nativeOnly = plannerAdapter?.runInteractive && !plannerAdapter.chatTurn &&
          !resolved.layers.some(({ raw }) => raw.planning && typeof raw.planning === "object" && "ui" in raw.planning);
        const run = await startRun(runDeps, idea, {
          mode: values.interactive ? "interactive" : values.headless ? "headless" : undefined,
          planningUi: planningUi ?? (nativeOnly ? "native" : undefined),
          planner: values.planner as "openspec" | "builtin" | undefined, baseBranch: values.base, probe: values.probe,
        });
        return summarize(run, out);
      }
      case "resume": {
        const runDeps = deps();
        if (values["no-prompt"]) {
          runDeps.channel = new NoPromptChannel();
          runDeps.terminal = false;
        }
        return summarize(await resumeRun(runDeps, needRun()), out);
      }
      case "approve":
        return summarize(await approveAndContinue(deps(), needRun(), { by: userInfo().username, via: "cli" }), out);
      case "reopen": {
        const id = needRun();
        const files = runFiles(store, id);
        const run = reopenRun(store, id, readEvents(files.events), new EventLog(files.events, id, { factory: FACTORY_VERSION }));
        out(`run ${run.id} reopened: ${run.reason}. Its call and time budgets start afresh from now.\n\`approve ${run.id}\` continues it; \`reject ${run.id}\` gives up.`);
        return 0;
      }
      case "reject": {
        const runId = needRun();
        const release = acquireRunLock(store, runId, "cli");
        try {
          const reason = values.reason ?? "no reason given";
          const decider = { by: userInfo().username, via: "cli" as const };
          if (store.load(runId).followUp?.active) {
            const { run, savedRef, stashed } = await rejectFollowUpRound({ store, home, repo }, runId, reason, decider);
            out(`follow-up round for run ${run.id} rejected (${reason}). The run is done.`);
            if (savedRef) out(`Unpushed commits are saved at ${savedRef}.`);
            if (stashed) out("Uncommitted changes were stashed. Find them with `git stash list`.");
          } else {
            const run = rejectRun(store, runId, reason, decider);
            out(`run ${run.id} rejected: ${run.reason}`);
          }
          return 0;
        } finally {
          release();
        }
      }
      case "status": {
        if (positionals[0]) {
          const id = needRun();
          describe(store, id, isEnrolled(home, repo, id), out);
          return 0;
        }
        const ids = store.list();
        if (ids.length === 0) out("no runs yet");
        for (const id of ids) {
          const r = summarizeRun(store.load(id));
          out(`${id}  ${r.state.padEnd(22)} ${r.tasksDone}/${r.tasksTotal} tasks  ${r.request.slice(0, 60)}`);
        }
        return 0;
      }
      case "prompts": {
        if (positionals[0] !== "show" || !positionals[1]) throw new UsageError(`usage: software-factory ${known.usage}`);
        if (values.harness && !(HARNESS_VARIANTS as readonly string[]).includes(values.harness)) throw new UsageError(`unknown harness "${values.harness}"; use ${HARNESS_VARIANTS.join(" or ")}`);
        const config = resolveConfig(resolveOpts, true)?.config;
        const set = loadPromptSet({
          userDir: values["user-dir"] ?? userPromptDir,
          projectDir: values["project-dir"] ?? join(repo, config?.risk.promptDir ?? join(PROJECT_DIR, "prompts")),
          allowReplace: config?.prompts.allowReplace,
        });
        out(showPrompt(set, positionals[1], { harness: values.harness as Harness | undefined, ui: planningUi }));
        return 0;
      }
      case "export": {
        const id = needRun();
        if (!values.out) throw new UsageError(`usage: software-factory ${known.usage}`);
        const m = exportRun(store, id, resolve(env.cwd, values.out), { redaction: redaction(resolveOpts, env), includeSessions: values["include-sessions"] });
        out(`exported ${m.files.length} files to ${resolve(env.cwd, values.out)}; redactions: ${JSON.stringify(m.redactions)}; sessions ${m.sessionsIncluded ? "included" : "not included"}`);
        return 0;
      }
      case "archive-plan": {
        const r = await archivePlan(deps(), needRun());
        if (r.status === "pr_opened") out(`archive pull request opened (${r.risk} risk, ${r.action}): ${r.url}\nThe factory does not merge it; review and merge it yourself.`);
        else if (r.status === "no_remote") out(r.message);
        else if (r.status === "rejected") out(`not opened: rejected by ${r.by}${r.comment ? `: ${r.comment}` : ""}`);
        return r.status === "rejected" ? 1 : 0;
      }
      case "archive": {
        const id = needRun();
        const a = archiveRun(store, id, join(await factoryDir(repo), "archive"), { redaction: redaction(resolveOpts, env), includeSessions: values["include-sessions"] });
        out(`archived to ${a.dir}; sessions ${a.manifest.sessionsIncluded ? "included" : "not included"}`);
        return 0;
      }
      case "report": {
        const load = (id: string): RunData => ({ id, events: readEvents(runFiles(store, id).events) });
        if (values.all || !positionals[0]) {
          const runs = store.list().map(load);
          out(renderAggregate(aggregate(runs)));
          if (values.suggest) out(`\nSuggestions:\n${renderSuggestions(suggest(runs))}`);
          return 0;
        }
        const id = needRun();
        const data = load(id);
        out(runTimeline(data));
        const sessions = sessionStatus(data.events);
        if (sessions.length) out(`\nSessions: ${sessions.map((s) => `${s.ref.harness}/${s.ref.sessionId.slice(0, 8)} ${s.status}`).join(", ")}`);
        return 0;
      }
    }
    return 0;
  } catch (e) {
    if ((command === "watch" || command === "serve" || ((command === "run" || command === "prompts") && e instanceof Error && e.message.includes("--planning-ui"))) &&
        e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS_")) {
      env.stderr.write(`${e.message}\n`);
      return 2;
    }
    if (e instanceof UsageError || e instanceof ConfigError || e instanceof PromptError || e instanceof StartError || e instanceof RunBusyError) {
      env.stderr.write(`${e.message}\n`);
      return e instanceof UsageError ? 2 : 1;
    }
    env.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}

async function serve(repo: string, store: RunStore, port: number, out: (s: string) => void, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const shutdown = new AbortController();
  const stopped = once(shutdown.signal, "abort");
  const stop = () => shutdown.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const server = await startControlPlane({
      store,
      port,
      launch: (runId) => {
        const logFile = join(runFiles(store, runId).dir, "dashboard-resume.log");
        appendFileSync(logFile, `\n${new Date().toISOString()} Resuming run ${JSON.stringify(runId)}\n`, { mode: 0o600 });
        return startBackground(process.execPath, [fileURLToPath(import.meta.url), "resume", "--no-prompt", "--repo", repo, "--", runId], { cwd: repo, logFile });
      },
    });
    try {
      out(server.url);
      out("Dashboard can approve or reject runs waiting for you. Answer plan and ship approvals in the terminal.");
      await stopped;
    } finally {
      await server.close();
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    signal?.removeEventListener("abort", stop);
  }
}

async function repoRoot(dir: string): Promise<string> {
  try {
    return await git(dir, ["rev-parse", "--show-toplevel"]);
  } catch {
    throw new UsageError(`${dir} is not inside a git repository; the factory needs one to isolate each run`);
  }
}

function redaction(opts: ResolveOptions, env: CliEnv) {
  const config: Config | undefined = resolveConfig(opts, true)?.config;
  return { patterns: config?.trace.redactPatterns, envNames: config?.trace.redactEnv, env: env.parentEnv };
}

function describe(store: RunStore, id: string, watched: boolean, out: (s: string) => void): void {
  const r = store.load(id);
  out(`run ${r.id}: ${r.state}${r.reason ? ` (${r.reason})` : ""}`);
  if (r.idea) out(`request: ${r.idea}`);
  if (r.workspace) out(`branch: ${r.workspace.branch} (from ${r.workspace.baseBranch}), worktree ${r.workspace.path}`);
  if (r.approval) out(`plan approved by ${r.approval.approvedBy}`);
  for (const t of r.tasks) out(`  ${t.id}  ${t.status.padEnd(11)} attempts ${t.attempts}`);
  if (r.pullRequestUrl) out(`pull request: ${r.pullRequestUrl}`);
  out(`follow-up rounds: ${r.followUp?.rounds ?? 0} (${watched ? "watched" : "not watched"})`);
  for (const item of r.followUp?.open ?? []) {
    out(`  ${item.suspicious ? "suspicious comment" : "comment left for a person"}: ${item.url}`);
  }
  if (r.state === "done" && r.pullRequestUrl && r.plannerKind === "openspec" && !readEvents(runFiles(store, id).events).some((e) => e.type === "archive.pr")) {
    out(`plan not archived: once the pull request is merged, run \`software-factory archive-plan ${r.id}\``);
  }
  if (r.state === "failed" && budgetStopKind(r, readEvents(runFiles(store, id).events))) {
    out(`a budget stopped this run, not a failure of the work: \`software-factory reopen ${r.id}\` lets it continue with a fresh budget`);
  }
  out(`calls used: ${r.calls}`);
}

function summarize(run: import("./schemas/run.js").Run, out: (s: string) => void): number {
  out(`run ${run.id} is ${run.state}${run.reason ? `: ${run.reason}` : ""}`);
  if (run.state === "awaiting_human") out(`It is waiting for a person. \`approve ${run.id}\` lets it continue; \`reject ${run.id}\` gives up. \`status ${run.id}\` shows where it stands.`);
  return run.state === "failed" ? 1 : 0;
}

// Run as the entry point. `bin` links are symlinks, so compare real paths.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2), {
    cwd: process.cwd(), stdout: process.stdout, stderr: process.stderr, stdin: process.stdin,
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  }).then((code) => {
    process.exitCode = code;
  });
}

