# Spec Delta

## MODIFIED Requirements

### Requirement: Follow-up settings are configurable
The configuration SHALL let a user or project enable or disable follow-up and set the check interval, the settle time, the number of rounds and whose comments count. Where the project sets one less strictly than the user, the plan gate SHALL list it as a loosening.

#### Scenario: Defaults
- **WHEN** the configuration has no follow-up section
- **THEN** follow-up is enabled with a five-minute interval, a ten-minute settle time, three rounds and comments from trusted commenters only

#### Scenario: Disabled after enrolment
- **WHEN** follow-up is disabled after a run was enrolled
- **THEN** the watcher starts no round for that run

#### Scenario: Project loosens a follow-up setting
- **WHEN** the user's file accepts trusted commenters only and the project's file accepts everyone
- **THEN** the plan gate lists the setting as a loosening
