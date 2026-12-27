# Spec Delta

## ADDED Requirements

### Requirement: Each agent is given only its own role's directions
The input for a plan task SHALL give the coder the task's shared text and `[coder]` directions, and the tester the shared text and `[tester]` directions. The reviewer SHALL be given both, each labelled with its role. The factory SHALL do the selecting; an agent SHALL NOT be asked to skip lines.

#### Scenario: Coder and tester inputs
- **WHEN** the inputs are built for a task with directions for both roles
- **THEN** the coder's input has no `[tester]` direction and the tester's has no `[coder]` direction

#### Scenario: Reviewer input
- **WHEN** the reviewer's input is built for that task
- **THEN** it lists both sets, labelled by role

#### Scenario: Review comment quotes a direction
- **WHEN** feedback for a coder retry quotes a `[tester]` direction word for word
- **THEN** the quoted text is left out of the coder's input

### Requirement: The reviewer is given the plan's design
The reviewer's input SHALL include the plan's `design.md` for a task review and a merge review. A follow-up review SHALL NOT include it.

#### Scenario: Design in the review input
- **WHEN** the reviewer's input is built
- **THEN** it includes the text of the plan's `design.md`

### Requirement: The design binds the reviewer
The reviewer's core layer SHALL tell it that the design's decisions and accepted risks are binding: it asks for no change that contradicts them and does not reject for an accepted risk. A scenario SHALL win over the design, and the conflict goes in `concerns`.

#### Scenario: Design guidance in the core layer
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer says the design is binding and what wins over it

### Requirement: The reviewer reports every finding at once
The reviewer's core layer SHALL tell it to report in one reply every reason it has to reject, most serious first.

#### Scenario: One complete reply
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer asks for all findings at once, ordered by seriousness

## MODIFIED Requirements

### Requirement: The reviewer rejects only for the task and its scenarios
The reviewer's core prompt layer SHALL tell it to judge the diff against the described work and its scenarios, and to reject only when one is not met, the changed code has a defect or security problem, the diff departs from a design decision, or it adds a file or mechanism the plan does not name. Other points go in `concerns`. Each rejection names the task line, scenario, design line or file it rests on.

#### Scenario: Scope guidance in the core layer
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer lists the reasons for rejecting, says other points go in `concerns` and says a rejection names the task line, scenario, design line or file it rests on

#### Scenario: Replacement prompt keeps the guidance
- **WHEN** a replacement role prompt is in use for the review phase
- **THEN** the core layer still contains the same guidance
