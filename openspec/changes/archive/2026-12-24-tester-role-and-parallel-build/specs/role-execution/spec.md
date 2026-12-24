## MODIFIED Requirements

### Requirement: Fixed roles
The factory SHALL provide the roles planner, tester, coder, reviewer, publisher and approver, each with a defined input, output and privilege level.

#### Scenario: Role set
- **WHEN** a user lists the roles of the factory
- **THEN** planner, tester, coder, reviewer, publisher and approver are listed with their privileges

### Requirement: Privilege per role
The factory SHALL restrict each agent role to its privilege using the harness's own restriction mechanism: the planner may write only the plan directory, the tester may write only test files, the reviewer may write nothing, and the coder may write source but not the plan.

#### Scenario: Reviewer writes source
- **WHEN** a reviewer step changes any file
- **THEN** the factory rejects the step as a privilege violation

#### Scenario: Planner writes code
- **WHEN** a planner step changes any file outside the plan directory
- **THEN** the factory rejects the step and stops planning

#### Scenario: Coder edits the plan
- **WHEN** a coder step changes the approved plan
- **THEN** the factory rejects the step and fails the attempt

## ADDED Requirements

### Requirement: Tester role
The tester SHALL be an agent role that writes acceptance tests from the plan and decides which existing tests the plan retires. It SHALL write only test files, and SHALL NOT read the implementation of the task it is testing. When no binding for the tester is configured, it SHALL run on the reviewer's harness and model.

#### Scenario: Tester writes source
- **WHEN** a tester step changes a non-test file
- **THEN** the factory rejects the step as a privilege violation and reverts the change

#### Scenario: No tester binding
- **WHEN** no binding for the tester is configured
- **THEN** the tester runs on the reviewer's harness and model

#### Scenario: Tester bound separately
- **WHEN** a project binds the tester to another harness or model
- **THEN** that binding is used for the tester only and the reviewer keeps its own

#### Scenario: Old prompt file name
- **WHEN** a project has a prompt file named `reviewer.verify.md` and none named `tester.verify.md`
- **THEN** the tester uses the old file and the run's trace says so

