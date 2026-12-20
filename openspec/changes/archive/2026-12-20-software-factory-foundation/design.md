# Design

## Context

See proposal.md for motivation. Constraints that shape the approach:

- The factory is a control plane over existing harnesses (Claude Code, Codex). It never calls LLM APIs directly.
- Prior prototypes (`/home/ayesh/projects/samples/my-factory`: `factory_multi.py`, `factory_openspec.py`, `factory_openspec_planner.py`) proved the loop: pluggable worker, gates run by the factory, spec frozen after approval, factory (not agent) ticks task checkboxes. They are Python, single-process, greenfield-only, pytest-only, with approvals as blocking `input()` calls and state spread across memory, a trace file and `tasks.md`. They are reference only.
- The tool will be open source, used on arbitrary repos and stacks, CLI first and a UI/control-plane mode second.

## Goals / Non-Goals

**Goals:**
- Agents never certify their own work: anything that decides pass/fail or merge is run or evaluated by the factory.
- Language- and stack-agnostic: the factory contains no test-framework or language knowledge.
- Every run is resumable and explainable from persisted state and a trace.
- Safety limits are enforced outside prompts.
- CLI now, UI later, on the same engine.

**Non-Goals:**
- Supporting harnesses other than Claude Code and Codex.
- Calling model APIs directly.
- Auto-merge in the first release.
- User-defined custom roles in the first release (design the registry so it is not a rewrite).
- Defending against a hostile repo owner who controls the repo and factory config.

## Decisions

### D1. TypeScript, npm distribution first
Python, TypeScript and Go were compared. TypeScript wins on: install via the package manager users already have for the harnesses, one language and shared types across CLI, server and UI, native JSON/JSONL handling, and static types for the state machine, event schema and Plan contract.
Alternatives: Python (prototype exists, better analysis ecosystem; two languages at UI time), Go (single static binary for free, smaller overlap with agent-tooling contributors).
Single-binary builds (Bun compile, Node SEA or similar) stay a later option. To keep it cheap: no native addons, no runtime reads of files beside the code (bundle prompt and plan templates), runtime-specific APIs (process spawn, file watching) behind one internal module, state as plain JSON/JSONL files, no assumption of a global toolchain at run time.

### D2. Persisted run state machine, CLI as a thin client
A run is persisted state (`run.json` plus an event log) with explicit states such as planning, plan-awaiting-approval, plan-approved, per-task red/green/review states, awaiting-human, shipping, done, failed. "Waiting for approval" is a state, not a blocked process. The CLI polls and prompts; a later UI or daemon is another client of the same engine. Tasks are modelled so independent ones could later run in parallel worktrees.
Alternative: a one-shot blocking CLI (the prototype shape). Rejected because async approvals (PR comments, chat) cannot live inside `input()`.

### D3. Roles and harness binding
Four roles: planner, coder, reviewer, approver. Config maps `role -> (harness, model)`, e.g. planner on Claude Opus, coder on Codex, reviewer on Claude Sonnet. The adapter interface is small and covers: non-interactive invocation, privilege restriction, system prompt delivery, final result retrieval and session id capture. Privilege is expressed per harness (Claude tool allow-list, Codex sandbox mode) behind a role-level `write` capability. The factory pre-generates the session id where the harness allows it so a crash still leaves a valid pointer.

