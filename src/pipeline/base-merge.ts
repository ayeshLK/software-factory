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

import { runCommand } from "../platform/index.js";
import { changedBetween, isTestFile, snapshot } from "../roles/privilege.js";
import { transition } from "../run/state.js";
import type { Plan } from "../schemas/plan.js";
import { checkPlanImmutable } from "../verify/approval.js";
import { discardUncommitted, git } from "../workspace/git.js";
import { runWorkItem, type WorkItemInput } from "./loop.js";
import { designSection, planContext } from "./prompts.js";

const REVIEW_DIFF_LIMIT = 60_000;
// A separator by itself is also a valid Markdown or reStructuredText underline.
const MARKER_START_OR_END = "^(<{7,}|>{7,}|[|]{7,})([[:space:]]|$)";

async function markerLines(cwd: string, path: string, parent?: string): Promise<string[]> {
  const result = await runCommand("git", [
    "--literal-pathspecs", "grep", "-I", "-h", "-E", ...(parent ? [] : ["--cached"]),
    "-e", MARKER_START_OR_END, ...(parent ? [parent] : []), "--", path,
  ], { cwd });
  if (result.code === 1) return [];
  if (result.code !== 0) throw new Error(`could not check for conflict markers: ${result.stderr.trim()}`);
  return result.stdout.replace(/\n$/, "").split("\n");
}

