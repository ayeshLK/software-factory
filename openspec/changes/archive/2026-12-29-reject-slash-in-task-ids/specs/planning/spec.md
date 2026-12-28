# Spec Delta

## ADDED Requirements

### Requirement: A task ID holds no path separator
A plan SHALL be rejected when a task ID contains `/` or `\`, with a problem that names the task, as the ID is used in file names. Requirement and scenario IDs are not affected.

#### Scenario: Slash
- **WHEN** a task line's ID is `api/1`
- **THEN** the plan is rejected with a problem that names `api/1`

#### Scenario: Backslash
- **WHEN** a task line's ID is `api\1`
- **THEN** the plan is rejected with a problem that names the task

#### Scenario: Scenario IDs
- **WHEN** a task whose ID is `1.1` covers a scenario ID that contains `/`
- **THEN** the plan is accepted
