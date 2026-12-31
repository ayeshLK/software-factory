## ADDED Requirements

### Requirement: Finishing deletes saved work
Finishing a done or failed run, from the terminal or the dashboard, SHALL delete the run's snapshots and any tester's folder that a failed save left. The terminal preview SHALL list them before asking for confirmation. Snapshots of other runs SHALL be kept, and the snapshots folder SHALL be removed once it is empty. A finish that is refused or not confirmed SHALL delete none of them.

#### Scenario: Snapshots deleted
- **GIVEN** a failed run with two snapshots, the only ones in the repository
- **WHEN** the run is finished in the terminal
- **THEN** the preview lists both paths, both files and the snapshots folder are gone, and `status` lists no snapshot for the run

#### Scenario: Finished from the dashboard
- **GIVEN** a done run with a snapshot
- **WHEN** the run is finished with the dashboard's finish request
- **THEN** the snapshot is gone

#### Scenario: Another run's snapshot
- **GIVEN** two runs that each have a snapshot
- **WHEN** the first run is finished
- **THEN** the second run's snapshot is unchanged

#### Scenario: Finish refused or not confirmed
- **GIVEN** a failed run with a snapshot
- **WHEN** its finish is refused because the worktree has uncommitted changes, or the person answers no
- **THEN** the snapshot is unchanged and `status` still lists it

#### Scenario: Tester's folder left by a failed save
- **GIVEN** a failed run whose worktree and tester's folder were left because saving failed
- **WHEN** the run is finished with `--discard`
- **THEN** the preview lists the tester's folder, both are gone, and `status` no longer says that work was not saved
