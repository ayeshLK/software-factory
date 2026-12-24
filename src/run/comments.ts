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

import type { PullRequestComment, PullRequestPermission, PullRequestThread } from "../workspace/ship.js";

export const MAX_COMMENT_CHARS = 4_000;

const REPLY_PREFIX = "<!-- software-factory:reply:";
const REPLY_SUFFIX = " -->";
const REPLY_MARKER = /<!-- software-factory:reply:[\w.!~*'()%]+ -->/;

export function replyMarker(commentId: string): string {
  const encodedId = encodeURIComponent(commentId).replace(/-/g, "%2D");
  return REPLY_PREFIX + encodedId + REPLY_SUFFIX;
}

export function cleanComment(body: string): string {
  // Strip invisible characters first so they cannot obscure a comment delimiter.
  return body
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .slice(0, MAX_COMMENT_CHARS)
    .replace(/[\uD800-\uDBFF]$/, "");
}

interface CommentFacts {
  threads: readonly PullRequestThread[];
  reviews: readonly PullRequestComment[];
  comments: readonly PullRequestComment[];
}

interface CommentOptions {
  handled: readonly string[];
  self: string;
  accept: "everyone" | "trusted";
  permission: (login: string) => Promise<PullRequestPermission>;
}

export async function selectComments(facts: CommentFacts, options: CommentOptions): Promise<PullRequestComment[]> {
  const seen = new Set(options.handled);
  const self = options.self.toLowerCase();
  const permissions = new Map<string, PullRequestPermission>();
  const selected: PullRequestComment[] = [];
  const threadComments = facts.threads.filter(({ resolved }) => !resolved).flatMap(({ comments }) => comments);

  for (const { id, author: { login, bot }, body, createdAt, url } of [...threadComments, ...facts.reviews, ...facts.comments]) {
    if (seen.has(id)) continue;
    seen.add(id);
    const account = login.toLowerCase();
    if (self && self === account && REPLY_MARKER.test(body)) continue;

    const cleaned = cleanComment(body);
    if (!cleaned.trim()) continue;
    if (options.accept === "trusted" && !bot) {
      if (!account) continue;
      // Let a failed lookup abort the selection so the watcher can retry it.
      const permission = permissions.get(account) ?? await options.permission(login);
      permissions.set(account, permission);
      if (permission !== "admin" && permission !== "write") continue;
    }
    selected.push({ id, author: { login, bot }, body: cleaned, createdAt, url });
  }
  return selected;
}
