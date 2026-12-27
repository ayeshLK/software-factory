# Spec Delta

## ADDED Requirements

### Requirement: The tester meets and accounts for its directions
The tester's core layer SHALL tell it that each `[tester]` direction of its task is as binding as a scenario, and to end its reply by listing each with the test file and line that meets it, or why none can. The tester's built-in role prompt SHALL NOT tell it to write tests from the scenarios only.

#### Scenario: Tester told to account for its directions
- **WHEN** the tester's prompt is assembled for a plan task
- **THEN** its core layer makes the directions binding and asks for the list
