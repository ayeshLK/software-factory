# Spec Delta

## ADDED Requirements

### Requirement: Status shows the run's title
The `software-factory status` list SHALL show a run's whole title in place of its request. `software-factory status <run>` SHALL show the title on a `title:` line directly above the full request. For a run without a title both outputs SHALL be as they were before titles existed.

#### Scenario: Title in the list
- **GIVEN** a run with a title of 100 characters
- **WHEN** a person runs `software-factory status`
- **THEN** the run's line ends with the whole title and does not contain the request

#### Scenario: Title of one run
- **GIVEN** a run titled `Add a slugify helper` with a request of 500 characters
- **WHEN** a person runs `software-factory status <run>`
- **THEN** the output has the line `title: Add a slugify helper` directly above the `request:` line, which holds the whole request

#### Scenario: Status without a title
- **GIVEN** a run without a title whose request has 500 characters
- **WHEN** a person runs `software-factory status` and `software-factory status <run>`
- **THEN** the list line ends with the first 60 characters of the request, and the output for the run has no `title:` line
