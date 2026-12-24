# approval-policy Specification

## Purpose

Defines how the factory decides which actions need a human, using a configurable policy over declared and computed risk, so that criticality drives review rather than agent opinion.

## Requirements

### Requirement: Mandatory plan gate
The factory SHALL require a human approval of every plan before any code is written, regardless of policy configuration.

#### Scenario: Auto-approve configured
- **WHEN** the policy is configured to auto-approve everything
- **THEN** the plan gate still requires a human

#### Scenario: Plan edited at the gate
- **WHEN** the human edits the plan before approving
- **THEN** the approved version is pinned and the difference from the draft is recorded

### Requirement: Computed risk
The factory SHALL compute risk from facts about the change, including paths touched, diff size, retries used, dependency changes and reviewer flags.

#### Scenario: Sensitive path touched
- **WHEN** a change touches a path matching a configured sensitive pattern
- **THEN** the computed risk is at least high

#### Scenario: Prompt directory changed
- **WHEN** a change modifies files in the project prompt directory
- **THEN** the computed risk is at least high

### Requirement: Effective risk is the maximum
The effective risk SHALL be the greater of the planner's declared risk and the computed risk, and a declared risk SHALL NOT lower a computed one.

#### Scenario: Planner declares low
- **WHEN** the planner declares low risk and the computed risk is high
- **THEN** the effective risk is high

#### Scenario: Planner declares high
- **WHEN** the planner declares high risk and the computed risk is low
- **THEN** the effective risk is high

### Requirement: Configurable policy table
The factory SHALL map each effective risk level to an action chosen from auto, human review and human review with an additional reviewer, as set by the user's configuration.

#### Scenario: Low risk auto
- **WHEN** low risk is mapped to auto and a change has low effective risk
- **THEN** no human review is requested

#### Scenario: Medium risk human
- **WHEN** medium risk is mapped to human review and a change has medium effective risk
- **THEN** the run enters awaiting human until a decision is made

#### Scenario: Invalid policy
- **WHEN** the configuration leaves a risk level unmapped
- **THEN** the factory rejects the configuration or applies the strictest action and reports it

### Requirement: Approver is not an agent
The approval decision SHALL be made by policy and humans only, and an agent MAY supply an advisory summary that does not decide the outcome.

#### Scenario: Advisory summary disagrees
- **WHEN** an advisory summary recommends approval but policy requires human review
- **THEN** human review is still requested

### Requirement: Approval channel interface
Approval requests and decisions SHALL go through a channel that the first release implements as a command-line prompt and that can later be replaced without changing the policy.

#### Scenario: Decision recorded
- **WHEN** a human approves or rejects a request
- **THEN** the decision, who made it and when are recorded

### Requirement: First release stops at a pull request
In the first release the factory SHALL open a pull request and SHALL NOT merge it.

#### Scenario: Auto policy outcome
- **WHEN** the policy action is auto
- **THEN** the pull request is opened and left for the human to merge

### Requirement: Distinct human reviewers
When the policy requires an additional reviewer, the factory SHALL require approvals from different named people.

#### Scenario: Same person approves twice
- **WHEN** the same person gives both approvals
- **THEN** the second does not count and another reviewer is asked

### Requirement: No answer is not approval
The factory SHALL treat a missing, empty or unrecognised answer, including a closed input, as a rejection.

#### Scenario: Input closes during a prompt
- **WHEN** the approval prompt receives end of input before an answer
- **THEN** the request is rejected

### Requirement: Final checks before asking
Before asking anyone to approve shipping, the factory SHALL re-run the pinned commands and the final traceability check on the branch to be shipped, and SHALL NOT ask or ship if either fails.

#### Scenario: Final branch is red
- **WHEN** the pinned commands fail on the final branch
- **THEN** no approval is requested, no pull request is opened and the run awaits a human

### Requirement: Loosened configuration is visible
When the project configuration sets an approval policy, a risk setting or a budget less strictly than the user's configuration sets it, the factory SHALL list each such setting at the plan gate and record it in the trace, and SHALL NOT block the run because of it.

#### Scenario: Project auto-approves what the user reviews
- **WHEN** the user file maps high risk to human review and the project file maps it to auto
- **THEN** the plan gate lists that the project loosens the high-risk action, and the trace records it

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
- **WHEN** a project loosens the policy
- **THEN** the plan gate still requires a human approval before any code is written

### Requirement: Archive pull request follows the policy
The factory SHALL compute the effective risk of a plan-archive pull request from the facts of its change and SHALL apply the configured policy table to it, with no exception that skips the policy.

