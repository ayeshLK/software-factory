# Design

## Context

See proposal.md for the motivation. `report --all` (`src/cli.ts`) loads every run's events with `readEvents(runFiles(store, id).events)` and passes them to `aggregate()` in `src/trace/report.ts`, which derives first-pass rates, failures per gate and cost from factory events alone. The events already hold what the rules need:

- Coder and reviewer `step` events carry `role`, `harness`, `model`, `attempt`, `costUsd`, `taskId`, `versions.promptHashes` (by layer: `core`, `role`, `additions`, `input`) and `data.phase` (`verify`, `code`, `review`).
- Planner work is in `plan.attempt` (harness, model, prompt hashes) and `plan.step` events (cost); the planner kind (`openspec` or `builtin`) is in `plan.attempt` `data.planner`.
- `gate` events carry `gate`, `ok`, `taskId`, `attempt`.

## Goals / Non-Goals

**Goals:**
- Pure, testable rule functions over `RunData[]` with no I/O, sharing the unit and first-pass definitions with `aggregate()`.
- Output that a person can act on directly: what, why (numbers), where (file or setting), based on which runs.

**Non-Goals:**
- A JSON or control-plane form of suggestions (later; the pure result type makes it easy).
- Configurable thresholds.
- Knowing what the user's *current* configuration is: suggestions are derived from the trace, not by reading config.

## Decisions

1. **New module `src/trace/suggest.ts`.** Exports `suggest(runs: RunData[]): SuggestionReport` and `renderSuggestions(report): string`. `SuggestionReport` is either `{ status: "insufficient", needed: string }`, `{ status: "none" }` or `{ status: "some", suggestions: Suggestion[] }`. A `Suggestion` has `rule` (`low-first-pass` | `recurring-gate` | `prompt-change` | `cheaper-model`), `step`, `confidence` (`normal` | `low`), `message`, `evidence` (numbers as key/value), `runIds`, `target` (prompt file path and/or config snippet). Alternative: add to `aggregate()`. Rejected: the control-plane API returns `aggregate()` and must not change.
2. **Shared unit extraction.** Refactor the per-role unit logic inside `aggregate()` into an exported helper (`roleUnits(run)`) returning, per role step, a list of units `{ runId, taskId?, firstPass, ts, harness, model, promptHash }`. `aggregate()` uses it so its numbers are unchanged (existing tests guard this). Units: planner = run with a `plan-valid` gate (first pass if the first one is ok); reviewer-verify = task with a `red` gate (first pass if ok on attempt 1); coder = task with `task.done` (first pass if attempt 1); reviewer-review = task with a `review` gate (first pass if ok on attempt 1). The binding and prompt hash of a unit come from its first-attempt step event of the matching phase (planner: first `plan.attempt`).
3. **Gate-to-step map** (rule 2), fixed in the module:
   - planner: `plan-exists`, `plan-valid`, `plan-purpose`, `planner-plan-dir-only` → `planner.<openspec|builtin>.md` (planner kind from the run, `planner.openspec.md` if unknown)
   - reviewer-verify: `reviewer-verify-step`, `privilege-reviewer-verify`, `acceptance-tests-valid`, `red` → `reviewer.verify.md`
   - coder: `coder-step`, `spec-immutable`, `privilege-coder`, `verification`, `traceability`, `review`, `final-verification`, `final-traceability` → `coder.md`
   - reviewer-review: `review-verdict` → `reviewer.review.md`
   - An unmapped gate still gets a suggestion naming the gate, without a prompt file.
   Prompt paths are shown as `.software-factory/prompts/<file>` (the default project prompt directory).
4. **Prompt change detection** (rule 6). For each role step, order its units by timestamp; the unit's prompt key is `role` hash + `additions` hash (core and input are ignored). Split the sequence into maximal segments of equal key. For each boundary between two adjacent segments, compare the segments' first-pass rates when both have ≥ 3 units; report when |Δ| ≥ 20 points. The date shown is the first unit of the later segment.
5. **Cost share** (rule 7). Cost per role step = sum of `costUsd` over its `step` events of that phase (planner: `plan.step` events). Share = step cost / total reported cost over all those events. Events with no numeric cost are excluded and counted. If total reported cost is 0, the rule is not evaluated.
6. **Sufficiency.** A rule is "evaluable" when its minimum data exists: rule 1 and 7 need some role step with ≥ 5 units; rule 2 needs ≥ 3 runs; rule 6 needs some role step with ≥ 6 units. If none is evaluable → `insufficient` with the text "not enough run history yet: suggestions need at least 3 runs or 5 units of work for one role". Else no triggered rule → `none`.
7. **Output order and wording.** Suggestions are sorted by rule (1, 2, 6, 7) then by step. Low confidence suggestions are prefixed `[low confidence]`. Binding snippets are rendered as `"roles": { "<role>": { "harness": "...", "model": "..." } }` with the observed binding filled in and a comment to change it. No message ever mentions `policy` or `budgets`.
8. **CLI.** `report` gets a boolean `--suggest`. `report --suggest` implies `--all`. Given together with a run id, it exits 2 with a message saying suggestions cover all runs, rather than guessing which the user meant. Output is `renderAggregate(...)`, a blank line, `Suggestions:`, then `renderSuggestions(...)`. The `COMMANDS` usage becomes `report [<run>] [--all] [--suggest]`; README's command table is updated to match (a docs test checks the table lists every command).

## Risks / Trade-offs

- [Small samples mislead] → fixed minimums per rule and every suggestion shows its counts and run ids so a person can judge.
- [Correlation, not causation, in rule 6] → wording says "after", not "because of"; it shows both rates and the date.
- [Refactoring `aggregate()` could change existing numbers] → existing `test/trace.test.ts` and `test/control-plane.test.ts` cover it and must stay green unchanged.
- [Prompt path assumes the default project prompt directory] → if `risk.promptDir` is set, the path may differ; documented in `docs/configuration.md`.
- [Codex reports no cost] → rule 7 excludes and counts those calls; with only Codex history it does not trigger.

## Risk

low: read-only analysis of local run traces behind a new opt-in CLI flag; no change to run state, gates, approval, configuration schema, trace format or the control-plane API.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- Suggestions are for people using the factory on their own repositories; maintainer-facing suggestions are a later change.
- Runs are read from the repository's run store, the same set `report --all` reads.
- Thresholds (50% over ≥ 5 units; gate in ≥ 3 runs; ≥ 3 units per side and ≥ 20 points; ≥ 80% over ≥ 5 units and ≥ 50% of cost) are fixed starting values, not configuration.
- "Units" and "first pass" use today's aggregate report definitions.
- Existing `report` output (with and without `--all`) and the control-plane aggregate API stay unchanged.
- Suggestions are printed only; nothing is applied, and no suggestion proposes loosening approval policy or budgets.
- No model calls, and no reading of evidence files or session logs (metadata only).
- Prompt file paths in suggestions use the default project prompt directory `.software-factory/prompts/`.
- `report <run> --suggest` is rejected (exit 2) rather than guessing between one run and all runs.
- Risk is low.
