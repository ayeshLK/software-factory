## REMOVED Requirements

### Requirement: Approving an unchanged blocked branch is refused
**Reason**: The same checks can pass on a second run when the cause was the factory's version, the environment or a flaky command, and refusing left a person with only a meaningless commit as a way to re-run them.
**Migration**: Approve the run. The factory warns that the branch has not changed and re-runs the final checks.

## ADDED Requirements

### Requirement: Approving an unchanged blocked branch re-checks it
A run blocked by the final checks SHALL record a fingerprint of its branch. When a person approves the run and the branch still matches that fingerprint, the factory SHALL warn that nothing has changed since the block and then run the final checks again, and SHALL NOT refuse.

#### Scenario: Approved without any fix
- **WHEN** a person approves a run blocked by the final checks and the branch has not changed since the block
- **THEN** the factory warns that nothing has changed, runs the final checks again, and ships if they now pass

#### Scenario: Still failing
- **WHEN** the re-run on an unchanged branch fails again
- **THEN** the run is blocked again with the same explanation and keeps awaiting a person

#### Scenario: Approved after a fix
- **WHEN** a person commits a fix on the run's branch and approves
- **THEN** the final checks run again on the changed branch with no warning

## MODIFIED Requirements

### Requirement: A blocked final check explains the way out
When the final checks block a run, the factory SHALL print what failed and what a person can do next: fix the run's branch and approve, approve without a change to run the checks again (useful after upgrading the factory or repairing the environment), or reject the run.

#### Scenario: Final check fails
- **WHEN** the final checks fail on the branch to be shipped
- **THEN** the output lists each problem and states the ways to proceed