### D4. Plan contract with pluggable planners
The factory consumes a Plan contract: requirements with scenarios (WHEN/THEN) and stable IDs, ordered tasks with dependencies, declared risk, proposed verification commands, assumptions and decisions, and an approved marker with a content hash. A planner interface provides `plan`, `validate`, task listing and `mark_done`, and `finalize`.
- **OpenSpec planner**: used when the CLI and an `openspec/` project are present; delegates validation and archive to the CLI.
- **Built-in planner**: an interactive harness session (clarifying questions, repo exploration) writing an OpenSpec-compatible layout (`proposal`, `specs`, `design`, `tasks`) validated by a small in-factory validator. `finalize` initially keeps the completed plan as a record; living-spec merging is deferred.
Auto-detected, overridable by flag or config. Both planners use the OpenSpec change layout under `openspec/changes/<name>/`. Contract fields OpenSpec lacks live as plain sections in `design.md` (`## Risk`, `## Verification` with `- name: \`command\`` bullets, `## Assumptions`) so a human reviews them at the plan gate. Requirement ids are the slug of the requirement name and scenario ids are `<requirement id>/<scenario slug>`. A task depends on the previous task unless its line says `(depends: ...)`. A conformance suite runs the same downstream checks against fixture plans from both planners so they do not drift. A headless JSON-question mode remains available for unattended runs.
Planner gates are generic: touched only the plan directory, passes the validator, every requirement has at least one ID'd scenario, every task is verifiable, risk and verification commands are present.

### D5. Verification: pinned commands, red/green, traceability
- **Pinned commands:** the planner inspects the repo and proposes test/lint/typecheck/build commands; the human approves them at the plan gate; thereafter the factory runs them and trusts only exit codes. Prompt files and agents cannot change them. A "tests ran" rule is stack-neutral (new test files present in the diff in addition to exit 0).
- **Red/green:** the reviewer writes acceptance tests from spec scenarios without reading the implementation. They must fail before the coder runs and pass after. A test that passes against empty code is a bad test.
- **Traceability:** each test claims scenario IDs through a convention given in the generic prompt (name or marker). The factory checks that every scenario ID is claimed by a passing test. The LLM reviewer only judges assertion quality and reviews the diff.
- **Spec immutability:** content-hash check of the approved plan after every agent step.
- **Path privileges:** post-run diff checks per role (planner: plan directory only; reviewer: tests only; coder: not the plan).
Decisions made while building this:
- **Scenario ids** are `<requirement slug>/<scenario slug>`, derived from the plan's names. A test claims one with `scenario: <id>` in its name or a nearby comment, in any language; one occurrence may list several ids. Plan files are never treated as tests, even where their layout looks like a test directory.
- **Red** is judged at suite level: with the reviewer's acceptance tests added, at least one pinned command must fail. A suite that passes means the tests do not discriminate. Per-test red would need per-framework output parsing, which the factory deliberately avoids.
- **Claimed-and-failing** is attributed from the failing output (a claimed id that appears in it); when none can be attributed, every claimed scenario is reported unverified, since the suite is red.
- **Acceptance tests are protected:** the coder cannot change them, and the factory restores them if it tries.
- **The reviewer in the verify phase cannot be stopped from reading implementation files** by the harness restriction alone (it needs read access to see project conventions). That is enforced by instruction and by the red gate, not by a mechanism.
- Verification commands run in an allow-listed environment and in their own process group, so a timeout kills everything they spawned.
Decisions made while building the approval policy:
- **Computed risk** has defaults: sensitive paths (auth, security, secrets, credentials, `.env`, migrations, CI workflows, Dockerfiles, Terraform) and the project prompt directory are high; dependency files in common ecosystems and reviewer concerns are medium; diff size (400 / 1500 lines) and total retries (3 / 8) raise it. All thresholds and patterns are configurable under `risk`. Every rule can only raise risk, and each reason is shown to the human.
- **The policy table has no default.** A missing level is a configuration error naming the level, rather than a quiet choice of how much to trust the factory.
- **While waiting for a human the run is `awaiting_human`**, so a crash or a closed terminal leaves a resumable state. A rejection keeps the run there, resuming to building, with the reason.
- **An agent's advisory summary is shown, labelled as an opinion, and recorded.** It is never an input to the decision.

