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
import type { Plan } from "../schemas/plan.js";
import type { Workspace } from "../schemas/run.js";
import { git } from "./git.js";

export interface PullRequestRequest {
  cwd: string;
  title: string;
  body: string;
  head: string;
  base: string;
}

/** Where a pull request stands. `unreadable` is any failure to find out, such as a missing or signed-out `gh`. */
export type PullRequestState = { state: "open" | "merged" | "closed" } | { state: "unreadable"; reason: string };

/**
 * Opens a pull request and reads its state. The default implementation uses the GitHub CLI; tests and other hosts
 * supply their own. It has no way to merge, by design.
 */
export interface PullRequestClient {
  create(request: PullRequestRequest): Promise<string>;
  /** Read-only: ask the host whether the pull request at this URL is open, merged or closed. */
  state(url: string, cwd: string): Promise<PullRequestState>;
}

export class GhPullRequestClient implements PullRequestClient {
  async create(r: PullRequestRequest): Promise<string> {
    const out = await runCommand("gh", ["pr", "create", "--title", r.title, "--body", r.body, "--head", r.head, "--base", r.base], { cwd: r.cwd });
    if (out.code !== 0) throw new Error(`gh pr create failed: ${(out.stderr || out.stdout).trim()}`);
    return out.stdout.trim().split("\n").at(-1) ?? "";
  }

  async state(url: string, cwd: string): Promise<PullRequestState> {
    const out = await runCommand("gh", ["pr", "view", url, "--json", "state", "--jq", ".state"], { cwd });
    if (out.code !== 0) return { state: "unreadable", reason: (out.stderr || out.stdout).trim() || `gh exited with ${out.code}` };
    const word = out.stdout.trim().toUpperCase();
    if (word === "OPEN") return { state: "open" };
    if (word === "MERGED") return { state: "merged" };
    if (word === "CLOSED") return { state: "closed" };
    return { state: "unreadable", reason: `unexpected pull request state "${out.stdout.trim()}"` };
  }
}

export interface VerificationResult {
  name: string;
  ok: boolean;
}

export interface ShipSummary {
  plan: Plan;
  /** The publisher's validated text, or the fallback. Absent only for callers that never drafted one. */
  text?: { title: string; description: string; note?: string };
  tasks: { id: string; description: string; status: string }[];
  verification: VerificationResult[];
  effectiveRisk: string;
  riskReasons?: string[];
}

export function buildPullRequestBody(s: ShipSummary): string {
  const scenarios = s.plan.requirements.reduce((n, r) => n + r.scenarios.length, 0);
  // The publisher's words come first; every fact below them (tasks, verification, risk) is written by the factory.
  const lead = s.text?.description ? [s.text.description, "", "---", ""] : [];
  const note = s.text?.note ? [`_${s.text.note}_`, ""] : [];
  return [
    ...lead,
    ...note,
    `## ${s.plan.name}`,
    "",
    s.plan.purpose,
    "",
    `**Effective risk:** ${s.effectiveRisk} (planner declared ${s.plan.risk})`,
    ...(s.riskReasons ?? []).map((reason) => `- ${reason}`),
    "",
    `### Plan`,
    `${s.plan.requirements.length} requirement(s), ${scenarios} scenario(s).`,
    "",
    ...s.tasks.map((t) => `- [${t.status === "done" ? "x" : " "}] ${t.id}: ${t.description}`),
    "",
    "### Verification",
    ...s.verification.map((v) => `- ${v.ok ? "PASS" : "FAIL"} ${v.name}`),
    "",
    ...(s.plan.assumptions.length ? ["### Assumptions", ...s.plan.assumptions.map((a) => `- ${a}`), ""] : []),
    "_Opened by software-factory._",
  ].join("\n");
}

export type ShipResult =
  | { status: "pr_opened"; url: string }
  | { status: "no_remote"; message: string };

/**
 * Push the run branch and open a pull request. With no remote the branch is left in place and nothing is pushed.
 * Never merges.
 */
export async function ship(ws: Workspace, summary: ShipSummary, client: PullRequestClient, remote = "origin"): Promise<ShipResult> {
  return openPullRequest(ws, { title: summary.text?.title ?? `chore: ${summary.plan.name}`, body: buildPullRequestBody(summary) }, client, remote);
}

/** Push the workspace's branch and open a pull request with this title and body, against the workspace's base branch. */
export async function openPullRequest(ws: Workspace, content: { title: string; body: string }, client: PullRequestClient, remote = "origin"): Promise<ShipResult> {
  const remotes = (await git(ws.path, ["remote"])).split("\n").filter(Boolean);
  if (!remotes.includes(remote)) {
    return { status: "no_remote", message: `no remote "${remote}"; branch ${ws.branch} is left in ${ws.path}, no pull request opened` };
  }
  await git(ws.path, ["push", "-u", remote, ws.branch]);
  const url = await client.create({ cwd: ws.path, title: content.title, body: content.body, head: ws.branch, base: ws.baseBranch });
  return { status: "pr_opened", url };
}
