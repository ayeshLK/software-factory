# Spec Delta

## ADDED Requirements

### Requirement: The coder can report a conflict with the design
In a plan task, when a coder step answers review comments, leaves the code unchanged and replies with a line `CONFLICT: design.md, "<line>"`, the factory SHALL treat it as a reported conflict if the first such line quotes a whole line of the approved `design.md`, ignoring surrounding spaces and the list marker. Any other `CONFLICT` line SHALL be ignored and the attempt SHALL go on as it would without it.

#### Scenario: Line found
- **WHEN** the coder answers a rejection with no code change and quotes a bullet of `design.md` without its list marker
- **THEN** the pinned commands run, and the reviewer is then asked to reconsider instead of making an ordinary review

#### Scenario: Line not found
- **WHEN** the quoted text is only part of a line of `design.md`, or is not in it
- **THEN** the report is ignored and the reviewer makes an ordinary review

#### Scenario: Code changed as well
- **WHEN** the coder changes a source file and also reports a conflict
- **THEN** the report is ignored and the change is checked and reviewed as usual

#### Scenario: No review to answer
- **WHEN** the coder reports a conflict in its first step, or in a step that only answers failed checks
- **THEN** the report is ignored

#### Scenario: Checks fail
- **WHEN** the coder reports a conflict and a pinned command then fails
- **THEN** the failure is judged as usual and the reviewer is not asked to reconsider

#### Scenario: Several lines
- **WHEN** a reply has two `CONFLICT` lines and only the second quotes a line of `design.md`
- **THEN** the report is ignored

#### Scenario: Locked test changed
- **WHEN** the coder reports a conflict and changes a protected test or the approved plan
- **THEN** the change is undone and the attempt or the run fails as it does without a report

#### Scenario: Follow-up round
- **WHEN** the coder replies with a `CONFLICT` line in a follow-up round
- **THEN** the report is ignored

### Requirement: The reviewer reconsiders a reported conflict once
For each reported conflict the factory SHALL ask the reviewer once to review the work again, giving it the usual review input, the quoted design line and the comments the coder answered. The reply SHALL say whether the reviewer withdraws or insists, and SHALL name a contested request apart from every other change.

#### Scenario: Withdrawn with nothing else to change
- **WHEN** the reviewer withdraws and approves
- **THEN** the task is done without another coder or reviewer step, and the run does not stop

#### Scenario: Withdrawn with other changes
- **WHEN** the reviewer withdraws and still asks for other changes
- **THEN** those changes go to the coder or the tester as after any rejection, and the run does not stop

#### Scenario: Reviewer insists
- **WHEN** the reviewer insists
- **THEN** the run stops for a person, the uncommitted work is kept, and the stop message and `status` show the design line, the contested request and the commands that answer

#### Scenario: Reply cannot be used
- **WHEN** the reconsider step fails, changes a file, or gives a reply that does not clearly withdraw or insist
- **THEN** any changed file is restored and the run stops for a person as if the reviewer had insisted, showing the comments the coder answered as the request

### Requirement: A settled conflict stays settled on its task
Once a person settles a conflict, later coder, review, reconsider and judge steps of that task SHALL be told the design line and the decision, also after the task is started again. The contested request SHALL be included only when the person took the review.

#### Scenario: Design kept
- **WHEN** a later review of the task runs after a person kept the design
- **THEN** its input says that a person decided the line holds, and does not contain the dropped request

#### Scenario: Same line reported again
- **GIVEN** a person kept the design on a line
- **WHEN** the coder reports a conflict on that line again in the task and the reviewer insists
- **THEN** the request is dropped without a stop: other changes go to the coder, and with none the task is done

#### Scenario: Same line and an unusable reply
- **GIVEN** a person kept the design on a line
- **WHEN** the coder reports that line again and the reviewer's reply cannot be used
- **THEN** the attempt fails as for any unusable review and the run does not stop for the conflict

#### Scenario: Review taken
- **WHEN** a later review of the task runs after a person took the review
- **THEN** its input holds the line and the accepted request, and says that a person accepted this departure from the design

#### Scenario: Accepted departure contested
- **WHEN** the coder reports a conflict on a line whose departure a person accepted
- **THEN** the report is ignored

#### Scenario: Task started again
- **WHEN** a task with a settled conflict is later started again from its last commit
- **THEN** its coder and review inputs still hold the decision

#### Scenario: Another task
- **WHEN** another task of the run is built
- **THEN** its inputs do not mention the decision
