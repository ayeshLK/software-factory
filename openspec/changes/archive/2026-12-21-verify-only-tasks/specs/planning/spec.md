## ADDED Requirements

### Requirement: Verification-only tasks
A task line in the plan MAY end with the marker `(verify-only)` to declare that the task changes nothing and only needs the pinned verification commands to pass. Planners SHALL be told not to add tasks whose only work is to run the project's checks, because the factory runs the pinned commands before shipping, and to use the marker only for a task that truly changes nothing.

#### Scenario: Marked task parsed
- **WHEN** a task line ends with `(verify-only)`, with or without a `(depends: ...)` marker
- **THEN** the plan records the task as verification-only and its description excludes the markers

#### Scenario: Unmarked task
- **WHEN** a task line has no `(verify-only)` marker
- **THEN** the plan records it as an ordinary task that ships its own tests

#### Scenario: Planner guidance
- **WHEN** the core prompt layer for the planner is assembled
- **THEN** it tells the planner not to add a task that only runs the project's checks, and describes the marker

### Requirement: Verification-only tasks are visible at the plan gate
The plan gate SHALL mark each verification-only task in the summary a person approves.

#### Scenario: Plan with a verification-only task
- **WHEN** a plan with a verification-only task reaches the plan gate
- **THEN** the summary lists that task with a verify-only mark
