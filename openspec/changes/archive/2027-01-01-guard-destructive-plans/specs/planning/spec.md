# Spec Delta

## ADDED Requirements

### Requirement: Planners are told to settle what a destructive change may remove
The core planner prompt SHALL tell the planner what a plan must settle when the change deletes or overwrites anything that may hold someone's work or data, such as files, folders, branches, worktrees or stored records. The text SHALL be in the core layer so that no prompt file can remove it.

#### Scenario: Identified by location and owner
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan states exactly what may be removed or replaced, and identifies it by its location and who or what owns it, never by its name alone

#### Scenario: What must be left alone
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan has a scenario for what must be left alone

#### Scenario: Uncertain identification is refused
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan has a scenario in which identification is uncertain, the action is refused and nothing changes

#### Scenario: Recovery
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that such a plan states how a person can recover what was removed or replaced, or says plainly that they cannot

#### Scenario: Replacing prompt file
- **WHEN** a project or user prompt file replaces or adds to the role layer of either planner, in interactive or headless mode
- **THEN** the core layer still contains the whole rule, unchanged

### Requirement: The rule for destructive changes is limited to them
The core planner prompt SHALL limit the rule for destructive changes to what the delivered software, a script or a migration removes or replaces when it runs.

#### Scenario: Nothing deleted or overwritten
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says to add none of these items, and not to mention them, when the change deletes and overwrites nothing of this kind

#### Scenario: The project's own source
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer says that the rule does not cover edits to the project's own tracked source

#### Scenario: Other roles
- **WHEN** the prompt for a coder, tester, reviewer or publisher is assembled
- **THEN** its core layer does not contain the rule

### Requirement: Planners are told what to do when a removal cannot be settled
The core planner prompt SHALL say what the planner does when it cannot tell what may be removed or replaced, or who or what owns it: ask the user in interactive mode, and choose the narrowest certain set in headless mode.

#### Scenario: Interactive planning
- **WHEN** the prompt for either planner is assembled in interactive mode
- **THEN** its core layer tells the planner to ask the user before presenting the brief, and does not tell it to choose the narrowest set itself

#### Scenario: Headless planning
- **WHEN** the prompt for either planner is assembled in headless mode
- **THEN** its core layer tells the planner to choose the narrowest set it can identify with certainty, have everything else left alone and record that under `## Assumptions`, and does not tell it to ask the user
