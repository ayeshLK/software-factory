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

import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import type { Readable, Writable } from "node:stream";
import { MAX_TITLE, usableTitle } from "../planning/title.js";
import { stripControls } from "../terminal/style.js";
import type { EventLog } from "../trace/log.js";

export type ApprovalKind = "plan";

/** Written by an agent for a human's benefit. It is displayed and recorded; it never decides anything. */
export interface AdvisorySummary {
  recommendation: "approve" | "reject" | "unsure";
  text: string;
}

export interface ApprovalRequest {
  /** The archive command still uses the legacy ship request. */
  kind: ApprovalKind | "ship";
  runId: string;
  title: string;
  /** What the human is deciding on, in plain text. */
  summary: string;
  /** Risk level and the reasons behind it, for ship requests. */
  risk?: { level: string; reasons: string[] };
  advisory?: AdvisorySummary;
  /** Second and later reviewers, when the policy asks for more than one person. */
  reviewerIndex: number;
  /** People who already approved this request, who may not approve it again. */
  alreadyApprovedBy: string[];
  /** Whether to ask the person for a run title. Call it only after a yes. */
  titleNeeded?: () => boolean;
}

export interface ApprovalDecision {
  approved: boolean;
  /** The named person who decided. */
  by: string;
  at: string;
  comment?: string;
  /** A run title the person typed while approving. */
  title?: string;
  /** Set by anything that is not a person, so gates that need a human can refuse it. */
  automated?: boolean;
}

/**
 * How the factory asks a human. The first release implements this as a command-line prompt; a pull request
 * review, a chat message or a web page can implement it later without changing any policy.
 */
export interface ApprovalChannel {
  request(request: ApprovalRequest): Promise<ApprovalDecision>;
}

export class NoPromptError extends Error {}

/** Leave the request open when there is no way to ask a person. */
export class NoPromptChannel implements ApprovalChannel {
  async request(request: ApprovalRequest): Promise<ApprovalDecision> {
    throw new NoPromptError(`run ${request.runId} is waiting for ${request.kind} approval`);
  }
}

export interface CliChannelOptions {
  input: Readable;
  output: Writable;
  /** Who is answering. Defaults to the operating-system user for the first reviewer. */
  who?: () => string;
  clock?: () => Date;
}

/** Ask on a terminal. Anything but y or yes is a no. */
export class CliChannel implements ApprovalChannel {
  constructor(private readonly options: CliChannelOptions) {}

  async request(r: ApprovalRequest): Promise<ApprovalDecision> {
    const { input, output } = this.options;
    const rl = createInterface({ input, terminal: false });
    const lines = rl[Symbol.asyncIterator]();
    const say = (t: string) => output.write(`${t}\n`);
    // Lines are read in order from a queue, so answers that arrive early are not lost, and a closed input
    // yields an empty answer: it is never an approval.
    const ask = async (prompt: string): Promise<string> => {
      output.write(prompt);
      const next = await lines.next();
      return next.done ? "" : next.value;
    };
    try {
      say(`\n=== ${r.title} ===`);
      say(r.summary);
      if (r.risk) say(`\nRisk: ${r.risk.level}${r.risk.reasons.length ? `\n  - ${r.risk.reasons.join("\n  - ")}` : ""}`);
      if (r.advisory) say(`\nAdvisory (an agent's opinion, not a decision): ${r.advisory.recommendation}. ${r.advisory.text}`);
      let by = (this.options.who ?? (() => userInfo().username))();
      if (r.reviewerIndex > 0) {
        say(`\nThis needs a second, different reviewer (already approved by: ${r.alreadyApprovedBy.join(", ")}).`);
        by = (await ask("Your name: ")).trim();
      }
      const answer = (await ask(`\nApprove${r.kind === "plan" ? " this plan and start building" : " and open the pull request"}? [y/N] `)).trim().toLowerCase();
      const approved = answer === "y" || answer === "yes";
      const comment = approved ? undefined : (await ask("Reason (optional): ")).trim() || undefined;
      let title: string | undefined;
      while (approved && title === undefined && r.titleNeeded?.()) {
        const typed = await ask(`Title for this run (up to ${MAX_TITLE} characters, Enter to skip): `);
        if (!stripControls(typed).trim()) break;
        const judged = usableTitle(typed);
        title = judged.title;
        if (judged.problem) say(judged.problem);
      }
      return { approved, by, at: (this.options.clock ?? (() => new Date()))().toISOString(), comment, title };
    } finally {
      rl.close();
    }
  }
}

/** Record who decided what and when. Decisions made by policy are recorded the same way, marked automated. */
export function recordDecision(log: EventLog, request: Pick<ApprovalRequest, "kind" | "reviewerIndex">, decision: ApprovalDecision): void {
  log.append({
    type: "approval",
    gate: request.kind,
    ok: decision.approved,
    data: { by: decision.by, at: decision.at, reviewer: request.reviewerIndex + 1, automated: decision.automated ?? false, comment: decision.comment ?? null },
  });
}
