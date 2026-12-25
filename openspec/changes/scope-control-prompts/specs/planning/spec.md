## ADDED Requirements

### Requirement: Planners are told to state what a task does not do
The core planner prompt SHALL tell the planner to end a task's description with a sentence beginning "Not in this task:" that names what the task leaves out, whenever the requirements or design invite over-building, and to omit the sentence otherwise. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Exclusion guidance in the core layer
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer contains the guidance and a prompt file cannot remove it
