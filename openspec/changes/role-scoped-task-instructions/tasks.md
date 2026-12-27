# Tasks

## 1. Directions per role

- [x] 1.1 Parse `[coder]` and `[tester]` lines into the plan, with the problems the spec lists, and show them at the plan gate; verify with tests for each planning scenario, including a plan without tags
- [x] 1.2 Give each role its own directions in the inputs for coder, tester, supersede and task review; verify with tests that each input holds only what its role should see
- [x] 1.3 Tell the planner about role lines and design-decided behavior, and document the lines in `docs/configuration.md`; verify with a core-layer test

## 2. Tester

- [x] 2.1 Make the tester's directions binding and ask for the file and line list, and drop "scenarios only" from `tester.verify.md`; verify with a prompt test

## 3. Reviewer

- [x] 3.1 Read `design.md` into the plan and add it to the task and merge review inputs; verify with a test of each input
- [x] 3.2 Add the binding-design, rejection-reason and report-everything rules to the reviewer's core layer; verify with a core-layer test
- [x] 3.3 Make `trusted` the default for `followUp.comments` and update `docs/follow-up.md` and `docs/configuration.md`; verify with config, loosening and follow-up tests

## 4. Checks

- [x] 4.1 Run the tester and reviewer evals in design.md and record the results
- [x] 4.2 Run `openspec validate role-scoped-task-instructions --strict` and `npm run ci`
