## Context

`shipGate` (`src/approval/ship-gate.ts`) runs the final checks, computes the effective risk, looks up `config.policy` with `actionFor`/`humansRequired`, and when the action is not `auto` moves the run to `awaiting_human` and calls `collectApprovals` before `ship()`. `archivePlan` (`src/orchestrator/archive-plan.ts`) does the same for the archive pull request. `policy` is a required config section, and nothing else uses it. The person who merges the pull request is the real gate, so this approval is removed.

## Decisions

- **Ship gate becomes "check, record, open".** After the final checks pass, `shipGate` computes the risk, appends the `risk` event (declared, computed and effective risk plus the reasons, with no `action` field), drafts the PR text and calls `ship()`. It never calls the channel and never moves to `awaiting_human` on the success path. The `rejected` result variant and the `action` field are dropped from `ShipGateResult`. The blocked path (final checks fail → `awaiting_human`, resumeTo `building`) stays as it is.
- **Archive PR is the same.** `archivePlan` computes and records the risk, then opens the PR. It never asks anyone.
- **Removed code.** `src/approval/policy.ts` is deleted, along with `collectApprovals`, the `advisory` input and `AdvisorySummary` if nothing else uses them, the `"ship"` member of `ApprovalKind`, `ApprovalAction`, and the prompt-diff excerpt that was built only for the approver. The PR diff on the forge shows prompt changes to the person merging.
- **Rejecting `policy` explicitly.** The config schema drops `policy`. Zod strips unknown keys without saying so, so `src/config/load.ts` checks each layer's raw JSON before merging. If a layer has a top-level `policy` key, loading throws an error naming that file, for example: `<file>: "policy" was removed (pull requests now open without an approval; the merge is the gate). Delete it.` Only this key gets the check. The schema does not become strict for other unknown keys, because that would be an unrelated behaviour change.
- **Loosening.** `src/config/loosening.ts` drops the policy comparison and the action ordering. Risk and budget comparisons are unchanged.
- **CLI output.** `init` stops writing `policy`, and its hint stops mentioning "the approval policy". Run output that printed the policy action stops doing so but still prints the effective risk.
- **Old runs.** A run already in `awaiting_human` with `resumeTo: "shipping"` resumes through `approve` as before. `shipGate` then opens the PR without asking. No migration of run state is needed.

## Risk

high: removes a human approval gate before code leaves the machine and breaks every existing configuration that sets `policy`. It touches approval, config loading and shipping.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- An older run already waiting in `awaiting_human` for a ship approval resumes normally on `approve` and then opens the PR without asking.
- The `config.loosened` trace event stays for the remaining settings (risk and budgets).
- Only a top-level `policy` key gets an explicit rejection. Other unknown keys keep today's behaviour.
- The prompt-diff excerpt shown to the ship approver is removed with the request. The PR diff serves the person merging.
- The trace keeps the `risk` event without an `action` field. No `approval` event is written for shipping.
- The approval channel stays in place for the plan gate and for approving or rejecting blocked runs.
- The PR type is `feat:`, and it is a breaking config change.
