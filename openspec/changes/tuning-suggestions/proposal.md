# Proposal

## Why

People who use the factory have no help working out what to change in their own setup (role bindings, models, prompt files) when runs keep failing a gate or cost more than they need to. `report --all` shows first-pass rates, failures per gate and cost, but turning those numbers into a concrete change is left to the user. The run trace already holds the evidence, so the factory can point users at the setting or prompt file most likely to help, without ever changing anything itself.

## What Changes

- New `--suggest` option on `software-factory report`. It reads every run in the repository, prints the existing aggregate report, then a "Suggestions" section.
- Four fixed rules, computed from trace events only (no model calls, no evidence or session contents):
  1. **Low first-pass rate per role**: under 50% over at least 5 units of work; suggests another model or harness, or project context in the role's prompt file, with a per-binding breakdown when more than one binding appears.
  2. **Recurring gate failure**: a gate failing in at least 3 distinct runs; names the gate, the role responsible and that role's prompt file.
  3. **Prompt change effect**: when a role's `role` or `additions` prompt layer hash changes between runs, compares first-pass rate before and after (at least 3 units each side) and reports a move of 20 percentage points or more.
  4. **Cheaper model may do** (low confidence): first-pass rate at least 80% over at least 5 units and at least 50% of the reported cost; steps without cost are excluded and counted.
- Every suggestion carries its numbers, the run ids behind it, and the file or setting to change, with a snippet where one applies.
- With too little history for any rule, it prints "not enough run history yet" and what is needed; otherwise "no suggestions" when nothing triggers.
- `report` without `--suggest` and the control-plane API are unchanged. Nothing is ever applied automatically, and no suggestion loosens the approval policy or budgets.

## Capabilities

### New Capabilities
- `tuning-suggestions`: advisory, evidence-backed suggestions for tuning a user's factory setup, derived from the repository's run history.

### Modified Capabilities

(none)

## Impact

- Code: new module under `src/trace/` for the rules; `report` command in `src/cli.ts` (new `--suggest` flag, usage line in `COMMANDS`).
- Docs: README command table and `docs/configuration.md` (how to read and act on suggestions).
- Tests: `test/trace.test.ts` (or a new suggestions test file) with synthetic event logs; `test/cli.test.ts` for the flag.
- No new dependencies, no config schema change, no change to run state, gates or the trace format.

## Requirements Brief

**Request type:** feature

**Who it is for:** people who use the factory on their own repositories (maintainer-facing suggestions are later).

**Desired outcome:** after some runs, a user can ask the factory what to change in their own setup (role bindings, models, prompt files) and get specific, evidence-backed suggestions from their own run history instead of reading raw `report` numbers.

**How it is used:** `software-factory report --suggest` reads all runs in the repository and prints suggestions after the existing aggregate report. Plain `report` is unchanged.

**Expected behaviour, four rules, all from trace events only.** Each suggestion shows the numbers behind it, the run ids it is based on, and the file or setting to change, with a ready-to-paste snippet where one applies.

1. Low first-pass rate per role (rule 1): a role step (planner, reviewer-verify, coder, reviewer-review) is accepted first time in under 50% of at least 5 units. Suggest trying another model or harness for that role, or adding project context to that step's prompt file (for example `.software-factory/prompts/coder.md`). When more than one harness/model appears for the role, show the rate per binding.
2. Recurring gate failure (rule 2): one gate fails in at least 3 different runs. Name the gate and the responsible role, and suggest that role's prompt file (for example `red` and `acceptance-tests-valid` to `reviewer.verify.md`; `verification`, `traceability` and `review` to `coder.md`; plan gates to the planner prompt).
3. Prompt change effect (rule 6): when the role or additions prompt layer for a role changed between runs, compare its first-pass rate before and after (at least 3 units each side). If it moved by 20 percentage points or more, report that it rose or dropped, with the date and both rates. Core and per-task input layer changes are ignored.
4. A cheaper model may do (rule 7): a role has a first-pass rate of at least 80% over at least 5 units and accounts for at least 50% of reported cost. Suggest trying a cheaper model, marked low confidence. Steps without cost (Codex) are excluded, and their count is shown.

**Too little history:** if no rule has enough data, print "not enough run history yet" with what is needed; otherwise print "no suggestions" when nothing triggers.

**In scope:** the four rules, the `--suggest` flag, user docs (`docs/configuration.md`, README), and tests with synthetic event logs.

**Non-goals:** never applies a suggestion (print only); never suggests loosening approval policy or budgets; no reading of evidence files, session logs or any file content, and no model calls; no `serve` dashboard view yet; no maintainer-facing suggestions; rules 3, 4 and 5 from the brainstorm (retry exhaustion, budget stops, retry session mode) are out.

**Assumptions:** runs are read from the repository's run store (same as `report --all`); the thresholds are fixed starting values, not configuration; "first pass" uses today's aggregate definitions; existing `report` output and the control-plane API stay unchanged; risk is low (read-only analysis of local data plus one CLI flag).
