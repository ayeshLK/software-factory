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

import { z } from "zod";
import { runCommand } from "../platform/index.js";
import type { Plan } from "../schemas/plan.js";
import type { Run, Workspace } from "../schemas/run.js";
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

export interface PullRequestComment {
  id: string;
  author: { login: string; bot: boolean };
  body: string;
  createdAt: string;
  url: string;
}

export interface PullRequestThread {
  id: string;
  resolved: boolean;
  comments: PullRequestComment[];
}

type ReadablePullRequestFacts = {
  state: "open" | "merged" | "closed";
  mergeable: "mergeable" | "conflicting" | "unknown";
  viewerLogin?: string;
  threads: PullRequestThread[];
  reviews: PullRequestComment[];
  comments: PullRequestComment[];
};
export type PullRequestFacts = ReadablePullRequestFacts | Extract<PullRequestState, { state: "unreadable" }>;
export type PullRequestPermission = "admin" | "write" | "read" | "none";
export type PullRequestReplyTarget = { kind: "thread"; threadId: string } | { kind: "conversation" };

/** Host operations for opening, reading and commenting on pull requests. */
export interface PullRequestClient {
  create(request: PullRequestRequest): Promise<string>;
  /** Read-only: ask the host whether the pull request at this URL is open, merged or closed. */
  state(url: string, cwd: string): Promise<PullRequestState>;
  facts(url: string, cwd: string): Promise<PullRequestFacts>;
  permission(url: string, login: string, cwd: string): Promise<PullRequestPermission>;
  reply(url: string, target: PullRequestReplyTarget, body: string, cwd: string): Promise<void>;
}

export class PullRequestReadError extends Error {}

export class GhPullRequestClient implements PullRequestClient {
  constructor(private readonly signal?: AbortSignal) {}

  async create(r: PullRequestRequest): Promise<string> {
    const out = await runCommand("gh", ["pr", "create", "--title", r.title, "--body", r.body, "--head", r.head, "--base", r.base], { cwd: r.cwd });
    if (out.code !== 0) throw new Error(`gh pr create failed: ${(out.stderr || out.stdout).trim()}`);
    return out.stdout.trim().split("\n").at(-1) ?? "";
  }

  async state(url: string, cwd: string): Promise<PullRequestState> {
    const out = await runCommand("gh", ["pr", "view", url, "--json", "state", "--jq", ".state"], { cwd, signal: this.signal });
    if (out.code !== 0) return { state: "unreadable", reason: (out.stderr || out.stdout).trim() || `gh exited with ${out.code}` };
    const word = out.stdout.trim().toUpperCase();
    if (word === "OPEN") return { state: "open" };
    if (word === "MERGED") return { state: "merged" };
    if (word === "CLOSED") return { state: "closed" };
    return { state: "unreadable", reason: `unexpected pull request state "${out.stdout.trim()}"` };
  }

