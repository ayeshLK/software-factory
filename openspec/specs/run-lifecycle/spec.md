# run-lifecycle Specification

## Purpose

Defines how a factory run is persisted, resumed, bounded and escalated, so that approvals and failures are explicit states rather than blocked processes.

## Requirements

### Requirement: Persisted run state
The factory SHALL persist each run's state to disk after every state transition, and every state SHALL be one of a defined set that includes planning, awaiting plan approval, building, awaiting human, shipping, done and failed.

#### Scenario: State survives process exit
- **WHEN** the factory process exits while a run is in any non-terminal state
- **THEN** the run's last state and progress remain on disk and can be read without the process

#### Scenario: Waiting for approval is a state
- **WHEN** a run needs a human decision
- **THEN** the run enters an awaiting state and the factory process is not required to stay alive

### Requirement: Resume
The factory SHALL resume a non-terminal run from its persisted state without repeating completed tasks.

#### Scenario: Resume after interruption
- **WHEN** a user resumes a run that was interrupted during the third of five tasks
- **THEN** the first two tasks are not re-executed and work continues from the third

#### Scenario: Resume of a terminal run
- **WHEN** a user attempts to resume a run in the done or failed state
- **THEN** the factory refuses and reports the terminal state

### Requirement: Budgets
The factory SHALL enforce configurable limits on agent calls, retries per task and elapsed time, and SHALL stop the run when a limit is exhausted.

#### Scenario: Retry limit reached
- **WHEN** a task fails its gates more times than the configured retry limit
- **THEN** the run moves to awaiting human with the failure evidence and does not retry again

#### Scenario: Call budget exhausted
- **WHEN** the number of agent calls exceeds the configured call budget
- **THEN** the run stops and reports which budget was exhausted

### Requirement: Spec amendment pause
When any role reports that the approved plan is wrong or contradictory, the factory SHALL pause the run in awaiting human and SHALL NOT allow an agent to edit the approved plan.

#### Scenario: Agent reports a contradictory spec
- **WHEN** the coder reports that two scenarios cannot both hold
- **THEN** the run enters awaiting human with the agent's evidence and the plan is unchanged

#### Scenario: Human amends the plan
- **WHEN** a human edits the plan while the run is awaiting human and resumes it
- **THEN** the edit is recorded as a plan edit and the run continues against the amended plan

### Requirement: Configurable retry session behavior
The factory SHALL allow a configuration choice, per role, between starting a fresh agent session and resuming the previous session on retry, and SHALL record which was used.

#### Scenario: Fresh session on retry
- **WHEN** retry is configured as fresh and a task is retried
- **THEN** the retry starts a new agent session

#### Scenario: Resume session on retry
- **WHEN** retry is configured as resume and a task is retried
- **THEN** the retry continues the previous session and the record links the two attempts

### Requirement: Independent tasks remain schedulable in parallel
The run model SHALL represent task dependencies so that tasks without dependencies on each other are identifiable as independent.

#### Scenario: Independent tasks identified
- **WHEN** a plan contains two tasks with no dependency between them
- **THEN** the run state marks both as eligible to start at the same time

### Requirement: Elapsed time counts working time only
The elapsed-time budget SHALL count the time a run is working and SHALL NOT count time it spends in awaiting human or awaiting plan approval. The default allowance SHALL be four hours.

#### Scenario: Run waits for a person for hours
- **GIVEN** a run that has worked for one hour and then waited three hours for a person
- **WHEN** the person approves it with a two-hour allowance
- **THEN** the run continues and the budget is not exhausted

#### Scenario: Working time exceeds the allowance
- **WHEN** a run has worked longer than the allowance, with or without waiting in between
- **THEN** the run stops and reports that the time budget is exhausted, with the working time used

#### Scenario: Run already waiting before this rule
- **WHEN** a run that has no recorded waiting time is approved after waiting
- **THEN** the time since its last update is counted as waiting

#### Scenario: Default allowance
- **WHEN** the configuration does not set the elapsed-time budget
- **THEN** the allowance is four hours of working time

### Requirement: A budget-stopped run can be reopened
The factory SHALL provide a command that moves a failed run to awaiting human so a person can approve it and continue, only when the run was stopped by the call budget or the elapsed-time budget, as shown by the run's stop reason together with a matching stop event in its trace. It SHALL NOT reopen a run that failed for any other reason or that has a finish record, and SHALL say why.

#### Scenario: Time-budget stop reopened
- **WHEN** a person reopens a run that was stopped by the elapsed-time budget
- **THEN** the run is awaiting human with a reason that names the budget, and approving it continues the run

