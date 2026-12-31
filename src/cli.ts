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
import { appendFileSync, realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CliChannel, NoPromptChannel, type ApprovalChannel } from "./approval/channel.js";
import { InitError, runInit } from "./config/init.js";
import { ConfigError, factoryHome, PROJECT_DIR, resolveConfig, type ResolveOptions } from "./config/load.js";
import { startControlPlane } from "./control-plane/server.js";
import { defaultAdapters, type AdapterSet } from "./harness/preflight.js";
import { approveAndContinue, rejectFollowUpRound, rejectRun, resumeRun, startRun, StartError, type DriveDeps } from "./orchestrator/drive.js";
import { openTerminalChat } from "./planning/terminal-chat.js";
import { startBackground } from "./platform/index.js";
import { HARNESS_VARIANTS } from "./prompts/core.js";
import { loadPromptSet, PromptError, type Harness } from "./prompts/load.js";
import { showPrompt } from "./prompts/show.js";
import { showCoderReport, showRunState, showSavedWork } from "./run/coder-report.js";
import { acquireRunLock, RunBusyError } from "./run/lock.js";
import { reopenRun, budgetStopKind } from "./run/reopen.js";
import { RunStore } from "./run/store.js";
import { colorEnabled, createStyle } from "./terminal/style.js";
import type { Config } from "./schemas/config.js";
import { planNotArchived, readEvents, summarizeRun } from "./trace/events.js";
import { EventLog } from "./trace/log.js";
import { archiveRun, exportRun, sessionStatus } from "./trace/export.js";
import { runFiles } from "./trace/paths.js";
import { aggregate, renderAggregate, runTimeline, type RunData } from "./trace/report.js";
import { renderSuggestions, suggest } from "./trace/suggest.js";
import { FACTORY_VERSION } from "./version.js";
import { factoryDir, git } from "./workspace/git.js";
import { archivePlan } from "./orchestrator/archive-plan.js";
import { finishRun, FinishRefusedError, inspectFinish, type FinishDeps, type FinishPreview } from "./orchestrator/finish.js";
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
  { name: "init", usage: "init [--user] [--harness claude|codex|both] [--no-probe]", summary: "Write a starter .software-factory/config.json, or with --user ~/.software-factory/config.json, fitted to the installed harnesses and checked with a small call each (never overwrites).", example: "init" },
  { name: "run", usage: "run \"<request>\" [--interactive|--headless] [--planning-ui chat|native] [--planner openspec|builtin] [--base <branch>] [--probe]", summary: "Plan, build, verify, review and open a pull request for a request.", example: "run \"add a slugify helper\"" },
  { name: "resume", usage: "resume <run> [--no-prompt]", summary: "Continue an interrupted run. Use --no-prompt for headless planning and to leave plan and ship approvals pending.", example: "resume <run>" },
  { name: "watch", usage: "watch [--once]", summary: "Check enrolled pull requests across repositories for follow-up work.", example: "watch --once" },
  { name: "status", usage: "status [<run>]", summary: "Show one run, or list all runs.", example: "status" },
  { name: "approve", usage: "approve <run> [--fault code|test|both] [--note <text>] [--keep-design | --take-review]", summary: "Let a run that stopped for a person continue (retries are renewed). --fault answers who is at fault, and --keep-design or --take-review settles a conflict with the design; each keeps the task's work.", example: "approve <run>" },
  { name: "reopen", usage: "reopen <run>", summary: "Let a run that a call or time budget stopped continue, with a fresh budget (then approve it).", example: "reopen <run>" },
  { name: "reject", usage: "reject <run> [--reason <text>]", summary: "Give up on a run that stopped for a person. The branch and trace stay.", example: "reject <run> --reason \"not needed\"" },
  { name: "finish", usage: "finish <run> [--yes] [--discard]", summary: "Remove a done or failed run's worktrees and local branches, after you confirm. Its history and commits are kept. --discard also deletes uncommitted changes.", example: "finish <run>" },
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

