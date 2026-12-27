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

// The host access that follow-up needs (task 1.2), tested against a stub `gh`.
//
// The API these tests fix, on `PullRequestClient`:
//   facts(url, cwd) -> { state: "open" | "merged" | "closed", mergeable: "mergeable" | "conflicting" | "unknown",
//                        threads: { id, resolved, comments: Comment[] }[], reviews: Comment[], comments: Comment[] }
//                    | { state: "unreadable", reason }
//     Comment = { id, author: { login, bot }, body, createdAt, url }; `id` is the GraphQL node id.
//   permission(url, login, cwd) -> "admin" | "write" | "read" | "none"; rejects when gh fails.
//   reply(url, { kind: "thread", threadId } | { kind: "conversation" }, body, cwd) -> void; rejects when gh fails.
//
// The stub speaks `gh api graphql` with GitHub's own field names (reviewThreads, reviews, comments, pageInfo), paged
// by cursor variables (not `--paginate`), `gh pr view --json`, and REST `.../collaborators/<login>/permission`.

import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GhPullRequestClient } from "../src/workspace/ship.js";

const URL = "https://github.com/octo/repo/pull/7";

interface Comment {
  id: string;
  author: { login: string; bot: boolean };
  body: string;
  createdAt: string;
  url: string;
}

interface Facts {
  state: string;
  reason?: string;
  mergeable: string;
  threads: { id: string; resolved: boolean; comments: Comment[] }[];
  reviews: Comment[];
  comments: Comment[];
}

interface StubConfig {
  state?: string;
  mergeable?: string;
  /** Pages of each connection, in order. */
  threads?: unknown[][];
  reviews?: unknown[][];
  comments?: unknown[][];
  permissions?: Record<string, string>;
  /** Every call fails with this on stderr. */
  fail?: string;
  /** Calls that pass a next-page cursor fail. */
  failNextPage?: boolean;
  /** Every call prints this and exits 0. */
  garbage?: string;
}

interface Call {
  args: string[];
  /** Standard input and the contents of any file handed to gh. */
  input: string;
}

/** Runs as `gh`: logs the call and answers from config.json next to it. */
const STUB = `
const fs = require("fs");
const path = require("path");
const dir = __dirname;
const config = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
const args = process.argv.slice(2);
let input = "";
try { input = fs.readFileSync(0, "utf8"); } catch {}
args.forEach((a, i) => {
  const flag = args[i - 1];
  const file = flag === "--body-file" || flag === "--input" ? a : (flag === "-F" || flag === "--field") && /^[^=]+=@/.test(a) ? a.slice(a.indexOf("@") + 1) : undefined;
  if (file && file !== "-") { try { input += fs.readFileSync(file, "utf8"); } catch {} }
});
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify({ args, input }) + "\\n");
const all = args.join("\\n") + "\\n" + input;
if (config.fail) { process.stderr.write(config.fail); process.exit(1); }
if (config.garbage) { process.stdout.write(config.garbage); process.exit(0); }
if (config.failNextPage && /CURSOR_/.test(all)) { process.stderr.write("HTTP 502: bad gateway"); process.exit(1); }

function connection(name) {
  const pages = config[name] || [[]];
  let index = 0;
  for (let i = 1; i < pages.length; i++) if (new RegExp("CURSOR_" + name + "_" + i + "(?![0-9])").test(all)) index = i;
  if (all.includes("END_" + name)) return { pageInfo: { hasNextPage: false, endCursor: "END_" + name }, nodes: [] };
  const more = index < pages.length - 1;
  return { pageInfo: { hasNextPage: more, endCursor: more ? "CURSOR_" + name + "_" + (index + 1) : "END_" + name }, nodes: pages[index] };
}

function print(value) {
  const jqAt = args.findIndex((a) => a === "--jq" || a === "-q");
  if (jqAt >= 0) {
    for (const key of args[jqAt + 1].split(".").filter(Boolean)) value = value == null ? value : value[key];
  }
  process.stdout.write(typeof value === "string" ? value + "\\n" : JSON.stringify(value) + "\\n");
}

const state = config.state || "OPEN";
const mergeable = config.mergeable || "MERGEABLE";
const permission = args.join(" ").match(/collaborators\\/([^\\/\\s]+)\\/permission/);
if (permission) {
  const login = decodeURIComponent(permission[1]);
  const level = (config.permissions || {})[login];
  if (!level) { process.stderr.write("HTTP 404: Not Found"); process.exit(1); }
  print({ permission: level, user: { login } });
} else if (args[0] === "pr" && args[1] === "view") {
  print({ state, mergeable, number: 7, url: ${JSON.stringify(URL)}, id: "PR_node7" });
} else if (args[0] === "api" && args[1] === "graphql" && !/mutation/.test(all)) {
  const pr = { id: "PR_node7", number: 7, url: ${JSON.stringify(URL)}, state, mergeable,
    reviewThreads: connection("threads"), reviews: connection("reviews"), comments: connection("comments") };
  print({ data: { viewer: { login: "me" }, repository: { pullRequest: pr }, resource: pr } });
} else {
  print({ data: {}, id: 1 });
}
`;

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
});

