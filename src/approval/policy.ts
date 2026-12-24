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

import type { RiskLevel } from "../schemas/plan.js";

type ApprovalAction = "auto" | "human" | "human_plus_reviewer";
export type ApprovalPolicy = Readonly<Record<RiskLevel, ApprovalAction>>;

/** Preserve the former starter defaults until the shipping and archive gates are removed. */
export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = { low: "auto", medium: "human", high: "human_plus_reviewer" };

/** Which approval action applies at this risk level. */
export function actionFor(policy: ApprovalPolicy, level: RiskLevel): ApprovalAction {
  return policy[level];
}

/** How many distinct named humans must approve. Zero means the policy approves on its own. */
export function humansRequired(action: ApprovalAction): number {
  return action === "auto" ? 0 : action === "human" ? 1 : 2;
}
