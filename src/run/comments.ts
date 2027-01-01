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

// Quote, list, task-box and footnote markers, and the whitespace around them, at the start of a line.
const LINE_MARKERS = /^(?:\s|>|[-*+](?=\s)|\d+[.)](?=\s)|\[[ xX]\]|\[\^[^\]]*\]:)*/;
const HTML_TAG_START = /^<[A-Za-z/!?]/;

/** Removes invisible characters and closed HTML comments, and finds the first unclosed `<!--` that may hide text. */
function readComment(body: string): { text: string; hiddenAt: number | undefined } {
  // Strip invisible characters first so they cannot obscure a comment delimiter.
  const source = body.replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  const closedEnds: number[] = []; // offsets in `text` at which a closed comment was removed
  let text = "";
  let from = 0;
  for (let open = source.indexOf("<!--"); open >= 0; open = source.indexOf("<!--", from)) {
    const close = source.indexOf("-->", open + 4);
    // No later opener can be closed either, so stop rather than search again for each one.
    if (close < 0) break;
    text += source.slice(from, open);
    closedEnds.push(text.length);
    from = close + 3;
  }
  text += source.slice(from);

  let htmlSeen = false;
  let next = 0;
  for (const { 0: line, index } of text.matchAll(/[^\r\n]*/g)) {
    const markers = LINE_MARKERS.exec(line)![0].length;
    htmlSeen ||= HTML_TAG_START.test(line.slice(markers));
    while (next < closedEnds.length && closedEnds[next]! < index) next++;
    const closedEnd = closedEnds[next] ?? Infinity;
    for (let at = line.indexOf("<!--"); at >= 0; at = line.indexOf("<!--", at + 1)) {
      if (htmlSeen || at <= markers || closedEnd <= index + at) return { text, hiddenAt: index + at };
    }
  }
  return { text, hiddenAt: undefined };
}

export function mayHideText(body: string): boolean {
  return readComment(body).hiddenAt !== undefined;
}

export function cleanComment(body: string): string {
  const { text, hiddenAt } = readComment(body);
  return text
    .slice(0, hiddenAt)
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
  /** Told of each comment left out because it may hide text. It gets none of that text. */
  onSkipped?: (comment: Pick<PullRequestComment, "id" | "author" | "url" | "createdAt">) => void;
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

    const hidden = mayHideText(body);
    const cleaned = cleanComment(body);
    if (!hidden && !cleaned.trim()) continue;
    if (options.accept === "trusted" && !bot) {
      if (!account) continue;
      // Let a failed lookup abort the selection so the watcher can retry it.
      const permission = permissions.get(account) ?? await options.permission(login);
      permissions.set(account, permission);
      if (permission !== "admin" && permission !== "write") continue;
    }
    if (hidden) {
      options.onSkipped?.({ id, author: { login, bot }, url, createdAt });
      continue;
    }
    selected.push({ id, author: { login, bot }, body: cleaned, createdAt, url });
  }
  return selected;
}