  async facts(url: string, cwd: string): Promise<PullRequestFacts> {
    try {
      return await readFacts(url, cwd, this.signal);
    } catch (error) {
      return { state: "unreadable", reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async permission(url: string, login: string, cwd: string): Promise<PullRequestPermission> {
    const { host, owner, repo } = pullRequestLocation(url);
    if (!/^[\w-]+(?:\[bot\])?$/i.test(login)) throw new Error("Invalid GitHub login");
    const endpoint = `repos/${owner}/${repo}/collaborators/${encodeURIComponent(login)}/permission`;
    const out = await ghApi(endpoint, host, cwd, this.signal).catch((error) => {
      throw new PullRequestReadError(error instanceof Error ? error.message : String(error));
    });
    return decode(z.object({ permission: z.enum(["admin", "write", "read", "none"]) }), parseJson(out)).permission;
  }

  async reply(url: string, target: PullRequestReplyTarget, body: string, cwd: string): Promise<void> {
    const { host, owner, repo, number } = pullRequestLocation(url);
    if (target.kind === "conversation") {
      await ghApi(`repos/${owner}/${repo}/issues/${number}/comments`, host, cwd, this.signal, { body });
      return;
    }
    await graphql(host, cwd, this.signal, `mutation($threadId: ID!, $body: String!) {
      addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $threadId, body: $body}) {
        comment { id }
      }
    }`, { threadId: target.threadId, body });
  }
}

function pullRequestLocation(url: string) {
  const location = URL.parse(url);
  const match = location?.pathname.match(/^\/([\w-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\/?$/);
  if (!location || location.protocol !== "https:" || !match) throw new Error("Invalid GitHub pull request URL");
  return { host: location.host, owner: match[1]!, repo: match[2]!, number: Number(match[3]) };
}

async function ghApi(endpoint: string, host: string, cwd: string, signal?: AbortSignal, input?: object): Promise<string> {
  const args = ["api", endpoint, "--hostname", host];
  if (input) args.push("--method", "POST", "--input", "-");
  const out = await runCommand("gh", args, { cwd, signal, input: input && JSON.stringify(input) });
  signal?.throwIfAborted();
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `gh exited with ${out.code}`);
  return out.stdout;
}

function decode<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("Unexpected GitHub API response");
  return parsed.data;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("GitHub API response is not valid JSON");
  }
}

async function graphql(host: string, cwd: string, signal: AbortSignal | undefined, query: string, variables: object): Promise<unknown> {
  const out = await ghApi("graphql", host, cwd, signal, { query, variables });
  const response = decode(z.object({
    data: z.looseObject({}).nullish(),
    errors: z.array(z.object({ message: z.string() })).optional(),
  }), parseJson(out));
  if (response.errors?.length) throw new Error(response.errors.map(({ message }) => message).join("; "));
  if (!response.data) throw new Error("GitHub GraphQL response has no data");
  return response.data;
}

const commentFields = "id author { login __typename } body createdAt url";
const threadCommentFields = `${commentFields} state`;
const pageFields = "pageInfo { hasNextPage endCursor }";
const commentNode = z.object({
  id: z.string(),
  author: z.object({ login: z.string(), __typename: z.string() }).nullable(),
  body: z.string(),
  createdAt: z.string(),
  submittedAt: z.string().nullish(),
  url: z.string(),
});

function page<T>(node: z.ZodType<T>) {
  return z.object({
    nodes: z.array(node),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  });
}

const commentPage = page(commentNode);
const threadCommentPage = page(commentNode.extend({ state: z.string().optional() }));
const threadPage = page(z.object({ id: z.string(), isResolved: z.boolean(), comments: threadCommentPage }));
const prPage = z.object({
  viewer: z.object({ login: z.string() }).optional(),
  repository: z.object({ pullRequest: z.object({
    state: z.enum(["OPEN", "MERGED", "CLOSED"]),
    mergeable: z.enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
    reviewThreads: threadPage.optional(),
    reviews: commentPage.optional(),
    comments: commentPage.optional(),
  }) }),
});

function parseComment({ id, author, body, createdAt, submittedAt, url }: z.infer<typeof commentNode>): PullRequestComment {
  return { id, author: { login: author?.login ?? "", bot: author?.__typename === "Bot" }, body, createdAt: submittedAt ?? createdAt, url };
}

type PageInfo = z.infer<typeof commentPage>["pageInfo"];

function nextCursor({ hasNextPage, endCursor }: PageInfo, seen: Set<string>): string | null {
  if (!hasNextPage) return null;
  if (!endCursor || seen.has(endCursor)) throw new Error("Invalid GitHub pagination cursor");
  seen.add(endCursor);
  return endCursor;
}

function parseThreadComments(page: z.infer<typeof threadCommentPage>): PullRequestComment[] {
  return page.nodes.filter(({ state }) => state !== "PENDING").map(parseComment);
}

async function readThreadComments(host: string, cwd: string, id: string, firstPage: z.infer<typeof threadCommentPage>, signal?: AbortSignal) {
  const schema = z.object({ node: z.object({ comments: threadCommentPage }) });
  const comments = parseThreadComments(firstPage);
  const seen = new Set<string>();
  let cursor = nextCursor(firstPage.pageInfo, seen);
  while (cursor) {
    const data = await graphql(host, cwd, signal, `query($id: ID!, $cursor: String!) {
      node(id: $id) {
        ... on PullRequestReviewThread {
          comments(first: 100, after: $cursor) { ${pageFields} nodes { ${threadCommentFields} } }
        }
      }
    }`, { id, cursor });
    const { node } = decode(schema, data);
    comments.push(...parseThreadComments(node.comments));
    cursor = nextCursor(node.comments.pageInfo, seen);
  }
  return comments;
}

async function readFacts(url: string, cwd: string, signal?: AbortSignal): Promise<ReadablePullRequestFacts> {
  const { host, owner, repo, number } = pullRequestLocation(url);
  const fields = {
    reviewThreads: `nodes { id isResolved comments(first: 20) { ${pageFields} nodes { ${threadCommentFields} } } }`,
    reviews: `nodes { ${commentFields} submittedAt }`,
    comments: `nodes { ${commentFields} }`,
  };
  const connections = ["reviewThreads", "reviews", "comments"] as const;
  const cursors = { reviewThreads: null, reviews: null, comments: null } as Record<typeof connections[number], string | null>;
  const seen = { reviewThreads: new Set<string>(), reviews: new Set<string>(), comments: new Set<string>() };
  const facts: ReadablePullRequestFacts = { state: "open", mergeable: "unknown", threads: [], reviews: [], comments: [] };
  let pending = connections.slice();
  while (pending.length) {
    const definitions = pending.map((key) => `$${key}: String`).join(", ");
    const selections = pending.map((key) => {
      const states = key === "reviews" ? ", states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]" : "";
      return `${key}(first: 50, after: $${key}${states}) { ${pageFields} ${fields[key]} }`;
    }).join("\n");
    const variables = Object.fromEntries(pending.map((key) => [key, cursors[key]]));
    const data = await graphql(host, cwd, signal, `query($owner: String!, $repo: String!, $number: Int!, ${definitions}) {
      viewer { login }
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) { state mergeable ${selections} }
      }
    }`, { owner, repo, number, ...variables });
    const { viewer, repository: { pullRequest } } = decode(prPage, data);
    if (viewer) facts.viewerLogin = viewer.login;
    facts.state = pullRequest.state.toLowerCase() as ReadablePullRequestFacts["state"];
    facts.mergeable = pullRequest.mergeable.toLowerCase() as ReadablePullRequestFacts["mergeable"];
    for (const key of pending) {
      if (key === "reviewThreads") {
        const threads = pullRequest.reviewThreads;
        if (!threads) throw new Error("GitHub response is missing review threads");
        for (const thread of threads.nodes) {
          const comments = await readThreadComments(host, cwd, thread.id, thread.comments, signal);
          if (comments.length > 0) facts.threads.push({ id: thread.id, resolved: thread.isResolved, comments });
        }
        cursors[key] = nextCursor(threads.pageInfo, seen[key]);
      } else {
        const comments = pullRequest[key];
        if (!comments) throw new Error(`GitHub response is missing ${key}`);
        facts[key].push(...comments.nodes.map(parseComment));
        cursors[key] = nextCursor(comments.pageInfo, seen[key]);
      }
    }
    pending = pending.filter((key) => cursors[key] !== null);
  }
  return facts;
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
  testChanges?: { taskId: string; file: string; by: "person" | "judge"; for?: string[]; sameModel?: true; removed: string[]; added: string[] }[];
  conflicts?: NonNullable<Run["conflicts"]>;
}

/** Longer than any run of tildes inside, so no line can close the fence. */
function fenceFor(lines: string[]): string {
  return "~".repeat(Math.max(3, ...lines.flatMap((line) => line.match(/~+/g) ?? []).map((run) => run.length + 1)));
}

/** The lines taken out of and put into accepted tests, fenced so that they can neither render nor mention anyone. */
export function changedTests(changes: NonNullable<ShipSummary["testChanges"]>): string[] {
  const clip = (lines: string[], sign: string) => [
    ...lines.slice(0, 20).map((line) => `${sign} ${line.slice(0, 160)}`),
    ...(lines.length > 20 ? [`${sign} ... ${lines.length - 20} more line(s)`] : []),
  ];
  let room = 20_000;
  let left = 0;
  const shown = ["### Changed tests", "These accepted test lines were changed after a judgement. Read them before merging.", ...changes.flatMap((c) => {
    const body = [...clip(c.removed, "-"), ...clip(c.added, "+")];
    const fence = fenceFor(body);
    const who = c.by === "person" ? "asked for by a person" : `asked for by the judge, passed a blind check${c.sameModel ? " by the same model" : ""}`;
    const about = c.for?.length ? `, about ${c.for.join(", ").replace(/[`@]/g, "").slice(0, 200)}` : "";
    const entry = ["", `Task ${c.taskId}, \`${c.file.replace(/`/g, "")}\` (${who}${about}):`, `${fence}diff`, ...body, fence];
    const size = entry.join("\n").length;
    if (size > room) {
      left++;
      return [];
    }
    room -= size;
    return entry;
  })];
  return [...shown, ...(left ? ["", `${left} more changed file(s) are not shown here. Compare them in the branch's commits before merging.`] : []), ""];
}

const conflictEndings = {
  withdrawn: "the reviewer withdrew the request",
  kept: "the design was kept",
  taken: "this change departs from the design line, and a person accepted it",
  restarted: "the task was started again",
};

/** The reported conflicts with the design, their texts fenced so that they can neither render nor mention anyone. */
function designConflicts(conflicts: NonNullable<ShipSummary["conflicts"]>): string[] {
  const fenced = (text: string) => {
    const body = text.length > 500 ? `${text.slice(0, 500)}...` : text;
    const fence = fenceFor([body]);
    return [`${fence}text`, body, fence];
  };
  return [
    "### Conflicts with the design",
    ...conflicts.flatMap(({ taskId, line, request, ending }) => [
      "",
      `Task ${taskId}${ending ? `: ${conflictEndings[ending]}` : ""}.`,
      "Design line:",
      ...fenced(line),
      "Contested request:",
      ...fenced(request),
    ]),
    "",
  ];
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
    ...(s.testChanges?.length ? changedTests(s.testChanges) : []),
    ...(s.conflicts?.length ? designConflicts(s.conflicts) : []),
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
