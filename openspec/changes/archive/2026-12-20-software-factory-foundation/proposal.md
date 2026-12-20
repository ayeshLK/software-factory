# Proposal

## Why

Developers already use agent harnesses (Claude Code, Codex) for most of their work, but the development loop around them (plan, build, verify, review, merge) is still manual and ad hoc. Existing "software factory" experiments either call LLM APIs directly or hard-wire one harness, one language and one planning tool. We want an open-source, spec-driven control plane that automates the loop on top of the harnesses people already use, keeps humans in control of the plan and of risky merges, and records enough about every run to improve the factory itself.

## What Changes

- Introduce a TypeScript CLI, the software factory, that orchestrates four roles over a persisted run state machine: **planner**, **coder**, **reviewer** and **approver**.
- Role-to-harness binding: each role maps to a harness (Claude Code or Codex) and a model passed as a CLI arg. Only these two harnesses are supported, behind a thin adapter.
- A factory-owned **Plan contract** (requirements with scenarios and stable IDs, ordered tasks, declared risk, proposed verification commands, assumptions) consumed by all downstream roles, with two planners producing it:
  - an **OpenSpec planner** (when the OpenSpec CLI and project are present), and
  - a **built-in interactive planner** that runs a harness session to ask clarifying questions and writes an OpenSpec-compatible on-disk format without needing the CLI.
- Reviewer writes independent acceptance tests from spec scenarios before the coder runs (red then green), then reviews the diff. It may write tests only.
- **Deterministic gates** run by the factory, never self-certified by agents: pinned verification commands (agent proposes, human approves at the plan gate), scenario-ID-to-test traceability, spec immutability after approval, and path-privilege checks per role.
- **Approver is policy, not an LLM:** effective risk is the max of planner-declared risk and factory-computed risk (paths, diff size, retries, dependency changes), mapped through a configurable policy table to auto, human review or extra review. The plan gate always requires a human. The first release stops at "PR opened"; auto-merge is later.
- **Git-native shipping:** a worktree per run, a commit per task, a PR at the end.
- **Traceability:** an append-only event log holding metadata and `session_ref` pointers into the harness session logs, with redaction at export or archive time, and human plan edits stored as diffs.
- **Layered prompts:** factory core (not overridable), role prompt (overridable, per-harness variants), project/user additions, run input. Prompts are never the security boundary; limits are enforced outside them.
- The project is licensed under **Apache License 2.0**: a `LICENSE` file at the root, a `license` field in package metadata, and the standard Apache license header on every source file, enforced by a CI check.
- Spec amendments found mid-run pause the run and ask a human. Retry session behavior (fresh or resume) is configurable.

## Capabilities

### New Capabilities
- `run-lifecycle`: persisted run state machine, resumability, budgets, escalation and spec-amendment pauses.
- `role-execution`: role contracts, privileges, role-to-harness and model binding, and the Claude Code and Codex adapters.
- `planning`: the Plan contract, planner selection, the OpenSpec planner, the built-in interactive planner and plan validation.
- `verification-gates`: pinned verification commands, red/green acceptance tests, scenario traceability, spec immutability and path-privilege checks.
- `approval-policy`: risk computation, the configurable policy table, human review and the plan gate.
- `workspace-shipping`: worktree per run, commit per task, PR creation.
- `run-trace`: event log, session references, redaction on export and archive, plan-edit diffs, reports.
- `prompt-layering`: layered prompt assembly, override locations, safety constraints on overrides.

### Modified Capabilities

None. This is a new project with no existing specs.

## Impact

- New TypeScript codebase (CLI first, UI/control-plane mode later reusing the same engine and shared types).
- Depends on the Claude Code and Codex CLIs being installed and logged in; optionally the OpenSpec CLI.
- Distribution via npm first; a single-binary build is a later option, so avoid native addons and runtime-specific APIs outside a small internal module.
- Apache 2.0 applies to all code in the repository; dependencies must have licenses compatible with it.
- Prototype scripts in `/home/ayesh/projects/samples/my-factory` are reference only and not a dependency.
- Open questions are tracked in `design.md`.
