## MODIFIED Requirements

### Requirement: Pull request on ship
When all tasks are done and the final checks have passed, the factory SHALL push the branch and open a pull request that summarizes the plan, the verification results and the effective risk, and the pull request SHALL carry the approved plan unarchived.

#### Scenario: Ship succeeds
- **WHEN** the run reaches shipping with all tasks done
- **THEN** a pull request exists with the plan summary, verification results and risk

#### Scenario: No remote
- **WHEN** the repository has no remote
- **THEN** the factory leaves the branch in place and reports that no pull request could be opened

#### Scenario: Plan stays in place
- **WHEN** the run ships
- **THEN** the approved plan is still under the active changes directory, no delta spec has been merged into the main specs, and shipping stopped for a person can be continued

### Requirement: The factory alone opens the pull request
Only the factory SHALL push the branch and create the pull request, after the final checks pass. The run trace SHALL record whether the publisher ran, how many drafts it took, whether the fallback was used and the length of the title, and SHALL NOT record the text.

#### Scenario: Trace holds metadata only
- **WHEN** a run ships
- **THEN** the trace has a pull-request-text event with the outcome, draft count and title length, and no title or description text
