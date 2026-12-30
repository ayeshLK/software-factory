## ADDED Requirements

### Requirement: A plan can declare a red check command
A plan MAY declare one red check command in a `## Red check` section of `design.md`, written as `- name: \`command\``. The command SHALL contain the placeholder `{testFiles}`. The plan gate SHALL show it apart from the verification commands, and the person MAY edit it there. It SHALL be pinned in the run when the plan is approved and SHALL NOT be run as a verification command.

#### Scenario: Declared
- **WHEN** the plan's `design.md` has a `## Red check` section with one command containing `{testFiles}`
- **THEN** the plan gate shows it as the command the red check will run, and approval pins it in the run

#### Scenario: Not declared
- **WHEN** the plan has no `## Red check` section
- **THEN** the plan is valid and the run has no red check command

#### Scenario: Placeholder missing
- **WHEN** the section's command does not contain `{testFiles}`
- **THEN** the plan is not valid and the problem names the section and the placeholder

#### Scenario: More than one command
- **WHEN** the `## Red check` section has more than one command
- **THEN** the plan is not valid and the problem names the section

#### Scenario: Not a verification command
- **WHEN** a plan declares a red check command
- **THEN** verification and the final checks do not include it

### Requirement: Planners are told when to declare a red check command
The planner SHALL be told to declare a red check command when the project documents how to run chosen test files, to include any build step those tests need, and to leave the section out otherwise.

#### Scenario: Planner instructions
- **WHEN** a plan is asked for
- **THEN** the planner's instructions describe the `## Red check` section and the `{testFiles}` placeholder
