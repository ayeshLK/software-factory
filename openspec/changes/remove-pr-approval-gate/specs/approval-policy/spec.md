## ADDED Requirements

### Requirement: Pull request opens without a human approval
Once a run's final checks pass, the factory SHALL compute the effective risk, record it in the trace, and open the pull request without requesting any approval and without moving the run to awaiting human, whatever the effective risk is.

#### Scenario: High risk change
- **WHEN** a run with high effective risk passes its final checks
- **THEN** no approval request is sent to the channel, the run does not enter awaiting human, the pull request is opened and the run is done

#### Scenario: Low risk change
- **WHEN** a run with low effective risk passes its final checks
- **THEN** the pull request is opened without any approval request

#### Scenario: Risk stays visible
- **WHEN** the pull request is opened
- **THEN** the trace has a risk event with the declared, computed and effective risk, and the pull request description states the effective risk

#### Scenario: No ship decision is recorded
- **WHEN** a run ships
- **THEN** the trace contains no approval decision for shipping

### Requirement: Archive pull request opens without a human approval
After confirming that the run's pull request is merged, the factory SHALL compute the effective risk of the plan-archive change from its facts, record it in the trace, and open the archive pull request without requesting any approval.

#### Scenario: Archive touches a sensitive path
- **WHEN** the archive changes a path matching a configured sensitive pattern
- **THEN** the recorded computed risk is at least high and the archive pull request is opened without an approval request

#### Scenario: Original pull request not merged
- **WHEN** the run's pull request is still open
- **THEN** the factory refuses to archive and opens nothing

### Requirement: Every plan needs a human
The factory SHALL require a human approval of every plan before any code is written, regardless of the declared or computed risk and of any configuration.

#### Scenario: Low risk plan
- **WHEN** the planner declares low risk
- **THEN** the plan gate still requires a human

#### Scenario: Plan edited at the gate
- **WHEN** the human edits the plan before approving
- **THEN** the approved version is pinned and the difference from the draft is recorded

### Requirement: Only named humans approve
Approval decisions SHALL be made by named humans only, and an agent's output SHALL NOT approve a plan or a blocked run.

#### Scenario: Agent claims approval
- **WHEN** the planner's output states that the plan is approved
- **THEN** the plan gate still asks a named human through the approval channel

### Requirement: A run stops at an opened pull request
The factory SHALL open a pull request and SHALL NOT merge it.

#### Scenario: Pull request left for a person
- **WHEN** a run ships at any effective risk
- **THEN** the pull request is opened and left for a person to merge

### Requirement: Loosened risk and budget settings are visible
When the project configuration sets a risk setting or a budget less strictly than the user's configuration sets it, the factory SHALL list each such setting at the plan gate and record it in the trace, and SHALL NOT block the run because of it.

#### Scenario: Larger budget or higher threshold
- **WHEN** the project file sets a larger call budget, or a higher risk threshold, than the user file
- **THEN** each is listed as a loosening

#### Scenario: Sensitive pattern dropped
- **WHEN** the project's sensitive paths omit a pattern that the user's list has
- **THEN** the omitted pattern is listed as a loosening

#### Scenario: Stricter or equal settings
- **WHEN** the project's settings are the same as or stricter than the user's
- **THEN** nothing is listed

#### Scenario: Nothing to compare
- **WHEN** the user's configuration does not set the section
- **THEN** nothing is listed for it

#### Scenario: Plan approval is still required
- **WHEN** a project loosens a risk setting or a budget
- **THEN** the plan gate still requires a human approval before any code is written

## MODIFIED Requirements

### Requirement: Approval channel interface
Approval requests and decisions SHALL go through a channel that the first release implements as a command-line prompt and that can later be replaced without changing when the factory asks.

#### Scenario: Decision recorded
- **WHEN** a human approves or rejects a request
- **THEN** the decision, who made it and when are recorded

### Requirement: Final checks before asking
Before opening a pull request, the factory SHALL re-run the pinned commands and the final traceability check on the branch to be shipped, and SHALL NOT open the pull request if either fails.

#### Scenario: Final branch is red
- **WHEN** the pinned commands fail on the final branch
- **THEN** no pull request is opened and the run awaits a human

#### Scenario: Final traceability fails
- **WHEN** the final traceability check fails on the final branch
- **THEN** no pull request is opened and the run awaits a human

## REMOVED Requirements

### Requirement: Configurable policy table
**Reason**: Opening a pull request is no longer gated; the person who merges is the gate, so there is nothing for a risk-to-action table to decide.
**Migration**: Delete the `policy` section from user and project configuration files. The effective risk is still computed, recorded in the trace and shown in the pull request description.

### Requirement: Distinct human reviewers
**Reason**: Only the removed ship gate could require more than one approver.
**Migration**: Require additional reviewers at merge time with the forge's branch protection.

### Requirement: Archive pull request follows the policy
**Reason**: Replaced by "Archive pull request opens without a human approval".
**Migration**: None; the archive pull request is reviewed when a person merges it.

### Requirement: Ship request shows the pull request text
**Reason**: There is no ship request any more; the pull request text is read on the pull request itself before merging.
**Migration**: None.

### Requirement: Mandatory plan gate
**Reason**: Replaced by "Every plan needs a human", which no longer refers to the removed policy configuration.
**Migration**: None; the plan gate is unchanged.

### Requirement: Approver is not an agent
**Reason**: Replaced by "Only named humans approve"; the agent advisory summary existed only for the removed ship request.
**Migration**: None.

### Requirement: First release stops at a pull request
**Reason**: Replaced by "A run stops at an opened pull request", which no longer refers to the auto policy action.
**Migration**: None; runs still never merge.

### Requirement: Loosened configuration is visible
**Reason**: Replaced by "Loosened risk and budget settings are visible"; there is no approval policy left to compare.
**Migration**: None; risk and budget loosenings are still listed and traced.
