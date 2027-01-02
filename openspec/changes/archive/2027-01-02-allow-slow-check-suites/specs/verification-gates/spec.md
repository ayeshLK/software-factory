# Spec Delta

## ADDED Requirements

### Requirement: A verification that only timed out stops for a person
When a pinned command failed in the verification of a plan task or a follow-up build, and every command that failed did so only by running out of time, the run SHALL stop for a person. It SHALL keep the uncommitted work and the protected tests, and SHALL NOT start a judge step or any other agent step. A merge of the base branch SHALL be handled as any failed merge check.

#### Scenario: Stop without a judge
- **WHEN** the only failing command of a task's verification ran out of time
- **THEN** the run is in `awaiting_human`, no judge step ran, no further coder or tester step ran, and the coder's changes are still in the worktree

#### Scenario: Reason of the stop
- **WHEN** a run stops because the command `test` ran out of time at a limit of 1000 milliseconds
- **THEN** the run's reason holds `test`, `timed out`, `1000 ms` and `budgets.maxCommandMs`, and names the evidence file with the output

#### Scenario: Several commands timed out
- **WHEN** two commands of a verification ran out of time and the others passed
- **THEN** the run stops without a judge step and the reason names both commands

#### Scenario: Commands that answer the stop
- **WHEN** a run stops for a timeout and `status` is run
- **THEN** the stop message and `status` both say that `approve <run>` runs the checks again and show `--fault code|test|both`, and neither says that approving starts the task again

#### Scenario: Timeout together with a real failure
- **WHEN** one command ran out of time and another exited with an error
- **THEN** the judge is asked with the output of both, and its answer is followed as for any failure

#### Scenario: Last allowed attempt
- **GIVEN** a task with no retries left
- **WHEN** its verification only times out
- **THEN** the run stops for the timeout, and the reason does not say that the retry limit was reached

#### Scenario: Missing claim as well
- **WHEN** a verification only timed out and the task's tests also have a claim problem
- **THEN** the run stops for the timeout without a judge step

#### Scenario: Corrected tests time out before the coder
- **GIVEN** a judge that put a failure on a test, and a tester that corrected it
- **WHEN** the checks of the corrected tests only time out
- **THEN** no coder step runs and the run stops for the timeout

#### Scenario: Protected test changed by the stopped command
- **WHEN** a command changes a protected test and then runs out of time
- **THEN** the test is put back to its accepted content before the run stops

#### Scenario: Follow-up round
- **WHEN** the verification of a follow-up build only times out
- **THEN** the round stops for a person without a judge step and its uncommitted work is kept

#### Scenario: Follow-up round with no coder
- **WHEN** the verification of a round of test requests alone only times out
- **THEN** no further tester step runs, and the stop message offers `--fault test|both` and not `code`

### Requirement: A command that ran out of time is named plainly
Wherever a pinned command that ran out of time stops a run, the reason SHALL name the command, say that it timed out, and give the limit and the setting `budgets.maxCommandMs`. This covers the setup, a red check that stops the run, a verification-only task, and the final checks of a run and of a follow-up round. What the run does at each of these stops SHALL stay as it is. A command that failed otherwise SHALL keep its wording.

#### Scenario: Setup
- **WHEN** the setup command `install` runs out of time
- **THEN** the reason names `install`, says it timed out, and holds the limit and `budgets.maxCommandMs`

#### Scenario: Red check
- **GIVEN** a task with a declared interface that is built in parallel
- **WHEN** its red check stops the run because a command ran out of time
- **THEN** the reason names the command, says it timed out, and holds the limit and `budgets.maxCommandMs`

#### Scenario: Verification-only task
- **WHEN** a command runs out of time in a verification-only task
- **THEN** the reason names the command, says it timed out, and holds the limit and `budgets.maxCommandMs`, and approving runs the commands again without an agent step

#### Scenario: Final checks of a run
- **WHEN** one command runs out of time in the final checks and another exits with status 1
- **THEN** the reason says that the first timed out, with the limit and `budgets.maxCommandMs`, and that the second failed with exit 1

#### Scenario: Final checks of a follow-up round
- **WHEN** a command runs out of time in the final checks of a follow-up round
- **THEN** the reason names the command, says it timed out, holds the limit and `budgets.maxCommandMs`, and still names the evidence file

## MODIFIED Requirements

### Requirement: A failed check is judged before it is sent on
When a pinned command fails after a coder step, the factory SHALL ask the reviewer to judge the failure, giving it the plan, the diff and the failing output, and SHALL send it to the role at fault. It SHALL NOT do so for a merge of the base branch, a round with no coder, or a verification in which every command that failed only ran out of time.

#### Scenario: The code is at fault
- **WHEN** the judge answers "code"
- **THEN** the coder gets the failing output and the judge's note on what to fix

#### Scenario: A test is at fault
- **WHEN** the judge answers "test"
- **THEN** the tester is asked, in its private copy, and no coder step runs if the checks then pass

#### Scenario: Both are at fault
- **WHEN** the judge answers "both"
- **THEN** the tester revises first, then the coder gets the note and any failing output

#### Scenario: Cannot tell
- **WHEN** the judge cannot tell, or its reply is unusable
- **THEN** the run stops for a person with the judge's reason and the evidence, and no further agent step runs

#### Scenario: Every failure
- **WHEN** a task's checks fail for the first time, and not only by running out of time
- **THEN** they are judged, as on every later time
