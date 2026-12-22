## ADDED Requirements

### Requirement: Removed requirements are part of the plan
The plan SHALL record each requirement its change removes, with the name and the stated reason, and SHALL show them to the roles that write tests and code so they can tell which existing behavior no longer holds.

#### Scenario: Plan removes a requirement
- **WHEN** a plan's spec delta lists a requirement under its removed requirements
- **THEN** the plan records the requirement's name and reason

#### Scenario: Plan removes nothing
- **WHEN** a plan has no removed requirements
- **THEN** the plan records none and the role input has no removed-requirements section

#### Scenario: Roles see what is removed
- **WHEN** the input for a reviewer or coder step is built for a plan that removes a requirement
- **THEN** it lists the removed requirement and its reason next to the requirements and scenarios