#### Scenario: Call-budget stop reopened
- **WHEN** a person reopens a run that was stopped by the call budget
- **THEN** the run is awaiting human and approving it continues the run

#### Scenario: Rejected run refused
- **WHEN** a person reopens a run that a person rejected
- **THEN** the command is refused, the run stays failed, and the reason says that only budget stops can be reopened

#### Scenario: Plan tampering refused
- **WHEN** a person reopens a run that was stopped because an agent changed the approved plan
- **THEN** the command is refused and the run stays failed

#### Scenario: Run that is not failed
- **WHEN** a person reopens a run that is not failed
- **THEN** the command is refused and the run is unchanged

#### Scenario: Finished run refused
- **GIVEN** a run that a budget stopped and a person then finished
- **WHEN** a person reopens it
- **THEN** the command is refused with a message that the run is finished, and the run is unchanged

### Requirement: Reopening renews the budgets
Reopening a run SHALL start a fresh allowance: calls and working time SHALL be counted from the moment of reopening against the configured budgets, and the time between the stop and the reopening SHALL NOT count as working time. The totals recorded for the run SHALL be unchanged.

#### Scenario: Fresh call allowance
- **WHEN** a run stopped by the call budget is reopened and continued
- **THEN** it may make the configured number of calls again before the call budget stops it

#### Scenario: Fresh time allowance
- **WHEN** a run stopped by the time budget is reopened and continued
- **THEN** it may work for the configured time again, and the days it sat failed do not count

#### Scenario: Totals preserved
- **WHEN** a run is reopened
- **THEN** its recorded call count and creation time are unchanged, so the report still shows the run's full cost

### Requirement: Reopening is traced
The factory SHALL record each reopening as a trace event that names the budget kind that stopped the run and carries no text.

#### Scenario: Reopen event
- **WHEN** a run is reopened
- **THEN** the trace has a run reopened event naming the budget kind

### Requirement: One driver per run
The factory SHALL let only one process drive a run at a time. `run`, `resume` and `approve` SHALL hold the run's driver lock while they advance the run and release it when they stop, whatever the reason. A lock whose recorded process is no longer alive SHALL be treated as free. A command that finds the lock held by a live process SHALL exit with status 1, a message naming the run as already running, and no change to the run.

#### Scenario: Second driver refused
- **GIVEN** a run whose driver lock is held by a live process
- **WHEN** a user runs `software-factory resume <run>`
- **THEN** the command exits with status 1, the message says the run is already running, and the run's `run.json` is unchanged

#### Scenario: Stale lock ignored
- **GIVEN** a run whose driver lock records a process id that is not alive
- **WHEN** a user runs `software-factory resume <run>`
- **THEN** the command takes the lock and continues the run

#### Scenario: Lock released on stop
- **WHEN** a `resume` of a run ends because the run is done, failed, waiting for a person or because of an error
- **THEN** the run's driver lock is no longer held

### Requirement: Resume without a prompt
`software-factory resume <run> --no-prompt` SHALL continue a run like `resume`, with headless planning and no terminal question. At the plan gate or a ship approval that needs a person, it SHALL record no decision, leave the run in the state the gate persisted, print the terminal command that answers it, and exit with status 0.

#### Scenario: Plan gate reached without a prompt
- **GIVEN** a run that resumes into planning and produces a valid plan
- **WHEN** it is continued with `resume <run> --no-prompt`
- **THEN** the run is in `awaiting_plan_approval`, no approval event is recorded, the plan feedback file is not written, and the command exits with status 0

#### Scenario: Ship approval reached without a prompt
- **GIVEN** a run whose policy needs one person to approve shipping and whose final checks pass
- **WHEN** it is continued with `resume <run> --no-prompt`
- **THEN** the run is in `awaiting_human` with resume state `shipping`, no approval event is recorded, no pull request is opened and the command exits with status 0

#### Scenario: Listed in help
- **WHEN** a user runs `software-factory --help`
- **THEN** the `resume` usage shows `--no-prompt`

### Requirement: Work item descriptions kept with the run
The factory SHALL store each task's description, without its trailing plan markers, in the run's persisted state when planning succeeds, and SHALL refresh the descriptions from the approved plan when a person approves it. A run persisted without descriptions SHALL still load and continue.

#### Scenario: Descriptions stored after planning
- **WHEN** planning produces a valid plan whose task line is `- [ ] 1.1 Implement slugify (covers: slugify-text)`
- **THEN** the task `1.1` in the run's `run.json` has the description `Implement slugify`

