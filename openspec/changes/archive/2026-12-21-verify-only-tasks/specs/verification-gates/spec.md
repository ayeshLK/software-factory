## ADDED Requirements

### Requirement: Verification-only tasks run the pinned commands only
For a verification-only task the factory SHALL run no reviewer or coder step and write no acceptance tests, SHALL run the pinned commands, and SHALL mark the task done only when they pass. The task SHALL NOT change any file other than its own completion marker, and a failure SHALL wait for a person at once without retries, because no agent could repair it.

#### Scenario: Commands pass
- **WHEN** a verification-only task is reached and the pinned commands pass
- **THEN** the factory ticks the task and commits it, and makes no agent call

#### Scenario: Commands fail
- **WHEN** a verification-only task is reached and a pinned command fails
- **THEN** the run waits for a person with the failing output as evidence, and no agent step runs

#### Scenario: Marker cannot skip tests for real work
- **WHEN** a plan scenario is claimed by no test at the final check
- **THEN** the run is blocked whether or not any task was marked verification-only
