## ADDED Requirements

### Requirement: Loosened configuration is visible
When the project configuration sets an approval policy, a risk setting or a budget less strictly than the user's configuration sets it, the factory SHALL list each such setting at the plan gate and record it in the trace, and SHALL NOT block the run because of it.

#### Scenario: Project auto-approves what the user reviews
- **WHEN** the user file maps high risk to human review and the project file maps it to auto
- **THEN** the plan gate lists that the project loosens the high-risk action, and the trace records it

#### Scenario: Larger budget or higher threshold
- **WHEN** the project file sets a larger call budget, or a higher risk threshold, than the user file
- **THEN** each is listed as a loosening

#### Scenario: Sensitive pattern dropped
- **WHEN** the project's sensitive paths omit a pattern that the user's list has
- **THEN** the omitted pattern is listed as a loosening

#### Scenario: Stricter or equal settings
- **WHEN** the project's settings are the same as or stricter than the user's
- **THEN** nothing is listed

#### Scenario: Nothing to compare
- **WHEN** the user's configuration does not set the section
- **THEN** nothing is listed for it

#### Scenario: Plan approval is still required
- **WHEN** a project loosens the policy
- **THEN** the plan gate still requires a human approval before any code is written
