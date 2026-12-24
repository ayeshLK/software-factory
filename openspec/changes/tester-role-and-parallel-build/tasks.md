## 1. The tester role

- [ ] 1.1 Add `tester` to `AgentRole`, the role registry and the privilege rules in `src/schemas/config.ts`, `src/roles/registry.ts` and `src/roles/privilege.ts`: tests only for the tester, nothing for the reviewer
- [ ] 1.2 Add the optional `roles.tester` binding that falls back to the reviewer's, with the merge-per-role behavior, the config schema, the loosening check and the unavailable-harness report
- [ ] 1.3 Rename the core prompt `reviewer.verify` to `tester.verify` in `src/prompts/core.ts` and `assets/prompts/`, keep reading a project's `reviewer.verify.md` when there is no `tester.verify.md`, and record that in the trace
- [ ] 1.4 Run the verify and supersede phases as the tester in `src/pipeline/loop.ts`, with gate names `tester-verify` and `privilege-tester-verify`
- [ ] 1.5 Make the tuning report, the dashboard and the trace readers count the historical gate names `reviewer-verify`, `reviewer-verify-step` and `privilege-reviewer-verify` as the tester's, and update the suggestion text to `tester.verify.md`
- [ ] 1.6 Move test-file conflict resolution and the restated-request input in follow-up rounds to the tester, and update their prompts
- [ ] 1.7 Test the role: privilege violation by the tester and by the reviewer, binding fallback and override, the old prompt file name, old trace names in the report, and mixed history in which two old failures and one new failure reach the three-run threshold together

## 2. Interface markers in plans

- [ ] 2.1 Parse and record `(interface: <path> exports <name>, ...; ...)` in `src/planning/format.ts`, in any order with `depends` and `covers`, and reject malformed markers and markers on verification-only tasks
- [ ] 2.2 Add the interface guidance to the core planner prompt and show a task's interface in the plan summary at the plan gate
- [ ] 2.3 Pass a task's interface to the tester and the coder inputs
- [ ] 2.4 Test parsing, rejection, the plan summary and the planner prompt's core-layer guidance

## 3. Parallel build

- [ ] 3.1 Add helpers in `src/workspace/git.ts` to export the run branch's HEAD into a private directory outside the run's worktree folder (no git worktree, no repository link), prepared the same way as the run's own, and confirm the pinned commands can run in it
- [ ] 3.1a Add a per-harness read boundary for Claude Code and Codex that denies each role the other's directory (and the tester the run's worktree folder and `.git`), covering subprocesses, check at the start of a run whether each bound harness supports it, and build the whole run in sequence with a trace reason when one does not
- [ ] 3.2 Add the parallel path to `runWorkItem` for a task with an interface, beside the sequential path: the tester in its export and the coder in the run's worktree, started together, with the abort signal reaching both
- [ ] 3.3 Run the red check and the covered-scenario check in the tester's export as soon as the tester finishes, send non-discriminating tests and missing claims back to the tester while the coder keeps working, count a missing module named by the declared interface as a good red, and stop the run for a person on any other missing module or command
- [ ] 3.4 After the coder finishes, check the declared interface paths and names, fail the attempt with the missing path and name, then copy the tester's files into the run's worktree and snapshot them as protected
- [ ] 3.5 Resolve a path written by both in the tester's favour and report it, run the pinned commands and acceptance tests on the merged tree, and send failures to the coder with retries counted against it
- [ ] 3.6 Count calls from both roles in the budget and every red or green failure against the task's single retry limit; when the task stops, abort both roles, wait for their processes, restore the run's worktree to the task's starting commit with untracked files removed, delete the tester's directory, and record only metadata in the trace
- [ ] 3.7 Keep tasks without an interface, verification-only tasks and follow-up rounds on the sequential path
- [ ] 3.8 Test the parallel path with the fake harnesses: both roles start from the same commit and cannot see each other's files, red before the coder finishes, a declared export missing, a clean merge, tests failing after the merge, the same path written by both, an abort during the run, a limit of two with one red and one green failure, a declared module absent at the starting commit against an unrelated missing dependency, a missing claim returned to the tester while the coder continues, a read of the other tree in both directions refused (from a step and from a command), a harness that cannot restrict reads, and a task without an interface

## 4. The invariant and the docs

- [ ] 4.1 Reword the invariant in AGENTS.md and the README to "written by the tester from the plan, without sight of the implementation, and fixed before the coder's work is accepted"
- [ ] 4.2 Update `docs/configuration.md` (the tester binding, the interface marker, when a task runs in parallel, and removing a marker at the plan gate to keep a task sequential) and `docs/first-run.md` (roles table and the first-run description)
- [ ] 4.3 Check `test/docs.test.ts` and the other tests that claim the scenarios of the modified requirements, and update the claim ids for the requirements that were removed and re-added
- [ ] 4.4 Run `npm run ci` and `openspec validate --specs --strict`
