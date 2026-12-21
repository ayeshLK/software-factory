## Why

Today `software-factory run "<request>"` plans headlessly: the planner turns a one-line request into a spec on its own assumptions, and even the opt-in `--interactive` mode is told to ask as little as possible. Plans therefore often miss what the person actually expected. The planner should first hold a real requirements conversation — understand whether this is a feature, an improvement or a bug fix, play its understanding back, offer options and suggestions, surface edge cases — and only write the spec once the person has confirmed a clear picture. That conversation should be the default way the factory plans, not an opt-in.

## What Changes

- **BREAKING (default behaviour):** `run` plans conversationally by default when a terminal is attached. A new `--headless` flag and a new `planning.mode` configuration setting (`"interactive"` | `"headless"`, default `"interactive"`) select the old behaviour. `--interactive` stays and forces conversational planning.
- Graceful fallback: when no terminal is attached (CI, pipes, automated tests) and conversational planning was not forced by flag, the run plans headlessly, prints a notice and records the mode used and the reason in the trace. `--interactive` without a terminal is a usage error. `--interactive` together with `--headless` is a usage error.
- Discovery before planning: the core interactive planner rules now require the planner to explore the repository, classify the request (feature, improvement, bug fix), converse with the user until the expectations are clear, present a written requirements brief, and wait for the user's explicit confirmation before writing anything under `openspec/`.
- Elicitation guidance in the planner role prompts: type-specific questions (bug: reproduction, expected vs actual, regression scope; feature: who it is for, outcome, non-goals; improvement: current pain, how "better" is measured) and general techniques (play back understanding, concrete options with a recommended default, edge cases and failure modes, the problem behind the stated solution, proactive suggestions the user may accept or decline).
- The confirmed brief is kept in the plan as an optional `## Requirements Brief` section of `proposal.md`; the plan gate shows it when present. Headless plans write a brief marked as assumed.
- Out of scope (follow-up change): the factory running the discovery conversation itself in its own terminal loop instead of handing the terminal to the harness.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `planning`: conversational planning becomes the default mode, with flag/config selection and a graceful no-terminal fallback; the planner must hold a discovery conversation and get a confirmed requirements brief before writing the plan; the plan carries the brief and the plan gate shows it.

## Impact

- `src/cli.ts` (flags, mode resolution, terminal detection injected through `CliEnv`, help text), `src/orchestrator/drive.ts` (mode resolution on re-plan, notice, trace event).
- `src/schemas/config.ts` (`planning.mode`), `docs/` configuration reference and README usage.
- `src/prompts/core.ts` (interactive and headless planner rules), `assets/prompts/planner.builtin.md`, `assets/prompts/planner.openspec.md`.
- `src/planning/format.ts`, `src/schemas/plan.ts` (optional brief), `src/approval/plan-gate.ts` (summary shows brief).
- Tests: `test/cli.test.ts`, `test/prompts.test.ts`, `test/planning-format.test.ts`, `test/approval.test.ts`, `test/config-layers.test.ts`, `test/docs.test.ts`.
- No new dependencies. Existing scripts that run `run` without a terminal keep working (headless fallback with a notice).
