# Spec Delta

## MODIFIED Requirements

### Requirement: Pull request on ship
When all tasks are done and the approval policy has been satisfied, the factory SHALL push the branch and open a pull request that summarizes the plan, the verification results and the effective risk, and the pull request SHALL carry the approved plan unarchived.

#### Scenario: Ship succeeds
- **WHEN** the run reaches shipping with all tasks done
- **THEN** a pull request exists with the plan summary, verification results and risk

#### Scenario: No remote
- **WHEN** the repository has no remote
- **THEN** the factory leaves the branch in place and reports that no pull request could be opened

#### Scenario: Plan stays in place
- **WHEN** the run ships
- **THEN** the approved plan is still under the active changes directory, no delta spec has been merged into the main specs, and shipping stopped for a person can be continued
