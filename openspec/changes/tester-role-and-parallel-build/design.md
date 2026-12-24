## Context

See proposal.md for the motivation. Today `runWorkItem` in `src/pipeline/loop.ts` is one loop over one working tree: the reviewer's verify step writes tests, the factory runs the pinned commands expecting them to fail, the coder runs, and the reviewer decides on any test the coder names as superseded. Everything in it, including the snapshots that detect privilege violations and the protected-test checks, assumes one tree and one step at a time. The run's worktree already holds every earlier task's work, so a task's starting commit is the run branch's HEAD.

Follow-up rounds and base-merge resolution use the same loop. A follow-up round has no declared interface, because it works from a comment and not from the plan.

## Goals / Non-Goals

**Goals:**
- A separate tester role, so test authorship and diff judgment have separate bindings, prompts, privileges and report lines.
- Less wall-clock time per task, with no change in the number of agent calls and no weaker checks.
- Keep the guarantee behind the invariant: tests come from the plan and not from the implementation, and the coder can neither read nor change them.

**Non-Goals:**
- Running tasks in parallel with each other. Tasks that depend on one another stay in order, and independent tasks are a separate change.
- Parallel work in follow-up rounds or in verification-only tasks.
- A way to make the coder see the tests while it works. After the merge, test failures reach the coder as feedback, as they do today.
- A new configuration switch. A task without an interface runs in sequence, which keeps the old path available.

## Decisions

**1. The tester is a role, and the reviewer becomes read-only.** The registry gets a `tester` definition that writes only tests, and the reviewer's definition loses its test-writing privilege. `roles.tester` is optional and falls back to the reviewer's binding, the way the publisher does, so no existing configuration breaks. The alternative was keeping one role with two prompts, which leaves them sharing a binding and makes the privilege rule depend on the phase. The cost is that a project could now bind a weak model to the tester, and that tests are worse for it.

**2. The prompt is `tester.verify`, with the old file name still read.** The core layer renames `reviewer.verify` to `tester.verify`. A project file named `reviewer.verify.md` is used when no `tester.verify.md` exists, and the trace records that it was used. Dropping the old name would silently turn a project's prompt customization off.

**3. Gate and step names change, and readers accept both.** New runs record `tester-verify`, `tester-verify-step` and `privilege-tester-verify`. Readers of old traces, which are the tuning report, the dashboard and the traceability code, treat every historical name as the tester's: `reviewer-verify`, `reviewer-verify-step` (the gate a failed verify call emits at `src/pipeline/loop.ts`) and `privilege-reviewer-verify`. Only the step key `reviewer-verify` is derived by the report; the gate names are the ones recorded in the trace, so the normalization covers both. Without it each project's history would split in two, and a recurring failure with two old and one new occurrence would miss the three-run threshold.

**4. The tester works in a git-free export, and the coder keeps the run's worktree.** The tester's files are an export of the run branch's HEAD (`git archive`) in a private directory outside the run's worktree folder, prepared the same way as the run's own so the pinned commands can run in it. It is not a git worktree, so `git worktree list` in the coder's tree does not show it and it has no link to the repository. The coder runs in the run's worktree as it does now, so the existing privilege snapshots, plan-immutability check and retry logic apply to it unchanged. Copying the tester's files over is enough for the merge, because the tester can only write test files: a path the coder also wrote is resolved in the tester's favour and reported.

Read isolation does not come from the working directory, which restricts nothing. The factory gives each role a read boundary through its harness: the coder's harness is told to deny reads of the tester's directory, and the tester's harness is told to deny reads of the run's worktree folder and the repository's own `.git`, using each harness's own permission mechanism and covering the subprocesses it starts. The factory checks at the start of a run, as it does for harness availability, whether each bound harness supports such a boundary. If either does not, every task in that run is built in sequence and the trace records why. The implementation adds tests in both directions that try to read a file in the other tree from a step and from a command the step starts. The boundary cannot be proved from outside a harness, so the plan and the trace say that the guarantee rests on the harness's own enforcement.

**5. Red runs in the tester's directory and does not wait for the coder.** The tester's tests are run against the task's starting commit in its own export as soon as the tester finishes, and the covered-scenario check runs there too, so a missing claim goes back to the tester while the coder keeps working. A red failure counts as a good red when a test fails, including when the failure is a missing module that the task's declared interface says it will create. A missing module or command that the declared interface does not name, or a pinned command that cannot start, is an environment error: the run stops for a person and the tester is not asked to retry. Green runs after the copy, in the run's worktree, with the pinned commands. The protected-test snapshot is taken at the copy, so the coder is bound from that point; until then it cannot touch the tests because it cannot read them.

