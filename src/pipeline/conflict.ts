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

import { parseVerdict, type ReviewVerdict } from "./verdict.js";

/** A line without the spaces around it and its list marker, which are easy to lose when copying. */
const bare = (line: string) => line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim();

/**
 * The line of the design that a coder's reply reports a conflict with. Only the first `CONFLICT` line counts, and it
 * must quote a whole line. The factory checks the quote, not the claim.
 */
export function reportedLine(reply: string, design: string): string | undefined {
  const first = reply.split("\n").find((line) => /^\s*CONFLICT\b/.test(line));
  const quoted = bare(/^\s*CONFLICT:\s*design\.md,\s*"(.*)"\s*$/.exec(first ?? "")?.[1] ?? "");
  return quoted ? design.split("\n").map(bare).find((line) => line === quoted) : undefined;
}

export interface Reconsideration extends ReviewVerdict {
  conflict: "withdrawn" | "insisted";
  /** The contested change, when the reviewer insists. */
  request: string;
}

/** Read the reviewer's answer to a reported conflict. Undefined when it does not clearly withdraw or insist. */
export function parseReconsideration(reply: string): Reconsideration | undefined {
  const verdict = parseVerdict(reply);
  if (typeof verdict === "string") return undefined;
  // The verdict was read from this same object.
  const o = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)) as { conflict?: unknown; request?: unknown };
  if (o.conflict === "withdrawn") return { ...verdict, conflict: o.conflict, request: "" };
  const request = typeof o.request === "string" ? o.request.trim() : "";
  if (o.conflict !== "insisted" || !request || verdict.approve) return undefined;
  return { ...verdict, conflict: o.conflict, request };
}
