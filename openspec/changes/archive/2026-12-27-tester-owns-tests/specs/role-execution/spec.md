# Spec Delta

## ADDED Requirements

### Requirement: The coder is told not to add tests
The coder's core layer SHALL tell it that the tester writes the tests and that it adds no test files, whatever the plan says. When a task's tests and code are built in parallel, its input SHALL also say that another agent is writing this task's tests.

#### Scenario: Coder's core layer
- **WHEN** the coder's prompt is assembled
- **THEN** its core layer says not to add test files

#### Scenario: Parallel coder step
- **WHEN** the coder's input is built while the tester works in parallel
- **THEN** it says another agent is writing the tests
