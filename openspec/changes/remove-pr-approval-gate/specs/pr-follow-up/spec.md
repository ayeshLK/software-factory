## RENAMED Requirements

- FROM: `### Requirement: The final checks and policy guard every push`
- TO: `### Requirement: Every push is verified and its risk recorded`

## MODIFIED Requirements

### Requirement: Every push is verified and its risk recorded
Before pushing, the factory SHALL re-run the final checks and compute risk from the round's own changes, including the files where it resolved conflicts, and record it in the trace. The factory SHALL NOT ask anyone before pushing to the open pull request; the person who merges it is the gate.

#### Scenario: Policy is auto
- **WHEN** the final checks pass for a round
- **THEN** the changes are pushed without asking

#### Scenario: Sensitive path touched
- **WHEN** a round changes a sensitive path
- **THEN** the changes are pushed without asking, and the round's risk is recorded as high in the trace

#### Scenario: Merged base changes do not raise risk
- **WHEN** the merged base brings in a sensitive file that had no conflict
- **THEN** that file does not raise the round's risk

#### Scenario: Final checks fail
- **WHEN** a pinned command fails in the final checks
- **THEN** nothing is pushed and the run awaits a person
