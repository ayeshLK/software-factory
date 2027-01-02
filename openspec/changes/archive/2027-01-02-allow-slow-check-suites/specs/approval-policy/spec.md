# Spec Delta

## ADDED Requirements

### Requirement: A looser command time limit is visible
When the project configuration sets `budgets.maxCommandMs` higher than the user's configuration sets it, the factory SHALL list it at the plan gate and record it in the trace, as it does for the other budgets.

#### Scenario: Project allows longer commands
- **WHEN** the user file sets `budgets.maxCommandMs` to 600000 and the project file sets it to 1200000
- **THEN** the plan gate lists `budgets.maxCommandMs` with both values, and the trace has a `config.loosened` event that names it

#### Scenario: Project limit is not looser
- **WHEN** the project file sets `budgets.maxCommandMs` to the user's value or lower
- **THEN** nothing is listed for it

#### Scenario: User sets no command limit
- **WHEN** the project file sets `budgets.maxCommandMs` and the user file does not
- **THEN** nothing is listed for it

### Requirement: Approving a timeout stop runs the checks again
When a person approves a stop for a timed-out verification without naming a fault, and the worktree is as the run left it, the factory SHALL keep the task's uncommitted work and protected tests, renew its retries, and run the verification commands again with the current limit before any agent step. The result SHALL be handled as for any verification.

#### Scenario: Checks pass
- **GIVEN** a run that stopped because a command ran out of time
- **WHEN** the person raises `budgets.maxCommandMs`, approves, and the checks pass
- **THEN** no coder or tester step ran after the approval, the work is reviewed, and the run continues to its pull request

#### Scenario: Checks time out again
- **WHEN** the person approves and the checks only time out again
- **THEN** the run stops for the timeout as before, with no agent step and the work still in the worktree

#### Scenario: Checks fail for another reason
- **WHEN** the person approves and a command exits with an error
- **THEN** the failure is judged, and a coder at fault has the task's full number of retries

#### Scenario: Approved from the dashboard
- **WHEN** the stop is approved through the dashboard's approve endpoint and the run is then resumed without a prompt
- **THEN** the checks run again on the kept work with no coder or tester step before them

#### Scenario: Follow-up round
- **WHEN** a follow-up round that stopped for a timeout is approved and the checks pass
- **THEN** the round's work is kept, no coder or tester step runs before the review, and the round continues

#### Scenario: Decision recorded
- **WHEN** a person approves such a stop without naming a fault
- **THEN** the trace has one human-decision event, and `report --all` counts no judgement and no answer to one

### Requirement: A fault can be named at a timeout stop
At a stop for a timed-out verification, the person SHALL be able to answer with `--fault` and a note, as at a stop on a judgement.

#### Scenario: Code named for a hang
- **WHEN** the person answers `--fault code` with a note
- **THEN** the coder continues on the same work, and its input holds the output of the timed-out command and the note

#### Scenario: Tests named
- **WHEN** the person answers `--fault test`
- **THEN** the tester is asked in its private copy, as at a stop on a judgement

### Requirement: Work changed during a timeout stop is set aside, not checked
When the worktree changed while the run waited on a timeout stop, a plain approval SHALL start the task again as a plain approval of any other stop does, SHALL first save the uncommitted work where that approval saves it, and SHALL say that the worktree changed. It SHALL NOT run the checks on the changed work.

#### Scenario: Changed worktree of a plan task
- **GIVEN** a plan task that stopped for a timeout and whose worktree a person then edited
- **WHEN** the person approves without naming a fault
- **THEN** the output says that the worktree changed and the task starts again, a snapshot holds the work with the edit, and the tester is asked from the last commit

#### Scenario: Work cannot be saved
- **GIVEN** such a worktree whose snapshot cannot be written
- **WHEN** the person approves without naming a fault
- **THEN** the approval is refused with the reason, and the run, its worktree and its stop stay as they were

#### Scenario: Unchanged worktree is left alone
- **WHEN** the person approves a timeout stop and the worktree is unchanged
- **THEN** no snapshot and no stash is made, and every uncommitted file is as it was when the checks start

#### Scenario: Fault named on changed work
- **WHEN** the worktree changed and the person answers with `--fault`
- **THEN** the answer is refused and the run stays waiting