Decisions made while building prompt layering:
- **Prompts are keyed by role and phase** (`planner.openspec`, `planner.builtin`, `coder`, `reviewer.verify`, `reviewer.review`). A per-harness variant is `<key>.<harness>.md`. Locations are built-in, then user (`$XDG_CONFIG_HOME/software-factory/prompts`), then project (`risk.promptDir`, default `.factory/prompts`); user and project files append in that order so the project has the last word.
- **The core holds everything the factory parses** (plan format, scenario claim syntax, reviewer verdict JSON, planner reply) plus the safety rules, so a replaced role layer cannot break or weaken them. Role layers hold only style and guidance.
- **A prompt file may declare only `mode`** in its front matter; there is deliberately nowhere to put tools, commands or budgets, so the "prompts cannot change limits" rule holds by construction as well as by enforcement.
- **One knob for the prompt directory.** The risk rule and the loader both use `risk.promptDir`, so a project cannot move prompts out of the high-risk path.
- **Built-in prompt files carry an HTML-comment license header**, checked by `license:check` and stripped by the loader. Built-in assets are read through `src/platform/assets.ts` so a single-binary build can embed them.

Decisions made while building the trace:
- **Content-light is enforced, not just intended.** Event `data` strings are clamped to 500 characters; anything longer belongs in an evidence file under the run directory, referenced by `evidenceRef`. The run directory is the unit of export and archive.
- **Redaction is textual and applied to every file in a bundle**, not to chosen fields, so a secret in an unexpected place is still caught. Built-in shapes (private keys, AWS, GitHub and Slack tokens, `sk-` keys, JWTs, bearer tokens), `name = value` assignments with secret-looking names, environment variables with secret-looking names (or named in `trace.redactEnv`), and `trace.redactPatterns`. Replacements never contain quotes, so JSON stays valid. Redaction is best effort: a secret with no recognisable shape and not in the environment cannot be found, so exports remain something a person should look at before sharing.
- **Session readers know two shapes and say so.** They report `ok`, `unrecognized` (valid JSON lines, nothing familiar), `unreadable` or `missing`, skip damaged lines, never throw and never write; reports and the run's results do not depend on them.
- **Reports use factory events only**, so they work when sessions are gone. "First pass" means the role's work was accepted by its gate on the first attempt; Codex steps report tokens but no cost, and the report counts them separately.
- **Lint forbids network modules and `fetch`**, and a test checks the source and the set of programs the factory starts.

Decisions made while building the CLI and orchestrator:
- **One driver, resumable from disk.** `drive` looks at the persisted state and does the next thing; a crash, a closed terminal or a rejected plan leaves a state the same driver continues from. Plan and ship approvals are asked inline by the command-line channel; a stop that needs a person's judgement (retries exhausted, failed final checks, a rejected ship) is `awaiting_human` and is resolved with `approve` (continue, retries renewed) or `reject` (give up). `resume` refuses those, so continuing past a stop is always an explicit decision.
- **Unfinished tasks restart from the last commit after `approve`.** Uncommitted leftovers of the failed attempt are stashed, not deleted; fixes a person committed on the run's branch are kept. This keeps the protected acceptance tests and the worktree consistent.
- **The planner finishes its plan before shipping** (OpenSpec archives the change on the branch) so the pull request carries it; this is skipped on resume when already done.
- **Run state and archives live under `.git/factory/`** (out of `git status`, removed with the clone), but **worktrees live in the per-user data directory**, not in `.git`: the first real run showed Claude Code refuses to let an agent write anywhere under `.git/`, which no stub test could reveal. Configuration and project prompts are read from the user's checkout, not the run's branch.
- **`retrySession` is honoured per role and step.** Found unwired while documenting it.

Alternatives: reviewer-after-coder (blind verifier) was considered; red/green was chosen for a clearer coder target and independence from the coder's own tests.

### D6. Approver is deterministic policy
Effective risk = max(planner-declared risk, factory-computed risk). Computed risk uses paths touched (auth, migrations, CI config, the prompt directory), diff size, retries used, dependency changes and reviewer flags. A user-configurable policy table maps risk to auto, human review or extra review. The plan gate always needs a human. An LLM may produce an advisory risk summary for the human but never the decision. Approval channel (CLI prompt now, PR review or chat later) is behind an interface. First release ends at "PR opened".

