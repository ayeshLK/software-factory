## 1. Core prompts

- [x] 1.1 In `src/prompts/core.ts`, rewrite `reviewer.review` to judge the diff against the work the input describes and its scenarios, to reject only for a missing behavior or unmet scenario, a defect or security problem in the changed code, or a file or mechanism the plan does not name, to put other points in `concerns`, and to name the task line, scenario or file each rejection rests on. Keep the JSON verdict instruction unchanged. Verified by prompt tests that claim `the-reviewer-rejects-only-for-the-task-and-its-scenarios/scope-guidance-in-the-core-layer` and `the-reviewer-rejects-only-for-the-task-and-its-scenarios/replacement-prompt-keeps-the-guidance`.
- [x] 1.2 In `src/prompts/core.ts`, add the scope guidance to the `coder` prompt for tasks and for follow-ups: no file, module or mechanism the plan does not name, no hardening the task does not ask for, no unrelated files, and a "Not in this task" sentence binds. Verified by a prompt test that claims `the-coder-is-told-to-stay-within-its-task/scope-guidance-in-the-core-layer` for both a task and a follow-up and with a prompt file that tries to replace the coder prompt.
- [x] 1.3 In `PLAN_CONTRACT` in `src/prompts/core.ts`, tell the planner to end a task description with "Not in this task: ..." when the requirements or design invite over-building, and to omit it otherwise. Verified by a prompt test that claims `planners-are-told-to-state-what-a-task-does-not-do/exclusion-guidance-in-the-core-layer` for both planners in both modes.

## 2. Docs

- [x] 2.1 In `docs/configuration.md`, in the prompts section, say what the core layer tells the reviewer, coder and planner about scope, and that points beyond the task reach a person as concerns.

## 3. Check

- [x] 3.1 Run `npm run ci` and `openspec validate --specs --strict`, and confirm the prompt hashes in the run trace still change only when the core text changes.