/** What the CLI needs from outside. Tests replace these; the real entry point uses the defaults. */
export interface CliEnv {
  cwd: string;
  stdout: { write(s: string): unknown; isTTY?: boolean; columns?: number };
  stderr: { write(s: string): unknown; isTTY?: boolean };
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
      const finishDeps: FinishDeps = { repo, home: factoryHome(env.parentEnv ?? process.env), store, prClient: env.prClient ?? new GhPullRequestClient() };
      await serve(finishDeps, Number(port), out, env.signal);
      return 0;
    }
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        repo: { type: "string" }, config: { type: "string" }, interactive: { type: "boolean" }, headless: { type: "boolean" }, planner: { type: "string" }, base: { type: "string" },
        "planning-ui": { type: "string" },
        probe: { type: "boolean" },
        fault: { type: "string" },
        ...(command === "approve" ? { "keep-design": { type: "boolean" } as const, "take-review": { type: "boolean" } as const } : {}),
        note: { type: "string" }, "no-probe": { type: "boolean" }, reason: { type: "string" }, out: { type: "string" }, "include-sessions": { type: "boolean" }, all: { type: "boolean" },
        ...(command === "report" ? { suggest: { type: "boolean" } as const } : {}),
        ...(command === "resume" ? { "no-prompt": { type: "boolean" } as const } : {}),
        ...(command === "finish" ? { yes: { type: "boolean" } as const, discard: { type: "boolean" } as const } : {}),
        harness: { type: "string" }, "project-dir": { type: "string" }, "user-dir": { type: "string" }, user: { type: "boolean" },
      },
    });
    if (values.suggest && positionals.length) throw new UsageError("--suggest covers all runs. Omit the run id.");
    const uiFlag = values["planning-ui"];
    const planningUi = uiFlag === "chat" || uiFlag === "native" ? uiFlag : undefined;
    if ((command === "run" || command === "prompts") && uiFlag !== undefined && planningUi === undefined) {
      throw new UsageError("--planning-ui must be chat or native");
    }
    if (command === "init") {
      const parent = env.parentEnv ?? process.env;
      // The user file belongs to no repository, so only the project starter looks for one.
      const initRepo = values.user ? undefined : await repoRoot(resolve(env.cwd, values.repo ?? "."));
      try {
        await runInit({
          user: values.user ?? false, harness: values.harness, noProbe: values["no-probe"] ?? false, repo: initRepo,
          configFile: values.config ? resolve(initRepo ?? env.cwd, values.config) : undefined,
          cwd: env.cwd, env: parent, adapters: env.adapters ?? defaultAdapters(), terminal: env.terminal ?? false, stdin: env.stdin,
          write: (text) => env.stdout.write(text), out,
        });
      } catch (e) {
        if (e instanceof InitError) throw new UsageError(e.message);
        throw e;
      }
      return 0;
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
        prClient: env.prClient ?? new GhPullRequestClient(), out, terminal: env.terminal, userPromptDir, verifyTimeoutMs: env.verifyTimeoutMs, env: penv,
        openPlanningChat: () => openTerminalChat(env.stdin, env.stdout, { style: createStyle(colorEnabled(env.stdout, penv)) }),
      };
    };

    switch (command) {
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
        return summarize(run, store, out);
      }
      case "resume": {
        const runDeps = deps();
        if (values["no-prompt"]) {
          runDeps.channel = new NoPromptChannel();
          runDeps.terminal = false;
        }
        // Without a prompt nobody is reading: the dashboard saves this output to a log.
        return summarize(await resumeRun(runDeps, needRun()), store, out, values["no-prompt"] === true);
      }
      case "approve": {
        const { fault, note } = values;
        if (fault !== undefined && fault !== "code" && fault !== "test" && fault !== "both") throw new UsageError("--fault must be code, test or both");
        const keep = values["keep-design"] === true;
        const take = values["take-review"] === true;
        if ([fault !== undefined, keep, take].filter(Boolean).length > 1) throw new UsageError("use only one of --keep-design, --take-review and --fault");
        if (note !== undefined && fault === undefined) throw new UsageError("--note goes with --fault");
        const answer = fault ? { fault: fault as "code" | "test" | "both", ...(note ? { note } : {}) }
          : keep || take ? { conflict: keep ? "keep-design" as const : "take-review" as const }
          : undefined;
        return summarize(await approveAndContinue(deps(), needRun(), { by: userInfo().username, via: "cli" }, answer), store, out);
      }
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
      case "finish": {
        const id = needRun();
        // No configuration is read: finishing needs only the repository, the run store and the code host.
        const finishDeps: FinishDeps = { repo, home, store, prClient: env.prClient ?? new GhPullRequestClient() };
        const discard = values.discard === true;
        const preview = await inspectFinish(finishDeps, id, { discard });
        if (preview.alreadyFinished) {
          out(`run ${id} is already finished; there is nothing left to remove`);
          return 0;
        }
        showPreview(id, preview, out);
        if (!values.yes) {
          if (!env.terminal) {
            env.stderr.write("nothing was changed: there is no terminal to confirm on. Pass --yes to finish without being asked.\n");
            return 1;
          }
          if (!(await confirm(env, `Finish run ${id}? It cannot be continued afterwards. [y/N] `))) {
            out("nothing was changed");
            return 0;
          }
        }
        const { run, alreadyFinished } = await finishRun(finishDeps, id, { by: userInfo().username, via: "cli", discard });
        out(alreadyFinished ? `run ${run.id} is already finished; there is nothing left to remove` : `run ${run.id} is finished; about ${formatBytes(run.finished?.freedBytes ?? 0)} freed`);
        return 0;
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
          const finished = store.load(id).finished?.completedAt ? "finished  " : "";
          out(`${id}  ${r.state.padEnd(22)} ${r.tasksDone}/${r.tasksTotal} tasks  ${finished}${r.title ?? r.request.slice(0, 60)}`);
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
        out(showPrompt(set, positionals[1], { harness: values.harness as Harness | undefined, ui: planningUi, stepLimitMs: config?.budgets.maxStepMs }));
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
        if (r.status === "pr_opened") out(`archive pull request opened (${r.risk} risk): ${r.url}\nThe factory does not merge it; review and merge it yourself.`);
        else if (r.status === "no_remote") out(r.message);
        return 0;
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
    if (e instanceof UsageError || e instanceof ConfigError || e instanceof PromptError || e instanceof StartError || e instanceof RunBusyError || e instanceof FinishRefusedError) {
      env.stderr.write(`${e.message}\n`);
      return e instanceof UsageError ? 2 : 1;
    }
    env.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}

