## MODIFIED Requirements

### Requirement: Fixed roles
The factory SHALL provide the roles planner, coder, reviewer, publisher and approver, each with a defined input, output and privilege level.

#### Scenario: Role set
- **WHEN** a user lists the roles of the factory
- **THEN** planner, coder, reviewer, publisher and approver are listed with their privileges

## ADDED Requirements

### Requirement: Publisher role
The publisher SHALL be an agent role with read-only privilege, no credentials and no ability to push, open, edit or merge a pull request. Its only output SHALL be proposed pull request text. Unless a project binds it, it SHALL use the reviewer's harness and model.

#### Scenario: Publisher cannot write
- **WHEN** the publisher step changes any file in the workspace
- **THEN** the change is reverted and the draft is treated as invalid

#### Scenario: Default binding
- **WHEN** no binding for the publisher is configured
- **THEN** the publisher runs on the reviewer's harness and model

#### Scenario: Project binding
- **WHEN** a project binds the publisher to another harness or model
- **THEN** that binding is used for the publisher only
