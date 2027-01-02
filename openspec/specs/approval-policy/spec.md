# approval-policy Specification

## Purpose

Defines where the factory needs a human and how it computes and records risk. A person approves every plan; after that the factory opens the pull request on its own and the person who merges it is the gate. Risk comes from declared and computed signals, never from agent opinion, and is recorded in the trace and shown in the pull request description.

## Requirements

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

### Requirement: Approval channel interface
Approval requests and decisions SHALL go through a channel that the first release implements as a command-line prompt and that can later be replaced without changing when the factory asks.

#### Scenario: Decision recorded
- **WHEN** a human approves or rejects a request
- **THEN** the decision, who made it and when are recorded

### Requirement: No answer is not approval
The factory SHALL treat a missing, empty or unrecognised answer, including a closed input, as a rejection.

#### Scenario: Input closes during a prompt
- **WHEN** the approval prompt receives end of input before an answer
- **THEN** the request is rejected

### Requirement: Final checks before asking
Before opening a pull request, the factory SHALL re-run the pinned commands and the final traceability check on the branch to be shipped, and SHALL NOT open the pull request if either fails.

#### Scenario: Final branch is red
- **WHEN** the pinned commands fail on the final branch
- **THEN** no pull request is opened and the run awaits a human

#### Scenario: Final traceability fails
- **WHEN** the final traceability check fails on the final branch
- **THEN** no pull request is opened and the run awaits a human

### Requirement: A blocked final check explains the way out
When the final checks block a run, the factory SHALL print what failed and what a person can do next: fix the run's branch and approve, approve without a change to run the checks again (useful after upgrading the factory or repairing the environment), or reject the run.

#### Scenario: Final check fails
- **WHEN** the final checks fail on the branch to be shipped
- **THEN** the output lists each problem and states the ways to proceed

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

### Requirement: A looser step time limit is visible
When the project configuration sets `budgets.maxStepMs` higher than the user's configuration sets it, the factory SHALL list it at the plan gate and record it in the trace, as it does for the other budgets.

#### Scenario: Project allows longer steps
- **WHEN** the user file sets `budgets.maxStepMs` to 600000 and the project file sets it to 1200000
- **THEN** the plan gate lists `budgets.maxStepMs` with both values, and the trace has a `config.loosened` event that names it

#### Scenario: Project limit is not looser
- **WHEN** the project file sets `budgets.maxStepMs` to the user's value or lower
- **THEN** nothing is listed for it

#### Scenario: User sets no step limit
- **WHEN** the project file sets `budgets.maxStepMs` and the user file does not
- **THEN** nothing is listed for it

### Requirement: A person can name the fault
When a run stops on a judgement, the person SHALL be able to answer with the role at fault, `code`, `test` or `both`, and an optional note. A round with no coder SHALL NOT accept `code`. The task SHALL then carry on from its uncommitted work and protected tests, with its retries renewed and the note given to the role named. The stop message SHALL show the commands.

#### Scenario: Answer names the coder
- **WHEN** the person answers `code` with a note
- **THEN** the coder continues on the same work with the note, and no other step is repeated

#### Scenario: Answer names the tester
- **WHEN** the person answers `test`
- **THEN** the tester is asked in its private copy, without needing a spec reference or an unused round, and any line it changes is listed like any other

#### Scenario: Plain approval
- **WHEN** the person approves without naming a fault
- **THEN** the task starts again from its last commit, as today

#### Scenario: Work changed while waiting
- **WHEN** the worktree no longer matches what the run stopped with
- **THEN** the answer is refused and the run stays waiting

### Requirement: A changed assertion is shown and raises risk
When a run ships tests whose accepted content was changed after a judgement, the pull request SHALL list, per task, the test file, the cited part of the spec and the lines removed and added, and the effective risk SHALL be at least medium. A follow-up round SHALL post the list as a comment. The factory SHALL compute the lines from the files.

#### Scenario: Assertion changed
- **WHEN** the tester changed an accepted test on a judged fault
- **THEN** the pull request shows the old and new lines and its risk is at least medium

#### Scenario: Follow-up round
- **WHEN** a follow-up round changed an accepted test
- **THEN** the changed lines are posted on the pull request

#### Scenario: Dashboard
- **WHEN** a client reads the run from the dashboard's API
- **THEN** the changed lines are not in the response

