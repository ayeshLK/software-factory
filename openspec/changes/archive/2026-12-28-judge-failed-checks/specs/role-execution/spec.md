# Spec Delta

## ADDED Requirements

### Requirement: The reviewer judges failed checks
The reviewer role SHALL have a judge phase that is read-only. Its core layer SHALL tell it to decide from the plan and the failing output whether the code, a test, or both are at fault, and to answer that it cannot tell when the evidence is not enough.

#### Scenario: Judge prompt
- **WHEN** the prompt for the judge phase is assembled
- **THEN** its core layer names the four answers and what each needs, and a prompt file cannot remove it

#### Scenario: Read-only
- **WHEN** a judge step changes a file
- **THEN** the change is undone and the judgement is treated as unusable

### Requirement: The blind check prefers a different model
The blind check SHALL use a configured role's model other than the judge's, the planner's first. When every role uses the judge's model it SHALL use that one, and the pull request SHALL say the check was by the same model.

#### Scenario: Another model is configured
- **WHEN** the planner is bound to a different model from the reviewer
- **THEN** the blind check uses the planner's

#### Scenario: One model for everything
- **WHEN** no role uses a different model
- **THEN** the check still runs blind and the pull request says so
