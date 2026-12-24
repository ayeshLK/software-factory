## 1. The tester role

- [ ] 1.1 Add `tester` to `AgentRole`, the role registry and the privilege rules in `src/schemas/config.ts`, `src/roles/registry.ts` and `src/roles/privilege.ts`: tests only for the tester, nothing for the reviewer
- [ ] 1.2 Add the optional `roles.tester` binding that falls back to the reviewer's, with the merge-per-role behavior, the config schema, the loosening check and the unavailable-harness report
- [ ] 1.3 Rename the core prompt `reviewer.verify` to `tester.verify` in `src/prompts/core.ts` and `assets/prompts/`, keep reading a project's `reviewer.verify.md` when there is no `tester.verify.md`, and record that in the trace
- [ ] 1.4 Run the verify and supersede phases as the tester in `src/pipeline/loop.ts`, with gate names `tester-verify` and `privilege-tester-verify`
- [ ] 1.5 Make the tuning report, the dashboard and the trace readers count `reviewer-verify` and `privilege-reviewer-verify` from earlier runs as the tester's, and update the suggestion text to `tester.verify.md`
- [ ] 1.6 Move test-file conflict resolution and the restated-request input in follow-up rounds to the tester, and update their prompts
- [ ] 1.7 Test the role: privilege violation by the tester and by the reviewer, binding fallback and override, the old prompt file name, old trace names in the report

## 2. Interface markers in plans

- [ ] 2.1 Parse and record `(interface: <path> exports <name>, ...; ...)` in `src/planning/format.ts`, in any order with `depends` and `covers`, and reject malformed markers and markers on verification-only tasks
- [ ] 2.2 Add the interface guidance to the core planner prompt and show a task's interface in the plan summary at the plan gate
- [ ] 2.3 Pass a task's interface to the tester and the coder inputs
- [ ] 2.4 Test parsing, rejection, the plan summary and the planner prompt's core-layer guidance

## 3. Parallel build

- [ ] 3.1 Add helpers in `src/workspace/git.ts` to create and remove the tester's detached worktree at the run branch's HEAD, prepared the same way as the run's own, and confirm the pinned commands can run in it
- [ ] 3.2 Add the parallel path to `runWorkItem` for a task with an interface, beside the sequential path: the tester in its worktree and the coder in the run's worktree, started together, with the abort signal reaching both
- [ ] 3.3 Run the red check in the tester's worktree as soon as the tester finishes, treat infrastructure failures as errors rather than good reds, and send non-discriminating tests back to the tester while the coder keeps working
- [ ] 3.4 After the coder finishes, check the declared interface paths and names, fail the attempt with the missing path and name, then copy the tester's files into the run's worktree and snapshot them as protected
- [ ] 3.5 Resolve a path written by both in the tester's favour and report it, run the pinned commands and acceptance tests on the merged tree, and send failures to the coder with retries counted against it
- [ ] 3.6 Count calls from both roles in the budget, keep per-role retries, stop the task for a person when either role runs out, and remove the tester's worktree on every exit path
- [ ] 3.7 Keep tasks without an interface, verification-only tasks and follow-up rounds on the sequential path
- [ ] 3.8 Test the parallel path with the fake harnesses: both roles start from the same commit and cannot see each other's files, red before the coder finishes, a declared export missing, a clean merge, tests failing after the merge, the same path written by both, an abort during the run, and a task without an interface

## 4. The invariant and the docs

- [ ] 4.1 Reword the invariant in AGENTS.md and the README to "written by the tester from the plan, without sight of the implementation, and fixed before the coder's work is accepted"
- [ ] 4.2 Update `docs/configuration.md` (the tester binding, the interface marker, when a task runs in parallel) and `docs/first-run.md` (roles table and the first-run description)
- [ ] 4.3 Check `test/docs.test.ts` and the other tests that claim the scenarios of the modified requirements, and update the claim ids for the requirements that were removed and re-added
- [ ] 4.4 Run `npm run ci` and `openspec validate --specs --strict`