#### Scenario: Low risk mapped to auto
- **WHEN** an archive pull request has low computed risk and low risk is mapped to auto
- **THEN** it is opened without asking a person

#### Scenario: Archive touches a sensitive path
- **WHEN** the archive changes a path matching a configured sensitive pattern
- **THEN** the computed risk is at least high and the policy's action for high risk applies

### Requirement: A blocked final check explains the way out
When the final checks block a run, the factory SHALL print what failed and what a person can do next: fix the run's branch and approve, approve without a change to run the checks again (useful after upgrading the factory or repairing the environment), or reject the run.

#### Scenario: Final check fails
- **WHEN** the final checks fail on the branch to be shipped
- **THEN** the output lists each problem and states the ways to proceed

### Requirement: Ship request shows the pull request text
The ship request SHALL show the proposed pull request title and description, so the person approving shipping approves the actual text. The text SHALL NOT influence the decision, the risk or the policy.

#### Scenario: Person sees the title
- **WHEN** a run asks a person to approve shipping
- **THEN** the request includes the proposed title and the start of the description

#### Scenario: Text does not change policy
- **WHEN** the proposed text mentions a low risk or an approval
- **THEN** the effective risk and the required approvals are unchanged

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

### Requirement: Needs-you decisions recorded
Every approval or rejection of a run in `awaiting_human`, made with the `approve` or `reject` command or from the dashboard, SHALL be recorded in the run's trace as one event with the decision, the name of the person who made it, the channel (`cli` or `dashboard`) and the time. The CLI SHALL use the operating-system user's name. The event SHALL NOT contain the rejection reason. A decision that is refused SHALL record nothing.

#### Scenario: CLI approval recorded
- **GIVEN** a run in `awaiting_human` with resume state `building`
- **WHEN** a user runs `software-factory approve <run>` as operating-system user `ada`
- **THEN** the trace has one human-decision event with decision approved, name `ada` and channel `cli`, appended before any event of the continued run

#### Scenario: Dashboard rejection recorded
- **WHEN** a waiting run is rejected from the dashboard with name `Grace` and reason `secret detail`
- **THEN** the trace has one human-decision event with decision rejected, name `Grace` and channel `dashboard`, and the string `secret detail` does not appear in `events.jsonl`

#### Scenario: Refused decision not recorded
- **GIVEN** a run in `building`
- **WHEN** a user runs `software-factory reject <run>`
- **THEN** the command fails and no event is appended to the trace

### Requirement: Missing prompt is not a decision
When a process has no way to ask a person, the factory SHALL neither approve nor reject a plan or ship request on that person's behalf: it SHALL stop at the gate and leave the request open. This does not change that a closed or empty answer to a prompt that was shown is a rejection.

#### Scenario: No prompt at the plan gate
- **WHEN** a process started without a prompt reaches the plan gate
- **THEN** the plan is neither approved nor rejected and the run stays in `awaiting_plan_approval`

#### Scenario: Closed input still rejects
- **WHEN** a terminal prompt for the plan receives end of input before an answer
- **THEN** the request is rejected, as before

### Requirement: Plan approval re-checks scenario coverage
The factory SHALL apply the plan's coverage rules when a plan reaches the plan gate and again to the files as they stand when a person approves. It SHALL NOT start building a plan that breaks them, and the error SHALL name what to fix.

#### Scenario: Edit removes an owner
- **WHEN** a person edits the plan at the gate so that a scenario is covered by no task, and approves
- **THEN** approval fails naming the scenario, and the run stays awaiting plan approval

#### Scenario: Uncovered plan reaches the gate
- **WHEN** a plan with an uncovered scenario reaches the plan gate
- **THEN** nobody is asked to approve it and the error names the scenario

### Requirement: Coverage is visible at the plan gate
The plan gate summary SHALL show, for each task that covers scenarios, the ids of those scenarios.

#### Scenario: Summary lists coverage
- **WHEN** a plan whose first task covers a requirement with two scenarios reaches the plan gate
- **THEN** the summary shows both scenario ids with that task

### Requirement: A block on unclaimed scenarios explains the fix
When the final checks block a run because scenarios are unclaimed, the factory SHALL also print that a person must commit a test for each of them on the run's branch and then approve, and SHALL print the claim to put in the test for each id. The check itself SHALL stay unchanged.

#### Scenario: Unclaimed scenario at the ship gate
- **WHEN** the final checks block a run because one scenario is claimed by no test
- **THEN** the output says to commit a test on the run's branch and approve, and shows a claim line containing that scenario's id

#### Scenario: Blocked for another reason
- **WHEN** the final checks block a run only because a verification command fails
- **THEN** the output does not contain the advice about unclaimed scenarios