async function serve(finishDeps: FinishDeps, port: number, out: (s: string) => void, signal?: AbortSignal): Promise<void> {
  const { repo, store } = finishDeps;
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
      finish: (runId, name) => finishRun(finishDeps, runId, { by: name, via: "dashboard" }),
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
  showCoderReport(store, r, out);
  showSavedWork(r, out);
  if (r.title) out(`title: ${r.title}`);
  if (r.idea) out(`request: ${r.idea}`);
  if (r.workspace) out(`branch: ${r.workspace.branch} (from ${r.workspace.baseBranch}), worktree ${r.workspace.path}`);
  if (r.approval) out(`plan approved by ${r.approval.approvedBy}`);
  for (const t of r.tasks) out(`  ${t.id}  ${t.status.padEnd(11)} attempts ${t.attempts}`);
  if (r.pullRequestUrl) out(`pull request: ${r.pullRequestUrl}`);
  out(`follow-up rounds: ${r.followUp?.rounds ?? 0} (${watched ? "watched" : "not watched"})`);
  for (const item of r.followUp?.open ?? []) {
    out(`  ${item.suspicious ? "suspicious comment" : "comment left for a person"}: ${item.url}`);
  }
  if (planNotArchived(r, readEvents(runFiles(store, id).events))) {
    out(`plan not archived: once the pull request is merged, run \`software-factory archive-plan ${r.id}\``);
  }
  if (r.finished?.completedAt) {
    out(`finished by ${r.finished.by} (${r.finished.via}) at ${r.finished.at}; about ${formatBytes(r.finished.freedBytes)} freed`);
    for (const b of r.finished.branches) out(`  ${b.name} is saved at ${b.ref}`);
  }
  if (!r.finished && r.state === "failed" && budgetStopKind(r, readEvents(runFiles(store, id).events))) {
    out(`a budget stopped this run, not a failure of the work: \`software-factory reopen ${r.id}\` lets it continue with a fresh budget`);
  }
  out(`calls used: ${r.calls}`);
}

function showPreview(id: string, preview: FinishPreview, out: (s: string) => void): void {
  const saved = preview.snapshots.length > 0 || preview.testsDir !== undefined;
  if (preview.worktrees.length === 0 && preview.branches.length === 0 && !saved) out(`run ${id} has no worktree or branch left to remove`);
  else out(`finishing run ${id} removes (about ${formatBytes(preview.freedBytes)}):`);
  for (const w of preview.worktrees) out(`  worktree ${w.path}${w.dirty ? " (its uncommitted changes and untracked files will be deleted)" : ""}`);
  for (const branch of preview.branches) out(`  branch ${branch}`);
  for (const file of preview.snapshots) out(`  snapshot ${file}`);
  if (preview.testsDir) out(`  tester's folder ${preview.testsDir} (accepted tests that were not saved)`);
  if (preview.planNotArchived) out(`plan not archived: \`software-factory archive-plan ${id}\` archives it, before or after finishing`);
}

async function confirm(env: CliEnv, question: string): Promise<boolean> {
  const rl = createInterface({ input: env.stdin, terminal: false });
  try {
    env.stdout.write(question);
    // A closed input gives no line, which is never a yes.
    const next = await rl[Symbol.asyncIterator]().next();
    const answer = next.done ? "" : next.value.trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} kB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

function summarize(run: import("./schemas/run.js").Run, store: RunStore, out: (s: string) => void, saved = false): number {
  showRunState(store, run, out, "", saved);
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

