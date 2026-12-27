## ADDED Requirements

### Requirement: The coder is told its time limit
The coder's core prompt layer SHALL state the configured step limit in the form `This step may take at most <limit>`. The limit SHALL be written in minutes when it is a whole number of minutes, and otherwise in seconds.

#### Scenario: Limit in whole minutes
- **WHEN** a coder step is started with `budgets.maxStepMs` set to 1200000
- **THEN** the core layer of its system prompt contains `This step may take at most 20 minutes`

#### Scenario: Limit not in whole minutes
- **WHEN** the coder prompt is assembled for a step limit of 90000 milliseconds
- **THEN** the core layer contains `This step may take at most 90 seconds`

#### Scenario: Follow-up coder step
- **WHEN** the coder prompt is assembled for a follow-up with a step limit of 1200000 milliseconds
- **THEN** the core layer contains `This step may take at most 20 minutes`

#### Scenario: Prompt inspection
- **WHEN** a user runs `prompts show coder` in a project that sets `budgets.maxStepMs` to 1200000
- **THEN** the output contains `This step may take at most 20 minutes`

### Requirement: The coder runs only the tests for its change
The coder's core prompt layer SHALL tell it to run only the tests for its change and any tests named in its feedback, not to run the full test suite, and that the factory runs the verification commands itself after the step. The built-in coder role prompt SHALL NOT tell the coder to run the verification commands itself.

#### Scenario: Test scope in the built-in prompts
- **WHEN** the coder prompt is assembled with the built-in prompts, for a task or for a follow-up
- **THEN** the core layer contains `Run only the tests for your change` and `Do not run the full test suite`, and the role layer does not tell the coder to run the verification commands itself

#### Scenario: Prompt file cannot remove the guidance
- **WHEN** a replacement coder prompt file is in use
- **THEN** the core layer still states the configured limit and the test scope
