# planning Specification

## Purpose

Defines the Plan contract the factory consumes and the planners that produce it, so the factory works with or without the OpenSpec CLI and on any stack.

## Requirements

### Requirement: Plan contract
A plan SHALL contain requirements each with one or more scenarios and stable identifiers, ordered tasks with dependencies, a declared risk level, proposed verification commands and recorded assumptions, and SHALL carry an approved marker with a content hash once approved.

#### Scenario: Complete plan accepted
- **WHEN** a plan contains all required parts
- **THEN** it passes plan validation

#### Scenario: Requirement without scenario
- **WHEN** a plan contains a requirement with no scenario
- **THEN** validation fails and names the requirement

#### Scenario: Missing risk or verification commands
- **WHEN** a plan has no declared risk or no proposed verification commands
- **THEN** validation fails and names the missing part

### Requirement: Planner selection
The factory SHALL use the OpenSpec planner when the OpenSpec CLI is available and the project uses OpenSpec, SHALL otherwise use the built-in planner, and SHALL allow the user to override the choice by flag or configuration.

#### Scenario: OpenSpec present
- **WHEN** the OpenSpec CLI is installed and the project has an OpenSpec directory
- **THEN** the OpenSpec planner is selected

#### Scenario: OpenSpec absent
- **WHEN** the OpenSpec CLI is not installed
- **THEN** the built-in planner is selected without error

#### Scenario: Explicit override
- **WHEN** the user selects the built-in planner on a machine with OpenSpec
- **THEN** the built-in planner is used

### Requirement: Built-in interactive planning
The built-in planner SHALL run an interactive harness session in which the agent asks the user clarifying questions and explores the repository, and SHALL produce a plan in an OpenSpec-compatible on-disk layout without requiring the OpenSpec CLI.

#### Scenario: Clarifying questions
- **WHEN** a request leaves scope or behavior ambiguous
- **THEN** the planner asks the user questions before writing the plan

#### Scenario: OpenSpec-compatible output
- **WHEN** the built-in planner finishes
- **THEN** the plan files use the proposal, specs, design and tasks layout and requirement and scenario syntax that OpenSpec reads

### Requirement: Headless planning
The factory SHALL support planning without a live conversation, in which the planner proceeds on recorded assumptions.

#### Scenario: Unattended planning
- **WHEN** planning runs in headless mode
- **THEN** the planner records its assumptions in the plan and does not wait for input

### Requirement: Planner gates
After every planner step the factory SHALL verify that only the plan directory changed, that the plan validates, and that each new requirement set has a purpose statement, and SHALL give failures back to the planner for at most the configured number of retries.

#### Scenario: Plan fails validation
- **WHEN** the planner produces an invalid plan
- **THEN** the validation output is returned to the planner for a retry

#### Scenario: Planner exhausts retries
- **WHEN** the plan is still invalid after the retry limit
- **THEN** the run moves to awaiting human with the validation output

### Requirement: Task progress owned by the factory
Only the factory SHALL mark a task done, and only after that task's gates pass.

#### Scenario: Agent marks its own task
- **WHEN** an agent step changes a task's completion marker
- **THEN** the factory treats it as a plan modification and rejects the step

### Requirement: Planner conformance
Both planners SHALL produce plans that the same downstream checks accept, verified by a shared conformance suite of fixture plans.

#### Scenario: Fixture plans from both planners
- **WHEN** the conformance suite runs fixture plans from the OpenSpec and built-in planners
- **THEN** each passes the same plan-contract checks
