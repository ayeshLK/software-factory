## ADDED Requirements

### Requirement: A run's worktree is set up before its first task
When the approved plan pins a setup command, the factory SHALL run it once in the run's worktree after approval and before the first task, with the allow-listed environment and the verification time limit. If it fails, times out, or leaves a change to a tracked file or an untracked file that git does not ignore, the run SHALL stop for a person, and approving again SHALL run it again.

#### Scenario: Setup succeeds
- **WHEN** the plan is approved and its setup command exits successfully without leaving files behind
- **THEN** the setup is recorded as done in the run and the first task starts

#### Scenario: Setup fails
- **WHEN** the setup command exits with an error or times out
- **THEN** the run stops for a person with a fixed reason and the output goes to an evidence file

#### Scenario: Setup leaves files behind
- **WHEN** the setup command changes a tracked file or creates an untracked file that is not ignored
- **THEN** the run stops for a person with a reason saying so, and nothing it left is committed

#### Scenario: Resume after setup
- **WHEN** a run whose setup is recorded as done resumes or is approved after a later stop
- **THEN** the setup command is not run again

#### Scenario: Approve after a failed setup
- **WHEN** a person approves a run that stopped because its setup failed
- **THEN** the setup command runs again before the first task

#### Scenario: No setup declared
- **WHEN** the approved plan pins no setup command
- **THEN** no setup runs and the first task starts as before

#### Scenario: Setup output stays out of the trace
- **WHEN** a setup command runs
- **THEN** the trace holds only the gate's outcome and a fixed reason, never the command's output or any file content

#### Scenario: Setup is not run for a follow-up round
- **WHEN** a follow-up round reuses a run's worktree
- **THEN** the setup command is not run again
