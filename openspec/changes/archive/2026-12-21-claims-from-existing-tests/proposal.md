# Proposal

## Why

The previous change scoped the final traceability check to test files the run changed, to stop claim-like text in untouched files from blocking runs. It went too far: a claim in an untouched file no longer satisfies a plan scenario. A plan that carries an existing requirement forward, whose scenario is already tested, is then blocked with "scenarios not claimed by any test". Run `20261221123709-25c4` (`control-plane-project-board`) stopped this way: `read-only-control-plane/serving-changes-nothing` is claimed by two existing tests the run did not change. Editing those files to make them count is not an option, because they also claim ids from an earlier plan, which would all become unknown.

## What Changes

- The final check treats the two questions differently. A plan scenario counts as claimed when any test file in the working tree claims it. A claim is judged unknown only when it is in a file the run changed or added.
- The trace records which required scenarios were satisfied only by test files the run did not change, so a person can see what the run relied on.
- The requirement from the previous change is renamed and its "claim in an earlier file" scenario is reversed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: the final traceability requirement now says unknown claims are judged in the run's files only, while scenario coverage may come from any test file.

## Impact

- `src/verify/traceability.ts`, `src/approval/ship-gate.ts`, and the traceability and ship-gate tests.
- The `final-traceability` trace event gains metadata listing scenarios covered only by existing tests. No schema, state or dependency changes.
