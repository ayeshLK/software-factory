# Spec Delta

## ADDED Requirements

### Requirement: Tasks can carry directions for one role
A task in the plan MAY carry directions for one role on indented lines under its task line, each written `- [coder] <text>` or `- [tester] <text>`, one direction per line. The plan SHALL record them per task and role. A task with no such line SHALL record none.

#### Scenario: Directions recorded by role
- **WHEN** a task line is followed by an indented `[coder]` line and an indented `[tester]` line
- **THEN** the plan records each direction under its role and leaves the task's own description unchanged

#### Scenario: Unknown tag
- **WHEN** a line under a task is tagged with a word other than `coder` or `tester`
- **THEN** the plan is rejected with a problem that names the task and the line

#### Scenario: Direction that would be lost
- **WHEN** a tagged line is not indented, or is followed by an indented line that continues its text
- **THEN** the plan is rejected rather than dropping the text

#### Scenario: Ordinary sub-items
- **WHEN** a task has indented lines that carry no tag, such as a checkbox or a link, including a reference link whose definition is in the file
- **THEN** the plan is read as before

#### Scenario: Verification-only task
- **WHEN** a verification-only task has a tagged line
- **THEN** the plan is rejected, as no agent works on the task

### Requirement: Role directions are visible at the plan gate
The plan gate SHALL show each task's directions under the task, labelled with their role, before a person approves the plan.

#### Scenario: Shown for approval
- **WHEN** a plan with `[coder]` and `[tester]` lines is presented
- **THEN** each line appears under its task with its role

### Requirement: Planners are told how to direct each role
The core planner prompt SHALL tell the planner to put directions meant for one role on that role's tagged lines, to keep required behavior in scenarios or the task's shared text, to write a scenario for every visible behavior the design decides, and to write each design decision with its reason on one line. The text SHALL be in the core layer.

#### Scenario: Guidance in the core layer
- **WHEN** the planner's system prompt is built
- **THEN** it contains the guidance on role lines and on scenarios for design decisions
