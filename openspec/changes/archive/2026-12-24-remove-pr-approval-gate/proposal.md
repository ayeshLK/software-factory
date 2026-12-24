## Why

Opening a pull request changes nothing on the base branch, so asking a person to approve it puts the gate in the wrong place. The real human gate is merging the pull request, and the factory never merges. Today, after the final checks pass, the `policy` table can hold a run in `awaiting_human` until one or two named people approve opening the pull request (and the plan-archive pull request goes through the same gate). This adds friction without adding safety, so the gate, and the `policy` setting that exists only to drive it, are removed.

## What Changes

- **BREAKING** The `policy` configuration section is removed. A user or project configuration file that still sets `policy` fails to load with an error that names the file and says the setting was removed and should be deleted.
- After a run's final verification and traceability checks pass, the factory computes and records the effective risk, drafts the pull request text and opens the pull request without asking anyone and without entering `awaiting_human`.
- `archive-plan` opens the archive pull request without asking anyone, after its existing check that the run's pull request is merged.
- Code that only served the ship gate is removed: the policy lookup, multi-reviewer approval collection, the advisory summary at ship, and the `ship` approval kind.
- `init`'s starter file no longer writes `policy`; the plan gate's loosening comparison no longer covers `policy` (risk settings and budgets are still compared).
- README and `docs/configuration.md` drop the approval policy section and examples.
- Unchanged: the mandatory human plan gate, the factory never merging, final checks that block a run in `awaiting_human` (with the existing approve, re-check and reject paths), and risk computed from facts, recorded in the trace and shown in the pull request description.

## Impact

- Specs: `approval-policy` (policy table, distinct reviewers, advisory, ship request text, archive policy and loosening requirements), `layered-configuration`, `plan-archival`, `workspace-shipping`, `prompt-layering`.
- Code: `src/approval/ship-gate.ts`, `src/approval/policy.ts`, `src/approval/channel.ts`, `src/orchestrator/archive-plan.ts`, `src/orchestrator/drive.ts`, `src/schemas/config.ts`, `src/config/load.ts`, `src/config/loosening.ts`, `src/cli.ts`.
- Docs: `README.md`, `docs/configuration.md`, with `test/docs.test.ts` adjusted.
- Users: every existing configuration file that sets `policy` must delete it before the next run.

## Requirements Brief

**Type:** Improvement. It removes the human approval gate in front of opening a pull request.

**Problem:** Opening a PR doesn't change anything, so asking a person to approve it is the wrong place for a gate. The real human gate is merging the PR, and the factory never merges.

**Desired outcome:** Once a run's final checks pass, the factory opens the pull request straight away, whatever the risk. The plan-archive PR (`archive-plan`) also opens without asking anyone.

**In scope**
1. Run ship gate: after the final verification and traceability checks pass, the factory computes the effective risk, records it in the trace, drafts the PR text and opens the PR. It does not enter `awaiting_human` and it asks no one.
2. Archive PR: after the existing check that the run's PR is merged, the factory computes the risk and opens the archive PR without asking anyone.
3. The `policy` setting is removed from the config schema, the `init` starter file and the "loosened configuration" comparison. If a user or project config file still contains `policy`, loading fails with an error that names the file and says the setting has been removed and should be deleted.
4. Code that only served the gate is removed: the policy lookup, the multi-reviewer approval collection, the advisory summary at ship and the `ship` approval kind.
5. Docs: README, `docs/configuration.md` (Approval policy section, examples, archive paragraph) and the starter text are updated.
6. Specs: `approval-policy` is updated (policy table, distinct reviewers, "ship request shows the PR text", "archive follows the policy" and the policy part of "loosened configuration" are removed or replaced by "PR opens without a human once the final checks pass"); other capability specs that mention a ship approval get the same treatment.

**Unchanged (protected from regression)**
- Every plan still needs a human approval before any code is written.
- A run never merges anything. It stops at an opened PR, or leaves the branch in place when there is no remote.
- If the final checks fail, nothing is opened and the run waits in `awaiting_human`. The existing approve, re-check and reject paths stay as they are.
- Risk is still computed from facts, recorded in the trace and shown in the PR description. Nothing extra is added for high risk.
- Loosening warnings for risk settings and budgets stay.

**Out of scope:** any new merge-time gate, PR labels or reviewer assignment, and changes to PR text drafting.

**Assumptions**
- An older run already sitting in `awaiting_human` for a ship approval resumes as normal when someone runs `approve`, and then opens the PR without asking.
- The `config.loosened` trace event stays for the remaining settings.
- This is a behaviour change, so the PR type is `feat:`. Risk is high: it removes an approval gate and makes a breaking config change.
