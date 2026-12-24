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

**3. Gate and step names change, and readers accept both.** New runs record `tester-verify` and `privilege-tester-verify`. The tuning report, the dashboard and traceability code that read old traces treat `reviewer-verify` and `privilege-reviewer-verify` as the tester's. Renaming without that would split each project's history into two halves.

**4. The tester works in a second worktree, and the coder keeps the run's worktree.** The tester gets a detached worktree at the run branch's HEAD, set up like the run's own so the pinned commands can run in it. The coder runs in the run's worktree as it does now, so the existing privilege snapshots, plan-immutability check and retry logic apply to it unchanged. Giving both a fresh worktree would have meant moving all of that. Copying the tester's files over is enough for the merge, because the tester can only write test files: a path the coder also wrote is resolved in the tester's favour and reported. A git merge would have added conflict handling for no benefit.

**5. Red runs in the tester's worktree and does not wait for the coder.** The tester's tests are run against the task's starting commit in its own worktree as soon as the tester finishes. If they pass, the tester retries while the coder carries on, which is the source of the time saving. Green runs after the copy, in the run's worktree, with the pinned commands. The protected-test snapshot is taken at the copy, so the coder is bound from that point. While it works, it cannot touch the tests because it never sees them.

**6. The interface is checked by the factory and not by an agent.** After the coder finishes, the factory checks that every declared path exists and contains each declared name as text. A miss fails the attempt with the path and name in the feedback, before any test runs. This is a coarse check on purpose: it catches an agent that picked another name, which is the main way blind tests and code disagree. It does not prove the signature.

**7. Retries are counted per role, and the budget is shared.** The tester's retries and the coder's retries each have the task's limit; a test failure after the merge counts as the coder's attempt. The `maxCalls` budget counts every call from both roles, so the saving is in time and not in calls. When either role runs out of retries the task stops for a person and the other role's work is kept in the trace but not applied.

**8. The invariant is reworded.** AGENTS.md and the README say "written by the tester from the plan, without sight of the implementation, and fixed before the coder's work is accepted". The sequential path still satisfies the older wording. The parallel path satisfies the new one: the tester has no implementation to see, and the tests are protected from the moment they are copied in.

## Risks / Trade-offs

- **Blind disagreement.** The tests and code can agree on the interface and still disagree on behavior or argument order. This is paid for with coder retries after the merge. Mitigation: the planner declares an interface only for tasks that add public surface; a project that finds the retries cost more than they save can remove the marker from its plan, or from the planner prompt.
- **Dependencies in the tester's worktree.** If the pinned commands need installed dependencies or built outputs that are not in git, the red check in a fresh worktree fails for the wrong reason. Mitigation: the tester's worktree is prepared the same way as the run's, and a red failure that is an infrastructure error (command missing, module not found) is reported as such and not counted as a good red. To be confirmed against `createWorkspace` while implementing.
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