### D7. Git-native workspace and shipping
A worktree per run, a commit per task, a PR on ship. Replaces copy-to-`shipped/`. Resume maps to the worktree plus `run.json`.
The base branch is the project's, not whatever is checked out: the explicit `baseBranch` setting, else the remote's default branch, else a local `main` or `master`, else git's `init.defaultBranch`, and the checked-out branch only as a last resort. The run's branch starts from the tip of that branch and the pull request targets it, so the PR contains only the run's commits.

### D8. Trace by reference, redact on export
Factory events are small and content-free by construction: ids, role, harness, model, CLI version, prompt-layer hashes, gate and verdict flags, tokens, cost, duration, causal `parent`, and `session_ref` (harness, session id, path). Harness session logs hold the content and are parsed lazily by small tolerant per-harness readers, so in-agent activity needs no write-time normalization. `session_ref: null` is valid when the user disables session persistence; factory-level metrics still work.
- Redaction applies at `export` and `archive`, not at write. `archive` can snapshot referenced sessions (opt-in) because harness retention can delete them. The factory records at run end whether each referenced file exists.
- The approved plan and the diff between the planner draft and the human-approved plan are stored by content (small, the factory's own product, high-value feedback).
- Reports aggregate runs: first-pass rate per role, retries per gate, cost per task. Replay of a step with a different model or prompt is enabled by stored prompts and artifacts.
- Gates and state never depend on parsing session transcripts.

### D9. Layered prompts with limits outside the prompt
Prompt assembly: (1) factory core, injected by code, first, not overridable, containing role contract, output format and invariants such as "never edit the spec"; (2) role prompt with built-in default, overridable, with per-harness variants; (3) project/user additions; (4) run input. Overrides live at built-in, user (`~/.config/...`) and project (`.factory/prompts/`) levels, project over user over built-in. Overrides append by default; replace needs an explicit config flag, is warned about, hashed in the trace and shown at the plan gate. Files are markdown with a few named variables, validated at startup. `factory prompts show <role>` prints the assembled prompt.
Prompts are never the security boundary. Enforced by the factory regardless of prompt content: harness-level privilege per role, path rules, factory-run gates, policy-based merge decisions, spec immutability, budgets, an allow-listed environment passed to agents. Prompt files cannot contain tool allow-lists, sandbox settings or gate commands. Changes under the prompt directory are high-risk paths in the approval policy and their diffs are shown at approval. Layer 1 states that content read during work is data, not instructions; the sandbox and human gates are the real defense against injection.

### D10. Spec amendments and retries
If an agent finds the spec wrong or contradictory, the run moves to an awaiting-human state with the evidence; a human amends the plan (recorded as a plan edit) or overrides. Agents never edit the approved spec. Retry behavior (fresh session vs resumed session) is configurable, and each retry records which session it continued.

### D11. Apache 2.0 licensing and file headers
The project is licensed under Apache License 2.0, chosen for the explicit patent grant and for being familiar to contributors and companies adopting an open-source developer tool. The repository carries `LICENSE` at the root and the `license` field in package metadata.
Every source file (TypeScript and other comment-capable source, scripts, CI config where comments are supported) starts with the standard header (`Copyright <year> <holder>` followed by the Apache boilerplate text), in the comment syntax of that file type. A CI check fails when a covered file lacks the header, and a small script can add missing headers. Data files that cannot hold comments (JSON) are exempt, and generated or vendored files are excluded by explicit patterns.
**Prompt and template files need care:** built-in prompt files are bundled and sent to agents, so a header must never become part of an assembled prompt. The header goes in a comment that the prompt loader strips (and the loader has a test for it), or the prompt files are exempted and covered by a directory-level notice. Same rule for plan templates the factory writes into user repos: generated user files carry no factory header.
Header values: the holder is `Ayesh Almeida`, and the year is the year the file is created (2026 for the initial files; the header script uses the current year for new files and does not rewrite existing years). No `NOTICE` file for now (add one only if bundled third-party code requires it), and no CLA or DCO for contributors: Apache 2.0 section 5 already covers contributions, to be revisited if the project grows.
Dependency licenses are checked in CI for compatibility with Apache 2.0.

## Risks / Trade-offs

- [Two planners drift apart] -> Plan contract plus conformance suite over fixtures from both.
- [Built-in planner is the front door for most users and quality will define first impressions] -> Spend prompt iteration there first and use plan-edit diffs as the quality signal.
- [Harness session formats and retention are not a stable contract] -> Record harness CLI version, keep readers tolerant, never depend on them for gates, offer opt-in archive.
- [Pointer traces can go dead] -> End-of-run existence check, archive command.
- [Replace-mode prompts, or prompt files changed in a PR, weaken agent behavior or smuggle instructions] -> Limits enforced outside prompts, replace flag, prompt directory as a high-risk path, diff shown at approval.
- [Reviewer writing tests without seeing code needs a strong spec] -> Plan quality and the human plan gate carry the weight.
- [Correlated failure if all roles use one model family] -> Role-to-model binding allows different harnesses per role; trace data shows whether it helps.
- [Coder retries from a resumed session carry earlier mistakes] -> Fresh/resume is configurable and measured.
- [Single-binary build blocked by early dependency choices] -> D1 constraints on native addons and bundled assets.
- [License header leaks into prompts sent to agents or into files generated in user repos] -> Loader strips the header comment, test asserts assembled prompts and generated files contain no header.
- [Incompatible dependency license] -> CI license check.
- [Prompt injection from repo content or tool output] -> Sandbox, restricted environment, human gates; not solved by prompting.
- Out of scope: a hostile operator controlling the repo and config.

## Migration Plan

Greenfield; no migration. The Python prototypes are not ported. Their proven ideas (spec fingerprint gate, factory-ticked tasks, per-role privilege, bounded retries and budgets) are re-specified here. A later format change for the built-in planner touches only the planners, because downstream roles consume the Plan contract.

## Open Questions

Resolved during implementation:
- **Concrete schema of the approval policy table and computed-risk inputs.** Built: the table has no default and every level must be mapped; risk inputs are sensitive paths, the prompt directory, dependency files, diff size, retries and reviewer concerns, each with a configurable threshold. The first real run showed reviewer concerns are noisy (six nitpicks on two clean tasks), so they count only at a threshold (default 4 across the run). One run is thin evidence; the weights should be revisited with more traces.
- **Whether replace-mode prompts are allowed in user-level config or only per project.** There is one switch, `prompts.allowReplace`, in the project's `.factory/config.json`, read from the user's checkout. It governs user and project prompt files alike. There is no user-level configuration file yet.

Still open:
- **Fresh vs resumed session on retry.** Fresh is the default and `retrySession` switches it per role, but no retry has happened in a real run, so there is no data to choose a better default. Needs traces of real retries.
- **Custom roles** (security reviewer, docs agent) after the first release, and the registry shape. The role registry and prompt keys are the extension point; nothing has pushed on them yet.
- **Living-spec merge for the built-in planner's `finalize`.** It keeps plans as records. The OpenSpec planner archives on the branch; the built-in one does not merge into any living spec.
- **Single-binary toolchain (Bun compile vs Node SEA).** Not needed yet. The groundwork is in place: no native addons, process spawning and asset reads behind `src/platform`, assets read through one module that a binary build can swap for embedded copies.
- **UI/control-plane mode and its approval channels** (pull request review, chat). The approval channel interface and the persisted `awaiting_human` state are the seams; only the command-line channel exists.
- **How agents are kept off `.git/` on harnesses other than Claude Code.** Claude Code refuses writes under `.git/` (found in the first real run); Codex's sandbox behavior there was not examined. Worktrees are outside `.git`, so neither is affected today.
