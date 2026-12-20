# Tasks

## 1. Project scaffolding

- [ ] 1.1 Create the TypeScript project (strict mode, test runner, lint, build) and verify `build`, `lint` and `test` run cleanly on an empty suite
- [ ] 1.2 Add a CI workflow running build, lint and test, and verify it passes on the scaffold
- [ ] 1.3 Create the internal platform module that wraps process spawning and file watching, with no native addons or runtime-specific calls elsewhere, and verify with a lint rule or test that other modules do not import runtime APIs directly
- [ ] 1.4 Add the Apache 2.0 `LICENSE` file and the `license` field in package metadata, and verify a license-detection check (or a manual compare against the canonical text) reports Apache-2.0
- [ ] 1.5 Define the standard license header (`Copyright <year> Ayesh Almeida` plus the Apache boilerplate, year = creation year of the file) per comment syntax, add a script that adds missing headers using the current year for new files and never rewrites existing years, and add a CI check that fails on any covered file without it; verify with a fixture file missing the header (fails) and the same file after the script runs (passes)
- [ ] 1.6 Add a CI dependency license check for Apache 2.0 compatibility and verify it fails on a fixture dependency with an incompatible license
- [ ] 1.7 Add a short README covering install, prerequisites (Claude Code and Codex CLIs) and the project layout, and verify the documented install and `--help` commands run as written

## 2. Harness spikes (resolve design open questions before building adapters)

- [ ] 2.1 Spike: determine how Claude Code lets a session id be pre-assigned and how to run non-interactively with a tool allow-list and a system prompt; record findings in `docs/harness-notes.md` and verify with a script that starts a session with a chosen id and finds its log
- [ ] 2.2 Spike: determine how Codex reports its session id (event stream vs rollout file), how sandbox modes map to role privileges, and how to pass a model; record findings in `docs/harness-notes.md` and verify with a script that runs one read-only and one write step

## 3. Shared schemas and run state

- [ ] 3.1 Define typed schemas for the Plan contract, run state, events and config (run-lifecycle, planning, run-trace specs) and verify schema tests accept valid and reject invalid fixtures, including a plan with a requirement lacking a scenario
- [ ] 3.2 Implement the persisted run state machine with transitions written to disk after each change (awaiting plan approval, building, awaiting human, shipping, done, failed) and verify tests cover state surviving restart and refusal to resume a terminal run
- [ ] 3.3 Implement budgets (calls, retries per task, elapsed time) and escalation to awaiting human and verify tests cover each limit stopping the run
- [ ] 3.4 Represent task dependencies and mark independent tasks as eligible together and verify a test with two independent tasks and one dependent task
- [ ] 3.5 Implement the append-only event log with causal links and version attribution (factory version, harness CLI version, prompt layer hashes) and verify tests cover append-only behavior and a retry event referencing its failing gate

## 4. Harness adapters and roles

- [ ] 4.1 Implement the adapter interface and the Claude Code adapter (invocation, privilege restriction, system prompt, result, exit status, pre-assigned session id) and verify with an integration test against a stub harness binary plus a manual run against the real CLI
- [ ] 4.2 Implement the Codex adapter (sandbox mode per role, model arg, result, session id capture) and verify with the same stub-based integration test plus a manual run
- [ ] 4.3 Implement the role registry with planner, coder, reviewer and approver contracts and the role-to-harness-and-model binding, and verify tests cover rejecting an unknown harness and reporting a missing or logged-out harness before a run starts
- [ ] 4.4 Implement the agent environment allow-list and verify a test that a non-allow-listed variable is absent in the child process
- [ ] 4.5 Implement post-step path privilege checks (planner: plan directory only; reviewer: tests only; coder: not the plan) and verify tests for each violation case
- [ ] 4.6 Record the session reference on every agent step (null when none) and the end-of-run existence check, and verify tests cover a null reference and a deleted session file

## 5. Workspace and shipping

- [ ] 5.1 Implement worktree-and-branch creation per run, leaving the user's working tree untouched, and verify tests cover a dirty main tree and a non-repository directory
- [ ] 5.2 Implement the commit per completed task and exclusion of abandoned work, and verify a test with one passing and one abandoned task
- [ ] 5.3 Implement push and pull request creation with a plan summary, verification results and effective risk, and verify against a local bare remote and a stubbed PR client, including the no-remote case
- [ ] 5.4 Implement resume against the run's worktree and branch and verify a test that interrupts a run and resumes it without repeating completed tasks

## 6. Planning

