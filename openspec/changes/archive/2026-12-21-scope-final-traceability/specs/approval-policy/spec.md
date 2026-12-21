## ADDED Requirements

### Requirement: A blocked final check explains the way out
When the final checks block a run, the factory SHALL print what failed and what a person can do next: fix the run's branch and approve, or reject the run.

#### Scenario: Final check fails
- **WHEN** the final checks fail on the branch to be shipped
- **THEN** the output lists each problem and states the two ways to proceed

### Requirement: Approving an unchanged blocked branch is refused
A run blocked by the final checks SHALL record a fingerprint of its branch, and approving the run SHALL be refused while the branch still matches that fingerprint, because the same checks would fail again.

#### Scenario: Approved without any fix
- **WHEN** a person approves a run blocked by the final checks and the branch has not changed since the block
- **THEN** the approval is refused with an explanation and the run keeps awaiting a person

#### Scenario: Approved after a fix
- **WHEN** a person commits a fix on the run's branch and approves
- **THEN** the final checks run again on the changed branch
