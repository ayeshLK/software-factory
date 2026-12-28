# Tasks

## 1. Plan and approve a title

- [x] 1.1 Tell both planners to write the title, read it into the plan as `title` or `titleProblem`, show it first in the plan gate summary, ask for one through `titleNeeded` on the approval request and `title` on the decision when the plan has none that can be used, save the approved title as `title` on the run, and describe this in `docs/configuration.md`; verify with tests of each scenario. `usableTitle` takes the text or `undefined` and returns an object with either `title` or `problem`. Not in this task: checking the style rules, a setting for the limit, writing a typed title into the plan files, and showing the title on the dashboard or in `status`. (depends: none) (covers: a-plan-can-carry-a-title, an-unusable-title-does-not-fail-the-plan, the-title-is-visible-at-the-plan-gate, planners-are-told-to-write-a-title, a-missing-title-is-asked-for-at-plan-approval, the-approved-title-is-saved-with-the-run) (interface: src/planning/title.ts exports usableTitle, MAX_TITLE; src/planning/format.ts exports parsePlanDir; src/approval/channel.ts exports CliChannel; src/approval/plan-gate.ts exports planGate, summarizePlan; src/verify/approval.ts exports approvePlan)
  - [tester] Load `src/planning/title.ts` with a static import and do not use `vi.mock`.
  - [tester] Test the approval scenarios through `planGate` with a real `CliChannel` on in-memory streams, and assert the exact saved title and how many times the question appears in the output.
  - [tester] Keep the tests portable between macOS and Linux: no GNU-only commands, and no comparison of a temporary path with its resolved form.

## 2. Show the title

- [ ] 2.1 Show the run's saved `title` on the card, in the detail panel heading and in `status`, return it as `title` in the run list, search it with the keyword filter, and update `docs/control-plane.md`; verify with tests of each scenario. Not in this task: editing a title from the dashboard, titles for older runs, and changes to decision dialogs or pull request titles. (depends: 1.1) (covers: run-list-api, run-cards, keyword-filter, approved-title-in-the-detail-panel, status-shows-the-run-s-title) (interface: src/trace/events.ts exports summarizeRun; src/control-plane/board.ts exports boardLogic; src/control-plane/page.ts exports dashboardScript)
  - [tester] Do not use `vi.mock`; run the dashboard script in `node:vm` as the existing panel tests do, and assert the exact text of the card title and the heading.
  - [tester] For a run without a title, compare whole `status` lines with today's output, not only the absence of a title.
  - [tester] Keep the tests portable between macOS and Linux: no GNU-only commands, and no comparison of a temporary path with its resolved form.