- [ ] 6.1 Implement plan validation for the built-in format (requirements with scenarios and IDs, tasks, risk, verification commands, purpose statements) and verify tests per failure case in the planning spec
- [ ] 6.2 Implement the planner interface and the OpenSpec planner (detection, validate, task listing, finalize via archive) and verify against a fixture project with the OpenSpec CLI
- [ ] 6.3 Implement the built-in interactive planner as a harness session that asks clarifying questions and writes the OpenSpec-compatible layout, and verify with a scripted harness stub plus a manual session
- [ ] 6.4 Implement headless planning that records assumptions and verify a test that no input is requested
- [ ] 6.5 Implement planner selection with auto-detect and flag override and verify tests for the three selection scenarios
- [ ] 6.6 Implement planner gates (plan directory only, valid plan, purpose present, bounded retries with validator feedback) and verify tests including retry exhaustion into awaiting human
- [ ] 6.7 Implement factory-owned task progress (only the factory ticks tasks) and verify an agent-ticked task is rejected
- [ ] 6.8 Build the planner conformance suite with fixture plans from both planners and verify both pass the same downstream checks in CI

## 7. Verification gates

- [ ] 7.1 Implement pinned verification commands (proposal, human approval, execution by exit status, immutability after approval) and verify tests for substitution attempts and human edits
- [ ] 7.2 Implement the tests-ran rule (zero exit plus test files in the change) and verify the zero-exit-without-tests case fails
- [ ] 7.3 Implement spec immutability by content hash after every agent step and verify a test where an agent edits the plan
- [ ] 7.4 Define the scenario ID format and claim convention, implement the deterministic traceability gate and verify tests for unclaimed and failing-but-claimed scenarios
- [ ] 7.5 Implement the red-then-green flow (reviewer writes acceptance tests first, they must fail before the coder, pass after, and a test passing on empty code is rejected) and verify with a fixture project and stub agents
- [ ] 7.6 Implement the reviewer diff review with a structured verdict and retry feedback to the coder, and verify tests for reject and approve paths

## 8. Approval policy

- [ ] 8.1 Implement the mandatory plan gate with plan-edit recording and verify that auto-approve configuration still requires a human and that the edit diff is stored
- [ ] 8.2 Implement computed risk (sensitive paths, prompt directory, diff size, retries, dependency changes, reviewer flags) and verify a test per input
- [ ] 8.3 Implement effective risk as the maximum and the configurable policy table with validation of unmapped levels and verify tests for each scenario in the approval-policy spec
- [ ] 8.4 Implement the approval channel interface with a command-line prompt, decision recording (who, what, when) and an advisory summary that cannot decide, and verify tests including advisory-disagrees-with-policy
- [ ] 8.5 Wire the first-release behavior of stopping at an opened pull request and verify the auto-policy outcome leaves the PR unmerged

## 9. Prompt layering

- [ ] 9.1 Implement layered prompt assembly (core, role, additions, run input) with core produced in code and verify a test of layer order and a rejected override that tries to replace core
- [ ] 9.2 Implement override loading (built-in, user, project precedence), append-by-default, replace-by-flag and per-harness variants, and verify tests for precedence, rejected replacement and variant fallback
- [ ] 9.3 Implement variable validation at startup and verify missing and unknown variables are reported with file and variable name
- [ ] 9.4 Write the built-in default prompts for planner, coder, reviewer (verify and review phases) including the content-is-data statement, and verify the printed core layer contains it
- [ ] 9.4a Ensure the license header on built-in prompt and template files is stripped by the loader and never appears in assembled prompts or in files generated into user repositories, and verify with a test over every built-in prompt and template
- [ ] 9.5 Implement `prompts show <role>` and verify the output shows all layers with boundaries
- [ ] 9.6 Verify that prompt files containing allow-lists or gate commands have no effect, and that changes under the prompt directory raise effective risk and show a diff at approval

## 10. Trace, reports and export

- [ ] 10.1 Implement content-light event emission across all steps and verify tests that events contain references and not prompts, source or tool output
- [ ] 10.2 Implement per-harness tolerant session readers and verify tests with valid, changed-format and unreadable logs where run results never change
- [ ] 10.3 Implement plan-edit diff storage and verify a human task edit is stored
- [ ] 10.4 Implement `export` and `archive` with redaction (secrets, environment values, configured patterns) and opt-in session inclusion, and verify tests with seeded secrets
- [ ] 10.5 Implement single-run and aggregate reports (first-pass rate per role, retries per gate, cost per task) and verify against fixture runs
- [ ] 10.6 Verify that a normal run makes no network calls other than those of the harnesses and the git remote

## 11. CLI and integration

- [ ] 11.1 Implement the CLI commands (run, resume, status, approve, reject, prompts, export, archive, report) with help text and verify each command's documented example runs
- [ ] 11.2 Add an end-to-end test with stub harnesses covering plan, approval, red/green, review, commit and PR on a fixture repository
- [ ] 11.3 Run one real end-to-end session with Claude planner, Codex coder and Claude reviewer on a small sample project and record the trace report in `docs/first-run.md`
- [ ] 11.4 Document configuration (role binding, policy table, retry session behavior, prompt overrides) in `docs/configuration.md` and verify each example validates against the config schema

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived main specs under `openspec/specs/`.
- Revisit the open questions in design.md using trace data from 11.3.