**6. The interface is checked by the factory and not by an agent.** After the coder finishes, the factory checks that every declared path exists and contains each declared name as text. A miss fails the attempt with the path and name in the feedback, before any test runs. This is a coarse check on purpose: it catches an agent that picked another name, which is the main way blind tests and code disagree. It does not prove the signature.

**7. One retry limit per task, and a clean stop.** The task keeps the single retry limit that run-lifecycle requires. Every failed attempt, whether it is the tester's red failure or the coder's green failure, counts toward it, and when the limit is reached the task stops for a person. The `maxCalls` budget counts every call from both roles, so the saving is in time and not in calls. When a task stops, the factory aborts both roles, waits for their processes to end, restores the run's worktree to the task's starting commit with its untracked files removed, and deletes the tester's directory. The trace keeps only metadata: the roles and attempts, gate results, the number of files each role changed and their paths, and no file contents. The coder's unaccepted changes are not kept, so a later resume starts the task again from a clean tree.

**8. The invariant is reworded.** AGENTS.md and the README say "written by the tester from the plan, without sight of the implementation, and fixed before the coder's work is accepted". The sequential path still satisfies the older wording. The parallel path satisfies the new one: the tester has no implementation to see, and the tests are protected from the moment they are copied in.

### How each harness enforces the read boundary

Found by running both CLIs against a secret file in a second directory (Claude Code 2.1.354, Codex 0.179.0):

- **Claude Code** needs two settings together. A `--disallowedTools "Read(//<dir>/**)"` rule stops its file tools (Read, Grep) but not a command such as `python3 open()`. A `--settings` sandbox with `filesystem.denyRead: [<dir>]` stops commands at the operating-system level but not the Read tool. Both are passed for the step.
- **Codex** has no flag for read restrictions and rejects `-c permissions.*`. A layered profile file `<CODEX_HOME>/<name>.config.toml` selected with `--profile <name>` works: `default_permissions` with `":root" = "read"`, the directory set to `"deny"`, and the working directory writable. The factory writes one per step, named uniquely, passes `--profile` in place of `--sandbox`, and deletes it when the step ends. A resumed Codex thread keeps its first sandbox, so a step with a boundary always starts a new session.
- Both rely on an operating-system sandbox (`bwrap` on Linux, plus `socat` for Claude Code; built in on macOS). The adapter reports `canDenyRead()` by checking for them, and an adapter that does not report it is taken not to support the boundary, so the run is built in sequence.
- The tester works in a folder under `<data>/software-factory/testers/<repo>/`, beside and not inside the worktrees folder, so denying the worktrees folder to the tester does not deny it its own files. The export is made from a throwaway git index (not `git archive`), becomes a repository of its own, and links `node_modules` from the run's worktree when there is one.

## Risks / Trade-offs

- **Blind disagreement.** The tests and code can agree on the interface and still disagree on behavior or argument order. This is paid for with coder retries after the merge. Mitigation: the planner declares an interface only for tasks that add public surface; a project that finds the retries cost more than they save can remove the marker from its plan, or from the planner prompt.
- **Dependencies in the tester's directory.** If the pinned commands need installed dependencies or built outputs that are not in git, the red check in a fresh export fails for the wrong reason. Mitigation: the export is prepared the same way as the run's worktree, and a failure that is an environment error is reported as such and not counted as a good red (decision 5). To be confirmed against `createWorkspace` while implementing.
- **Read isolation depends on the harness.** If a bound harness cannot restrict reads, the run builds in sequence and loses the saving. The alternative, running in parallel without the boundary, would give up the guarantee, so it is not offered.
- **Opting out of the parallel path.** The interface guidance is in the core planner prompt and a project prompt cannot remove it. The supported way to keep a task sequential is to delete its `(interface: ...)` marker from the proposed plan before approving it. The plan gate shows each task's interface and the person may edit the plan there.
- **Wider loop change.** `runWorkItem` is the center of the factory. The parallel path is a new branch beside the old one, and tasks without an interface do not enter it, so the existing tests keep covering the old path.
- **Cost of one more role.** One more binding in the report and the configuration. It is optional and defaults to the reviewer's.
- **Old traces and prompts.** Handled in decisions 2 and 3; any other tool that reads trace names needs the same two-name handling.

## Migration Plan

1. Ship the rename and the tester role first, with the pipeline still sequential. Nothing changes for a project that does not set `roles.tester`.
2. Ship the interface marker and the parallel path next. Plans without markers behave as before, so nothing changes until the planner starts writing them.
3. The rollback is to stop writing interface markers. No stored data changes.

## Assumptions

Two points only affect prompt wording, so they are settled here and can be tuned later without a spec change:
- The planner declares an interface for every task that adds or changes something other code or tests import, as the planning requirement says. It leaves it out for tasks that only run commands or edit documents.
- The tester and the coder each receive the plan and their own task's interface. They do not receive the interfaces of other tasks; the plan's requirements and scenarios already describe the other tasks' behavior.
