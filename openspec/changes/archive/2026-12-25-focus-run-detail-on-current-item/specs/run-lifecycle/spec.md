# run-lifecycle Delta

## ADDED Requirements

### Requirement: Work item descriptions kept with the run
The factory SHALL store each task's description, without its trailing plan markers, in the run's persisted state when planning succeeds, and SHALL refresh the descriptions from the approved plan when a person approves it. A run persisted without descriptions SHALL still load and continue.

#### Scenario: Descriptions stored after planning
- **WHEN** planning produces a valid plan whose task line is `- [ ] 1.1 Implement slugify (covers: slugify-text)`
- **THEN** the task `1.1` in the run's `run.json` has the description `Implement slugify`

#### Scenario: Description edited at the plan gate
- **GIVEN** a run awaiting plan approval
- **WHEN** a person rewords a task's description in the plan and approves it
- **THEN** that task in the run's `run.json` has the reworded description, and its id, dependencies, status and attempts are unchanged

#### Scenario: Run from before descriptions
- **WHEN** a `run.json` whose tasks have no description is loaded
- **THEN** it loads without an error and its tasks have no description
