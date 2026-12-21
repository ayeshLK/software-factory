# Spec Delta

## ADDED Requirements

### Requirement: Archive pull request follows the policy
The factory SHALL compute the effective risk of a plan-archive pull request from the facts of its change and SHALL apply the configured policy table to it, with no exception that skips the policy.

#### Scenario: Low risk mapped to auto
- **WHEN** an archive pull request has low computed risk and low risk is mapped to auto
- **THEN** it is opened without asking a person

#### Scenario: Archive touches a sensitive path
- **WHEN** the archive changes a path matching a configured sensitive pattern
- **THEN** the computed risk is at least high and the policy's action for high risk applies
