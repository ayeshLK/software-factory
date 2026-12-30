# role-execution Specification

## Purpose

Defines the four factory roles, how each is bound to a harness and model, and the privileges each role holds, so that any role can run on Claude Code or Codex without changing the pipeline.

## Requirements

### Requirement: Fixed roles
The factory SHALL provide the roles planner, tester, coder, reviewer, publisher and approver, each with a defined input, output and privilege level.

#### Scenario: Role set
- **WHEN** a user lists the roles of the factory
- **THEN** planner, tester, coder, reviewer, publisher and approver are listed with their privileges

### Requirement: Role-to-harness binding
The factory SHALL let the user bind each agent role to a harness (Claude Code or Codex) and a model, with the model passed to the harness as a command-line argument.

#### Scenario: Different harness per role
- **WHEN** the planner is bound to Claude with one model and the coder to Codex with another
- **THEN** each role's agent step runs on its bound harness and model

#### Scenario: Unknown harness
- **WHEN** a role is bound to a harness other than Claude Code or Codex
- **THEN** the factory rejects the configuration before any run starts

#### Scenario: Harness not installed
- **WHEN** a bound harness is not installed or not logged in
- **THEN** the factory reports which role and harness are unavailable before the run starts

### Requirement: Privilege per role
The factory SHALL restrict each agent role to its privilege using the harness's own restriction mechanism: the planner may write only the plan directory, the tester may write only test files, the reviewer may write nothing, and the coder may write source but not the plan.

#### Scenario: Reviewer writes source
- **WHEN** a reviewer step changes any file
- **THEN** the factory rejects the step as a privilege violation

#### Scenario: Planner writes code
- **WHEN** a planner step changes any file outside the plan directory
- **THEN** the factory rejects the step and stops planning

#### Scenario: Coder edits the plan
- **WHEN** a coder step changes the approved plan
- **THEN** the factory rejects the step and fails the attempt

### Requirement: Harness result capture
For every agent step the factory SHALL obtain the harness's final output, its exit status, and its session identifier when the harness provides one.

#### Scenario: Harness exits non-zero
- **WHEN** the harness process exits with a failure status
- **THEN** the step is recorded as failed with the exit status and the factory does not treat its output as a success

#### Scenario: Session id recorded before completion
- **WHEN** a harness allows the session id to be chosen up front
- **THEN** the session id is recorded before the step starts so a crash or timeout still leaves a reference

### Requirement: Agent environment allow-list
The factory SHALL pass an agent only an allow-listed set of environment variables and SHALL NOT let prompts request more.

#### Scenario: Secret not in allow-list
- **WHEN** the user's environment contains a variable that is not on the allow-list
- **THEN** the agent process does not receive it

### Requirement: Extensible role registry
The factory SHALL define roles in a registry so a role can be added in a later release without changing how existing roles execute.

#### Scenario: Existing roles unaffected
- **WHEN** a new role is registered in a later version
- **THEN** the behavior of planner, coder, reviewer and approver is unchanged

### Requirement: Publisher role
The publisher SHALL be an agent role with read-only privilege, no credentials and no ability to push, open, edit or merge a pull request. Its only output SHALL be proposed pull request text. Unless a project binds it, it SHALL use the reviewer's harness and model.

#### Scenario: Publisher cannot write
- **WHEN** the publisher step changes any file in the workspace
- **THEN** the change is reverted and the draft is treated as invalid

#### Scenario: Default binding
- **WHEN** no binding for the publisher is configured
- **THEN** the publisher runs on the reviewer's harness and model

#### Scenario: Project binding
- **WHEN** a project binds the publisher to another harness or model
- **THEN** that binding is used for the publisher only

### Requirement: Tester role
The tester SHALL be an agent role that writes acceptance tests from the plan and decides which existing tests the plan retires. It SHALL write only test files, and SHALL NOT read the implementation of the task it is testing. When no binding for the tester is configured, it SHALL run on the reviewer's harness and model.

#### Scenario: Tester writes source
- **WHEN** a tester step changes a non-test file
- **THEN** the factory rejects the step as a privilege violation and reverts the change

#### Scenario: No tester binding
- **WHEN** no binding for the tester is configured
- **THEN** the tester runs on the reviewer's harness and model

#### Scenario: Tester bound separately
- **WHEN** a project binds the tester to another harness or model
- **THEN** that binding is used for the tester only and the reviewer keeps its own

#### Scenario: Old prompt file name
- **WHEN** a project has a prompt file named `reviewer.verify.md` and none named `tester.verify.md`
- **THEN** the tester uses the old file and the run's trace says so