#### Scenario: Description edited at the plan gate
- **GIVEN** a run awaiting plan approval
- **WHEN** a person rewords a task's description in the plan and approves it
- **THEN** that task in the run's `run.json` has the reworded description, and its id, dependencies, status and attempts are unchanged

#### Scenario: Run from before descriptions
- **WHEN** a `run.json` whose tasks have no description is loaded
- **THEN** it loads without an error and its tasks have no description

### Requirement: Step time limit setting
The configuration SHALL accept the budget `budgets.maxStepMs`, the longest time in milliseconds that one agent step may take. It SHALL be a whole number from 1 to 2147483647, and SHALL default to 600000 (10 minutes).

#### Scenario: Limit not set
- **WHEN** no configuration file sets `budgets.maxStepMs`
- **THEN** the resolved configuration has a step limit of 600000 milliseconds

#### Scenario: Limit set
- **WHEN** a configuration file sets `budgets.maxStepMs` to 1200000
- **THEN** the resolved configuration has a step limit of 1200000 milliseconds

#### Scenario: Limit out of range
- **WHEN** a configuration file sets `budgets.maxStepMs` to 0, to a negative number, to a fraction or to 2147483648
- **THEN** the factory rejects the configuration and the error names `budgets.maxStepMs`

### Requirement: Agent steps follow the step time limit
After the plan is approved, the factory SHALL give every coder, tester, reviewer, comment triage and publisher step the configured step limit as its timeout, or the time the run has left in its elapsed-time budget, if that is less. Planning steps SHALL NOT use the configured limit. Prompt files SHALL NOT change it.

#### Scenario: Build steps
- **WHEN** a task is built with `budgets.maxStepMs` set to 1200000
- **THEN** its tester, coder and reviewer steps each run with a timeout of 1200000 milliseconds

#### Scenario: Triage step
- **WHEN** pull request comments are triaged with `budgets.maxStepMs` set to 1200000
- **THEN** the triage step runs with a timeout of 1200000 milliseconds

#### Scenario: Publisher step
- **WHEN** the pull request text is drafted with `budgets.maxStepMs` set to 1200000
- **THEN** the publisher step runs with a timeout of 1200000 milliseconds

#### Scenario: Planning step
- **WHEN** a headless run is planned with `budgets.maxStepMs` set to 1200000
- **THEN** the planner step is not given the configured limit

#### Scenario: Prompt file asks for more time
- **WHEN** a project coder prompt file says that the step may take 60 minutes and `budgets.maxStepMs` is 1200000
- **THEN** the coder step still runs with a timeout of 1200000 milliseconds

### Requirement: A timed-out agent step is asked to stop first
When an agent step reaches its time limit, the factory SHALL send `SIGTERM` to the step's process group, and SHALL send `SIGKILL` to the group when the step's command ends or after 5 seconds, whichever comes first, so that nothing in the group keeps running. The step SHALL count as timed out whatever its exit status. Commands that are not agent steps, and steps that are aborted, SHALL still be stopped with `SIGKILL` at once.

#### Scenario: Step exits on request
- **WHEN** an agent step reaches its limit and its process handles `SIGTERM` by cleaning up and exiting with status 0
- **THEN** the cleanup completes and the step is reported as failed and timed out

#### Scenario: Step ignores the request
- **WHEN** a command run with a stop grace period reaches its limit and ignores `SIGTERM`
- **THEN** it keeps running until the grace period ends, and is then killed and reported as timed out

#### Scenario: Child process outlives the step
- **WHEN** a command run with a stop grace period exits on `SIGTERM` but leaves behind a child in its process group that ignores `SIGTERM` and holds none of its output
- **THEN** the child is no longer running shortly after the command is reported as timed out

#### Scenario: Command without a grace period
- **WHEN** a command run without a stop grace period reaches its limit
- **THEN** it is killed at once and its `SIGTERM` handler does not run

#### Scenario: Aborted command
- **WHEN** a command run with a stop grace period is aborted, before its limit or during the grace period
- **THEN** it is killed at once without waiting for the grace period to end

### Requirement: Last coder step kept at a stop
When a plan task, follow-up round or follow-up base merge moves the run to awaiting human for any reason but a budget, the factory SHALL keep the reply of that work's last coder step, or its error when the step failed. It SHALL be in `evidence/<task>-coder-last.txt` under the run directory, where `<task>` is the task id, `follow-up` or `follow-up-merge`. When no coder step ran, or the factory cancelled the last one, nothing SHALL be kept.

