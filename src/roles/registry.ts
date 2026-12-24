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

import type { Privilege } from "../harness/types.js";

export interface RoleDefinition {
  name: string;
  /** false for roles decided by policy and humans, not by an agent. */
  agent: boolean;
  /** Privilege per phase. Every agent role has a "default" phase. */
  privileges: Record<string, Privilege>;
  /** What the role may write, enforced after each step by the factory. */
  writes: "plan-directory" | "tests" | "anything-but-plan" | "nothing";
}

export class RoleRegistry {
  private readonly roles = new Map<string, RoleDefinition>();

  register(def: RoleDefinition): void {
    if (this.roles.has(def.name)) throw new Error(`role ${def.name} is already registered`);
    if (def.agent && !def.privileges.default) throw new Error(`agent role ${def.name} needs a default privilege`);
    this.roles.set(def.name, def);
  }

  get(name: string): RoleDefinition {
    const r = this.roles.get(name);
    if (!r) throw new Error(`unknown role ${name}`);
    return r;
  }

  list(): RoleDefinition[] {
    return [...this.roles.values()];
  }

  privilegeFor(name: string, phase = "default"): Privilege {
    const def = this.get(name);
    const p = def.privileges[phase];
    if (!p) throw new Error(`role ${name} has no privilege for phase ${phase}`);
    return p;
  }
}

export function defaultRegistry(): RoleRegistry {
  const reg = new RoleRegistry();
  reg.register({ name: "planner", agent: true, privileges: { default: "plan-write" }, writes: "plan-directory" });
  reg.register({ name: "coder", agent: true, privileges: { default: "workspace-write" }, writes: "anything-but-plan" });
  // The tester writes acceptance tests, and decides which existing tests the plan retires, and nothing else.
  reg.register({ name: "tester", agent: true, privileges: { default: "workspace-write", verify: "workspace-write" }, writes: "tests" });
  // The reviewer only reads: it reviews the diff and filters pull request comments.
  reg.register({ name: "reviewer", agent: true, privileges: { default: "read-only", review: "read-only", triage: "read-only" }, writes: "nothing" });
  // The publisher drafts the pull request text and nothing else: it cannot write, and the factory alone pushes and opens the PR.
  reg.register({ name: "publisher", agent: true, privileges: { default: "read-only" }, writes: "nothing" });
  reg.register({ name: "approver", agent: false, privileges: {}, writes: "nothing" });
  return reg;
}
