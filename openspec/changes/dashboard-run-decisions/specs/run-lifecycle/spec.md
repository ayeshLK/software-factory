## ADDED Requirements

### Requirement: One driver per run
The factory SHALL let only one process drive a run at a time. `run`, `resume` and `approve` SHALL hold the run's driver lock while they advance the run and release it when they stop, whatever the reason. A lock whose recorded process is no longer alive SHALL be treated as free. A command that finds the lock held by a live process SHALL exit with status 1, a message naming the run as already running, and no change to the run.

#### Scenario: Second driver refused
- **GIVEN** a run whose driver lock is held by a live process
- **WHEN** a user runs `software-factory resume <run>`
- **THEN** the command exits with status 1, the message says the run is already running, and the run's `run.json` is unchanged

#### Scenario: Stale lock ignored
- **GIVEN** a run whose driver lock records a process id that is not alive
- **WHEN** a user runs `software-factory resume <run>`
- **THEN** the command takes the lock and continues the run

#### Scenario: Lock released on stop
- **WHEN** a `resume` of a run ends because the run is done, failed, waiting for a person or because of an error
- **THEN** the run's driver lock is no longer held

### Requirement: Resume without a prompt
`software-factory resume <run> --no-prompt` SHALL continue a run like `resume`, with headless planning and no terminal question. At the plan gate or a ship approval that needs a person, it SHALL record no decision, leave the run in the state the gate persisted, print the terminal command that answers it, and exit with status 0.

#### Scenario: Plan gate reached without a prompt
- **GIVEN** a run that resumes into planning and produces a valid plan
- **WHEN** it is continued with `resume <run> --no-prompt`
- **THEN** the run is in `awaiting_plan_approval`, no approval event is recorded, the plan feedback file is not written, and the command exits with status 0

#### Scenario: Ship approval reached without a prompt
- **GIVEN** a run whose policy needs one person to approve shipping and whose final checks pass
- **WHEN** it is continued with `resume <run> --no-prompt`
- **THEN** the run is in `awaiting_human` with resume state `shipping`, no approval event is recorded, no pull request is opened and the command exits with status 0

#### Scenario: Listed in help
- **WHEN** a user runs `software-factory --help`
- **THEN** the `resume` usage shows `--no-prompt`
