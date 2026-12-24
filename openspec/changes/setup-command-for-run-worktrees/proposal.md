## Why

A run's worktree is a fresh checkout, so it has no installed dependencies. In a Node project that means no `node_modules`, and the pinned `build`, `typecheck` and `test` commands cannot run there. The tester's directory is exported from the worktree and only links `node_modules` when the worktree already has one, so in a parallel task the red check ran `tsc` where it did not exist. It stopped as "build could not run", twice, even after the person approved a retry. The only install that happened was the coder's own `npm ci`, running at the same moment and killed half way when the red check stopped the run.

Nothing in the plan says how to prepare the worktree, so every run in a repository that needs an install depends on the coder doing it, at a time the tester cannot rely on.

## What Changes

- A plan can declare one setup command in a `## Setup` section of `design.md`, written like a verification command, for example `- install: \`npm ci\``. It is shown at the plan gate with the verification commands, the person can edit it there, and it is pinned in the run when the plan is approved. It is not a verification command and is not run as one.
- After the plan is approved and before the first task, the factory runs the setup command once in the run's worktree with the same allow-listed environment and time limit as the other pinned commands. It records the outcome in the run so a resume does not run it again.
- If the command fails, times out, or leaves anything behind that git would track or show as untracked, the run stops for a person with a fixed reason and the output goes to an evidence file. `approve` runs the setup again.
- The tester's export links the worktree's `node_modules` after setup, so the red check sees the installed tools.
- When a pinned command in the red check fails because a tool is missing, the stop reason says that a tool the command needs is missing from the tester's directory and points at the plan's setup command, instead of "could not run".
- Planners are told to declare a setup command when the repository needs one to build, and to leave it out when it does not.
- Unchanged: the verification commands and how they are approved; the plan being fixed once approved; prompt files and configuration files cannot set or change the setup command; a run still never merges anything.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: a plan can declare a setup command, the plan gate shows it, and planners are told when to declare one.
- `workspace-shipping`: a run's worktree is set up once before its first task, with the failure and the left-behind-files rules.
- `verification-gates`: the tester's export carries the worktree's dependencies, and a missing tool in the red check is reported as missing dependencies.

## Impact

- Code: `src/schemas/plan.ts` and `src/planning/format.ts` (the optional setup), `src/schemas/run.ts` and `src/verify/approval.ts` (pin it), `src/approval/plan-gate.ts` (show it), a new setup step in `src/workspace/` called from `src/orchestrator/drive.ts` before the first task, `src/workspace/export.ts` and `src/pipeline/parallel.ts` (`classifyRed`), and the planner prompt in `src/prompts/core.ts`.
- Docs: `docs/` pages that describe the plan format and the pinned commands, and `AGENTS.md` is unaffected.
- Tests: plan parsing, the plan gate, the setup step (success, failure, timeout, files left behind, resume), the export, and `classifyRed`, all with fake commands and a throwaway repository.
- Users: plans without a `## Setup` section behave as before. A repository that needs an install gains a one-line addition to its plans.