### Requirement: Judgements and answers are recorded
The trace SHALL record each judgement's answer, each blind check's result and each fault a person names, as metadata only, and `report --all` SHALL count them, including how often a person's answer differed from the judge's.

#### Scenario: Counting disagreement
- **WHEN** a person answers `code` on a stop where the judge had said `test`
- **THEN** the report counts one judgement the person overruled

### Requirement: A missing title is asked for at plan approval
When a person approves a plan in the terminal and the plan files, as they stand then, hold no usable title, the prompt SHALL ask `Title for this run (up to 100 characters, Enter to skip): `. It SHALL ask again after a title that is too long. An empty answer or closed input SHALL skip the title, and SHALL NOT undo the approval.

#### Scenario: Title typed at approval
- **GIVEN** a plan without a title at the plan gate
- **WHEN** the person answers `y` and then `Add a slugify helper`
- **THEN** the run is approved with the title `Add a slugify helper`, and the plan files are unchanged

#### Scenario: Typed title too long
- **WHEN** the person types a title of 101 characters and then `Add a slugify helper`
- **THEN** the output says that the title has 101 characters and the limit is 100, the question is asked a second time, and the second title is used

#### Scenario: Title skipped
- **WHEN** the person answers `y` and then presses Enter, or the input closes after `y`
- **THEN** the run is approved and has no title

#### Scenario: Usable title in the plan
- **WHEN** a plan with a usable title is approved
- **THEN** no title is asked for

#### Scenario: Title fixed while the prompt waits
- **GIVEN** a plan without a title at the plan gate
- **WHEN** the person writes a usable title in `proposal.md` and then answers `y`
- **THEN** no title is asked for and the run gets the title from the file

#### Scenario: Plan rejected
- **WHEN** the person does not approve a plan without a title
- **THEN** no title is asked for

### Requirement: The approved title is saved with the run
Approving a plan SHALL save its title with the run, as the plan files hold it at that moment, or else the title typed at the prompt. A run SHALL have no title before its plan is approved. The title SHALL NOT be written to the run trace.

#### Scenario: Title edited at approval
- **GIVEN** a plan titled `Add a slugify helper` at the plan gate
- **WHEN** the person changes the title in `proposal.md` to `Add slugs to page links` and approves
- **THEN** the run's title is `Add slugs to page links`

#### Scenario: Waiting for approval
- **WHEN** a run with a titled plan awaits plan approval, or its plan is rejected
- **THEN** the run has no title

#### Scenario: Title kept out of the trace
- **WHEN** a plan with a title is approved
- **THEN** no event in the run's trace contains the title

#### Scenario: Older run
- **WHEN** a run stored without a title by an earlier version is loaded
- **THEN** it loads and has no title

### Requirement: A person settles a conflict with the design
When a run stops on a reported conflict, the person SHALL be able to answer with `approve <run> --keep-design`, which drops the contested request, or `approve <run> --take-review`, which has the coder make the change. The task SHALL then carry on from its uncommitted work and protected tests, with its retries renewed.

#### Scenario: Design kept with other changes
- **GIVEN** the reviewer insisted and also asked for another change
- **WHEN** the person answers `--keep-design`
- **THEN** the coder is given the other change and not the contested request

#### Scenario: Design kept with nothing else to change
- **GIVEN** the reviewer insisted and asked for nothing else, or its reply could not be used
- **WHEN** the person answers `--keep-design`
- **THEN** the pinned commands run and the work is reviewed again without a coder step

#### Scenario: Review taken
- **WHEN** the person answers `--take-review`
- **THEN** the coder is given the contested request and any other change, and the result is checked and reviewed

#### Scenario: Taken change breaks a protected test
- **WHEN** the change a person took makes a protected test fail
- **THEN** the failure is judged like any other, and the coder still cannot change the test

#### Scenario: Plain approval
- **WHEN** the person approves the stop without either flag, from the terminal or the dashboard
- **THEN** the task starts again from its last commit with its unfinished work saved in a snapshot

#### Scenario: Rejection
- **WHEN** the person rejects the run at the stop
- **THEN** the run fails as for any other stop

### Requirement: An answer that does not fit the stop is refused
The factory SHALL refuse an answer to a conflict that does not fit the run, and the run SHALL stay as it was.

#### Scenario: No conflict to settle
- **WHEN** `--keep-design` or `--take-review` is used on a run that did not stop on a conflict
- **THEN** it is refused with a message that says so

