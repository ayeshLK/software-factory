## ADDED Requirements

### Requirement: A plan can declare a setup command
A plan MAY declare one setup command in a `## Setup` section of `design.md`, written as `- name: \`command\``. The plan gate SHALL show it apart from the verification commands, and the person MAY edit it there. It SHALL be pinned in the run when the plan is approved and SHALL NOT be run as a verification command.

#### Scenario: Setup declared
- **WHEN** the plan's `design.md` has a `## Setup` section with one command
- **THEN** the plan gate shows the command as the setup the factory will run before the first task, and approval pins it in the run

#### Scenario: No setup declared
- **WHEN** the plan has no `## Setup` section
- **THEN** the plan is valid and the run has no setup command

#### Scenario: More than one setup command
- **WHEN** the `## Setup` section has more than one command
- **THEN** the plan is not valid and the problem names the section

#### Scenario: Edited at the gate
- **WHEN** the person edits the setup command at the plan gate
- **THEN** the edited command is the one pinned, as with the verification commands

#### Scenario: Not a verification command
- **WHEN** a plan declares a setup command
- **THEN** the pinned verification commands, the red check and the final checks do not include it

### Requirement: Planners are told when to declare a setup command
The planner's core instructions SHALL tell it to declare a setup command when the repository needs one before its verification commands can run, to prefer the lockfile-exact form, and to leave the section out when nothing needs installing. Prompt files SHALL NOT be able to change this.

#### Scenario: Repository needs an install
- **WHEN** a planner is assembled for a repository
- **THEN** its prompt describes the `## Setup` section and when to write it

#### Scenario: Prompt file tries to remove it
- **WHEN** a prompt file tries to override the core layer's setup instructions
- **THEN** the core layer's text is kept