#### Scenario: Retries used up
- **GIVEN** a coder that gives a different reply in each attempt of task 1.1
- **WHEN** the task uses up its retries
- **THEN** `evidence/1.1-coder-last.txt` holds the reply of the last attempt and none of the earlier ones

#### Scenario: Follow-up round uses up its retries
- **GIVEN** a follow-up round whose coder replies in each attempt
- **WHEN** the round reaches its retry limit
- **THEN** `evidence/follow-up-coder-last.txt` holds the last reply, and `status` shows it

#### Scenario: Base merge uses up its retries
- **GIVEN** a follow-up base merge whose coder replies but leaves conflicts unresolved in each attempt
- **WHEN** the merge reaches its retry limit
- **THEN** `evidence/follow-up-merge-coder-last.txt` holds the last reply, and `status` shows it

#### Scenario: Another stop of a task
- **GIVEN** a task whose coder replied and whose reviewer asks for tests a second time
- **WHEN** the run stops for a person
- **THEN** the coder's reply is kept, and the stop message and `status` show it

#### Scenario: No coder step ran
- **WHEN** a task uses up its retries in the tester's step, before any coder step
- **THEN** no coder file is written, and the stop message and `status` have no line about the coder's last step

#### Scenario: Coder step cancelled
- **GIVEN** a task built in parallel whose coder step is cancelled because the tester used up the retries
- **WHEN** the run stops for a person
- **THEN** no coder file is written, and the stop message and `status` have no line about the coder's last step

#### Scenario: Budget stop
- **GIVEN** a follow-up round in which a coder step has replied
- **WHEN** the call budget runs out and the round waits for a person
- **THEN** no coder file is written, and `status` has no line about the coder's last step

### Requirement: Last coder step shown to the person
The stop message and `software-factory status <run>` SHALL show the kept text while the run waits on that stop, after a label line and with every line of the text indented by two spaces. The label SHALL name the evidence file and say whose words follow. Text longer than 1,500 characters SHALL be cut to its first 1,500, followed by a line saying it was cut and that the file holds the rest.

#### Scenario: Reply labelled as a claim
- **WHEN** a run stops after the last coder step of task 1.1 replied
- **THEN** the stop message and `status` both show the line `the coder's own claim, not checked by the factory (evidence/1.1-coder-last.txt):` followed by the reply, indented

#### Scenario: Failed step labelled as an error
- **GIVEN** a coder whose last step of task 1.1 fails with the error `codex timed out`, after an earlier attempt that replied
- **WHEN** the run stops because the retries are used up
- **THEN** the stop message and `status` show the line `the error of the coder's last step (evidence/1.1-coder-last.txt):` followed by the error, and show neither the earlier reply nor the claim label

#### Scenario: Empty reply
- **WHEN** a run stops after the coder's last step succeeded with a reply that is empty or only whitespace
- **THEN** the stop message and `status` show the line `the coder's last step gave no reply`, and no coder file is named

#### Scenario: Long reply is cut
- **GIVEN** a reply of 5,000 characters
- **WHEN** the run stops and `status` is run
- **THEN** both show the first 1,500 characters and a line saying the text was cut, and the evidence file holds all 5,000

#### Scenario: Beside the reason of the judge
- **GIVEN** failed checks for which the judge cannot tell who is at fault
- **WHEN** the run stops to ask the person
- **THEN** the stop message and `status` show the judge's reason, the `approve --fault` command and the coder's reply under its label

#### Scenario: Evidence file missing
- **GIVEN** a stopped run whose coder file was deleted
- **WHEN** `status` is run
- **THEN** it succeeds, and shows the label line followed by a line saying the file is missing

### Requirement: Last coder step belongs to one stop
The factory SHALL stop showing the kept text once the run leaves the stop it belongs to. When a person names the fault and the task carries on with its kept work, a later stop before another coder step SHALL show the earlier text again.

#### Scenario: Rejected run
- **GIVEN** a stopped run that shows the coder's reply
- **WHEN** the run is rejected and `status` is run
- **THEN** the reply and its label are not shown, and the evidence file still exists

#### Scenario: Task started again
- **GIVEN** a stopped run that shows the coder's reply
- **WHEN** it is approved without a fault, and the task stops again before any coder step has run
- **THEN** neither the stop message nor `status` shows the earlier reply

#### Scenario: Stopped again on kept work
- **GIVEN** a run that stopped to ask who is at fault and showed the coder's reply
- **WHEN** it is approved with `--fault test`, and it stops again before another coder step has run
- **THEN** the stop message and `status` show that same reply

