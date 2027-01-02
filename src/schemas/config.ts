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

export const Harness = z.enum(["claude", "codex"]);
export type Harness = z.infer<typeof Harness>;

export const RoleBindingSchema = z.object({
  harness: Harness,
  model: z.string().min(1),
});
export type RoleBinding = z.infer<typeof RoleBindingSchema>;

export const AgentRole = z.enum(["planner", "coder", "tester", "reviewer", "publisher"]);
export type AgentRole = z.infer<typeof AgentRole>;

export const PullRequestConfigSchema = z.object({
  /** A regular expression the drafted pull request title must match, for repositories that want the title rule enforced. */
  titlePattern: z.string().min(1).refine((p) => {
    try { new RegExp(p); return true; } catch { return false; }
  }, "not a valid regular expression").optional(),
});
export type PullRequestConfig = z.infer<typeof PullRequestConfigSchema>;

const FollowUpConfigSchema = z.object({
  enabled: z.boolean().default(true),
  pollMinutes: z.number().positive().default(5),
  settleMinutes: z.number().nonnegative().default(10),
  maxRounds: z.number().int().nonnegative().default(3),
  comments: z.enum(["everyone", "trusted"]).default("trusted"),
});

/** The longest one agent step may take, unless configured: 10 minutes. */
export const DEFAULT_MAX_STEP_MS = 10 * 60 * 1000;

/** The longest one run of a pinned command may take, unless configured: 10 minutes. */
export const DEFAULT_MAX_COMMAND_MS = 10 * 60 * 1000;

export const BudgetsSchema = z.object({
  maxCalls: z.number().int().positive().default(60),
  maxRetriesPerTask: z.number().int().nonnegative().default(3),
  maxElapsedMs: z.number().int().positive().default(4 * 60 * 60 * 1000),
  /** At most the longest delay a Node.js timer can hold. */
  maxStepMs: z.number().int().min(1).max(2_147_483_647).default(DEFAULT_MAX_STEP_MS),
  /** At most the longest delay a Node.js timer can hold. */
  maxCommandMs: z.number().int().min(1).max(2_147_483_647).default(DEFAULT_MAX_COMMAND_MS),
});
export type Budgets = z.infer<typeof BudgetsSchema>;

export const DEFAULT_SENSITIVE_PATHS = [
  "**/auth/**", "**/auth.*", "**/authn/**", "**/authz/**", "**/security/**",
  "**/*secret*", "**/*credential*", "**/*password*", "**/.env*",
  "**/migrations/**", "**/migration/**",
  ".software-factory/config*", ".github/workflows/**", ".gitlab-ci.yml", "**/Dockerfile*", "**/*.tf",
];

export const RiskConfigSchema = z.object({
  /** Glob patterns for paths where any change is high risk. */
  sensitivePaths: z.array(z.string().min(1)).default(DEFAULT_SENSITIVE_PATHS),
  /** Project prompt directory: changing it changes what agents are told, so it is high risk. */
  promptDir: z.string().min(1).default(".software-factory/prompts"),
  /** Changed lines (added plus removed) at which risk rises to medium, and to high. */
  mediumDiffLines: z.number().int().positive().default(400),
  highDiffLines: z.number().int().positive().default(1500),
  /** Total retries across tasks at which risk rises to medium, and to high. */
  mediumRetries: z.number().int().positive().default(3),
  highRetries: z.number().int().positive().default(8),
  /**
   * Reviewer concerns (across the run, on approved tasks) at which risk rises to medium. Reviewers tend to list a few
   * nitpicks on every task, so one concern alone is not a signal.
   */
  mediumConcerns: z.number().int().positive().default(4),
});
export type RiskConfig = z.infer<typeof RiskConfigSchema>;

export const PromptsConfigSchema = z.object({
  /**
   * Whether a prompt file may replace a built-in role layer instead of appending to it. Off by default; a
   * replaced role layer is flagged at the plan gate and recorded in the trace. The core layer is never replaceable.
   */
  allowReplace: z.boolean().default(false),
});
export type PromptsConfig = z.infer<typeof PromptsConfigSchema>;

const PlanningConfigSchema = z.object({
  mode: z.enum(["interactive", "headless"]).default("interactive"),
  ui: z.enum(["chat", "native"]).default("chat"),
});

export const TraceConfigSchema = z.object({
  /** Extra regular expressions to redact from exported and archived runs, on top of the built-in secret patterns. */
  redactPatterns: z
    .array(z.string().min(1))
    .default([])
    .superRefine((list, ctx) => {
      list.forEach((p, i) => {
        try {
          new RegExp(p, "g");
        } catch (e) {
          ctx.addIssue({ code: "custom", path: [i], message: `not a valid regular expression: ${(e as Error).message}` });
        }
      });
    }),
  /** Names of environment variables whose values are redacted, besides any whose name looks like a secret. */
  redactEnv: z.array(z.string().min(1)).default([]),
});
export type TraceConfig = z.infer<typeof TraceConfigSchema>;

export const ConfigSchema = z.object({
  trace: TraceConfigSchema.default(() => TraceConfigSchema.parse({})),
  prompts: PromptsConfigSchema.default(() => PromptsConfigSchema.parse({})),
  planning: PlanningConfigSchema.default(() => PlanningConfigSchema.parse({})),
  risk: RiskConfigSchema.default(() => RiskConfigSchema.parse({})),
  /** Branch that runs start from and pull requests target. Detected from the repository when omitted. */
  baseBranch: z.string().min(1).optional(),
  roles: z.object({
    planner: RoleBindingSchema,
    coder: RoleBindingSchema,
    reviewer: RoleBindingSchema,
    /** Writes the acceptance tests and decides which old tests the plan retires. The reviewer's binding is used when this is not set. */
    tester: RoleBindingSchema.optional(),
    /** Drafts the pull request text. The reviewer's binding is used when this is not set. */
    publisher: RoleBindingSchema.optional(),
  }),
  pullRequest: PullRequestConfigSchema.default(() => PullRequestConfigSchema.parse({})),
  followUp: FollowUpConfigSchema.default(() => FollowUpConfigSchema.parse({})),
  budgets: BudgetsSchema.default(() => BudgetsSchema.parse({})),
  /** Fresh session or resume the previous one when a role is retried. */
  retrySession: z.partialRecord(AgentRole, z.enum(["fresh", "resume"])).default({}),
});
export type Config = z.infer<typeof ConfigSchema>;

/** The tester's harness and model: its own binding when the project sets one, the reviewer's otherwise. */
export function testerBinding(roles: Config["roles"]): RoleBinding {
  return roles.tester ?? roles.reviewer;
}

/** The publisher's harness and model: its own binding when the project sets one, the reviewer's otherwise. */
export function publisherBinding(roles: Config["roles"]): RoleBinding {
  return roles.publisher ?? roles.reviewer;
}
