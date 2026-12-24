## Why

The reviewer role does four jobs: it writes the acceptance tests, decides which old tests the plan retires, reviews the diff, and filters pull request comments. The first two are test authorship and the last two are judgment, but they share one binding and one prompt set. Tests are also written first and the coder waits for them, although the tester needs only the plan, so every task pays for the two steps one after the other.

## What Changes

- Add a `tester` role. It takes over the reviewer's verify phase (writing acceptance tests) and supersede phase (retiring tests the plan makes obsolete). The reviewer keeps the diff review and the comment filter, and loses its permission to write test files.
- `roles.tester` is optional configuration; without it the tester uses the reviewer's binding, as the publisher does. The prompt `reviewer.verify` becomes `tester.verify`; a project prompt file under the old name keeps working.
- Plan tasks can declare an interface with a new `(interface: ...)` marker: the files and exported names the task's code will have. The planner is told to write one whenever a task creates or changes a public surface.
- A task that declares an interface builds its tests and its code in parallel, each in its own directory cut from the same commit, and each reading only the plan, with a read boundary enforced through the harness. A task without an interface keeps today's order: tester, then coder.
- Replace "the tests fail before the coder runs" with two checks: the tests fail against the task's starting commit (red), and the tests pass against the merged tests and code (green).
- Reword the invariant "acceptance tests are written by the reviewer before the coder runs" to "written by the tester from the plan, without sight of the implementation, and fixed before the coder's work is accepted". This touches AGENTS.md, the README and the specs.
- Follow-up rounds on an open pull request stay sequential. They only take the tester rename.

**BREAKING**: the reviewer can no longer write test files. A project that pointed a tuning suggestion or prompt at `reviewer.verify` sees them under `tester` after this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `role-execution`: the tester is a role with its own optional binding and privilege, and the reviewer becomes read-only.
- `verification-gates`: red and green are checked against the base commit and the merged result; test ownership moves to the tester; tests and code can be built in parallel.
- `planning`: tasks can declare an interface, and the planner is told when to write one.
- `pr-follow-up`: follow-up builds, test conflicts and comment restatements name the tester.
- `tuning-suggestions`: the `reviewer-verify` step and its prompt are reported as the tester's.

## Impact

- Code: `src/schemas/config.ts`, `src/roles/registry.ts` and `privilege.ts`, `src/pipeline/loop.ts` (the largest change, since it assumes one working tree), `src/pipeline/prompts.ts`, `src/prompts/core.ts`, `assets/prompts/`, `src/planning/format.ts`, `src/workspace/git.ts` for the tester's export, and the tuning report.
- Docs: AGENTS.md, README.md, `docs/configuration.md`, `docs/first-run.md`.
- Budgets: the number of agent calls is unchanged. Wall-clock time for a task drops from tester plus coder to the slower of the two when the interface is declared and the two agree.
- Risk: a task whose tests and code disagree on a name fails at the merge instead of while writing. The interface marker and the sequential fallback exist to keep that rare.