### Requirement: A resume that cannot prompt does not print the coder's text
As an exception to showing the kept text in the stop message, `resume --no-prompt` SHALL NOT print it, since its output is saved to a file when the dashboard runs it. It SHALL still print the line that names the evidence file, and say to read the text with `software-factory status <run>`.

#### Scenario: Reply
- **GIVEN** a run carried on by `resume --no-prompt`
- **WHEN** it stops after the coder replied
- **THEN** its output holds the label line naming the evidence file and the `status` command, and none of the reply

#### Scenario: Error of a failed step
- **GIVEN** a coder whose last step fails with an error
- **WHEN** `resume --no-prompt` stops
- **THEN** its output holds none of the error's text

#### Scenario: Other commands
- **WHEN** `status`, `run`, `approve`, a prompting `resume` or `watch` shows the stop
- **THEN** the text is shown as before

### Requirement: Status shows the run's title
The `software-factory status` list SHALL show a run's whole title in place of its request. `software-factory status <run>` SHALL show the title on a `title:` line directly above the full request. For a run without a title both outputs SHALL be as they were before titles existed.

#### Scenario: Title in the list
- **GIVEN** a run with a title of 100 characters
- **WHEN** a person runs `software-factory status`
- **THEN** the run's line ends with the whole title and does not contain the request

#### Scenario: Title of one run
- **GIVEN** a run titled `Add a slugify helper` with a request of 500 characters
- **WHEN** a person runs `software-factory status <run>`
- **THEN** the output has the line `title: Add a slugify helper` directly above the `request:` line, which holds the whole request

#### Scenario: Status without a title
- **GIVEN** a run without a title whose request has 500 characters
- **WHEN** a person runs `software-factory status` and `software-factory status <run>`
- **THEN** the list line ends with the first 60 characters of the request, and the output for the run has no `title:` line

### Requirement: Command time limit setting
The configuration SHALL accept the budget `budgets.maxCommandMs`, the longest time in milliseconds that one pinned command may run. It SHALL be a whole number from 1 to 2147483647, and SHALL default to 600000 (10 minutes).

#### Scenario: Limit not set
- **WHEN** no configuration file sets `budgets.maxCommandMs`
- **THEN** the resolved configuration has a command limit of 600000 milliseconds

#### Scenario: Limit set
- **WHEN** a configuration file sets `budgets.maxCommandMs` to 1200000
- **THEN** the resolved configuration has a command limit of 1200000 milliseconds

#### Scenario: Limit out of range
- **WHEN** a configuration file sets `budgets.maxCommandMs` to 0, to a negative number, to a fraction or to 2147483648
- **THEN** the factory rejects the configuration and the error names `budgets.maxCommandMs`

### Requirement: Pinned commands follow the command time limit
The factory SHALL give each run of a pinned command the configured command limit as its timeout, in the setup, the red check, the verification of tasks and follow-up builds, the final checks of a run and the final checks of a follow-up round. It SHALL read the limit from the configuration each time the run is continued. Neither a plan nor a prompt file SHALL change it.

#### Scenario: Command within the limit
- **GIVEN** a verification command that takes longer than one second
- **WHEN** a run is built with `budgets.maxCommandMs` set well above the time the command takes
- **THEN** the command passes and the run goes on

#### Scenario: Setup
- **WHEN** the setup command takes longer than `budgets.maxCommandMs`
- **THEN** it is stopped and the run stops for a person

#### Scenario: Red check
- **GIVEN** a task with a declared interface that is built in parallel
- **WHEN** a command of its red check takes longer than `budgets.maxCommandMs`
- **THEN** the command is stopped and the run stops for a person

#### Scenario: Task verification
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` after the coder's step
- **THEN** it is stopped and counts as timed out

#### Scenario: Verification-only task
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in a verification-only task
- **THEN** it is stopped and the run stops for a person

#### Scenario: Final checks of a run
- **GIVEN** a run whose tasks are all done
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in the final checks
- **THEN** it is stopped, no pull request is opened and the run stops for a person

#### Scenario: Final checks of a follow-up round
- **GIVEN** a follow-up round that is ready to push
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in the final checks
- **THEN** it is stopped, nothing is pushed and the round stops for a person

#### Scenario: Prompt file asks for more time
- **WHEN** a project prompt file says that commands may run for 60 minutes and `budgets.maxCommandMs` is lower than the time a verification command takes
- **THEN** the command is still stopped at `budgets.maxCommandMs`

#### Scenario: Plan asks for more time
- **WHEN** the approved plan's `design.md` holds a line that sets `budgets.maxCommandMs` higher than the configuration does
- **THEN** a verification command is still stopped at the configured limit
