# Proposal

## Why

`approve` on a run blocked by the final checks is refused while the branch is unchanged, on the theory that the same checks would fail again. That is not always true. A failure can come from the factory itself (an older version read test files it should not have), from the environment (a missing tool, a flaky command) or from a fix made outside the branch. After upgrading the factory, a person's only way to re-run the checks was to add an empty commit to the branch, which is a workaround with no meaning. Run `20261221123709-25c4` hit exactly this on 0.4.0, and I had told the user it would not.

## What Changes

- Approving a run blocked by the final checks on an unchanged branch no longer refuses. It prints a warning that nothing changed since the block and that the checks will run again, then runs them.
- The hint printed when the final checks block a run says that approving without a change re-runs the checks, which helps after upgrading the factory or fixing the environment, and still recommends fixing the branch first.
- The branch fingerprint stays recorded: it is what lets the factory tell the person that nothing changed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `approval-policy`: the refusal is replaced by a warning and a re-check, and the way-out message says so.

## Impact

- `src/orchestrator/drive.ts` (`approveAndContinue` and the blocked hint), `test/cli.test.ts`, `test/approval.test.ts`, `docs/configuration.md`.
- No schema, config or dependency change. Safety is unchanged: the re-run goes through the same final checks and ship gate, and a person approving only continues the run.
