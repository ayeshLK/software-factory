## ADDED Requirements

### Requirement: A looser step time limit is visible
When the project configuration sets `budgets.maxStepMs` higher than the user's configuration sets it, the factory SHALL list it at the plan gate and record it in the trace, as it does for the other budgets.

#### Scenario: Project allows longer steps
- **WHEN** the user file sets `budgets.maxStepMs` to 600000 and the project file sets it to 1200000
- **THEN** the plan gate lists `budgets.maxStepMs` with both values, and the trace has a `config.loosened` event that names it

#### Scenario: Project limit is not looser
- **WHEN** the project file sets `budgets.maxStepMs` to the user's value or lower
- **THEN** nothing is listed for it

#### Scenario: User sets no step limit
- **WHEN** the project file sets `budgets.maxStepMs` and the user file does not
- **THEN** nothing is listed for it