/** Put a stub `gh` first on PATH and return the calls it receives. */
function stubGh(config: StubConfig): { cwd: string; calls: () => Call[] } {
  const dir = mkdtempSync(join(tmpdir(), "stubgh-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
  writeFileSync(join(dir, "gh"), `#!${process.execPath}\n${STUB}`);
  chmodSync(join(dir, "gh"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before}`;
  restores.push(() => {
    process.env.PATH = before;
  });
  const log = join(dir, "calls.log");
  return {
    cwd: dir,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Call) : []),
  };
}

async function facts(cwd: string): Promise<Facts> {
  return (await new GhPullRequestClient().facts(URL, cwd)) as unknown as Facts;
}

const at = "2026-01-01T00:00:00Z";
const human = (login: string) => ({ __typename: "User", login });
const node = (id: string, author: unknown, body = `body of ${id}`) => ({ id, databaseId: 1, author, body, createdAt: at, submittedAt: at, updatedAt: at, url: `${URL}#${id}`, state: "COMMENTED" });
const thread = (id: string, isResolved: boolean, ...comments: unknown[]) => ({
  id, isResolved, isOutdated: false, path: "src/a.ts", line: 3,
  comments: { pageInfo: { hasNextPage: false, endCursor: "END_nested" }, nodes: comments },
});

describe("reading follow-up facts", () => {
  // scenario: whose-comments-a-round-considers/everyone-when-configured
  it("returns review threads, review summaries and conversation comments from any author", async () => {
    const gh = stubGh({
      threads: [[thread("PRRT_1", false, node("RC_1", human("stranger"), "please rename"), node("RC_2", human("owner")))]],
      reviews: [[node("REV_1", human("reviewer"), "looks close")]],
      comments: [[node("IC_1", human("passerby"), "what about docs?")]],
    });
    const f = await facts(gh.cwd);
    expect(f.state).toBe("open");
    expect(f.mergeable).toBe("mergeable");
    expect(f.threads).toHaveLength(1);
    expect(f.threads[0]).toMatchObject({ id: "PRRT_1", resolved: false });
    expect(f.threads[0]!.comments.map((c) => c.id)).toEqual(["RC_1", "RC_2"]);
    expect(f.threads[0]!.comments[0]).toMatchObject({ author: { login: "stranger", bot: false }, body: "please rename", createdAt: at, url: `${URL}#RC_1` });
    expect(f.reviews).toMatchObject([{ id: "REV_1", author: { login: "reviewer", bot: false }, body: "looks close", createdAt: at, url: `${URL}#REV_1` }]);
    expect(f.comments).toMatchObject([{ id: "IC_1", author: { login: "passerby", bot: false }, body: "what about docs?", createdAt: at, url: `${URL}#IC_1` }]);
  });

  // scenario: whose-comments-a-round-considers/everyone-when-configured
  it("reads every page of threads, reviews and comments, each item once", async () => {
    const who = human("someone");
    const gh = stubGh({
      threads: [[thread("PRRT_1", false, node("RC_1", who))], [thread("PRRT_2", false, node("RC_2", who))], [thread("PRRT_3", false, node("RC_3", who))]],
      reviews: [[node("REV_1", who)], [node("REV_2", who)]],
      comments: [[node("IC_1", who)], [node("IC_2", who)]],
    });
    const f = await facts(gh.cwd);
    expect(f.threads.map((t) => t.id)).toEqual(["PRRT_1", "PRRT_2", "PRRT_3"]);
    expect(f.reviews.map((r) => r.id)).toEqual(["REV_1", "REV_2"]);
    expect(f.comments.map((c) => c.id)).toEqual(["IC_1", "IC_2"]);
  });

  // scenario: whose-comments-a-round-considers/trusted-by-default
  it("marks GitHub App bots, and does not take a person with a bot-like name for one", async () => {
    const gh = stubGh({
      comments: [[node("IC_1", { __typename: "Bot", login: "review-app" }), node("IC_2", human("robot-bot")), node("IC_3", null)]],
    });
    const f = await facts(gh.cwd);
    expect(f.comments.map((c) => c.author.bot)).toEqual([true, false, false]);
    expect(f.comments[0]!.author.login).toContain("review-app");
    expect(f.comments[1]!.author.login).toBe("robot-bot");
  });

  // scenario: whose-comments-a-round-considers/everyone-when-configured
  it("says which threads are resolved, so they can be left out", async () => {
    const gh = stubGh({ threads: [[thread("PRRT_1", true, node("RC_1", human("a"))), thread("PRRT_2", false, node("RC_2", human("a")))]] });
    const f = await facts(gh.cwd);
    expect(f.threads.map((t) => [t.id, t.resolved])).toEqual([["PRRT_1", true], ["PRRT_2", false]]);
  });

  // scenario: checking-a-pull-request-uses-no-agent/mergeability-not-known-yet
  it.each([["UNKNOWN", "unknown"], ["CONFLICTING", "conflicting"], ["MERGEABLE", "mergeable"]])("reads mergeability %s as %s", async (word, expected) => {
    const gh = stubGh({ mergeable: word });
    expect((await facts(gh.cwd)).mergeable).toBe(expected);
  });

  // scenario: finished-pull-requests-leave-the-list/pull-request-merged
  it.each([["MERGED", "merged"], ["CLOSED", "closed"]])("reads a %s pull request as %s", async (word, expected) => {
    const gh = stubGh({ state: word });
    expect((await facts(gh.cwd)).state).toBe(expected);
  });

  // scenario: one-failing-run-does-not-stop-the-others/host-unreachable
  it("reports unreadable, with the reason, when gh fails or prints something else", async () => {
    let gh = stubGh({ fail: "error connecting to api.github.com" });
    const failed = await facts(gh.cwd);
    expect(failed.state).toBe("unreadable");
    expect(failed.reason).toContain("error connecting to api.github.com");
    gh = stubGh({ garbage: "<html>maintenance</html>" });
    expect((await facts(gh.cwd)).state).toBe("unreadable");
  });

  // scenario: one-failing-run-does-not-stop-the-others/host-unreachable
  it("reports unreadable rather than a partial list when a later page fails", async () => {
    const gh = stubGh({ comments: [[node("IC_1", human("a"))], [node("IC_2", human("a"))]], failNextPage: true });
    const f = await facts(gh.cwd);
    expect(f.state).toBe("unreadable");
    expect(f.reason).toContain("502");
  });
});

describe("reading a login's permission", () => {
  // scenario: whose-comments-a-round-considers/trusted-by-default
  it.each(["admin", "write", "read", "none"])("reads %s", async (level) => {
    const gh = stubGh({ permissions: { octocat: level } });
    expect(await new GhPullRequestClient().permission(URL, "octocat", gh.cwd)).toBe(level);
    expect(gh.calls().some((c) => c.args.join(" ").includes("repos/octo/repo/collaborators/octocat/permission"))).toBe(true);
  });

  // scenario: whose-comments-a-round-considers/trusted-by-default
  it("rejects with gh's reason when it cannot be read, rather than guessing", async () => {
    const gh = stubGh({ fail: "HTTP 403: rate limit exceeded" });
    await expect(new GhPullRequestClient().permission(URL, "octocat", gh.cwd)).rejects.toThrow(/rate limit exceeded/);
  });
});

describe("posting a reply", () => {
  const body = 'Addressed in `abc123`; $(touch pwned) "quoted" \'single\'\nsecond line <!-- marker:IC_1 -->';
  const sent = (calls: Call[], text: string) =>
    calls.some((c) => [...c.args, c.input].some((s) => s.includes(text) || s.includes(JSON.stringify(text).slice(1, -1))));

  // scenario: each-handled-comment-gets-a-factory-written-reply/fixed-comment
  it("replies in the review thread with the text exactly as given", async () => {
    const gh = stubGh({});
    await new GhPullRequestClient().reply(URL, { kind: "thread", threadId: "PRRT_42" }, body, gh.cwd);
    expect(sent(gh.calls(), body)).toBe(true);
    expect(sent(gh.calls(), "PRRT_42")).toBe(true);
    expect(existsSync(join(gh.cwd, "pwned"))).toBe(false);
  });

  // scenario: each-handled-comment-gets-a-factory-written-reply/declined-comment
  it("posts a conversation reply on that pull request", async () => {
    const gh = stubGh({});
    await new GhPullRequestClient().reply(URL, { kind: "conversation" }, body, gh.cwd);
    expect(sent(gh.calls(), body)).toBe(true);
    const all = gh.calls().map((c) => `${c.args.join(" ")} ${c.input}`).join("\n");
    expect(all).toMatch(/github\.com\/octo\/repo\/pull\/7|issues\/7\/comments|PR_node7/);
  });

  // scenario: each-handled-comment-gets-a-factory-written-reply/fixed-comment
  it("does not let gh read a file in place of a reply that starts with @", async () => {
    const gh = stubGh({});
    const mention = "@octocat this was written by software-factory";
    await new GhPullRequestClient().reply(URL, { kind: "conversation" }, mention, gh.cwd);
    expect(sent(gh.calls(), mention)).toBe(true);
    for (const { args } of gh.calls()) {
      args.forEach((a, i) => {
        if (args[i - 1] === "-F" || args[i - 1] === "--field") expect(a).not.toMatch(/^body=@o/);
      });
    }
  });

  // scenario: each-handled-comment-gets-a-factory-written-reply/interrupted-while-replying
  it("rejects when the reply was not posted, so it is not recorded as sent", async () => {
    const gh = stubGh({ fail: "HTTP 500: server error" });
    const client = new GhPullRequestClient();
    await expect(client.reply(URL, { kind: "conversation" }, "hello", gh.cwd)).rejects.toThrow(/server error/);
    await expect(client.reply(URL, { kind: "thread", threadId: "PRRT_1" }, "hello", gh.cwd)).rejects.toThrow(/server error/);
  });
});

describe("the client cannot merge or close", () => {
  // scenario: follow-up-never-merges-the-pull-request/pull-request-stays-open
  it("has no such method and sends gh no such request", async () => {
    const gh = stubGh({ permissions: { octocat: "write" }, threads: [[thread("PRRT_1", false, node("RC_1", human("a")))]] });
    const client = new GhPullRequestClient();
    await client.facts(URL, gh.cwd);
    await client.permission(URL, "octocat", gh.cwd);
    await client.reply(URL, { kind: "thread", threadId: "PRRT_1" }, "done", gh.cwd);
    await client.reply(URL, { kind: "conversation" }, "done", gh.cwd);

    expect(Object.getOwnPropertyNames(GhPullRequestClient.prototype).filter((n) => /merge(?!able)|close/i.test(n))).toEqual([]);
    expect(gh.calls().length).toBeGreaterThan(0);
    for (const c of gh.calls()) {
      expect(c.args.slice(0, 2).join(" ")).not.toMatch(/^pr (merge|close)$/);
      expect(`${c.args.join(" ")} ${c.input}`).not.toMatch(/mergePullRequest|closePullRequest|updatePullRequest\b|AutoMerge|mergeBranch|pulls\/7\/merge|state=closed/);
    }
  });
});