#### Scenario: Fault named at a conflict stop
- **WHEN** `--fault` is used on a run that stopped on a conflict
- **THEN** it is refused and the run stays waiting

#### Scenario: Work changed while waiting
- **WHEN** the worktree no longer matches what the run stopped with
- **THEN** both flags are refused and the run stays waiting

#### Scenario: Flags combined
- **WHEN** `approve` is given more than one of `--keep-design`, `--take-review` and `--fault`
- **THEN** it fails as a usage error

### Requirement: The pull request lists reported conflicts
The run's pull request SHALL list each reported conflict that was reconsidered, with its task, the design line, the contested request and how it ended. The text SHALL be shown so that it can neither render nor mention anyone. A conflict SHALL NOT change the effective risk by itself.

#### Scenario: Conflict withdrawn
- **WHEN** a run ships after the reviewer withdrew a request
- **THEN** the pull request lists the design line, the comments the coder answered as the request, and that the reviewer withdrew it

#### Scenario: Design kept
- **WHEN** a run ships after a person kept the design, or after a repeated request on that line was dropped
- **THEN** each of these conflicts is listed as ended by keeping the design

#### Scenario: Departure recorded
- **WHEN** a run ships after a person took the review
- **THEN** the pull request says that the change departs from that design line and that a person accepted it, and the effective risk is what it would be without the conflict

#### Scenario: Task started again
- **WHEN** a run ships after a plain approval of a conflict stop
- **THEN** the conflict is listed as ended by starting the task again

#### Scenario: No conflicts
- **WHEN** a run ships without a reported conflict
- **THEN** the pull request has no section about conflicts

### Requirement: Conflict text stays out of the run trace
The trace SHALL record that a conflict was reported, the reviewer's answer and the person's answer as metadata only. The quoted design line and the contested request SHALL NOT be written to it, including where a reviewer's concern repeats them word for word.

#### Scenario: Stop and answer recorded
- **WHEN** a conflict is reported, the reviewer insists and a person answers
- **THEN** the trace holds an event for the reviewer's answer and one for the person's, each with the task and the answer, and no event contains the line or the request

#### Scenario: Concern repeats the line
- **WHEN** the reviewer withdraws, approves, and quotes the design line in a concern
- **THEN** the concern still counts, and no event contains the line

### Requirement: A round with no coder refuses the code answer
In a follow-up round whose accepted requests are all about tests, the factory SHALL refuse `--fault code` with a message that names `--fault test`, `--fault both` and approving without `--fault`. It SHALL refuse before it records or changes anything. `both` SHALL act as `test`. The stop message and `status` SHALL offer only the accepted answers.

#### Scenario: Code answer refused
- **GIVEN** a round of test requests alone that stopped on a second test request
- **WHEN** the person answers `code`, with or without a note
- **THEN** the command fails with a message naming the accepted answers, no agent step runs, no answer is added to the trace, and the run's saved record is unchanged

#### Scenario: Answer after a refusal
- **GIVEN** such a round where `code` was refused
- **WHEN** the person answers `test` with a note
- **THEN** the tester is asked in its private copy, and its input holds the reviewer's requests and the note

#### Scenario: Both in such a round
- **WHEN** the person answers `both` in such a round
- **THEN** the tester is asked in its private copy with the reviewer's requests, and no coder step runs

#### Scenario: Commands shown
- **WHEN** such a round stops for the person and `status` is run
- **THEN** both show `--fault test|both`, and neither offers `code`

#### Scenario: Round with a coder
- **WHEN** a round that also has a request for the coder stops on a second test request
- **THEN** the stop message and `status` show `--fault code|test|both`, and `code` is accepted

### Requirement: A code answer saved earlier never reaches the tester
When a round with no coder is resumed with a `code` answer that an earlier version saved, the factory SHALL NOT start a tester step from that answer. It SHALL check and review the work as it is.

#### Scenario: Saved answer resumed
- **GIVEN** a round of test requests alone whose record holds a `code` answer with a note, and whose checks pass
- **WHEN** the run is resumed and the reviewer approves
- **THEN** no tester step runs, the work is reviewed, and the round completes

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
At a stop for a timed-out verification of a plan task or a follow-up build, the person SHALL be able to answer with `--fault` and a note, as at a stop on a judgement. The stop of a verification-only task takes no such answer.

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
