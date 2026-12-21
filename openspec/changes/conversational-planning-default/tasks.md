## 1. Planning mode selection

- [x] 1.1 Add the `planning` configuration section with `mode` (`"interactive"` | `"headless"`, default `"interactive"`), merged by section, and document it in the configuration reference; verified by config tests for the default, a valid value, an invalid value naming `planning.mode`, and by `test/docs.test.ts` passing (depends: none)
- [x] 1.2 Resolve the planning mode in the CLI and orchestrator: add `--headless`, reject `--interactive --headless`, inject terminal detection through `CliEnv` (real entry point uses stdin/stdout TTY), apply flag > config > default, error on `--interactive` without a terminal, fall back to headless with a notice and a `plan.mode` trace event otherwise, apply the same fallback on re-plan, and update help text and README usage; verified by CLI tests for every scenario in "Conversational planning by default" and "Headless fallback without a terminal", with the existing CLI tests passing unchanged (depends: 1.1)

## 2. Discovery-first planner prompts

- [x] 2.1 Rewrite the interactive planner rules in the core layer to require read-only exploration, classification as feature/improvement/bug fix, conversation until expectations are clear, a written requirements brief and explicit user confirmation before writing under `openspec/`, with the confirmed brief recorded as `## Requirements Brief` in `proposal.md`; update the headless rules to forbid questions and require classification and an assumed brief; verified by prompt tests for the scenarios in "Requirements discovery before writing the plan" (depends: none)
- [x] 2.2 Add the elicitation guidance to `assets/prompts/planner.builtin.md` and `assets/prompts/planner.openspec.md`: type-specific questions, play-back, concrete options with a recommended default, edge cases and failure modes, the problem behind the solution, and proactive suggestions; verified by a prompt test for "Elicitation guidance for the planner" covering both planners and by `npm run license:check` (depends: 2.1)

## 3. Requirements brief in the plan

- [ ] 3.1 Parse an optional `## Requirements Brief` section from `proposal.md` into an optional `brief` on the plan and show it in the plan-gate summary after the purpose; verified by planning-format tests for plans with and without a brief, a plan-gate summary test, and the planner conformance fixtures still passing (depends: none)