/** Merge the host's base in the run worktree and checkpoint the approved result before advancing. */
export async function mergeFollowUpBase(input: WorkItemInput, loadPlan: () => Plan): Promise<void> {
  const { store, runId, workspace: ws, signal } = input;
  const cwd = ws.path;
  const run = store.load(runId);
  const wait = (reason: string) => {
    store.save(transition(store.load(runId), "awaiting_human", input.clock?.() ?? new Date(), { reason, resumeTo: "building" }));
  };
  const update = (fields: Partial<NonNullable<NonNullable<typeof run.followUp>["active"]>>, baseCommit?: string) => {
    const latest = store.load(runId);
    const followUp = latest.followUp!;
    store.save({
      ...latest,
      workspace: baseCommit ? { ...ws, baseCommit } : latest.workspace,
      followUp: { ...followUp, active: { ...followUp.active!, ...fields } },
    });
  };

  const mergeHead = async () => {
    const result = await runCommand("git", ["rev-parse", "--verify", "-q", "MERGE_HEAD"], { cwd });
    return result.code === 0 ? result.stdout.trim() : undefined;
  };
  const head = await git(cwd, ["rev-parse", "HEAD"]);
  let pending = run.followUp!.active!.merge;
  if (!pending) {
    if (await git(cwd, ["status", "--porcelain"]) || await mergeHead()) {
      wait("the worktree must be clean before merging the pull request base");
      return;
    }
    await git(cwd, ["fetch", "-q", "origin", `refs/heads/${ws.baseBranch}`], signal);
    const base = await git(cwd, ["rev-parse", "FETCH_HEAD"]);
    pending = { head, base };
    update({ merge: pending });
  }

  const { head: start, base, tree } = pending;
  const finish = async () => update({
    mergeResult: await git(cwd, ["rev-parse", "HEAD"]),
    mergeRetries: Math.max(0, (store.load(runId).followUp?.active?.attempts ?? 0) - 1),
    attempts: 0, merge: undefined, stage: "triage",
  }, base);
  if (head !== start) {
    // Recover a stop between committing the verified tree and updating the run.
    if (tree && await git(cwd, ["show", "-s", "--format=%P %T", "HEAD"]) === `${start} ${base} ${tree}`) await finish();
    else wait("the follow-up branch changed during the base merge");
    return;
  }

  let attemptingMerge = false;
  const abort = async () => {
    if (attemptingMerge && await git(cwd, ["rev-parse", "HEAD"]) !== start) {
      // A commit made by an agent has already cleared MERGE_HEAD.
      await git(cwd, ["reset", "--hard", "-q", start]);
    } else if (await mergeHead() === base) {
      await git(cwd, ["merge", "--abort"]);
    } else if (!attemptingMerge) return;
    await discardUncommitted(ws);
    attemptingMerge = false;
  };
  await abort();
  if (await git(cwd, ["status", "--porcelain"]) || await mergeHead()) {
    wait("the worktree must be clean before merging the pull request base");
    return;
  }
  if (!checkPlanImmutable(run, cwd).ok) {
    wait("the approved plan changed before merging the base");
    return;
  }
  if (await git(cwd, ["merge-base", "HEAD", base]) === base) {
    await finish();
    return;
  }

  const plan = loadPlan();
  const context = planContext(plan);
  const rules = input.rules ?? { planDir: "openspec" };
  const planDir = rules.planDir.replace(/\/+$/, "");
  const mergeSnapshot = async () => {
    const files = await snapshot(cwd);
    const stages = new Map<string, string>();
    for (const entry of (await git(cwd, ["ls-files", "--stage", "-z"])).split("\0").filter(Boolean)) {
      const tab = entry.indexOf("\t");
      const path = entry.slice(tab + 1);
      stages.set(path, (stages.get(path) ?? "") + entry.slice(0, tab));
    }
    for (const [path, stage] of stages) files.set(path, `${files.get(path) ?? ""}:${stage}`);
    files.set("", `${await git(cwd, ["rev-parse", "HEAD"])}:${await mergeHead() ?? ""}`);
    return files;
  };

  await runWorkItem(input, {
    id: "follow-up-merge",
    plan,
    testsFirst: false,
    claimsRequired: false,
    skipCoder: true,
    prompts: {
      verify: () => "",
      code: () => "",
      supersede: () => "",
      review: (diff) => `PHASE: REVIEW\n${context}${designSection(plan)}\n\nReview the pending merge of base commit ${base}. Compare the conflict resolutions with both parents.\n${diff}`,
    },
    merge: {
      snapshot: mergeSnapshot,
      abort,
      reviewDiff: async () => {
        const conflicts = store.load(runId).followUp?.active?.conflictFiles ?? [];
        const stagedDiff = async (parent: string, paths: string[]) => {
          const result = await runCommand("git", [
            "--literal-pathspecs", "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary",
            parent, "--", ...paths,
          ], { cwd });
          if (result.code !== 0) throw new Error(`could not read the pending merge diff: ${result.stderr.trim()}`);
          return result.stdout;
        };
        let resolutions = "";
        if (conflicts.length) {
          resolutions = `CONFLICTED PATHS: ${JSON.stringify(conflicts)}\n` +
            `RESOLUTIONS AGAINST THE RUN BRANCH (${start}):\n${await stagedDiff(start, conflicts)}\n` +
            `RESOLUTIONS AGAINST THE BASE (${base}):\n${await stagedDiff(base, conflicts)}\n`;
          if (resolutions.length > REVIEW_DIFF_LIMIT) return undefined;
        }
        const summary = "\nFULL MERGE DIFF AGAINST THE RUN BRANCH:\n" + await stagedDiff(start, []);
        const remaining = REVIEW_DIFF_LIMIT - resolutions.length;
        return resolutions + (summary.length > remaining
          ? summary.slice(0, remaining) + "\n... (full merge diff truncated)"
          : summary);
      },
      resolve: async (step, feedback) => {
        signal?.throwIfAborted();
        attemptingMerge = true;
        const merged = await runCommand("git", ["-c", "rerere.enabled=false", "merge", "--no-commit", "--no-ff", "--no-autostash", base], { cwd, signal });
        signal?.throwIfAborted();
        if (await mergeHead() !== base) throw new Error(`could not start base merge: ${merged.stderr.trim()}`);

        const conflicts = (await git(cwd, ["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);
        if (merged.code !== 0 && !conflicts.length) throw new Error(`could not merge the base: ${merged.stderr.trim()}`);
        if (conflicts.some((path) => path === planDir || path.startsWith(`${planDir}/`)) || !checkPlanImmutable(run, cwd).ok) {
          return { blocked: true, reason: "merging the base conflicts with or changes the approved plan" };
        }
        update({ conflictFiles: conflicts, merge: { head: start, base } });
        const testFiles = conflicts.filter((path) => isTestFile(path, rules));
        const sourceFiles = conflicts.filter((path) => !isTestFile(path, rules));

        for (const [role, paths] of [["tester", testFiles], ["coder", sourceFiles]] as const) {
          if (!paths.length) continue;
          const before = await mergeSnapshot();
          const prompt = `PHASE: MERGE RESOLVE\n${context}\n\nResolve only these conflicted files: ${JSON.stringify(paths)}. Preserve behavior and test coverage from both parents. If a resolution keeps an unchanged file, stage that file to confirm your choice. The factory commits the merge. Do not commit or change any other files.${feedback ? `\n\nLAST ATTEMPT:\n${feedback}` : ""}`;
          const result = await step(role, prompt);
          signal?.throwIfAborted();
          if (await git(cwd, ["rev-parse", "HEAD"]) !== start || await mergeHead() !== base) {
            return { reason: `${role} changed the merge state; only the factory may commit the merge` };
          }
          const changed = new Set(changedBetween(before, await mergeSnapshot()));
          const unexpected = [...changed].filter((path) => !paths.includes(path));
          if (unexpected.length) return { reason: `${role} changed paths outside its assigned conflicts: ${unexpected.join(", ")}` };
          if (!result.ok) return { reason: `${role} failed to resolve merge conflicts` };
          const unresolved = paths.filter((path) => !changed.has(path));
          if (unresolved.length) return { reason: `conflicts were left unresolved: ${unresolved.join(", ")}` };
        }

        await git(cwd, ["add", "-A"]);
        for (const path of conflicts) {
          const staged = await markerLines(cwd, path);
          if (!staged.length) continue;
          const inherited = new Set([...await markerLines(cwd, path, start), ...await markerLines(cwd, path, base)]);
          if (staged.some((line) => !inherited.has(line))) return { reason: "conflict markers remain in the resolution" };
        }
      },
    },
    onSuccess: async ({ concerns }) => {
      const tree = await git(cwd, ["write-tree"]);
      update({ merge: { head: start, base, tree }, reviewConcerns: concerns });
      await git(cwd, ["commit", "-q", "-m", `Merge base branch ${ws.baseBranch}`]);
      attemptingMerge = false;
      await finish();
      return git(cwd, ["rev-parse", "HEAD"]);
    },
  });
}