### Requirement: The probe reports whether parallel build is available
`run --probe` SHALL report whether a task that declares an interface can be built with its tests and code in parallel on this machine, and SHALL name what is missing when it cannot.

#### Scenario: Both harnesses can restrict reads
- **WHEN** the harnesses bound to the tester and the coder can both keep a step from reading a directory
- **THEN** the probe reports that parallel build is available

#### Scenario: A harness cannot restrict reads
- **WHEN** the harness bound to either role cannot restrict reads
- **THEN** the probe reports that tasks will be built in sequence, names the role and harness, and names what is missing

#### Scenario: Probe finds no other problem
- **WHEN** parallel build is unavailable but every binding works
- **THEN** the probe still succeeds

### Requirement: The coder is told to stay within its task
The coder's core prompt layer SHALL tell it to do the task and nothing else: to add no file, module or mechanism that the plan does not name, to leave out hardening that the task and its scenarios do not ask for, and to leave unrelated files out of its changes. It SHALL tell it that a "Not in this task" sentence in the task is binding.

#### Scenario: Scope guidance in the core layer
- **WHEN** the coder's system prompt is built, for a task or for a follow-up
- **THEN** it contains the guidance and a prompt file cannot remove it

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

### Requirement: The tester meets and accounts for its directions
The tester's core layer SHALL tell it that each `[tester]` direction of its task is as binding as a scenario, and to end its reply by listing each with the test file and line that meets it, or why none can. The tester's built-in role prompt SHALL NOT tell it to write tests from the scenarios only.

#### Scenario: Tester told to account for its directions
- **WHEN** the tester's prompt is assembled for a plan task
- **THEN** its core layer makes the directions binding and asks for the list

### Requirement: The coder is told not to add tests
The coder's core layer SHALL tell it that the tester writes the tests and that it adds no test files, whatever the plan says. When a task's tests and code are built in parallel, its input SHALL also say that another agent is writing this task's tests.

#### Scenario: Coder's core layer
- **WHEN** the coder's prompt is assembled
- **THEN** its core layer says not to add test files

#### Scenario: Parallel coder step
- **WHEN** the coder's input is built while the tester works in parallel
- **THEN** it says another agent is writing the tests

### Requirement: The reviewer judges failed checks
The reviewer role SHALL have a judge phase that is read-only. Its core layer SHALL tell it to decide from the plan and the failing output whether the code, a test, or both are at fault, and to answer that it cannot tell when the evidence is not enough.

#### Scenario: Judge prompt
- **WHEN** the prompt for the judge phase is assembled
- **THEN** its core layer names the four answers and what each needs, and a prompt file cannot remove it

#### Scenario: Read-only
- **WHEN** a judge step changes a file
- **THEN** the change is undone and the judgement is treated as unusable

### Requirement: The blind check prefers a different model
The blind check SHALL use a configured role's model other than the judge's, the planner's first. When every role uses the judge's model it SHALL use that one, and the pull request SHALL say the check was by the same model.

#### Scenario: Another model is configured
- **WHEN** the planner is bound to a different model from the reviewer
- **THEN** the blind check uses the planner's

#### Scenario: One model for everything
- **WHEN** no role uses a different model
- **THEN** the check still runs blind and the pull request says so

### Requirement: The coder is told how to report a conflict
For a plan task, the coder's core prompt layer SHALL tell it that when a review comment asks for a change that contradicts the plan's `design.md`, it leaves the code as it is and replies with `CONFLICT: design.md, "<line>"`, copying one whole line exactly. For a follow-up round the layer SHALL leave this out.

#### Scenario: Plan task
- **WHEN** the coder's system prompt is built for a plan task, also with a replacement role prompt
- **THEN** its core layer holds the form of the report and says to change no code with it

#### Scenario: Follow-up round
- **WHEN** the coder's system prompt is built for a follow-up round
- **THEN** it does not mention the report

### Requirement: The reviewer has a reconsider phase
The reviewer role SHALL have a reconsider phase that is read-only. Its core layer SHALL tell it to withdraw a request that contradicts the quoted design line, to insist only when the work cannot be accepted without the change, and to list every other reason to reject apart from the contested request.

#### Scenario: Reconsider prompt
- **WHEN** the prompt for the reconsider phase is assembled, also with a replacement role prompt
- **THEN** its core layer names both answers and the reply's form, and keeps the review phase's reasons for rejecting

#### Scenario: Shown to a person
- **WHEN** a person runs `prompts show reviewer.reconsider`
- **THEN** the assembled prompt is printed
