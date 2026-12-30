## ADDED Requirements

### Requirement: The red check runs the task's test files when the plan says how
When the run has a pinned red check command, the red check SHALL run it, instead of the verification commands, once for each test file that the task added or changed, that exists, and that claims at least one of the task's scenarios. `{testFiles}` SHALL be replaced by that one path. The red check SHALL pass only when every such run fails. With no pinned command, or no such file, the red check SHALL run the verification commands.

#### Scenario: Every file fails
- **GIVEN** a task with two new test files that claim its scenarios
- **WHEN** the command fails for both
- **THEN** the red check passes and no verification command ran

#### Scenario: One file passes
- **WHEN** the command passes for one of the task's two new test files
- **THEN** the tests are rejected, naming that file

#### Scenario: Unrelated failing test
- **GIVEN** a test elsewhere in the project that fails
- **WHEN** the task's new test passes without the implementation
- **THEN** the tests are rejected

#### Scenario: Helper file
- **WHEN** the tester also adds a helper file that claims no scenario
- **THEN** the command is not run for the helper

#### Scenario: Broken environment
- **GIVEN** a task with a declared interface
- **WHEN** a run of the command fails because a tool is missing
- **THEN** the run stops for a person, as it does for a verification command

#### Scenario: Command cannot start
- **GIVEN** a task with or without a declared interface
- **WHEN** a run of the command exits with status 126 or 127
- **THEN** the run stops for a person

### Requirement: Only plain file names go into the red check command
Test file paths SHALL be put into the red check command only when each holds nothing but letters, digits and `._/@+-` and starts with a letter, digit or `_`. Otherwise the red check SHALL run the verification commands.

#### Scenario: Path with shell characters
- **WHEN** a test file's name holds a space, a quote or `$(`
- **THEN** the red check command is not run and the verification commands are run instead

### Requirement: A targeted red is confirmed by a green
When the red check used the red check command, the factory SHALL run it again for each of the same files once the implementation passes verification, and each SHALL pass. When one does not, the factory SHALL run the verification commands against the task's starting commit with the task's tests, and SHALL accept the tests only when that check is red. The trace SHALL record that it fell back, without file contents or command output.

#### Scenario: Green confirms
- **WHEN** the command passes for every file after verification
- **THEN** the task goes on to review

#### Scenario: The command selects nothing
- **GIVEN** a new test file the runner does not pick up, so the command fails both before and after the implementation
- **WHEN** the green run fails
- **THEN** the full red check runs, and the tests are rejected if it passes

#### Scenario: Green rewrites a test
- **WHEN** a green run exits successfully after changing a test file
- **THEN** it does not confirm the red, and the full red check decides

#### Scenario: Fallback agrees
- **WHEN** a green run fails and the full red check is red
- **THEN** the tests are accepted and the trace records the fallback
